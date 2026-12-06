import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'


import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import {observeHttp} from './helpers/observe-http.mjs'
import { configSnapshot } from './helpers/config-wire-fixture.mjs'

const h = React.createElement
const appSession=(authenticated,actor=1)=>({authenticated,actor:authenticated?actor:null,installation:authenticated?'installed':'unknown'})
const sessionWire=(authenticated,id=1,login='operator')=>authenticated?{authenticated:true,user:{id,login,avatarUrl:null},accountInstallation:{state:'installed'}}:{authenticated:false}
const installedHeaders={'X-LabourChain-Repository-Access':'installed'}
const installedData=value=>Object.defineProperty(value,'repositoryAccess',{value:'installed'})
const verifiedRepo=(owner,repo,push=true)=>({user:{id:1,login:'operator'},repository:{full_name:owner+'/'+repo,accessible:true,permissions:{push,admin:push,maintain:false,triage:false,pull:true}}})
const authorizedIssueApi={getSession:async()=>true,getAppSession:async()=>appSession(true),verify:async(o,r)=>verifiedRepo(o,r)}
const fixtureProjectApi={getHome:async(owner,repo)=>({repositoryAccess:'installed',repository:{full_name:owner+'/'+repo,name:repo},branch:'main',venture:{state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),updates:12},readme:{state:'missing'},team:{state:'empty',members:[]}})}
const fixtureChannelsApi={getChannels:async()=>({state:'ready',repositoryAccess:'installed',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),channels:['ideas','other'].map(name=>({label:'channel:'+name,name,labelReady:true,issue:null}))})}
const dom = new JSDOM('<!doctype html><html><body></body></html>', {url:'https://local.test'})
for (const name of ['window','document','HTMLElement','Node','Event','MouseEvent','localStorage','HTMLInputElement','HTMLTextAreaElement','FormData'])
  globalThis[name] = dom.window[name]
const {createRoot} = await import('react-dom/client')
const {MemoryRouter, Routes, Route, useParams, useNavigate, useLocation} = await import('react-router')
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.IntersectionObserver = class {observe(){} disconnect(){}}
window.matchMedia = () => ({matches:false,addEventListener(){},removeEventListener(){}})
window.confirm = () => true
const deferred = () => {
  let resolve, reject
  const promise = new Promise((a,b) => {resolve=a;reject=b})
  return {promise,resolve,reject}
}
const flush = async () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
let server, Home, Issue, Member, Members, Config, configFixture, RepoPanel, makeRepoStore, CreateIssue, createIssueDetailApi, createRepoIssuesApi
before(async () => {
 server=await createServer({root:process.cwd(),configFile:false,logLevel:'silent',plugins:[react()],server:{middlewareMode:true}})
 Home=(await server.ssrLoadModule('/plugins/repo-home/src/RepoHomePage.tsx')).default
 CreateIssue=(await server.ssrLoadModule('/plugins/repo-home/src/RepoIssueCreatePage.tsx')).default
 Issue=(await server.ssrLoadModule('/plugins/issue-detail/src/IssueDetailPage.tsx')).default
 Member=(await server.ssrLoadModule('/plugins/repo-home/src/MemberRegisterPage.tsx')).default
 Members=(await server.ssrLoadModule('/plugins/repo-home/src/MembersPage.tsx')).default
 Config=(await server.ssrLoadModule('/plugins/repo-config/src/ConfigPage.tsx')).default
 configFixture=(await server.ssrLoadModule('/apps/playground/src/config-fixture.ts')).createRepoConfigFixtureService
 RepoPanel=(await server.ssrLoadModule('/plugins/repo-panel/src/index.tsx')).RepoPanel
 makeRepoStore=(await server.ssrLoadModule('/plugins/repo-issues/src/index.ts')).createRepoIssuesStore
 createIssueDetailApi=(await server.ssrLoadModule('/plugins/issue-detail/src/service.ts')).createIssueDetailApi
 createRepoIssuesApi=(await server.ssrLoadModule('/plugins/repo-issues/src/api.ts')).createRepoIssuesApi
})
beforeEach(()=>window.sessionStorage.clear())
after(async () => {await server?.close();dom.window.close()})
// Mount resource routes through their actual Cordis plugin registration.
// A direct render is reserved for independently owned components/host slots.
async function mount(path, route, Component, prop) {
 const host=document.createElement('div')
 document.body.append(host)
 const root=createRoot(host)
 let navigate,location,core,fiber,issueFiber
 function Nav(){navigate=useNavigate();location=useLocation();return null}
 const fixtureConfig=prop.configApi??{getSessionActor:async()=>1,getAppSession:async()=>appSession(true),get:async()=>({state:'ready',branch:'main',capability:{state:'denied',canPublish:false}})}
 const pluginFactory=Component===Issue?['issue-detail','createIssueDetailPlugin',prop.service,prop.projectApi??fixtureProjectApi]:
   Component===Config?['repo-config','createRepoConfigPlugin',prop.api,{helpHref:prop.helpHref}]:
   Component===CreateIssue?['repo-home','createRepoHomePlugin',undefined,{issueApi:prop.api,projectApi:prop.projectApi??fixtureProjectApi,channelsApi:prop.channelsApi??fixtureChannelsApi}]:
   [Home,Member,Members].includes(Component)&&!Object.hasOwn(prop,'coverUrl')?
     ['repo-home','createRepoHomePlugin',prop.api,{issueApi:prop.issueApi??authorizedIssueApi,configApi:fixtureConfig,creationApi:prop.creationApi,projectApi:prop.projectApi??fixtureProjectApi}]:
   route==='/:owner/:repo/config/topic'?['repo-config','createRepoConfigPlugin',undefined,{topicApi:prop.api}]:
   route==='/topic/:owner/:repo'?['topic-page','createTopicPagePlugin',prop.api]:null
 let entry
 try{
  if(pluginFactory){
   const {Context}=await import('@deepseek-ai/cordis')
   const {ReactUIService,App}=await server.ssrLoadModule('/plugins/react-ui/src/index.tsx')
   const [name,factory,...args]=pluginFactory
   const module=await server.ssrLoadModule('/plugins/'+name+'/src/index.tsx')
   const ctx=new Context()
   core=ctx.plugin(ReactUIService);await core
   fiber=ctx.plugin(module[factory](...args));await fiber
   if(Component===CreateIssue){
    const detail=await server.ssrLoadModule('/plugins/issue-detail/src/index.tsx')
    issueFiber=ctx.plugin(detail.createIssueDetailPlugin(prop.issueService??issueService(),fixtureProjectApi));await issueFiber
   }
   entry=h(App,{ui:ctx.reactUI})
  }else entry=h(Routes,null,h(Route,{path:route,element:h(Component,[Home,Members].includes(Component)?{issueApi:authorizedIssueApi,configApi:fixtureConfig,...prop}:prop)}))
  async function settleRoute(){
   await flush()
   for(let i=0;pluginFactory&&i<100&&/^(?:正在加载(?:项目页面|创建 Issue 页面|讨论|仓库配置|TopicPage)|正在核验项目)…$/.test(host.textContent);i++){
    await act(async()=>{await new Promise(r=>setTimeout(r,20))})
   }
   assert.doesNotMatch(host.textContent,/^(?:正在加载(?:项目页面|创建 Issue 页面|讨论|仓库配置|TopicPage)|正在核验项目)…$/)
  }
  await act(async()=>root.render(h(React.StrictMode,null,h(MemoryRouter,{initialEntries:[path]},h(Nav),entry))))
  await settleRoute()
  return {host,location:()=>location,settleRoute,go:async(path,options)=>{await act(async()=>navigate(path,options));await settleRoute()},
   close:async()=>{try{await act(async()=>root.unmount())}finally{host.remove();try{await issueFiber?.dispose()}finally{try{await fiber?.dispose()}finally{await core?.dispose()}}}}}
 }catch(error){try{await act(async()=>root.unmount())}finally{host.remove();try{await issueFiber?.dispose()}finally{try{await fiber?.dispose()}finally{await core?.dispose()}}}throw error}
}

function input(element,value) {
 const setter=Object.getOwnPropertyDescriptor(
   element.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set
 setter.call(element,value)
 element.dispatchEvent(new Event('input',{bubbles:true}))
}
const comment=(id,body='note')=>({id,body,html_url:'https://github.com/a/issues/1#issuecomment-'+id,
 created_at:'2026-11-17T00:00:00Z',user:{login:'alice'}})
const issue=(number)=>({number,title:'Issue '+number,body:'body',state:'open',labels:[],
 html_url:'https://github.com/a/issues/'+number,comments:3,user:{login:'alice'}})
function issueService(opts={}){
 const calls=[],writes=[]
 const api=createIssueDetailApi(observeHttp(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  const method=init.method||'GET'
  try{
   assert.equal(init.credentials,'same-origin')
   if(url.pathname==='/api/github-session'&&method==='GET')
    return Response.json(sessionWire(opts.session?await opts.session():Boolean(opts.authorized),opts.userId?opts.userId():1,opts.login?opts.login():'fixture-user'))
   const o=url.searchParams.get('owner'),r=url.searchParams.get('repo'),n=Number(url.searchParams.get('number'))
   if(url.pathname==='/api/github-verify'&&method==='GET'){
    assert.equal(o,'sample');assert.equal(r,'repo')
    if(opts.verify)await opts.verify()
    return Response.json({user:{id:opts.userId?opts.userId():1,login:opts.login?opts.login():'fixture-user'},
     repository:{accessible:true,full_name:o+'/'+r,permissions:null}})
   }
   if(url.pathname==='/api/issue-detail'&&method==='GET'){
    assert.equal(o,'sample');assert.equal(r,'repo')
    if(opts.issueError){const error=opts.issueError(n);if(error)throw error}
    return Response.json({...issue(n),html_url:'https://github.com/'+o+'/'+r+'/issues/'+n,...opts.issueFields},{headers:opts.detailHeaders?.()??installedHeaders})
   }
   if(url.pathname==='/api/issue-comments'&&method==='GET'){
    assert.equal(o,'sample');assert.equal(r,'repo')
    const page=Number(url.searchParams.get('page'))
    calls.push({n,page,signal:init.signal})
    const data=await (opts.comments?.(n,page,init.signal)??Promise.resolve({items:[comment(n*100+page)],hasMore:page===1}))
    return Response.json(data.items,{headers:{...(opts.commentHeaders?.(page)??installedHeaders),...(data.hasMore?{Link:'<https://api.github.com/repos/'+o+'/'+r+'/issues/'+n+'/comments?page='+(page+1)+'>; rel="next"'}:{})}})
   }
   if(url.pathname==='/api/github-issue-comment'&&method==='POST'){
    const {owner,repo,number,body,actorId}=JSON.parse(init.body)
    writes.push({owner,repo,number,body,signal:init.signal})
    assert.equal(owner,'sample');assert.equal(repo,'repo')
    assert.equal(init.headers['X-LabourChain-Write'],'1')
    assert.ok(Number.isSafeInteger(actorId)&&actorId>0)
    if(opts.enforceActor&&actorId!==opts.userId())return Response.json({state:'actor_changed',error:'actor changed',outcomeUnknown:false},{status:403})
    const result=await (opts.postComment?.(owner,repo,number,body,init.signal)??{id:99})
    return Response.json({comment:{body,created_at:'2026-11-17T00:00:00Z',
     html_url:'https://github.com/'+owner+'/'+repo+'/issues/'+number+'#issuecomment-'+result.id,...result}},{status:201})
   }
   throw Error('Unexpected Issue HTTP request: '+method+' '+address)
  }catch(error){
   if(typeof error?.status==='number')return Response.json({error:error.message,state:error.state},{status:error.status,headers:error.status===429&&error.retryAfter?{'Retry-After':error.retryAfter}:{}})
   throw error
  }
 }))
 return {...api,calls,writes}
}

test('Repo A -> B: StrictMode remount hides old cards and preserves per-repo branch',async()=>{
 const pending=deferred()
 const calls=[]
 const api={
  getHome:async(o,r,b)=>{calls.push(o+'/'+r+':'+b)
    if(r==='beta') return pending.promise
    return {repositoryAccess:'installed',repository:{name:r,full_name:o+'/'+r,description:'Home '+r},
      branch:b,venture:{state:'ready',branch:'main'},team:{state:'empty',members:[]},readme:{state:'missing'}}},
  getFeed:async(o,r,page)=>r==='alpha'?{repositoryAccess:'installed',page,hasMore:false,items:[
   {id:1,body:'Only in alpha',author:'alice',createdAt:'2026-11-17T00:00:00Z',updatedAt:'2026-11-17T00:00:00Z',url:'https://github.com/sample/alpha/issues/12#issuecomment-1'}]}:
   {repositoryAccess:'installed',page,hasMore:false,items:[]},
  getCapability:async()=>{throw Error('denied')},
 }
 localStorage.setItem('labourchain:display-branch:sample/beta','feature')
 const app=await mount('/sample/alpha','/:owner/:repo',Home,{api})
 try{
  assert.match(app.host.textContent,/Only in alpha/)
  await app.go('/sample/beta')
  assert.doesNotMatch(app.host.textContent,/Only in alpha/)
  assert.ok(![...app.host.querySelectorAll('a')].some(a=>a.href.includes('/sample/beta/issues/1')))
  pending.resolve({repositoryAccess:'installed',repository:{name:'beta',full_name:'sample/beta',description:'Beta only'},
    branch:'main',venture:{state:'ready',branch:'main'},team:{state:'empty',members:[]},readme:{state:'missing'}})
  await flush()
  assert.match(app.host.textContent,/Beta only/)
  assert.ok(calls.some(x=>x==='sample/beta:feature'))
 } finally {await app.close()}
})
test('RepoHome unopened compact card defers full README and keeps exact admin initialization gate without another read',async()=>{
 let reads=0,feedReads=0,actor=null,admin=false,verifies=0,state='config_missing',profileReads=0,interactionReads=0
 const content='# Project\n\nIntro paragraph. xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n\n## Participation\n\n[Safe source](https://example.com/path) [Unsafe](javascript:bad) [Relative](./guide.md)\n\n![Unsafe image](data:image/png;base64,AA)\n\nLAST README CONTENT'
 const api={getHome:async(o,r,b)=>{reads++;return {repositoryAccess:'installed',repository:{name:r,full_name:o+'/'+r,description:'Intro paragraph.',html_url:'https://github.com/'+o+'/'+r},branch:b||'main',venture:{state,branch:'main'},team:{state:'empty',members:[]},readme:{state:'ready',path:'README.md',content}}},
  getFeed:async()=>{feedReads++;throw Error('unopened project must not read feed')},getCapability:async()=>{throw Error('not authorized')}}
 const configApi={getAppSession:async()=>appSession(!!actor,actor),get:async()=>{interactionReads++;throw Error('unexpected interaction capability')},getProfileFiles:async()=>{profileReads++;throw Error('profile is read only after navigation')},writeProfileFile:async()=>{throw Error('unexpected write')},checkProfileFile:async()=>{throw Error('unexpected check')}}
 const app=await mount('/sample/repo','/:owner/:repo',Home,{api,configApi,issueApi:{getSession:async()=>!!actor,getAppSession:async()=>appSession(!!actor,actor),verify:async(o,r)=>{verifies++;const value=verifiedRepo(o,r);return {...value,user:{...value.user,id:actor},repository:{...value.repository,permissions:{...value.repository.permissions,admin}}}}}})
 try{
  const init=()=>app.host.querySelector('a[href="/sample/repo/config/venture"]')
  const edit=()=>app.host.querySelector('a[href="/sample/repo/config/venture?profile=1"]')
  const change=async()=>{await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()}
  assert.match(app.host.textContent,/Intro paragraph/)
  assert.doesNotMatch(app.host.textContent,/LAST README CONTENT/)
  assert.equal(app.host.querySelector('img'),null)
  assert.equal(init(),null);assert.equal(edit(),null);assert.equal(verifies,0)
  const before=reads
  const details=[...app.host.querySelectorAll('details')].find(d=>d.querySelector('summary').textContent==='阅读完整项目介绍')
  await act(async()=>{details.open=true;details.dispatchEvent(new Event('toggle'))});await flush()
  assert.match(app.host.textContent,/LAST README CONTENT/)
  assert.ok(app.host.querySelector('a[href="https://example.com/path"]'))
  assert.equal(reads,before)
  assert.equal(app.host.querySelector('a[href^="javascript:"],a[href*="guide.md"],img[src^="data:"]'),null)
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"],a[href="/sample/repo/channels"],#team-heading'),null)
  assert.ok(reads>0)
  actor=1;await change();assert.equal(init(),null);assert.equal(edit(),null);assert.equal(verifies,1)
  admin=true;await change();assert.ok(init());assert.equal(init().querySelector('button,a'),null);assert.ok(edit())
  assert.ok(app.host.querySelector('a[href="/sample/repo/config"][aria-label="项目设置"][title="项目设置"] svg[aria-hidden="true"]'))
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]').textContent,'')
  assert.doesNotMatch(app.host.textContent,/LAST README CONTENT/)
  assert.equal(app.host.querySelector('a[href="/sample/repo/channels"],#team-heading'),null)
  state='profile_only';await change();assert.ok(init());assert.ok(edit())
  for(const stateValue of ['source_unlocked','source_invalid','invalid_config','error']){
   state=stateValue;await change();assert.equal(init(),null);assert.ok(edit(),state)
  }
  assert.equal(feedReads,0);assert.equal(interactionReads,0);assert.equal(profileReads,0)
  state='ready';await change();assert.ok(edit());assert.ok(feedReads>0);assert.equal(interactionReads,0);assert.equal(profileReads,0)
  actor=2;admin=false;await change();assert.equal(edit(),null)
  state='config_missing';actor=null;await change();assert.equal(init(),null);assert.equal(edit(),null)
  assert.equal(profileReads,0)
 }finally{await app.close()}
})

test('Issue A -> B: current-page input and late writes belong to their original controller',async()=>{
 const pending=deferred()
 let writes=0
 const svc=issueService({authorized:true,postComment:()=>{writes++;return pending.promise}})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,
   {service:svc})
 try{
  const form=app.host.querySelector('form[aria-label="参与讨论"] textarea')
  assert.ok(form)
  await act(async()=>input(form,'A-only draft'))
  assert.equal(app.host.querySelector('form[aria-label="参与讨论"] textarea').value,'A-only draft')
  const submit=[...app.host.querySelectorAll('button')].find(b=>b.textContent.includes('发表评论'))
  assert.ok(submit&&!submit.disabled)
  await act(async()=>submit.click())
  assert.equal(writes,1)
  await app.go('/sample/repo/issues/2')
  assert.equal(app.host.querySelector('form[aria-label="参与讨论"] textarea').value,'')
  pending.resolve({id:991})
  await flush()
  assert.doesNotMatch(app.host.textContent,/GitHub 已确认发表/)
 }finally{await app.close()}
})
test('Issue route change excludes old labour records even when an earlier page completes late',async()=>{
 const late=deferred()
 let oldSignal
 const record=(id,n,hours,outcome)=>({
  ...comment(id,'\x60\x60\x60yaml\nlabour:\n  work: review\n  hr: ~'+hours+'\n  outcome: '+outcome+'\n\x60\x60\x60'),
  html_url:'https://github.com/sample/repo/issues/'+n+'#issuecomment-'+id,
 })
 const svc=issueService({comments:(n,page,signal)=>{
  if(n===1&&page===2){oldSignal=signal;return late.promise}
  return Promise.resolve({items:n===1?[record(101,1,0.5,'old outcome')]:[record(201,2,1.5,'current outcome')],
   hasMore:n===1})
 }})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,{service:svc})
 const summary=()=>app.host.querySelector('[aria-label="最近劳动成果与工时摘要"]')
 try{
  assert.match(summary().textContent,/old outcome/)
  const more=[...app.host.querySelectorAll('button')].find(b=>b.textContent==='加载下一页评论')
  assert.ok(more)
  await act(async()=>more.click())
  assert.ok(oldSignal)
  await app.go('/sample/repo/issues/2')
  assert.equal(oldSignal.aborted,true)
  assert.match(summary().textContent,/current outcome/)
  assert.equal(summary().querySelector('strong').textContent,'1.5')
  late.resolve({items:[record(102,1,3,'late old outcome')],hasMore:false})
  await flush()
  assert.match(summary().textContent,/current outcome/)
  assert.equal(summary().querySelector('strong').textContent,'1.5')
  assert.doesNotMatch(app.host.textContent,/old outcome|late old outcome/)
 }finally{await app.close()}
})

test('Issue page: two same-tick load-more events are single-flight and IDs dedupe',async()=>{
 const next=deferred()
 const svc=issueService({comments:(_n,page)=>page===2?next.promise:
   Promise.resolve({items:[comment(101)],hasMore:true})})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,
   {service:svc})
 try{
  const more=[...app.host.querySelectorAll('button')].find(b=>b.textContent.includes('加载下一页'))
  assert.ok(more,'load-more button exists')
  const status=app.host.querySelector('[aria-label="读取状态"]')
  assert.match(more.previousElementSibling.textContent,/还有未加载的评论/)
  assert.equal(more.previousElementSibling.getAttribute('role'),'status')
  assert.equal(more.previousElementSibling.parentElement,status)
  assert.doesNotMatch(app.host.querySelector('[aria-label="Issue 阅读区"]').querySelector('header').textContent,/读取不完整/)
  await act(async()=>{more.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    more.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
  assert.equal(svc.calls.filter(x=>x.page===2).length,1)
  next.resolve({items:[comment(101),comment(102)],hasMore:false})
  await flush()
  const diagnostic=app.host.querySelector('[aria-label="读取状态"] details')
  assert.equal(diagnostic.open,false)
  assert.match(diagnostic.textContent,/2 \/ 3/)
  assert.match(app.host.textContent,/评论数量尚未核对完整/)
  assert.equal(app.host.querySelector('[aria-label="读取状态"]').querySelectorAll('[role="status"]').length,0)
 }finally{await app.close()}
})

// Test the mounted production plugin and real browser service together.
// Substitute only HTTP; inspect every actual request outside the transport catch.
async function configJourney({read,write,helpHref,accessHeaders=installedHeaders,session}) {
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const requests=[]
 const api=createRepoConfigApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  const entry={path:url.pathname,query:Object.fromEntries(url.searchParams),method:init.method||'GET',
   signal:init.signal,credentials:init.credentials,body:init.body?JSON.parse(init.body):undefined,
   write:init.headers?.['X-LabourChain-Write']}
  if(entry.path==='/api/github-session')return Response.json(session?session():{authenticated:true,user:{id:123,login:'fixture-operator'},accountInstallation:{state:'installed'}})
  requests.push(entry)
  if(entry.path!=='/api/repo-config')throw Error('Unexpected HTTP path')
  if(entry.method!=='GET')return write(entry)
  const response=await read(entry)
  if(response.ok)for(const [key,value] of Object.entries(accessHeaders))if(!response.headers.has(key))response.headers.set(key,value)
  return response
 })
 const app=await mount('/sample/repo/config/venture','/:owner/:repo/config/venture',Config,{api:{...api,getProfileFiles:undefined,writeProfileFile:undefined,checkProfileFile:undefined},owner:'sample',repo:'repo',helpHref})
 return {app,requests,posts:()=>requests.filter(x=>x.method==='POST'),
  verify:()=>{for(const request of requests){
   assert.equal(request.path,'/api/repo-config')
   assert.equal(request.credentials,'same-origin')
   if(request.method==='GET')assert.deepEqual(request.query,{owner:'sample',repo:'repo',view:'venture'})
   else {assert.equal(request.method,'POST');assert.equal(request.write,'1')
    assert.equal(request.body.owner,'sample');assert.equal(request.body.repo,'repo');assert.equal(request.body.branch,'main');assert.equal(request.body.actorId,123);assert.equal(request.body.confirmed,true)}
  }}}
}
const formSubmit=host=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))
const buttonWith=(host,text)=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes(text)||b.getAttribute('aria-label')===text)

test('Config help entry is optional and belongs to the caller; reading and editing remain unchanged',async()=>{
 for(const helpHref of [undefined,'/guide/config.html']){
  const j=await configJourney({helpHref,read:()=>Response.json(configSnapshot()),write:()=>{throw Error('unexpected write')}})
  try{
   const link=[...j.app.host.querySelectorAll('a')].find(a=>a.textContent==='配置操作手册')
   assert.equal(link?.getAttribute('href'),helpHref)
   assert.equal(j.posts().length,0)
  }finally{await j.app.close()}
 }
})

test('Config retains one edited form draft across revalidation, rejects stale writes, and discards only after successful confirmed refresh',async()=>{
 const banner='https://raw.githubusercontent.com/sample/repo/'+'a'.repeat(40)+'/legacy.png'
 const cover='https://cdn.example.test/portrait?id=42&width=320#preview'
 let snapshot=configSnapshot(configSnapshot().configText+'cover: '+banner+'\n'),nextRead=null
 const j=await configJourney({read:()=>nextRead?nextRead():Response.json(snapshot),write:()=>{throw Error('Unexpected write')}})
 const {app}=j,confirm=window.confirm
 try{
  const field=key=>app.host.querySelector('#venture-image-'+key)
  const description=()=>app.host.querySelector('#venture-description')
  const save=()=>buttonWith(app.host,'保存设置')
  const retained=()=>app.host.querySelector('[aria-label="保留的项目设置草稿"]')
  assert.equal(field('banner').value,banner);assert.equal(field('cover').value,'')
  assert.equal(description().value,'');assert.equal(save().disabled,true)
  assert.equal(app.host.querySelector('#repo-config-source'),null)
  assert.doesNotMatch(app.host.textContent,/高级 YAML|查看技术详情|默认分支 main|venture-config：/)
  assert.equal(app.host.querySelector('img[alt*="预览"]'),null)
  await act(async()=>input(field('cover'),cover))
  await act(async()=>input(description(),'retained description'))
  assert.equal(field('banner').value,banner);assert.equal(field('cover').value,cover)
  assert.equal(app.host.querySelector('img[alt*="预览"]'),null)
  await act(async()=>app.host.querySelector('button[aria-label^="预览项目封面"]').click())
  const preview=app.host.querySelector('img[alt*="项目封面"]')
  assert.equal(preview.getAttribute('src'),cover)
  await act(async()=>preview.dispatchEvent(new Event('error')))
  assert.match(app.host.textContent,/图片加载失败/);assert.equal(save().disabled,false)
  await act(async()=>input(field('cover'),'javascript:alert(1)'))
  assert.equal(save().disabled,true);assert.equal(description().value,'retained description')
  assert.equal(app.host.querySelector('img[alt*="预览"]'),null)
  await act(async()=>app.host.querySelector('button[aria-label^="清除项目封面"]').click())
  assert.equal(field('cover').value,'')
  await act(async()=>input(field('cover'),cover))
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(field('cover').value,cover);assert.equal(description().value,'retained description');assert.equal(save().disabled,false)
  snapshot={...snapshot,headSha:'d'.repeat(40)}
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.match(app.host.textContent,/GitHub 配置版本已变化/)
  assert.equal(description(),null);assert.equal(save(),undefined)
  assert.ok(retained().textContent.includes(cover));assert.ok(retained().textContent.includes('retained description'))
  const reads=j.requests.length
  window.confirm=()=>false
  await act(async()=>app.host.querySelector('button[aria-label="重新读取当前设置"]').click())
  assert.equal(j.requests.length,reads);assert.ok(retained().textContent.includes(cover))
  window.confirm=()=>true
  const delay=deferred();nextRead=()=>delay.promise
  await act(async()=>app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()
  assert.equal(save(),undefined)
  delay.resolve(Response.json({state:'account_installation_required',error:'GitHub temporarily unavailable'},{status:503}));await flush()
  assert.match(app.host.querySelector('[role="alert"] > p').textContent,/暂时无法读取项目设置/)
  assert.doesNotMatch(app.host.querySelector('[role="alert"] > p').textContent,/请安装 APP/)
  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/GitHub temporarily unavailable/)
  assert.ok(retained().textContent.includes(cover));assert.equal(save(),undefined)
  // HTTP status must agree with the account-specific recovery message.
  for(const [status,state,expected,unexpected] of [
   [401,'account_installation_unknown',/请登录 GitHub/,/暂时无法确认个人 APP 授权/],
   [403,'account_installation_required',/请安装 APP/,/暂时无法读取项目设置/],
   [502,'rate_limited',/暂时无法读取项目设置/,/暂时无法加载，请稍后再试。/],
  ]){
   const diagnostic='controlled config '+status
   nextRead=()=>Response.json({state,error:diagnostic},{status})
   const before=j.requests.length
   await act(async()=>app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()
   assert.match(app.host.querySelector('[role="alert"] > p').textContent,expected)
   assert.doesNotMatch(app.host.querySelector('[role="alert"] > p').textContent,unexpected)
   assert.ok(app.host.querySelector('[role="alert"] details:not([open])').textContent.includes(diagnostic))
   assert.ok(retained().textContent.includes(cover));assert.equal(save(),undefined)
   assert.equal(j.requests.length,before+1);assert.equal(j.posts().length,0)
  }
  // An explicit re-read can return a partial rate-limited settings snapshot.
  nextRead=()=>Response.json({state:'error',status:429,error:'controlled config throttle'})
  await act(async()=>app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()

  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/controlled config throttle/)
  assert.doesNotMatch(app.host.textContent,/项目动态发布位置异常/)
  assert.equal(save(),undefined);assert.equal(j.posts().length,0)
  nextRead=null
  const beforeWait=j.requests.length,clock=Date.now
  await act(async()=>app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()
  assert.equal(j.requests.length,beforeWait);assert.equal(save(),undefined)
  try{const later=clock()+61000;Date.now=()=>later;await act(async()=>app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()}finally{Date.now=clock}
  assert.equal(description().value,'');assert.equal(field('cover').value,'');assert.equal(field('banner').value,banner)
  assert.equal(j.posts().length,0);j.verify()
 }finally{window.confirm=confirm;await app.close()}
})

test('Config combined form save retains all fields; definitive rejection and maintenance PR keep actor-scoped recovery',async()=>{
 const {parseVentureConfig}=await server.ssrLoadModule('/plugins/repo-home/src/venture-domain.mjs')
 const banner='https://cdn.example.test/banner',cover='https://cdn.example.test/portrait'
 const original='version: 1\nupdates: 12\nteam:\n  - id: stable\n    name: Alice\n    role: Ops\n    bio: Original bio\n    githubUsername: alice\n    avatarUrl: https://example.test/avatar\n    links: [{label: Site, url: https://example.test/site}]\n  - id: remove\n    name: Bob\nnamespaces:\n  channel: [todo]\ncover: '+banner+'\n'
 let snapshot=configSnapshot(original),attempt=0
 const j=await configJourney({read:()=>Response.json(snapshot),write:()=>{
  attempt++
  if(attempt===1)return Response.json({state:'permission_denied',error:'Permission denied',outcomeUnknown:false},{status:403})
  if(attempt===2)return Response.json({state:'stale_preview',error:'Conflict',outcomeUnknown:false},{status:409})
  return Response.json({state:'awaiting_pr_merge',prUrl:'https://github.com/sample/repo/pull/88'})
 }})
 const {app}=j,save=()=>buttonWith(app.host,'保存设置'),description=()=>app.host.querySelector('#venture-description')
 const field=key=>app.host.querySelector('#venture-image-'+key)
 const labelInput=text=>[...app.host.querySelectorAll('label')].find(l=>l.childNodes[0]?.textContent===text)?.querySelector('input,textarea')
 const confirm=window.confirm
 try{
  assert.equal(save().disabled,true)
  const displayName=()=>app.host.querySelector('#venture-display-name')
  assert.equal(displayName().value,'repo')
  await act(async()=>input(displayName(),''));assert.equal(save().disabled,true)
  await act(async()=>input(displayName(),'新的项目名称'))
  await act(async()=>input(description(),'新的项目简介'))
  await act(async()=>input(field('cover'),cover))
  await act(async()=>buttonWith(app.host,'编辑成员 Alice').click())
  await act(async()=>input(labelInput('姓名'),''));assert.equal(save().disabled,true)
  await act(async()=>input(labelInput('姓名'),'Alice updated'))
  await act(async()=>input(labelInput('角色'),'Lead'))
  await act(async()=>input(labelInput('链接名称'),'Portfolio'))
  await act(async()=>input(labelInput('链接地址'),'https://example.test/new'))
  window.confirm=()=>false;await act(async()=>buttonWith(app.host,'移除成员 Bob').click())
  assert.ok(buttonWith(app.host,'移除成员 Bob'));window.confirm=()=>true
  await act(async()=>buttonWith(app.host,'移除成员 Bob').click())
  assert.equal(buttonWith(app.host,'移除成员 Bob'),undefined)
  await act(async()=>input(labelInput('新频道名称'),'review'))
  await act(async()=>buttonWith(app.host,'添加频道').click())
  assert.ok(buttonWith(app.host,'移除频道 review'))
  window.confirm=()=>false;await act(async()=>buttonWith(app.host,'移除频道 todo').click())
  // Only removal of the last channel requires its own confirmation.
  assert.equal(buttonWith(app.host,'移除频道 todo'),undefined)
  await act(async()=>buttonWith(app.host,'移除频道 review').click());assert.ok(buttonWith(app.host,'移除频道 review'))
  window.confirm=()=>true
  assert.equal(app.host.querySelector('#venture-current-heading'),null)
  assert.equal(app.host.querySelector('#venture-updates'),null)
  assert.doesNotMatch(app.host.textContent,/高级维护 · 更换动态发布位置/)
  assert.equal(buttonWith(app.host,'启用频道 review').disabled,true)
  assert.equal(buttonWith(app.host,'应用频道变更').disabled,true)
  assert.equal(j.posts().length,0)
  const retained=()=>app.host.querySelector('[aria-label="保留的项目设置草稿"]')
  let body
  for(const error of [/Permission denied/,/Conflict/]){
   assert.ok(!save().disabled);await act(async()=>save().click())
   assert.match(app.host.textContent,error);assert.equal(save(),undefined)
   assert.ok(retained().textContent.includes('新的项目简介'));assert.ok(retained().textContent.includes(cover))
   const request=j.posts().at(-1).body
   if(body)assert.deepEqual(request,body);else body=request
   assert.deepEqual(parseVentureConfig(request.content,'sample','repo').config,{
    version:2,updates:12,'display-name':'新的项目名称',description:'新的项目简介',banner,cover,
    team:[{id:'stable',name:'Alice updated',role:'Lead',bio:'Original bio',githubUsername:'alice',avatarUrl:'https://example.test/avatar',links:[{label:'Portfolio',url:'https://example.test/new'}]}],
    namespaces:{channel:['review']}
   })
   await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
   assert.equal(displayName().value,'新的项目名称');assert.equal(description().value,'新的项目简介');assert.equal(field('cover').value,cover)
   assert.doesNotMatch(app.host.textContent,/写入结果未知/)
  }
  assert.equal(j.posts().length,2)
  await act(async()=>save().click())
  assert.match(app.host.textContent,/等待合并后生效/)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/pull/88"]'));assert.ok(save().disabled)
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.ok(save().disabled);assert.match(app.host.textContent,/等待合并后生效/)
  snapshot={...snapshot,headSha:'e'.repeat(40),fileSha:'f'.repeat(40),configText:body.content}
  await act(async()=>buttonWith(app.host,'已核查，解除锁定').click());await flush()
  assert.equal(save(),undefined);assert.ok(retained().textContent.includes('新的项目简介'))
  assert.deepEqual(j.posts().map(x=>x.body),Array(3).fill({action:'save_config',owner:'sample',repo:'repo',branch:'main',actorId:123,confirmed:true,content:body.content,expectedHeadSha:'a'.repeat(40),expectedFileSha:'b'.repeat(40)}))
  j.verify()
 }finally{window.confirm=confirm;await app.close()}

 window.sessionStorage.clear()
 const missing='version: 1\nupdates: 12\nteam: []\n'
 const blankPlan={createLabels:[],removeIssueLabels:[],impact:{definitions:0,issues:0,removals:0},hasChanges:false,requiresConfirmation:false}
 let current={...configSnapshot(missing),plan:blankPlan},readOverride=null,submitted,saves=0,readActor=123
 const sha=n=>n.repeat(40),preview='d'.repeat(64)
 const readback=await configJourney({session:()=>({authenticated:true,user:{id:readActor,login:'fixture-operator'},accountInstallation:{state:'installed'}}),read:()=>readOverride?readOverride():Response.json({...current,capability:{...current.capability,user:{...current.capability.user,id:readActor}}}),write:entry=>{
  if(entry.body.action==='sync_labels')return Response.json({state:'ready',createdLabels:[],removedAssociations:[{number:12,label:'channel:obsolete'}]})
  submitted=entry.body.content;saves++
  return Response.json({state:'sync_pending',commitSha:sha(saves===1?'e':'9'),fileSha:sha(saves===1?'f':'8')})
 }})
 const host=readback.app.host,button=label=>buttonWith(host,label),refresh=async()=>{await act(async()=>button('重新读取当前设置').click());await flush()}
 const success=()=>[...host.querySelectorAll('[role="status"]')].some(x=>x.textContent.includes('设置已保存'))
 try{
  assert.match(host.textContent,/尚未设置讨论频道/)
  await act(async()=>input(host.querySelector('#venture-description'),'profile only'))
  const first=deferred();readOverride=()=>first.promise
  await act(async()=>button('保存设置').click());await flush()
  assert.equal(readback.posts().length,1)
  assert.equal(parseVentureConfig(submitted,'sample','repo').config.namespaces?.channel,undefined)
  assert.equal(success(),false);assert.equal(button('应用频道变更'),undefined)
  current={...current,headSha:sha('e'),fileSha:sha('f'),configText:submitted}
  readOverride=null;first.resolve(Response.json(current));await flush()
  assert.equal(success(),true);assert.equal(readback.posts().length,1)
  // Observe a real managed channel before the next save; the older plan can legitimately create review.
  current={...configSnapshot(submitted+'namespaces:\n  channel: [review]\n'),headSha:sha('6'),fileSha:sha('7')}
  await refresh()
  assert.ok(!button('启用频道 review').disabled)
  await act(async()=>button('移除频道 review').click())
  await act(async()=>input(host.querySelector('#venture-description'),'profile and empty channels'))
  const second=deferred();readOverride=()=>second.promise
  await act(async()=>button('保存设置').click());await flush()
  assert.equal(readback.posts().length,2)
  assert.deepEqual(parseVentureConfig(submitted,'sample','repo').config.namespaces.channel,[])
  assert.equal(success(),false);assert.equal(button('应用频道变更'),undefined)
  second.resolve(Response.json({error:'GitHub temporarily unavailable'},{status:503}));await flush()
  assert.match(host.textContent,/GitHub temporarily unavailable/);assert.equal(success(),false)
  readOverride=null
  await refresh()
  const assertOldPlanBlocked=async()=>{
   assert.equal(success(),false);assert.ok(button('应用频道变更').disabled);assert.ok(button('启用频道 review').disabled)
   assert.ok(host.querySelector('input[type="checkbox"]').disabled)
   await act(async()=>{button('启用频道 review').click();button('应用频道变更').click()})
   assert.equal(readback.posts().length,2)
  }
  await assertOldPlanBlocked()
  const recheck=async()=>{await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()}
  await recheck();await assertOldPlanBlocked()
  const oldDescription=host.querySelector('#venture-description').value
  await act(async()=>input(host.querySelector('#venture-description'),'temporary edit'))
  await act(async()=>input(host.querySelector('#venture-description'),oldDescription))
  assert.ok(button('保存设置').disabled);await assertOldPlanBlocked()
  // The other actor must not inherit the first actor's readback gate or success message.
  readActor=124;await recheck();assert.equal(success(),false);assert.ok(!button('启用频道 review').disabled)
  assert.equal(readback.posts().length,2)
  readActor=123;await recheck();await assertOldPlanBlocked()
  current={...configSnapshot(submitted),headSha:sha('9'),fileSha:sha('8'),snapshotId:preview,
   plan:{createLabels:[],removeIssueLabels:[{number:12,labels:['channel:obsolete']}],impact:{definitions:0,issues:1,removals:1},hasChanges:true,requiresConfirmation:true}}
  await refresh()
  assert.equal(success(),true);assert.ok(button('应用频道变更').disabled);assert.equal(readback.posts().length,2)
  await act(async()=>host.querySelector('input[type="checkbox"]').click())
  assert.equal(button('应用频道变更').disabled,false)
  window.confirm=()=>false;await act(async()=>button('应用频道变更').click());assert.equal(readback.posts().length,2)
  window.confirm=()=>true;await act(async()=>button('应用频道变更').click());await flush()
  assert.deepEqual(readback.posts()[2].body,{action:'sync_labels',owner:'sample',repo:'repo',actorId:123,branch:'main',expectedHeadSha:sha('9'),expectedFileSha:sha('8'),confirmed:true,previewId:preview,confirmRemovals:true})
  assert.equal(readback.posts().length,3);readback.verify()
 }finally{window.confirm=confirm;await readback.app.close()}
})

async function memberJourney(write,read,currentActor=()=>12){
 const {createRepoHomeApi}=await server.ssrLoadModule('/plugins/repo-home/src/service.ts')
 const requests=[]
 const api=createRepoHomeApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  const entry={path:url.pathname,query:Object.fromEntries(url.searchParams),method:init.method||'GET',
   signal:init.signal,body:init.body?JSON.parse(init.body):undefined,credentials:init.credentials,
   write:init.headers?.['X-LabourChain-Write']}
  requests.push(entry)
  if(entry.path==='/api/repo-member-permission'&&entry.method==='GET')return read?read(entry):Response.json({
   user:{login:'operator',id:12},branch:'main',protected:false,mode:'commit'})
  if(entry.path==='/api/repo-member-register'&&entry.method==='POST')return write(entry)
  throw Error('Unexpected member HTTP request')
 })
 const app=await mount('/sample/repo/members/register','/:owner/:repo/members/register',Member,{api,configApi:{getSessionActor:async()=>currentActor(),getAppSession:async()=>appSession(true,currentActor())}})
 return {app,requests,posts:()=>requests.filter(x=>x.method==='POST'),verify:(member={name:'Alice'})=>{
  for(const request of requests){
   assert.equal(request.credentials,'same-origin')
   if(request.method==='GET'){assert.equal(request.path,'/api/repo-member-permission')
    assert.deepEqual(request.query,{owner:'sample',repo:'repo'})}
   else{assert.equal(request.method,'POST');assert.equal(request.path,'/api/repo-member-register')
    assert.equal(request.write,'1');assert.deepEqual(request.body,{owner:'sample',repo:'repo',branch:'main',actorId:12,member})}
  }
 }}
}
const memberSuccess=sha=>Response.json({status:'committed',url:'https://github.com/sample/repo/commit/'+sha,sha,requestedBy:'operator'},{status:201})



test('member session change invalidates pending HTTP write, preserves the draft and requires a checked retry',async()=>{
 const pending=deferred()
 let attempts=0
 const j=await memberJourney(()=>++attempts===1?pending.promise:memberSuccess('b'.repeat(40)))
 const {app}=j,confirm=window.confirm
 try{
  await act(async()=>input(app.host.querySelector('input[required]'),'Alice'))
  await act(async()=>formSubmit(app.host))
  assert.equal(j.posts().length,1)
  const before=j.requests.length
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await flush()
  assert.ok(j.requests.length>before)
  assert.equal(j.posts()[0].signal.aborted,true)
  assert.equal(app.host.querySelector('input[required]').value,'Alice')
  assert.match(app.host.textContent,/提交结果未知/)
  await act(async()=>formSubmit(app.host))
  assert.equal(j.posts().length,1)
  window.confirm=()=>false
  await act(async()=>buttonWith(app.host,'解除提交锁定').click())
  assert.equal(app.host.querySelector('button[type="submit"]').disabled,true)
  window.confirm=()=>true
  await act(async()=>buttonWith(app.host,'解除提交锁定').click())
  await flush()
  assert.equal(app.host.querySelector('button[type="submit"]').disabled,false)
  await act(async()=>formSubmit(app.host))
  assert.equal(j.posts().length,2)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/commit/'+ 'b'.repeat(40)+'"]'))
  pending.resolve(memberSuccess('a'.repeat(40)))
  await flush()
  assert.ok(!app.host.querySelector('a[href="https://github.com/sample/repo/commit/'+ 'a'.repeat(40)+'"]'))
  assert.equal(j.posts().length,2)
  j.verify()
 }finally{window.confirm=confirm;await app.close()}
})




test('Config uncertain Save or Label Sync locks both HTTP writes until an explicit checked refresh',async()=>{
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 for(const action of ['save_config','sync_labels']){
  const snapshot=configSnapshot()
  const posts=[],reads=[],unexpected=[],signals=[]
  const pendingWrite=deferred()
  const api=createRepoConfigApi(async(address,init={})=>{
   const url=new URL(address,'https://local.test')
   if(url.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:123,login:'fixture-operator'},accountInstallation:{state:'installed'}})
   if(url.pathname!=='/api/repo-config'){
    unexpected.push(String(address));throw Error('Unexpected Config request')
   }
   if((init.method||'GET')==='GET'){
    reads.push([url.searchParams.get('owner'),url.searchParams.get('repo')])
    return Response.json(snapshot,{headers:installedHeaders})
   }
   if(init.method!=='POST'){
    unexpected.push(init.method);throw Error('Unexpected Config method')
   }
   signals.push(init.signal)
   posts.push({body:JSON.parse(init.body),write:init.headers['X-LabourChain-Write'],credentials:init.credentials})
   if(posts.length===1){
    if(action==='save_config')return pendingWrite.promise
    return Response.json({state:'ready'}) // HTTP success without the required sync result
   }
   return action==='save_config'
     ? Response.json({state:'sync_pending',commitSha:'d'.repeat(40),fileSha:'e'.repeat(40)})
     : Response.json({state:'ready',createdLabels:['channel:review'],removedAssociations:1})
  })
  const app=await mount('/sample/repo/config/venture','/:owner/:repo/config/venture',Config,{api,owner:'sample',repo:'repo'})
  const save=()=>buttonWith(app.host,'保存设置')
  const sync=()=>[...app.host.querySelectorAll('button')].find(x=>x.textContent.includes('应用频道变更'))
  const checkbox=()=>app.host.querySelector('input[type="checkbox"]')
  const unlock=()=>[...app.host.querySelectorAll('button')].find(x=>x.textContent.includes('解除锁定并重新读取'))
  const originalConfirm=window.confirm
  try{
   const draft='new-channel'
   const staged=()=>app.host.querySelector('[aria-label="移除频道 '+draft+'"]')
   async function stage(){await act(async()=>input([...app.host.querySelectorAll('label')].find(l=>l.textContent.startsWith('新频道名称')).querySelector('input'),draft));await act(async()=>buttonWith(app.host,'添加频道').click())}
   // The selected operation must really be enabled before the uncertain write.
   if(action==='save_config')await stage()
   else await act(async()=>checkbox().click())
   const submit=action==='save_config'?save:sync
   assert.ok(submit()&&!submit().disabled)
   await act(async()=>submit().click())
   const {parseVentureConfig}=await server.ssrLoadModule('/plugins/repo-home/src/venture-domain.mjs')
   if(action==='save_config')assert.deepEqual(parseVentureConfig(posts[0].body.content,'sample','repo').config,{version:1,updates:12,team:[],namespaces:{channel:['todo',draft]}})
   const expected=action==='save_config'
    ? {action,owner:'sample',repo:'repo',branch:'main',actorId:123,confirmed:true,content:posts[0].body.content,expectedHeadSha:snapshot.headSha,expectedFileSha:snapshot.fileSha}
    : {action,owner:'sample',repo:'repo',branch:'main',actorId:123,confirmed:true,expectedHeadSha:snapshot.headSha,expectedFileSha:snapshot.fileSha,previewId:snapshot.snapshotId,confirmRemovals:true}
   assert.deepEqual(posts,[{body:expected,write:'1',credentials:'same-origin'}])
   if(action==='save_config'){
    assert.equal(signals[0].aborted,false)
    await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
    await flush()
    assert.equal(signals[0].aborted,true)
    pendingWrite.resolve(Response.json({state:'sync_pending',commitSha:'d'.repeat(40),fileSha:'e'.repeat(40)}))
    await flush()
   }
   assert.match(app.host.textContent,/写入结果未知/)
   assert.ok(!save()||save().disabled)
   assert.ok(!sync()||sync().disabled)
   await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await flush()
   assert.ok(reads.length>=2)
   if(action==='save_config')assert.ok(staged()?.disabled)
   assert.ok(!save()||save().disabled)
   assert.ok(!sync()||sync().disabled)
   await act(async()=>{save()?.click();sync()?.click()})
   assert.equal(posts.length,1)
   window.confirm=()=>false
   await act(async()=>unlock().click())
   assert.ok(submit().disabled)
   assert.equal(posts.length,1)
   window.confirm=()=>true
   await act(async()=>unlock().click())
   await flush()
   if(action==='save_config'&&!staged())await stage()
   if(action==='sync_labels'&&!checkbox().checked)await act(async()=>checkbox().click())
   assert.ok(!submit().disabled)
   await act(async()=>submit().click())
   assert.deepEqual(posts,[{body:expected,write:'1',credentials:'same-origin'},
    {body:expected,write:'1',credentials:'same-origin'}])
   assert.ok(reads.length>=3)
   assert.ok(reads.every(target=>target[0]==='sample'&&target[1]==='repo'))
   assert.deepEqual(unexpected,[])
  }finally{window.confirm=originalConfirm;await app.close()}
 }
})

test('root RepoPanel: URL target is required, anonymous read works, OAuth write remains disabled',async()=>{
 const calls={lookups:[],reads:[],writes:0,session:0}
 const repo={owner:'sample',name:'repo',full_name:'sample/repo'}
 const api=Object.freeze({
  getRepositories:async(_signal,target)=>{
   calls.lookups.push(target.full_name)
   return [repo]
  },
  getIssues:async(owner,name)=>{
   calls.reads.push(owner+'/'+name)
   return installedData([{number:1,title:'受控公开 Issue',comments:1,
     html_url:'https://github.com/sample/repo/issues/1'}])
  },
  getSession:async()=>{calls.session++;return false},getAppSession:async()=>{calls.session++;return appSession(false)},
  verify:async()=>{throw Error('OAuth not available')},
  createIssue:async()=>{calls.writes++;throw Error('OAuth write not allowed')},
 })
 const store=makeRepoStore(api)
 const app=await mount('/','/',RepoPanel,{store})
 try{
  assert.deepEqual(calls.lookups,[],'initial root must not enumerate repositories')
  assert.match(app.host.textContent,/GitHub 项目链接/)
  assert.ok(!app.host.textContent.includes('受控公开 Issue'))
  const field=app.host.querySelector('input[type="url"]')
  assert.ok(field)
  await act(async()=>input(field,'https://github.com/sample/repo'))
  const form=app.host.querySelector('form')
  await act(async()=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
  await flush()
  assert.deepEqual(calls.lookups,[],'successful read must not probe Installation')
  assert.deepEqual(calls.reads,['sample/repo'])
  assert.match(app.host.textContent,/受控公开 Issue/)
  assert.doesNotMatch(app.host.textContent,/可阅读公开项目/)
  const create=app.host.querySelector('a[href="/sample/repo/issues/new"]')
  assert.equal(create,null,'anonymous users cannot see the publication link')
  assert.equal(app.host.querySelector('section form'),null)
  assert.equal(calls.writes,0)
 }finally{await app.close();store.dispose()}
})


test('Member validation opens the invalid field, links its error and preserves edits without a write',async()=>{
 let writes=0,checks=0
 const api={
  getCapability:async()=>{checks++;return {user:{login:'operator',id:1},mode:'pr',branch:'main'}},
  register:async()=>{writes++;throw Error('invalid form must not write')},
 }
 const app=await mount('/sample/repo/members/register','/:owner/:repo/members/register',Member,{api})
 try{
  const initialChecks=checks,form=app.host.querySelector('form')
  const name=form.querySelector('input[required]')
  const avatar=form.querySelector('input[type="url"]')
  const submit=()=>act(async()=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
  const errorFor=field=>{
   assert.equal(field.getAttribute('aria-invalid'),'true')
   const error=document.getElementById(field.getAttribute('aria-describedby'))
   assert.ok(error&&error.textContent.trim(),'invalid field exposes its associated error')
   return error.textContent
  }
  assert.equal(form.querySelectorAll('fieldset input').length,0)
  const imageHost=form.querySelector('a[href="https://mini-tools.uk/upload?lang=zh-CN"]');assert.equal(imageHost.target,'_blank');assert.ok(imageHost.relList.contains('noopener'))
  assert.match(form.textContent,/姓名、照片和外部链接将公开展示.*取得相关成员的同意/)
  await submit()
  assert.equal(document.activeElement,name)
  assert.match(errorFor(name),/姓名/)
  await act(async()=>input(name,'Alice'))
  await act(async()=>input(avatar,'http://example.com/old.png'))
  await submit()
  assert.equal(document.activeElement,avatar)
  assert.match(errorFor(avatar),/HTTPS/)
  await act(async()=>input(avatar,'http://example.com/new.png'))
  assert.match(errorFor(avatar),/HTTPS/)
  await act(async()=>input(avatar,'https://example.com/new.png'))
  assert.equal(avatar.getAttribute('aria-invalid'),'false')
  assert.equal(avatar.hasAttribute('aria-describedby'),false)
  assert.equal(form.querySelector('img'),null)
  await act(async()=>buttonWith(form,'预览头像').click())
  assert.equal(form.querySelector('img').getAttribute('src'),'https://example.com/new.png')
  await act(async()=>form.querySelector('img').dispatchEvent(new Event('error')))
  assert.equal(form.querySelector('img'),null)
  const add=buttonWith(form,'添加个人链接')
  await act(async()=>add.click());assert.equal(form.querySelectorAll('fieldset input[type="url"]').length,1)
  assert.equal(document.activeElement,form.querySelector('fieldset input'))
  await act(async()=>add.click());await act(async()=>add.click());assert.equal(add.disabled,true)
  const links=[...form.querySelectorAll('fieldset input[type="url"]')]
  assert.equal(links.length,3)
  const last=links.at(-1)
  const label=last.closest('label').parentElement.querySelector('input:not([type="url"])')
  assert.ok(label)
  await act(async()=>input(label,'Website'))
  await submit()
  assert.equal(document.activeElement,last);assert.match(errorFor(last),/HTTPS/)
  await act(async()=>input(last,'https://example.com'))
  await act(async()=>input(label,''))
  await submit()
  assert.equal(document.activeElement,label);assert.match(errorFor(label),/链接名称/)
  await act(async()=>input(label,'Website'))
  await act(async()=>input(last,'javascript:alert(1)'))
  await submit()
  assert.equal(document.activeElement,last)
  assert.match(errorFor(last),/HTTPS/)
  await act(async()=>input(last,'https://example.com'))
  assert.equal(last.getAttribute('aria-invalid'),'false')
  await act(async()=>form.querySelector('button[aria-label="移除个人链接 2"]').click())
  assert.equal(form.querySelectorAll('fieldset input[type="url"]').length,2);assert.equal(add.disabled,false);assert.equal(document.activeElement,add)
  assert.equal(form.querySelectorAll('fieldset input[type="url"]')[1].value,'https://example.com')
  assert.equal(name.value,'Alice');assert.equal(avatar.value,'https://example.com/new.png')
  assert.equal(writes,0);assert.equal(checks,initialChecks)
 }finally{await app.close()}
})

test('Member pending PR prioritizes the exact external GitHub link with accessible focus',async()=>{
 localStorage.removeItem('labourchain:display-branch:sample/repo')
 let writes=0
 const api={
  getCapability:async()=>({user:{login:'operator',id:1},mode:'pr',branch:'main'}),
  register:async(_owner,_repo,_branch,member)=>{writes++;assert.deepEqual(member,{name:'Alice',links:[{label:'Home',url:'https://example.com'},{label:'Work',url:'https://example.org'}]});return {status:'pending_pr',
   url:'https://github.com/sample/repo/pull/17',sha:'a'.repeat(40),requestedBy:'operator'}},
 }
 const app=await mount('/sample/repo/members/register','/:owner/:repo/members/register',Member,{api})
 try{
  const field=app.host.querySelector('input[required]')
  assert.ok(field)
  assert.equal(app.host.querySelectorAll('fieldset input').length,0)
  const fields=[...app.host.querySelectorAll('form input, form textarea')]
  assert.deepEqual(fields.map(el=>el.getAttribute('maxlength')),[null,'60','39','40','280'])
  assert.equal(fields[1],field)
  await act(async()=>input(field,'Alice'))
  const form=app.host.querySelector('form'),add=buttonWith(form,'添加个人链接')
  await act(async()=>add.click());await act(async()=>add.click());await act(async()=>add.click())
  const rows=[...form.querySelectorAll('fieldset input')]
  await act(async()=>input(rows[0],'Home'));await act(async()=>input(rows[1],'https://example.com'))
  await act(async()=>input(rows[4],'Work'));await act(async()=>input(rows[5],'https://example.org'))
  await act(async()=>app.host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
  await flush()
  assert.equal(writes,1)
  assert.doesNotMatch(app.host.querySelector('section[role="status"]').textContent,/切换为 main/)
  const heading=app.host.querySelector('h2[tabindex="-1"]')
  assert.ok(heading)
  assert.match(heading.textContent,/等待管理员审核/)
  assert.equal(document.activeElement,heading)
  const cta=[...app.host.querySelectorAll('a')].find(x=>x.textContent.includes('查看修改记录'))
  assert.ok(cta)
  assert.equal(cta.href,'https://github.com/sample/repo/pull/17')
  assert.equal(cta.target,'_blank')
  assert.equal(cta.rel,'noopener noreferrer')
  const submit=app.host.querySelector('button[type="submit"]')
  assert.ok(submit?.disabled,'pending maintenance PR must block duplicate submit')
  await act(async()=>app.host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
  assert.equal(writes,1)
  const secondary=[...app.host.querySelectorAll('a')].find(x=>x.textContent.includes('查看成员列表'))
  assert.ok(secondary)
  assert.ok(secondary.href.endsWith('/sample/repo/members'))
  assert.ok(heading.compareDocumentPosition(app.host.querySelector('form')) & Node.DOCUMENT_POSITION_FOLLOWING)
 }finally{await app.close()}
})


test('Config local preview cannot redirect member write branch across pages',async()=>{
 const key='labourchain:display-branch:sample/repo'
 localStorage.removeItem(key)
 const configFixtureApi=configFixture(new URLSearchParams({configCase:'changes'}))
 let configWrites=0,memberWrites=0
 const config=await mount('/sample/repo/config','/:owner/:repo/config',Config,
  {api:{...configFixtureApi,save:async()=>{configWrites++;throw Error('unexpected config write')}},
   owner:'sample',repo:'repo'})
 try{
  await act(async()=>input(config.host.querySelector('#display-branch-input'),'feature/docs'))
  const save=[...config.host.querySelectorAll('button')].find(b=>b.textContent==='保存本机偏好')
  assert.ok(save)
  await act(async()=>save.click())
  assert.equal(localStorage.getItem(key),'feature/docs')
  assert.equal(configWrites,0)
 }finally{await config.close()}
 const reads=[],checks=[],submitted=[]
 const api={
  getHome:async(owner,repo,branch)=>{
   reads.push(branch)
   return {repositoryAccess:'installed',repository:{full_name:owner+'/'+repo,name:repo,description:'Preview',
    html_url:'https://github.com/sample/repo',default_branch:'main'},
    branch,venture:{state:'ready',branch:'main'},readme:{state:'missing'},team:{state:'empty',members:[]}}
  },
  getFeed:async(_owner,_repo,page)=>({repositoryAccess:'installed',page,hasMore:false,items:[]}),
  getCapability:async(owner,repo,branch)=>{
   checks.push({owner,repo,branch})
   return {user:{login:'operator',id:1},branch:'main',mode:'pr',protected:true}
  },
  register:async(owner,repo,branch,member)=>{
   memberWrites++;submitted.push({owner,repo,branch,member})
   return {status:'pending_pr',url:'https://github.com/sample/repo/pull/42',
    sha:'a'.repeat(40),requestedBy:'operator'}
  },
 }
 try{
  const home=await mount('/sample/repo','/:owner/:repo',Home,{api})
  try{
   assert.ok(reads.includes('feature/docs'),'preview must still use local preference')
   assert.ok(checks.every(c=>c.branch==='main'),'home permission may only check authorized main')
  }finally{await home.close()}
  const members=await mount('/sample/repo/members','/:owner/:repo/members',Members,{api})
  try{
   assert.ok(reads.every(b=>b==='feature/docs'))
   assert.ok(checks.every(c=>c.branch==='main'))
   assert.doesNotMatch(members.host.textContent,/成员登记与读取详情|已验证操作者|写入分支 main/)
   assert.ok(members.host.querySelector('a[href="/sample/repo/members/register"]'))
  }finally{await members.close()}
  const registration=await mount('/sample/repo/members/register','/:owner/:repo/members/register',Member,{api})
  try{
   assert.ok(registration.host.querySelector('form'))
   assert.doesNotMatch(registration.host.textContent,/写入详情|登记写入实际默认分支/)
   await act(async()=>input(registration.host.querySelector('input[required]'),'Alice'))
   await act(async()=>registration.host.querySelector('form').dispatchEvent(
    new Event('submit',{bubbles:true,cancelable:true})))
   await flush()
   assert.equal(memberWrites,1)
   const result=registration.host.querySelector('section[role="status"]')
   assert.match(result.textContent,/审核并合并后.*生效/)
   assert.doesNotMatch(result.textContent,/本机展示分支切换为 main/)
   assert.equal(localStorage.getItem(key),'feature/docs')
   assert.deepEqual(submitted.map(x=>[x.owner,x.repo,x.branch]),[['sample','repo','main']])
   assert.ok(checks.every(c=>c.branch==='main'||c.branch===''))
  }finally{await registration.close()}
 }finally{localStorage.removeItem(key)}
})

test('member registration fails closed when server capability identity differs from current actor',async()=>{
 const key='labourchain:display-branch:sample/repo'
 localStorage.setItem(key,'feature/docs')
 let writes=0
 const api={
  getCapability:async()=>({user:{login:'other',id:2},branch:'feature/docs',mode:'pr'}),
  register:async()=>{writes++;throw Error('must not send')},
 }
 const registration=await mount('/sample/repo/members/register','/:owner/:repo/members/register',Member,{api})
 try{
  assert.equal(registration.host.querySelector('form'),null)
  assert.match(registration.host.textContent,/已拒绝提交/)
  assert.equal(writes,0)
 }finally{await registration.close();localStorage.removeItem(key)}
})








test('compact team layout preserves missing, empty, error and unauthorized states',async()=>{
 for(const [team,allowed,label] of [
  [{state:'missing'},true,'Venture 尚未初始化'],
  [{state:'empty',members:[]},false,'暂无成员'],
  [{state:'invalid',error:'bad format'},true,'成员文件格式错误'],
  [{state:'error',error:'network'},true,'成员文件读取失败'],
  [{state:'ready',members:[{id:'x',name:'Real Member',role:'Reviewer'}]},false,'Real Member'],
 ]){
  const api={
   getHome:async()=>({repositoryAccess:'installed',repository:{name:'repo',full_name:'sample/repo',
    html_url:'https://github.com/sample/repo'},branch:'main',venture:{state:['ready','empty'].includes(team.state)?'ready':'config_missing',branch:'main'},team,readme:{state:'missing'}}),
   getFeed:async(_o,_r,page)=>({repositoryAccess:'installed',page,hasMore:false,items:[]}),
   getCapability:async()=>{if(!allowed)throw Error('denied')
    return {user:{login:'operator'},mode:'direct',branch:'main'}}
  }
  const app=await mount('/sample/repo','/:owner/:repo',Home,{api})
  try{
   if(!['ready','empty'].includes(team.state)){
    assert.equal(app.host.querySelector('#team-heading,a[href="/sample/repo/channels"],a[href="/sample/repo/members/register"]'),null)
    assert.ok(app.host.querySelector('a[href="/sample/repo/config"][aria-label="项目设置"][title="项目设置"] svg[aria-hidden="true"]'))
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]').textContent,'')
    continue
   }
   const panel=app.host.querySelector('#team-heading').parentElement
   const title=app.host.querySelector('h1'),header=title.closest('header')
   assert.ok(header.contains(panel),'team belongs to the Title identity')
   assert.ok(title.compareDocumentPosition(panel)&Node.DOCUMENT_POSITION_FOLLOWING)
   const mark=header.firstElementChild
   assert.equal(mark.getAttribute('aria-hidden'),'true')
   assert.ok(mark.compareDocumentPosition(title)&Node.DOCUMENT_POSITION_FOLLOWING)
   assert.equal(panel.dataset.teamState,team.state)
   assert.ok(panel.textContent.includes(label))
   assert.equal(panel.querySelectorAll('a[href="/sample/repo/members"]').length,1)
   assert.equal(Boolean(panel.querySelector('a[href="/sample/repo/members/register"]')),
     allowed&&['ready','empty'].includes(team.state))
   assert.equal(Boolean(panel.querySelector('[aria-label="团队成员"]')),team.state==='ready')
   if(['invalid','error'].includes(team.state)){
    assert.ok(panel.querySelector('[role="alert"]'))
    assert.match(panel.textContent,/重试/)
   }
  }finally{await app.close()}
 }
})

test('Issue Detail Markdown image fallback and keyboard tabs preserve current-page comment input',async()=>{
 const svc=issueService({authorized:true,comments:()=>Promise.resolve({items:[
  comment(101,'## Comment heading\n\n**Readable comment**\n\n![broken picture](https://example.com/comment.png)'),
  comment(102,'<script>alert(1)</script>\n\n[unsafe](javascript:alert(1))'),
  comment(103,'\x60\x60\x60yaml\nlabour:\n  work: "**literal labour work**"\n  hr: ~1.5h\n  outcome: "# literal outcome"\n  commits:\n    - '+'a'.repeat(40)+'\n\x60\x60\x60'),
  comment(104,'\x60\x60\x60yaml\nlabour:\n  work: Conflict\n  hr: ~2h\n  commits:\n    - '+'a'.repeat(40)+'\n\x60\x60\x60'),
  comment(105,'\x60\x60\x60yaml\nlabour:\n  hr: ~1h\n\x60\x60\x60'),
 ],hasMore:false}),issueFields:{body:'# Topic heading\n\n**Issue emphasis**\n\n![topic image](https://example.com/topic.png)',comments:6}})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,
   {service:svc})
 try{
  assert.match(app.host.textContent,/Topic heading/)
  assert.match(app.host.textContent,/Comment heading/)
  assert.ok([...app.host.querySelectorAll('strong')].some(el=>el.textContent==='Issue emphasis'))
  assert.ok([...app.host.querySelectorAll('strong')].some(el=>el.textContent==='Readable comment'))
  assert.match(app.host.textContent,/<script>alert\(1\)<\/script>/)
  assert.equal(app.host.querySelector('script,iframe,a[href^="javascript:"]'),null)
  const img=app.host.querySelector('img[alt="broken picture"]')
  assert.ok(img)
  assert.equal(img.getAttribute('referrerpolicy'),'no-referrer')
  await act(async()=>img.dispatchEvent(new Event('error')))
  assert.equal(app.host.querySelector('img[alt="broken picture"]'),null)
  assert.match(app.host.textContent,/图片加载失败：broken picture/)
  const draft=app.host.querySelector('form[aria-label="参与讨论"] textarea')
  await act(async()=>input(draft,'kept across tabs'))
  const [discussion,labour]=app.host.querySelectorAll('[role="tab"]')
  discussion.focus()
  await act(async()=>discussion.dispatchEvent(new window.KeyboardEvent('keydown',{key:'End',bubbles:true})))
  assert.equal(document.activeElement,labour)
  assert.equal(labour.getAttribute('aria-selected'),'true')
  assert.match(app.host.textContent,/\*\*literal labour work\*\*/)
  assert.match(app.host.textContent,/# literal outcome/)
  assert.ok(![...app.host.querySelectorAll('strong')].some(el=>el.textContent==='literal labour work'))
  assert.match(app.host.textContent,/Commit 冲突/)
  assert.match(app.host.textContent,/1 条候选劳动评论格式无效/)
  assert.match(app.host.textContent,/工时可能不完整/)
  assert.equal(app.host.querySelector('[id="'+discussion.getAttribute('aria-controls')+'"]').hidden,true)
  await act(async()=>labour.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Home',bubbles:true})))
  assert.equal(document.activeElement,discussion)
  assert.equal(discussion.getAttribute('aria-selected'),'true')
  assert.equal(app.host.querySelector('form[aria-label="参与讨论"] textarea').value,'kept across tabs')
 }finally{await app.close()}
})

const replyComment=(id,body,extra={})=>({...comment(id,body),html_url:'https://github.com/sample/repo/issues/1#issuecomment-'+id,...extra})
const replyArea=app=>app.host.querySelector('form[aria-label="参与讨论"] textarea')
const replySend=app=>app.host.querySelector('form[aria-label="参与讨论"] button[type="submit"]')
const quoteButtons=app=>[...app.host.querySelectorAll('button[aria-label^="引用回复 "]')]
const quotePreview=app=>app.host.querySelector('[aria-label="当前引用"]')
const issueMount=svc=>mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,
  {service:svc})
test('quote choose/replace/cancel and tabs preserve current-page input; confirmation guards the exact POST',async()=>{
 const rows=[replyComment(101,'first line\nsecond line'),replyComment(102,'second target',{user:{login:'bob'}}),
  replyComment(103,'wrong permalink',{html_url:'https://github.com/other/repo/issues/1#issuecomment-103'})]
 const writes=[]
 const svc=issueService({authorized:true,comments:()=>Promise.resolve({items:rows,hasMore:false}),
  postComment:async(o,r,n,body)=>{writes.push({o,r,n,body});return {id:999}}})
 const app=await issueMount(svc)
 const originalConfirm=window.confirm
 try{
  await act(async()=>input(replyArea(app),'my reply'))
  await act(async()=>quoteButtons(app)[0].click())
  assert.match(quotePreview(app).textContent,/回复 alice/)
  assert.equal(replyArea(app).value,'my reply')
  assert.equal(document.activeElement,replyArea(app))
  await act(async()=>quoteButtons(app)[1].click())
  assert.match(quotePreview(app).textContent,/回复 bob/)
  await act(async()=>quotePreview(app).querySelector('button').click())
  assert.equal(quotePreview(app),null)
  assert.equal(replyArea(app).value,'my reply')
  await act(async()=>quoteButtons(app)[2].click())
  assert.equal(quotePreview(app).querySelector('a'),null)
  await act(async()=>quoteButtons(app)[0].click())
  const [discussion,labourTab]=app.host.querySelectorAll('[role="tab"]')
  await act(async()=>labourTab.click())
  assert.equal(replyArea(app).closest('form').hidden,true)
  await act(async()=>discussion.click())
  assert.equal(replyArea(app).value,'my reply')
  assert.match(quotePreview(app).textContent,/回复 alice/)
  assert.equal(app.host.querySelector('[aria-label="从 GitHub 重新加载此 Issue"]'),null)
  window.confirm=()=>false
  await act(async()=>replySend(app).click())
  assert.equal(writes.length,0)
  assert.ok(quotePreview(app))
  window.confirm=()=>true
  await act(async()=>replySend(app).click())
  await flush()
  assert.deepEqual(writes,[{o:'sample',r:'repo',n:1,body:'回复 [alice](https://github.com/sample/repo/issues/1#issuecomment-101)\n\n> first line\n> second line\n\nmy reply'}])
  assert.equal(replyArea(app).value,'')
  assert.equal(quotePreview(app),null)
  assert.match(app.host.textContent,/已发表；讨论列表已重新读取/)
 }finally{window.confirm=originalConfirm;await app.close()}
})

test('failed/unknown reply keeps current-page input; duplicate submit is blocked and newer edits survive success',async()=>{
 for(const [index,outcome] of ['failure','unknown','success'].entries()){
  const pending=deferred()
  let writes=0
  const svc=issueService({authorized:true,userId:()=>index+10,comments:()=>Promise.resolve({items:[replyComment(101,'one'),replyComment(102,'two')],hasMore:false}),
   postComment:()=>{writes++;return pending.promise}})
  const app=await issueMount(svc)
  try{
   await act(async()=>quoteButtons(app)[0].click())
   await act(async()=>input(replyArea(app),'submitted'))
   const form=replyArea(app).closest('form')
   await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))
    form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})
   assert.equal(writes,1)
   if(outcome==='success'){
    await act(async()=>quoteButtons(app)[1].click())
    await act(async()=>input(replyArea(app),'new current-page input'))
    await act(async()=>pending.resolve({id:999}))
   }else await act(async()=>pending.reject(outcome==='unknown'?Error('网络中断，结果未知'):Object.assign(Error('GitHub rejected'),{status:422})))
   await flush()
   assert.ok(quotePreview(app))
   assert.equal(replyArea(app).value,outcome==='success'?'new current-page input':'submitted')
   if(outcome==='unknown'){
    assert.match(app.host.textContent,/避免重复发表/)
    assert.ok(replySend(app).disabled)
    assert.equal([...app.host.querySelectorAll('button')].some(b=>/解除提交锁定|解锁/.test(b.textContent)),false)
   }else if(outcome==='failure'){
    assert.match(app.host.textContent,/提交未成功/)
    assert.equal(replySend(app).disabled,false)
   }else assert.match(quotePreview(app).textContent,/two/)
   await app.go('/sample/repo/issues/2')
   assert.equal(quotePreview(app),null)
   assert.equal(replyArea(app).value,'')
   await app.go('/sample/repo/issues/1')
   assert.equal(quotePreview(app),null)
   assert.equal(replyArea(app).value,'')
  }finally{await app.close()}
 }
})


const labourWork=app=>[...app.host.querySelectorAll('textarea')].find(el=>el.closest('label')?.textContent.includes('工作内容'))
const labourSend=app=>labourWork(app)?.closest('form')?.querySelector('button[type="submit"]')
const issueTabs=app=>app.host.querySelectorAll('[role="tab"]')
test('comment and labour unknown writes keep independent locks and feedback across cross-kind writes',async()=>{
 for(const [firstIndex,firstKind] of ['comment','labour'].entries()){
  for(const [secondIndex,secondOutcome] of ['failure','success'].entries()){
   let writes=0
   const svc=issueService({authorized:true,userId:()=>20+firstIndex*2+secondIndex,postComment:async()=>{
    writes++
    if(writes===1)throw Error('connection lost')
    if(secondOutcome==='failure')throw Object.assign(Error('GitHub rejected'),{status:422})
    return {id:990+writes}
   }})
   const app=await issueMount(svc)
   const [discussion,labourTab]=issueTabs(app)
   const select=async kind=>act(async()=>{(kind==='comment'?discussion:labourTab).click()})
   const fill=async kind=>act(async()=>input(kind==='comment'?replyArea(app):labourWork(app),
    kind==='comment'?'comment payload':'labour payload'))
   const send=kind=>kind==='comment'?replySend(app):labourSend(app)
   const otherKind=firstKind==='comment'?'labour':'comment'
   try{
    await select(firstKind)
    await fill(firstKind)
    await act(async()=>send(firstKind).click())
    await flush()
    assert.equal(writes,1)
    assert.ok(send(firstKind).disabled)
    assert.match(app.host.textContent,/避免重复发表/)
    await select(otherKind)
    await fill(otherKind)
    await act(async()=>send(otherKind).click())
    await flush()
    assert.equal(writes,2)
    if(secondOutcome==='failure')assert.match(app.host.textContent,/提交未成功/)
    else assert.match(app.host.textContent,/已发表；讨论列表已重新读取/)
    await select(firstKind)
    assert.ok(send(firstKind).disabled,'the first kind remains locked')
    assert.match(app.host.textContent,/避免重复发表/)
    await select(otherKind)
    await fill(otherKind)
    if(secondOutcome==='failure'){
     assert.ok(!send(otherKind).disabled,'a definite failure of the other kind remains retryable')
     assert.match(app.host.textContent,/提交未成功/)
    }else{
     assert.ok(!send(otherKind).disabled,'success of the other kind does not create an uncertainty lock')
     assert.match(app.host.textContent,/已发表；讨论列表已重新读取/)
    }
   }finally{await app.close()}
  }
 }
})

test('confirmed comment and labour writes refresh only the viewed discussion prefix; failure preserves the previous snapshot',async()=>{
 for(const kind of ['comment','labour'])for(const fails of [false,true]){
  let published=false
  const issueFields={comments:4}
  const record=(hours)=>replyComment(102,'\x60\x60\x60yaml\nlabour:\n  work: review\n  hr: ~'+hours+'h\n\x60\x60\x60')
  const svc=issueService({authorized:true,issueFields,comments:async(_n,page)=>{
   if(published&&fails&&page===2)throw Object.assign(Error('controlled refresh failure'),{status:503})
   if(page===1)return {items:[replyComment(101,published?'fresh first':'old first')],hasMore:true}
   if(page===2)return {items:[record(published?1.5:0.5)],hasMore:true}
   if(page===3)return {items:[replyComment(103,'third page')],hasMore:true}
   return {items:[replyComment(104,'fourth page'),replyComment(999,'confirmed post')],hasMore:false}
  },postComment:async()=>{published=true;issueFields.comments=5;return {id:999}}})
  const app=await issueMount(svc)
  const button=text=>[...app.host.querySelectorAll('button')].find(b=>b.textContent===text)
  const summary=()=>app.host.querySelector('[aria-label="最近劳动成果与工时摘要"]')
  const diagnostic=()=>app.host.querySelector('[aria-label="读取状态"] details')
  try{
   for(let i=0;i<2;i++){await act(async()=>button('加载下一页评论').click());await flush()}
   assert.match(diagnostic().textContent,/3 \/ 4/)
   const reading=app.host.querySelector('[aria-label="Issue 阅读区"]')
   const previousCalls=svc.calls.length
   if(kind==='labour')await act(async()=>issueTabs(app)[1].click())
   await act(async()=>input(kind==='comment'?replyArea(app):labourWork(app),'confirmed post'))
   await act(async()=>(kind==='comment'?replySend(app):labourSend(app)).click())
   await flush()
   assert.equal(svc.writes.length,1)
   assert.deepEqual(svc.calls.slice(previousCalls).map(x=>x.page),fails?[1,2]:[1,2,3])
   assert.equal(app.host.querySelector('[aria-label="Issue 阅读区"]'),reading)
   assert.match(app.host.textContent,/third page/)
   assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/issues/1#issuecomment-999"]')?.textContent,
    kind==='labour'?'查看已登记劳动':'查看已发表评论')
   assert.match(summary().textContent,/工时可能不完整/)
   if(fails){
    assert.match(app.host.textContent,/old first/)
    assert.doesNotMatch(app.host.textContent,/fresh first/)
    assert.match(app.host.textContent,/讨论列表刷新失败/)
    assert.equal(summary().querySelector('strong').textContent,'0.5')
    assert.ok(button('加载下一页评论').disabled)
   }else{
    assert.match(app.host.textContent,/fresh first/)
    assert.doesNotMatch(app.host.textContent,/old first/)
    assert.match(diagnostic().textContent,/3 \/ 5/)
    assert.equal(summary().querySelector('strong').textContent,'1.5')
    assert.match(app.host.textContent,/已发表；讨论列表已重新读取/)
    await act(async()=>button('加载下一页评论').click());await flush()
    assert.equal(diagnostic(),null)
    assert.match(summary().textContent,/已读取全部评论/)
    assert.match(app.host.textContent,/fourth page/)
   }
  }finally{await app.close()}
 }
})

test('session change cancels a confirmed publication refresh and excludes late pages from the new reading scope',async()=>{
 const late=deferred(),gateWait=deferred()
 let revalidating=false
 const projectApi={getHome:(...args)=>revalidating?gateWait.promise:fixtureProjectApi.getHome(...args)}
 let stage='initial',userId=1,oldSignal
 const issueFields={comments:3}
 const record=(id,work,hours)=>replyComment(id,'\x60\x60\x60yaml\nlabour:\n  work: '+work+'\n  hr: ~'+hours+'h\n\x60\x60\x60')
 const svc=issueService({authorized:true,userId:()=>userId,issueFields,comments:async(_n,page,signal)=>{
  if(stage==='initial'){
   if(page===1)return {items:[replyComment(101,'original first page')],hasMore:true}
   if(page===2)return {items:[record(102,'original labour',0.5)],hasMore:true}
   if(page===3)return {items:[replyComment(103,'original third page')],hasMore:false}
  }
  if(stage==='refresh'){
   if(page===1)return {items:[replyComment(101,'uncommitted refresh first page')],hasMore:true}
   if(page===2){oldSignal=signal;return late.promise}
  }
  if(stage==='new session'&&page===1)return {items:[
   replyComment(201,'new session first page'),record(202,'new session labour',2)],hasMore:true}
  throw Error('Unexpected publication refresh page: '+stage+' '+page)
 },postComment:async()=>{stage='refresh';issueFields.comments=4;return {id:999}}})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,{service:svc,projectApi})
 const summary=()=>app.host.querySelector('[aria-label="最近劳动成果与工时摘要"]')
 const diagnostic=()=>app.host.querySelector('[aria-label="读取状态"] details')
 const button=text=>[...app.host.querySelectorAll('button')].find(b=>b.textContent===text)
 const reading=()=>app.host.querySelector('[aria-label="Issue 阅读区"]')
 const publishedLink=()=>app.host.querySelector('a[href="https://github.com/sample/repo/issues/1#issuecomment-999"]')
 const latePage={items:[record(302,'late old labour',9),replyComment(303,'late old comment')],hasMore:true}
 try{
  for(let i=0;i<2;i++){await act(async()=>button('加载下一页评论').click());await flush()}
  assert.equal(diagnostic(),null)
  assert.match(summary().textContent,/已读取全部评论/)
  assert.equal(summary().querySelector('strong').textContent,'0.5')
  const originalReading=reading()
  const beforeRefresh=svc.calls.length
  await act(async()=>input(replyArea(app),'confirmed publication'))
  await act(async()=>replySend(app).click());await flush()
  assert.ok(oldSignal,'the second refresh page must be in flight')
  assert.equal(oldSignal.aborted,false)
  assert.deepEqual(svc.calls.slice(beforeRefresh).map(x=>x.page),[1,2])
  assert.ok(reading()===originalReading,'ordinary confirmed-write refresh preserves reading nodes')
  assert.match(diagnostic().textContent,/3 \/ 3/)
  assert.match(originalReading.textContent,/original first page/)
  assert.match(originalReading.textContent,/original third page/)
  assert.doesNotMatch(originalReading.textContent,/uncommitted refresh first page/)
  assert.match(summary().textContent,/工时可能不完整/)
  assert.doesNotMatch(summary().textContent,/已读取全部评论/)
  assert.equal(summary().querySelector('strong').textContent,'0.5')
  assert.ok(publishedLink(),'confirmed write has its own source before the read completes')
  assert.equal(replyArea(app),null)
  assert.equal(replySend(app),null)
  assert.equal(labourSend(app),undefined)
  assert.equal(svc.writes.length,1)
  stage='new session';userId=2;revalidating=true
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await flush()
  assert.equal(oldSignal.aborted,true)
  assert.ok(!reading(),'project gate hides the previous reading surface until revalidated')
  assert.equal(replyArea(app),null)
  assert.equal(publishedLink(),null)
  assert.deepEqual(svc.calls.slice(beforeRefresh).map(x=>x.page),[1,2])
  await act(async()=>gateWait.resolve(await fixtureProjectApi.getHome('sample','repo')));await flush()
  assert.deepEqual(svc.calls.slice(beforeRefresh).map(x=>x.page),[1,2,1])
  assert.ok(reading(),'current project reading surface is restored after revalidation')
  assert.match(diagnostic().textContent,/2 \/ 4/)
  assert.match(reading().textContent,/new session first page/)
  assert.doesNotMatch(reading().textContent,/original first page|original third page|uncommitted refresh first page/)
  assert.equal(summary().querySelector('strong').textContent,'2')
  assert.match(summary().textContent,/工时可能不完整/)
  assert.equal(publishedLink(),null)
  assert.doesNotMatch(app.host.textContent,/GitHub 已确认发表|已发表；讨论列表已重新读取/)
  assert.equal(replyArea(app).value,'')
  await act(async()=>input(replyArea(app),'new session draft'))
  assert.equal(replySend(app).disabled,false)
  await act(async()=>late.resolve(latePage));await flush()
  assert.deepEqual(svc.calls.slice(beforeRefresh).map(x=>x.page),[1,2,1])
  assert.match(reading().textContent,/new session first page/)
  assert.doesNotMatch(reading().textContent,/late old labour|late old comment|uncommitted refresh first page|original third page/)
  assert.match(diagnostic().textContent,/2 \/ 4/)
  assert.equal(summary().querySelector('strong').textContent,'2')
  assert.equal(publishedLink(),null)
  assert.equal(replyArea(app).value,'new session draft')
  assert.equal(svc.writes.length,1)
 }finally{gateWait.resolve(await fixtureProjectApi.getHome('sample','repo'));late.resolve(latePage);await app.close()}
})

test('labour advanced fields expand only for their validation errors and preserve the user toggle on write failures',async()=>{
 let outcome='denied'
 const svc=issueService({authorized:true,postComment:async()=>{
  if(outcome==='unknown')throw Error('connection lost')
  throw Object.assign(Error('GitHub rejected'),{status:422})
 }})
 const app=await issueMount(svc)
 try{
  await act(async()=>issueTabs(app)[1].click())
  const form=labourWork(app).closest('form')
  const details=form.querySelector('details')
  const commits=details.querySelector('textarea')
  const start=details.querySelector('input[type="datetime-local"]')
  const submit=async()=>act(async()=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
  await act(async()=>input(labourWork(app),'Review'))
  assert.equal(details.open,false)
  await act(async()=>input(commits,'invalid'))
  await submit()
  assert.equal(details.open,true)
  assert.match(form.textContent,/完整、无重复的 Commit SHA/)
  assert.equal(svc.writes.length,0)
  await act(async()=>{input(commits,'');input(start,'2026-11-28T10:00');details.open=false})
  await submit()
  assert.equal(details.open,true)
  assert.match(form.textContent,/成对、有效且顺序正确/)
  assert.equal(svc.writes.length,0)
  await act(async()=>{input(start,'');details.open=false})
  await submit();await flush()
  assert.equal(details.open,false)
  assert.match(form.textContent,/提交未成功/)
  assert.equal(svc.writes.length,1)
  outcome='unknown'
  await act(async()=>{details.open=true})
  await submit();await flush()
  assert.equal(details.open,true)
  assert.match(form.textContent,/提交状态未知/)
  assert.ok(labourSend(app).disabled)
  assert.equal(svc.writes.length,2)
  await act(async()=>{details.open=false})
  await flush()
  assert.equal(details.open,false)
 }finally{await app.close()}
})

test('unknown write locks survive same Issue remount and isolate verified account/session changes',async()=>{
 let userId=1,writes=0
 const stored=JSON.stringify({...localStorage})
 const svc=issueService({authorized:true,userId:()=>userId,postComment:async()=>{writes++;if(writes===1)throw Error('connection lost');throw Object.assign(Error('controlled write throttle'),{status:429,retryAfter:'12'})}})
 const app=await issueMount(svc)
 try{
  await act(async()=>input(replyArea(app),'issue one'))
  await act(async()=>replySend(app).click())
  await flush()
  assert.equal(writes,1)
  assert.ok(replySend(app).disabled)
  await app.go('/sample/repo/issues/2')
  await flush();await flush()
  await act(async()=>input(replyArea(app),'issue two fresh input'))
  assert.ok(!replySend(app).disabled,'a different Issue gets a fresh in-memory lock scope')
  await app.go('/sample/repo/issues/1')
  await flush();await flush()
  await act(async()=>input(replyArea(app),'issue one fresh input'))
  assert.ok(replySend(app).disabled,'same verified actor must retain the unknown lock after remount')
  assert.equal(writes,1)
  await act(async()=>buttonWith(app.host,'我已在 GitHub 核查，允许再次发表评论').click());await flush()
  assert.equal(writes,1,'explicit reconciliation never replays the POST')
  assert.ok(!replySend(app).disabled)
  await act(async()=>input(replyArea(app),'new account check'))
  await act(async()=>replySend(app).click())
  await flush()
  assert.equal(writes,2)
  assert.ok(replySend(app).disabled)
  userId=2
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await flush()
  await flush()
  assert.equal(replyArea(app).value,'')
  await act(async()=>input(replyArea(app),'new account fresh input'))
  assert.ok(!replySend(app).disabled,'re-verifying a different account clears the prior account page lock')
  assert.equal(writes,2,'session revalidation never replays the uncertain POST')
  assert.equal(JSON.stringify({...localStorage}),stored,'discussion draft bodies and reconciliation records never enter localStorage')
 }finally{await app.close()}
})





test('Members full cards preserve stored order, complete profile content, safe links and scoped permissions',async()=>{
 const key='labourchain:display-branch:sample/repo'
 const original=localStorage.getItem(key)
 localStorage.setItem(key,'feature/docs')
 const bio='First line\n'+'Long biography '.repeat(100)+'\nLast line'
 const members=[{id:'z',name:'Zed',role:'Maintainer',bio,githubUsername:'zed',
   avatarUrl:'https://example.com/avatar.png',links:[{label:'Portfolio',url:'https://example.com/portfolio'},{label:'Notes',url:'https://example.com/notes'}]},
   {id:'a',name:'Ada'}]
 const reads=[],checks=[]
 let allowed=false,capabilityActor=2
 const api={
   getHome:async(o,r,b)=>{reads.push(b);return {repositoryAccess:'installed',repository:{name:r,full_name:o+'/'+r},
      branch:b,venture:{state:'ready',branch:'main'},team:{state:'ready',members},readme:{state:'missing'}}},
   getCapability:async(o,r,b)=>{checks.push(b);if(!allowed)throw Error('temporary capability error')
      return {user:{id:capabilityActor,login:'operator'},mode:'direct',branch:'main'}},
 }
 let app
 try{
   app=await mount('/sample/repo/members','/:owner/:repo/members',Members,{api})
   const cards=[...app.host.querySelectorAll('article')]
   assert.equal(cards.length,2)
   assert.deepEqual(cards.map(card=>card.querySelector('h2').textContent),['Zed','Ada'])
   assert.ok([...cards[0].querySelectorAll('p')].some(p=>p.textContent===bio))
   assert.equal(cards[1].querySelector('p'),null)
   assert.equal(cards[1].querySelector('a'),null)
   assert.deepEqual([...cards[0].querySelectorAll('a')].map(a=>[a.textContent,a.getAttribute('href')]),
     [['GitHub @zed','https://github.com/zed'],['Portfolio','https://example.com/portfolio'],['Notes','https://example.com/notes']])
   for(const a of cards[0].querySelectorAll('a')){
     assert.equal(a.target,'_blank')
     assert.ok(a.relList.contains('noopener')&&a.relList.contains('noreferrer'))
   }
   const img=cards[0].querySelector('img')
   assert.ok(img)
   await act(async()=>img.dispatchEvent(new Event('error')))
   assert.equal(cards[0].querySelector('img'),null)
   assert.match(app.host.querySelector('h1').textContent,/团队成员 \(2\)/)
   assert.equal(app.host.querySelector('a[href="/sample/repo/members/register"]'),null)
   assert.match(app.host.textContent,/登记权限暂无法验证/)
   allowed=true
   await act(async()=>[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重试检查').click())
   await flush()
   assert.equal(app.host.querySelector('a[href="/sample/repo/members/register"]'),null)
   assert.match(app.host.textContent,/当前身份或分支不匹配/)
   capabilityActor=1
   await act(async()=>[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重试检查').click())
   await flush()
   assert.ok(app.host.querySelector('a[href="/sample/repo/members/register"]'))
   assert.doesNotMatch(app.host.textContent,/成员登记与读取详情|已验证操作者|写入分支 main/)
   assert.ok(reads.length&&reads.every(b=>b==='feature/docs'))
   assert.ok(checks.length&&checks.every(b=>b==='main'))
   assert.equal(app.host.querySelectorAll('article').length,2)
 }finally{if(app)await app.close();if(original===null)localStorage.removeItem(key);else localStorage.setItem(key,original)}
})

test('structured repository denial coalesces read failures and retry adds no success probe',async()=>{
 const {RepoAccessRequestProvider}=await server.ssrLoadModule('/plugins/github-access/src/RepoAccessNotice.tsx')
 const {inspectRepoAccess}=await server.ssrLoadModule('/plugins/github-access/src/access.ts')
 let allowed=false,capability=0,ordinary=false
 const requests=[]
 const request=async(path,init)=>{
   requests.push(path)
   assert.ok(init.signal)
   if(path==='/api/github-session')return Response.json({authenticated:true,user:{id:1,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}})
   assert.match(path,/github-installation-probe/)
   return Response.json({state:'needs_installation',repository:'sample/repo',action_url:'https://github.com/apps/labourchain/installations/new'})
 }
 const denial=()=>Object.assign(Error('denied'),{status:403,state:'repo_access_required'})
 const api={getHome:async(o,r,b)=>{if(!allowed)throw ordinary?Error('ordinary read failure'):denial();return {repositoryAccess:'installed',repository:{name:r,full_name:o+'/'+r,description:'Recovered repository'},branch:b,venture:{state:'ready',branch:'main'},team:{state:'empty',members:[]},readme:{state:'missing'}}},
   getFeed:async(o,r,page)=>{if(!allowed)throw ordinary?Error('ordinary feed failure'):denial();return {repositoryAccess:'installed',page,items:[],hasMore:false}},
   getCapability:async()=>{capability++;throw Error('denied')}}
 function Page(){return h(RepoAccessRequestProvider,{request},h(Home,{api,issueApi:authorizedIssueApi}))}
 const originalLinks=app=>[...app.host.querySelectorAll('a')].filter(a=>['在 GitHub 查看项目','查看项目来源'].includes(a.textContent))
 function assertSource(app){
   const links=originalLinks(app)
   assert.equal(links.length,1)
   assert.equal(links[0].getAttribute('href'),'https://github.com/sample/repo')
   assert.equal(links[0].target,'_blank')
   assert.ok(links[0].relList.contains('noopener'))
   assert.ok(links[0].relList.contains('noreferrer'))
 }
 ordinary=true
 const failed=await mount('/sample/repo','/:owner/:repo',Page,{})
 try{
   await flush()
   assert.match(failed.host.textContent,/暂时无法打开此项目/)
   assert.equal(failed.host.querySelector('[aria-label="仓库访问授权"]'),null)
   assertSource(failed)
   assert.deepEqual(requests,[])
   assert.equal(capability,0)
   const retry=[...failed.host.querySelectorAll('button')].find(b=>b.textContent==='重试')
   assert.ok(retry)
   allowed=true
   await act(async()=>retry.click());await flush()
   assert.match(failed.host.textContent,/Recovered repository/)
   assert.equal(originalLinks(failed).length,0)
   assert.deepEqual(requests,[])
 }finally{await failed.close()}
 allowed=false;ordinary=false;capability=0
 const app=await mount('/sample/repo','/:owner/:repo',Page,{})
 try{
   await flush();await flush()
   assert.equal(app.host.querySelectorAll('[aria-label="仓库访问授权"]').length,1)
   assert.equal(requests.length,2)
   assert.equal(capability,0)
   assert.ok(app.host.querySelector('a[href="https://github.com/apps/labourchain/installations/new"]'))
   assertSource(app)
   assert.ok(originalLinks(app)[0].closest('[aria-label="仓库访问授权"]'))
   allowed=true
   const retry=[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重新核验并读取')
   await act(async()=>retry.click());await flush()
   assert.match(app.host.textContent,/Recovered repository/)
   assert.equal(app.host.querySelectorAll('[aria-label="仓库访问授权"]').length,0)
   assert.equal(originalLinks(app).length,0)
   assert.equal(requests.length,2)
 }finally{await app.close()}
 let anonymousCalls=0
 assert.deepEqual(await inspectRepoAccess('sample','repo',new AbortController().signal,async()=>{anonymousCalls++;return Response.json({authenticated:false})}),{state:'login_required'})
 assert.equal(anonymousCalls,1)
})

test('actual RepoPanel route keeps current list and refresh after invalid or reserved URL',async()=>{
 const reads=[],probes=[]
 const api=Object.freeze({
  getRepositories:async(...args)=>{probes.push(args);throw Error('unexpected probe')},
  getIssues:async(owner,name)=>{reads.push(owner+'/'+name);return installedData([{number:1,title:'List '+owner+'/'+name,comments:0,html_url:'https://github.com/'+owner+'/'+name+'/issues/1'}])},
  getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('unexpected verify')},
  createIssue:async()=>{throw Error('unexpected write')},
 })
 const store=makeRepoStore(api)
 const app=await mount('/sample/repo/issues','/:owner/:repo/issues',RepoPanel,{store})
 try{
  assert.match(app.host.textContent,/List sample\/repo/)
  const initial=store.getSnapshot(),count=reads.length
  const field=app.host.querySelector('input[type="url"]')
  const submit=async value=>{
   await act(async()=>input(field,value))
   await act(async()=>app.host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
   await flush()
  }
  for(const value of ['https://evil.example/sample/repo','https://github.com/playground/repo','https://github.com/assets/repo','https://github.com/api/repo','https://github.com/topic/repo']){
   await submit(value)
   assert.equal(field.getAttribute('aria-invalid'),'true')
   assert.match(app.host.textContent,/保留路径冲突/)
   assert.match(app.host.textContent,/List sample\/repo/)
   assert.equal(store.getSnapshot(),initial)
   assert.equal(reads.length,count)
   assert.doesNotMatch(app.host.textContent,/正在读取项目/)
   assert.equal([...app.host.querySelectorAll('button')].find(x=>x.textContent==='重新核验').disabled,false)
  }
  await act(async()=>[...app.host.querySelectorAll('button')].find(x=>x.textContent==='重新核验').click());await flush()
  assert.equal(reads.length,count+1)
  assert.equal(reads.at(-1),'sample/repo')
  await submit('https://github.com/other/second')
  assert.match(app.host.textContent,/List other\/second/)
  assert.doesNotMatch(app.host.textContent,/List sample\/repo|保留路径冲突/)
  assert.equal(reads.at(-1),'other/second')
  assert.equal(store.getSnapshot().selected,'other/second')
  await submit(' HTTPS://GITHUB.COM/OTHER/SECOND/ ')
  assert.match(app.host.textContent,/List other\/second/)
  assert.equal(store.getSnapshot().targetUrl,'https://github.com/other/second')
  assert.deepEqual(probes,[])
 }finally{await app.close();store.dispose()}
})
test('Issue pagination denial preserves reading nodes, current-page input and uncertain-write feedback through failed and successful recovery',async()=>{
 const {RepoAccessRequestProvider}=await server.ssrLoadModule('/plugins/github-access/src/RepoAccessNotice.tsx')
 let blocked=false,failRefresh=false,writes=0
 const reads=[]
 const denied=()=>Object.assign(Error('仓库授权失败'),{status:403,state:'repo_access_required'})
 const svc=issueService({authorized:true,comments:(_n,page,signal)=>{
   reads.push(page)
   if(page===2&&blocked||page===1&&failRefresh)return Promise.reject(denied())
   return Promise.resolve({items:[comment(page,'Read comment '+page)],hasMore:page===1})
 },postComment:async()=>{writes++;throw Error('连接中断，提交状态未知')}})
 const request=async()=>Response.json({authenticated:false})
 function Page(){return h(RepoAccessRequestProvider,{request},h(Issue,{service:svc}))}
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Page,{})
 try{
  const field=app.host.querySelector('form[aria-label="参与讨论"] textarea')
  const reading=app.host.querySelector('[aria-label="Issue 阅读区"]')
  await act(async()=>input(field,'Retain draft'))
  const send=()=>app.host.querySelector('form[aria-label="参与讨论"] button[type="submit"]')
  assert.ok(!send().disabled)
  await act(async()=>send().click());await flush()
  assert.equal(writes,1)
  assert.match(app.host.textContent,/提交状态未知/)
  blocked=true
  const next=[...app.host.querySelectorAll('button')].find(b=>b.textContent==='加载下一页评论')
  await act(async()=>next.click());await flush()
  assert.equal(app.host.querySelector('[aria-label="Issue 阅读区"]'),reading)
  assert.equal(app.host.querySelector('form[aria-label="参与讨论"] textarea'),null)
  assert.match(app.host.querySelector('[aria-label="保留的评论草稿"]').textContent,/Retain draft/)
  assert.match(app.host.textContent,/Read comment 1/)
  assert.match(app.host.textContent,/提交状态未知/)
  assert.equal(app.host.querySelectorAll('[aria-label="仓库访问授权"]').length,1)
  assert.equal(send(),null)
  assert.ok(next.disabled)
  assert.equal(app.host.querySelector('[aria-label="从 GitHub 重新加载此 Issue"]'),null)
  assert.equal([...app.host.querySelectorAll('button')].filter(b=>b.textContent==='重试本页').length,0)
  const retry=()=>[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重新核验并读取')
  failRefresh=true
  await act(async()=>retry().click());await flush()
  assert.equal(app.host.querySelector('[aria-label="Issue 阅读区"]'),reading)
  assert.match(app.host.querySelector('[aria-label="保留的评论草稿"]').textContent,/Retain draft/)
  assert.match(app.host.textContent,/Read comment 1/)
  assert.match(app.host.textContent,/提交状态未知/)
  assert.equal(send(),null)
  failRefresh=false;blocked=false
  await act(async()=>retry().click());await flush()
  assert.equal(app.host.querySelector('[aria-label="Issue 阅读区"]'),reading)
  assert.equal(app.host.querySelector('form[aria-label="参与讨论"] textarea').value,'Retain draft')
  assert.ok(send().disabled,'unknown write remains locked after recovery')
  assert.equal(app.host.querySelectorAll('[aria-label="仓库访问授权"]').length,0)
  assert.match(app.host.textContent,/Read comment 1/)
  assert.match(app.host.textContent,/提交状态未知/)
  assert.equal(reads.at(-1),1,'recovery restarts the Issue and first page, not a POST')
  assert.equal(writes,1)
 }finally{await app.close()}
})


test('Topic pending config PR survives failed or unchanged rechecks and unlocks only on a changed version',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const baseline={repository:{owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},
  readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',
  configText:'# 活动配置\n\ntopic: labourchain\n  # 登记项目说明\nwhitelist: false\n# 横幅说明\n',headSha:'a'.repeat(40),configSha:'b'.repeat(40),
  defaultBranch:'main',allowedRepositories:[]}
 const image='https://cdn.example.test/render?width=1200#banner'
 const draft='# 活动配置\n\ntopic: edited-topic\n  # 登记项目说明\nwhitelist: true\n# 横幅说明\ncover: '+image+'\nfull-description: false\n'
 let nextRead=()=>Promise.resolve(baseline),writes=0,current=baseline
 const refreshes=[]
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const requests=[]
 const api=createTopicPageApi(observeHttp(async(address,init={})=>{
  const url=new URL(address,'https://local.test'),method=init.method||'GET'
  requests.push({path:url.pathname,method})
  assert.equal(url.origin,'https://local.test')
  if(url.pathname==='/api/github-session'&&method==='GET')return Response.json({authenticated:true,user:{id:1,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}})
  if(url.pathname==='/api/topic-page'&&method==='GET'){
   assert.equal(url.searchParams.get('owner'),'sample')
   assert.equal(url.searchParams.get('repo'),'repo')
   if(url.searchParams.get('refresh')==='1')refreshes.push(init.signal)
   try{current=await nextRead();return Response.json(current)}
   catch(error){return Response.json({error:error.message,stage:'source'},{status:503})}
  }
  if(url.pathname==='/api/topic-projects'&&method==='GET'){
   assert.equal(url.searchParams.get('owner'),'sample')
   assert.equal(url.searchParams.get('repo'),'repo')
   assert.equal(url.searchParams.get('page'),'1')
   return Response.json({page:1,offset:0,perPage:100,totalCount:0,
    hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[]})
  }
  if(url.pathname==='/api/topic-config'&&method==='GET')return Response.json({state:'ready',target:'sample/repo',branch:current.defaultBranch,headSha:current.headSha,fileSha:current.configSha,mode:'pr',canSave:true})
  if(url.pathname==='/api/topic-config'&&method==='POST'){
   writes++
   assert.equal(init.credentials,'same-origin')
   assert.equal(init.headers['X-LabourChain-Write'],'1')
   assert.deepEqual(JSON.parse(init.body),{owner:'sample',repo:'repo',content:draft,
    expectedHeadSha:baseline.headSha,expectedFileSha:baseline.configSha,confirmed:true,actorId:1})
   return Response.json({state:'pending_pr',effective:false,branch:'maintenance',prUrl:'https://github.com/sample/repo/pull/81'})
  }
  throw Error('Unexpected Topic HTTP request: '+address)
 }))
 const app=await mount('/sample/repo/config/topic','/:owner/:repo/config/topic',Topic,{owner:'sample',repo:'repo',api,configOnly:true})
 const field=()=>app.host.querySelector('#topic-config-topic')
 const button=text=>[...app.host.querySelectorAll('button')].find(b=>b.textContent===text)
 const save=()=>button('保存设置')
 const recheck=()=>button('重新检查默认分支配置')
 const authorize=async()=>{await act(async()=>button('检查活动管理权限').click());await flush()}
 try{
  assert.equal(field(),null);await authorize()
  assert.equal(field().value,'labourchain')
  assert.equal(app.host.querySelector('[role="switch"]').checked,false);assert.equal(save().disabled,true)
  await act(async()=>save().click());assert.equal(writes,0)
  const cover=app.host.querySelector('#topic-config-cover')
  await act(async()=>input(cover,'javascript:alert(1)'));assert.equal(save().disabled,true);assert.equal(app.host.querySelector('img[alt="活动横幅预览"]'),null)
  await act(async()=>input(cover,image));assert.equal(app.host.querySelector('img[alt="活动横幅预览"]'),null)
  await act(async()=>button('预览横幅').click());assert.equal(app.host.querySelector('img[alt="活动横幅预览"]').getAttribute('src'),image)
  await act(async()=>button('清除横幅').click());assert.equal(cover.value,'');assert.equal(save().disabled,true)
  const toggle=app.host.querySelector('[role="switch"]')
  await act(async()=>toggle.click());assert.equal(toggle.checked,true);assert.equal(save().disabled,false)
  await act(async()=>toggle.click());assert.equal(toggle.checked,false);assert.equal(save().disabled,true)
  const full=app.host.querySelector('#topic-config-full-description');assert.equal(full.checked,true)
  await act(async()=>full.click());assert.equal(full.checked,false);assert.equal(save().disabled,false)
  await act(async()=>input(field(),''));assert.equal(save().disabled,true)
  await act(async()=>input(field(),'edited-topic'))
  await act(async()=>toggle.click());await act(async()=>input(cover,image))
  await act(async()=>save().click())
  await flush()
  assert.equal(writes,1)
  assert.ok(save().disabled)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/pull/81"]'))
  const same=deferred()
  nextRead=()=>same.promise
  await act(async()=>recheck().click())
  assert.ok(refreshes.length>0)
  same.resolve(baseline)
  await flush()
  assert.equal(field(),null);await authorize()
  assert.equal(field().value,'edited-topic');assert.equal(app.host.querySelector('[role="switch"]').checked,true);assert.equal(app.host.querySelector('#topic-config-cover').value,image);assert.equal(app.host.querySelector('#topic-config-full-description').checked,false)
  assert.ok(save().disabled)
  await act(async()=>save().click())
  assert.equal(writes,1)
  nextRead=()=>Promise.reject(Object.assign(Error('controlled source 503'),{status:503,stage:'source'}))
  await act(async()=>recheck().click())
  await flush()
  assert.match(app.host.textContent,/controlled source 503/)
  assert.equal(writes,1)
  nextRead=()=>Promise.resolve(baseline)
  await act(async()=>app.host.querySelector('button[aria-label="重新读取活动配置"]').click())
  await flush()
  assert.equal(field(),null);await authorize()
  assert.equal(field().value,'edited-topic');assert.equal(app.host.querySelector('[role="switch"]').checked,true);assert.equal(app.host.querySelector('#topic-config-cover').value,image);assert.equal(app.host.querySelector('#topic-config-full-description').checked,false)
  assert.ok(save().disabled)
  nextRead=()=>Promise.resolve({...baseline,headSha:'c'.repeat(40),configSha:'d'.repeat(40),
   configText:'topic: remote-topic\nwhitelist: false\n',config:{topic:'remote-topic',whitelist:false}})
  await act(async()=>recheck().click())
  await flush()
  assert.equal(field(),null);await authorize()
  assert.equal(field().value,'edited-topic');assert.equal(app.host.querySelector('[role="switch"]').checked,true);assert.equal(app.host.querySelector('#topic-config-cover').value,image);assert.equal(app.host.querySelector('#topic-config-full-description').checked,false)
  assert.equal(save().disabled,false)
  assert.equal(writes,1)
 }finally{await app.close()}
})

test('Topic project pagination coalesces rapid UI requests and preserves loaded results after a failed page',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const snapshot={repository:{owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},
  readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',
  configText:'topic: labourchain\nwhitelist: false\n',headSha:'a'.repeat(40),configSha:'b'.repeat(40),
  defaultBranch:'main',allowedRepositories:[]}
 const project=id=>({id,full_name:'member/project-'+id,name:'project-'+id,owner:'member',
  description:'Project '+id,html_url:'https://github.com/member/project-'+id,stargazers_count:1,language:null})
 const page=(n,items,more)=>({page:n,offset:0,perPage:100,totalCount:11,hasNext:more,
  nextPage:more?2:null,nextOffset:more?0:null,windowExhausted:false,items})
 const pending=deferred()
 let page2Calls=0,actor=null,adminReads=0
 const requests=[]
 const api=createTopicPageApi(observeHttp(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  assert.equal(init.method||'GET','GET')
  if(url.pathname==='/api/github-session')return Response.json(actor?{authenticated:true,user:{id:actor,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}}:{authenticated:false})
  if(url.pathname==='/api/topic-projects'&&url.searchParams.get('view')==='cover')return Response.json({repositoryId:Number(url.searchParams.get('repositoryId')),full_name:url.searchParams.get('owner')+'/'+url.searchParams.get('repo'),cover_url:null})
  assert.equal(url.searchParams.get('owner'),'sample')
  assert.equal(url.searchParams.get('repo'),'repo')
  if(url.pathname==='/api/topic-page')return Response.json(snapshot)
  if(url.pathname==='/api/topic-config'){adminReads++;assert.equal(Number(url.searchParams.get('actorId')),actor);return Response.json({state:'ready',target:'sample/repo',branch:'main',headSha:snapshot.headSha,fileSha:snapshot.configSha,mode:'commit',canSave:true})}
  assert.equal(url.pathname,'/api/topic-projects')
  assert.equal(url.searchParams.get('head'),snapshot.headSha)
  const n=Number(url.searchParams.get('page'))
  requests.push(n)
  if(n===1)return Response.json(page(1,[{...project(1),owner:'api',full_name:'api/project-1',html_url:'https://github.com/api/project-1'},
   {...project(2),html_url:'https://github.com/other/project-2'},...Array.from({length:8},(_,i)=>project(i+3))],true))
  assert.equal(n,2)
  page2Calls++
  return page2Calls===1?pending.promise:Response.json({...page(2,[project(10),project(11)],false),totalCount:1001,windowExhausted:true})
 }))
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{owner:'sample',repo:'repo',api})
 const button=text=>[...app.host.querySelectorAll('button')].find(b=>b.textContent===text)
 const cards=()=>app.host.querySelectorAll('[data-topic-masonry-item]')
 try{
  assert.equal(cards().length,10)
  assert.equal(adminReads,0)
  actor=1;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(adminReads,1);assert.ok(app.host.querySelector('a[aria-label="活动设置"]'))
  assert.ok(app.host.querySelector('a[href="https://github.com/api/project-1"]'))
  assert.equal(app.host.querySelector('a[href="/api/project-1"]'),null)
  assert.equal(app.host.querySelector('a[href="/member/project-2"],a[href="https://github.com/other/project-2"]'),null)
  const more=button('加载更多')
  assert.ok(more)
  await act(async()=>{more.dispatchEvent(new MouseEvent('click',{bubbles:true}));more.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
  assert.equal(page2Calls,1)
  pending.resolve(Response.json({error:'controlled page 429',stage:'topic-search'},{status:429}))
  await flush()
  assert.equal(cards().length,10)
  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/controlled page 429/)
   assert.match(app.host.querySelector('[role="alert"] > p').textContent,/项目.*不完整/)
  await act(async()=>button('重试加载更多').click());await flush()
  assert.equal(page2Calls,1);assert.equal(cards().length,10)
  const clock=Date.now
  try{const later=clock()+61000;Date.now=()=>later;await act(async()=>button('重试加载更多').click());await flush()}finally{Date.now=clock}
  assert.equal(page2Calls,2)
  assert.equal(cards().length,11)
  assert.equal(app.host.querySelectorAll('a[href="https://github.com/member/project-10"]').length,1)
  const projectLink=app.host.querySelector('a[href="/member/project-10"]')
  assert.ok(projectLink?.querySelector('h3'))
  assert.equal(projectLink.querySelector('a'),null)
  assert.ok(projectLink.parentElement.querySelector('a[href="https://github.com/member/project-10"]'))
  assert.equal(button('加载更多'),undefined)
  assert.match(app.host.textContent,/1000 条可访问上限/)
  assert.deepEqual(requests,[1,2,2]);assert.equal(adminReads,1)
  await act(async()=>app.host.querySelector('button[aria-label="刷新项目"]').click());await flush()
  assert.equal(adminReads,2);assert.deepEqual(requests,[1,2,2,1]);assert.ok(app.host.querySelector('a[aria-label="活动设置"]'))
 }finally{await app.close()}
})

test('Member management permission cannot survive logout or a late old capability response',async()=>{
 const pending=deferred()
 const calls=[]
 let phase='initial'
 const api={getHome:async(o,r,branch)=>({repositoryAccess:'installed',repository:{name:r,full_name:o+'/'+r},branch,
  venture:{state:'ready',branch:'main'},team:{state:'ready',members:[{id:'one',name:'Visible member'}]},readme:{state:'missing'}}),
  getCapability:async(o,r,branch,signal)=>{
   calls.push({o,r,branch,signal,phase})
   if(phase==='initial')return pending.promise
   if(phase==='allowed')return {user:{id:1,login:'operator'},mode:'commit',branch:'main'}
   throw Object.assign(Error('logged out'),{status:401})
  }}
 const app=await mount('/sample/repo/members','/:owner/:repo/members',Members,{api})
 const link=()=>app.host.querySelector('a[href="/sample/repo/members/register"]')
 try{
  assert.match(app.host.textContent,/Visible member/)
  assert.equal(link(),null)
  assert.ok(calls.length)
  phase='allowed'
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await flush()
  assert.ok(link())
  phase='logout'
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await flush()
  assert.equal(link(),null)
  assert.match(app.host.textContent,/Visible member/)
  assert.ok(calls.filter(c=>c.phase==='initial').every(c=>c.signal.aborted))
  pending.resolve({user:{id:1,login:'stale'},mode:'commit',branch:'main'})
  await flush()
  assert.equal(link(),null)
  assert.ok(calls.every(c=>c.o==='sample'&&c.r==='repo'&&c.branch==='main'))
 }finally{await app.close()}
})

test('Topic report controller blocks duplicate and unknown POSTs until explicit recheck',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const pending=deferred()
 const writes=[],preflights=[],unexpected=[]
 let proofs=0
 const api=createTopicPageApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  if(url.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:1,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}})
  if(url.pathname==='/api/topic-page')return Response.json({error:'controlled source 503',stage:'source'},{status:503})
  if(url.pathname==='/api/topic-report'&&(init.method||'GET')==='GET'){
   preflights.push([url.searchParams.get('owner'),url.searchParams.get('repo')])
   return Response.json({state:'ready',proof:'proof-'+(++proofs)})
  }
  if(url.pathname==='/api/topic-report'&&init.method==='POST'){
   writes.push({body:JSON.parse(init.body),write:init.headers['X-LabourChain-Write'],credentials:init.credentials})
   if(writes.length===1)return pending.promise
   return Response.json({state:'created',issue:{number:71,html_url:'https://github.com/sample/repo/issues/71'}},{status:201})
  }
  unexpected.push([String(address),init.method]);throw Error('Unexpected Topic request')
 })
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{owner:'sample',repo:'repo',api})
 const dialog=()=>app.host.querySelector('[role="dialog"]')
 const button=text=>[...app.host.querySelectorAll('button')].find(b=>b.textContent===text)
 const submit=()=>dialog().querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))
 try{
  await act(async()=>button('报告问题').click());await flush()
  assert.equal(proofs,1)
  const title='Edited report',body='Keep this draft'
  await act(async()=>{input(dialog().querySelector('input'),title);input(dialog().querySelector('textarea'),body)})
  assert.ok(!dialog().querySelector('button[type="submit"]').disabled)
  await act(async()=>{submit();submit()})
  assert.equal(writes.length,1)
  assert.equal(dialog().querySelector('button[aria-label="关闭"]').disabled,true)
  assert.deepEqual(writes[0],{body:{owner:'sample',repo:'repo',title,body,confirmed:true,proof:'proof-1',actorId:1},write:'1',credentials:'same-origin'})
  for(const field of dialog().querySelectorAll('input,textarea')){
   assert.equal(field.readOnly,true);assert.equal(field.disabled,false)
  }
  pending.reject(new TypeError('connection lost after request'))
  await flush()
  assert.equal(dialog().querySelector('form'),null)
  assert.match(dialog().textContent,/Edited report/)
  assert.match(dialog().textContent,/Keep this draft/)
  assert.match(dialog().textContent,/之前的创建结果未知/)
  assert.equal(dialog().querySelector('button[type="submit"]'),null)
  assert.equal(writes.length,1)
  await act(async()=>button('我已在 GitHub 核查，允许再次提交').click());await flush()
  assert.equal(proofs,2)
  assert.equal(writes.length,1)
  assert.ok(!dialog().querySelector('button[type="submit"]').disabled)
  await act(async()=>submit());await flush()
  assert.equal(writes.length,2)
  assert.deepEqual(writes[1],{...writes[0],body:{...writes[0].body,proof:'proof-2'}})
  assert.deepEqual(preflights,[['sample','repo'],['sample','repo']])
  assert.deepEqual(unexpected,[])
  assert.equal(dialog(),null)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/issues/71"]'))
 }finally{await app.close()}
})

test('Topic denied report preflight cannot dispatch a write and offers the exact GitHub fallback',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const requests=[]
 const api=createTopicPageApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  requests.push({path:url.pathname,query:url.search,method:init.method||'GET'})
  if(url.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:1,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}})
  if(url.pathname==='/api/topic-page')return Response.json({error:'source unavailable',stage:'source'},{status:503})
  if(url.pathname==='/api/topic-report'&&(init.method||'GET')==='GET')
   return Response.json({error:'permission denied'},{status:403})
  throw Error('Unexpected request')
 })
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{owner:'sample',repo:'repo',api})
 try{
  const opener=[...app.host.querySelectorAll('button')].find(x=>x.textContent==='报告问题')
  assert.ok(opener)
  await act(async()=>opener.click());await flush()
  const dialog=app.host.querySelector('[role="dialog"]')
  assert.match(dialog.textContent,/当前不能确认写入权限/)
  assert.match(dialog.textContent,/permission denied/)
  assert.equal(dialog.querySelector('form'),null)
  assert.equal(dialog.querySelector('button[type="submit"]'),null)
  assert.ok(dialog.querySelector('a[href="https://github.com/sample/repo/issues/new"]'))
  assert.deepEqual(requests.filter(x=>x.path==='/api/topic-report'),
   [{path:'/api/topic-report',query:'?owner=sample&repo=repo&actorId=1',method:'GET'}])
  assert.ok(requests.every(x=>x.method==='GET'&&['/api/github-session','/api/topic-page','/api/topic-report'].includes(x.path)))
 }finally{await app.close()}
})

test('Theme preference is restored on remount and remains usable when persistence fails',async()=>{
 const {ThemeProvider,ThemeToggle}=await server.ssrLoadModule('/plugins/react-ui/src/index.tsx')
 const key='labourchain.theme',previous=localStorage.getItem(key)
 const original=window.Storage.prototype.setItem
 let app
 const open=()=>mount('/sample/repo','/:owner/:repo',()=>h(ThemeProvider,null,h(ThemeToggle)),{})
 const root=()=>app.host.querySelector('[data-lc-theme]')
 try{
  localStorage.setItem(key,'invalid')
  app=await open()
  assert.equal(root().dataset.lcTheme,'dark')
  await act(async()=>root().querySelector('button').click())
  assert.equal(root().dataset.lcTheme,'light')
  assert.equal(localStorage.getItem(key),'light')
  await app.close();app=null
  app=await open()
  assert.equal(root().dataset.lcTheme,'light')
  window.Storage.prototype.setItem=function(name,value){
   if(name===key)throw Error('storage denied')
   return original.call(this,name,value)
  }
  await act(async()=>root().querySelector('button').click())
  assert.equal(root().dataset.lcTheme,'dark')
  assert.equal(localStorage.getItem(key),'light')
 }finally{
  window.Storage.prototype.setItem=original
  if(app)await app.close()
  if(previous===null)localStorage.removeItem(key);else localStorage.setItem(key,previous)
 }
})

test('Session control retries a failed read and invalidates after confirmed logout',async()=>{
 const SessionMenu=(await server.ssrLoadModule('/plugins/react-ui/src/SessionMenu.tsx')).default
 let readReady=false,logoutReady=false,reads=0,writes=0,changes=0,app
 const changed=()=>{changes++}
 window.addEventListener('labourchain:session-change',changed)
 const request=async(path,init)=>{
  if(path==='/api/github-session'){
   reads++
   return readReady
    ? Response.json({authenticated:true,user:{id:1,login:'fixture-user',avatarUrl:null},accountInstallation:{state:'installed'}})
    : Response.json({error:'unavailable'},{status:503})
  }
  assert.equal(path,'/api/github-logout')
  assert.equal(init.method,'POST')
  assert.equal(init.credentials,'same-origin')
  assert.equal(init.headers['X-LabourChain-Write'],'1')
  writes++
  return logoutReady
   ? Response.json({authenticated:false})
   : Response.json({error:'unavailable'},{status:503})
 }
 try{
  app=await mount('/sample/repo','/:owner/:repo',SessionMenu,{request})
  assert.ok(app.host.querySelector('[role="alert"]'))
  const before=reads
  readReady=true
  await act(async()=>app.host.querySelector('[role="alert"] button').click())
  await flush()
  assert.ok(reads>before)
  const trigger=app.host.querySelector('button[aria-expanded]')
  assert.ok(trigger)
  assert.equal(trigger.getAttribute('aria-label'),'fixture-user')
  await act(async()=>trigger.click())
  const menu=app.host.querySelector('[aria-label="GitHub 账户操作"]')
  assert.equal(menu.getAttribute('role'),'group')
  await act(async()=>menu.querySelector('button').click())
  await flush()
  assert.equal(writes,1)
  assert.equal(changes,1)
  assert.ok(app.host.querySelector('[role="alert"]'))
  logoutReady=true
  await act(async()=>menu.querySelector('button').click())
  await flush()
  assert.equal(writes,2)
  assert.equal(changes,2)
  assert.equal(app.host.querySelector('[aria-expanded]'),null)
  assert.match(app.host.querySelector('a').textContent,/使用 GitHub 登录/)
 }finally{
  window.removeEventListener('labourchain:session-change',changed)
  if(app)await app.close()
 }
})

test('account disclosure requires explicit activation; Escape and outside close without new requests',async()=>{
 const SessionMenu=(await server.ssrLoadModule('/plugins/react-ui/src/SessionMenu.tsx')).default
 const calls=[]
 const request=async(path,init)=>{
   calls.push({path,method:init?.method||'GET'})
   assert.equal(path,'/api/github-session')
   return Response.json({authenticated:true,user:{id:1,login:'a'.repeat(39),avatarUrl:null},accountInstallation:{state:'installed'}})
 }
 const app=await mount('/sample/repo','/:owner/:repo',SessionMenu,{request})
 const pointer=(type,pointerType)=>{const e=new MouseEvent(type,{bubbles:true});Object.defineProperty(e,'pointerType',{value:pointerType});return e}
 try{
  const trigger=app.host.querySelector('button[aria-controls="lc-account-menu"]')
  assert.ok(trigger)
  assert.equal(trigger.getAttribute('aria-label'),'a'.repeat(39))
  const count=calls.length
  const expanded=()=>trigger.getAttribute('aria-expanded')
  const menu=()=>app.host.querySelector('[aria-label="GitHub 账户操作"]')
  assert.equal(expanded(),'false')
  await act(async()=>trigger.dispatchEvent(pointer('pointerover','mouse')))
  assert.equal(expanded(),'false')
  await act(async()=>trigger.click())
  assert.equal(expanded(),'true')
  await act(async()=>trigger.click())
  assert.equal(expanded(),'false')
  await act(async()=>trigger.click())
  assert.equal(expanded(),'true')
  assert.match(menu().textContent,new RegExp('@'+'a'.repeat(39)))
  await act(async()=>menu().querySelector('button').focus())
  await act(async()=>document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
  assert.equal(expanded(),'false')
  assert.equal(document.activeElement,trigger)
  await act(async()=>trigger.click())
  assert.equal(expanded(),'true')
  await act(async()=>document.body.dispatchEvent(pointer('pointerdown','mouse')))
  assert.equal(expanded(),'false')
  await act(async()=>trigger.blur())
  await act(async()=>trigger.focus())
  assert.equal(expanded(),'false')
  await act(async()=>trigger.click())
  assert.equal(expanded(),'true')
  await act(async()=>trigger.click())
  assert.equal(expanded(),'false')
  await act(async()=>trigger.blur())
  await act(async()=>{
   trigger.dispatchEvent(pointer('pointerdown','touch'))
   trigger.dispatchEvent(pointer('pointerup','touch'))
   trigger.focus()
   trigger.click()
  })
  assert.equal(expanded(),'true')
  await act(async()=>trigger.click())
  assert.equal(expanded(),'false')
  assert.equal(calls.length,count)
 }finally{await app.close()}
})






test('feed card preserves title, independent markdown link, expansion, selection and modifiers',async()=>{
 const Card=(await server.ssrLoadModule('/plugins/repo-home/src/RepoIssueActivityCard.tsx')).RepoIssueActivityCard
 const issue={number:11,title:'Controlled card',state:'open',updated_at:'2026-11-26T00:00:00Z',html_url:'https://github.com/sample/repo/issues/11',
  body:'[reference](https://example.org/) '+ 'long body '.repeat(100)}
 const app=await mount('/sample/repo','/:owner/:repo',Card,{issue,base:'/sample/repo'})
 const cancel=e=>e.preventDefault()
 document.addEventListener('click',cancel)
 try{
  const card=app.host.querySelector('article')
  const title=card.querySelector('h3 a')
  assert.equal(title.getAttribute('href'),'/sample/repo/issues/11')
  const expand=card.querySelector('button')
  await act(async()=>expand.click())
  assert.equal(expand.getAttribute('aria-expanded'),'true')
  const nested=card.querySelector('a[href="https://example.org/"]')
  assert.ok(nested)
  await act(async()=>nested.click())
  assert.ok(app.host.contains(card))
  const source=card.querySelector('[aria-label="GitHub 原文"]')
  await act(async()=>source.click())
  assert.ok(app.host.contains(card))
  await act(async()=>card.dispatchEvent(new MouseEvent('click',{bubbles:true,metaKey:true})))
  assert.ok(app.host.contains(card))
  const range=document.createRange();range.selectNodeContents(title)
  const selection=window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  assert.equal(selection.isCollapsed,false,'fixture must establish an actual text selection')
  await act(async()=>card.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})))
  assert.ok(app.host.contains(card))
  window.getSelection().removeAllRanges()
  await act(async()=>card.click())
  assert.equal(app.host.contains(card),false)
 }finally{window.getSelection().removeAllRanges();document.removeEventListener('click',cancel);await app.close()}
})


test('permalink stays verifiable and refresh success/failure are distinct',async()=>{
 for(const refreshFails of [false,true]){
  let posted=false
  const svc=issueService({authorized:true,
   comments:()=>posted&&refreshFails?Promise.reject(Error('refresh offline')):
    Promise.resolve({items:[replyComment(700,'existing discussion')],hasMore:false}),
   postComment:async()=>{posted=true;return {id:771}}})
  const app=await issueMount(svc)
  try{
   await act(async()=>input(replyArea(app),'publish once'))
   await act(async()=>replySend(app).click());await flush()
   assert.ok([...app.host.querySelectorAll('a')].some(a=>a.href.endsWith('#issuecomment-771')))
   if(refreshFails)assert.match(app.host.textContent,/GitHub 已确认发表；讨论列表刷新失败/)
   else assert.match(app.host.textContent,/已发表；讨论列表已重新读取/)
  }finally{await app.close()}
 }
})

test('shared Markdown renders supported syntax and rejects executable markup and unsafe media',async()=>{
 const {SafeMarkdown}=await server.ssrLoadModule('/plugins/shared/src/SafeMarkdown.tsx')
 const body=[
  ...Array.from({length:6},(_,i)=>'#'.repeat(i+1)+' Heading '+(i+1)),
  '**real emphasis** [Safe](https://example.org)',
  '> exact quotation','- first entry\n- second entry',
  '\x60\x60\x60js\nconst example = "<script>"\n\x60\x60\x60',
  '![poster](https://example.com/poster.png)','@[video](https://example.com/watch)',
  '<script>window.bad=true</script>','<iframe src="https://evil.invalid"></iframe>',
  '[bad](javascript:alert(1))','![bad](data:image/png;base64,AA)',
  '![plain HTTP](http://example.com/x.png)','[credentials](https://user:pass@example.com)',
  'FINAL BODY MARKER',
 ].join('\n\n')
 const app=await mount('/','/',SafeMarkdown,{body})
 try{
  for(let level=1;level<=6;level++){
   const heading=app.host.querySelector('[role="heading"][aria-level="'+level+'"],h'+level)
   assert.ok(heading);assert.equal(heading.textContent,'Heading '+level)
  }
  const links=[...app.host.querySelectorAll('a')]
  const safe=links.find(a=>a.textContent==='Safe')
  assert.ok(safe);assert.equal(safe.href,'https://example.org/')
  assert.ok(safe.relList.contains('noopener'))
  assert.equal(app.host.querySelector('strong').textContent,'real emphasis')
  assert.equal(app.host.querySelector('blockquote').textContent,'exact quotation')
  assert.deepEqual([...app.host.querySelectorAll('li')].map(li=>li.textContent),['first entry','second entry'])
  assert.equal(app.host.querySelector('pre code').textContent,'const example = "<script>"')
  const img=app.host.querySelector('img[alt="poster"]')
  assert.ok(img);assert.equal(img.src,'https://example.com/poster.png')
  assert.equal(img.getAttribute('referrerpolicy'),'no-referrer')
  assert.ok(links.some(a=>a.href==='https://example.com/watch'))
  assert.match(app.host.textContent,/<script>window.bad=true<\/script>/)
  assert.match(app.host.textContent,/图片链接不可用：bad/)
  assert.match(app.host.textContent,/图片链接不可用：plain HTTP/)
  assert.match(app.host.textContent,/FINAL BODY MARKER/)
  assert.equal(app.host.querySelectorAll('img').length,1)
  assert.equal(app.host.querySelector('script,iframe,object,embed,[href^="javascript:"],[src^="data:"],[href*="user:pass@"],[src^="http:"]'),null)
 }finally{await app.close()}
})

test('floor players are user-activated, suppress historical mixed media and keep ordinary Markdown unchanged',async()=>{
 const {SafeMarkdown}=await server.ssrLoadModule('/plugins/shared/src/SafeMarkdown.tsx')
 const image='![poster](https://cdn.example.test/p.png)',direct='@[video](https://cdn.example.test/a.mp4)',unknown='@[video](https://example.test/watch)',yt='@[video](https://youtu.be/dQw4w9WgXcQ)'
 const body='start\n\n'+image+'\n\n> '+unknown+'\n\n- '+direct+'\n\n'+yt+'\n\nend'
 const app=await mount('/','/',SafeMarkdown,{body,mediaContext:'issue-floor'})
 try{
  assert.equal(app.host.querySelector('video,iframe,img'),null)
  assert.match(app.host.textContent,/start[\s\S]*end/)
  assert.equal(app.host.querySelectorAll('[aria-label="楼层视频"]').length,1)
  assert.doesNotMatch(app.host.textContent,/外部来源|cdn\.example\.test|打开视频/)
  assert.equal(app.host.querySelector('a[href="https://cdn.example.test/a.mp4"]'),null)
  await act(async()=>buttonWith(app.host,'播放视频').click())
  const v=app.host.querySelector('video')
  assert.equal(v.getAttribute('src'),'https://cdn.example.test/a.mp4');assert.ok(v.controls);assert.equal(v.autoplay,true);assert.equal(v.getAttribute('preload'),'none');assert.ok(v.playsInline)
  assert.equal(app.host.querySelector('img,iframe'),null)
  assert.equal(document.activeElement,buttonWith(app.host,'关闭播放器'))
  await act(async()=>buttonWith(app.host,'关闭播放器').click())
  assert.equal(app.host.querySelector('video'),null);assert.equal(document.activeElement,buttonWith(app.host,'播放视频'))
  await act(async()=>buttonWith(app.host,'播放视频').click())
  await act(async()=>app.host.querySelector('video').dispatchEvent(new Event('error')))
  assert.equal(app.host.querySelector('video,img'),null);assert.match(app.host.textContent,/视频加载失败/)
  assert.ok(app.host.querySelector('a[href="https://cdn.example.test/a.mp4"]'));assert.equal(document.activeElement,buttonWith(app.host,'重试播放视频'))
  await act(async()=>buttonWith(app.host,'重试播放视频').click());assert.ok(app.host.querySelector('video'));assert.doesNotMatch(app.host.textContent,/视频加载失败/)
 }finally{await app.close()}
 for(const [props,images,players] of [
   [{body:image+'\n'+image,mediaContext:'issue-floor'},2,0],
   [{body:image+'\n'+image,mediaContext:'venture-update'},2,0],
   [{body:unknown+'\n'+image,mediaContext:'issue-floor'},0,1],
   [{body:'@[video](http://example.test/a.mp4)\n'+image,mediaContext:'issue-floor'},1,0],
   [{body:yt+'\n'+image,mediaContext:'issue-floor',compact:true},0,0],
   [{body:yt+'\n'+image},1,0],
   [{body:'\x60'+image+'\x60\n\n\x60\x60\x60\n'+yt+'\n\x60\x60\x60',mediaContext:'issue-floor'},0,0],
 ]){
  const view=await mount('/','/',SafeMarkdown,props)
  try{assert.equal(view.host.querySelectorAll('img').length,images);assert.equal(view.host.querySelectorAll('[aria-label="楼层视频"]').length,players);assert.equal(view.host.querySelector('video,iframe'),null)}finally{await view.close()}
 }
 for(const body of ['a \x60open\r\r'+image+'\r\rclose\x60\r\r'+direct,'a \x60open\n===\n'+image+'\nclose\x60\n\n'+direct,'# a \x60open\n'+image+'\nclose\x60\n\n'+direct,'- a \x60open\n'+image+'\nclose\x60\n\n'+direct,'> a \x60open\n'+image+'\nclose\x60\n\n'+direct]){
  const view=await mount('/','/',SafeMarkdown,{body,mediaContext:'issue-floor'})
  try{
   assert.equal(view.host.querySelectorAll('[aria-label="楼层视频"]').length,1)
   assert.equal(view.host.querySelector('img,video,iframe'),null)
   assert.match(view.host.textContent,/其他媒体已省略/)
  }finally{await view.close()}
 }
 const embed=await mount('/','/',SafeMarkdown,{body:yt,mediaContext:'venture-update'})
 try{
  assert.equal(embed.host.querySelector('video,iframe,img,a'),null)
  await act(async()=>buttonWith(embed.host,'播放视频').click())
  const frame=embed.host.querySelector('iframe')
  assert.equal(frame.getAttribute('src'),'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1')
  assert.equal(frame.getAttribute('sandbox'),'allow-scripts allow-same-origin')
  assert.equal(frame.getAttribute('referrerpolicy'),'strict-origin-when-cross-origin')
  assert.match(frame.getAttribute('allow'),/autoplay/);assert.ok(frame.hasAttribute('allowfullscreen'))
  assert.ok(embed.host.querySelector('a[aria-label="在原站播放"]'))
  await act(async()=>buttonWith(embed.host,'关闭播放器').click());assert.equal(embed.host.querySelector('iframe,a'),null);assert.equal(document.activeElement,buttonWith(embed.host,'播放视频'))
 }finally{await embed.close()}
 const {FloorMediaInput}=await server.ssrLoadModule('/plugins/shared/src/FloorMediaInput.tsx')
 const {useState}=React
 function Editor({initialBody='draft\n'+image}){const [draft,setDraft]=useState(initialBody);return h('form',null,h('textarea',{value:draft,readOnly:true}),h(FloorMediaInput,{body:draft,onChange:setDraft,context:'venture-update',imageHelp:true}))}
 const editor=await mount('/','/',Editor,{})
 const confirm=window.confirm
 try{
  const link=editor.host.querySelector('a[href="https://mini-tools.uk/upload?lang=zh-CN"]');assert.equal(link.target,'_blank');assert.ok(link.relList.contains('noopener'))
  const initial=editor.host.querySelector('textarea').value

  const upload='https://mini-tools.uk/upload/?lang=en'
  await act(async()=>input(editor.host.querySelector('input'),upload));await act(async()=>buttonWith(editor.host,'添加图片链接').click())
  assert.equal(editor.host.querySelector('textarea').value,initial)
  assert.equal(editor.host.querySelector('input').value,upload)
  await act(async()=>input(editor.host.querySelector('input'),'https://cdn.example.test/a.mp4'))
  window.confirm=()=>false;await act(async()=>buttonWith(editor.host,'添加视频链接').click());assert.equal(editor.host.querySelector('textarea').value,initial)
  window.confirm=()=>true;await act(async()=>buttonWith(editor.host,'添加视频链接').click());assert.equal(editor.host.querySelector('textarea').value,'draft\n@[video](https://cdn.example.test/a.mp4)')
  await act(async()=>input(editor.host.querySelector('input'),'https://cdn.example.test/p.png'));await act(async()=>buttonWith(editor.host,'添加图片链接').click())
  assert.equal(editor.host.querySelector('textarea').value,'draft\n@[video](https://cdn.example.test/a.mp4)')
 }finally{window.confirm=confirm;await editor.close()}
 const blockedDraft='draft\n'+image+'\n\n\x60\x60\x60js\ncode'
 const blocked=await mount('/','/',Editor,{initialBody:blockedDraft})
 try{
  await act(async()=>input(blocked.host.querySelector('input'),'https://cdn.example.test/a.mp4'))
  window.confirm=()=>true;await act(async()=>buttonWith(blocked.host,'添加视频链接').click())

  assert.equal(blocked.host.querySelector('textarea').value,blockedDraft)
  assert.equal(blocked.host.querySelector('input').value,'https://cdn.example.test/a.mp4')
 }finally{window.confirm=confirm;await blocked.close()}
})

test('anonymous discussion is readable; confirmed reply length and empty body are enforced by the mounted page',async()=>{
 const long=replyComment(101,'长'.repeat(1500))
 for(const authorized of [false,true]){
  const svc=issueService({authorized,comments:()=>({items:[long],hasMore:false})})
  const app=await issueMount(svc)
  try{
   assert.match(app.host.textContent,/长长长/)
   if(!authorized){
    assert.equal(replyArea(app),null)
    assert.equal(quoteButtons(app).length,0)
    assert.match(app.host.textContent,/登录 GitHub 后参与讨论或登记劳动/)
    assert.ok([...app.host.querySelectorAll('a')].some(a=>new URL(a.href).searchParams.get('return_to')==='/sample/repo/issues/1'))
   }else{
    await act(async()=>quoteButtons(app)[0].click())
    assert.ok(replySend(app).disabled)
    await act(async()=>input(replyArea(app),'x'.repeat(20000)))
    await act(async()=>replyArea(app).closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
    assert.ok(replySend(app).disabled)
    for(const invalid of ['a \x60open\n===\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','# a \x60open\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','![x](https://mini-tools.uk/upload?lang=zh-CN)']){
     await act(async()=>input(replyArea(app),invalid));assert.equal(replySend(app).disabled,true)
     await act(async()=>replyArea(app).closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
     assert.deepEqual(svc.writes,[]);assert.equal(replyArea(app).value,invalid)
    }
    await act(async()=>input(replyArea(app),'short'))
    assert.equal(replySend(app).disabled,false)
   }
   assert.deepEqual(svc.writes,[])
  }finally{await app.close()}
 }
})

const legacyPublishKey='labourchain:issue-create:v1:sample/repo'
const draftKey=(actor=1,channel=null)=>'labourchain:issue-create:v2:'+JSON.stringify(['live',actor,'sample','repo',channel])
const publishKey=draftKey()
const publishTarget={owner:'sample',repo:'repo'}
function publishNetwork(write,authenticated=true,detailService=issueService()) {
 const calls=[]
 const api=createRepoIssuesApi(observeHttp(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  const entry={path:url.pathname,query:Object.fromEntries(url.searchParams),method:init.method||'GET',
   body:init.body?JSON.parse(init.body):undefined,signal:init.signal}
  calls.push(entry)
  assert.equal(init.credentials,'same-origin')
  if(entry.path==='/api/github-verify'&&entry.method==='GET'){
   assert.deepEqual(entry.query,publishTarget)
   return Response.json(verifiedRepo('sample','repo'))
  }
  if(entry.path==='/api/github-session'&&entry.method==='GET')return Response.json(sessionWire(authenticated))
  if(entry.path==='/api/github-issue-create'&&entry.method==='POST'){
   assert.equal(init.headers['X-LabourChain-Write'],'1')
   return write(entry)
  }
  throw Error('Unexpected publication HTTP request: '+address)
 }))
 return {api,calls,posts:()=>calls.filter(x=>x.method==='POST'),
  open:(search='')=>mount('/sample/repo/issues/new'+search,'/:owner/:repo/issues/new',CreateIssue,{api,owner:'sample',repo:'repo',issueService:detailService})}
}
const fillPublication=async(page,title,body)=>act(async()=>{
 if(!page.host.querySelector('#create-issue-title').readOnly)input(page.host.querySelector('#create-issue-title'),title)
 input(page.host.querySelector('#create-issue-body'),body)
})
const createdIssue=(number,repo='sample/repo',title='Review')=>Response.json({issue:{
 number,title,html_url:'https://github.com/'+repo+'/issues/'+number}},{status:201})

test('channel publication preserves the scoped login and distinguishes confirmed creation from classification',async()=>{
 for(const state of ['associated','not_associated','unconfirmed','denied','unknown','invalid']){
  localStorage.removeItem(draftKey(1,'channel:ideas'));window.sessionStorage.clear()
  const remote=publishNetwork(()=>{
   if(state==='denied')return Response.json({error:'频道权限未确认，尚未创建动态',state:'rejected',outcomeUnknown:false},{status:403})
   if(state==='unknown')throw Error('connection lost')
   return Response.json({issue:{number:52,title:'ideas',html_url:'https://github.com/sample/repo/issues/52'},
    channel:{label:'channel:ideas',state}},{status:201})
  })
  const app=await remote.open(state==='invalid'?'?channel=ideas&channel=other':'?channel=ideas')
  try{
   if(state==='invalid'){
    assert.match(app.host.textContent,/频道参数无效/)
    assert.equal(app.host.querySelector('form'),null)
    assert.deepEqual(remote.posts(),[])
    continue
   }
   assert.match(app.host.textContent,/关联频道：ideas/)
   await fillPublication(app,'Channel idea','Draft body')
   await act(async()=>{formSubmit(app.host);formSubmit(app.host)});await flush()
   assert.deepEqual(remote.posts().map(x=>x.body),[{...publishTarget,title:'ideas',body:'Draft body',channel:'channel:ideas',actorId:1,branch:'main',expectedHeadSha:'a'.repeat(40),expectedFileSha:'b'.repeat(40)}])
   if(state==='denied'||state==='unknown'){
    assert.match(app.host.textContent,state==='denied'?/尚未创建动态/:/发布结果尚未确认/)
    assert.deepEqual(JSON.parse(localStorage.getItem(draftKey(1,'channel:ideas'))),{title:'',description:'Draft body'})
    assert.equal(app.host.querySelector('form'),null)
   }else{
    await app.settleRoute()
    assert.equal(app.location().pathname,state==='associated'?'/sample/repo/issues/52':'/sample/repo/issues/new')
    assert.match(app.host.textContent,state==='associated'?/讨论已发布 · #52/:/讨论已发布 · #52/)
    assert.match(app.host.textContent,state==='associated'?/已关联频道 ideas/:state==='not_associated'?/未正确关联频道/:/频道关联结果尚未确认/)
    assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/issues/52"]'))
    assert.equal(app.host.querySelector('#create-issue-title'),null)
    assert.equal(localStorage.getItem(draftKey(1,'channel:ideas'))===null,state==='associated')
   }
  }finally{await app.close();localStorage.removeItem(draftKey(1,'channel:ideas'));window.sessionStorage.clear()}
 }
 const anon=publishNetwork(()=>{throw Error('Unexpected anonymous channel write')},false)
 const app=await anon.open('?channel=ideas')
 try{
  const login=[...app.host.querySelectorAll('a')].find(a=>a.href.includes('/api/github-login'))
  assert.equal(new URL(login.href).searchParams.get('return_to'),'/sample/repo/issues/new?channel=ideas')
  assert.equal(app.host.querySelector('form'),null)
  assert.deepEqual(anon.posts(),[])
 }finally{await app.close()}
})

test('Issue publication submits the latest restored draft once and clears only the exact acknowledged draft',async()=>{
 for(const changedDuringWrite of [false,true]){
  localStorage.removeItem(publishKey);window.sessionStorage.clear()
  const pending=deferred(),remote=publishNetwork(()=>pending.promise)
  let page=await remote.open()
  try{
   await fillPublication(page,'Initial','Old body')
   await fillPublication(page,'  Reviewed title  ','Reviewed body')
   const back=page.host.querySelector('form a[href="/sample/repo"]')
   assert.ok(back)
   await page.close();page=await remote.open()
   assert.equal(page.host.querySelector('#create-issue-title').value,'  Reviewed title  ')
   assert.equal(page.host.querySelector('#create-issue-body').value,'Reviewed body')
   assert.deepEqual(remote.posts(),[])
   await act(async()=>{formSubmit(page.host);formSubmit(page.host)})
   assert.deepEqual(remote.posts().map(x=>x.body),[{...publishTarget,title:'Reviewed title',body:'Reviewed body',actorId:1}])
   if(changedDuringWrite)await fillPublication(page,'Newer title','Newer body')
   pending.resolve(createdIssue(47,'sample/repo','Reviewed title'));await flush()
   await page.settleRoute()
   assert.equal(page.location().pathname,'/sample/repo/issues/47')
   assert.match(page.host.textContent,/讨论已发布 · #47/)
   assert.ok(page.host.querySelector('a[href="https://github.com/sample/repo/issues/47"]'))
   assert.equal(page.host.querySelector('#create-issue-title'),null)
   assert.deepEqual(JSON.parse(localStorage.getItem(publishKey)),changedDuringWrite?{title:'Newer title',description:'Newer body'}:null)
   assert.equal(remote.posts().length,1)
  }finally{await page.close();localStorage.removeItem(publishKey)}
 }
})

test('confirmed publication navigates before reads succeed, retains scoped receipt and retries without a POST',async()=>{
 let status=404
 const svc=issueService({issueError:()=>status?Object.assign(Error('controlled read failure'),{status}):null})
 const remote=publishNetwork(()=>createdIssue(48,'sample/repo','New issue'),true,svc)
 const app=await remote.open()
 try{
  await fillPublication(app,'New issue','Body')
  await act(async()=>formSubmit(app.host));await app.settleRoute()
  assert.equal(app.location().pathname,'/sample/repo/issues/48')
  assert.match(app.host.textContent,/讨论已发布，内容暂未加载，请稍候再刷新页面/)
  assert.match(app.host.textContent,/controlled read failure/)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/issues/48"]'))
  const receipt=app.location().state
  status=429
  await act(async()=>[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重试读取').click());await flush()
  assert.match(app.host.textContent,/讨论已发布 · #48/)
  assert.match(app.host.textContent,/429/)
  assert.doesNotMatch(app.host.textContent,/内容暂未加载，请稍候/)
  status=0
  const retry=()=>[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重试读取').click(),clock=Date.now
  await act(async()=>retry());await flush()
  assert.match(app.host.textContent,/429/)
  assert.match(app.host.textContent,/讨论已发布 · #48/)
  assert.equal(remote.posts().length,1)
  try{const later=clock()+61000;Date.now=()=>later;await act(async()=>retry());await flush()}finally{Date.now=clock}
  assert.match(app.host.textContent,/Issue 48/)
  assert.match(app.host.textContent,/讨论已发布 · #48/)
  assert.equal(remote.posts().length,1)
  status=404
  await app.go('/sample/repo/issues/49',{state:receipt})
  assert.doesNotMatch(app.host.textContent,/讨论已发布/)
  assert.match(app.host.textContent,/404/)
 }finally{await app.close();localStorage.removeItem(publishKey)}
})

test('a rejected publication preserves an editable draft; unverifiable success requires manual verification and never replays on reopening',async()=>{
 let attempt=0
 const remote=publishNetwork(()=>++attempt===1?Response.json({error:'Validation failed',state:'rejected',outcomeUnknown:false},{status:422}):createdIssue(2,'other/repo'))
 let page=await remote.open()
 try{
  await fillPublication(page,'Review','Preserve this draft')
  await act(async()=>formSubmit(page.host));await flush()
  const failure=page.host.querySelector('form [role="alert"]')
  assert.match(failure.textContent,/Validation failed/)
  assert.equal(document.activeElement,failure)
  assert.equal(page.host.querySelector('button[type="submit"]').disabled,false)
  await act(async()=>formSubmit(page.host));await flush()
  assert.match(page.host.textContent,/发布结果尚未确认/)
  assert.equal(page.host.querySelector('form'),null)
  assert.equal(page.host.querySelector('a[href="https://github.com/other/repo/issues/2"]'),null)
  assert.deepEqual(JSON.parse(localStorage.getItem(publishKey)),{title:'Review',description:'Preserve this draft'})
  await page.close();page=await remote.open()
  assert.equal(page.host.querySelector('form'),null)
  assert.match(page.host.textContent,/发布结果尚未确认/)
  assert.equal(page.host.querySelector('#unsaved-issue-title').value,'Review')
  assert.equal(page.host.querySelector('#unsaved-issue-body').value,'Preserve this draft')
  assert.deepEqual(remote.posts().map(x=>x.body),Array(2).fill({...publishTarget,title:'Review',body:'Preserve this draft',actorId:1}))
 }finally{await page.close();localStorage.removeItem(publishKey)}
})

test('anonymous publication never sends a write and login returns to the scoped repository',async()=>{
 const remote=publishNetwork(()=>{throw Error('Unexpected anonymous write')},false)
 const page=await remote.open()
 try{
  assert.equal(page.host.querySelector('form'),null)
  const login=page.host.querySelector('a[href^="/api/github-login?"]')
  assert.equal(new URL(login.href).searchParams.get('return_to'),'/sample/repo/issues/new')
  assert.deepEqual(remote.posts(),[])
 }finally{await page.close()}
})

test('RepoPanel publication uses the dedicated route and leaves list reads and drafts independent',async()=>{
 const reads=[],writes=[]
 const api=Object.freeze({
  getRepositories:async()=>{throw Error('Unexpected repository probe')},
  getIssues:async(owner,repo)=>{reads.push(owner+'/'+repo);return installedData([{number:1,title:'Existing issue',comments:0,html_url:'https://github.com/'+owner+'/'+repo+'/issues/1'}])},
  getSession:async()=>true,getAppSession:async()=>appSession(true),verify:async(o,r)=>verifiedRepo(o,r),
  createIssue:async(...args)=>{writes.push(args);throw Error('Unexpected inline POST')},
 })
 const store=makeRepoStore(api)
 localStorage.setItem(publishKey,JSON.stringify({title:'Existing draft',description:'Preserved body'}))
 const app=await mount('/sample/repo/issues','/:owner/:repo/issues',RepoPanel,{store})
 try{
  assert.match(app.host.textContent,/Existing issue/)
  const link=app.host.querySelector('a[href="/sample/repo/issues/new"]')
  assert.ok(link)
  assert.equal(app.host.querySelector('section form'),null)
  const count=reads.length
  await act(async()=>[...app.host.querySelectorAll('button')].find(b=>b.textContent==='重新核验').click())
  await flush()
  assert.equal(reads.length,count+1)
  assert.ok(app.host.querySelector('a[href="/sample/repo/issues/new"]'))
  assert.deepEqual(JSON.parse(localStorage.getItem(publishKey)),{title:'Existing draft',description:'Preserved body'})
  assert.deepEqual(writes,[])
 }finally{await app.close();store.dispose();localStorage.removeItem(publishKey)}
})

test('dedicated publication invalidates authorization and pending writes on session change',async()=>{
 for(const storageDenied of [false,true]){
  localStorage.removeItem(publishKey)
  // Each storage mode is an independent scenario; retain the lock throughout its session transitions.
  window.sessionStorage.clear()
  const pending=deferred()
  let authenticated=true,reads=0,signal,posts=0
  const proto=Object.getPrototypeOf(localStorage),original=proto.setItem
  const api={
   getRepositories:async()=>[{owner:'sample',name:'repo',full_name:'sample/repo'}],verify:async(o,r)=>verifiedRepo(o,r),
   getSession:async()=>{reads++;return authenticated},getAppSession:async()=>{reads++;return appSession(authenticated)},
   createIssue:async(_repo,_title,_body,s)=>{posts++;signal=s;return pending.promise}
  }
  const page=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api})
  async function session(value){
   const before=reads
   authenticated=value
   await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await flush()
   assert.ok(reads>before)
  }
  function assertCopyable(){
   assert.equal(page.host.querySelector('form'),null)
   for(const [id,value] of [['#unsaved-issue-title','Review'],['#unsaved-issue-body','Preserve draft']]){
    const field=page.host.querySelector(id)
    assert.equal(field?.value,value)
    assert.equal(field.readOnly,true)
    assert.equal(field.disabled,false)
    field.select()
    assert.equal(field.selectionStart,0)
    assert.equal(field.selectionEnd,value.length)
   }
   assert.equal(page.host.querySelector('button[type="submit"]'),null)
  }
  try{
   if(storageDenied){
    await fillPublication(page,'Older title','Older body')
    proto.setItem=function(key,...args){
     if(key===publishKey)throw Error('controlled storage denial')
     return original.call(this,key,...args)
    }
   }
   await fillPublication(page,'Review','Preserve draft')
   if(storageDenied){
    assert.match(page.host.textContent,/无法保存本机草稿/)
    await session(false)
    assert.equal(page.host.querySelector('#unsaved-issue-body'),null)
    assert.doesNotMatch(page.host.textContent,/Preserve draft/)
    assert.equal(posts,0)
    await session(true)
    assert.equal(page.host.querySelector('#create-issue-body').value,'Preserve draft')
    assert.equal(page.host.querySelector('#unsaved-issue-body'),null)
   }
   await act(async()=>formSubmit(page.host))
   assert.ok(signal)
   assert.equal(posts,1)
   await session(false)
   assert.equal(signal.aborted,true)
   assert.doesNotMatch(page.host.textContent,/发布结果尚未确认/)
   assert.equal(page.host.querySelector('form'),null)
   assert.equal(page.host.querySelector('#unsaved-issue-body'),null)
   pending.resolve({number:73,html_url:'https://github.com/sample/repo/issues/73'})
   await flush()
   assert.doesNotMatch(page.host.textContent,/讨论已发布/)
   await session(true)
   assert.match(page.host.textContent,/发布结果尚未确认/)
   assert.equal(page.host.querySelector('form'),null)
   assertCopyable()
   assert.equal(posts,1)
   assert.deepEqual(JSON.parse(localStorage.getItem(publishKey)),storageDenied?
    {title:'Older title',description:'Older body'}:{title:'Review',description:'Preserve draft'})
  }finally{proto.setItem=original;await page.close();localStorage.removeItem(publishKey)}
 }
})

test('dedicated publication reports storage failures without discarding edits or confirmed success',async()=>{
 localStorage.removeItem(publishKey)
 const proto=Object.getPrototypeOf(localStorage)
 const original={getItem:proto.getItem,setItem:proto.setItem,removeItem:proto.removeItem}
 let failure='getItem'
 for(const key of Object.keys(original))proto[key]=function(...args){
  if([publishKey,draftKey(1,'channel:ideas')].includes(args[0])&&key===failure)throw Error('controlled storage denial')
  return original[key].apply(this,args)
 }
 let page
 try{
  const remote=publishNetwork(()=>createdIssue(74))
  page=await remote.open()
  assert.match(page.host.textContent,/无法读取本机草稿/)
  failure='setItem'
  await fillPublication(page,'Review','Keep in memory')
  assert.match(page.host.textContent,/无法保存本机草稿/)
  assert.equal(page.host.querySelector('#create-issue-body').value,'Keep in memory')
  failure='removeItem'
  await act(async()=>formSubmit(page.host));await flush()
  await page.settleRoute()
  assert.equal(page.location().pathname,'/sample/repo/issues/new')
  assert.match(page.host.textContent,/讨论已发布 · #74/)
  assert.match(page.host.textContent,/无法清除本机草稿/)
  assert.equal(page.host.querySelector('#unsaved-issue-body'),null)
  assert.equal(remote.posts().length,1)
  await page.close();page=null
  failure=''
  // An empty in-flight edit cannot clear an older saved draft when removeItem fails.
  const cleared=deferred(),clearing=publishNetwork(()=>cleared.promise)
  page=await clearing.open()
  await fillPublication(page,'Saved title','Saved body')
  await act(async()=>formSubmit(page.host))
  failure='removeItem'
  await fillPublication(page,'','')
  assert.match(page.host.textContent,/无法清除本机草稿/)
  assert.deepEqual(JSON.parse(localStorage.getItem(publishKey)),{title:'',description:'Saved body'})
  const oldDraft=localStorage.getItem(publishKey)
  cleared.resolve(createdIssue(76,'sample/repo','Saved title'));await page.settleRoute()
  assert.equal(page.location().pathname,'/sample/repo/issues/new')
  assert.match(page.host.textContent,/讨论已发布 · #76/)
  assert.match(page.host.textContent,/无法清除本机草稿/)
  assert.equal(localStorage.getItem(publishKey),oldDraft)
  assert.equal(clearing.posts().length,1)
  await page.close();page=null
  failure=''
  localStorage.removeItem(publishKey)
  const pending=deferred(),detail=issueService({issueError:()=>Object.assign(Error('controlled read failure'),{status:404})})
  const next=publishNetwork(()=>pending.promise,true,detail)
  page=await next.open('?channel=ideas')
  await fillPublication(page,'Submitted','Submitted body')
  await act(async()=>formSubmit(page.host))
  failure='setItem'
  await fillPublication(page,'Newer title','Newer unsaved body')
  pending.resolve(Response.json({issue:{number:75,title:'ideas',html_url:'https://github.com/sample/repo/issues/75'},channel:{label:'channel:ideas',state:'not_associated'}},{status:201}));await flush()
  assert.equal(page.location().pathname,'/sample/repo/issues/new')
  assert.match(page.host.textContent,/讨论已发布 · #75/)
  assert.match(page.host.textContent,/无法保存本机草稿/)
  assert.equal(page.host.querySelector('form'),null)
  for(const [id,value] of [['#unsaved-issue-title',''],['#unsaved-issue-body','Newer unsaved body']]){
   const field=page.host.querySelector(id)
   assert.equal(field?.value,value)
   assert.equal(field.readOnly,true)
   assert.equal(field.disabled,false)
   field.select()
   assert.equal(field.selectionEnd,value.length)
  }
  assert.equal(next.posts().length,1)
  assert.match(page.host.textContent,/未正确关联频道/)
  const resultLink=page.host.querySelector('a[href="/sample/repo/issues/75"]')
  assert.ok(resultLink)
  await act(async()=>resultLink.click());await page.settleRoute()
  assert.equal(page.location().pathname,'/sample/repo/issues/75')
  assert.equal(page.location().state.publicationReceipt.channelState,'not_associated')
  assert.match(page.host.textContent,/讨论已发布，内容暂未加载，请稍候再刷新页面/)
  assert.match(page.host.textContent,/未正确关联频道/)
  assert.ok(page.host.querySelector('a[href="https://github.com/sample/repo/issues/75"]'))
  assert.equal(next.posts().length,1)
 }finally{
  Object.assign(proto,original)
  await page?.close();localStorage.removeItem(publishKey);localStorage.removeItem(draftKey(1,'channel:ideas'))
 }
})


test('publication rejects a late pre-logout permission read and rechecks on session change',async()=>{
 const stale=deferred(),current=deferred()
 let phase='old',posts=0
 const api={
  getRepositories:async()=>[{owner:'sample',name:'repo',full_name:'sample/repo'}],verify:async(o,r)=>verifiedRepo(o,r),
  getSession:()=>phase==='old'?stale.promise:phase==='logout'?current.promise:Promise.resolve(true),getAppSession:async()=>appSession(await (phase==='old'?stale.promise:phase==='logout'?current.promise:Promise.resolve(true))),
  createIssue:async()=>{posts++;throw Error('Unexpected write')}
 }
 const page=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api})
 try{
  phase='logout'
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  stale.resolve(true);await flush()
  assert.equal(page.host.querySelector('form'),null)
  current.resolve(false);await flush()
  assert.match(page.host.textContent,/登录 GitHub 后发起讨论/)
  phase='login'
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await flush()
  assert.ok(page.host.querySelector('form'))
  assert.equal(posts,0)
 }finally{await page.close()}
})

test('committed member result remains independent of the README display preference',async()=>{
 const key='labourchain:display-branch:sample/repo',previous=localStorage.getItem(key)
 let app
 const all=[{label:'Home',url:'https://example.com'},{label:'Work',url:'https://example.org'},{label:'Profile',url:'https://example.net'}]
 try{
  localStorage.setItem(key,'feature/docs')
  for(const count of [0,1,3]){
   window.sessionStorage.clear()
   const j=await memberJourney(()=>memberSuccess('a'.repeat(40)))
   app=j.app
   const form=app.host.querySelector('form'),before=j.requests.length
   const add=buttonWith(form,'添加个人链接')
   const fields=()=>[...form.querySelectorAll('fieldset input')]
   await act(async()=>input(form.querySelector('input[required]'),'Alice'))
   if(count){
    for(let i=0;i<3;i++)await act(async()=>add.click())
    for(const [i,link] of all.entries()){
     await act(async()=>input(fields()[2*i],link.label))
     await act(async()=>input(fields()[2*i+1],link.url))
    }
    if(count===1){
     await act(async()=>form.querySelector('button[aria-label="移除个人链接 2"]').click())
     assert.deepEqual(fields().map(f=>f.value),[all[0].label,all[0].url,all[2].label,all[2].url])
     await act(async()=>form.querySelector('button[aria-label="移除个人链接 1"]').click())
     assert.deepEqual(fields().map(f=>f.value),[all[2].label,all[2].url])
     await act(async()=>add.click()) // an empty row must not enter the payload
    }
   }
   assert.equal(j.requests.length,before,'draft controls must not call business ports')
   await act(async()=>formSubmit(app.host));await flush()
   const result=app.host.querySelector('section[role="status"]')
   assert.match(result.textContent,/成员资料已提交/)
   assert.doesNotMatch(result.textContent,/本机展示分支切换为 main/)
   assert.equal(localStorage.getItem(key),'feature/docs')
   assert.equal(j.posts().length,1)
   j.verify({name:'Alice',...(count?{links:count===1?[all[2]]:all}:{})})
   await app.close();app=null
  }
 }finally{
  await app?.close()
  if(previous===null)localStorage.removeItem(key);else localStorage.setItem(key,previous)
 }
})

test('unconfirmed comment page dominates installed Issue evidence, retains draft and recovers only through fresh read and capability',async()=>{
 let access='installed',verification=null
 const svc=issueService({authorized:true,verify:()=>verification?.promise,
   commentHeaders:page=>({'X-LabourChain-Repository-Access':page===2?access:'installed'}),
   comments:async(_n,page)=>({items:[comment(page)],hasMore:page<3})})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,{service:svc})
 try{
  await flush()
  await act(async()=>input(replyArea(app),'keep my draft'))
  assert.equal(replySend(app).disabled,false)
  access='unconfirmed'
  await act(async()=>buttonWith(app.host,'加载下一页评论').click())
  await flush()
  assert.equal(app.host.querySelectorAll('[aria-label="仓库只读访问"]').length,1)
  assert.match(app.host.textContent,/请联系项目管理者授权 GitHub App/)
  assert.match(app.host.querySelector('[aria-label="保留的评论草稿"]').textContent,/keep my draft/)
  assert.equal(replyArea(app),null)
  assert.equal(replySend(app),null)
  assert.deepEqual(svc.writes,[])
  await act(async()=>buttonWith(app.host,'加载下一页评论').click())
  await flush()
  assert.equal(replySend(app),null)
  assert.equal(app.host.querySelectorAll('[aria-label="仓库只读访问"]').length,1)
  access='installed';verification=deferred()
  await act(async()=>buttonWith(app.host,'重新核验并读取').click())
  await flush()
  assert.equal(replySend(app),null)
  verification.resolve();await flush()
  await flush()
  assert.equal(app.host.querySelector('[aria-label="仓库只读访问"]'),null)
  assert.equal(replyArea(app).value,'keep my draft')
  assert.equal(replySend(app).disabled,false)
 }finally{await app.close()}
})

test('missing repository evidence cannot authorize an already logged-in discussion visitor',async()=>{
 const svc=issueService({authorized:true,detailHeaders:()=>({})})
 const app=await mount('/sample/repo/issues/1','/:owner/:repo/issues/:number',Issue,{service:svc})
 try{
  assert.match(app.host.textContent,/Issue 1/)
  assert.ok(buttonWith(app.host,'重新确认权限')||app.host.querySelector('[aria-label="仓库只读访问"]'))
  assert.equal(replySend(app),null)
  assert.deepEqual(svc.writes,[])
 }finally{await app.close()}
})

test('unconfirmed Config does not expose management configuration even with affirmative capability',async()=>{
 const original=configSnapshot('version: 1\nupdates: 12\nteam:\n  - id: stable\n    name: Alice\nnamespaces:\n  channel: [todo]\n')
 for(const mode of ['unconfirmed','no-save','wrong-actor','missing-file']){
  const snapshot={...original,capability:{...original.capability,
   ...(mode==='no-save'?{canSaveConfig:false}:{}),
   ...(mode==='wrong-actor'?{user:{id:124,login:'other'}}:{})},
   ...(mode==='missing-file'?{fileSha:null}:{})}
  const j=await configJourney({accessHeaders:mode==='unconfirmed'?{'X-LabourChain-Repository-Access':'unconfirmed'}:installedHeaders,
    read:()=>Response.json(snapshot),write:()=>{throw Error('unexpected write')}})
  try{
   if(mode==='unconfirmed')assert.match(j.app.host.textContent,/当前账号未确认管理权限/)
   for(const selector of ['#venture-description','#venture-image-banner','#venture-image-cover','a[href="/sample/repo/members/register"]'])assert.equal(j.app.host.querySelector(selector),null,mode+': '+selector)
   for(const label of ['编辑成员 Alice','移除成员 Alice','更换动态发布位置','添加频道','移除频道 todo','设置频道','保存设置'])assert.equal(buttonWith(j.app.host,label),undefined,mode+': '+label)
   assert.equal([...j.app.host.querySelectorAll('label')].some(l=>l.textContent.includes('新频道名称')),false)
   const create=buttonWith(j.app.host,'启用频道 review'),sync=buttonWith(j.app.host,'应用频道变更')
   if(mode==='no-save'){assert.ok(create&&!create.disabled);assert.ok(sync&&sync.disabled)}
   else if(mode==='missing-file'){assert.ok(create&&create.disabled);assert.ok(sync&&sync.disabled)}
   else {assert.equal(create,undefined);assert.equal(sync,undefined)}
   assert.deepEqual(j.posts(),[])
  }finally{await j.app.close()}
 }
})

test('project home keeps public data while conflicting read evidence blocks interaction and member permission checks',async()=>{
 const {createRepoHomeApi}=await server.ssrLoadModule('/plugins/repo-home/src/service.ts')
 const banner='https://cdn.example.test/render?width=1200#banner'
 let state='unconfirmed'
 const calls=[]
 const api=createRepoHomeApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  calls.push(url.pathname)
  if(url.pathname==='/api/repo-home')return Response.json({
   repository:{full_name:'sample/repo',name:'repo',description:'Public introduction',html_url:'https://github.com/sample/repo',default_branch:'main'},
   branch:'main',venture:{state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),updates:12,version:2,banner},readme:{state:'missing'},team:{state:'ready',members:[{id:'1',name:'Public member'}]}
  },{headers:{'X-LabourChain-Repository-Access':state}})
  if(url.pathname==='/api/repo-feed')return Response.json({state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),page:1,hasMore:false,issue:{number:12,locked:true,state:'open'},url:'https://github.com/sample/repo/issues/12',items:[{id:1,body:'Public discussion',author:'alice',createdAt:'2026-11-17T00:00:00Z',updatedAt:'2026-11-17T00:00:00Z',url:'https://github.com/sample/repo/issues/12#issuecomment-1'}]},{headers:installedHeaders})
  if(url.pathname==='/api/repo-member-permission')return Response.json({user:{id:1,login:'operator'},branch:'main',protected:false,mode:'commit'})
  throw Error('Unexpected read '+address)
 })
 const app=await mount('/sample/repo','/:owner/:repo',Home,{api})
 try{
  assert.match(app.host.textContent,/Public introduction/)
  assert.match(app.host.textContent,/Public member/)
  assert.match(app.host.textContent,/Public discussion/)
  const image=app.host.querySelector('img[src="'+banner+'"]')
  assert.ok(image);assert.equal(image.getAttribute('referrerpolicy'),'no-referrer')
  await act(async()=>image.dispatchEvent(new Event('error')));assert.equal(app.host.querySelector('img[src="'+banner+'"]'),null)
  assert.equal(app.host.querySelectorAll('[aria-label="仓库只读访问"]').length,0);assert.ok(buttonWith(app.host,'重新确认权限'))
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]'),null)
  assert.equal(app.host.querySelector('a[href="/sample/repo/members/register"]'),null)
  assert.equal(calls.includes('/api/repo-member-permission'),false)
  state='installed'
  await act(async()=>buttonWith(app.host,'重新确认权限').click())
  await flush()
  assert.equal(app.host.querySelector('[aria-label="仓库只读访问"]'),null)
  assert.ok(app.host.querySelector('a[href="/sample/repo/config"][aria-label="项目设置"][title="项目设置"] svg[aria-hidden="true"]'))
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]').textContent,'')
  assert.ok(app.host.querySelector('a[href="/sample/repo/members/register"]'))
  assert.ok(calls.includes('/api/repo-member-permission'))
  assert.ok(calls.every(path=>['/api/repo-home','/api/repo-feed','/api/repo-member-permission'].includes(path)))
 }finally{await app.close()}
})

test('Members isolates a changed display branch before reads settle and same-branch refresh',async()=>{
 const key='labourchain:display-branch:sample/repo',old=localStorage.getItem(key)
 let pending=null,app
 const data=branch=>({repositoryAccess:'installed',repository:{name:'repo',full_name:'sample/repo'},branch,venture:{state:'ready',branch:'main'},
   team:{state:'ready',members:[{id:branch,name:'Member '+branch}]},readme:{state:'missing'}})
 const api={getHome:async(_o,_r,branch)=>pending?pending.promise:data(branch),getCapability:async()=>({user:{id:1,login:'operator'},mode:'commit',branch:'main'})}
 try{
  localStorage.setItem(key,'main')
  app=await mount('/sample/repo/members','/:owner/:repo/members',Members,{api})
  assert.match(app.host.textContent,/Member main/)
  pending=deferred()
  localStorage.setItem(key,'feature/docs')
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  assert.doesNotMatch(app.host.textContent,/Member main/)
  pending.resolve(data('feature/docs'));await flush()
  assert.match(app.host.textContent,/Member feature\/docs/)
  pending=deferred()
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  assert.doesNotMatch(app.host.textContent,/Member feature\/docs/)
  pending.resolve(data('feature/docs'));await flush()
 }finally{await app?.close();if(old===null)localStorage.removeItem(key);else localStorage.setItem(key,old)}
})

test('temporary discussion list refresh failure keeps visible discussions and hides publication until recovery',async()=>{
 let failure=0,issueReads=0
 const api=createRepoIssuesApi(async address=>{
  if(address==='/api/github-session')return Response.json({authenticated:true,user:{id:1,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}})
  if(String(address).startsWith('/api/github-verify?'))return Response.json(verifiedRepo('sample','repo'))
  if(String(address).startsWith('/api/issues?')){issueReads++;return failure?Response.json({error:'Controlled upstream '+failure},{status:failure}):
    Response.json({issues:[{number:1,title:'Previously loaded discussion',comments:0,html_url:'https://github.com/sample/repo/issues/1'}]},{headers:installedHeaders})}
  throw Error('Unexpected request '+address)
 })
 const store=makeRepoStore(api)
 const app=await mount('/sample/repo/issues','/:owner/:repo/issues',RepoPanel,{store})
 try{
  assert.match(app.host.textContent,/Previously loaded discussion/)
  assert.ok(app.host.querySelector('a[href="/sample/repo/issues/new"]'))
  failure=429
  await act(async()=>buttonWith(app.host,'重新核验').click());await flush()
  assert.match(app.host.textContent,/Previously loaded discussion/)

  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/Controlled upstream 429/)
  assert.match(app.host.textContent,/上次读取的讨论/)
  assert.equal(app.host.querySelector('a[href="/sample/repo/issues/new"]'),null)
  failure=0
  const beforeRetry=issueReads,clock=Date.now
  await act(async()=>buttonWith(app.host,'重新核验').click());await flush()
  assert.equal(issueReads,beforeRetry)
  assert.equal(app.host.querySelector('a[href="/sample/repo/issues/new"]'),null)
  try{const later=clock()+61000;Date.now=()=>later;await act(async()=>buttonWith(app.host,'重新核验').click());await flush()}finally{Date.now=clock}
  assert.equal(issueReads,beforeRetry+1)
  assert.ok(app.host.querySelector('a[href="/sample/repo/issues/new"]'))
  assert.doesNotMatch(app.host.textContent,/Controlled upstream 429/)
 }finally{await app.close();store.dispose()}
})

test('direct publication in logged-in unconfirmed Playground cannot show the editor or create a fixture issue',async()=>{
 const {createRepoPanelFixtureApi}=await server.ssrLoadModule('/apps/playground/src/repo-panel-fixture.tsx')
 const api=createRepoPanelFixtureApi(new URLSearchParams('fixtureAuth=1&fixtureCase=unconfirmed'))
 const app=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api})
 try{
  assert.equal(app.host.querySelector('button[type="submit"]'),null)
  assert.equal(app.host.querySelector('#create-issue-title'),null)
  assert.equal((await api.getIssues('sample','repo',new AbortController().signal)).length,2)
 }finally{await app.close()}
})

test('L01 public home hides write affordances without authenticated operation capability',async()=>{
 let signedIn=false,accessible=false,checks=0,memberChecks=0
 const issueApi={getSession:async()=>signedIn,getAppSession:async()=>appSession(signedIn),verify:async(o,r)=>{checks++;return {...verifiedRepo(o,r),repository:{...verifiedRepo(o,r).repository,accessible}}}}
 const api={getHome:async(o,r,branch)=>({repositoryAccess:'installed',repository:{name:r,full_name:o+'/'+r,description:'Readable project'},branch,venture:{state:'ready',branch:'main'},
   team:{state:'ready',members:[{id:'a',name:'Public member'}]},readme:{state:'missing'}}),
  getFeed:async(_o,_r,page)=>({repositoryAccess:'installed',page,hasMore:false,items:[]}),
  getCapability:async()=>{memberChecks++;throw Object.assign(Error('permission denied'),{status:403})}}
 const app=await mount('/sample/repo','/:owner/:repo',Home,{api,issueApi})
 try{
  assert.match(app.host.textContent,/Readable project/)
  assert.match(app.host.textContent,/Public member/)
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]'),null)
  assert.equal(app.host.querySelector('a[href="/sample/repo/members/register"]'),null)
  assert.equal(checks,0);assert.equal(memberChecks,0)
  signedIn=true;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.ok(checks>0)
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]'),null)
  accessible=true;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.ok(app.host.querySelector('a[href="/sample/repo/config"][aria-label="项目设置"][title="项目设置"] svg[aria-hidden="true"]'))
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]').textContent,'')
  assert.equal(app.host.querySelector('a[href="/sample/repo/members/register"]'),null)
  signedIn=false;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(app.host.querySelector('a[href="/sample/repo/config"]'),null)
  assert.match(app.host.textContent,/Readable project/)
 }finally{await app.close()}
})
test('L01 channel publication requires admin while ordinary Issue publication only requires scoped participation',async()=>{
 const api={getSession:async()=>true,getAppSession:async()=>appSession(true),verify:async(o,r)=>({...verifiedRepo(o,r),repository:{...verifiedRepo(o,r).repository,permissions:{push:true,admin:false}}}),createIssue:async()=>{throw Error('unexpected write')}}
 const ordinary=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api})
 try{assert.ok(ordinary.host.querySelector('#create-issue-title'))}finally{await ordinary.close()}
 const channel=await mount('/sample/repo/issues/new?channel=ideas','/:owner/:repo/issues/new',CreateIssue,{api})
 try{assert.equal(channel.host.querySelector('form'),null);assert.match(channel.host.textContent,/仅项目管理员/)}finally{await channel.close()}
})

test('L01 publication same-route channel switch invalidates old evidence before verification settles',async()=>{
 localStorage.removeItem(publishKey)
 let proof=null,push=false,writes=0
 const api={getSession:async()=>true,getAppSession:async()=>appSession(true),verify:async(o,r)=>proof?proof.promise:verifiedRepo(o,r,push),createIssue:async()=>{writes++;throw Object.assign(Error('permission revoked'),{status:403,outcomeUnknown:false})}}
 const app=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api})
 try{
  await fillPublication(app,'same repository','retained draft')
  proof=deferred()
  await app.go('/sample/repo/issues/new?channel=ideas')
  assert.equal(app.host.querySelector('form'),null);assert.equal(writes,0)
  const old=proof
  proof=deferred();await app.go('/sample/repo/issues/new?channel=other')
  await act(async()=>old.resolve(verifiedRepo('sample','repo',true)));await flush()
  assert.equal(app.host.querySelector('form'),null)
  await act(async()=>proof.resolve(verifiedRepo('sample','repo',false)));await flush()
  assert.equal(app.host.querySelector('form'),null)
  proof=null;push=true
  await act(async()=>buttonWith(app.host,'重新核验').click());await flush()
  assert.equal(app.host.querySelector('#create-issue-title').value,'other')
  assert.equal(app.host.querySelector('#create-issue-body').value,'')
  await fillPublication(app,'other','retained channel draft')
  await act(async()=>formSubmit(app.host));await flush()
  assert.equal(writes,1);assert.equal(app.host.querySelector('form'),null)
  assert.match(app.host.textContent,/permission revoked/)
  await act(async()=>buttonWith(app.host,'重新核验').click());await flush()
  assert.equal(app.host.querySelector('#create-issue-body').value,'retained channel draft')
  assert.equal(writes,1)
 }finally{await app.close();localStorage.removeItem(publishKey);localStorage.removeItem(draftKey(1,'channel:other'))}
})

test('L01 Issue definitive permission denial closes tools; in-flight session change retains same actor unknown lock',async()=>{
 let stage='denied',userId=1,signedIn=true
 const late=deferred()
 const svc=issueService({session:()=>signedIn,userId:()=>userId,postComment:async()=>{
  if(stage==='denied')throw Object.assign(Error('permission revoked'),{status:403,outcomeUnknown:false})
  return late.promise
 }})
 const app=await issueMount(svc)
 try{
  await act(async()=>input(replyArea(app),'private draft'))
  await act(async()=>replySend(app).click());await flush()
  assert.equal(replyArea(app),null)
  assert.match(app.host.querySelector('[aria-label="保留的评论草稿"]').textContent,/private draft/)
  await act(async()=>buttonWith(app.host,'重新核验写入权限').click());await flush()
  assert.equal(replyArea(app).value,'private draft');assert.equal(svc.writes.length,1)
  stage='pending'
  await act(async()=>replySend(app).click());await flush()
  signedIn=false;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(replyArea(app),null);assert.ok(svc.writes[1].signal.aborted)
  signedIn=true;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.match(app.host.textContent,/提交状态未知/)
  assert.equal(replyArea(app).value,'private draft')
  await act(async()=>input(replyArea(app),'new input'))
  assert.equal(replySend(app).disabled,true)
  await act(async()=>late.resolve({id:999}));await flush()
  assert.equal(replySend(app).disabled,true);assert.equal(svc.writes.length,2)
  userId=2;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(replyArea(app).value,'')
  assert.doesNotMatch(app.host.textContent,/private draft|new input/)
  await act(async()=>input(replyArea(app),'different actor'))
  assert.equal(replySend(app).disabled,false)
 }finally{await app.close()}
})

test('L01 member permission denial preserves read-only fields and requires manual fresh capability',async()=>{
 let limited=true,actor=12
 const j=await memberJourney(()=>Response.json({error:'permission revoked',state:'rejected',outcomeUnknown:false},{status:403}),()=>limited?Response.json({error:'controlled member throttle'},{status:429}):Response.json({user:{login:'operator',id:actor},branch:'main',protected:false,mode:'commit'}),()=>actor)
 const {app}=j
 const avatar='https://example.com/draft.png',links=[{label:'Portfolio',url:'https://example.org/portfolio'},{label:'Social',url:'https://example.net/social'}]
 const form=()=>app.host.querySelector('form'),avatarField=()=>form().querySelector('input[type="url"]'),linkFields=()=>[...form().querySelectorAll('fieldset input')]
 const assertDraft=()=>{assert.equal(form().querySelector('input[required]').value,'Alice');assert.equal(avatarField().value,avatar);assert.deepEqual(linkFields().map(x=>x.value),links.flatMap(x=>[x.label,x.url]))}
 try{
  assert.equal(app.host.querySelector('form'),null)

  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/controlled member throttle/)
  assert.equal(j.posts().length,0)
  limited=false;const clock=Date.now
  await act(async()=>buttonWith(app.host,'重新检查权限').click());await flush()
  assert.equal(form(),null)
  try{const later=clock()+61000;Date.now=()=>later;await act(async()=>buttonWith(app.host,'重新检查权限').click());await flush()}finally{Date.now=clock}
  const before=j.requests.length
  await act(async()=>input(form().querySelector('input[required]'),'Alice'))
  await act(async()=>input(avatarField(),avatar));assert.equal(form().querySelector('img'),null)
  await act(async()=>buttonWith(form(),'预览头像').click());assert.equal(form().querySelector('img').getAttribute('src'),avatar)
  for(const [i,link] of links.entries()){
   await act(async()=>buttonWith(form(),'添加个人链接').click())
   await act(async()=>input(linkFields()[i*2],link.label));await act(async()=>input(linkFields()[i*2+1],link.url))
  }
  assert.equal(j.requests.length,before)
  await act(async()=>formSubmit(app.host));await flush()
  assert.equal(app.host.querySelector('form'),null)
  const retained=app.host.querySelector('[aria-label="保留的成员草稿"]').textContent
  for(const value of ['Alice',avatar,...links.flatMap(x=>[x.label,x.url])])assert.ok(retained.includes(value))
  assert.match(app.host.querySelector('[role="alert"] > p').textContent,/提交成员资料未完成.*权限/)
  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/permission revoked/)
  await act(async()=>buttonWith(app.host,'重新检查权限').click());await flush()
  assertDraft();assert.equal(j.posts().length,1)
  j.verify({name:'Alice',avatarUrl:avatar,links})
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assertDraft();assert.equal(form().querySelector('img'),null,'session recheck must not restore preview authorization')
  await act(async()=>buttonWith(form(),'预览头像').click());assert.equal(form().querySelector('img').getAttribute('src'),avatar)
  actor=13;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(form().querySelector('input[required]').value,'')
  assert.equal(avatarField().value,'');assert.equal(linkFields().length,0);assert.equal(form().querySelector('img'),null)
  assert.equal(j.posts().length,1)
 }finally{await app.close()}
})

test('L01 Topic report 403 invalidates proof, close/reopen and manual check retain same-actor draft without POST replay',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 let checks=0,writes=0,actor='alice',pending=null
 const api=createTopicPageApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  if(url.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor==='alice'?1:2,login:actor,avatarUrl:null},accountInstallation:{state:'installed'}})
  if(url.pathname==='/api/topic-page')return Response.json({error:'source unavailable'},{status:503})
  if(url.pathname==='/api/topic-report'&&(init.method||'GET')==='GET'){checks++;return pending?pending.promise:Response.json({state:'ready',proof:'proof-'+checks})}
  if(url.pathname==='/api/topic-report'&&init.method==='POST'){writes++;return Response.json({error:'proof expired'},{status:403})}
  throw Error('unexpected request '+address)
 })
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
 const dialog=()=>app.host.querySelector('[role="dialog"]')
 const open=async()=>{await act(async()=>buttonWith(app.host,'报告问题').click());await flush()}
 try{
  await open()
  await act(async()=>input(dialog().querySelector('textarea'),'retain my edited report'))
  await act(async()=>formSubmit(dialog()));await flush()
  assert.equal(dialog().querySelector('form'),null);assert.match(dialog().textContent,/proof expired/)
  assert.match(dialog().textContent,/retain my edited report/)
  pending=deferred()
  await act(async()=>buttonWith(dialog(),'重新核验报告权限').click());await flush()
  assert.equal(dialog().querySelector('form'),null)
  await act(async()=>pending.resolve(Response.json({state:'ready',proof:'new-proof'})));await flush();pending=null
  assert.equal(dialog().querySelector('textarea').value,'retain my edited report')
  await act(async()=>buttonWith(dialog(),'关闭').click());await open()
  assert.equal(dialog().querySelector('textarea').value,'retain my edited report')
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush();await open()
  assert.equal(dialog().querySelector('textarea').value,'retain my edited report')
  await act(async()=>input(dialog().querySelector('input'),''))
  await act(async()=>buttonWith(dialog(),'关闭').click());await open()
  assert.equal(dialog().querySelector('input').value,'')
  actor='bob';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush();await open()
  assert.doesNotMatch(dialog().querySelector('textarea').value,/retain my edited report/)
  assert.equal(writes,1)
 }finally{await app.close()}
})

test('L01 Channel entry uses current admin permission and preserves readable discussions across revocation',async()=>{
 const Channel=(await server.ssrLoadModule('/plugins/channel/src/ChannelPage.tsx')).default
 let push=false,check=null
 const api={getChannels:async()=>({repositoryAccess:'installed',branch:'main',state:'ready',channels:[
  {label:'channel:ideas',name:'ideas',labelReady:true,issue:null},
  {label:'channel:existing',name:'existing',issue:{number:2,title:'Existing channel discussion',createdAt:'2026-11-17T00:00:00Z',comments:1,author:'alice'}}
 ]})}
 const issueApi={getSession:async()=>true,getAppSession:async()=>appSession(true),verify:async(o,r)=>check?check.promise:verifiedRepo(o,r,push)}
 const app=await mount('/sample/repo/channels','/:owner/:repo/channels',Channel,{owner:'sample',repo:'repo',api,issueApi})
 const publish=()=>app.host.querySelector('a[href*="/issues/new?channel="]')
 try{
  assert.match(app.host.textContent,/Existing channel discussion/)
  assert.equal(publish(),null)
  push=true;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.ok(publish())
  check=deferred();await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(publish(),null)
  assert.match(app.host.textContent,/Existing channel discussion/)
  await act(async()=>check.resolve(verifiedRepo('sample','repo',false)));await flush()
  assert.equal(publish(),null)
 }finally{await app.close()}
})

test('L01 Topic management requires explicit exact capability and rejects stale session results',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const image='https://cdn.example.test/render?width=1200#banner'
 const baseline={repository:{owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},
  readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false,cover:image},configState:'ready',
  configText:'# 活动主题\ntopic: labourchain\nwhitelist: false\n# 横幅备注\ncover: '+image+'\n# 文件尾注\n',headSha:'a'.repeat(40),configSha:'b'.repeat(40),defaultBranch:'development',allowedRepositories:[]}
 const yes={state:'ready',target:'sample/repo',branch:'development',headSha:baseline.headSha,fileSha:baseline.configSha,mode:'commit',canSave:true}
 let actor='alice',capability='denied',pending=null,checks=0,writes=0,reads=0,current=baseline
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test'),method=init.method||'GET'
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor==='alice'?1:2,login:actor,avatarUrl:null},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/topic-page'){reads++;return Response.json(current)}
  if(u.pathname==='/api/topic-projects')return Response.json({page:1,offset:0,perPage:100,totalCount:0,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[]})
  if(u.pathname==='/api/topic-config'&&method==='GET'){
   checks++;assert.equal(u.searchParams.get('capability'),'1')
   if(pending)return pending.promise
   return capability==='denied'?Response.json({error:'permission denied'},{status:403}):Response.json(capability==='wrong'?{...yes,branch:'main'}:{...yes,branch:current.defaultBranch,headSha:current.headSha,fileSha:current.configSha})
  }
  if(u.pathname==='/api/topic-config'&&method==='POST'){writes++;assert.equal(JSON.parse(init.body).content,'# 活动主题\ntopic: changed\nwhitelist: false\n# 横幅备注\n# 文件尾注\n');return Response.json({error:'permission revoked'},{status:403})}
  throw Error('Unexpected '+address)
 })
 const app=await mount('/sample/repo/config/topic','/:owner/:repo/config/topic',Topic,{api,configOnly:true})
 const field=()=>app.host.querySelector('#topic-config-topic')
 const check=async()=>{await act(async()=>buttonWith(app.host,'检查活动管理权限').click());await flush()}
 try{
  assert.equal(field(),null);assert.equal(checks,0)
  await check();assert.equal(field(),null);assert.match(app.host.textContent,/permission denied/)
  capability='wrong';await check();assert.equal(field(),null)
  pending=deferred();await check();assert.equal(field(),null)
  actor='bob';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  await act(async()=>pending.resolve(Response.json(yes)));await flush();pending=null
  assert.equal(field(),null);assert.equal(writes,0)
  capability='yes';await check();assert.ok(field())
  assert.equal(app.host.querySelector('#topic-config-cover').value,image)
  await act(async()=>buttonWith(app.host,'清除横幅').click());assert.equal(app.host.querySelector('#topic-config-cover').value,'')
  await act(async()=>input(field(),'changed'))
  await act(async()=>buttonWith(app.host,'保存设置').click());await flush()
  assert.equal(field(),null);assert.match(app.host.textContent,/permission revoked/)
  assert.equal(app.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
  // The saved source changes while the old snapshot and same-actor draft remain in memory.
  current={...baseline,headSha:'c'.repeat(40),configSha:'d'.repeat(40),configText:'topic: remote\nwhitelist: false\n',config:{topic:'remote',whitelist:false}}
  const beforeRead=reads,beforeCheck=checks
  await check()
  assert.equal(field(),null)
  assert.match(app.host.textContent,/请重新读取后核验/)
  assert.equal(app.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
  assert.equal(reads,beforeRead);assert.equal(checks,beforeCheck+1);assert.equal(writes,1)
  const retry=app.host.querySelector('button[aria-label="重新读取活动配置"]')
  assert.ok(retry&&!retry.disabled)
  await act(async()=>retry.click());await flush()
  assert.equal(reads,beforeRead+1);assert.equal(checks,beforeCheck+1);assert.equal(writes,1)
  assert.equal(field(),null)
  assert.equal(app.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
  await check()
  assert.equal(checks,beforeCheck+2);assert.equal(field().value,'changed')
  assert.doesNotMatch(app.host.textContent,/请重新读取后核验/)
  actor='alice';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(field(),null);assert.equal(app.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null);await check();assert.doesNotMatch(field().value,/changed/)
  assert.equal(writes,1)
 }finally{await app.close()}
})

test('L01 Issue cross-document reconciliation survives remount without persisting draft text',async()=>{
 let actor=1,login='alice',phase='pending'
 const pending=deferred()
 const svc=issueService({authorized:true,userId:()=>actor,login:()=>login,postComment:async()=>phase==='pending'?pending.promise:{id:77,html_url:'https://github.com/sample/repo/issues/1#issuecomment-77'}})
 let app=await issueMount(svc)
 try{
  await act(async()=>input(replyArea(app),'never store this draft'))
  await act(async()=>replySend(app).click());await flush()
  assert.equal(svc.writes.length,1)
  const raw=Object.keys(window.sessionStorage).map(key=>window.sessionStorage.getItem(key)).join(' ')
  assert.match(raw,/"state":"pending"/);assert.doesNotMatch(raw,/never store this draft/)
  await app.close();app=null
  // A fresh mount models the new document's component state while retaining same-tab storage.
  login='renamed';app=await issueMount(svc)
  assert.match(app.host.textContent,/提交状态未知/)
  assert.equal(replyArea(app).value,'')
  await act(async()=>input(replyArea(app),'manual recovery'))
  assert.equal(replySend(app).disabled,true)
  await act(async()=>buttonWith(app.host,'我已在 GitHub 核查，允许再次发表评论').click());await flush()
  assert.equal(svc.writes.length,1)
  phase='confirmed'
  await act(async()=>replySend(app).click());await flush()
  assert.equal(svc.writes.length,2)
  await app.close();app=null
  app=await issueMount(svc)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/issues/1#issuecomment-77"]'))
  await app.close();app=null
  actor=2;app=await issueMount(svc)
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/issues/1#issuecomment-77"]'),null)
 }finally{await app?.close();pending.resolve({id:999})}
})

test('L01 write-check storage failure prevents Issue dispatch',async()=>{
 const svc=issueService({authorized:true})
 const app=await issueMount(svc)
 const proto=Object.getPrototypeOf(window.sessionStorage),original=proto.setItem
 try{
  await act(async()=>input(replyArea(app),'copy before leaving'))
  proto.setItem=function(key,value){if(key.startsWith('labourchain:write-check:'))throw Error('storage full');return original.call(this,key,value)}
  await act(async()=>replySend(app).click());await flush()
  assert.equal(svc.writes.length,0)
  assert.match(app.host.textContent,/无法可靠保存提交核查记录/)
  assert.match(app.host.textContent,/copy before leaving/)
 }finally{proto.setItem=original;await app.close()}
})

test('L01 Topic partial failure revokes capability and persists scoped reconciliation across fresh mounts',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const snapshot={repository:{owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},
  readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',
  configText:'topic: labourchain\nwhitelist: false\n',headSha:'a'.repeat(40),configSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]}
 let actor=7,login='alice',writes=0
 let configResponse={state:'partial_failure',effective:false,branch:'maintenance',branchUrl:'https://github.com/sample/repo/tree/maintenance',error:'permission denied'}
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test'),method=init.method||'GET'
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login,avatarUrl:null},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/topic-page')return Response.json(snapshot)
  if(u.pathname==='/api/topic-projects')return Response.json({page:1,offset:0,perPage:100,totalCount:0,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[]})
  if(u.pathname==='/api/topic-config'&&method==='GET')return Response.json({state:'ready',target:'sample/repo',branch:'main',headSha:snapshot.headSha,fileSha:snapshot.configSha,mode:'pr',canSave:true})
  if(u.pathname==='/api/topic-config'&&method==='POST'){writes++;return Response.json(configResponse)}
  throw Error('Unexpected '+address)
 })
 const mountTopic=()=>mount('/sample/repo/config/topic','/:owner/:repo/config/topic',Topic,{api,configOnly:true})
 let app=await mountTopic()
 const authorize=async()=>{await act(async()=>buttonWith(app.host,'检查活动管理权限').click());await flush()}
 try{
  await authorize()
  await act(async()=>input(app.host.querySelector('#topic-config-topic'),'private-draft'))
  await act(async()=>buttonWith(app.host,'保存设置').click());await flush()
  assert.equal(writes,1)
  assert.equal(app.host.querySelector('#topic-config-topic'),null)
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/tree/maintenance"]'),null)
  await authorize();assert.match(app.host.textContent,/permission denied/)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/tree/maintenance"]'))
  assert.doesNotMatch(Object.keys(window.sessionStorage).map(k=>window.sessionStorage.getItem(k)).join(' '),/private-draft/)
  await app.close();app=null;login='renamed';app=await mountTopic()
  assert.doesNotMatch(app.host.textContent,/private-draft/)
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/tree/maintenance"]'),null)
  await authorize();assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/tree/maintenance"]'));assert.equal(buttonWith(app.host,'保存设置').disabled,true)
  await act(async()=>buttonWith(app.host,'我已在 GitHub 核查，允许再次提交').click());await flush()
  assert.equal(writes,1);await authorize()
  assert.equal(buttonWith(app.host,'保存设置').disabled,true)
  await act(async()=>input(app.host.querySelector('#topic-config-topic'),'new-draft'));assert.equal(buttonWith(app.host,'保存设置').disabled,false)
  await app.close();app=null;actor=8;login='renamed';app=await mountTopic()
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/tree/maintenance"]'),null)
  const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
  const scope={actor:8,owner:'sample',repo:'repo',kind:'topic-config',branch:'main'}
  for(const response of [
   {state:'partial_failure',effective:false,branch:'maintenance',branchUrl:'https://github.com/sample/other/tree/maintenance',error:'bad source'},
   {state:'pending_pr',effective:false,branch:'maintenance',prUrl:'https://github.com/sample/other/pull/1'},
  ]){
   configResponse=response
   await authorize()
   await act(async()=>input(app.host.querySelector('#topic-config-topic'),'retained-draft'))
   const before=writes
   await act(async()=>buttonWith(app.host,'保存设置').click());await flush()
   assert.equal(writes,before+1)
   assert.equal(app.host.querySelector('a[href^="https://github.com/sample/other/"]'),null)
   assert.equal(app.host.querySelector('#topic-config-topic'),null)
   assert.equal(app.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
   await authorize();assert.match(app.host.textContent,/来源无法确认/)
   assert.match(app.host.querySelector('#topic-config-topic').value,/retained-draft/)
   assert.deepEqual(readWriteCheck(scope),{state:'pending'})
   await act(async()=>buttonWith(app.host,'我已在 GitHub 核查，允许再次提交').click());await flush()
   assert.equal(writes,before+1)
  }
 }finally{await app?.close()}
})

test('write-check rejects malformed data, wrong source and other actor/target/operation records',async()=>{
 const {writeCheckKey,beginWriteCheck,readWriteCheck,putWriteCheck,clearWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:42,owner:'sample',repo:'repo',issue:1,kind:'comment'}
 beginWriteCheck(scope)
 assert.throws(()=>beginWriteCheck(scope),/核查/)
 for(const changed of [{actor:43},{repo:'other'},{issue:2},{kind:'labour'}])
  assert.equal(readWriteCheck({...scope,...changed}),null)
 assert.throws(()=>putWriteCheck(scope,{state:'confirmed',source:'https://github.com/sample/other/issues/1#issuecomment-3'}),/核查记录/)
 assert.throws(()=>putWriteCheck(scope,{state:'confirmed',source:'https://evil.test/sample/repo/issues/1#issuecomment-3'}),/核查记录/)
 assert.deepEqual(readWriteCheck(scope),{state:'pending'})
 putWriteCheck(scope,{state:'confirmed',source:'https://github.com/sample/repo/issues/1#issuecomment-3'})
 assert.equal(readWriteCheck({...scope,owner:'SAMPLE'}).state,'confirmed')
 const key=writeCheckKey(scope)
 window.sessionStorage.setItem(key,'{"state":["pending"]}')
 assert.throws(()=>readWriteCheck(scope),/核查记录/)
 assert.throws(()=>beginWriteCheck(scope),/核查记录/)
 assert.throws(()=>clearWriteCheck(scope),/核查记录/)
})
test('Topic report cross-document lock and confirmed link use stable ID, not login',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 let actor=42,login='old-name',writes=0
 const late=deferred()
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test'),method=init.method||'GET'
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login,avatarUrl:null},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/topic-page')return Response.json({error:'read failure'},{status:503})
  if(u.pathname==='/api/topic-report'&&method==='GET')return Response.json({state:'ready',proof:'current-proof'})
  if(u.pathname==='/api/topic-report'&&method==='POST'){
   writes++;return writes===1?late.promise:Response.json({state:'created',issue:{number:17,html_url:'https://github.com/sample/repo/issues/17'}},{status:201})
  }
  throw Error('unexpected '+address)
 })
 const openApp=()=>mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
 let app=await openApp()
 const open=async()=>{await act(async()=>buttonWith(app.host,'报告问题').click());await flush()}
 const dialog=()=>app.host.querySelector('[role="dialog"]')
 try{
  await open();await act(async()=>input(dialog().querySelector('textarea'),'do not persist this body'))
  await act(async()=>formSubmit(dialog()));await flush();assert.equal(writes,1)
  await app.close();app=null;login='new-name';app=await openApp();await open()
  assert.equal(dialog().querySelector('form'),null)
  assert.match(dialog().textContent,/创建结果未知/)
  assert.doesNotMatch(dialog().textContent,/do not persist this body/)
  await act(async()=>buttonWith(dialog(),'我已在 GitHub 核查，允许再次提交').click());await flush()
  assert.equal(writes,1);assert.ok(dialog().querySelector('form'))
  await act(async()=>formSubmit(dialog()));await flush();assert.equal(writes,2)
  await app.close();app=null;app=await openApp()
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/issues/17"]'))
  await app.close();app=null;actor=43;app=await openApp()
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/issues/17"]'),null)
  await open();assert.ok(dialog().querySelector('form'));assert.equal(writes,2)
 }finally{await app?.close();late.resolve(Response.json({error:'late'},{status:503}))}
})

test('L01 BFCache restoration invalidates stale Issue actor and preserves scoped reconciliation',async()=>{
 const pending=deferred(),fresh=deferred()
 let actor=1,verifyWait=null
 const svc=issueService({authorized:true,userId:()=>actor,verify:async()=>{if(verifyWait)await verifyWait.promise},
  postComment:async()=>actor===1?pending.promise:{id:78}})
 const app=await issueMount(svc)
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:1,owner:'sample',repo:'repo',issue:1,kind:'comment'}
 try{
  await act(async()=>input(replyArea(app),'old actor draft'))
  await act(async()=>replySend(app).click());await flush()
  assert.equal(svc.writes.length,1)
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pagehide',{persisted:true})))
  actor=2;verifyWait=fresh
  await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})));await flush()
  assert.equal(replyArea(app),null)
  assert.ok(svc.writes[0].signal.aborted)
  assert.equal(app.location().pathname,'/sample/repo/issues/1')
  await act(async()=>pending.resolve({id:77}));await flush()
  assert.equal(replyArea(app),null)
  assert.equal(svc.writes.length,1)
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  await act(async()=>fresh.resolve());await flush()
  assert.equal(replyArea(app).value,'')
  await act(async()=>input(replyArea(app),'new actor draft'))
  await act(async()=>replySend(app).click());await flush()
  assert.equal(svc.writes.length,2)
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  assert.deepEqual(readWriteCheck({...scope,actor:2}),{state:'confirmed',source:'https://github.com/sample/repo/issues/1#issuecomment-78'})
 }finally{fresh.resolve();pending.resolve({id:77});await app.close()}
})

test('Venture original-operation no-number check preserves lock until independent manual release',async()=>{
 const snapshot={...configSnapshot(),state:'config_missing',fileSha:null,configText:null,config:undefined,plan:null,capability:{...configSnapshot().capability,canInitialize:true}}
 const operation='c48c4b68-3376-4fda-8d8c-d20b1488ff8a'
 const {putWriteCheck,readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-init'}
 putWriteCheck(scope,{state:'pending',operation,defaultBranch:'main'})
 const j=await configJourney({read:entry=>Response.json({...snapshot,...(entry.query.view==='import'?{importPreview:{data:{team:[]},importId:'c'.repeat(64),source:'main'}}:{})}),write:entry=>Response.json({state:'operation_not_found',operation,outcomeUnknown:true})})
 try{
  await act(async()=>buttonWith(j.app.host,'读取开通核查资料').click());await flush()
  assert.match(j.app.host.textContent,/作为项目管理者加入团队，用户名和角色公开展示/)
  await act(async()=>buttonWith(j.app.host,'核查原初始化').click());await flush()
  assert.equal(j.posts().length,1);assert.equal(j.posts()[0].body.action,'check_initialize')
  assert.equal(j.posts()[0].body.operation,operation);assert.equal(j.posts()[0].body.issueNumber,undefined);assert.equal(j.posts()[0].body.confirmInitialMemberPublic,undefined)
  assert.deepEqual(readWriteCheck(scope),{state:'pending',operation,defaultBranch:'main'})
  const query='https://github.com/sample/repo/issues?q='+encodeURIComponent('is:issue '+operation)
  assert.ok(j.app.host.querySelector('a[href="'+query+'"]'))
  window.confirm=()=>false;await act(async()=>buttonWith(j.app.host,'人工核查后解除原操作锁').click())
  assert.ok(readWriteCheck(scope));assert.equal(j.posts().length,1)
  window.confirm=()=>true;await act(async()=>buttonWith(j.app.host,'人工核查后解除原操作锁').click());await flush()
  assert.equal(readWriteCheck(scope),null);assert.equal(j.posts().length,1)
  assert.equal(buttonWith(j.app.host,'确认开通'),undefined)
 }finally{window.confirm=()=>true;await j.app.close()}
})
test('Venture manual opening and original resume bind public member intent to the single explicit confirmation',async()=>{
 const snapshot={...configSnapshot(),state:'config_missing',fileSha:null,configText:null,config:undefined,plan:null,capability:{...configSnapshot().capability,canInitialize:true}}
 const operation='c48c4b68-3376-4fda-8d8c-d20b1488ff8a'
 const {putWriteCheck,readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-init'}
 for(const resume of [false,true]){
  window.sessionStorage.clear()
  if(resume)putWriteCheck(scope,{state:'pending',operation,defaultBranch:'main',issueNumber:22})
  const j=await configJourney({read:entry=>Response.json({...snapshot,...(entry.query.view==='import'?{importPreview:{data:{team:[]},importId:'c'.repeat(64),source:'main'}}:{})}),write:()=>Response.json({state:'confirmation_required',error:'请重新读取并确认公开',outcomeUnknown:false},{status:400})})
  try{
   await act(async()=>buttonWith(j.app.host,resume?'读取开通核查资料':'开通项目互动').click());await flush()
   const submit=()=>buttonWith(j.app.host,resume?'继续开通项目互动':'确认开通')
   let confirmations=0
   window.confirm=message=>{confirmations++;assert.match(message,/公开本人的 GitHub 用户名及项目管理者角色/);return false}
   await act(async()=>submit().click());assert.equal(j.posts().length,0)
   window.confirm=()=>{confirmations++;return true}
   await act(async()=>submit().click());await flush()
   assert.equal(confirmations,2);assert.equal(j.posts().length,1)
   const body=j.posts()[0].body;assert.equal(body.confirmInitialMemberPublic,true);assert.equal(body.action,resume?'resume_initialize':'initialize')
   assert.equal(body.issueNumber,resume?22:undefined)
   if(resume){assert.equal(body.operation,operation);assert.equal(readWriteCheck(scope).operation,operation)}
   else assert.equal(readWriteCheck(scope),null)
  }finally{window.confirm=()=>true;await j.app.close();window.sessionStorage.clear()}
 }
})
test('Venture invalid source stays read only despite capability and valid replacement text',async()=>{
 const snapshot={...configSnapshot(),state:'invalid_config',configText:'version: [',error:'invalid source',plan:null}
 const j=await configJourney({read:()=>Response.json(snapshot),write:()=>{throw Error('unexpected write')}})
 try{
  assert.equal(j.app.host.querySelector('textarea'),null);assert.equal(j.app.host.querySelector('#venture-description'),null)
  assert.ok(j.app.host.querySelector('a[href="https://github.com/sample/repo/blob/'+snapshot.headSha+'/venture.config.yaml"]'))
  assert.equal(buttonWith(j.app.host,'保存设置'),undefined)
  assert.equal(buttonWith(j.app.host,'应用频道变更'),undefined)
  assert.equal(j.posts().length,0)
 }finally{await j.app.close()}
})
test('member wrong actor success remains pending; definite 422/409 allows manual capability recheck only',async()=>{
 for(const status of [201,422,409]){
  window.sessionStorage.clear()
  const j=await memberJourney(()=>status===201?Response.json({status:'committed',url:'https://github.com/sample/repo/commit/'+'a'.repeat(40),sha:'a'.repeat(40),requestedBy:'other'},{status}):Response.json({state:'rejected',error:'controlled rejection',outcomeUnknown:false},{status}))
  try{
   await act(async()=>input(j.app.host.querySelector('input[required]'),'Alice'))
   await act(async()=>formSubmit(j.app.host));await flush()
   assert.equal(j.app.host.querySelector('form'),null)
   assert.match(j.app.host.querySelector('[aria-label="保留的成员草稿"]').textContent,/Alice/)
   assert.doesNotMatch(j.app.host.textContent,/成员资料已提交/)
   await act(async()=>buttonWith(j.app.host,'重新检查权限').click());await flush()
   assert.equal(j.posts().length,1)
   assert.equal(j.app.host.querySelector('input[required]').value,'Alice')
   assert.equal(j.app.host.querySelector('button[type="submit"]').disabled,status===201)
  }finally{await j.app.close()}
 }
})

test('Venture publication binds pending original Issue across changed feed and actor remount',async()=>{
 const Updates=(await server.ssrLoadModule('/plugins/repo-home/src/VentureUpdates.tsx')).default
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const {createRepoHomeApi}=await server.ssrLoadModule('/plugins/repo-home/src/service.ts')
 let actor=123,number=12,posts=[],state='snapshot_incomplete',admin=false,reads=0,capReads=0
 const api=createRepoConfigApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'operator'},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/repo-config'){capReads++;return Response.json({...configSnapshot(),capability:{...configSnapshot().capability,user:{id:actor,login:'operator'},canPublish:true}},{headers:installedHeaders})}
  assert.equal(u.pathname,'/api/repo-feed');posts.push(JSON.parse(init.body));throw Error('controlled lost response')
 })
 const feedApi=createRepoHomeApi(async(address,init={})=>{
  assert.equal(new URL(address,'https://local.test').pathname,'/api/repo-feed')
  assert.equal(init.method??'GET','GET');reads++
  return Response.json({state,branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),page:1,hasMore:false,items:[],issue:{number,locked:true,state:state==='closed'?'closed':'open'},url:'https://github.com/sample/repo/issues/'+number},{headers:installedHeaders})
 })
 const open=async()=>mount('/sample/repo','/:owner/:repo',Updates,{owner:'sample',repo:'repo',api,fixture:false,admin,feed:await feedApi.getFeed('sample','repo',1,new AbortController().signal),accessBlocked:false,loading:false,error:'',onReload:()=>{}})
 const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-update'}
 let app=await open()
 try{
  await flush()
  const link=number=>app.host.querySelector('a[href="https://github.com/sample/repo/issues/'+number+'"]')
  const checkIncomplete=()=>{
   assert.match(app.host.textContent,/无法完整读取运营动态/)
   assert.ok(link(number));assert.equal(link(number).target,'_blank');assert.ok(link(number).relList.contains('noopener'))
   assert.equal(app.host.querySelector('article,form'),null)
  }
  checkIncomplete();assert.equal(posts.length,0);assert.equal(capReads,0);assert.equal(reads,1)
  await app.close();admin=true;app=await open();await flush()
  checkIncomplete();assert.equal(readWriteCheck(scope),null);assert.equal(capReads,0);assert.equal(posts.length,0)
  await app.close();state='closed';app=await open();await flush()
  assert.equal(link(number),null);assert.equal(app.host.querySelector('form'),null);assert.equal(capReads,0)
  await app.close();state='ready';app=await open();await flush()
  assert.equal(link(number),null);assert.equal(reads,4)
  await act(async()=>input(app.host.querySelector('textarea'),'private draft to publish'))
  await act(async()=>formSubmit(app.host));await flush()
  assert.equal(posts.length,1);assert.equal(posts[0].issueNumber,12)
  assert.deepEqual(readWriteCheck(scope),{state:'pending',issueNumber:12,source:'https://github.com/sample/repo/issues/12'})
  assert.equal(app.host.querySelector('form'),null)
  assert.match(app.host.textContent,/暂时无法确认发布动态的结果/)
  assert.match(app.host.querySelector('[role="alert"] details:not([open])').textContent,/Venture 写入结果未知，请核查 GitHub/)
  await app.close();number=27;app=await open();await flush()
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/issues/12"]'))
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/issues/27"]'),null)
  assert.equal(app.host.querySelector('form'),null);assert.equal(posts.length,1)
  await app.close();state='snapshot_incomplete';app=await open();await flush()
  checkIncomplete();assert.ok(link(12));assert.ok(link(27));assert.equal(posts.length,1)
  assert.deepEqual(readWriteCheck(scope),{state:'pending',issueNumber:12,source:'https://github.com/sample/repo/issues/12'})
  actor=124;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  checkIncomplete();assert.equal(link(12),null);assert.equal(posts.length,1)
  await app.close();state='ready';app=await open();await flush()
  assert.equal(app.host.querySelector('a[href="https://github.com/sample/repo/issues/12"]'),null)
  assert.ok(app.host.querySelector('form'));assert.equal(app.host.querySelector('textarea').value,'')
  assert.equal(posts.length,1)
 }finally{await app.close()}
})
// Only intercept the actual five-second UI notice timers. Network/flush timers
// retain their real implementation, and stale callbacks can be exercised explicitly.
function installVentureNoticeClock(){
 const originalSet=window.setTimeout,originalClear=window.clearTimeout,entries=new Map()
 let id=-1
 window.setTimeout=(callback,delay,...args)=>{if(delay===5000){const key=id--;entries.set(key,()=>callback(...args));return key}return originalSet.call(window,callback,delay,...args)}
 window.clearTimeout=key=>{if(!entries.delete(key)&&key>=0)originalClear.call(window,key)}
 return {entries,expire:async()=>{assert.equal(entries.size,1);const [[key,callback]]=entries;entries.delete(key);await act(async()=>callback())},restore:()=>{window.setTimeout=originalSet;window.clearTimeout=originalClear}}
}

test('registered Venture edit uses original author and version, media input and comment-specific unknown lock',async()=>{
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {createRepoHomeApi}=await server.ssrLoadModule('/plugins/repo-home/src/service.ts')
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const url='https://github.com/sample/repo/issues/12',t0='2026-11-30T00:00:00Z',t1='2026-11-30T00:00:01Z',t2='2026-11-30T00:00:02Z'
 const image='![photo](https://cdn.example.test/p.png)',video='@[video](https://cdn.example.test/v.mp4)'
 const avatar='https://avatars.githubusercontent.com/u/123?v=4'
 const legacy='Legacy\r\nSecond\rThird\r\n\r\n'+image+'\r\n'
 const item=(id,authorId,body,updatedAt=t0)=>({id,body,author:'operator',...(authorId===undefined?{}:{authorId}),authorAvatarUrl:id===77?avatar:'https://evil.test/avatar.png',createdAt:t0,updatedAt,url:url+'#issuecomment-'+id})
 let actor=123,mode='stale',rows=[item(77,123,'Original\n\n'+image),item(78,999,'Other actor with same login'),item(79,123,'Independent comment'),item(80,undefined,'Unverified author'),item(81,999,legacy)],posts=[],feedReads=0,late,feedFail=false
 const calls=[]
 const request=async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  calls.push([init.method??'GET',u.pathname,u.search])
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'operator'},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/repo-config')return Response.json({...configSnapshot(),capability:{...configSnapshot().capability,user:{id:actor,login:'operator'},canPublish:true}},{headers:installedHeaders})
  assert.equal(u.pathname,'/api/repo-feed')
  if(init.method!=='POST'){feedReads++;if(feedFail)throw Error('controlled late edit readback failure');return Response.json({state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),page:1,hasMore:false,items:rows,issue:{number:12,locked:true,state:'open'},url},{headers:installedHeaders})}
  const payload=JSON.parse(init.body);posts.push(payload);assert.equal(payload.action,'edit_update');assert.equal(payload.actorId,actor);assert.equal(payload.confirmed,true)
  if(mode==='stale')return Response.json({state:'stale_preview',error:'version changed',outcomeUnknown:false},{status:409})
  if(mode==='unknown')throw Error('controlled lost edit response')
  if(mode==='late')return new Promise(resolve=>{late=resolve})
  const updated=item(payload.commentId,actor,payload.content,t2)
  rows=rows.map(x=>x.id===updated.id?updated:x)
  return Response.json({state:'edited',comment:updated})
 }
 const api=createRepoConfigApi(request),feedApi=createRepoHomeApi(request)
 const homeApi={...fixtureProjectApi,getHome:(...args)=>{calls.push('home');return fixtureProjectApi.getHome(...args)},getFeed:feedApi.getFeed,getCapability:async()=>{throw Error('member capability irrelevant')}}
 const issueApi={getSession:async()=>{calls.push('session');return true},getAppSession:async()=>{calls.push('app session');return appSession(true,actor)},verify:async(o,r)=>{calls.push('verify');return {...verifiedRepo(o,r),user:{id:actor,login:'operator'}}}}
 const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-update-edit',issue:12,commentId:77}
 const open=()=>mount('/sample/repo','/:owner/:repo',Home,{api:homeApi,issueApi,configApi:api})
 let app=await open()
 const originalConfirm=window.confirm
 const feedSection=()=>app.host.querySelector('[aria-labelledby="feed-heading"]')
 const card=id=>[...feedSection().querySelectorAll('article')].find(node=>node.textContent.includes(rows.find(item=>item.id===id).body.split(/\r\n?|\n/)[0]))
 const editor=()=>app.host.querySelector('form[aria-label="编辑动态 77"]')
 const submit=()=>act(async()=>editor().dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 const click=(root,label)=>act(async()=>buttonWith(root,label).click())
 const enterRaw=async form=>{assert.ok(!buttonWith(form,'编辑 Markdown'));await act(async()=>form.querySelector('button[aria-label="图片工具"]').click());await click(form,'编辑 Markdown');assert.equal(form.querySelector('input'),null);assert.equal(document.activeElement,form.querySelector('textarea'))}
 const clock=installVentureNoticeClock()
 // Exercise both actual registered composer forms, preserving their raw
 // stored body contract independently of the attachment presentation.
 async function exerciseMedia(form,keepRaw=false){
  const body=()=>form.querySelector('textarea'),urlField=()=>form.querySelector('input')
  const tool=kind=>form.querySelector('button[aria-label="'+kind+'工具"]')
  const attachments=()=>form.querySelector('[aria-label="已添加的媒体"]')
  const typeUrl=value=>act(async()=>input(urlField(),value))
  const openTool=kind=>act(async()=>tool(kind).click())
  const submitMedia=kind=>click(form,buttonWith(form,'替换'+kind+'链接')?'替换'+kind+'链接':'添加'+kind+'链接')
  const initialVisible=body().value
  const base='Before\n\nAfter',first='https://cdn.example.test/first.png',second='https://cdn.example.test/second.png',movie='https://cdn.example.test/one.mp4',movie2='https://cdn.example.test/two.webm'
  const mark=url=>'![图片]('+url+')',movieMark=url=>'@[video]('+url+')'
  const oldConfirm=window.confirm
  const snapshot=calls.length,oldPosts=posts.length,oldReads=feedReads
  try{
   assert.equal(initialVisible,keepRaw?'Original\n':'')
   assert.ok(!buttonWith(form,'编辑原文')&&!buttonWith(form,'编辑 Markdown')&&!buttonWith(form,'返回正文'))
   let oldBody=initialVisible
   if(keepRaw){
    await enterRaw(form);oldBody=body().value
    assert.equal(oldBody,'Original\n\n'+image)
    await click(form,'返回正文');assert.equal(body().value,initialVisible)
    await enterRaw(form)
    await act(async()=>input(body(),base))
    await click(form,'返回正文')
   }else await act(async()=>input(body(),base))
   assert.ok(!buttonWith(form,'编辑原文')&&!buttonWith(form,'编辑 Markdown')&&!buttonWith(form,'返回正文'))
   assert.equal(urlField(),null);assert.equal(attachments(),null)
   await openTool('图片');assert.equal(document.activeElement,urlField())
   await typeUrl(first)
   await openTool('图片');assert.equal(urlField(),null);assert.equal(document.activeElement,tool('图片'));assert.equal(body().value,base)
   await openTool('图片');assert.equal(urlField().value,first)
   await openTool('视频');await typeUrl(movie)
   await openTool('图片');assert.equal(urlField().value,first)
   await submitMedia('图片')
   const firstBody=base+'\n\n'+mark(first)
   assert.equal(body().value,base+'\n');assert.equal(urlField(),null);assert.match(attachments().textContent,/first\.png/);assert.ok(!buttonWith(form,'编辑 Markdown')&&!buttonWith(form,'返回正文'))
   assert.equal(document.activeElement,tool('图片'))
   // A projected text edit changes only the visible text; the raw marker and
   // its exact separator remain. Check both view round trips without writing.
   await act(async()=>input(body(),base+'\nMore\n'))
   await enterRaw(form)
   assert.equal(body().value,base+'\nMore\n\n'+mark(first))
   await click(form,'返回正文')
   assert.equal(body().value,base+'\nMore\n')
   await act(async()=>input(body(),base+'\n'))
   await enterRaw(form)
   assert.equal(body().value,firstBody)
   await click(form,'返回正文')
   await act(async()=>input(body(),'~~~\n'+base+'\n'))
   assert.equal(body().value,'~~~\n'+firstBody);assert.match(form.textContent,/请在原文中核对媒体标记/)
   await act(async()=>input(body(),firstBody))
   await click(form,'返回正文');assert.equal(body().value,base+'\n')
   await enterRaw(form)
   // Inline/mid-body media must fall back to the original, unmodified text.
   const inline='Before '+mark(first)+' after\n~~~\n'+mark(second)+'\n~~~'
   await act(async()=>input(body(),inline))
   assert.equal(body().value,inline);assert.match(form.textContent,/需要原文编辑/)
   await act(async()=>input(body(),firstBody))
   await click(form,'返回正文');assert.equal(body().value,base+'\n')
   await enterRaw(form);assert.equal(body().value,firstBody)
   await click(attachments(),'替换');await typeUrl(second)
   let confirmations=[]
   window.confirm=message=>{confirmations.push(message);return false}
   await submitMedia('图片');assert.equal(confirmations.length,1);assert.match(confirmations[0],/替换.*图片/)
   assert.equal(body().value,firstBody);assert.equal(urlField().value,second)
   window.confirm=()=>true
   await typeUrl('http://cdn.example.test/invalid.png');await submitMedia('图片')
   assert.equal(body().value,firstBody);assert.match(form.querySelector('[role="alert"]').textContent,/HTTPS/)
   await typeUrl('https://mini-tools.uk/upload?lang=zh-CN');await submitMedia('图片')
   assert.equal(body().value,firstBody);assert.match(form.querySelector('[role="alert"]').textContent,/图片直链/)
   await typeUrl(second);await submitMedia('图片')
   const secondBody=base+'\n\n'+mark(second)
   assert.equal(body().value,secondBody);assert.match(attachments().textContent,/second\.png/)
   assert.equal(urlField(),null)
   // Exact-span replacement preserves an unrelated unclosed code fence.
   const fenced=secondBody+'\n\n~~~\nexample'
   await act(async()=>input(body(),fenced))
   await click(attachments(),'替换');await typeUrl(first);await submitMedia('图片')
   assert.equal(body().value,fenced.replace(mark(second),mark(first)));assert.equal(urlField(),null)
   await openTool('图片');assert.equal(urlField().value,'');await click(form,'放弃链接')
   await act(async()=>input(body(),secondBody))
   await openTool('图片');await typeUrl(first);await submitMedia('图片')
   assert.equal(body().value,secondBody+'\n\n'+mark(first));assert.equal(attachments().querySelectorAll('button[aria-label^="移除图片 "]').length,2)
   await act(async()=>attachments().querySelector('button[aria-label="移除图片 2"]').click())
   assert.equal(body().value,secondBody+'\n\n');await act(async()=>input(body(),secondBody))
   await openTool('视频');assert.equal(urlField().value,movie)
   window.confirm=()=>false;await submitMedia('视频');assert.equal(body().value,secondBody)
   window.confirm=()=>true;await submitMedia('视频')
   const videoBody=base+'\n\n'+movieMark(movie)
   assert.equal(body().value,videoBody);assert.equal(urlField(),null);assert.match(attachments().textContent,/one\.mp4/)
   await openTool('图片');await typeUrl(first);await submitMedia('图片')
   assert.equal(body().value,videoBody);assert.match(form.querySelector('[role="alert"]').textContent,/不能同时/)
   await click(form,'放弃链接')
   await click(attachments(),'替换');await typeUrl(movie2)
   confirmations=[];window.confirm=message=>{confirmations.push(message);return false}
   await submitMedia('视频');assert.equal(confirmations.length,1);assert.match(confirmations[0],/替换.*视频/);assert.equal(body().value,videoBody)
   window.confirm=()=>true;await submitMedia('视频')
   assert.equal(body().value,base+'\n\n'+movieMark(movie2));assert.match(attachments().textContent,/two\.webm/)
   await act(async()=>attachments().querySelector('button[aria-label="移除视频"]').focus())
   await click(attachments(),'移除视频')
   assert.equal(body().value,base+'\n\n');assert.equal(attachments(),null);assert.equal(document.activeElement,tool('视频'))
   await openTool('图片');await typeUrl(first);await submitMedia('图片')
   await click(attachments(),'移除图片')
   assert.equal(body().value,base+'\n\n');assert.equal(attachments(),null);assert.equal(document.activeElement,tool('图片'))
   await openTool('视频');await typeUrl(movie2)
   await act(async()=>urlField().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
   assert.equal(urlField(),null);assert.equal(document.activeElement,tool('视频'))
   await openTool('视频');assert.equal(urlField().value,'');await click(form,'放弃链接')
   await act(async()=>input(body(),oldBody));await flush()
   if(!keepRaw)await click(form,'返回正文')
   assert.equal(calls.length,snapshot,'media draft operations must not call any business port')
   assert.equal(feedReads,oldReads);assert.equal(posts.length,oldPosts)
  }finally{window.confirm=oldConfirm}
 }
 try{
  await flush()
  const menu=id=>card(id).querySelector('button[aria-label="动态操作"]')
  const openEdit=async id=>{await act(async()=>menu(id).click());await click(card(id),'编辑动态')}
  assert.ok(card(77)&&card(79));assert.match(card(77).textContent,/Original/);assert.match(card(79).textContent,/Independent comment/)
  assert.equal(feedSection().querySelector('a[href="'+url+'"],a[href^="'+url+'#issuecomment-"]'),null)
  assert.ok(menu(77));assert.ok(menu(79));assert.equal(menu(78),null);assert.equal(menu(80),null)
  const img=card(77).querySelector('img[src="'+avatar+'"]');assert.ok(img);assert.equal(img.getAttribute('referrerpolicy'),'no-referrer')
  assert.equal(card(78).querySelector('img'),null)
  await act(async()=>img.dispatchEvent(new Event('error')));assert.equal(card(77).querySelector('img[src="'+avatar+'"]'),null)
  assert.equal(app.host.querySelector('#venture-update-content').placeholder,'分享项目进展、想法或成果…')
  const reads=feedReads
  await exerciseMedia(app.host.querySelector('#venture-update-content').closest('form'))
  await act(async()=>menu(77).click());assert.equal(menu(77).getAttribute('aria-expanded'),'true')
  assert.equal(document.activeElement,buttonWith(card(77),'编辑动态'))
  await act(async()=>document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
  assert.equal(menu(77).getAttribute('aria-expanded'),'false');assert.equal(document.activeElement,menu(77))
  await openEdit(77);assert.equal(feedReads,reads)
  const area=()=>editor().querySelector('textarea'),save=()=>editor().querySelector('button[type="submit"]')
  assert.equal(area().value,'Original\n');assert.equal(document.activeElement,area())
  await exerciseMedia(editor(),true)
  assert.equal(area().value,rows[0].body);assert.equal(app.host.querySelector('#venture-update-content').value,'')
  await act(async()=>input(area(),rows[0].body+'\n'+video));assert.equal(save().disabled,true);await submit();assert.equal(posts.length,0)
  await act(async()=>input(area(),rows[0].body))
  assert.equal(editor().querySelector('input'),null)
  const imageTool=()=>editor().querySelector('button[aria-label="图片工具"]'),videoTool=()=>editor().querySelector('button[aria-label="视频工具"]')
  await act(async()=>imageTool().click());assert.equal(imageTool().getAttribute('aria-expanded'),'true')
  assert.equal(editor().querySelector('a[href="https://mini-tools.uk/upload?lang=zh-CN"]').target,'_blank')
  assert.equal(document.activeElement,editor().querySelector('input'))
  await act(async()=>input(editor().querySelector('input'),'https://cdn.example.test/retained.png'))
  await act(async()=>videoTool().click());assert.equal(editor().querySelector('a[href="https://mini-tools.uk/upload?lang=zh-CN"]'),null)
  await act(async()=>imageTool().click());assert.equal(editor().querySelector('input').value,'https://cdn.example.test/retained.png')
  await act(async()=>editor().querySelector('input').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
  assert.equal(editor().querySelector('input'),null);assert.equal(document.activeElement,imageTool());assert.equal(area().value,rows[0].body)
  await act(async()=>videoTool().click());await act(async()=>input(editor().querySelector('input'),'https://cdn.example.test/v.mp4'))
  window.confirm=()=>false;await click(editor(),'添加视频链接');assert.equal(area().value,rows[0].body)
  window.confirm=()=>true;await click(editor(),'添加视频链接')
  const edited=area().value;assert.match(edited,/Original/);assert.ok(edited.includes(video));assert.ok(!edited.includes(image))
  assert.equal(editor().querySelector('input'),null);assert.equal(document.activeElement,videoTool())
  assert.ok(editor().querySelector('button[aria-label="移除视频"]'));assert.equal(feedReads,reads);assert.equal(posts.length,0)
  await click(editor(),'返回正文');assert.equal(area().value,'Original\n')
  await submit();await flush();await enterRaw(editor());assert.equal(posts.length,1);assert.equal(posts[0].commentId,77);assert.equal(posts[0].expectedBody,rows[0].body);assert.equal(posts[0].expectedUpdatedAt,t0);assert.equal(posts[0].content,edited);assert.equal(area().value,edited);assert.equal(readWriteCheck(scope),null)
  rows=rows.map(x=>x.id===77?item(77,123,'External version',t1):x)
  await act(async()=>app.host.querySelector('button[aria-label="重新读取动态"]').click());await flush()
  // A reload may remount the editor in its default presentation, but it must
  // preserve the exact raw draft and the stale-version gate.
  if(area().value!==edited){
   assert.equal(area().value,'Original\n')
   await enterRaw(editor())
  }
  assert.equal(area().value,edited);assert.equal(save().disabled,true)
  await click(editor(),'采用当前版本');assert.equal(area().value,edited);assert.equal(save().disabled,false)
  mode='unknown';await submit();await flush();assert.equal(posts.length,2);assert.equal(posts[1].expectedUpdatedAt,t1);assert.equal(posts[1].content,edited)
  assert.deepEqual(readWriteCheck(scope),{state:'pending',source:url+'#issuecomment-77'});assert.equal(save().disabled,true);assert.ok(card(77).querySelector('a[href="'+url+'#issuecomment-77"]'))
  await submit();assert.equal(posts.length,2)
  assert.ok(app.host.querySelector('#venture-update-content'),'publish lock is independent')
  await app.close();app=await open();await flush()
  assert.ok(buttonWith(card(77),'已核查，解除该条编辑锁'));assert.ok(menu(79));assert.equal(posts.length,2)
  await click(card(77),'已核查，解除该条编辑锁');await flush();assert.equal(readWriteCheck(scope),null);assert.equal(posts.length,2)
  await openEdit(77);await act(async()=>input(area(),'Confirmed edit\n\n'+image));mode='success';await submit();await flush()
  assert.equal(posts.length,3);assert.deepEqual(readWriteCheck(scope),{state:'confirmed',source:url+'#issuecomment-77'});assert.equal(editor(),null);assert.match(app.host.textContent,/动态已编辑/);assert.equal(feedSection().querySelector('a[href="'+url+'#issuecomment-77"]'),null)
  assert.equal(clock.entries.size,1)
  await clock.expire()
  assert.equal([...feedSection().querySelectorAll('[role="status"]')].filter(n=>n.textContent==='动态已编辑').length,0)
  assert.deepEqual(readWriteCheck(scope),{state:'confirmed',source:url+'#issuecomment-77'})
  feedFail=true;await act(async()=>app.host.querySelector('button[aria-label="重新读取动态"]').click());await flush()
  assert.ok(feedSection().querySelector('a[href="'+url+'#issuecomment-77"]'));assert.equal(posts.length,3)
  feedFail=false;await act(async()=>app.host.querySelector('button[aria-label="重新读取动态"]').click());await flush()
  assert.equal(feedSection().querySelector('a[href="'+url+'#issuecomment-77"]'),null)
  assert.equal([...feedSection().querySelectorAll('[role="status"]')].filter(n=>n.textContent==='动态已编辑').length,0)
  await openEdit(79)
  const independent=app.host.querySelector('form[aria-label="编辑动态 79"]')
  await act(async()=>input(independent.querySelector('textarea'),'actor one secret'));mode='late'
  await act(async()=>independent.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));assert.equal(posts.length,4)
  actor=999;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  await act(async()=>late(Response.json({state:'edited',comment:item(79,123,'actor one secret',t2)})));await flush()
  assert.equal(app.host.querySelector('form[aria-label="编辑动态 79"]'),null);assert.doesNotMatch(app.host.textContent,/actor one secret/)
  assert.deepEqual(readWriteCheck({...scope,commentId:79}),{state:'pending',source:url+'#issuecomment-79'});assert.equal(posts.length,4)
  assert.equal(clock.entries.size,0)
  await openEdit(81)
  const legacyForm=app.host.querySelector('form[aria-label="编辑动态 81"]'),legacyArea=legacyForm.querySelector('textarea')
  assert.equal(legacyArea.value,'Legacy\nSecond\nThird\n');assert.ok(!buttonWith(legacyForm,'编辑 Markdown'))
  await act(async()=>input(legacyArea,'Legacy revised\nSecond\nThird\n'))
  await enterRaw(legacyForm);assert.equal(legacyArea.value,legacy.replace('Legacy','Legacy revised').replace(/\r\n?/g,'\n'))
  await click(legacyForm,'返回正文')
  mode='success';await act(async()=>legacyForm.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await flush()
  assert.equal(posts.length,5);assert.equal(posts[4].expectedBody,legacy);assert.equal(posts[4].content,legacy.replace('Legacy','Legacy revised'))
  assert.equal(clock.entries.size,1)
  actor=123;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(clock.entries.size,0);assert.doesNotMatch(feedSection().textContent,/动态已编辑/);assert.equal(posts.length,5)
 }finally{window.confirm=originalConfirm;await app.close();clock.restore()}
})

test('registered home keeps confirmed publication source through failed persistence, feed reload and creation receipt revalidation',async()=>{
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {readWriteCheck,putWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 let actor=123,posts=0,creationWait=null,readFail=false
 const storedBody='confirmed text\n\n![图片](https://cdn.example.test/published.png)'
 const source='https://github.com/sample/repo/issues/12',commentUrl=source+'#issuecomment-77'
 const api=createRepoConfigApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'operator'},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/repo-config')return Response.json({...configSnapshot(),capability:{...configSnapshot().capability,user:{id:actor,login:'operator'},canPublish:true}},{headers:installedHeaders})
  assert.equal(u.pathname,'/api/repo-feed');posts++;const payload=JSON.parse(init.body)
  assert.equal(payload.content,storedBody)
  return Response.json({state:'published',comment:{id:77,body:payload.content,author:'operator',createdAt:'2026-11-30T00:00:00Z',updatedAt:'2026-11-30T00:00:00Z',url:commentUrl}})
 })
 const branchKey='labourchain:display-branch:sample/repo',previousBranch=localStorage.getItem(branchKey),branches=[]
 localStorage.removeItem(branchKey)
 putWriteCheck({actor:123,owner:'sample',repo:'repo',kind:'repository-create'},{state:'confirmed',source:'https://github.com/sample/repo',defaultBranch:'develop'})
 const creationApi={getSession:async()=>{if(creationWait)await creationWait.promise;return {id:actor,login:'operator',avatarUrl:null,installation:'installed'}}}
 const homeApi={getHome:async(o,r,branch)=>{branches.push(branch);return fixtureProjectApi.getHome(o,r)},getFeed:async()=>{if(readFail)throw Error('controlled readback failure');return {state:'ready',repositoryAccess:'installed',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),page:1,hasMore:false,items:[],issue:{number:12,locked:true,state:'open'},url:source}},getCapability:async()=>{throw Error('member capability irrelevant')}}
 const issueApi={getSession:async()=>true,getAppSession:async()=>appSession(true,actor),verify:async(o,r)=>({...verifiedRepo(o,r),user:{id:actor,login:'operator'}})}
 const app=await mount('/sample/repo','/:owner/:repo',Home,{api:homeApi,issueApi,configApi:api,creationApi})
 const proto=Object.getPrototypeOf(window.sessionStorage),original=proto.setItem,clock=installVentureNoticeClock()
 const feedSection=()=>app.host.querySelector('[aria-labelledby="feed-heading"]')
 const success=()=>[...feedSection().querySelectorAll('[role="status"]')].filter(n=>n.textContent==='动态已发布')
 const reload=async()=>{await act(async()=>app.host.querySelector('button[aria-label="重新读取动态"]').click());await flush()}
 async function fill(){
  const before=posts,form=app.host.querySelector('#venture-update-content').closest('form')
  await act(async()=>input(form.querySelector('textarea'),'confirmed text'))
  await act(async()=>form.querySelector('button[aria-label="图片工具"]').click())
  await act(async()=>input(form.querySelector('input'),'https://cdn.example.test/published.png'))
  await act(async()=>buttonWith(form,'添加图片链接').click())
  assert.equal(posts,before);assert.equal(form.querySelector('textarea').value,'confirmed text\n');assert.match(form.querySelector('[aria-label="已添加的媒体"]').textContent,/published\.png/)
  assert.ok(!buttonWith(form,'编辑 Markdown'))
 }
 try{
  await flush();assert.equal(branches.at(-1),'develop')
  await fill();await act(async()=>formSubmit(app.host));await flush()
  assert.equal(posts,1);assert.equal(success().length,1);assert.equal(clock.entries.size,1)
  const oldCallback=[...clock.entries.values()][0]
  await fill();await act(async()=>formSubmit(app.host));await flush()
  assert.equal(posts,2);assert.equal(success().length,1);assert.equal(clock.entries.size,1)
  assert.notEqual([...clock.entries.values()][0],oldCallback)
  await act(async()=>oldCallback());assert.equal(success().length,1)
  await clock.expire();assert.equal(success().length,0)
  assert.deepEqual(readWriteCheck({actor:123,owner:'sample',repo:'repo',kind:'venture-update'}),{state:'confirmed',issueNumber:12,source:commentUrl})
  readFail=true;await reload();assert.ok(app.host.querySelector('a[href="'+commentUrl+'"]'));assert.equal(posts,2)
  readFail=false;await reload();assert.equal(app.host.querySelector('a[href="'+commentUrl+'"]'),null);assert.equal(success().length,0)
  await fill();readFail=true
  let writes=0
  proto.setItem=function(...args){if(++writes===2)throw Error('storage failed');return original.apply(this,args)}
  try{await act(async()=>formSubmit(app.host));await flush()}finally{proto.setItem=original}
  assert.equal(posts,3);assert.match(app.host.textContent,/动态已发布，但核查记录保存失败/)
  assert.match(app.host.textContent,/暂时无法读取动态/)
  assert.match(app.host.querySelector('[aria-labelledby="feed-heading"] [role="alert"] details:not([open])').textContent,/controlled readback failure/)
  assert.ok(app.host.querySelector('a[href="'+commentUrl+'"]'))
  assert.deepEqual(readWriteCheck({actor:123,owner:'sample',repo:'repo',kind:'venture-update'}),{state:'pending',issueNumber:12,source})
  assert.equal(app.host.querySelector('form'),null)
  creationWait=deferred()
  await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})));await flush()
  assert.equal(branches.at(-1),'')
  await act(async()=>creationWait.resolve());creationWait=null;await flush()
  assert.equal(branches.at(-1),'develop')
  assert.ok(app.host.querySelector('a[href="'+commentUrl+'"]'),'confirmed comment remains available to the verified actor')
  assert.equal(app.host.querySelector('form'),null)
  actor=124;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(app.host.querySelector('a[href="'+commentUrl+'"]'),null)
  assert.equal(posts,3)
 }finally{creationWait?.resolve();proto.setItem=original;await app.close();clock.restore();if(previousBranch===null)localStorage.removeItem(branchKey);else localStorage.setItem(branchKey,previousBranch)}
})

test('registered publication hides actor drafts throughout delayed project revalidation',async()=>{
 localStorage.removeItem(publishKey);localStorage.removeItem(draftKey(2));localStorage.setItem(legacyPublishKey,JSON.stringify({title:'unowned title',description:'unowned secret'}))
 let actor=1,home=null,posts=0
 const projectApi={getHome:(...args)=>home?home.promise:fixtureProjectApi.getHome(...args)}
 const api={getSession:async()=>actor!==null,getAppSession:async()=>appSession(actor!==null,actor),verify:async(o,r)=>({...verifiedRepo(o,r),user:{id:actor,login:'operator'}}),createIssue:async()=>{posts++;throw Error('unexpected write')}}
 const app=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api,projectApi})
 const change=async()=>{await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})));await flush()}
 const hidden=()=>{assert.equal(app.host.querySelector('form'),null);assert.equal(app.host.querySelector('#unsaved-issue-body'),null);assert.doesNotMatch(app.host.textContent,/actor one secret|unowned secret/)}
 try{
  assert.equal(app.host.querySelector('#create-issue-body').value,'')
  await fillPublication(app,'actor one title','actor one secret')
  home=deferred();await change();hidden()
  const old=home;home=deferred();actor=null;await change();hidden()
  old.resolve(await fixtureProjectApi.getHome('sample','repo'));await flush();hidden()
  home.resolve(await fixtureProjectApi.getHome('sample','repo'));await flush();hidden()
  actor=2;home=null;await change()
  assert.equal(app.host.querySelector('#create-issue-body').value,'')
  await fillPublication(app,'actor two title','actor two secret')
  actor=1;await change()
  assert.equal(app.host.querySelector('#create-issue-body').value,'actor one secret')
  assert.equal(JSON.parse(localStorage.getItem(draftKey(2))).description,'actor two secret')
  assert.equal(JSON.parse(localStorage.getItem(legacyPublishKey)).description,'unowned secret')
  const discard=buttonWith(app.host,'删除旧本机草稿')
  const confirm=window.confirm;window.confirm=()=>false
  try{await act(async()=>discard.click());assert.ok(localStorage.getItem(legacyPublishKey))}finally{window.confirm=confirm}
  await act(async()=>discard.click());assert.equal(localStorage.getItem(legacyPublishKey),null)
  home=deferred();await change();hidden()
  home.resolve({...await fixtureProjectApi.getHome('sample','repo'),venture:{state:'config_missing'}});await flush();hidden()
  home=deferred();await change();hidden();home.reject(Error('controlled home failure'));await flush();hidden()
  home=null;await change();assert.equal(app.host.querySelector('#create-issue-body').value,'actor one secret')
  assert.equal(posts,0)
 }finally{await app.close();for(const k of [publishKey,draftKey(2),legacyPublishKey])localStorage.removeItem(k)}
})
test('registered publication locks malformed and contradictory responses and accepts only a trusted existing channel path',async()=>{
 for(const [name,reply,known] of [
  ['malformed rejection',()=>Response.json({}, {status:422}),false],
  ['contradictory existing channel',()=>Response.json({state:'channel_already_active',path:'/sample/repo/issues/41',error:'contradiction',outcomeUnknown:true},{status:409}),false],
  ['wrong target',()=>Response.json({state:'channel_already_active',path:'/other/repo/issues/41',error:'already active',outcomeUnknown:false},{status:409}),false],
  ['contradictory success',()=>Response.json({issue:{number:41,title:'ideas',html_url:'https://github.com/sample/repo/issues/41'},channel:{label:'channel:ideas',state:'associated'},outcomeUnknown:true},{status:201}),false],
  ['missing title',()=>Response.json({issue:{number:41,html_url:'https://github.com/sample/repo/issues/41'},channel:{label:'channel:ideas',state:'associated'}},{status:201}),false],
  ['valid existing channel',()=>Response.json({state:'channel_already_active',path:'/sample/repo/issues/41',error:'already active',outcomeUnknown:false},{status:409}),true]
 ]){
  window.sessionStorage.clear();localStorage.removeItem(draftKey(1,'channel:ideas'))
  const remote=publishNetwork(reply)
  let app=await remote.open('?channel=ideas')
  try{
   await fillPublication(app,'ideas',name)
   await act(async()=>{formSubmit(app.host);formSubmit(app.host)});await flush()
   assert.equal(remote.posts().length,1,name)
   assert.equal(app.host.querySelector('form'),null,name)
   if(known){assert.ok(app.host.querySelector('a[href="/sample/repo/issues/41"]'));assert.doesNotMatch(app.host.textContent,/发布结果尚未确认/)}
   else{
    assert.match(app.host.textContent,/发布结果尚未确认/,name)
    assert.equal(app.host.querySelector('a[href="/sample/repo/issues/41"]'),null)
    await app.close();app=await remote.open('?channel=ideas')
    assert.equal(app.host.querySelector('form'),null,name)
    assert.equal(app.host.querySelector('#unsaved-issue-body').value,name)
   }
   assert.equal(remote.posts().length,1,name)
  }finally{await app.close();localStorage.removeItem(draftKey(1,'channel:ideas'));window.sessionStorage.clear()}
 }
})

test('registered home aborts operational writes on session change and preserves the original check',async()=>{
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 let actor=123,homeWait=null,roleWait=null,posts=[],feedReads=0
 const pending=deferred(),source='https://github.com/sample/repo/issues/12',commentUrl=source+'#issuecomment-77'
 const configApi=createRepoConfigApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'operator'},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/repo-config')return Response.json({...configSnapshot(),capability:{...configSnapshot().capability,user:{id:actor,login:'operator'},canPublish:true}},{headers:installedHeaders})
  assert.equal(u.pathname,'/api/repo-feed');posts.push({body:JSON.parse(init.body),signal:init.signal});return pending.promise
 })
 const feed={state:'ready',repositoryAccess:'installed',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),page:1,hasMore:false,items:[],issue:{number:12,locked:true,state:'open'},url:source}
 const api={getHome:(...args)=>homeWait?homeWait.promise:fixtureProjectApi.getHome(...args),getFeed:async()=>{feedReads++;return feed},getCapability:async()=>{throw Error('member capability irrelevant')}}
 const issueApi={getSession:async()=>true,getAppSession:async()=>appSession(true,actor),verify:async(o,r)=>{if(roleWait)await roleWait.promise;return {...verifiedRepo(o,r),user:{id:actor,login:'operator'}}}}
 const app=await mount('/sample/repo','/:owner/:repo',Home,{api,issueApi,configApi})
 const change=async()=>{await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})));await flush()}
 const editor=()=>app.host.querySelector('#venture-update-content')
 const hidden=()=>{assert.equal(editor(),null);assert.doesNotMatch(app.host.textContent,/owned operational draft/)}
 try{
  await flush();await act(async()=>input(editor(),'owned operational draft'))
  await act(async()=>formSubmit(app.host));await flush();assert.equal(posts.length,1)
  const before=feedReads;homeWait=deferred();roleWait=deferred();actor=124;await change();hidden();assert.equal(feedReads,before);assert.equal(posts[0].signal.aborted,true)
  homeWait.resolve(await fixtureProjectApi.getHome('sample','repo'));homeWait=null;await flush();hidden()
  roleWait.resolve();roleWait=null;await flush();assert.equal(editor().value,'')
  pending.resolve(Response.json({state:'published',comment:{id:77,body:'owned operational draft',author:'operator',createdAt:'2026-11-30T00:00:00Z',updatedAt:'2026-11-30T00:00:00Z',url:commentUrl}}));await flush()
  assert.equal(app.host.querySelector('a[href="'+commentUrl+'"]'),null);assert.equal(posts.length,1)
  assert.equal(readWriteCheck({actor:123,owner:'sample',repo:'repo',kind:'venture-update'}).state,'pending')
  actor=123;await change();assert.equal(editor(),null);assert.match(app.host.textContent,/上次发布结果未知/);assert.equal(posts.length,1)
 }finally{await app.close()}
})
test('registered config shows exact-label conflict and locks a contradictory targeted sync receipt',async()=>{
 let snapshot={...configSnapshot(),state:'label_conflict',plan:null,error:'频道标签大小写冲突：channel:review'}
 const j=await configJourney({read:()=>Response.json(snapshot),write:()=>Response.json({state:'ready',createdLabels:['channel:other'],removedAssociations:[]})})
 try{
  assert.match(j.app.host.textContent,/大小写冲突/);assert.ok(j.app.host.querySelector('a[href="https://github.com/sample/repo/labels"]'))
  assert.equal(buttonWith(j.app.host,'启用频道 review'),undefined);assert.equal(j.posts().length,0)
  snapshot=configSnapshot()
  await act(async()=>j.app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()
  const create=buttonWith(j.app.host,'启用频道 review');assert.ok(create);assert.equal(create.disabled,false)
  await act(async()=>create.click());await flush()
  assert.equal(j.posts().length,1);assert.equal(j.posts()[0].body.channel,'channel:review');assert.equal(j.posts()[0].body.createOnly,true);assert.equal(j.posts()[0].body.confirmRemovals,false)
  assert.match(j.app.host.textContent,/核查|结果未知/)
  await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(buttonWith(j.app.host,'启用频道 review').disabled,true);assert.equal(j.posts().length,1)
 }finally{await j.app.close()}
})

test('registered fixture targeted label creation updates readback without removing associations',async()=>{
 const api=configFixture(new URLSearchParams({configCase:'changes'}))
 const signal=new AbortController().signal
 const calls=[]
 const app=await mount('/sample/repo/config/venture','/:owner/:repo/config/venture',Config,{api:{...api,sync:async(...args)=>{calls.push(args[6]);return api.sync(...args)}}})
 try{
  const create=buttonWith(app.host,'启用频道 wishlist')
  assert.ok(create&&!create.disabled)
  await act(async()=>create.click());await flush()
  assert.deepEqual(calls,['channel:wishlist'])
  assert.equal(buttonWith(app.host,'启用频道 wishlist'),undefined)
  const after=await api.get('sample','repo',signal,'venture')
  assert.equal(after.state,'sync_pending')
  assert.deepEqual(after.plan.createLabels,[])
  assert.deepEqual(after.plan.removeIssueLabels,[{number:12,labels:['channel:obsolete']}])
  assert.deepEqual(after.plan.impact,{definitions:0,issues:1,removals:1})
  assert.equal(after.plan.requiresConfirmation,true)
 }finally{await app.close()}
})

test('project home exposes actual default branch failure independently of README and only repairs local preference on explicit action',async()=>{
 const {createRepoHomeApi}=await server.ssrLoadModule('/plugins/repo-home/src/service.ts')
 const key='labourchain:display-branch:sample/branch-test',calls=[]
 localStorage.setItem(key,'feature')
 let mode='default_missing'
 const api=createRepoHomeApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test');calls.push(url)
  assert.equal(init.method||'GET','GET');assert.equal(url.pathname,'/api/repo-home')
  const branch=url.searchParams.get('branch')
  return Response.json({repository:{name:'branch-test',full_name:'sample/branch-test',description:null,html_url:'https://github.com/sample/branch-test',default_branch:'main'},branch,
   venture:mode==='default_missing'?{state:'sync_branch_missing',branch:'main',headSha:null}:mode==='failure'?{state:'error',branch:'main',status:429,retryAfter:'60'}:{state:'config_missing',branch:'main',headSha:'a'.repeat(40)},
   readme:mode==='default_missing'?{state:'ready',content:'# Existing README',path:'README.md'}:mode==='failure'?{state:'error',status:429,retryAfter:'60'}:branch==='feature'?{state:'branch_missing',status:404}:{state:'missing'},team:{state:'missing',members:[]}}, {headers:installedHeaders})
 })
 const app=await mount('/sample/branch-test','/:owner/:repo',Home,{api,issueApi:{getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('unexpected verify')}}})
 try{
  assert.match(app.host.textContent,/项目暂时无法完整显示，请联系项目管理者/);const readme=[...app.host.querySelectorAll('details')].find(d=>d.querySelector('summary').textContent==='阅读完整项目介绍');await act(async()=>{readme.open=true;readme.dispatchEvent(new Event('toggle'))});await flush();assert.match(app.host.textContent,/Existing README/)
  assert.equal(app.host.querySelector('a[href="/sample/branch-test/config"],a[href="/sample/branch-test/channels"],#team-heading'),null)
  assert.equal(buttonWith(app.host,'使用默认分支'),undefined);assert.equal(localStorage.getItem(key),'feature')
  mode='display_missing';await act(async()=>buttonWith(app.host,'重新读取').click());await flush()
  assert.match(app.host.textContent,/展示分支 feature 不存在/);assert.doesNotMatch(app.host.textContent,/项目暂时无法完整显示，请联系项目管理者/)
  assert.equal(localStorage.getItem(key),'feature')
  await act(async()=>buttonWith(app.host,'使用默认分支 main 阅读').click());await flush()
  assert.equal(localStorage.getItem(key),'main');assert.match(app.host.textContent,/暂无项目说明/)
  assert.equal(calls.at(-1).searchParams.get('branch'),'main')
  mode='failure';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  const partial=buttonWith(app.host,'重新读取')?.closest('[role="status"]');assert.ok(partial);assert.match(partial.textContent,/1\s*分钟/)
  assert.doesNotMatch(app.host.textContent,/分支 main 不存在/)
  mode='display_missing';const before=calls.length,clock=Date.now
  await act(async()=>buttonWith(app.host,'重新读取').click());await flush();assert.equal(calls.length,before,'known rate limit must stop premature read')
  assert.ok(app.host.querySelector('[role="alert"]'))
  try{const later=clock()+61000;Date.now=()=>later;await act(async()=>buttonWith(app.host,'重试').click());await flush()}finally{Date.now=clock}
  assert.equal(calls.length,before+1)
  assert.match(app.host.textContent,/暂无项目说明/)
 }finally{localStorage.removeItem(key);await app.close()}
})
test('project interaction settings explain missing actual default branch without opening initialization',async()=>{
 let snapshot={state:'sync_branch_missing',branch:'main',headSha:null,fileSha:null,configText:null,capability:{state:'error',canInitialize:false,canSaveConfig:false,canPublish:false,canCreateLabels:false,canRemoveLabels:false}}
 const j=await configJourney({read:()=>Response.json(snapshot),write:()=>{throw Error('unexpected write')}})
 try{
  assert.match(j.app.host.textContent,/项目默认分支不存在/)
  assert.ok(j.app.host.querySelector('a[href="https://github.com/sample/repo/settings"]'))
  assert.equal(buttonWith(j.app.host,'开通项目互动'),undefined)
  assert.equal(buttonWith(j.app.host,'保存设置'),undefined)
  snapshot=configSnapshot()
  await act(async()=>j.app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()
  assert.doesNotMatch(j.app.host.textContent,/项目默认分支不存在/)
  assert.deepEqual(j.posts(),[])
 }finally{await j.app.close()}
})


test('personal installation Header: fresh explicit recheck, same actor and official navigation only',async()=>{
 const SessionMenu=(await server.ssrLoadModule('/plugins/react-ui/src/SessionMenu.tsx')).default
 const official='https://github.com/apps/labourchain/installations/new'
 let state='not_installed',id=1,login='operator',url=official,reads=0
 const navigations=[]
 const request=async(path)=>{
  assert.equal(path,'/api/github-session');reads++
  return Response.json({authenticated:true,user:{id,login,avatarUrl:null},accountInstallation:{state,actionUrl:url}})
 }
 const app=await mount('/sample/repo','/:owner/:repo',SessionMenu,{request,navigateToInstallation:value=>navigations.push(value)})
 const install=()=>app.host.querySelector('button[aria-label$="重试安装状态检查"]')
 const retry=async()=>{const before=reads;await act(async()=>install().click());await flush();assert.ok(reads>before)}
 const refresh=async()=>{await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()}
 try{
  assert.match(install().textContent,/未安装APP/)
  state='installed';await retry();assert.equal(install(),null);assert.deepEqual(navigations,[])
  state='unknown';await refresh();assert.match(install().textContent,/状态待确认/)
  state='not_installed';await retry();assert.match(install().textContent,/未安装APP/);assert.deepEqual(navigations,[])
  url='https://evil.test/apps/labourchain/installations/new';await retry();assert.deepEqual(navigations,[])
  url=official;id=2;login='other';await retry();assert.deepEqual(navigations,[])
  await retry();assert.deepEqual(navigations,[official])
  state='suspended';await refresh();await retry();assert.match(install().textContent,/安装已暂停/);assert.deepEqual(navigations,[official])
 }finally{await app.close()}
})
test('personal installation Header rejects delayed recheck after session invalidation',async()=>{
 const SessionMenu=(await server.ssrLoadModule('/plugins/react-ui/src/SessionMenu.tsx')).default
 const old=deferred(),official='https://github.com/apps/labourchain/installations/new',navigations=[]
 let phase='initial'
 const response=(id,login,state)=>Response.json({authenticated:true,user:{id,login,avatarUrl:null},accountInstallation:{state,actionUrl:official}})
 const request=async()=>phase==='retry'?old.promise:phase==='switched'?response(2,'other','installed'):response(1,'operator','not_installed')
 const app=await mount('/sample/repo','/:owner/:repo',SessionMenu,{request,navigateToInstallation:value=>navigations.push(value)})
 try{
  phase='retry';await act(async()=>app.host.querySelector('button[aria-label$="重试安装状态检查"]').click())
  assert.match(app.host.textContent,/检查中/)
  phase='switched';const event=new Event('pageshow');Object.defineProperty(event,'persisted',{value:true})
  await act(async()=>window.dispatchEvent(event));await flush()
  old.resolve(response(1,'operator','not_installed'));await flush()
  assert.equal(app.host.querySelector('button[aria-expanded]').getAttribute('aria-label'),'other')
  assert.equal(app.host.querySelector('button[aria-label$="重试安装状态检查"]'),null)
  assert.deepEqual(navigations,[])
 }finally{await app.close()}
})
test('missing personal installation blocks direct Issue publication before repository capability',async()=>{
 let checks=0,posts=0,installation='not_installed'
 const api={getAppSession:async()=>({authenticated:true,actor:1,installation}),verify:async(o,r)=>{checks++;return verifiedRepo(o,r)},createIssue:async()=>{posts++;throw Error('unexpected write')}}
 const app=await mount('/sample/repo/issues/new','/:owner/:repo/issues/new',CreateIssue,{api})
 try{
  assert.match(app.host.textContent,/个人 GitHub 账号安装 APP/)
  assert.equal(app.host.querySelector('form'),null);assert.equal(checks,0);assert.equal(posts,0)
  installation='installed';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.ok(app.host.querySelector('form'));assert.ok(checks>0);assert.equal(posts,0)
 }finally{await app.close()}
})


test('stale Issue confirmation without a local session event is rejected before writing as a different actor',async()=>{
 let actor=1,businessWrites=0
 const svc=issueService({authorized:true,userId:()=>actor,enforceActor:true,postComment:async()=>{businessWrites++;return {id:99}}})
 const app=await issueMount(svc)
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:1,owner:'sample',repo:'repo',issue:1,kind:'comment'}
 try{
  await act(async()=>input(replyArea(app),'confirmed by A'))
  actor=2
  await act(async()=>replySend(app).click());await flush()
  assert.equal(svc.writes.length,1);assert.equal(businessWrites,0)
  assert.equal(readWriteCheck(scope),null);assert.equal(readWriteCheck({...scope,actor:2}),null)
  assert.doesNotMatch(app.host.textContent,/GitHub 已确认发表/)
  assert.equal(replyArea(app)?.value??'','')
 }finally{await app.close()}
})

test('Venture stored initialization remains read-only and actor scoped across installation changes',async()=>{
 const operation='c48c4b68-3376-4fda-8d8c-d20b1488ff8a'
 const {putWriteCheck,readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-init'},original={state:'pending',operation,defaultBranch:'main'}
 putWriteCheck(scope,original)
 let installation='not_installed',actor=123
 const snapshot={...configSnapshot(),state:'config_missing',fileSha:null,configText:null,config:undefined,plan:null,capability:{...configSnapshot().capability,canInitialize:true}}
 const j=await configJourney({session:()=>({authenticated:true,user:{id:actor,login:'operator'},accountInstallation:{state:installation}}),read:()=>Response.json(snapshot),write:entry=>{
  assert.deepEqual(entry.body,{action:'check_initialize',owner:'sample',repo:'repo',actorId:123,branch:'main',confirmed:true,operation,reconcileOnly:true})
  return Response.json({state:'operation_not_found',operation,outcomeUnknown:true})
 }})
 try{
  assert.equal(j.requests.length,0);assert.ok(buttonWith(j.app.host,'核查原初始化'))
  await act(async()=>buttonWith(j.app.host,'核查原初始化').click());await flush()
  assert.equal(j.posts().length,1);assert.deepEqual(readWriteCheck(scope),original)
  assert.equal(buttonWith(j.app.host,'人工核查后解除原操作锁'),undefined)
  assert.equal(buttonWith(j.app.host,'继续开通项目互动'),undefined)
  for(const next of ['unknown','installed']){
   installation=next;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
   assert.deepEqual(readWriteCheck(scope),original);assert.equal(j.posts().length,1)
  }
  actor=124;installation='not_installed';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.doesNotMatch(j.app.host.textContent,new RegExp(operation));assert.equal(buttonWith(j.app.host,'核查原初始化'),undefined)
  assert.deepEqual(readWriteCheck(scope),original);assert.equal(j.posts().length,1)
 }finally{await j.app.close()}
})

test('Venture bound initialization recovery checks ready config without repeating initialization and requires explicit release',async()=>{
 const operation='c48c4b68-3376-4fda-8d8c-d20b1488ff8a'
 const {putWriteCheck,readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-init'},original={state:'pending',operation,defaultBranch:'main',repositoryId:10,issueNumber:22,source:'https://github.com/sample/repo/issues/22'}
 putWriteCheck(scope,original)
 let repositoryId=11
 const j=await configJourney({read:()=>Response.json({...configSnapshot(),repositoryId}),write:entry=>{
  assert.deepEqual(entry.body,{action:'check_initialize',owner:'sample',repo:'repo',actorId:123,branch:'main',confirmed:true,operation,reconcileOnly:true,expectedRepoId:10})
  return Response.json({state:'operation_ready',operation,repositoryId:10,issueNumber:22,issueUrl:original.source,outcomeUnknown:true})
 }})
 const confirm=window.confirm
 try{
  assert.equal(buttonWith(j.app.host,'核查已开通项目的原操作'),undefined)
  assert.deepEqual(readWriteCheck(scope),original);assert.equal(j.posts().length,0)
  repositoryId=10;await act(async()=>j.app.host.querySelector('button[aria-label="重新读取当前设置"]').click());await flush()
  await act(async()=>buttonWith(j.app.host,'核查已开通项目的原操作').click());await flush()
  assert.equal(j.posts().length,1);assert.deepEqual(readWriteCheck(scope),original)
  const release=buttonWith(j.app.host,'人工核查后解除原操作锁');assert.ok(release)
  window.confirm=()=>false;await act(async()=>release.click());assert.deepEqual(readWriteCheck(scope),original)
  window.confirm=()=>true;await act(async()=>release.click());await flush()
  assert.equal(readWriteCheck(scope),null);assert.equal(j.posts().length,1)
  assert.equal(buttonWith(j.app.host,'继续开通项目互动'),undefined)
 }finally{window.confirm=confirm;await j.app.close()}
})

test('Topic report prior pending record remains visible for read-only check without obtaining proof',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {putWriteCheck,readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const scope={actor:42,owner:'sample',repo:'repo',kind:'topic-report'}
 putWriteCheck(scope,{state:'pending'})
 let actor=42,installation='not_installed',proofs=0,posts=0
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'operator',avatarUrl:null},accountInstallation:{state:installation}})
  if(u.pathname==='/api/topic-page')return Response.json({error:'controlled source failure'},{status:503})
  if(u.pathname==='/api/topic-report'&&(init.method||'GET')==='GET'){proofs++;return Response.json({state:'ready',proof:'proof'})}
  if(u.pathname==='/api/topic-report'&&init.method==='POST'){posts++;throw Error('unexpected write')}
  throw Error('Unexpected '+address)
 })
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
 const dialog=()=>app.host.querySelector('[role="dialog"]')
 try{
  for(const next of ['not_installed','unknown']){
   installation=next;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
   await act(async()=>buttonWith(app.host,'报告问题').click());await flush()
   assert.ok(dialog().querySelector('a[href="https://github.com/sample/repo/issues"]'))
   assert.equal(dialog().querySelector('form'),null);assert.equal(buttonWith(dialog(),'我已在 GitHub 核查，允许再次提交').disabled,true)
   assert.equal(proofs,0);assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  }
  installation='installed';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  await act(async()=>buttonWith(app.host,'报告问题').click());await flush()
  assert.match(dialog().textContent,/创建结果未知/);assert.equal(dialog().querySelector('form'),null)
  assert.deepEqual(readWriteCheck(scope),{state:'pending'});assert.equal(posts,0)
  actor=43;installation='not_installed';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(dialog(),null);assert.equal(buttonWith(app.host,'报告问题'),undefined);assert.deepEqual(readWriteCheck(scope),{state:'pending'})
 }finally{await app.close()}
})

test('stale Topic report page cannot acquire new proof for the different current actor',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 let actor=42,attempts=[],posts=0
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'operator',avatarUrl:null},accountInstallation:{state:'installed'}})
  if(u.pathname==='/api/topic-page')return Response.json({error:'source failure'},{status:503})
  if(u.pathname==='/api/topic-report'&&(init.method||'GET')==='GET'){
   const expected=Number(u.searchParams.get('actorId'));attempts.push(expected)
   return expected!==actor?Response.json({state:'actor_changed',error:'actor changed',outcomeUnknown:false},{status:403}):Response.json({state:'ready',proof:'fresh'})
  }
  if(u.pathname==='/api/topic-report'&&init.method==='POST'){posts++;throw Error('unexpected write')}
  throw Error('Unexpected '+address)
 })
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
 try{
  actor=43
  await act(async()=>buttonWith(app.host,'报告问题').click());await flush()
  assert.deepEqual(attempts,[42]);assert.equal(app.host.querySelector('[role="dialog"] form'),null);assert.equal(posts,0)
  for(const id of [42,43])assert.equal(readWriteCheck({actor:id,owner:'sample',repo:'repo',kind:'topic-report'}),null)
  await act(async()=>buttonWith(app.host,'报告问题').click());await flush()
  assert.deepEqual(attempts,[42,43]);assert.ok(app.host.querySelector('[role="dialog"] form'));assert.equal(posts,0)
 }finally{await app.close()}
})


test('public browser entry supports session invalidation and BFCache subscription with disposal',async()=>{
 const {subscribeSessionChanged}=await server.ssrLoadModule('/plugins/public-entries/client.ts')
 let notifications=0
 const dispose=subscribeSessionChanged(()=>notifications++)
 try{
  window.dispatchEvent(new Event('labourchain:session-change'))
  assert.equal(notifications,1)
  window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:false}))
  assert.equal(notifications,1)
  window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true}))
  assert.equal(notifications,2)
 }finally{dispose()}
 window.dispatchEvent(new Event('labourchain:session-change'))
 window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true}))
 assert.equal(notifications,2)
})

async function participationJourney(state={}){
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {readWriteCheck,putWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const target={id:77,owner:'member',repo:'project',full_name:'member/project',html_url:'https://github.com/member/project'}
 const snapshot={repository:{id:50,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',configText:'topic: labourchain',configSha:'a'.repeat(40),headSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]}
 const data=Object.assign({actor:42,installation:'installed',posts:0,lists:0,previews:0,checks:0,unknown:false,found:false,admin:false,adminReads:0,navigation:false,navReads:0,match:'none'},state)
 const other={id:78,owner:'member',repo:'other',full_name:'member/other',html_url:'https://github.com/member/other'}
 const targets=data.other?[target,other]:[target]
 if(data.topic)snapshot.config.topic=data.topic
 const receipt={sourceId:50,topic:snapshot.config.topic,target,registered:true}
 const api=createTopicPageApi(observeHttp(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json(data.actor?{authenticated:true,user:{id:data.actor,login:'member',avatarUrl:null},accountInstallation:{state:data.installation}}:{authenticated:false})
  if(u.pathname==='/api/topic-page')return Response.json(snapshot)
  if(u.pathname==='/api/topic-config'){
   assert.equal(init.method||'GET','GET');assert.equal(Number(u.searchParams.get('actorId')),data.actor);assert.equal(u.searchParams.get('capability'),'1')
   data.adminReads++
   if(data.adminPending)return data.adminPending.promise
   if(data.admin==='limited')return Response.json({error:'limited'},{status:429,headers:{'Retry-After':'60'}})
   if(!data.admin)return Response.json({error:'denied'},{status:403})
   return Response.json({state:'ready',target:'sample/repo',branch:'main',headSha:snapshot.headSha,fileSha:snapshot.configSha,mode:'commit',canSave:true})
  }
  if(u.pathname==='/api/topic-projects'){
   if(init.method==='POST'){
    data.posts++;const body=JSON.parse(init.body);assert.equal(body.actorId,data.actor);assert.equal(body.proof,'join-proof');assert.equal(body.confirmed,true);assert.ok(targets.some(p=>p.id===body.targetId))
    const chosen=targets.find(p=>p.id===body.targetId)
    if(data.postResponse)return data.postResponse({...receipt,target:chosen,state:'associated',names:['existing',receipt.topic]})
    if(data.unknown)return Response.json({error:'lost response',outcomeUnknown:true},{status:502})
    return Response.json({...receipt,target:chosen,state:'associated',names:['existing',receipt.topic]})
   }
   const view=u.searchParams.get('view')
   if(view==='cover')return Response.json({repositoryId:Number(u.searchParams.get('repositoryId')),full_name:u.searchParams.get('owner')+'/'+u.searchParams.get('repo'),cover_url:null})
   if(view){assert.equal(Number(u.searchParams.get('actorId')),data.actor)}
   if(view==='participation_my_project'){data.navReads++;assert.equal(u.searchParams.get('sourceHead'),snapshot.headSha);assert.equal(u.searchParams.get('expectedTopic'),snapshot.config.topic);assert.equal(u.searchParams.get('sourceId'),'50');const body={state:'my_project',actorId:data.actor,sourceId:50,sourceHead:snapshot.headSha,topic:snapshot.config.topic,match:data.match,...(data.match==='unique'?{target}: {})};return data.navPending?data.navPending.promise:Response.json(data.navResponse?data.navResponse(body):body)}
   if(view==='participation_candidates'){data.lists++;return Response.json({state:'candidates',items:targets,page:1,hasNext:false,windowExhausted:false})}
   if(view==='participation_preview'){data.previews++;const chosen=targets.find(p=>p.id===Number(u.searchParams.get('targetId')));data.previewTargets?.push(chosen?.id);if(data.previewDenied)return Response.json({state:'target_authorization_required',error:'授权项目',outcomeUnknown:false,actionUrl:'https://github.com/settings/installations/123'},{status:403});return Response.json({...receipt,target:chosen,state:'ready',names:['existing'],sourceHead:snapshot.headSha,proof:'join-proof'})}
   if(view==='participation_check'){data.checks++;if(data.checkFailure)return Response.json({state:data.checkFailure,error:'原操作无法核验',outcomeUnknown:false},{status:data.checkFailure==='source_changed'?409:403});return Response.json({...receipt,state:data.checkAbsent?'not_found':'already_associated',names:data.checkAbsent?['existing']:['existing',receipt.topic]})}
   const items=data.found?[{...target,name:'project',description:'visible',stargazers_count:0,language:null}]:[]
   return Response.json({page:1,offset:0,perPage:100,totalCount:items.length,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items})
  }
  throw Error('Unexpected '+address)
 }))
 // The existing mutation tests explicitly inject the legacy port; the production
 // navigation test below uses the unmodified real service including myProject.
 const activeApi=data.navigation?api:{...api,participation:{...api.participation,myProject:undefined}}
 const mountTopic=()=>mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api:activeApi})
 let app=await mountTopic()
 const scope={actor:42,owner:'sample',repo:'repo',kind:'topic-participation',fixture:false,sourceId:50,targetId:77,topic:'labourchain',targetOwner:'member',targetRepo:'project'}
 const click=async label=>{const b=buttonWith(app.host,label);assert.ok(b,label);await act(async()=>b.click());await flush()}
 const select=async(index=0)=>{const radio=app.host.querySelectorAll('input[name="participation-project"]')[index];assert.ok(radio);await act(async()=>radio.click());await click('下一步')}
 const session=async()=>{await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()}
 return {get app(){return app},data,scope,readWriteCheck,putWriteCheck,click,select,session,remount:async()=>{await app.close();app=await mountTopic();await flush()},dialog:()=>app.host.querySelector('[role="dialog"]')}
}


test('Topic my project navigates only with a current unique binding and preserves original recovery',async()=>{
 const j=await participationJourney({navigation:true,actor:null,other:true,previewTargets:[]})
 try{
  const link=()=>Array.from(j.app.host.querySelectorAll('a')).find(a=>a.textContent==='我的项目')
  const old=()=>buttonWith(j.app.host,'添加已有项目')
  assert.equal(j.data.navReads,0);assert.equal(link(),undefined);assert.equal(old(),undefined)
  j.data.actor=42;j.data.match='unique';await j.session()
  const create=()=>Array.from(j.app.host.querySelectorAll('a')).find(a=>a.textContent==='创建项目')
  assert.equal(link()?.getAttribute('href'),'/member/project');assert.equal(old(),undefined);assert.equal(create(),undefined);assert.equal(j.data.lists,0)
  for(const match of ['none','multiple','unconfirmed']){
   j.data.match=match;await j.session();assert.equal(link(),undefined);assert.equal(!!create(),match==='none')
  }
  j.data.match='unique';j.data.navResponse=body=>({...body,sourceId:51});await j.session();assert.equal(link(),undefined)
  j.data.navResponse=null;j.data.navPending=deferred();await j.session()
  const pending=j.data.navPending;j.data.navPending=null;j.data.actor=null;await j.session()
  pending.resolve(Response.json({state:'my_project',actorId:42,sourceId:50,sourceHead:'b'.repeat(40),topic:'labourchain',match:'unique',target:{id:77,owner:'member',repo:'project',full_name:'member/project',html_url:'https://github.com/member/project'}}))
  await flush();assert.equal(link(),undefined)
  j.putWriteCheck(j.scope,{state:'pending',source:'https://github.com/member/project',priorTopics:['existing']})
  j.data.actor=43;j.data.installation='not_installed';await j.session();assert.equal(buttonWith(j.app.host,'核查上次参与'),undefined)
  j.data.actor=42;await j.session();assert.ok(buttonWith(j.app.host,'核查上次参与'));assert.equal(link(),undefined)
  await j.click('核查上次参与');await j.click('核查原参与结果')
  assert.equal(j.data.checks,1);assert.equal(j.data.posts,0);assert.equal(j.data.lists,0);assert.equal(j.readWriteCheck(j.scope).state,'confirmed')

  // Original unknown outcome, target revoked, human check, then official authorization return.
  j.putWriteCheck(j.scope,{state:'pending',source:'https://github.com/member/project',priorTopics:['existing']})
  j.data.installation='installed';j.data.match='none';j.data.checkAbsent=true;j.data.previewDenied=true
  await j.click('关闭');await j.session()
  assert.equal(create(),undefined);await j.click('核查上次参与');await j.click('核查原参与结果')
  await j.click('已人工核查，重新确认原项目')
  const checked=j.readWriteCheck(j.scope)
  assert.equal(checked.state,'pending');assert.equal(checked.participationRetry.sourceHead,'b'.repeat(40))
  assert.equal(j.dialog().querySelector('input[name="participation-project"]'),null)
  assert.equal(j.data.previews,0);assert.equal(j.data.posts,0)
  await j.click('下一步')
  assert.ok(buttonWith(j.dialog(),'授权项目'))
  // JSDOM cannot leave the document; the real authorization handler saves the intent before navigation.
  await j.click('授权项目')
  const returnKey='labourchain:topic-participation-return:v1'
  assert.equal(JSON.parse(window.sessionStorage.getItem(returnKey)).actor,42)
  j.data.previewDenied=false;await j.remount()
  assert.ok(j.dialog());assert.equal(window.sessionStorage.getItem(returnKey),null)
  assert.match(j.dialog().textContent,/member\/project/)
  assert.equal(j.dialog().querySelector('input[name="participation-project"]'),null)
  assert.equal(j.data.previews,2);assert.equal(j.data.posts,0)
  await j.click('下一步');assert.ok(buttonWith(j.dialog(),'确认参与'));assert.equal(j.data.previews,3)

  // Closing/remounting discards the proof but preserves the original target.
  await j.click('关闭');await j.remount()
  assert.equal(j.dialog(),null);assert.deepEqual(j.readWriteCheck(j.scope),checked);assert.equal(create(),undefined)
  j.data.actor=43;await j.session();assert.equal(buttonWith(j.app.host,'核查上次参与'),undefined)
  j.data.actor=42;await j.session();await j.click('核查上次参与')
  assert.match(j.dialog().textContent,/member\/project/);assert.equal(buttonWith(j.dialog(),'确认参与'),undefined)
  await j.click('下一步');assert.equal(j.data.previews,4);assert.equal(j.data.posts,0)
  // Expired checked evidence cannot submit even with a previously obtained proof.
  j.putWriteCheck(j.scope,{...checked,participationRetry:{...checked.participationRetry,at:Date.now()-11*60*1000}})
  await j.click('确认参与');assert.equal(j.data.posts,0);assert.ok(buttonWith(j.dialog(),'核查原参与结果'))
  await j.click('核查原参与结果');await j.click('已人工核查，重新确认原项目')
  await j.click('下一步');assert.equal(j.data.posts,0);assert.deepEqual(j.data.previewTargets,[77,77,77,77,77]);assert.equal(j.data.lists,0)
  await j.click('确认参与');assert.equal(j.data.posts,1);assert.equal(j.readWriteCheck(j.scope).state,'confirmed')
  assert.equal(j.readWriteCheck({...j.scope,targetId:78,targetRepo:'other'}),null)
 }finally{await j.app.close();window.sessionStorage.clear()}
})

test('Topic participation is explicit, cancel is read-only and association is not search inclusion',async()=>{
 const j=await participationJourney({actor:null})
 try{
  const gear=()=>j.app.host.querySelector('a[aria-label="活动设置"]')
  assert.equal(j.data.adminReads,0);assert.equal(gear(),null)
  assert.equal(j.data.lists,0);assert.ok(j.app.host.querySelector('a[href="/repository-create?topic=labourchain&sourceOwner=sample&sourceRepo=repo"]'));await j.click('添加已有项目')
  assert.match(j.dialog().textContent,/登录 GitHub/);assert.equal(j.data.lists,0)
  j.data.actor=42;j.data.admin=true;await j.session();assert.equal(j.data.adminReads,1);assert.equal(gear().getAttribute('href'),'/sample/repo/config/topic');await j.select()
  assert.equal(j.data.posts,0);await j.click('关闭');assert.equal(j.data.posts,0)
  await j.click('添加已有项目');await j.select();await j.click('确认参与')
  assert.equal(j.data.posts,1);assert.match(j.dialog().textContent,/已加入活动/);assert.doesNotMatch(j.dialog().textContent,/公开收录待确认|主题关联不代表已获得参赛资格/);assert.equal(buttonWith(j.dialog(),'完成'),undefined);assert.ok(j.dialog().querySelector('button[aria-label="关闭"]'));await j.click('关闭');assert.equal(j.dialog(),null)
  assert.equal(j.readWriteCheck(j.scope).state,'confirmed')
  j.data.adminPending=deferred();await j.session();assert.equal(gear(),null)
  const pending=j.data.adminPending;j.data.adminPending=null;j.data.actor=null;await j.session()
  pending.resolve(Response.json({state:'ready',target:'sample/repo',branch:'main',headSha:'b'.repeat(40),fileSha:'a'.repeat(40),mode:'commit',canSave:true}));await flush();assert.equal(gear(),null)
  j.data.actor=42;j.data.admin='limited';await j.session();assert.equal(gear(),null)
  const limited=j.data.adminReads;await j.session();assert.equal(j.data.adminReads,limited);assert.equal(gear(),null)
  assert.equal(j.data.posts,1)
 }finally{await j.app.close()}
})
test('Topic unknown participation survives closing and is checked read-only without installation only by original actor',async()=>{
 const j=await participationJourney({unknown:true})
 try{
  await j.click('添加已有项目');await j.select();await j.click('确认参与')
  assert.equal(j.data.posts,1);assert.equal(j.readWriteCheck(j.scope).state,'pending')
  await j.click('关闭');j.data.actor=43;j.data.installation='not_installed';await j.session();await j.click('添加已有项目')
  assert.equal(buttonWith(j.app.host,'核查原参与结果'),undefined)
  j.data.actor=42;await j.session();assert.ok(buttonWith(j.app.host,'核查原参与结果'))
  await j.click('核查原参与结果');assert.equal(j.data.checks,1);assert.equal(j.data.posts,1)
  assert.equal(j.readWriteCheck(j.scope).state,'confirmed')
 }finally{await j.app.close()}
})
test('Topic participation return intent is consumed once and cannot automatically write',async()=>{
 const key='labourchain:topic-participation-return:v1'
 window.sessionStorage.setItem(key,JSON.stringify({path:'/topic/sample/repo',actor:42,sourceId:50,head:'b'.repeat(40),topic:'labourchain',at:Date.now()}))
 const j=await participationJourney()
 try{
  await flush();assert.ok(j.dialog());assert.equal(window.sessionStorage.getItem(key),null);assert.equal(j.data.posts,0)
  await j.click('关闭');await j.session();assert.equal(j.dialog(),null);assert.equal(j.data.posts,0)
 }finally{await j.app.close()}
})

test('participation malformed browser responses keep pending and prevent same operation replay',async()=>{
 for(const postResponse of [
  receipt=>Response.json({...receipt,state:['associated']}),
  ()=>Response.json({outcomeUnknown:false},{status:502}),
  ()=>Response.json({state:'unknown',error:'contradictory',outcomeUnknown:false},{status:502})
 ]){
  const j=await participationJourney({postResponse})
  try{
   await j.click('添加已有项目');await j.select();await j.click('确认参与')
   assert.equal(j.readWriteCheck(j.scope).state,'pending')
   assert.equal(j.data.posts,1);assert.ok(buttonWith(j.app.host,'核查原参与结果'))
   await j.click('选择其他项目');const before=j.data.previews;await j.select()
   assert.equal(j.data.previews,before);assert.equal(buttonWith(j.app.host,'确认参与'),undefined)
   assert.equal(j.data.posts,1);assert.equal(j.readWriteCheck(j.scope).state,'pending')
  }finally{await j.app.close();window.sessionStorage.clear()}
 }
})
test('participation verified rejection allows fresh selection without leaving an unknown lock',async()=>{
 const j=await participationJourney({postResponse:()=>Response.json({state:'topics_changed',error:'主题已变化',outcomeUnknown:false},{status:409})})
 try{
  await j.click('添加已有项目');await j.select();await j.click('确认参与')
  assert.equal(j.readWriteCheck(j.scope),null);assert.equal(j.data.posts,1)
  j.data.postResponse=null;await j.select();assert.equal(j.data.posts,1)
  await j.click('确认参与');assert.equal(j.data.posts,2);assert.equal(j.readWriteCheck(j.scope).state,'confirmed')
 }finally{await j.app.close()}
})
test('participation failed original check does not block independent stable-ID target or current topic',async()=>{
 for(const changed of [false,true]){
  const j=await participationJourney({other:true,topic:changed?'new-topic':'labourchain',checkFailure:changed?'source_changed':'target_ineligible'})
  const old={...j.scope,targetRepo:'old-project-name'}
  const record={state:'pending',source:'https://github.com/member/old-project-name',priorTopics:['existing']}
  j.putWriteCheck(old,record)
  try{
   await j.click('添加已有项目');assert.ok(j.dialog().querySelector('a[href="'+record.source+'"]'))
   await j.click('核查原参与结果');assert.equal(j.data.checks,1);assert.deepEqual(j.readWriteCheck(old),record)
   await j.click('选择其他项目')
   assert.ok(j.dialog().querySelector('a[href="'+record.source+'"]'))
   if(!changed){
    await j.select();assert.ok(buttonWith(j.app.host,'核查原参与结果'));assert.equal(j.data.previews,0);assert.equal(j.data.posts,0)
    await j.click('选择其他项目')
   }
   await j.select(changed?0:1)
   assert.equal(j.data.posts,0);assert.ok(buttonWith(j.app.host,'确认参与'))
   await j.click('确认参与');assert.equal(j.data.posts,1)
   assert.deepEqual(j.readWriteCheck(old),record)
   const next={...j.scope,...(changed?{topic:'new-topic'}:{targetId:78,targetRepo:'other'})}
   assert.equal(j.readWriteCheck(next).state,'confirmed')
  }finally{await j.app.close();window.sessionStorage.clear()}
 }
})
test('participation pending inserted after preview is checked before POST even under old target name',async()=>{
 const j=await participationJourney()
 try{
  await j.click('添加已有项目');await j.select()
  const old={...j.scope,targetRepo:'previous-name'}
  const record={state:'pending',source:'https://github.com/member/previous-name',priorTopics:['existing']}
  j.putWriteCheck(old,record)
  await j.click('确认参与')
  assert.equal(j.data.posts,0);assert.deepEqual(j.readWriteCheck(old),record)
  assert.ok(buttonWith(j.app.host,'核查原参与结果'))
 }finally{await j.app.close()}
})

async function myProjectsJourney(options={},componentProps={}){
 const {MyProjectsList,createPersonalProjectsApi}=await server.ssrLoadModule('/plugins/public-entries/client.ts')
 const state={actor:42,installation:'installed',owner:'member',...options}
 const calls=[]
 const project=(id,repo,archived=false,owner=state.owner)=>({id,owner,repo,full_name:owner+'/'+repo,html_url:'https://github.com/'+owner+'/'+repo,archived})
 const payload=(actor,page,items,more=false,exhausted=false)=>({state:'personal_projects',actorId:actor,page,items,hasNext:more,windowExhausted:exhausted})
 const api=createPersonalProjectsApi(observeHttp(async(address,init={})=>{
  assert.equal(init.method??'GET','GET')
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json(state.actor?{authenticated:true,user:{id:state.actor,login:state.owner},accountInstallation:{state:state.installation}}:{authenticated:false})
  assert.equal(u.pathname,'/api/repos');assert.equal(u.searchParams.get('view'),'personal_projects')
  const actor=Number(u.searchParams.get('actorId')),page=Number(u.searchParams.get('page'))
  calls.push({actor,page,signal:init.signal});assert.equal(actor,state.actor)
  if(state.response)return state.response(actor,page,project,payload)
  return Response.json(payload(actor,page,page===1?[project(1,'alpha'),project(2,'archive',true)]:[project(1,'alpha'),project(3,'beta')],page===1))
 }))
 const app=await mount('/','/',MyProjectsList,{api,...componentProps})
 const click=async label=>{const b=buttonWith(app.host,label);assert.ok(b,label);await act(async()=>b.click());await flush()}
 const session=async()=>{await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()}
 return {app,state,calls,click,session,project,payload}
}
test('MyProjectsList hides anonymous and uses only installed account read pages, stable IDs and legitimate links',async()=>{
 const j=await myProjectsJourney({actor:null})
 try{
  assert.doesNotMatch(j.app.host.textContent,/我的项目/);assert.equal(j.calls.length,0)
  j.state.actor=42;j.state.installation='not_installed';await j.session()
  assert.match(j.app.host.textContent,/我的项目/);assert.match(j.app.host.textContent,/安装 APP/);assert.equal(j.calls.length,0)
  for(const state of ['suspended','unknown']){j.state.installation=state;await j.session();assert.equal(j.calls.length,0)}
  j.state.installation='installed';await j.session()
  assert.deepEqual(j.calls.map(x=>[x.actor,x.page]),[[42,1]])
  assert.ok(j.app.host.querySelector('a[href="/member/alpha"]'));assert.match(j.app.host.textContent,/已归档/)
  await j.click('加载更多项目')
  assert.deepEqual(j.calls.map(x=>x.page),[1,2]);assert.equal(j.app.host.querySelectorAll('a[href="/member/alpha"]').length,1)
  assert.match(j.app.host.textContent,/3 个已加载项目/)
  await act(async()=>input(j.app.host.querySelector('input[type="search"]'),'beta'));await flush()
  assert.equal(j.app.host.querySelectorAll('a').length,1);assert.ok(j.app.host.querySelector('a[href="/member/beta"]'))
  assert.equal(j.calls.length,2)
  j.state.actor=null;await j.session();assert.equal(j.app.host.querySelector('a'),null);assert.doesNotMatch(j.app.host.textContent,/我的项目/)
 }finally{await j.app.close()}
})
test('MyProjectsList clears previous actor and ignores late response on BFCache and revocation',async()=>{
 const late=deferred()
 const j=await myProjectsJourney()
 try{
  j.state.response=()=>late.promise
  await j.click('加载更多项目');const old=j.calls.at(-1);assert.equal(old.page,2)
  j.state.actor=43;j.state.owner='other';j.state.response=(actor,page,project,payload)=>Response.json(payload(actor,page,[project(7,'current')]))
  await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})));await flush()
  assert.equal(old.signal.aborted,true);assert.equal(j.app.host.querySelector('a[href="/member/alpha"]'),null)
  assert.ok(j.app.host.querySelector('a[href="/other/current"]'))
  await act(async()=>late.resolve(Response.json(j.payload(42,2,[j.project(8,'late',false,'member')]))));await flush()
  assert.doesNotMatch(j.app.host.textContent,/member\/late/);assert.ok(j.app.host.querySelector('a[href="/other/current"]'))
  j.state.installation='not_installed';await j.session();assert.equal(j.app.host.querySelector('a'),null)
  assert.equal(j.calls.length,3)
 }finally{await j.app.close()}
})
test('MyProjectsList preserves partial same-generation reads, but not invalidated authorization',async()=>{
 const j=await myProjectsJourney()
 try{
  j.state.response=()=>Response.json({state:'rate_limited',error:'受控限流'},{status:429,headers:{'Retry-After':'8'}})
  await j.click('加载更多项目');assert.ok(j.app.host.querySelector('a[href="/member/alpha"]'));const feedback=j.app.host.querySelector('[role="alert"]');assert.ok(feedback);assert.match(feedback.textContent,/8\s*秒/);assert.match(feedback.textContent,/不完整/)
  j.state.response=()=>Response.json({state:'account_installation_required',error:'安装已撤销'},{status:403})
  await j.click('加载更多项目');assert.deepEqual(j.calls.map(c=>c.page),[1,2]);assert.ok(j.app.host.querySelector('a[href="/member/alpha"]'))
  const clock=Date.now;try{const later=clock()+9000;Date.now=()=>later;await j.click('加载更多项目')}finally{Date.now=clock}
  assert.equal(j.app.host.querySelector('a'),null);assert.match(j.app.host.textContent,/安装已撤销/)
  assert.deepEqual(j.calls.map(c=>c.page),[1,2,2])
  j.state.response=(actor,page,project,payload)=>Response.json(payload(actor,page,[]))
  await j.click('刷新我的项目');assert.match(j.app.host.textContent,/当前授权范围内暂无公开项目/)
  assert.deepEqual(j.calls.map(c=>c.page),[1,2,2,1])
 }finally{await j.app.close()}
})
test('MyProjectsList bounded empty pages, capped result and trusted fallback through controlled fixture',async()=>{
 const {MyProjectsList}=await server.ssrLoadModule('/plugins/public-entries/client.ts')
 const {createPersonalProjectsFixture}=await server.ssrLoadModule('/apps/playground/src/personal-projects-fixture.ts')
 const app=await mount('/','/',MyProjectsList,{api:createPersonalProjectsFixture(new URLSearchParams('projectsCase=partial')),fixture:true})
 try{
  assert.match(app.host.textContent,/当前已加载范围内暂无公开项目/)
  for(let i=2;i<=5;i++){const b=buttonWith(app.host,'加载更多项目');assert.ok(b);await act(async()=>b.click());await flush()}
  assert.match(app.host.textContent,/已达到本次读取范围/);assert.equal(buttonWith(app.host,'加载更多项目'),undefined)
 }finally{await app.close()}
 const j=await myProjectsJourney({owner:'api',response:(actor,page,project,payload)=>Response.json(payload(actor,page,[project(9,'reserved')]))})
 try{
  const link=j.app.host.querySelector('a[href="https://github.com/api/reserved"]')
  assert.ok(link)
 }finally{await j.app.close()}
})

test('MyProjectsList optional host path policy only restricts valid Public links and fails closed',async()=>{
 const cases=[
  {policy:undefined,internal:['alpha','archive'],external:[],called:[]},
  {policy:path=>path!=='/member/alpha',internal:['archive'],external:['alpha'],called:['/member/alpha','/member/archive']},
  {policy:()=>{throw Error('host path unverified')},internal:[],external:['alpha','archive'],called:['/member/alpha','/member/archive']},
  {policy:()=>undefined,internal:[],external:['alpha','archive'],called:['/member/alpha','/member/archive']},
  {policy:()=>'/member/alpha',internal:[],external:['alpha','archive'],called:['/member/alpha','/member/archive']}
 ]
 for(const {policy,internal,external,called} of cases){
  const seen=[]
  const j=await myProjectsJourney({},policy===undefined?{}:{isProjectPathAllowed:path=>{seen.push(path);return policy(path)}})
  try{
   const links=[...j.app.host.querySelectorAll('a')]
   assert.equal(links.length,2)
   assert.deepEqual(links.filter(a=>a.getAttribute('href').startsWith('/')).map(a=>a.getAttribute('href')),internal.map(name=>'/member/'+name))
   const fallback=links.filter(a=>a.getAttribute('href').startsWith('https://'))
   assert.deepEqual(fallback.map(a=>a.getAttribute('href')),external.map(name=>'https://github.com/member/'+name))
   for(const link of fallback){assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer')}
   assert.deepEqual([...new Set(seen)].sort(),[...called].sort())
   assert.match(j.app.host.textContent,/2 个已加载项目/)
   assert.deepEqual(j.calls.map(c=>[c.actor,c.page]),[[42,1]])
  }finally{await j.app.close()}
 }
 const seen=[]
 const j=await myProjectsJourney({owner:'api',response:(actor,page,project,payload)=>Response.json(payload(actor,page,[project(9,'reserved')]))},
  {isProjectPathAllowed:path=>{seen.push(path);return true}})
 try{
  assert.deepEqual(seen,[],'host predicate must never see or override an invalid Public path')
  const links=[...j.app.host.querySelectorAll('a')]
  assert.equal(links.length,1)
  assert.equal(links[0].getAttribute('href'),'https://github.com/api/reserved')
  assert.ok(links[0])
  assert.equal(links[0].target,'_blank')
  assert.equal(links[0].rel,'noopener noreferrer')
 }finally{await j.app.close()}
})

test('Profile and README saves are independent and an uncertain README remains locked to its actor',async()=>{
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {readWriteCheck}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 let actor=123,head='a'.repeat(40),profileText='version: 2\nkind: profile\ndisplay-name: Original\n',profileSha='b'.repeat(40),readme='# Original\n'
 let repositoryDescription='Existing introduction',descriptionUnknown=false
 let imagePost=null,profilePost=null,profileRead=null,interactionRead=null,coverSha=null,protectedProfile=false,filesAllowed=true,checkMatches=false
 const checks=[],posts=[],requests=[]
 const api=createRepoConfigApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test'),view=url.searchParams.get('view')
  if(url.pathname==='/api/github-session')return Response.json(sessionWire(true,actor))
  assert.equal(url.pathname,'/api/repo-config')
  requests.push([init.method||'GET',view])
  if(init.method!=='POST'){
   if(view==='profile'){
    if(profileRead)await profileRead(init.signal)
    return Response.json({state:'profile_files',actorId:actor,repositoryId:50,branch:'main',headSha:head,protectedBranch:protectedProfile,canSaveProfile:filesAllowed||protectedProfile,canSaveFiles:filesAllowed&&!protectedProfile,repositoryDescription,canSaveDescription:true,config:{state:'ready',sha:profileSha,text:profileText,documentState:profileText.includes('kind: profile')?'profile_only':'ready'},readme:{state:'ready',sha:'e'.repeat(40),text:readme},images:Object.fromEntries(['cover.jpg','cover.webp','banner.jpg','banner.webp'].map(path=>[path,path==='cover.jpg'&&coverSha?{state:'ready',sha:coverSha,...(url.searchParams.get('recoverCover')===path?{recoverable:true}:{})}:{state:'missing',sha:null}]))},{headers:installedHeaders})
   }
   if(view==='profile_check'){
    checks.push(Object.fromEntries(url.searchParams))
    return Response.json({state:'file_check',actorId:actor,repositoryId:50,path:url.searchParams.get('path'),headSha:head,currentMatches:checkMatches},{headers:installedHeaders})
   }
   if(interactionRead)await interactionRead(init.signal)
   return Response.json({state:profileText.includes('kind: profile')?'profile_only':'ready',branch:'main',headSha:head,fileSha:profileSha,configText:profileText,capability:{state:'ready',user:{id:actor,login:'operator'},canInitialize:profileText.includes('kind: profile'),canSaveConfig:!profileText.includes('kind: profile')}},{headers:installedHeaders})
  }
  const body=JSON.parse(init.body);posts.push(body)
  if(body.action==='upload_profile_image'){
   assert.equal(url.searchParams.get('upload'),'profile_image')
   assert.ok(imagePost,'unexpected image POST')
   return imagePost(body,init.signal)
  }
  if(body.action==='save_description'){
   assert.equal(body.expectedDescription,repositoryDescription);repositoryDescription=body.description
   if(descriptionUnknown)throw Error('lost response')
   return Response.json({state:'description_saved',actorId:actor,repositoryId:50,description:repositoryDescription})
  }
  if(body.action==='save_profile'){
   if(profilePost)return profilePost(body,init.signal)
   profileText='version: 2\nkind: profile\ndisplay-name: '+JSON.stringify(body.profile['display-name'])+'\n'+(body.profile.cover?'cover: '+JSON.stringify(body.profile.cover)+'\n':'');head=(body.profile.cover?'8':'c').repeat(40);profileSha=(body.profile.cover?'9':'d').repeat(40)
   return Response.json({state:'file_committed',path:'venture.config.yaml',branch:'main',headSha:head,commitSha:head,fileSha:profileSha})
  }
  assert.equal(body.action,'save_readme')
  head='9'.repeat(40)
  return Response.json({state:'file_unknown',path:'README.md',branch:'main',outcomeUnknown:true,error:'response lost'})
 })
 const app=await mount('/sample/repo/config/venture?profile=1','/:owner/:repo/config/venture',Config,{api})
 const field=id=>app.host.querySelector('#'+id),button=label=>buttonWith(app.host,label)
 async function until(condition){for(let i=0;i<80&&!condition();i++)await act(async()=>{await new Promise(r=>setTimeout(r,10))});assert.ok(condition())}
 async function click(label){const el=button(label);assert.ok(el&&!el.disabled,label);await act(async()=>el.click())}
 try{
  await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
  const intro=field('profile-description'),details=field('profile-readme'),cover=field('venture-image-cover'),banner=field('venture-image-banner')
  assert.equal(intro.tagName,'INPUT');assert.ok(intro.compareDocumentPosition(cover)&Node.DOCUMENT_POSITION_FOLLOWING);assert.ok(cover.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING);assert.equal(app.host.querySelector('#venture-updates,[aria-label="高级维护"]'),null)
  assert.ok(banner.closest('details'));assert.equal(banner.closest('details').open,false);assert.equal(cover.closest('details'),null)
  assert.equal(app.host.querySelectorAll('#venture-image-cover').length,1)
  const beforePreview=requests.length
  const manual=()=>app.host.querySelector('button[aria-controls="venture-image-cover-manual"]')
  assert.equal(manual().getAttribute('aria-expanded'),'false');assert.ok(cover.closest('[hidden]'))
  assert.ok(app.host.querySelector('#profile-image-pick-cover'))
  assert.equal(app.host.querySelector('img[alt*="预览"]'),null)
  await act(async()=>manual().click());assert.equal(manual().getAttribute('aria-expanded'),'true')
  assert.equal(cover.closest('[hidden]'),null)
  await act(async()=>input(cover,'https://cdn.example.test/portrait'))
  assert.equal(app.host.querySelector('img[alt="项目封面预览"]'),null)
  await act(async()=>app.host.querySelector('button[aria-label="预览项目封面"]').click())
  await act(async()=>manual().click());assert.equal(manual().getAttribute('aria-expanded'),'false')
  assert.equal(cover.value,'https://cdn.example.test/portrait');assert.equal(posts.length,0)
  assert.equal(app.host.querySelectorAll('img[alt="项目封面预览"]').length,1)
  await act(async()=>app.host.querySelector('img[alt="项目封面预览"]').dispatchEvent(new Event('error')))
  assert.match(app.host.textContent,/图片加载失败，仍可保存链接/);assert.equal(cover.value,'https://cdn.example.test/portrait')
  await act(async()=>manual().click());await act(async()=>input(cover,''))
  await act(async()=>manual().click());assert.equal(posts.length,0)
  const advanced=banner.closest('details')
  await act(async()=>advanced.querySelector('summary').click());assert.equal(advanced.open,true)
  await act(async()=>app.host.querySelector('button[aria-controls="venture-image-banner-manual"]').click())
  await act(async()=>input(banner,'https://cdn.example.test/banner'))
  await act(async()=>app.host.querySelector('button[aria-label="预览项目横幅"]').click())
  assert.equal(app.host.querySelectorAll('img[alt="项目横幅预览"]').length,1)
  await act(async()=>input(banner,''));await act(async()=>advanced.querySelector('summary').click());assert.equal(advanced.open,false)
  assert.equal(requests.length,beforePreview,'local image controls must not read or write the business API')
  assert.equal(intro.value,'Existing introduction');assert.equal(intro.disabled,false)
  // Control only the browser file/decode and native-dialog ports; no image bytes,
  // no real upload and no claim about image format or native browser modality.
  const fileInput=field('profile-image-file-cover'),dialog=app.host.querySelector('dialog')
  const fileRead=deferred(),oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldConfirm=window.confirm
  let reads=0
  try{
   URL.createObjectURL=()=> 'blob:https://local.test/pending-cover'
   URL.revokeObjectURL=()=>{}
   dialog.showModal=()=>dialog.setAttribute('open','')
   dialog.close=()=>dialog.removeAttribute('open')
   Object.defineProperty(fileInput,'files',{configurable:true,value:[{name:'cover.jpg',type:'image/jpeg',size:1048576,arrayBuffer:()=>{reads++;return fileRead.promise}}]})
   await act(async()=>fileInput.dispatchEvent(new Event('change',{bubbles:true})))
   const local=app.host.querySelector('img[alt="本地待上传图片预览"]')
   assert.ok(local);assert.equal(app.host.querySelectorAll('img[alt*="预览"]').length,1)
   assert.match(app.host.textContent,/待上传 · cover\.jpg/)
   Object.defineProperty(fileInput,'files',{configurable:true,value:[{name:'oversize.jpg',type:'image/jpeg',size:1048577,arrayBuffer:()=>{throw Error('oversize must not be read')}}]})
   await act(async()=>fileInput.dispatchEvent(new Event('change',{bubbles:true})))
   assert.match(app.host.textContent,/图片大小不超过 1 MB/);assert.equal(app.host.querySelector('img[alt="本地待上传图片预览"]'),local);assert.doesNotMatch(app.host.textContent,/待上传 · oversize\.jpg/);assert.equal(posts.length,0)
   Object.defineProperties(local,{naturalWidth:{value:32},naturalHeight:{value:32}})
   await act(async()=>local.dispatchEvent(new Event('load')))
   window.confirm=()=>false;await click('上传并保存封面');assert.equal(reads,0);assert.equal(dialog.open,false)
   window.confirm=()=>true
   const upload=button('上传并保存封面'),other=button('预览详细介绍')
   await act(async()=>{upload.click();upload.click();other.click()})
   assert.equal(reads,1);assert.equal(dialog.open,true);assert.equal(other.getAttribute('aria-expanded'),'false');assert.equal(posts.length,0)
   assert.equal(window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',cancelable:true})),false)
   assert.equal(window.dispatchEvent(new Event('beforeunload',{cancelable:true})),false)
   await act(async()=>fileRead.reject(Error('controlled file read failure')))
   await until(()=>!dialog.open&&app.host.textContent.includes('controlled file read failure'))
   assert.equal(readWriteCheck({actor:123,owner:'sample',repo:'repo',kind:'venture-cover',fixture:false}),null)
   assert.equal(posts.length,0);await click('取消选择')
   assert.equal(app.host.querySelector('img[alt="本地待上传图片预览"]'),null)
   assert.doesNotMatch(app.host.textContent,/待上传 · cover\.jpg/)
   assert.equal(requests.length,beforePreview)
  }finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;window.confirm=oldConfirm;delete fileInput.files}
  const descriptionScope={actor:123,owner:'sample',repo:'repo',kind:'venture-description',fixture:false}
  await act(async()=>input(intro,'中文项目介绍'));await click('保存项目介绍')
  await until(()=>posts.length===1&&app.host.textContent.includes('项目介绍已保存至 GitHub 仓库。')&&!field('profile-description').disabled)
  assert.equal(posts[0].action,'save_description');assert.equal(posts[0].description,'中文项目介绍');assert.equal(readWriteCheck(descriptionScope).state,'confirmed');assert.equal(head,'a'.repeat(40));assert.equal(profileText.includes('中文项目介绍'),false)
  posts.length=0
  await act(async()=>{input(field('profile-display-name'),'Edited');input(field('profile-readme'),'# Draft\n')})
  await click('保存项目资料')
  await until(()=>posts.length===1&&button('保存详细介绍')&&!button('保存详细介绍').disabled)
  assert.equal(posts[0].action,'save_profile');assert.equal(posts[0].profile['display-name'],'Edited');assert.equal(posts[0].expectedFileSha,'b'.repeat(40))
  assert.equal(readme,'# Original\n');assert.equal(field('profile-readme').value,'# Draft\n')
  // The verified own profile commit advanced the untouched README's baseline.
  // An external HEAD with the same README SHA must not do so without explicit adoption.
  head='f'.repeat(40);await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await until(()=>button('核对并采用详细介绍新版本'))
  assert.equal(field('profile-readme').value,'# Draft\n');assert.ok(button('保存详细介绍').disabled);assert.equal(posts.length,1)
  assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/blob/'+'c'.repeat(40)+'/README.md"]'))
  await click('核对并采用详细介绍新版本');await until(()=>!button('保存详细介绍').disabled)
  // Keep a different draft while an uncertain write advances HEAD again.
  await act(async()=>input(field('profile-display-name'),'Unsubmitted name'))
  await click('保存详细介绍');await until(()=>posts.length===2&&app.host.textContent.includes('写入结果待核查')&&button('核对并采用项目资料新版本'))
  assert.equal(posts[1].content,'# Draft\n');assert.equal(posts[1].expectedHeadSha,'f'.repeat(40))
  assert.ok(button('保存详细介绍').disabled);assert.ok(button('保存项目资料').disabled)
  assert.equal(field('profile-display-name').value,'Unsubmitted name');assert.equal(posts.length,2)
  const scope={actor:123,owner:'sample',repo:'repo',kind:'venture-readme',fixture:false}
  assert.equal(readWriteCheck(scope).state,'pending')
  actor=124;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
  assert.doesNotMatch(app.host.textContent,/写入结果待核查/)
  actor=123;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await until(()=>app.host.textContent.includes('写入结果待核查')&&button('保存详细介绍'))
  assert.ok(button('保存详细介绍').disabled);assert.equal(posts.length,2);assert.equal(readWriteCheck(scope).state,'pending')
  await until(()=>field('profile-description')&&!field('profile-description').disabled)
  descriptionUnknown=true;await act(async()=>input(field('profile-description'),'未知结果'))
  await click('保存项目介绍');await until(()=>app.host.textContent.includes('仓库简介写入结果未知')&&readWriteCheck(descriptionScope)?.state==='pending')
  assert.equal(posts.length,3);assert.ok(button('保存项目介绍').disabled);assert.equal(readWriteCheck(scope).state,'pending')
  await click('核查原仓库简介');await until(()=>app.host.textContent.includes('当前仓库简介与原提交内容一致。'))
  assert.equal(readWriteCheck(descriptionScope).state,'pending');assert.equal(posts.length,3)
  actor=125;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await until(()=>field('profile-description')&&!field('profile-description').disabled)
  assert.doesNotMatch(app.host.textContent,/仓库简介写入结果未知/)
  actor=123;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await until(()=>app.host.textContent.includes('仓库简介写入结果未知')&&button('保存项目介绍'))
  assert.ok(button('保存项目介绍').disabled);assert.equal(readWriteCheck(descriptionScope).state,'pending');assert.equal(posts.length,3)

  // Exercise the same registered route after a clean actor change. Only the
  // browser file/decode/dialog ports, HTTP responses and long deadline timers
  // are controlled; the bytes are ordinary text, not an image sample.
  actor=126;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
  posts.length=0
  const bytes=new TextEncoder().encode('upload lifecycle fixture, not an image')
  const expectedDigest=createHash('sha256').update(bytes).digest('hex')
  const coverScope=()=>({actor,owner:'sample',repo:'repo',kind:'venture-cover',fixture:false})
  const oldCreateURL=URL.createObjectURL,oldRevokeURL=URL.revokeObjectURL
  const oldSetTimeout=window.setTimeout,oldClearTimeout=window.clearTimeout,oldNow=Date.now
  const deadlines=new Map()
  let timerId=-1,offset=0,sequence=0
  const currentDialog=()=>app.host.querySelector('dialog')
  const coverValue=()=>field('venture-image-cover').value
  const picker=()=>field('profile-image-pick-cover')
  const heading=()=>field('venture-image-cover-heading')
  const assertPending=(expectedHead,expectedFile)=>{
   const record=readWriteCheck(coverScope())
   assert.equal(record?.state,'pending')
   assert.deepEqual(record.fileEvidence,{repositoryId:50,branch:'main',path:'cover.jpg',expectedHeadSha:expectedHead,expectedFileSha:expectedFile,digest:expectedDigest})
  }
  const validReceipt=(commit,fileSha)=>({state:'file_committed',path:'cover.jpg',branch:'main',headSha:commit,commitSha:commit,fileSha,url:'https://raw.githubusercontent.com/sample/repo/'+commit+'/cover.jpg'})
  function assertUpload(body,expectedHead,expectedFile){
   assert.equal(body.actorId,actor);assert.equal(body.expectedRepoId,50);assert.equal(body.branch,'main')
   assert.equal(body.slot,'cover');assert.equal(body.format,'jpg');assert.equal(body.expectedHeadSha,expectedHead)
   assert.equal(body.expectedFileSha,expectedFile);assert.equal(body.expectedDigest,expectedDigest)
   assert.equal(body.replace,expectedFile!==null)
   assertPending(expectedHead,expectedFile)
  }
  async function selectFile(read=async()=>bytes.buffer){
   const dialog=currentDialog(),file=field('profile-image-file-cover')
   dialog.showModal=()=>dialog.setAttribute('open','')
   dialog.close=()=>dialog.removeAttribute('open')
   Object.defineProperty(file,'files',{configurable:true,value:[{name:'cover.jpg',type:'image/jpeg',size:bytes.length,arrayBuffer:read}]})
   try{await act(async()=>file.dispatchEvent(new Event('change',{bubbles:true})))}finally{delete file.files}
   const image=app.host.querySelector('img[alt="本地待上传图片预览"]')
   assert.ok(image)
   assert.equal(app.host.querySelectorAll('img[alt*="预览"]').length,1)
   Object.defineProperties(image,{naturalWidth:{value:32},naturalHeight:{value:32}})
   await act(async()=>image.dispatchEvent(new Event('load')))
   const upload=button('上传并保存封面');assert.ok(upload&&!upload.disabled)
   upload.focus()
   return upload
  }
  async function expireDeadline(){
   assert.equal(deadlines.size,1)
   const [[id,entry]]=deadlines
   offset+=entry.delay+1;deadlines.delete(id)
   await act(async()=>entry.callback())
  }
  async function refreshFiles(){
   profileRead=null
   await click('重新读取资料文件')
   await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
  }
  try{
   URL.createObjectURL=()=> 'blob:https://local.test/lifecycle-'+(++sequence)
   URL.revokeObjectURL=()=>{}
   Date.now=()=>oldNow()+offset
   window.setTimeout=(callback,delay,...args)=>{
    if(delay>1000){const id=timerId--;deadlines.set(id,{callback:()=>callback(...args),delay});return id}
    return oldSetTimeout.call(window,callback,delay,...args)
   }
   window.clearTimeout=id=>{if(!deadlines.delete(id)&&id>=0)oldClearTimeout.call(window,id)}

   // A deadline before the POST must never create a durable write lock.
   const neverRead=deferred()
   const readTimeoutButton=await selectFile(()=>neverRead.promise)
   await act(async()=>readTimeoutButton.click())
   assert.equal(currentDialog().open,true)
   await expireDeadline()
   await until(()=>!currentDialog().open&&app.host.textContent.includes('读取图片超时'))
   assert.equal(posts.length,0);assert.equal(readWriteCheck(coverScope()),null)
   await until(()=>document.activeElement===readTimeoutButton)
   await act(async()=>neverRead.resolve(bytes.buffer))
   await flush();assert.equal(posts.length,0);assert.equal(readWriteCheck(coverScope()),null)
   await click('取消选择')

   // Both independently confirmed phases share the whole-page gate. A
   // different name draft must not be included in the cover-reference POST.
   await act(async()=>input(field('profile-display-name'),'Unsubmitted cover name'))
   const firstHead=head,firstCommit='1'.repeat(40),firstFile='2'.repeat(40)
   const post=deferred(),readback=deferred()
   let readbackStarted=0
   imagePost=(body,signal)=>{assertUpload(body,firstHead,null);assert.equal(signal.aborted,false);return post.promise}
   const upload=await selectFile(),otherSave=button('保存项目介绍')
   await act(async()=>upload.click());await until(()=>posts.length===1)
   assert.equal(currentDialog().open,true);assertPending(firstHead,null)
   head=firstCommit;coverSha=firstFile
   profileRead=async()=>{readbackStarted++;await readback.promise}
   await act(async()=>post.resolve(Response.json(validReceipt(firstCommit,firstFile))))
   await until(()=>readbackStarted>0)
   assert.equal(currentDialog().open,true);assert.equal(readWriteCheck(coverScope()).state,'confirmed')
   assert.equal(coverValue(),validReceipt(firstCommit,firstFile).url)
   assert.equal(button('保存项目资料').disabled,true)
   await act(async()=>{upload.click();otherSave.click();button('保存项目资料').click()})
   assert.equal(posts.length,1);assert.equal(currentDialog().open,true)
   const parentReady=deferred();let parentStarted=0
   interactionRead=async()=>{parentStarted++;await parentReady.promise}
   profileRead=null;await act(async()=>readback.resolve())
   await until(()=>!currentDialog().open&&parentStarted>0);assert.ok(picker().disabled)
   interactionRead=null;await act(async()=>parentReady.resolve())
   await until(()=>!currentDialog().open&&!button('保存项目资料').disabled)
   assert.equal(coverValue(),validReceipt(firstCommit,firstFile).url)
   assert.equal(profileText.includes(coverValue()),true);assert.equal(posts.length,2)
   assert.equal(posts[1].action,'save_profile');assert.equal(posts[1].expectedHeadSha,firstCommit)
   assert.equal(posts[1].profile.cover,validReceipt(firstCommit,firstFile).url)
   assert.equal(posts[1].profile['display-name'],'Edited');assert.equal(field('profile-display-name').value,'Unsubmitted cover name')
   assert.match(app.host.textContent,/封面已保存/)
   await until(()=>document.activeElement===picker())
   assert.equal(deadlines.size,0)
   await act(async()=>input(field('profile-display-name'),'Edited'))
   const firstProfileHead=head

   // A definitive rejection clears this exact write lock, leaves the
   // previous draft intact, and does not retry on release.
   imagePost=body=>{assertUpload(body,firstProfileHead,firstFile);return Response.json({state:'rejected',error:'controlled rejection',outcomeUnknown:false},{status:403})}
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('controlled rejection'))
   assert.equal(posts.length,3);assert.equal(readWriteCheck(coverScope()),null)
   assert.equal(coverValue(),validReceipt(firstCommit,firstFile).url)
   assert.equal(button('保存项目资料').disabled,true)
   await refreshFiles();await click('取消选择')

   // POST timeout retains the original evidence; even a late valid reply
   // after abort cannot fill the draft or initiate another mutation.
   const late=deferred();let postSignal
   imagePost=(body,signal)=>{assertUpload(body,firstProfileHead,firstFile);postSignal=signal;return late.promise}
   const previousValue=coverValue(),lateReceipt=validReceipt('3'.repeat(40),'4'.repeat(40))
   await selectFile();await click('上传并保存封面');await until(()=>posts.length===4)
   assertPending(firstProfileHead,firstFile);assert.equal(currentDialog().open,true)
   await expireDeadline()
   await until(()=>!currentDialog().open&&app.host.textContent.includes('图片上传超时'))
   assert.equal(postSignal.aborted,true);assertPending(firstProfileHead,firstFile)
   assert.equal(coverValue(),previousValue)
   assert.ok(button('上传并保存封面').disabled)
   await until(()=>document.activeElement===heading())
   await act(async()=>late.resolve(Response.json(lateReceipt)));await flush()
   assert.equal(coverValue(),previousValue);assert.equal(posts.length,4);assertPending(firstProfileHead,firstFile)
   const check=()=>button('核查文件结果')
   assert.ok(check()&&!check().disabled);await click('核查文件结果')
   await until(()=>app.host.textContent.includes('当前文件与原提交内容不同或不存在'))
   assert.equal(checks.length,1);assert.equal(checks[0].actorId,'126');assert.equal(checks[0].repositoryId,'50');assert.equal(checks[0].path,'cover.jpg');assert.equal(checks[0].digest,expectedDigest)
   assertPending(firstProfileHead,firstFile);assert.equal(posts.length,4)

   // A different actor can independently obtain a trustworthy file receipt.
   // Failure of the necessary readback retains the receipt and stale gate.
   const unknownScope=coverScope()
   actor=127;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
   assert.equal(readWriteCheck(unknownScope).state,'pending');assert.equal(readWriteCheck(coverScope()),null)
   const unknownReply=deferred()
   imagePost=body=>{assertUpload(body,firstProfileHead,firstFile);return unknownReply.promise}
   await selectFile();await click('上传并保存封面');await until(()=>posts.length===5)
   await act(async()=>unknownReply.resolve(Response.json({state:'file_unknown',path:'cover.jpg',branch:'main',outcomeUnknown:true,error:'controlled unknown'})))
   await until(()=>!currentDialog().open&&app.host.textContent.includes('封面：写入结果待核查'))
   assertPending(firstProfileHead,firstFile);assert.equal(coverValue(),previousValue);assert.equal(posts.length,5)
   assert.ok(button('上传并保存封面').disabled)

   actor=128;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
   const lastCommit='5'.repeat(40),lastFile='6'.repeat(40)
   imagePost=body=>{
    assertUpload(body,firstProfileHead,firstFile)
    head=lastCommit;coverSha=lastFile
    profileRead=async()=>{throw Error('controlled readback failure')}
    return Response.json(validReceipt(lastCommit,lastFile))
   }
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('文件版本或权限已变化'))
   assert.equal(posts.length,6);assert.equal(readWriteCheck(coverScope()).state,'confirmed')
   assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/commit/'+lastCommit+'"]'))
   assert.equal(coverValue(),validReceipt(lastCommit,lastFile).url)
   assert.equal(profileText.includes(coverValue()),false)
   assert.ok(button('保存项目资料').disabled);assert.equal(deadlines.size,0)

   // Re-entry under an independently checked actor sees the existing file,
   // verifies its exact bytes on explicit selection and writes only its reference.
   profileRead=null
   actor=129;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
   const existing=button('预览 cover.jpg');assert.ok(existing&&!existing.disabled)
   const readCount=requests.length
   await click('预览 cover.jpg')
   await until(()=>app.host.querySelector('img[alt="已上传封面文件预览"]'))
   assert.equal(requests.length,readCount+1,'only explicit historical validation reads the business API')
   const historical=app.host.querySelector('img[alt="已上传封面文件预览"]')
   assert.equal(historical.getAttribute('src'),validReceipt(lastCommit,lastFile).url)
   assert.ok(button('继续保存封面').disabled)
   Object.defineProperties(historical,{naturalWidth:{value:32},naturalHeight:{value:32}})
   await act(async()=>historical.dispatchEvent(new Event('load')))
   assert.equal(posts.length,6)
   await click('继续保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('封面已保存'))
   assert.equal(posts.length,7);assert.equal(posts[6].action,'save_profile')
   assert.equal(posts[6].profile.cover,validReceipt(lastCommit,lastFile).url)
   assert.equal(posts[6].expectedHeadSha,lastCommit)

   // A definitive second-stage failure retains the confirmed image and does
   // not replay either write; the existing candidate can be saved separately.
   const beforeSecond=head,savedCommit='7'.repeat(40),savedFile='a'.repeat(40)
   imagePost=body=>{assertUpload(body,beforeSecond,lastFile);head=savedCommit;coverSha=savedFile;return Response.json(validReceipt(savedCommit,savedFile))}
   profilePost=body=>{assert.equal(body.expectedHeadSha,savedCommit);return Response.json({state:'rejected',outcomeUnknown:false,error:'cover reference rejected'},{status:403})}
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('封面尚未保存'))
   assert.equal(posts.length,9);assert.equal(posts[8].action,'save_profile')
   assert.equal(readWriteCheck(coverScope()).state,'confirmed')
   assert.equal(readWriteCheck({...coverScope(),kind:'venture-config'}),null)
   profilePost=null;await refreshFiles()
   await click('预览 cover.jpg');await until(()=>app.host.querySelector('img[alt="已上传封面文件预览"]'))
   const recoveryImage=app.host.querySelector('img[alt="已上传封面文件预览"]')
   Object.defineProperties(recoveryImage,{naturalWidth:{value:32},naturalHeight:{value:32}})
   await act(async()=>recoveryImage.dispatchEvent(new Event('load')))
   await click('继续保存封面');await until(()=>!currentDialog().open&&app.host.textContent.includes('封面已保存'))
   assert.equal(posts.length,10);assert.equal(posts[9].action,'save_profile');assert.equal(posts[9].profile.cover,validReceipt(savedCommit,savedFile).url)
   assert.equal(posts.filter(p=>p.action==='upload_profile_image').length,6,'recovery does not reupload')
   assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/commit/'+savedCommit+'"]'))

   // An unchanged image is still a verified receipt; an unknown reference write retains its own lock.
   actor=131;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
   const unchangedHead=head,unchangedFile=coverSha
   imagePost=body=>{assertUpload(body,unchangedHead,unchangedFile);return Response.json({state:'file_unchanged',path:'cover.jpg',branch:'main',headSha:unchangedHead,fileSha:unchangedFile,url:validReceipt(unchangedHead,unchangedFile).url})}
   profilePost=()=>Response.json({state:'file_unknown',path:'venture.config.yaml',branch:'main',outcomeUnknown:true,error:'reference response lost'})
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&readWriteCheck({...coverScope(),kind:'venture-config'})?.state==='pending')
   assert.equal(posts.length,12);assert.equal(posts[11].action,'save_profile');assert.ok(button('保存项目资料').disabled)
   assert.equal(readWriteCheck(coverScope()),null);await flush();assert.equal(posts.length,12)
   assert.match(app.host.textContent,/图片已上传，封面引用写入结果未知/)
   assert.doesNotMatch(app.host.textContent,/封面尚未保存|封面已保存|本次封面引用尚未提交/)

   // Keep these cases on the same registered route and the same original
   // 90-second deadline/HTTP ports. Every new actor starts with independent locks.
   async function freshCoverActor(id){
    profileRead=null;profilePost=null;filesAllowed=true;protectedProfile=false
    actor=id;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
    await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
   }
   const caseSha=n=>n.toString(16).padStart(40,'0')
   function stageImage(n,after){
    const before=head,beforeFile=coverSha,configFile=profileSha,commit=caseSha(n),file=caseSha(n+1),url=validReceipt(commit,file).url
    imagePost=body=>{
     assertUpload(body,before,beforeFile);head=commit;coverSha=file;after?.()
     return Response.json(validReceipt(commit,file))
    }
    return {commit,file,url,configFile}
   }
   function configScope(){return {...coverScope(),kind:'venture-config'}}
   function assertReference(body,stage){
    assert.equal(body.action,'save_profile');assert.equal(body.actorId,actor);assert.equal(body.expectedRepoId,50)
    assert.equal(body.expectedHeadSha,stage.commit);assert.equal(body.expectedFileSha,stage.configFile)
    assert.equal(body.profile.cover,stage.url)
    const record=readWriteCheck(configScope())
    assert.equal(record?.state,'pending')
    assert.deepEqual(record.fileEvidence,{repositoryId:50,branch:'main',path:'venture.config.yaml',expectedHeadSha:stage.commit,expectedFileSha:stage.configFile,digest:body.expectedDigest})
    assert.equal(readWriteCheck(coverScope())?.state,'confirmed')
   }
   // A definitive 429 keeps the image receipt, not a config lock, and
   // preserves the retry hint. Nothing retries automatically.
   await freshCoverActor(132)
   const rateStart=posts.length,rateImage=stageImage(100)
   profilePost=body=>{
    assertReference(body,rateImage)
    return Response.json({state:'rejected',outcomeUnknown:false,error:'rate limited'},{status:429,headers:{'Retry-After':'30'}})
   }
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('本次封面尚未保存'))
   assert.equal(posts.length,rateStart+2)
   assert.equal(readWriteCheck(coverScope())?.state,'confirmed');assert.equal(readWriteCheck(configScope()),null)
   assert.match(app.host.textContent,/请在 30 秒后重试/);assert.doesNotMatch(app.host.textContent,/封面引用写入结果未知|封面已保存/)
   assert.ok(app.host.querySelector('a[href="https://github.com/sample/repo/commit/'+rateImage.commit+'"]'))
   await flush();assert.equal(posts.length,rateStart+2)

   // Stage 2 timeout: the image is already confirmed and must not be
   // reuploaded. A late valid config reply cannot change the original lock.
   await freshCoverActor(133)
   const timeoutStart=posts.length,timeoutImage=stageImage(110),lateReference=deferred()
   let referenceSignal
   profilePost=(body,signal)=>{assertReference(body,timeoutImage);referenceSignal=signal;return lateReference.promise}
   await selectFile();await click('上传并保存封面');await until(()=>posts.length===timeoutStart+2)
   assert.equal(currentDialog().open,true)
   assert.match(currentDialog().textContent,/正在保存封面/)
   const originalConfig=readWriteCheck(configScope()),originalImage=readWriteCheck(coverScope())
   await expireDeadline()
   await until(()=>!currentDialog().open&&app.host.textContent.includes('保存封面超时'))
   assert.equal(referenceSignal.aborted,true)
   assert.deepEqual(readWriteCheck(configScope()),originalConfig);assert.deepEqual(readWriteCheck(coverScope()),originalImage)
   assert.match(app.host.textContent,/图片已上传，封面引用写入结果未知/)
   assert.doesNotMatch(app.host.textContent,/封面尚未保存|封面已保存|本次封面引用尚未提交/)
   assert.ok(button('保存项目资料').disabled)
   await act(async()=>lateReference.resolve(Response.json({state:'file_committed',path:'venture.config.yaml',branch:'main',headSha:caseSha(112),commitSha:caseSha(112),fileSha:caseSha(113)})))
   await flush();assert.equal(posts.length,timeoutStart+2);assert.deepEqual(readWriteCheck(configScope()),originalConfig)
   assert.doesNotMatch(app.host.textContent,/封面已保存/)

   // Account invalidation while the first readback is in flight. The late
   // read must not carry authority into the new actor or send the second POST.
   await freshCoverActor(134)
   const switchedStart=posts.length,oldActorScope=coverScope(),firstRead=deferred()
   let firstReadStarted=0,firstReadSignal
   const switchedImage=stageImage(120,()=>{profileRead=async signal=>{firstReadStarted++;firstReadSignal=signal;await firstRead.promise}})
   await selectFile();await click('上传并保存封面');await until(()=>firstReadStarted>0)
   assert.equal(posts.length,switchedStart+1);assert.equal(readWriteCheck(oldActorScope)?.state,'confirmed')
   profileRead=null;actor=135
   await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   assert.equal(firstReadSignal.aborted,true)
   await act(async()=>firstRead.resolve())
   await until(()=>!currentDialog().open&&field('profile-display-name')&&!field('profile-display-name').disabled)
   assert.equal(posts.length,switchedStart+1);assert.equal(readWriteCheck({...oldActorScope,kind:'venture-config'}),null)
   assert.equal(readWriteCheck(configScope()),null);assert.equal(readWriteCheck(coverScope()),null)
   assert.equal(readWriteCheck(oldActorScope)?.source,'https://github.com/sample/repo/commit/'+switchedImage.commit)
   assert.doesNotMatch(app.host.textContent,/封面已保存|封面引用写入结果未知/)

   // A changed configuration/head, or loss of the write capability on
   // the first readback, must not authorize phase 2.
   for(const [id,n,change] of [
    [136,130,()=>{head=caseSha(132);profileSha=caseSha(133);profileText='version: 2\nkind: profile\ndisplay-name: External\n'}],
    [137,140,()=>{filesAllowed=false}]
   ]){
    await freshCoverActor(id)
    const start=posts.length,stage=stageImage(n,()=>{profileRead=async()=>{profileRead=null;change()}})
    profilePost=()=>{throw Error('phase 2 must not be sent')}
    await selectFile();await click('上传并保存封面')
    await until(()=>!currentDialog().open&&app.host.textContent.includes('本次封面引用尚未提交'))
    assert.equal(posts.length,start+1);assert.equal(readWriteCheck(configScope()),null)
    assert.equal(readWriteCheck(coverScope())?.source,'https://github.com/sample/repo/commit/'+stage.commit)
    assert.doesNotMatch(app.host.textContent,/封面已保存|封面引用写入结果未知/)
    await flush();assert.equal(posts.length,start+1)
   }

   // A confirmed config receipt followed by failed readback is not a
   // rejection, nor is it a confirmed current reference.
   await freshCoverActor(138)
   const confirmedStart=posts.length,confirmedImage=stageImage(150),referenceCommit=caseSha(152),referenceFile=caseSha(153)
   profilePost=body=>{
    assertReference(body,confirmedImage)
    head=referenceCommit;profileSha=referenceFile
    profileText='version: 2\nkind: profile\ndisplay-name: External\ncover: '+JSON.stringify(confirmedImage.url)+'\n'
    profileRead=async()=>{throw Error('reference readback unavailable')}
    return Response.json({state:'file_committed',path:'venture.config.yaml',branch:'main',headSha:referenceCommit,commitSha:referenceCommit,fileSha:referenceFile})
   }
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('封面引用已提交，当前生效状态尚待核验'))
   assert.equal(posts.length,confirmedStart+2)
   assert.equal(readWriteCheck(configScope())?.state,'confirmed');assert.equal(readWriteCheck(coverScope())?.state,'confirmed')
   assert.doesNotMatch(app.host.textContent,/封面尚未保存|封面已保存|封面引用写入结果未知/)

   // A protected rule appearing after first readback can return a PR for
   // a ready config. The image and PR remain separate facts.
   profileText='version: 2\nupdates: 12\nteam: []\ndisplay-name: External\n'
   await freshCoverActor(139)
   const reviewStart=posts.length,reviewImage=stageImage(160),reviewBranch='labourchain/venture-'+'c'.repeat(24),reviewUrl='https://github.com/sample/repo/pull/89'
   profilePost=body=>{
    assertReference(body,reviewImage);protectedProfile=true
    return Response.json({state:'awaiting_pr_merge',path:'venture.config.yaml',prNumber:89,prUrl:reviewUrl,branch:reviewBranch,branchUrl:'https://github.com/sample/repo/tree/'+reviewBranch,commitSha:caseSha(162),fileSha:caseSha(163)})
   }
   await selectFile();await click('上传并保存封面')
   await until(()=>!currentDialog().open&&app.host.textContent.includes('封面引用待审核合并'))
   assert.equal(posts.length,reviewStart+2);assert.equal(readWriteCheck(configScope())?.state,'pending_pr')
   assert.equal(readWriteCheck(coverScope())?.state,'confirmed')
   assert.equal(app.host.querySelectorAll('a[href="'+reviewUrl+'"]').length,1)
   assert.doesNotMatch(app.host.textContent,/封面尚未保存|封面已保存|本次封面引用尚未提交/)

   // A protected branch retains its existing PR-only profile path and
   // never exposes direct image upload. The receipt and lock render once.
   const protectedStart=posts.length
   actor=130;protectedProfile=true;profileText='version: 2\nupdates: 12\nteam: []\ndisplay-name: Original\n'
   await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>field('profile-display-name')&&!field('profile-display-name').disabled)
   assert.match(app.host.textContent,/当前分支需要审核，暂不支持直接上传图片或修改详细介绍/)
   assert.equal(field('profile-image-pick-cover'),null)
   const prUrl='https://github.com/sample/repo/pull/88',branch='labourchain/venture-'+'a'.repeat(24)
   profilePost=()=>Response.json({state:'awaiting_pr_merge',path:'venture.config.yaml',prNumber:88,prUrl,branch,branchUrl:'https://github.com/sample/repo/tree/'+branch,commitSha:'b'.repeat(40),fileSha:'c'.repeat(40)})
   await act(async()=>input(field('profile-display-name'),'Pending name'));await click('保存项目资料')
   await until(()=>app.host.textContent.includes('已提交，待合并生效'))
   assert.equal(app.host.querySelectorAll('a[href="'+prUrl+'"]').length,1)
   assert.equal(button('保存项目资料').disabled,true)
   assert.doesNotMatch(app.host.textContent,/项目资料有未保存的修改/)
   assert.equal(readWriteCheck({...coverScope(),kind:'venture-config'}).state,'pending_pr')
   await click('核查修改结果');await until(()=>app.host.textContent.includes('尚未确认生效'))
   checkMatches=true;await click('核查修改结果');await until(()=>app.host.textContent.includes('当前文件与原提交内容一致'))
   assert.equal(readWriteCheck({...coverScope(),kind:'venture-config'}).state,'pending_pr')
   assert.equal(posts.length,protectedStart+1)

   // With a different current config and unresolved prior draft, the
   // in-memory receipt cannot assert the current candidate was submitted.
   head=caseSha(170);profileSha=caseSha(171)
   profileText='version: 2\nupdates: 12\nteam: []\ndisplay-name: External change\n'
   await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>app.host.textContent.includes('当前修改待审核，合并后请重新读取'))
   assert.equal(app.host.querySelectorAll('a[href="'+prUrl+'"]').length,1)
   assert.doesNotMatch(app.host.textContent,/已提交，待合并生效/)
   assert.equal(readWriteCheck(configScope())?.state,'pending_pr')
   // Actual route re-entry discards in-memory receipt/dirty evidence, not
   // the persisted PR record. It must render exactly one status and link.
   await app.go('/unmounted');assert.equal(field('profile-display-name'),null)
   await app.go('/sample/repo/config/venture?profile=1')
   await until(()=>field('profile-display-name')&&app.host.textContent.includes('当前修改待审核，合并后请重新读取'))
   assert.equal(app.host.querySelectorAll('a[href="'+prUrl+'"]').length,1)
   assert.equal((app.host.textContent.match(/修改已提交，等待审核合并/g)||[]).length,1)
   assert.doesNotMatch(app.host.textContent,/已提交，待合并生效/)
   assert.equal(button('保存项目资料').disabled,true);assert.equal(readWriteCheck(configScope())?.state,'pending_pr')
   assert.equal(posts.length,protectedStart+1)
  }finally{
   imagePost=null;profilePost=null;profileRead=null;interactionRead=null
   URL.createObjectURL=oldCreateURL;URL.revokeObjectURL=oldRevokeURL
   window.setTimeout=oldSetTimeout;window.clearTimeout=oldClearTimeout;Date.now=oldNow
  }
 }finally{await app.close()}
})



test('Title uses verified v2 cover only after explicit banner sources and does not refetch on image error',async()=>{
 const {createRepoHomeApi}=await server.ssrLoadModule('/plugins/repo-home/src/service.ts')
 const head='a'.repeat(40),file='b'.repeat(40),cover='https://cdn.example.test/cover.jpg',banner='https://cdn.example.test/banner.jpg',event='https://cdn.example.test/event.jpg'
 const identity={repositoryId:50,fullName:'sample/repo',branch:'main',headSha:head}
 for(const [name,state,version,fields,profileFields,effective,expected] of [
  ['ready cover','ready',2,{cover},null,null,cover],
  ['explicit banner','ready',2,{banner,cover},null,null,banner],
  ['profile only','profile_only',2,{}, {cover},null,cover],
  ['legacy','ready',1,{cover:banner},null,null,banner],
  ['bad explicit banner','ready',2,{banner:'javascript:bad',cover},null,null,null],
  ['missing','ready',2,{},null,null,null],
  ['wrong identity','profile_only',2,{}, {cover,repositoryId:51},null,null],
  ['wrong version','profile_only',2,{}, {cover,headSha:'f'.repeat(40)},null,null],
  ['narrow verified','source_invalid',2,{}, {cover},null,cover],
  ['activity banner','ready',2,{cover},null,{state:'configured',source:'topic',url:event,configurationState:'ready',...identity},event],
 ]){
  const calls=[]
  const api=createRepoHomeApi(async(address,init={})=>{
   const url=new URL(address,'https://local.test');calls.push(url.pathname)
   assert.equal(init.method||'GET','GET')
   if(url.pathname==='/api/repo-feed')return Response.json({state:'ready',page:1,hasMore:false,items:[],branch:'main',headSha:head,fileSha:file,issue:{number:12,locked:true,state:'open'},url:'https://github.com/sample/repo/issues/12'},{headers:installedHeaders})
   assert.equal(url.pathname,'/api/repo-home')
   return Response.json({repository:{id:50,full_name:'sample/repo',name:'repo',description:null,html_url:'https://github.com/sample/repo',default_branch:'main'},branch:'main',
    venture:{state,branch:'main',headSha:head,fileSha:file,version,updates:12,...fields},readme:{state:'missing'},team:{state:'empty',members:[]},
    ...(profileFields?{profile:{...identity,fileSha:file,version,displayName:'Project',...profileFields}}:{}),
    ...(effective?{effectiveBanner:effective,activity:{...identity,state:'available',configSha:file}}:{})},{headers:installedHeaders})
  })
  const app=await mount('/sample/repo','/:owner/:repo',Home,{api,issueApi:{getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('unexpected verify')}}})
  try{
   await flush()
   const image=app.host.querySelector('img[alt=""][referrerpolicy="no-referrer"]')
   assert.equal(image?.getAttribute('src')??null,expected,name)
   const before=calls.length
   if(image){await act(async()=>image.dispatchEvent(new Event('error')));assert.equal(app.host.querySelector('img[alt=""][referrerpolicy="no-referrer"]'),null)}
   await flush();assert.equal(calls.length,before,name)
  }finally{await app.close()}
 }
})


test('Registered Topic Masonry packs tall covers separately, coalesces measurements and keeps source order and focus',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const snapshot={repository:{id:50,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',configText:'topic: labourchain\nwhitelist: false\n',configSha:'a'.repeat(40),headSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]}
 const project=id=>({id,name:'p'+id,owner:'member',full_name:'member/p'+id,html_url:'https://github.com/member/p'+id,description:'Project '+id,stargazers_count:0,language:null})
 const pending=deferred(),calls=[],observers=new Set(),frames=new Map()
 const oldRect=HTMLElement.prototype.getBoundingClientRect,oldObserver=globalThis.ResizeObserver,oldRaf=window.requestAnimationFrame,oldCancel=window.cancelAnimationFrame
 let width=1200,frameId=0,measurements=0,app
 const measured=new Map()
 const defaultHeight=name=>name==='p5'||name==='p6'?80:/^p(?:[789]|10|11)$/.test(name??'')?30:100
 function rect(w,h){return {x:0,y:0,left:0,top:0,right:w,bottom:h,width:w,height:h}}
 HTMLElement.prototype.getBoundingClientRect=function(){
  if(this.getAttribute('aria-label')==='Topic 项目'||this.getAttribute('aria-label')==='正在加载项目')return rect(width,parseFloat(this.style.height)||0)
  if(this.hasAttribute('data-topic-masonry-item')){
   measurements++
   const title=this.querySelector('h3')?.textContent
   const value=measured.get(title)??defaultHeight(title)
   return rect(parseFloat(this.style.width)||width,value)
  }
  return oldRect.call(this)
 }
 globalThis.ResizeObserver=class{
  constructor(callback){this.callback=callback;observers.add(this)}
  observe(){}
  disconnect(){observers.delete(this)}
 }
 window.requestAnimationFrame=fn=>{const id=++frameId;frames.set(id,fn);return id}
 window.cancelAnimationFrame=id=>frames.delete(id)
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test');assert.equal(init.method??'GET','GET');calls.push(u.pathname+u.search)
  if(u.pathname==='/api/github-session')return Response.json({authenticated:false})
  if(u.pathname==='/api/topic-page')return Response.json(snapshot)
  assert.equal(u.pathname,'/api/topic-projects')
  if(u.searchParams.get('view')==='cover'){
   const id=Number(u.searchParams.get('repositoryId'))
   if(id===5)await pending.promise
   return Response.json({repositoryId:id,full_name:'member/p'+id,cover_url:id===5||id===6?'https://cdn.example.test/p'+id+'.jpg':null})
  }
  const page=Number(u.searchParams.get('page'))
  return Response.json({page,offset:0,perPage:100,totalCount:11,hasNext:page===1,nextPage:page===1?2:null,nextOffset:page===1?0:null,windowExhausted:false,items:page===1?Array.from({length:10},(_,i)=>project(i+1)):[project(11)]})
 })
 const cards=()=>[...app.host.querySelectorAll('[role="listitem"]')]
 const list=()=>app.host.querySelector('[role="list"][aria-label="Topic 项目"]')
 const geometry=()=>cards().map(c=>({left:parseFloat(c.style.left),top:parseFloat(c.style.top),width:parseFloat(c.style.width)}))
 const image=id=>app.host.querySelector('img[alt="member/p'+id+' 项目封面"]')
 const names=()=>cards().map(c=>c.querySelector('h3').textContent)
 async function until(condition){for(let i=0;i<80&&!condition();i++)await act(async()=>{await new Promise(r=>setTimeout(r,10))});assert.ok(condition())}
 async function measure(){
  const callbacks=[...frames.values()];frames.clear()
  await act(async()=>callbacks.forEach(fn=>fn(0)))
 }
 function notify(){for(const observer of observers)observer.callback([])}
 function assertGeometry(){
  const boxes=geometry(),height=parseFloat(list().style.height)
  assert.equal(list().dataset.measured,'true')
  for(const [i,b] of boxes.entries()){
   const h=measured.get(names()[i])??defaultHeight(names()[i])
   assert.ok(b.left>=0&&b.top>=0&&b.left+b.width<=width+1e-7&&b.top+h<=height+1e-7)
   for(const [j,other] of boxes.slice(0,i).entries()){
    const otherH=measured.get(names()[j])??defaultHeight(names()[j])
    assert.ok(b.left+b.width<=other.left+1e-7||other.left+other.width<=b.left+1e-7||b.top+h<=other.top||other.top+otherH<=b.top)
   }
  }
  assert.equal(height,Math.max(...boxes.map((b,i)=>b.top+Math.ceil((measured.get(names()[i])??defaultHeight(names()[i]))*2)/2)))
 }
 try{
  app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
  await until(()=>cards().length===10&&calls.some(c=>c.includes('repositoryId=5')))
  assert.deepEqual(names(),Array.from({length:10},(_,i)=>'p'+(i+1)))
  const original=cards(),focus=original[5].querySelector('a')
  focus.focus();assert.equal(document.activeElement,focus)
  const before=geometry();assert.equal(before[5].left,before[4].left);assert.equal(before[5].top,93)
  assertGeometry()
  pending.resolve();await until(()=>image(5)&&image(6)&&calls.some(c=>c.includes('repositoryId=10')));await flush()
  const readCount=calls.length
  measured.set('p5',320);measured.set('p6',320)
  await act(async()=>{image(5).dispatchEvent(new Event('load'));image(6).dispatchEvent(new Event('load'));notify();notify()})
  const scheduled=frames.size;assert.ok(scheduled>=1)
  const count=measurements;await measure()
  const balanced=geometry()
  assert.notEqual(balanced[4].left,balanced[5].left)
  assert.equal(balanced[4].top,0);assert.equal(balanced[5].top,0)
  assert.equal(balanced[3].left,balanced[0].left);assert.equal(balanced[3].top,113)
  for(const tall of balanced.slice(4,6))assert.equal(balanced.filter(b=>b.left===tall.left).length,1)
  assert.equal(parseFloat(list().style.height),320);assertGeometry()
  assert.equal(measurements-count,10,'one layout measurement for the same-frame events')
  assert.deepEqual(cards(),original);assert.equal(document.activeElement,focus)
  notify();await measure();assert.deepEqual(geometry(),balanced);assert.equal(frames.size,0)
  assert.equal(calls.length,readCount,'layout events do not issue business requests')
  // A real image error removes its image, and the measured height drops.
  measured.set('p5',80);await act(async()=>image(5).dispatchEvent(new Event('error')))
  assert.equal(image(5),null);notify();await measure()
  const failed=geometry()
  assert.equal(failed[4].left,failed[0].left);assert.equal(failed[4].top,113)
  assert.equal(failed[5].top,0);assert.equal(failed.filter(b=>b.left===failed[5].left).length,1)
  assert.equal(parseFloat(list().style.height),320)
  assertGeometry();assert.equal(document.activeElement,focus);assert.equal(calls.length,readCount)
  // Same-column width change, text wrapping, then a column-count change.
  width=1150;measured.set('p1',180);await act(async()=>window.dispatchEvent(new Event('resize')));await measure()
  assert.notEqual(geometry()[0].width,failed[0].width);assertGeometry()
  width=700;await act(async()=>window.dispatchEvent(new Event('resize')));await measure()
  assert.equal(new Set(geometry().map(b=>b.left)).size,3);assertGeometry()
  const stable=geometry(),appendButton=buttonWith(app.host,'加载更多')
  await act(async()=>appendButton.click());await until(()=>cards().length===11)
  await until(()=>calls.some(c=>c.includes('repositoryId=11')))
  assert.deepEqual(geometry().slice(0,10),stable);assertGeometry()
  assert.deepEqual(cards().slice(0,10),original);assert.equal(document.activeElement,focus)
  assert.deepEqual(names(),Array.from({length:11},(_,i)=>'p'+(i+1)))
  assert.equal(calls.filter(c=>c.includes('/api/topic-projects?')&&!c.includes('view=cover')).length,2)
 }finally{
  pending.resolve()
  if(app)await app.close()
  HTMLElement.prototype.getBoundingClientRect=oldRect
  if(oldObserver===undefined)delete globalThis.ResizeObserver;else globalThis.ResizeObserver=oldObserver
  window.requestAnimationFrame=oldRaf;window.cancelAnimationFrame=oldCancel
 }
})

test('Topic covers are progressive, stop on rate limit, keep list and synchronize only on manual refresh',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const snapshot={repository:{id:50,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',configText:'topic: labourchain',configSha:'a'.repeat(40),headSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]}
 const fallback='https://repository-images.githubusercontent.com/1/old.png',cover='https://cdn.example.test/cover.webp',fresh='https://cdn.example.test/new.webp'
 const projects=[1,2,3].map(id=>({id,name:'p'+id,owner:'member',full_name:'member/p'+id,html_url:'https://github.com/member/p'+id,description:'Project '+id,stargazers_count:0,language:null,...(id===1?{cover_url:fallback}:{})}))
 let actor=null,mode='initial'
 const requests=[],first=deferred()
 const api=createTopicPageApi(async(address,init={})=>{
   const u=new URL(address,'https://local.test')
   assert.equal(init.method??'GET','GET')
   if(u.pathname==='/api/github-session')return Response.json(actor?{authenticated:true,user:{id:actor,login:'member',avatarUrl:null},accountInstallation:{state:'not_installed'}}:{authenticated:false})
   if(u.pathname==='/api/topic-page')return Response.json(snapshot)
   assert.equal(u.pathname,'/api/topic-projects')
   if(u.searchParams.get('view')!=='cover')return Response.json({page:1,offset:0,perPage:100,totalCount:3,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:projects})
   const id=Number(u.searchParams.get('repositoryId'));requests.push(id)
   if(mode==='initial'&&id===1)await first.promise
   if(id===2&&mode!=='fresh')return Response.json({error:'limited'},{status:429})
   return Response.json({repositoryId:id,full_name:'member/p'+id,cover_url:id===2?null:mode==='fresh'?fresh:cover})
 })
 let app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
 const image=(id)=>app.host.querySelector('img[alt="member/p'+id+' 项目封面"]')
 const cards=()=>app.host.querySelectorAll('[role="listitem"]')
 async function until(condition){for(let i=0;i<80&&!condition();i++)await act(async()=>{await new Promise(r=>setTimeout(r,10))});assert.ok(condition())}
 try{
   await until(()=>cards().length===3&&requests.length===1)
   assert.equal(image(1).getAttribute('src'),fallback);assert.equal(image(3),null)
   first.resolve();await until(()=>Boolean(app.host.querySelector('p[role="alert"]')))
   assert.deepEqual(requests,[1,2]);assert.equal(cards().length,3);assert.equal(image(1).getAttribute('src'),cover)
   assert.ok([...app.host.querySelectorAll('a')].some(a=>a.textContent==='请先登录 GitHub'))
   await act(async()=>image(1).dispatchEvent(new Event('error',{bubbles:true})));assert.equal(image(1).getAttribute('src'),fallback)
   mode='fresh';actor=42;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
   await until(()=>requests.length===5&&image(3)?.getAttribute('src')===fresh)
   // A changed identity starts a new batch; a normal list refresh reuses its valid projections.
   await act(async()=>app.host.querySelector('button[aria-label="刷新项目"]').click());await flush()
   await until(()=>image(3)?.getAttribute('src')===fresh)
   assert.deepEqual(requests,[1,2,1,2,3]);assert.equal(image(1).getAttribute('src'),fresh);assert.equal(image(2),null)
   assert.equal(app.host.querySelector('p[role="alert"]'),null)
   await app.close();app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
   await until(()=>image(1)?.getAttribute('src')===fresh&&image(3)?.getAttribute('src')===fresh)
   assert.equal(image(2),null);assert.deepEqual(requests,[1,2,1,2,3])
 }finally{await app.close()}
})


test('registered Venture deletion preserves exact target and discovers unknown records after the comment disappears',async()=>{
 const {createRepoConfigApi}=await server.ssrLoadModule('/plugins/repo-config/src/service.ts')
 const {readWriteCheck,ventureDeletionRecords,writeCheckKey}=await server.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const url='https://github.com/sample/repo/issues/12',time='2026-11-30T00:00:00Z'
 const row=(id,authorId,body)=>({id,authorId,author:'member',body,createdAt:time,updatedAt:time,url:url+'#issuecomment-'+id})
 const images=Array.from({length:9},(_,i)=>'![photo '+i+'](https://cdn.example.test/'+i+'.png)').join('\n')
 let rows=[row(77,999,'Other member\n\n'+images),row(78,999,'Second comment')],actor=123,mode='unknown',posts=[],feedFail=false,sourceReady=true
 const api=createRepoConfigApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/github-session')return Response.json(sessionWire(true,actor))
  if(u.pathname==='/api/repo-config')return Response.json({...configSnapshot(),repositoryId:50,capability:{...configSnapshot().capability,user:{id:actor,login:'operator'},canPublish:true}},{headers:installedHeaders})
  assert.equal(u.pathname,'/api/repo-feed');assert.equal(init.method,'POST')
  const body=JSON.parse(init.body);posts.push(body);assert.equal(body.action,'delete_update');assert.equal(body.expectedRepoId,50)
  const original=rows.find(x=>x.id===body.commentId);assert.equal(body.expectedBody,original.body);assert.equal(body.expectedUpdatedAt,time)
  if(mode!=='readback_failed')rows=rows.filter(x=>x.id!==body.commentId)
  if(mode==='unknown')throw Error('controlled lost delete response')
  return Response.json({state:'deleted',deletion:{actorId:actor,repositoryId:50,issueNumber:12,commentId:body.commentId,url:original.url,readback:mode!=='readback_failed'}})
 })
 const homeApi={...fixtureProjectApi,getHome:async(o,r)=>{const d=await fixtureProjectApi.getHome(o,r);return {...d,repository:{...d.repository,id:50},...(sourceReady?{}:{venture:{state:'source_invalid'}})}},getFeed:async()=>{if(feedFail)throw Error('controlled delete readback failure');return {state:'ready',repositoryAccess:'installed',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),page:1,hasMore:false,items:rows,issue:{number:12,locked:true,state:'open'},url}},getCapability:async()=>{throw Error('member capability irrelevant')}}
 const issueApi={getSession:async()=>true,getAppSession:async()=>appSession(true,actor),verify:async(o,r)=>({...verifiedRepo(o,r),user:{id:actor,login:'operator'}})}
 const open=()=>mount('/sample/repo','/:owner/:repo',Home,{api:homeApi,issueApi,configApi:api})
 const originalConfirm=window.confirm,scope={actor:123,owner:'sample',repo:'repo',kind:'venture-update-delete',issue:12,commentId:77}
 let app=await open()
 const menu=()=>app.host.querySelector('button[aria-label="动态操作"]')
 const click=label=>act(async()=>buttonWith(app.host,label).click())
 try{
  await flush()
  const gallery=app.host.querySelector('[data-columns="3"]');assert.ok(gallery);assert.equal(gallery.querySelectorAll('figure').length,9)
  assert.ok([...gallery.querySelectorAll('img')].every(img=>img.getAttribute('referrerpolicy')==='no-referrer'&&img.getAttribute('loading')==='lazy'))
  const dialog=gallery.querySelector('dialog');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open')
  const preview=gallery.querySelector('button[aria-label="预览图片 1"]')
  await act(async()=>preview.querySelector('img').dispatchEvent(new Event('error')))
  assert.ok(preview.closest('figure').querySelector('a[href="https://cdn.example.test/0.png"]'))
  await act(async()=>preview.click());assert.equal(dialog.open,true);assert.equal(dialog.querySelector('img').getAttribute('src'),'https://cdn.example.test/0.png')
  await act(async()=>dialog.querySelector('img').dispatchEvent(new Event('error')))
  await act(async()=>buttonWith(dialog,'重试加载图片').click())
  assert.equal(dialog.querySelector('img').getAttribute('src'),'https://cdn.example.test/0.png')
  await act(async()=>dialog.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})))
  assert.equal(dialog.querySelector('img').getAttribute('src'),'https://cdn.example.test/1.png')
  const touch=(type,x,y)=>{const e=new Event(type,{bubbles:true});Object.defineProperties(e,{touches:{value:type==='touchstart'?[{identifier:1,clientX:x,clientY:y}]:[]},changedTouches:{value:[{identifier:1,clientX:x,clientY:y}]}});dialog.querySelector('img').dispatchEvent(e)}
  await act(async()=>{touch('touchstart',180,40);touch('touchend',70,44)})
  assert.equal(dialog.querySelector('img').getAttribute('src'),'https://cdn.example.test/2.png')
  await act(async()=>{touch('touchstart',180,40);touch('touchend',170,140)})
  assert.equal(dialog.querySelector('img').getAttribute('src'),'https://cdn.example.test/2.png')
  await act(async()=>dialog.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
  assert.equal(dialog.open,false);assert.equal(document.activeElement,preview)
  assert.ok(menu());await act(async()=>menu().click());assert.equal(buttonWith(app.host,'编辑动态'),undefined)
  window.confirm=()=>false;await click('删除动态');assert.equal(posts.length,0)
  window.confirm=()=>true;await act(async()=>menu().click());await click('删除动态');await flush();assert.equal(posts.length,1)
  assert.equal(readWriteCheck(scope)?.state,'pending');assert.equal(ventureDeletionRecords('sample','repo',123,false).length,1)
  await app.close();app=await open();await flush()
  assert.match(app.host.textContent,/原动态删除结果仍需核查/);assert.ok(app.host.querySelector('a[href="'+url+'#issuecomment-77"]'))
  actor=124;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush();assert.doesNotMatch(app.host.textContent,/原动态删除结果仍需核查/)
  actor=123;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush();await click('已核查，解除该条删除锁');await flush();assert.equal(readWriteCheck(scope),null);assert.equal(posts.length,1)
  window.sessionStorage.setItem('labourchain:write-check:v1:[123,"other","repo","comment",broken','invalid')
  window.sessionStorage.setItem('labourchain:write-check:v1:[123,"sample","repo","venture-update-edit",broken','invalid')
  assert.equal(ventureDeletionRecords('sample','repo',123,false).length,0)
  mode='readback_failed';feedFail=true;await act(async()=>menu().click());await click('删除动态');await flush();assert.equal(posts.length,2);assert.match(app.host.textContent,/动态已删除/)
  const second={...scope,commentId:78}
  assert.deepEqual(readWriteCheck(second),{state:'confirmed',source:url+'#issuecomment-78',repositoryId:50,deletionReadbackPending:true})
  actor=123;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.match(app.host.textContent,/动态已删除/);assert.ok(app.host.querySelector('a[href="'+url+'#issuecomment-78"]'))
  feedFail=false;await click('已核查，保留删除记录');await flush()
  assert.deepEqual(readWriteCheck(second),{state:'confirmed',source:url+'#issuecomment-78',repositoryId:50})
  assert.equal(menu(),null);assert.equal(posts.length,2)
  await app.close();app=await open();await flush();assert.equal(menu(),null);assert.equal(posts.length,2)
  assert.match(app.host.textContent,/原动态删除已确认/)
  const broken='labourchain:write-check:v1:[123,"sample","repo","venture-update-delete",broken'
  window.sessionStorage.setItem(broken,'invalid')
  assert.throws(()=>ventureDeletionRecords('sample','repo',123,false));window.sessionStorage.removeItem(broken)
  rows=[];await act(async()=>app.host.querySelector('button[aria-label="重新读取动态"]').click());await flush()
  assert.doesNotMatch(app.host.textContent,/原动态删除已确认/);assert.equal(posts.length,2)
  // The pending write for A succeeds, but persisting its acknowledged 204 fails.
  // Keep A in a stale feed while B succeeds, then reverify the original actor.
  rows=[row(79,123,'Own stale comment A'),row(80,999,'Other comment B')]
  await act(async()=>app.host.querySelector('button[aria-label="重新读取动态"]').click());await flush()
  const aScope={...scope,commentId:79},bScope={...scope,commentId:80}
  const storage=window.Storage.prototype,originalSet=storage.setItem
  let rejected=0
  storage.setItem=function(key,value){
    if(key===writeCheckKey(aScope)&&JSON.parse(value).state==='confirmed'){rejected++;throw Error('controlled confirmation persistence failure')}
    return originalSet.call(this,key,value)
  }
  const article=body=>[...app.host.querySelectorAll('article')].find(el=>el.textContent.includes(body))
  const operations=body=>article(body)?.querySelector('button[aria-label="动态操作"]')
  const remove=async body=>{await act(async()=>operations(body).click());await act(async()=>buttonWith(article(body),'删除动态').click());await flush()}
  try{mode='readback_failed';await remove('Own stale comment A')}finally{storage.setItem=originalSet}
  assert.equal(rejected,1);assert.equal(posts.length,3);assert.equal(readWriteCheck(aScope)?.state,'pending')
  const aRecovery=()=>[...app.host.querySelectorAll('[role="alert"]')].find(el=>el.querySelector('a[href="'+url+'#issuecomment-79"]'))
  assert.match(aRecovery().textContent,/动态已删除.*核查记录保存失败/);assert.equal(operations('Own stale comment A'),null)
  mode='success';await remove('Other comment B')
  assert.equal(posts.length,4);assert.equal(posts.at(-1).commentId,80);assert.equal(readWriteCheck(bScope)?.state,'confirmed')
  assert.match(aRecovery().textContent,/动态已删除/);assert.equal(operations('Own stale comment A'),null)
  actor=124;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush();assert.equal(aRecovery(),undefined)
  actor=123;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.match(aRecovery().textContent,/动态已删除/);assert.equal(operations('Own stale comment A'),null)
  assert.equal(buttonWith(aRecovery(),'已核查，解除该条删除锁'),undefined)
  await act(async()=>buttonWith(aRecovery(),'已核查，保留删除记录').click());await flush()
  assert.deepEqual(readWriteCheck(aScope),{state:'confirmed',source:url+'#issuecomment-79',repositoryId:50})
  assert.equal(operations('Own stale comment A'),null);assert.equal(posts.length,4)
  await app.close();app=await open();await flush()
  assert.equal(operations('Own stale comment A'),null);assert.equal(posts.length,4)
  sourceReady=false;await app.close();app=await open();await flush()
  const recovery=app.host.querySelector('[aria-label="动态删除核查"]');assert.ok(recovery);assert.ok(recovery.querySelector('a[href="'+url+'#issuecomment-78"]'));assert.equal(recovery.querySelector('button'),null);assert.equal(menu(),null);assert.equal(posts.length,4)
 }finally{window.confirm=originalConfirm;await app.close()}
})

test('429 presentation preserves diagnostics and suppresses invalid wait hints',async()=>{
 const {writeProblem,ProblemNotice}=await server.ssrLoadModule('/plugins/shared/src/RequestProblem.tsx')
 const {retryHint}=await server.ssrLoadModule('/plugins/shared/src/rate-limit-copy.ts')
 const detail={status:429,state:'rate_limited',error:'controlled upstream limit',retryAfter:'60'}
 assert.equal(retryHint({rateLimitReset:'1'},'重试',Date.now()),'')
 assert.equal(retryHint({retryAfter:'invalid'}),'')
 assert.equal(retryHint({}), '')
 assert.match(retryHint({retryAfter:'8'}),/8\s*秒/)
 assert.match(retryHint({retryAfter:'61'}),/2\s*分钟/)
 assert.match(retryHint({rateLimitReset:'1008'},'重试',1000000),/8\s*秒/)
 assert.match(retryHint({retryAfter:'3',rateLimitReset:'1008'},'重试',1000000),/8\s*秒/)
 const known=writeProblem('保存',detail,false)
 const unknown=writeProblem('发布动态',detail,true)
 assert.equal(known.retryAction,undefined)
 assert.equal(unknown.retryAction,'核查')
 assert.match(known.summary,/无法.*保存/);assert.doesNotMatch(known.summary,/无法确认|核查|未知/)
 assert.match(unknown.summary,/无法确认/);assert.match(unknown.summary,/查看结果|核查/)
 const app=await mount('/','/',ProblemNotice,{problem:unknown})
 try{
  const feedback=app.host.querySelector('[role="alert"] > p').textContent
  assert.match(feedback,/1\s*分钟/);assert.match(feedback,/核查/);assert.doesNotMatch(feedback,/重试/)
  assert.doesNotMatch(app.host.querySelector('[role="alert"] > p').textContent,/controlled upstream/)
  assert.match(app.host.querySelector('details:not([open])').textContent,/controlled upstream limit/)
 }finally{await app.close()}
})


test('scoped read deadlines honor valid hints and fallback without blocking other targets or writes',async()=>{
 const clock=Date.now,signal=new AbortController().signal
 let now=clock(),reads=0,writes=0,mode='limited',headers={}
 const request=async(address,init)=>{
  if(init.method==='POST'){writes++;return Response.json({error:'controlled write throttle'},{status:429,headers:{'Retry-After':'9'}})}
  reads++
  if(mode==='limited')return Response.json({error:'controlled limit'},{status:429,headers})
  if(mode==='denied')return Response.json({error:'permission denied'},{status:403})
  return Response.json({issues:[]},{headers:installedHeaders})
 }
 const api=createRepoIssuesApi(request),detail=createIssueDetailApi(request)
 try{
  Date.now=()=>now
  for(const [repo,hints,seconds] of [
   ['missing',{},60],['expired',{'X-RateLimit-Reset':'1'},60],
   ['invalid',{'Retry-After':'bad'},60],['zero',{'Retry-After':'0'},60],
   ['retry',{'Retry-After':'7'},7],['reset',{'X-RateLimit-Reset':String(Math.floor(now/1000)+600)},null]
  ]){
   headers=hints;mode='limited';const before=reads
   const deadline=seconds===null?Number(hints['X-RateLimit-Reset'])*1000:now+seconds*1000
   await assert.rejects(api.getIssues('sample',repo,signal),e=>e.status===429)
   assert.equal(reads,before+1)
   mode='ok';now=deadline-1
   await assert.rejects(api.getIssues('sample',repo,signal),e=>e.status===429&&e.retryAfter==='1')
   assert.equal(reads,before+1)
   await api.getIssues('sample',repo+'-other',signal)
   assert.equal(reads,before+2)
   now=deadline
   await api.getIssues('sample',repo,signal)
   assert.equal(reads,before+3)
  }
  mode='denied';const before=reads
  await assert.rejects(api.getIssues('sample','denied',signal),e=>e.status===403)
  mode='ok';await api.getIssues('sample','denied',signal);assert.equal(reads,before+2)
  mode='limited';headers={}
  await assert.rejects(api.getIssues('sample','repo',signal),e=>e.status===429)
  await assert.rejects(detail.postComment('sample','repo',1,'draft',signal,1),e=>e.status===429&&e.outcomeUnknown===true&&e.retryAfter==='9')
  assert.equal(writes,1)
 }finally{Date.now=clock}
})

test('Session coalesces current-generation 429, preserves unknown installation and permits explicit recovery without crossing generations',async()=>{
 const SessionMenu=(await server.ssrLoadModule('/plugins/react-ui/src/SessionMenu.tsx')).default
 const {readAppSession}=await server.ssrLoadModule('/plugins/github-access/src/access.ts')
 const clock=Date.now,signal=new AbortController().signal,first=deferred()
 let now=clock(),reads=0,mode='first',app
 const request=async(address,init)=>{
  assert.equal(address,'/api/github-session');assert.equal(init.method??'GET','GET');reads++
  if(mode==='first')return first.promise
  if(mode==='partial')return Response.json({authenticated:true,user:{id:42,login:'limited-user',avatarUrl:null},accountInstallation:{state:'unknown',reason:'rate_limited'}})
  return Response.json(sessionWire(true,43,'other-user'))
 }
 try{
  Date.now=()=>now
  const a=readAppSession(signal,request),b=readAppSession(signal,request)
  assert.equal(reads,1)
  first.resolve(Response.json({error:'controlled session limit'},{status:429}))
  const failed=await Promise.allSettled([a,b]);assert.ok(failed.every(r=>r.status==='rejected'&&r.reason.status===429))
  app=await mount('/sample/repo','/:owner/:repo',SessionMenu,{request})
  assert.ok(app.host.querySelector('[role="alert"]'));assert.equal(app.host.querySelector('a[href*="github-login"]'),null)
  const retry=()=>app.host.querySelector('button[aria-label="重试登录状态检查"]')
  now+=59000;await act(async()=>retry().click());await flush()
  assert.equal(reads,1)
  now+=1000;mode='partial';await act(async()=>retry().click());await flush()
  const current=reads;assert.equal(current,2)
  assert.ok(app.host.querySelector('button[aria-label="limited-user"]'))
  const state=await readAppSession(signal,request)
  assert.equal(state.actor,42);assert.equal(state.installation,'unknown');assert.equal(state.reason,'rate_limited');assert.equal(reads,current)
  await act(async()=>app.host.querySelector('button[aria-label$="重试安装状态检查"]').click());await flush()
  assert.equal(reads,current);assert.ok(app.host.querySelector('button[aria-label="limited-user"]'))
  mode='other';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await flush()
  assert.equal(reads,current+1);assert.ok(app.host.querySelector('button[aria-label="other-user"]'))
  assert.equal(app.host.querySelector('button[aria-label$="重试安装状态检查"]'),null)
 }finally{Date.now=clock;await app?.close()}
})


test('Registered Topic Cover batches isolate same-mode actor changes, late responses and list versions',async()=>{
 const Topic=(await server.ssrLoadModule('/plugins/topic-page/src/TopicPageContainer.tsx')).default
 const {createTopicPageApi}=await server.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {emitSessionRefresh}=await server.ssrLoadModule('/plugins/shared/src/session-change.ts')
 const snapshot={repository:{id:50,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},readme:'# Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',configText:'topic: labourchain',configSha:'a'.repeat(40),headSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]}
 const a='2026-12-01T00:00:00Z',b='2026-12-02T00:00:00Z'
 let actor=41,version=a
 const old='https://cdn.example.test/old.webp',newer='https://cdn.example.test/new.webp',latest='https://cdn.example.test/latest.webp'
 const requests=[],gates=[]
 const api=createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  assert.equal(init.method??'GET','GET')
  if(u.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:actor,login:'member',avatarUrl:null},accountInstallation:{state:'not_installed'}})
  if(u.pathname==='/api/topic-page')return Response.json(snapshot)
  assert.equal(u.pathname,'/api/topic-projects')
  if(u.searchParams.get('view')!=='cover')return Response.json({page:1,offset:0,perPage:100,totalCount:1,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[{id:1,name:'p1',owner:'member',full_name:'member/p1',html_url:'https://github.com/member/p1',description:'Project',stargazers_count:0,language:null,pushedAt:version}]})
  requests.push([actor,u.searchParams.get('version')])
  const gate=deferred();gates.push(gate)
  const cover=await gate.promise
  return Response.json({repositoryId:1,full_name:'member/p1',cover_url:cover})
 })
 const app=await mount('/topic/sample/repo','/topic/:owner/:repo',Topic,{api})
 const image=()=>app.host.querySelector('img[alt="member/p1 项目封面"]')?.getAttribute('src')
 async function until(condition){for(let i=0;i<80&&!condition();i++)await act(async()=>{await new Promise(r=>setTimeout(r,10))});assert.ok(condition())}
 try{
  await until(()=>requests.length===1)
  actor=42;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await until(()=>requests.length===2)
  assert.deepEqual(requests,[[41,a],[42,a]])
  version=b;await act(async()=>app.host.querySelector('button[aria-label="刷新项目"]').click())
  await until(()=>requests.length===3)
  assert.deepEqual(requests,[[41,a],[42,a],[42,b]])
  await act(async()=>gates[2].resolve(latest));await until(()=>image()===latest)
  await act(async()=>{gates[1].resolve(newer);gates[0].resolve(old)});await flush()
  assert.equal(image(),latest)
  await act(async()=>app.host.querySelector('button[aria-label="刷新项目"]').click());await flush()
  await until(()=>image()===latest);assert.equal(requests.length,3)
  await act(async()=>emitSessionRefresh());await flush()
  assert.equal(requests.length,3)
  actor=43;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await until(()=>requests.length===4)
  assert.deepEqual(requests.at(-1),[43,b])
  await act(async()=>gates[3].resolve(null));await until(()=>!image())
 }finally{for(const gate of gates)gate.resolve(null);await app.close()}
})
