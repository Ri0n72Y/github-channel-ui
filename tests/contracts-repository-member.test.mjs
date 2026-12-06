import { productionRequest } from './helpers/production-request.mjs'
import {observeHttp} from './helpers/observe-http.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import feedEndpoint from '../api/_repo-feed.mjs'
import homeEndpoint from '../api/_repo-home.mjs'
import permissionEndpoint from '../api/_repo-member-permission.mjs'
import registerEndpoint from '../api/_repo-member-register.mjs'
import { seal, SESSION_COOKIE } from '../api/_oauth.mjs'
import {parseVentureConfig} from '../plugins/repo-home/src/venture-domain.mjs'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = randomBytes(32)
const credentials = {
  GITHUB_APP_ID: '123456',
  GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  GITHUB_APP_CLIENT_ID: 'Iv1234567.mock',
  GITHUB_APP_CLIENT_SECRET: 'mock-secret',
  VERCEL:'1',VERCEL_ENV:'production',
  GITHUB_OAUTH_COOKIE_KEY: key.toString('base64url'),
}
const repo = { id: 50, private: false, full_name: 'octocat/hello',
  owner: { login: 'octocat', type: 'User' }, name: 'hello', default_branch: 'main',
  html_url: 'https://github.com/octocat/hello', description: null }
const headers = { 'Content-Type': 'application/json' }
const response = (status, data, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { ...headers, ...extra },
})
function makeGitHubMock(options = {}) {
  const calls = [], writes = []
  let conflicted = false, installationChecks=0
  const toConfig=team=>JSON.stringify({version:1,updates:12,team:team?JSON.parse(team).members:[],description:'Keep project',namespaces:{channel:['review']}})
  let content=options.missing?null:toConfig(options.team),head='a'.repeat(40),sha='b'.repeat(40)
  const branches=new Map(),base='/repos/octocat/hello'
  const ventureFile=(text,fileSha)=>text===null?response(404,{}):response(200,{type:'file',path:'venture.config.yaml',sha:fileSha,size:Buffer.byteLength(text),encoding:'base64',content:Buffer.from(text).toString('base64')})
  const fetcher = observeHttp(async (url, init = {}) => {
    const u = new URL(url)
    assert.equal(u.host, 'api.github.com', 'all upstream GitHub calls are absolute API endpoints')
    const path = decodeURIComponent(u.pathname), method = init.method || 'GET'
    calls.push({ method, path, query: u.search, auth: init.headers?.Authorization })
    if (['PUT','POST','PATCH','DELETE'].includes(method)) writes.push({ method, path, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : undefined })
    if (method === 'GET' && path === '/repos/octocat/hello') return response(200, repo)
    if (method === 'GET' && path === '/repos/octocat/hello/installation') {
      installationChecks++
      if(options.revokeAt===installationChecks)return response(404,{message:'Not Found'})
      return response(200,{ id: 17, account: { login: 'octocat' }, suspended_at: null })
    }
    if(method==='POST'&&path==='/app/installations/17/access_tokens'){
      assert.deepEqual(JSON.parse(init.body).repository_ids,[50]);return response(201,{token:method+'-installation-token'})
    }
    if (method === 'GET' && path === '/repos/octocat/hello/branches/main') return response(200,
      { name: 'main', protected: options.protected !== false, commit: { sha: head } })
    if (method === 'GET' && path === '/repos/octocat/hello/rules/branches/main') {
      if (options.rulesFail) return response(options.rulesFail, { message: 'Rules unavailable' })
      return response(200, options.rules || [])
    }
    if (method === 'GET' && path === '/app/installations/17') return response(200,
      { id: 17, account: { login: 'octocat' }, suspended_at: null,
        permissions: { issues: 'read', contents: options.contents || 'write',
          pull_requests: options.pull_requests || 'write', metadata: 'read' } })
    if(path==='/users/operator/installation'){assert.equal(method,'GET');assert.match(init.headers?.Authorization,/^Bearer ey/);return response(options.personalStatus??200,{id:71,account:{id:100,login:'operator',type:'User'},suspended_at:null})}
    if (method === 'GET' && path === '/user') return response(200, { id: 100, login: 'operator',type:'User' })
    if (method === 'GET' && path === '/user/installations/17/repositories') return response(200,
      { repositories: [{ ...repo, permissions: { push: options.push !== false,admin: options.push !== false&&options.admin!==false } }] })
    if (method === 'GET' && path === '/repos/octocat/hello/readme') {
      const body = '# hello\n\n![badge](https://example.org/badge.svg)\n\nThis is the introduction.'
      return response(200, { type: 'file', path: 'README.md', size: Buffer.byteLength(body)+(options.truncatedReadme?1:0),
        encoding: 'base64', content: Buffer.from(body).toString('base64') })
    }
    if(method==='GET'&&path===base+'/contents/venture.config.yaml'){
      const ref=u.searchParams.get('ref'),branch=[...branches.values()].find(x=>x.head===ref&&ref!==head)
      if(branch)return ventureFile(branch.content,branch.sha)
      assert.equal(ref,head);return ventureFile(content,sha)
    }
    if(method==='GET'&&path===base+'/issues/12')return response(200,{id:121,number:12,state:'open',locked:true,labels:[],comments:0,updated_at:'2026-11-30T00:00:00Z',repository_url:'https://api.github.com'+base,html_url:repo.html_url+'/issues/12'})
    if(method==='GET'&&path===base+'/issues/12/comments')return response(200,[])
    if(method==='GET'&&path===base+'/pulls')return response(200,[])
    if(method==='POST'&&path===base+'/git/refs'){
      const body=JSON.parse(init.body),name=body.ref.slice(11);assert.equal(body.sha,head);branches.set(name,{head,sha,content});return response(201,{ref:body.ref,object:{sha:head}})
    }
    if(method==='GET'&&path.startsWith(base+'/git/ref/heads/')){
      const name=path.slice((base+'/git/ref/heads/').length),entry=branches.get(name);return entry?response(200,{ref:'refs/heads/'+name,object:{sha:entry.head}}):response(404,{})
    }
    if(method==='GET'&&path.startsWith(base+'/branches/')){
      const name=path.slice((base+'/branches/').length),entry=branches.get(name);return entry?response(200,{name,protected:false,commit:{sha:entry.head}}):response(404,{})
    }
    if(method==='GET'&&path.startsWith(base+'/rules/branches/'))return response(200,[])
    if(method==='PUT'&&path===base+'/contents/venture.config.yaml'){
      if(options.validation422)return response(422,{message:'Validation Failed: invalid commit payload'})
      if(options.directDenied)return response(403,{message:'Write access denied'})
      if(options.conflict&&!conflicted){conflicted=true;content=toConfig(options.conflictTeam);head='c'.repeat(40);sha='d'.repeat(40);return response(409,{message:'conflict'})}
      const payload=JSON.parse(init.body),entry=branches.get(payload.branch),next=Buffer.from(payload.content,'base64').toString(),saved='e'.repeat(40),file='f'.repeat(40)
      assert.equal(payload.sha,entry?entry.sha:sha)
      if(entry)Object.assign(entry,{head:saved,sha:file,content:next})
      else{assert.equal(payload.branch,'main');head=saved;sha=file;content=next}
      return response(201,{commit:{sha:saved},content:{sha:file}})
    }
    if(method==='POST'&&path===base+'/pulls'){
      const payload=JSON.parse(init.body);return response(201,{number:17,state:'open',html_url:repo.html_url+'/pull/17',head:{ref:payload.head,repo:{full_name:repo.full_name}},base:{ref:payload.base,repo:{full_name:repo.full_name}}})
    }
    throw Error('Unexpected request: ' + method + ' ' + url)
  })
  return { fetcher, calls, writes }
}
async function mocked(options, action) {
  const originalFetch = globalThis.fetch
  const previous = Object.fromEntries(Object.keys(credentials).map(k => [k, process.env[k]]))
  const mock = makeGitHubMock(options)
  Object.assign(process.env, credentials)
  globalThis.fetch = mock.fetcher
  try { return await action(mock) }
  finally {
    globalThis.fetch = originalFetch
    for (const [k, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[k]
      else process.env[k] = value
    }
  }
}
const origin = 'https://labour.example'
const session = () => SESSION_COOKIE + '=' + seal({ token: 'user-token', origin, exp: Date.now() + 60_000 }, 'session', key)
const request = (path, init) => productionRequest(origin + path, init)

const target = 'owner=octocat&repo=hello'
const endpoint = '/api/repo-member-register'
const submit = (member={name:'New'}, extra={}) => registerEndpoint.fetch(request(endpoint,{
  method:'POST',headers:{Origin:origin,Cookie:session(),'Content-Type':'application/json',
    'X-LabourChain-Write':'1',...extra},
  body:JSON.stringify({owner:'octocat',repo:'hello',branch:'main',member,actorId:100,user:'spoofed-login'}),
}))
const permission = () => permissionEndpoint.fetch(request('/api/repo-member-permission?'+target+'&branch=main',{
  headers:{Cookie:session()},
}))
const mutations = mock => mock.writes.filter(w=>!w.path.endsWith('/access_tokens'))
const members = write => {const parsed=parseVentureConfig(Buffer.from(write.body.content,'base64').toString());assert.equal(parsed.state,'ready');assert.equal(parsed.config.updates,12);assert.equal(parsed.config.description,'Keep project');assert.deepEqual(parsed.config.namespaces,{channel:['review']});return parsed.config.team}

test('public home preserves missing Venture independently of README and never substitutes ordinary Issues for operations',async()=>{
  await mocked({missing:true},async mock=>{
    const home=await homeEndpoint.fetch(request('/api/repo-home?'+target+'&branch=main'))
    assert.equal(home.status,200)
    const value=await home.json()
    assert.equal(value.repository.full_name,'octocat/hello')
    assert.equal(value.team.state,'missing')
    assert.equal(value.readme.state,'ready')
    assert.match(value.readme.content,/This is the introduction/)
    const result=await feedEndpoint.fetch(request('/api/repo-feed?'+target+'&page=1'))
    assert.equal(result.status,409)
    const data=await result.json()
    assert.equal(data.state,'project_unavailable');assert.equal(Object.hasOwn(data,'items'),false)
    assert.ok(!mock.calls.some(c=>c.path.endsWith('/issues')))
    assert.deepEqual(mutations(mock),[])
  })
})

test('truncated README is rejected independently of repository and team reads',async()=>{
 await mocked({truncatedReadme:true,missing:true},async mock=>{
  const response=await homeEndpoint.fetch(request('/api/repo-home?'+target+'&branch=main'))
  assert.equal(response.status,200)
  const value=await response.json()
  assert.equal(value.readme.state,'error')
  assert.equal(value.readme.content,undefined)
  assert.equal(value.team.state,'missing')
  assert.deepEqual(mutations(mock),[])
 })
})

test('invalid resource branch or page is rejected before upstream access',async()=>{
  await mocked({},async mock=>{
    assert.equal((await homeEndpoint.fetch(request('/api/repo-home?'+target+'&branch=../main'))).status,400)
    assert.equal((await feedEndpoint.fetch(request('/api/repo-feed?'+target+'&page=0'))).status,400)
    assert.deepEqual(mock.calls,[])
  })
})

test('branch protection and effective PR rules both write only a maintenance branch, attributed to the verified operator',async()=>{
  for(const options of [{protected:true},{protected:false,rules:[{type:'pull_request'}]}]){
    await mocked(options,async mock=>{
      const capability=await permission()
      assert.equal(capability.status,200)
      const grant=await capability.json()
      assert.equal(grant.mode,'pr')
      assert.equal(grant.protected,true)
      const result=await submit({name:'New',role:'Reviewer',links:[]})
      assert.equal(result.status,202)
      const body=await result.json()
      assert.equal(body.status,'pending_pr')
      assert.equal(body.requestedBy,'operator')
      const [ref,file,pr]=mutations(mock)
      assert.deepEqual(mutations(mock).map(w=>[w.method,w.path]),[
        ['POST','/repos/octocat/hello/git/refs'],
        ['PUT','/repos/octocat/hello/contents/venture.config.yaml'],
        ['POST','/repos/octocat/hello/pulls'],
      ])
      assert.match(file.body.branch,/^labourchain\/venture-/)
      assert.equal(ref.body.ref,'refs/heads/'+file.body.branch)
      assert.equal(pr.body.head,file.body.branch)
      assert.equal(pr.body.base,'main')
      assert.match(file.body.message,/Requested by @operator/)
      assert.doesNotMatch(file.body.message,/spoofed-login/)
      assert.deepEqual(members(file).map(({name,role})=>({name,role})),[{name:'New',role:'Reviewer'}])
      assert.ok(mutations(mock).every(w=>w.auth==='Bearer POST-installation-token'))
    })
  }
})

test('a genuine SHA conflict retries against the concurrent document without losing members or changing target',async()=>{
  const old=JSON.stringify({version:1,members:[{id:'old',name:'Previously added'}]})
  const concurrent=JSON.stringify({version:1,members:[
    {id:'old',name:'Previously added'},{id:'other-writer',name:'Concurrent member'},
  ]})
  await mocked({protected:false,conflict:true,team:old,conflictTeam:concurrent},async mock=>{
    const result=await submit()
    assert.equal(result.status,201)
    assert.equal((await result.json()).status,'committed')
    const writes=mutations(mock)
    assert.deepEqual(writes.map(w=>[w.method,w.body.branch,w.body.sha]),[
      ['PUT','main','b'.repeat(40)],['PUT','main','d'.repeat(40)],
    ])
    assert.deepEqual(members(writes[1]).map(p=>p.name),['Previously added','Concurrent member','New'])
    assert.deepEqual(members(writes[1]).slice(0,2).map(p=>p.id),['old','other-writer'])
    assert.ok(writes.every(w=>w.auth==='Bearer POST-installation-token'))
  })
})

test('a displayed capability is not write authorization: missing grants and unknown rules prevent actual registration',async()=>{
  for(const [options,message] of [
    [{contents:'read'},/Contents/],
    [{protected:false,rules:[{type:'pull_request'}],pull_requests:'read'},/Pull requests/],
    [{protected:false,rulesFail:403},/./],
    [{push:false},/./],
  ]){
    await mocked(options,async mock=>{
      const check=await permission()
      assert.equal(check.status,403)
      assert.match((await check.json()).error,message)
      const result=await submit()
      assert.equal(result.status,403)
      assert.deepEqual(mutations(mock),[])
    })
  }
  await mocked({},async mock=>{
    assert.equal((await submit({name:'New'},{Origin:'https://attacker.example'})).status,403)
    assert.deepEqual(mock.calls,[])
  })
})

test('non-conflict PUT failures retain their status without retrying or inventing a PR fallback',async()=>{
  for(const [options,status] of [[{validation422:true},422],[{directDenied:true},403]]){
    await mocked({protected:false,...options},async mock=>{
      const result=await submit()
      assert.equal(result.status,status)
      const data=await result.json()
      if(status===422){
        assert.match(data.error,/Validation Failed/)
        assert.doesNotMatch(data.error,/SHA 冲突/)
      }
      assert.deepEqual(mutations(mock).map(w=>[w.method,w.body.branch]),[['PUT','main']])
    })
  }
})

test('member permission and registration reject revocation at the second strict capability lookup',async()=>{
 for(const operation of [permission,submit]){
  const registering=operation===submit
  // Registration has its own initial writeContext authorization before memberWriteCapability.
  await mocked({revokeAt:registering?3:2},async mock=>{
   const result=await operation()
   assert.equal(result.status,403)
   assert.equal((await result.json()).state,'repo_access_required')
   const lookups=mock.calls.filter(c=>c.method==='GET'&&c.path==='/repos/octocat/hello/installation')
   assert.equal(lookups.length,registering?3:2)
   assert.equal(mock.calls.at(-1),lookups.at(-1),'the revoked installation lookup must be the final upstream request')
   assert.equal(mock.calls.find(c=>c.path==='/user').auth,'Bearer user-token')
   assert.deepEqual(mock.writes,[])
  })
 }
})

test('missing personal installation blocks member capability and registration before any Bot token or business mutation',async()=>{
 for(const personalStatus of [404,429,503])await mocked({personalStatus},async mock=>{
  for(const [index,call] of [permission,submit].entries()){
   mock.calls.length=0;const result=await call(),body=await result.json()
   assert.equal(body.state,personalStatus===404?'account_installation_required':'account_installation_unknown')
   assert.equal(body.outcomeUnknown,false)
   if(personalStatus===429){
    assert.equal(result.status,429)
    assert.deepEqual(mock.calls.map(c=>c.path),index===0?['/user','/users/operator/installation']:['/user'],'active App quota wait prevents another installation GET, never authorizes a write')
   }else assert.deepEqual(mock.calls.map(c=>c.path),['/user','/users/operator/installation'])
   assert.deepEqual(mock.writes,[])
  }
 })
})
