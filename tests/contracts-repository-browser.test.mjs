import { productionRequest } from './helpers/production-request.mjs'
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { parseGitHubResourceUrl, parseGitHubRepositoryUrl, repositoryLinkPath, resourcePath } from '../plugins/repo-issues/src/target.mjs'

let vite, createRepoIssuesApi, createRepoIssuesStore
before(async () => {
  vite = await createServer({root:resolve(import.meta.dirname,'..'),configFile:false,
    logLevel:'silent',plugins:[react()],server:{middlewareMode:true}})
  createRepoIssuesApi = (await vite.ssrLoadModule('/plugins/repo-issues/src/api.ts')).createRepoIssuesApi
  createRepoIssuesStore = (await vite.ssrLoadModule('/plugins/repo-issues/src/index.ts')).createRepoIssuesStore
})
after(async () => { await vite?.close() })
const signal = () => new AbortController().signal
const repo = {owner:'sample',name:'repo',full_name:'sample/repo'}
const issue = {number:2,title:'Fixture Issue',html_url:'https://github.com/sample/repo/issues/2',comments:1}


test('scoped RepoPanel API refuses legacy no-target callers and unverified repository swaps',async()=>{
  const calls=[]
  const request=async(url,init)=>{
    calls.push(String(url))
    if(String(url).startsWith('/api/repos?'))return Response.json({
      state:'connected',
      repository:{owner:'other',name:'repo',full_name:'other/repo'},
    })
    throw Error('unexpected path')
  }
  const api=createRepoIssuesApi(request)
  await assert.rejects(api.getRepositories(signal()),
    error=>error.status===400&&error.state==='target_required')
  assert.equal(calls.length,0)
  await assert.rejects(api.getRepositories(signal(),repo),
    error=>error.status===502&&/身份不匹配/.test(error.message))
  assert.equal(calls.length,1)
})

test('missing, suspended and not-selected Installation results preserve safe management hints',async()=>{
  const cases=[
    ['needs_installation','https://github.com/apps/example/installations/new'],
    ['needs_repository_authorization','https://github.com/settings/installations/77'],
    ['installation_suspended',undefined],
    ['repository_unavailable',undefined],
    ['needs_installation','https://evil.example/install'],
  ]
  for(const [state,url] of cases){
    const api=createRepoIssuesApi(async()=>Response.json({
      state,action_url:url,
    }))
    await assert.rejects(api.getRepositories(signal(),repo),error=>{
      assert.equal(error.state,state)
      assert.equal(error.actionUrl,url?.startsWith('https://github.com/')?url:undefined)
      return true
    })
  }
})


test('repository URL accepts only exact github.com/owner/repo paths', () => {
  const good = [
    'https://github.com/sample/repo',
    ' HTTPS://GITHUB.COM/Sample/Repo/ ',
    'https://github.com/a/b.c-d_1',
  ]
  assert.equal(parseGitHubResourceUrl('https://github.com/sample/repo/issues/28')?.path,'/sample/repo/issues/28')
  for(const url of ['https://github.com/sample/repo/issues/0','https://github.com/sample/repo/issues/9007199254740992','https://github.com/sample/repo/issues/2?x=1','https://github.com/sample/repo/pull/2'])assert.equal(parseGitHubResourceUrl(url),null)
  for (const value of good) {
    const parsed = parseGitHubRepositoryUrl(value)
    assert.ok(parsed, value)
    assert.ok(parsed.url.startsWith('https://github.com/'))
    assert.equal(parsed.full_name, parsed.owner + '/' + parsed.name)
  }
  for (const value of [
    null, '', 'sample/repo', 'http://github.com/sample/repo',
    'https://www.github.com/sample/repo', 'https://github.com.evil.test/sample/repo',
    'https://github.com@evil.test/sample/repo',
    'https://user@github.com/sample/repo', 'https://github.com:443/sample/repo',
    'https://github.com/sample/repo?foo=bar', 'https://github.com/sample/repo#readme',
    'https://github.com/sample/repo/issues/2',
    'https://github.com/sample/repo%2Fother', 'https://github.com/sample/%2e%2e',
    'https://github.com/-bad/repo', 'https://github.com/a-/repo',
    'https://github.com/a/..', 'https://github.com/a/.',
    'https://github.com/a/b//', 'https://github.com/a/b/../../bad',
  ]) assert.equal(parseGitHubRepositoryUrl(value), null, String(value))
})


test('canonical ordinary links and reserved namespace precedence',()=>{
 for(const kind of ['config','channels','members','issues']){
  assert.equal(resourcePath('topic','repo',kind),null)
  assert.equal(repositoryLinkPath('/topic/repo/'+kind),null)
 }
 for(const owner of ['api','assets','playground','API','ASSETS','Playground']){
  assert.equal(resourcePath(owner,'repo'),null)
  assert.equal(repositoryLinkPath('/'+owner+'/repo/issues/1'),null)
  assert.equal(parseGitHubResourceUrl('https://github.com/'+owner+'/repo'),null)
 }
 assert.equal(resourcePath('topic','repo'),'/topic/repo')
 assert.equal(repositoryLinkPath('/topic/repo/issues/1'),'/topic/repo/issues/1')
 assert.equal(repositoryLinkPath('/topic/repo/members/register'),'/topic/repo/members/register')
 assert.equal(resourcePath('repo','config','topic'),'/topic/repo/config')
 assert.equal(parseGitHubResourceUrl('https://github.com/repo/config/blob/main/topics.config.yaml')?.path,'/repo/config/config/topic')
 for(const kind of ['venture','labourchain','topic']){
  assert.equal(repositoryLinkPath('/sample/repo/CONFIG/'+kind.toUpperCase()),'/sample/repo/config/'+kind)
  assert.equal(parseGitHubResourceUrl('https://github.com/sample/repo/blob/main/'+(kind==='topic'?'topics':kind)+'.config.yaml')?.path,'/sample/repo/config/'+kind)
 }
 assert.equal(repositoryLinkPath('/sample/repo/config/unknown'),null)
 assert.equal(repositoryLinkPath('/sample/repo/issues/0'),null)
 assert.equal(repositoryLinkPath('/sample/repo/issues/9007199254740992'),null)
 assert.equal(repositoryLinkPath('/sample/repo/issues/1?x=1'),null)
})

test('repository switching and revocation affect the actual browser store without stale data or undispatched probes',async()=>{
  const calls=[],updates=[]
  let finish,revoked=false
  const delayed=new Promise(resolve=>{finish=resolve})
  const api=createRepoIssuesApi(async(address,init)=>{
    calls.push({address:String(address),signal:init.signal,method:init.method||'GET',credentials:init.credentials})
    if(address==='/api/issues?owner=sample&repo=repo')return delayed
    if(address==='/api/issues?owner=sample&repo=other'){
      if(revoked)return Response.json({state:'repo_access_required',error:'Access revoked'},{status:403})
      return Response.json({issues:[{number:2,title:'Current issue',comments:1,html_url:'https://github.com/sample/other/issues/2'}]},{headers:{'X-LabourChain-Repository-Access':'installed'}})
    }
    throw Error('Unexpected browser request')
  })
  const store=createRepoIssuesStore(api)
  const unsubscribe=store.subscribe(()=>updates.push(store.getSnapshot()))
  try{
    await store.refresh()
    assert.deepEqual(calls,[])
    const abandoned=store.connect('https://github.com/sample/repo')
    assert.equal(calls.length,1)
    await store.connect('https://github.com/sample/other')
    assert.equal(calls[0].signal.aborted,true)
    const current=store.getSnapshot()
    assert.equal(current.selected,'sample/other')
    assert.deepEqual(current.issues,[{number:2,title:'Current issue',comments:1,html_url:'https://github.com/sample/other/issues/2'}])
    finish(Response.json({issues:[{number:99,title:'Abandoned',comments:0,html_url:'https://github.com/sample/repo/issues/99'}]}))
    await abandoned
    assert.equal(store.getSnapshot(),current)
    revoked=true
    await store.refresh()
    assert.equal(store.getSnapshot().availability,'repo_access_required')
    assert.deepEqual(store.getSnapshot().issues,[])
    assert.equal(store.getSnapshot().selected,'')
    assert.equal(current.issues[0].title,'Current issue')
    assert.ok(updates.some(state=>state.selected==='sample/other'))
    await store.connect('https://github.com/sample/repo/issues/1')
    assert.equal(store.getSnapshot().availability,'invalid_target')
    assert.deepEqual(calls.map(x=>[x.address,x.method,x.credentials]),[
      ['/api/issues?owner=sample&repo=repo','GET','same-origin'],
      ['/api/issues?owner=sample&repo=other','GET','same-origin'],
      ['/api/issues?owner=sample&repo=other','GET','same-origin'],
    ])
  }finally{unsubscribe();store.dispose()}
})

test('unconfirmed and missing read headers remain readable without claiming installation',async()=>{
 let header='unconfirmed'
 const api=createRepoIssuesApi(async()=>Response.json({issues:[]},
   {headers:header?{'X-LabourChain-Repository-Access':header}:{}}))
 const store=createRepoIssuesStore(api)
 try{
  await store.connect('https://github.com/sample/repo')
  assert.equal(store.getSnapshot().availability,'read_only')
  assert.equal(store.getSnapshot().selected,'sample/repo')
  header=''
  await store.refresh()
  assert.equal(store.getSnapshot().availability,'read_unknown')
  header='installed'
  await store.refresh()
  assert.equal(store.getSnapshot().availability,'connected')
 }finally{store.dispose()}
})

test('same-target transient failures retain only the previous list and never grant interaction',async()=>{
 let status=200,reads=0
 const clock=Date.now
 const api=createRepoIssuesApi(async()=>{reads++;return status===200?Response.json({issues:[issue]},
   {headers:{'X-LabourChain-Repository-Access':'installed'}}):Response.json({error:'controlled '+status},{status})})
 const store=createRepoIssuesStore(api)
 try{
  await store.connect('https://github.com/sample/repo')
  for(const failure of [429,503]){
   status=failure;await store.refresh()
   assert.equal(store.getSnapshot().availability,'stale')
   assert.deepEqual(store.getSnapshot().issues,[issue])
   assert.equal(store.getSnapshot().error,'controlled '+failure)
   if(failure===429){
    const before=reads;status=503;await store.refresh()
    assert.equal(reads,before);assert.equal(store.getSnapshot().availability,'stale')
    assert.deepEqual(store.getSnapshot().issues,[issue])
    const later=clock()+61000;Date.now=()=>later
   }
  }
  status=200;await store.refresh()
  assert.equal(store.getSnapshot().availability,'connected')
  status=403;await store.refresh()
  assert.deepEqual(store.getSnapshot().issues,[])
  status=503;await store.connect('https://github.com/sample/other')
  assert.deepEqual(store.getSnapshot().issues,[])
 }finally{Date.now=clock;store.dispose()}
})
test('logged-in unconfirmed fixture permits reading but denies strict lookup, verification and creation',async()=>{
 const {createRepoPanelFixtureApi}=await vite.ssrLoadModule('/apps/playground/src/repo-panel-fixture.tsx')
 const api=createRepoPanelFixtureApi(new URLSearchParams('fixtureCase=unconfirmed&fixtureAuth=1'))
 assert.equal(await api.getSession(signal()),true)
 const before=await api.getIssues('sample','repo',signal())
 assert.equal(before.repositoryAccess,'unconfirmed')
 await assert.rejects(api.getRepositories(signal(),repo),{status:403,state:'repo_access_required'})
 await assert.rejects(api.verify('sample','repo',signal()),{status:403,state:'repo_access_required'})
 await assert.rejects(api.createIssue(repo,'Forbidden','',signal()),{status:403,state:'repo_access_required'})
 assert.deepEqual(await api.getIssues('sample','repo',signal()),before)
})

test('concurrent session reads share one transport without sharing an aborted caller or caching authentication',async()=>{
 const {readSessionStatus}=await vite.ssrLoadModule('/plugins/github-access/src/access.ts')
 let count=0,finish
 const request=()=>{count++;return new Promise(resolve=>{finish=resolve})}
 const abandoned=new AbortController(),active=new AbortController()
 const first=readSessionStatus(abandoned.signal,request),second=readSessionStatus(active.signal,request)
 assert.equal(count,1)
 abandoned.abort()
 await assert.rejects(first,{name:'AbortError'})
 finish(Response.json({authenticated:true}))
 assert.equal(await second,true)
 const third=readSessionStatus(new AbortController().signal,request)
 assert.equal(count,2)
 finish(Response.json({authenticated:false}))
 assert.equal(await third,false)
})

test('session change cancels every pending session caller and ignores old transport completion',async()=>{
 const {readSessionStatus}=await vite.ssrLoadModule('/plugins/github-access/src/access.ts')
 const {emitSessionChanged}=await vite.ssrLoadModule('/plugins/shared/src/session-change.ts')
 const previous=globalThis.window
 globalThis.window=new EventTarget()
 try{
  const requests=[]
  const request=(_url,init)=>new Promise(resolve=>requests.push({resolve,signal:init.signal}))
  const one=readSessionStatus(signal(),request),two=readSessionStatus(signal(),request)
  const rejected=Promise.all([assert.rejects(one,{name:'AbortError'}),assert.rejects(two,{name:'AbortError'})])
  emitSessionChanged();await rejected
  assert.equal(requests.length,1);assert.equal(requests[0].signal.aborted,true)
  const next=readSessionStatus(signal(),request)
  requests[0].resolve(Response.json({authenticated:true}))
  requests[1].resolve(Response.json({authenticated:false}))
  assert.equal(await next,false)
  const abandoned=new AbortController(),other=new AbortController()
  const a=readSessionStatus(abandoned.signal,request),b=readSessionStatus(other.signal,request)
  const all=Promise.all([assert.rejects(a,{name:'AbortError'}),assert.rejects(b,{name:'AbortError'})])
  abandoned.abort();other.abort();await all
  assert.equal(requests[2].signal.aborted,true)
  const fresh=readSessionStatus(signal(),request)
  requests[2].resolve(Response.json({authenticated:false}))
  requests[3].resolve(Response.json({authenticated:true}))
  assert.equal(await fresh,true)
 }finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous}
})

test('formal personal project browser API validates exact actor, page, public DTO and bounded metadata',async()=>{
 const {createPersonalProjectsApi}=await vite.ssrLoadModule('/plugins/public-entries/client.ts')
 const project={id:77,owner:'member',repo:'project',full_name:'member/project',html_url:'https://github.com/member/project',archived:false}
 const value={state:'personal_projects',actorId:42,page:1,items:[project],hasNext:true,windowExhausted:false}
 let response,calls=0
 const api=createPersonalProjectsApi(async(url,init)=>{
  calls++;assert.equal(url,'/api/repos?view=personal_projects&actorId=42&page=1')
  assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.method,undefined)
  return response
 })
 for(const bad of [{...value,actorId:43},{...value,page:2},{...value,state:['personal_projects']},{...value,total_count:500},
  {...value,items:[{...project,html_url:'https://evil.test/member/project'}]},{...value,items:[{...project,permissions:{admin:true}}]},
  {...value,items:[project,project]},{...value,windowExhausted:true},{...value,hasNext:'true'}]){
  response=Response.json(bad);await assert.rejects(api.page(42,1,signal()))
 }
 response=Response.json(value)
 assert.deepEqual(await api.page(42,1,signal()),{actorId:42,page:1,items:[project],hasNext:true,windowExhausted:false})
 response=Response.json({state:'rate_limited',error:'limited'},{status:429,headers:{'Retry-After':'9'}})
 await assert.rejects(api.page(42,1,signal()),{status:429,state:'rate_limited',retryAfter:'9'})
 const before=calls;await assert.rejects(api.page(42,6,signal()),{status:400});assert.equal(calls,before)
})


 test('formal verify ports share only a pending actor/target flight, cancel independently and reject old session completion',async()=>{
 const {createIssueDetailApi}=await vite.ssrLoadModule('/plugins/issue-detail/src/service.ts')
 const {emitSessionChanged}=await vite.ssrLoadModule('/plugins/shared/src/session-change.ts')
 const previous=globalThis.window
 globalThis.window=new EventTarget()
 const calls=[]
 const request=(url,init)=>new Promise(resolve=>calls.push({url,signal:init.signal,resolve}))
 const panel=createRepoIssuesApi(request),detail=createIssueDetailApi(request)
 const response=(id=42,repo='repo')=>Response.json({user:{id,login:'member'},repository:{full_name:'sample/'+repo,accessible:true,permissions:null}})
 try{
  const abandoned=new AbortController()
  const a=panel.verify('sample','repo',abandoned.signal,42),b=detail.verify('SAMPLE','REPO',signal(),42)
  assert.equal(calls.length,1,'two formal service ports share the same GET')
  abandoned.abort();await assert.rejects(a,{name:'AbortError'});assert.equal(calls[0].signal.aborted,false)
  calls[0].resolve(response());assert.equal((await b).user.id,42)
  const fresh=panel.verify('sample','repo',signal(),42)
  const other=detail.verify('sample','repo',signal(),43)
  const elsewhere=panel.verify('sample','other',signal(),42)
  assert.equal(calls.length,4,'completed permission, other actor and other target are not reused')
  const rejected=Promise.all([fresh,other,elsewhere].map(p=>assert.rejects(p,{name:'AbortError'})))
  emitSessionChanged();await rejected
  assert.ok(calls.slice(1).every(c=>c.signal.aborted))
  const current=detail.verify('sample','repo',signal(),42)
  assert.equal(calls.length,5)
  calls[1].resolve(response(99));calls[2].resolve(response(43));calls[3].resolve(response(42,'other'))
  calls[4].resolve(response());assert.equal((await current).user.id,42)
  const limiter=panel.verify('sample','repo',signal(),42)
  calls[5].resolve(Response.json({error:'limited',state:'rate_limited'},{status:429,headers:{'Retry-After':'60'}}))
  await assert.rejects(limiter,{status:429,retryAfter:'60'})
  await assert.rejects(detail.verify('sample','repo',signal(),42),{status:429,state:'rate_limited'})
  assert.equal(calls.length,6,'known wait prevents another wire GET')
  const independent=panel.verify('sample','repo',signal(),43)
  assert.equal(calls.length,7);calls[6].resolve(response(43));assert.equal((await independent).user.id,43)
 }finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous}
})
test('recovery discovery never probes for anonymous or blocked personal installation and deduplicates installed target probes',async()=>{
 const {inspectRepoAccess}=await vite.ssrLoadModule('/plugins/github-access/src/access.ts')
 for(const status of ['anonymous','not_installed','suspended','unknown']){
  const calls=[]
  const request=async url=>{calls.push(url);return Response.json(status==='anonymous'?{authenticated:false}:{authenticated:true,user:{id:42,login:'member'},accountInstallation:{state:status}})}
  const result=await inspectRepoAccess('sample','repo',signal(),request)
  assert.equal(result.state,status==='anonymous'?'login_required':status==='not_installed'?'account_installation_required':status==='suspended'?'account_installation_suspended':'account_installation_unknown')
  assert.deepEqual(calls,['/api/github-session'])
 }
 const calls=[]
 let release
 const request=async url=>{
  calls.push(url)
  if(url==='/api/github-session')return Response.json({authenticated:true,user:{id:42,login:'member'},accountInstallation:{state:'installed'}})
  return new Promise(resolve=>{release=resolve})
 }
 const one=inspectRepoAccess('sample','repo',signal(),request),two=inspectRepoAccess('sample','repo',signal(),request)
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(calls,['/api/github-session','/api/github-installation-probe?owner=sample&repo=repo'])
 release(Response.json({state:'connected',repository:'sample/repo'}))
 assert.deepEqual(await Promise.all([one,two]),[{state:'connected'},{state:'connected'}])
})


// Run the actual production read handlers with signed fixture cookies, real App JWT
// generation, and controlled upstream HTTP. The browser ports receive their actual Responses.
test('B2 real verify/recovery/config/Topic GETs preserve upstream deadlines and stop scoped retry transport',async()=>{
 const {generateKeyPairSync,randomBytes}=await import('node:crypto')
 const {sessionCookie}=await import('../api/_oauth.mjs')
 const verify=(await import('../api/github-verify.mjs')).default
 const recovery=(await import('../api/_github-installation-probe.mjs')).default
 const {createVentureConfigHandler}=await import('../plugins/repo-config/server/_venture-config.mjs')
 const {createTopicConfigEndpoint}=await import('../api/_topic-config.mjs')
 const {createTopicReportEndpoint}=await import('../api/_topic-report.mjs')
 const {createTopicPageEndpoint}=await import('../api/_topic-page.mjs')
 const {createTopicProjectsEndpoint}=await import('../api/_topic-projects.mjs')
 const {createTopicSourceStore}=await import('../plugins/topic-page/server/_topic-source.mjs')
 const {topicReadFixture}=await import('./helpers/topic-read-fixture.mjs')
 const {ventureFile,operationsIssue,projectHead}=await import('./helpers/project-wire-fixture.mjs')
 const {createRepoConfigApi}=await vite.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {inspectRepoAccess}=await vite.ssrLoadModule('/plugins/github-access/src/access.ts')
 const origin='https://labour.test',route={owner:'sample',repo:'repo'},base='/repos/sample/repo'
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048}),key=randomBytes(32)
 const env={GITHUB_APP_ID:'1234',GITHUB_APP_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),
  GITHUB_APP_CLIENT_ID:'Iv1234.fixture',GITHUB_APP_CLIENT_SECRET:'fixture-secret',
  VERCEL:'1',VERCEL_ENV:'production',GITHUB_OAUTH_COOKIE_KEY:key.toString('base64url')}
 const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]])),originalFetch=globalThis.fetch,clock=Date.now
 const cookie=sessionCookie('fixture-user-token',3600,key,origin).split(';')[0]
 const target={id:50,private:false,full_name:'sample/repo',default_branch:'main',has_issues:true,owner:{login:'sample',type:'User'},permissions:{admin:true,push:true}}
 const install={id:77,account:{login:'sample'},suspended_at:null,permissions:{contents:'write',issues:'write',pull_requests:'write'}}
 const upstream=[],wire=[]
 let limitPath='',limitStatus=429,now=clock(),limitMessage='secondary rate limit'
 const retrySeconds='5',reset=()=>String(Math.floor(now/1000)+9)
 const limited=()=>Response.json({message:limitMessage},{status:limitStatus,headers:{'Retry-After':retrySeconds,'X-RateLimit-Reset':reset(),'X-RateLimit-Remaining':'0'}})
 const fetcher=async(address,init={})=>{
  const u=new URL(address),p=u.pathname,method=init.method||'GET'
  upstream.push({p,method,query:u.search})
  if(p===limitPath)return limited()
  if(p==='/user')return Response.json({id:42,login:'worker',type:'User'})
  if(p==='/users/worker/installation')return Response.json({id:71,account:{id:42,login:'worker',type:'User'},suspended_at:null})
  if(p===base)return Response.json(target)
  if(p===base+'/installation'||p==='/app/installations/77')return Response.json(install)
  if(p==='/user/installations/77/repositories')return Response.json({repositories:[target],total_count:1})
  if(p==='/app/installations/77/access_tokens'){assert.equal(method,'POST');return Response.json({token:'fixture-read-token'},{status:201})}
  assert.equal(method,'GET')
  if(p===base+'/branches/main')return Response.json({name:'main',commit:{sha:projectHead},protected:false})
  if(p===base+'/contents/venture.config.yaml')return Response.json(ventureFile())
  if(p===base+'/contents/labourchain.config.yaml')return Response.json({}, {status:404})
  if(p===base+'/contents/topics.config.yaml')return Response.json({type:'file',path:'topics.config.yaml',encoding:'base64',size:Buffer.byteLength('topic: labourchain\n'),sha:'c'.repeat(40),content:Buffer.from('topic: labourchain\n').toString('base64')})
  if(p===base+'/issues/12')return Response.json(operationsIssue('sample','repo'))
  if(p===base+'/rules/branches/main')return Response.json([])
  throw Error('Unexpected upstream '+p)
 }
 function transport(handlers){
  return async(url,init={})=>{
   const u=new URL(url,origin);wire.push(u.pathname+u.search)
   assert.equal(init.method||'GET','GET')
   if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:42,login:'worker'},accountInstallation:{state:'installed'}})
   const handler=handlers[u.pathname];assert.ok(handler,'unexpected browser '+u.pathname)
   return handler.fetch(productionRequest(u,{headers:{cookie},signal:init.signal}))
  }
 }
 function advance(ms){now+=ms}
 const assertWait=async(call)=>{
  await assert.rejects(call(),{status:429,retryAfter:retrySeconds,rateLimitReset:reset()})
  const n=wire.length,m=upstream.length
  advance(6000) // Retry-After elapsed, but reset is still in the future.
  await assert.rejects(call(),{status:429})
  assert.equal(wire.length,n);assert.equal(upstream.length,m)
  advance(5000)
 }
 try{
  Object.assign(process.env,env);globalThis.fetch=fetcher;Date.now=()=>now
  for(const [path,status] of [[base+'/installation',429],['/user/installations/77/repositories',429],['/user/installations/77/repositories',403]]){
   limitPath=path;limitStatus=status
   const api=createRepoIssuesApi(transport({'/api/github-verify':verify}))
   const call=()=>api.verify('sample','repo',signal(),42)
   await assertWait(call);limitPath='';assert.equal((await call()).repository.accessible,true)
  }
  // Ordinary permission failure must remain a 403 and must not become a deadline.
  const ordinary=async(address,init)=>new URL(address).pathname==='/user/installations/77/repositories'?Response.json({message:'Forbidden'},{status:403}):fetcher(address,init)
  globalThis.fetch=ordinary
  const normal=createRepoIssuesApi(transport({'/api/github-verify':verify}))
  await assert.rejects(normal.verify('sample','repo',signal(),42),{status:403})
  globalThis.fetch=fetcher
  limitPath=base+'/installation';limitStatus=403
  const recoveryRequest=transport({'/api/github-installation-probe':recovery})
  const recover=()=>inspectRepoAccess('sample','repo',signal(),recoveryRequest)
  assert.deepEqual(await recover(),{state:'rate_limited',retryAfter:retrySeconds,rateLimitReset:reset()})
  let n=wire.filter(x=>x.startsWith('/api/github-installation-probe')).length,m=upstream.length
  advance(6000);assert.equal((await recover()).state,'rate_limited')
  assert.equal(wire.filter(x=>x.startsWith('/api/github-installation-probe')).length,n);assert.equal(upstream.length,m)
  advance(5000);limitPath='';assert.equal((await recover()).state,'connected')

  // Actual config summary has three already-started file reads, no follow-up
  // Venture source read after the sibling 429. Preserve independent module results.
  const config=createRepoConfigApi(transport({'/api/repo-config':createVentureConfigHandler({fetcher})}))
  limitPath=base+'/contents/topics.config.yaml';limitStatus=403
  let start=upstream.length
  const summary=await config.getSummary('sample','repo',signal(),42)
  assert.equal(summary.modules.topic.status,429)
  assert.equal(summary.modules.topic.retryAfter,retrySeconds)
  assert.equal(summary.modules.topic.rateLimitReset,reset())
  assert.equal(summary.modules.labourchain.state,'config_missing')
  assert.equal(summary.modules.venture.state,'error')
  const partial=upstream.slice(start)
  assert.equal(partial.filter(c=>c.p===base+'/contents/venture.config.yaml').length,1)
  assert.ok(!partial.some(c=>c.p===base+'/issues/12'))
  n=wire.length;m=upstream.length
  await assert.rejects(config.get('sample','repo',signal(),'capability',42),{status:429})
  advance(6000)
  await assert.rejects(config.getSummary('sample','repo',signal(),42),{status:429})
  assert.equal(wire.length,n);assert.equal(upstream.length,m)
  advance(5000);limitPath=base+'/rules/branches/main';limitStatus=429
  const snapshot=await config.get('sample','repo',signal(),'capability',42)
  assert.equal(snapshot.capability.status,429);assert.equal(snapshot.capability.canSaveConfig,false)
  assert.equal(snapshot.capability.retryAfter,retrySeconds);assert.equal(snapshot.capability.rateLimitReset,reset())
  n=wire.length;m=upstream.length
  await assert.rejects(config.getSummary('sample','repo',signal(),42),{status:429})
  assert.equal(wire.length,n);assert.equal(upstream.length,m)
  advance(11000);limitPath='';assert.equal((await config.getSummary('sample','repo',signal(),42)).modules.venture.state,'ready')

  // Public REST and Raw, then Search: real source/store and actual browser scope.
  let sourceFailure='repository',searchFailure=false
  const mock=topicReadFixture({projects:null,config:'topic: labourchain\nwhitelist: false\n',
   intercept:u=>sourceFailure==='repository'&&u.pathname===base||sourceFailure==='raw'&&u.hostname==='raw.githubusercontent.com'?limited():undefined,
   search:()=>searchFailure?limited():{total_count:0,incomplete_results:false,items:[]}})
  const store=createTopicSourceStore({fetcher:mock.fetcher})
  const topic=createTopicPageApi(transport({'/api/topic-page':createTopicPageEndpoint({fetcher:mock.fetcher,store}),
   '/api/topic-projects':createTopicProjectsEndpoint({fetcher:mock.fetcher,store}),
   '/api/topic-config':createTopicConfigEndpoint({fetcher}),
   '/api/topic-report':createTopicReportEndpoint({fetcher})}))
  for(const mode of ['repository','raw']){
   sourceFailure=mode;limitStatus=403
   await assertWait(()=>topic.getSnapshot(route,signal(),true))
  }
  sourceFailure='';const source=await topic.getSnapshot(route,signal(),true)
  searchFailure=true;limitStatus=429
  await assertWait(()=>topic.getProjects(route,1,signal(),0,source.headSha))
  searchFailure=false;assert.deepEqual((await topic.getProjects(route,1,signal(),0,source.headSha)).items,[])
  limitPath=base+'/contents/topics.config.yaml';limitStatus=403
  await assertWait(()=>topic.getConfigCapability(route,signal(),42))
  limitPath='';assert.equal((await topic.getConfigCapability(route,signal(),42)).canSave,true)
  for(const path of [base+'/installation','/app/installations/77','/user/installations/77/repositories']){
   limitPath=path;limitStatus=403
   await assertWait(()=>topic.getReportTarget(route,signal(),42))
   limitPath='';assert.ok(await topic.getReportTarget(route,signal(),42))
  }
  assert.ok(upstream.every(c=>c.method==='GET'||c.p==='/app/installations/77/access_tokens'))
 }finally{
  Date.now=clock;globalThis.fetch=originalFetch
  for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v}
 }
})
