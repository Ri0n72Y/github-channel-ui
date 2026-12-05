import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { configSnapshot } from './helpers/config-wire-fixture.mjs'
import {githubHttpFixture} from './helpers/github-http.mjs'
import {topicReadFixture,json} from './helpers/topic-read-fixture.mjs'
import {createTopicProjectsEndpoint} from '../api/_topic-projects.mjs'
import { MemoryRouter, matchRoutes, useNavigate } from 'react-router'
import { PLAYGROUND_PLUGINS } from '../apps/playground/src/playground-paths.mjs'

const projectData=(owner,repo)=>({repository:{full_name:owner+'/'+repo,name:repo,description:null,html_url:'https://github.com/'+owner+'/'+repo,default_branch:'main'},branch:'main',venture:{state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),updates:12},readme:{state:'missing'},team:{state:'empty',members:[]}})
const readyEvidence=(owner,repo,access='installed')=>({repository:{id:50,full_name:owner+'/'+repo,default_branch:'main'},project:{state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40)},repositoryAccess:access})
const fixtureProjectApi={getHome:async(o,r)=>({...projectData(o,r),repositoryAccess:'installed'})}
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://local.test/playground',
})
for (const key of ['window','document','HTMLElement','Node','Event','MouseEvent',
  'localStorage','HTMLInputElement','HTMLTextAreaElement','FormData'])
  globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.IntersectionObserver = class { observe() {} disconnect() {} }
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
window.confirm = () => true
let vite, App, ThemeToggle, catalog, start, createRoot
const h = React.createElement
const appSession=(authenticated,actor=1)=>({authenticated,actor:authenticated?actor:null,installation:authenticated?'installed':'unknown'})
const sessionWire=(authenticated,id=1,login='operator')=>authenticated?{authenticated:true,user:{id,login,avatarUrl:null},accountInstallation:{state:'installed'}}:{authenticated:false}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

before(async () => {
  ;({ createRoot } = await import('react-dom/client'))
  vite = await createServer({ root: process.cwd(), configFile: false,
    logLevel: 'silent', plugins: [react()], server: { middlewareMode: true } })
  ;({App,ThemeToggle} = await vite.ssrLoadModule('/plugins/react-ui/src/index.tsx'))
  catalog = await vite.ssrLoadModule('/apps/playground/src/playground-catalog.tsx')
  start = (await vite.ssrLoadModule('/apps/playground/src/single-plugin-runtime.ts'))
    .startSinglePluginRuntime
})
after(async () => { await vite?.close(); dom.window.close() })

async function mounted(element) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(element))
  return { host, close: async () => {
    await act(async () => root.unmount())
    host.remove()
  } }
}

async function expectLoaded(host, matcher, label) {
  const ready=()=>typeof matcher==='function'?matcher(host):matcher.test(host.textContent)
  for (let i = 0; i < 40; i++) {
    if (ready() &&
        !host.textContent.includes('页面不存在或暂未提供')) return
    await act(async () => { await sleep(50) })
  }
  if(typeof matcher==='function')assert.ok(ready(),'Fixture did not load: '+label)
  else assert.match(host.textContent, matcher, 'Fixture did not load: ' + label)
  assert.doesNotMatch(host.textContent, /页面不存在或暂未提供/,
    'Plugin route not registered: ' + label)
}

async function expectProjectReadme(host,matcher,label){
 await expectLoaded(host,/阅读完整项目介绍/,label+' home')
 const summary=[...host.querySelectorAll('summary')].find(e=>e.textContent==='阅读完整项目介绍')
 assert.ok(summary);await act(async()=>{summary.parentElement.open=true;summary.parentElement.dispatchEvent(new Event('toggle'))})
 await expectLoaded(host,matcher,label)
}

async function expectMasonry(host, label) {
  for (let i = 0; i < 40; i++) {
    const list = host.querySelector('[role="list"][aria-label="Topic 项目"]')
    if (list?.querySelector('[data-topic-masonry-item]')) return list
    await act(async () => { await sleep(50) })
  }
  assert.fail('Topic projects did not finish loading: ' + label)
}

test('public catalog renders seven independent deep links and a working directory return', async () => {
  const view = await mounted(h(catalog.PlaygroundCatalog))
  try {
    const links = [...view.host.querySelectorAll('a[href^="/playground/"]')]
    assert.equal(links.length, 7)
    assert.deepEqual(links.map(link => link.getAttribute('href')),
      PLAYGROUND_PLUGINS.map(plugin => '/playground/' + plugin.slug))
  } finally { await view.close() }

  const home = await mounted(h(MemoryRouter,null,h(catalog.PlaygroundLanding,{sessionRequest:async()=>Response.json({authenticated:false})})))
  try { assert.ok(home.host.querySelector('a[href="/playground"]'));assert.equal(home.host.querySelector('a[href="/repository-create"]'),null) }
  finally { await home.close() }

  const shell = await mounted(h(catalog.PlaygroundPluginFrame, {
    plugin: PLAYGROUND_PLUGINS[0],
  }, h('div', null, '示例内容')))
  try { assert.ok(shell.host.querySelector('a[href="/playground"]')) }
  finally { await shell.close() }

  const unknown = await mounted(h(catalog.PlaygroundNotFound))
  try {
    assert.match(unknown.host.textContent, /插件页面不存在/)
    assert.ok(unknown.host.querySelector('a[href="/playground"]'))
  } finally { await unknown.close() }
})

const expected = {
  'repo-panel': ['/:owner/:repo/issues'],
  'repo-home': ['/:owner/:repo','/:owner/:repo/members','/:owner/:repo/members/register',
    '/:owner/:repo/issues/new'],
  'repo-config': ['/:owner/:repo/config','/:owner/:repo/config/venture','/:owner/:repo/config/labourchain','/:owner/:repo/config/topic'],
  'issue-detail': ['/:owner/:repo/issues/:number'],
  'channel': ['/:owner/:repo/channels'],
  'topic-page': ['/topic/:owner/:repo', '/topic/:slug'],
  'repository-create':['/repository-create'],
}
const visible = {
  'repo-panel': /全部讨论/,
  'repo-home': /repo|项目主页/i,
  'repo-config': /项目设置|项目互动设置/,
  'issue-detail': /受控 Issue|Issue #1|Issue 详情/,
  'channel': /频道/,
  'topic-page': /Topic 样例活动/,
  'repository-create': /创建项目/,
}

// Both globals are isolated while the real fixture runtime is mounted.
function isolatedFixture(run){
 return async()=>{
  const original=globalThis.fetch,originalWindow=window.fetch
  const calls=[]
  const reject=async(address,init)=>{
   calls.push({address:String(address),method:init?.method||'GET'})
   throw Error('Unexpected fixture network request')
  }
  globalThis.fetch=window.fetch=reject
  try{await run()}
  finally{
   const unchanged=globalThis.fetch===reject&&window.fetch===reject
   globalThis.fetch=original
   window.fetch=originalWindow
   assert.equal(unchanged,true,'fixture must not replace fetch')
   assert.deepEqual(calls,[],'fixture runtime must make no real HTTP requests')
  }
 }
}
for (const plugin of PLAYGROUND_PLUGINS) {
  test('#94 deep link mounts only ' + plugin.slug + ' and renders its controlled plugin page', isolatedFixture(async () => {
    const runtime = await start(plugin.slug)
    const registered = runtime.ui.getSnapshot().filter(row => 'path' in row)
      .map(row => row.path).sort()
    assert.deepEqual(registered, expected[plugin.slug].slice().sort(),
      'unexpected plugin routes for ' + plugin.slug)
    try {
      const deepLink = '/playground/' + plugin.slug +
        (plugin.initialPath === '/' ? '/' : plugin.initialPath)
      const deep = await mounted(h(MemoryRouter, {
        initialEntries: [deepLink], basename: '/playground/' + plugin.slug,
      }, h(App, { ui: runtime.ui })))
      try {
        await expectLoaded(deep.host, visible[plugin.slug], 'refresh ' + plugin.slug)
        if (plugin.slug === 'channel') {
          await expectLoaded(deep.host, /暂无进行中的讨论/, 'selected Channel Issue')
          const cards=[...deep.host.querySelectorAll('li')].filter(li=>li.querySelector('h2'))
          assert.deepEqual(cards.map(li=>li.querySelector('h2').textContent),['discussion','wishlist'])
          const main=[...cards[0].querySelectorAll('a')].filter(a=>a.querySelector('h2')&&a.querySelector('h3'))
          assert.equal(main.length,1)
          assert.equal(cards[0].querySelectorAll('a').length,1,'one discussion action per channel')
          assert.equal(main[0].getAttribute('href'),'/playground/channel'+'/sample/repo/issues/1')
          assert.equal(cards[1].querySelector('a'),null,'anonymous channel must not show a publication link')
          assert.match(cards[0].textContent,/fixture-author/)
          assert.match(cards[1].textContent,/暂无进行中的讨论/)
        }
      } finally { await deep.close() }
    } finally { await runtime.dispose() }
  }))
}


// Mount the real plugin registration and UI service; replace only the remote API.
async function pluginRuntime(plugin) {
  const {Context}=await import('@deepseek-ai/cordis')
  const {ReactUIService}=await vite.ssrLoadModule('/plugins/react-ui/src/index.tsx')
  const ctx=new Context()
  const core=ctx.plugin(ReactUIService)
  const fibers=[]
  async function dispose(){try{while(fibers.length)await fibers.pop().dispose()}finally{await core.dispose()}}
  try{
    await core
    for(const entry of Array.isArray(plugin)?plugin:[plugin]){
      const fiber=ctx.plugin(entry);fibers.push(fiber);await fiber
    }
    return {ui:ctx.reactUI,dispose}
  }catch(error){await dispose();throw error}
}
function navigationControls(target){
  return function Controls(){const go=useNavigate();return h('button',{id:'target-nav',onClick:()=>go(target)},'切换仓库')}
}
test('Channel registered route cancels the old repository and ignores late success after switching',async()=>{
  const {createChannelPlugin}=await vite.ssrLoadModule('/plugins/channel/src/index.tsx')
  let resolveOld,oldSignal
  const old=new Promise(resolve=>{resolveOld=resolve})
  const snapshot=(number,title)=>({state:'ready',branch:'main',channels:[
    {name:'discussion',label:'channel:discussion',issue:{number,title,createdAt:'2026-11-10T00:00:00Z',comments:0,author:'writer'}},
    {name:'wishlist',label:'channel:wishlist',issue:null}]})
  const {createChannelApi}=await vite.ssrLoadModule('/plugins/channel/src/service.ts')
  const api=createChannelApi(async(address,init)=>{
    const url=new URL(address,'https://local.test')
    assert.equal(url.pathname,'/api/repo-channels')
    assert.equal(url.searchParams.get('owner'),'sample')
    assert.equal(init.credentials,'same-origin')
    const repo=url.searchParams.get('repo')
    if(repo==='alpha'){oldSignal=init.signal;return old}
    assert.equal(repo,'beta')
    return Response.json(snapshot(22,'Beta discussion'),{headers:{'X-LabourChain-Repository-Access':'installed'}})
  })
  const runtime=await pluginRuntime(createChannelPlugin(api,{getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('anonymous verify')}},fixtureProjectApi))
  const Controls=navigationControls('/sample/beta/channels')
  let view
  try{
    view=await mounted(h(MemoryRouter,{initialEntries:['/sample/alpha/channels']},h(Controls),h(App,{ui:runtime.ui})))
    await expectLoaded(view.host,/正在加载频道/,'alpha pending')
    for(let i=0;!oldSignal&&i<40;i++)await act(async()=>sleep(50))
    assert.ok(oldSignal)
    await act(async()=>view.host.querySelector('#target-nav').click())
    await expectLoaded(view.host,/Beta discussion/,'beta channel')
    assert.equal(oldSignal.aborted,true)
    await act(async()=>resolveOld(Response.json(snapshot(11,'Late alpha discussion'),{headers:{'X-LabourChain-Repository-Access':'installed'}})))
    assert.doesNotMatch(view.host.textContent,/Late alpha discussion/)
    assert.equal(view.host.querySelectorAll('a[href="/sample/beta/issues/22"]').length,1)
    assert.equal(view.host.querySelector('a[href$="/issues/11"]'),null)
    assert.match(view.host.textContent,/暂无进行中的讨论/)
  }finally{await view?.close();await runtime.dispose()}
})
test('Config registered route isolates draft and late write result between repositories',async()=>{
  const {createRepoConfigPlugin}=await vite.ssrLoadModule('/plugins/repo-config/src/index.tsx')
  const {createRepoConfigApi}=await vite.ssrLoadModule('/plugins/repo-config/src/service.ts')
  const writes=[]
  let resolveWrite
  const pending=new Promise(resolve=>{resolveWrite=resolve})
  const betaText='version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [beta]\n'
  const reads=[],unexpected=[]
  const api=createRepoConfigApi(async(address,init={})=>{
    const url=new URL(address,'https://local.test')
    if(url.pathname==='/api/github-session')return Response.json({authenticated:true,user:{id:123,login:'fixture-operator'},accountInstallation:{state:'installed'}})
    if(url.pathname==='/api/repo-config'&&(init.method||'GET')==='GET'){
      const owner=url.searchParams.get('owner'),repo=url.searchParams.get('repo')
      reads.push([owner,repo])
      return Response.json(repo==='beta'?configSnapshot(betaText):configSnapshot(),{headers:{'X-LabourChain-Repository-Access':'installed'}})
    }
    if(url.pathname==='/api/repo-config'&&init.method==='POST'){
      writes.push({body:JSON.parse(init.body),signal:init.signal,write:init.headers['X-LabourChain-Write']})
      return pending
    }
    unexpected.push([String(address),init.method]);throw Error('Unexpected request')
  })
  const runtime=await pluginRuntime(createRepoConfigPlugin(api))
  const Controls=navigationControls('/sample/beta/config/venture')
  let view
  try{
    view=await mounted(h(MemoryRouter,{initialEntries:['/sample/alpha/config/venture']},h(Controls),h(App,{ui:runtime.ui})))
    await expectLoaded(view.host,/保存设置/,'alpha editor')
    assert.equal(view.host.querySelector('#venture-updates,[aria-label="高级维护"]'),null)
    const field=[...view.host.querySelectorAll('label')].find(l=>l.childNodes[0]?.textContent==='新频道名称').querySelector('input')
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'review')
      field.dispatchEvent(new Event('input',{bubbles:true}))
    })
    await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='添加频道').click())
    const submit=[...view.host.querySelectorAll('button')].find(b=>b.textContent==='保存设置')
    assert.ok(submit&&!submit.disabled)
    await act(async()=>submit.click())
    assert.equal(writes.length,1)
    const {parseVentureConfig}=await vite.ssrLoadModule('/plugins/repo-home/src/venture-domain.mjs')
    assert.deepEqual(parseVentureConfig(writes[0].body.content,'sample','alpha').config,{version:1,updates:12,team:[],namespaces:{channel:['todo','review']}})
    assert.deepEqual(writes[0].body,{action:'save_config',owner:'sample',repo:'alpha',branch:'main',actorId:123,confirmed:true,content:writes[0].body.content,expectedHeadSha:'a'.repeat(40),expectedFileSha:'b'.repeat(40)})
    assert.equal(writes[0].write,'1')
    await act(async()=>view.host.querySelector('#target-nav').click())
    await expectLoaded(view.host,/保存设置/,'beta editor')
    assert.equal(writes[0].signal.aborted,true)
    assert.equal(view.host.querySelector('#venture-updates'),null);assert.ok(view.host.querySelector('[aria-label="移除频道 beta"]'));assert.equal(view.host.querySelector('[aria-label="移除频道 review"]'),null)
    await act(async()=>resolveWrite(Response.json({state:'awaiting_pr_merge',prUrl:'https://github.com/sample/alpha/pull/88'})))
    assert.equal(view.host.querySelector('#venture-updates'),null);assert.ok(view.host.querySelector('[aria-label="移除频道 beta"]'));assert.equal(view.host.querySelector('[aria-label="移除频道 review"]'),null)
    assert.equal(view.host.querySelector('a[href="https://github.com/sample/alpha/pull/88"]'),null)
    assert.doesNotMatch(view.host.textContent,/等待合并后生效/)
    assert.equal(writes.length,1)
    assert.ok(reads.some(x=>x[1]==='alpha')&&reads.some(x=>x[1]==='beta'));assert.ok(reads.every(x=>x[0]==='sample'&&['alpha','beta'].includes(x[1])))
    assert.deepEqual(unexpected,[])
  }finally{await view?.close();await runtime.dispose()}
})
test('Topic registered settings route clears old draft and aborts previous metadata on repository change',async()=>{
  const {createRepoConfigPlugin}=await vite.ssrLoadModule('/plugins/repo-config/src/index.tsx')
  let betaMode='ready'
  const snapshot=repo=>({repository:{owner:'sample',name:repo,full_name:'sample/'+repo,html_url:'https://github.com/sample/'+repo},
    readme:'# '+repo+' activity',coverUrl:null,config:repo==='beta'&&betaMode==='missing'?null:{topic:repo,whitelist:repo==='alpha'},configState:repo==='beta'&&betaMode==='missing'?'missing':'ready',
    configText:repo==='beta'&&betaMode==='missing'?null:'topic: '+repo+'\n'+(repo==='alpha'?'':'whitelist: false\n')+(repo==='beta'&&betaMode==='invalid'?'unknown: value\n':''),headSha:'a'.repeat(40),configSha:repo==='beta'&&['missing','null-sha'].includes(betaMode)?null:repo==='beta'&&betaMode==='invalid-sha'?'g'.repeat(40):'b'.repeat(40),
    defaultBranch:'main',allowedRepositories:[]})
  let resolveOld,oldSignal
  const pending=new Promise(resolve=>{resolveOld=resolve})
  const api={reportAvailable:false,getSession:async()=>true,getAppSession:async()=>appSession(true),getSessionActor:async()=>appSession(true),
    getConfigCapability:async route=>({target:'sample/'+route.repo,branch:'main',headSha:'a'.repeat(40),fileSha:snapshot(route.repo).configSha,mode:'commit',canSave:true}),
    getSnapshot(route,signal,refresh){
      assert.equal(route.owner,'sample')
      if(route.repo==='alpha'&&refresh){oldSignal=signal;return pending}
      return Promise.resolve(snapshot(route.repo))
    },getProjects:async(route,page,signal,offset)=>({page,offset,perPage:100,totalCount:0,
      hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[]})}
  const runtime=await pluginRuntime(createRepoConfigPlugin(undefined,{topicApi:api}))
  const Controls=navigationControls('/sample/beta/config/topic')
  let view
  try{
    view=await mounted(h(MemoryRouter,{initialEntries:['/sample/alpha/config/topic']},h(Controls),h(App,{ui:runtime.ui})))
    await expectLoaded(view.host,/检查活动管理权限/,'alpha loaded')
    const authorize=async()=>{await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='检查活动管理权限').click())}
    assert.equal(view.host.querySelector('#topic-config-topic'),null)
    await authorize()
    const field=view.host.querySelector('#topic-config-topic')
    assert.equal(view.host.querySelector('[role="switch"]').checked,true);assert.equal(view.host.querySelector('textarea'),null)
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'local-alpha')
      field.dispatchEvent(new Event('input',{bubbles:true}))
    })
    await act(async()=>view.host.querySelector('[aria-label="重新读取活动配置"]').click())
    assert.ok(oldSignal)
    await act(async()=>view.host.querySelector('#target-nav').click())
    await expectLoaded(view.host,/检查活动管理权限/,'beta loaded')
    assert.equal(oldSignal.aborted,true)
    assert.equal(view.host.querySelector('#topic-config-topic'),null)
    assert.equal(view.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
    await act(async()=>resolveOld(snapshot('alpha')))
    assert.doesNotMatch(view.host.textContent,/local-alpha/)
    assert.equal(view.host.querySelector('#topic-config-topic'),null)
    assert.equal(view.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
    await authorize()
    assert.equal(view.host.querySelector('#topic-config-topic').value,'beta')
    assert.equal(view.host.querySelector('[role="switch"]').checked,false)
    const refresh=async()=>{await act(async()=>view.host.querySelector('[aria-label="重新读取活动配置"]').click());await expectLoaded(view.host,/检查活动管理权限/,'refreshed settings');await authorize()}
    betaMode='missing';await refresh()
    assert.equal(view.host.querySelector('[role="switch"]').checked,true)
    assert.equal(view.host.querySelector('#topic-config-cover').value,'')
    for(const invalid of ['invalid','null-sha','invalid-sha']){
      betaMode=invalid;await refresh()
      assert.equal(view.host.querySelector('#topic-config-topic'),null)
      assert.ok([...view.host.querySelectorAll('button')].find(b=>b.textContent==='保存设置').disabled)
      assert.match(view.host.textContent,/现有配置无法编辑/)
    }
  }finally{await view?.close();await runtime.dispose()}
})

test('public Topic introduction uses measured overflow, safe Markdown and no implicit management or media read',async()=>{
 const {createTopicPagePlugin}=await vite.ssrLoadModule('/plugins/topic-page/src/index.tsx')
 const {createRepoConfigPlugin}=await vite.ssrLoadModule('/plugins/repo-config/src/index.tsx')
 const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const media='https://example.test/intro.png'
 const banner='https://cdn.example.test/render?width=1200#banner'
 const snapshot={repository:{id:50,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},
  readme:'# Activity\r\n**First** soft\r\nline  \r\nhard break\r\n\r\n\r\n- [safe](https://example.test/details)\r\n- [unsafe](javascript:alert)\r\n![picture]('+media+')\r\nemail: team@example.test',
  coverUrl:banner,config:{topic:'activity',whitelist:false,cover:banner},configState:'ready',configText:'topic: activity\nwhitelist: false\ncover: '+banner+'\n',
  headSha:'eff24933566442b13db33ea82b5292a0736bbb1b',configSha:'b8d969c44a31d3af37c2d6a3f5615c9639ae66cf',defaultBranch:'main',allowedRepositories:[]}
 let checks=0,actor=null,installation='unknown',capability='denied',sourceError=false,noCover=false,inherited=false
 const reads=[]
 const personalReads=[],fileWrites=[]
 let readmeSha='d'.repeat(40)
 const makeApi=()=>createTopicPageApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  if(u.pathname==='/api/repo-config'&&init.method==='POST'){
   const body=JSON.parse(init.body);fileWrites.push(body)
   assert.equal(body.action,'save_readme');assert.equal(body.actorId,actor);assert.equal(body.expectedRepoId,50);assert.equal(body.expectedHeadSha,snapshot.headSha);assert.equal(body.expectedFileSha,readmeSha);assert.equal(body.branch,'main');assert.equal(body.confirmed,true)
   snapshot.readme=body.content;readmeSha='e'.repeat(40);snapshot.headSha='f'.repeat(40)
   return Response.json({state:'file_committed',path:'README.md',branch:'main',headSha:snapshot.headSha,commitSha:snapshot.headSha,fileSha:readmeSha})
  }
  assert.equal(init.method||'GET','GET');reads.push(u.pathname)
  if(u.pathname==='/api/github-session'){
   const body=sessionWire(!!actor,actor)
   if(body.authenticated)body.accountInstallation={state:installation}
   return Response.json(body)
  }
  assert.equal(u.searchParams.get('owner'),'sample');assert.equal(u.searchParams.get('repo'),'repo')
  if(u.pathname==='/api/repo-config'){
   assert.equal(u.searchParams.get('view'),'readme');assert.equal(Number(u.searchParams.get('actorId')),actor)
   return Response.json({state:'readme_file',actorId:actor,repositoryId:50,branch:'main',headSha:snapshot.headSha,protectedBranch:false,canSaveProfile:false,canSaveFiles:true,readme:{state:'ready',sha:readmeSha,text:snapshot.readme}},{headers:{'X-LabourChain-Repository-Access':'installed'}})
  }
  if(u.pathname==='/api/topic-page')return sourceError?Response.json({error:'受控活动读取失败',stage:'config'},{status:422}):Response.json(noCover?{...snapshot,coverUrl:null,config:{topic:'activity',whitelist:false},configText:'topic: activity\nwhitelist: false\n',...(inherited&&u.searchParams.get('view')==='display'?{effectiveBanner:{state:'configured',source:'venture',url:banner}}:{})}:snapshot)
  if(u.pathname==='/api/topic-projects'){
   if(u.searchParams.get('view')==='participation_my_project'){
    personalReads.push(u.searchParams.get('actorId'))
    assert.equal(Number(u.searchParams.get('actorId')),actor)
    return Response.json({state:'my_project',match:'none',actorId:actor,sourceId:50,sourceHead:snapshot.headSha,topic:'activity'})
   }
   assert.equal(u.searchParams.get('head'),snapshot.headSha)
   return Response.json({page:1,offset:0,perPage:100,totalCount:0,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[]})
  }
  assert.equal(u.pathname,'/api/topic-config');assert.equal(u.searchParams.get('capability'),'1')
  assert.equal(Number(u.searchParams.get('actorId')),actor);checks++
  if(capability==='denied')return Response.json({error:'permission denied'},{status:403})
  return Response.json({state:'ready',target:'sample/repo',branch:'main',headSha:snapshot.headSha,fileSha:snapshot.configSha,mode:'commit',canSave:true,...(typeof capability==='object'?capability:{})})
 })
 const makeRuntime=()=>{const api=makeApi();return pluginRuntime([createTopicPagePlugin(api),createRepoConfigPlugin(undefined,{topicApi:api})])}
 let runtime=await makeRuntime()
 let view=await mounted(h(MemoryRouter,{initialEntries:['/topic/sample/repo']},h(App,{ui:runtime.ui})))
 const back=()=>[...view.host.querySelectorAll('nav[aria-label="面包屑"] a')].find(a=>a.textContent==='活动主页')
 const noEditor=()=>{
  assert.equal(view.host.querySelector('#topic-config-topic'),null)
  assert.equal(view.host.querySelector('#topic-config-cover'),null)
  assert.equal(view.host.querySelector('[role="switch"]'),null)
  assert.ok(![...view.host.querySelectorAll('button')].some(b=>b.textContent==='保存设置'))
  assert.equal(view.host.querySelector('textarea'),null)
  assert.equal(view.host.querySelector('[aria-label="Topic YAML 只读预览"]'),null)
 }
 try{
  await expectLoaded(view.host,/暂无项目/,'public introduction');noEditor()
  assert.equal(checks,0)
  const assertParticipation=()=>{
   assert.equal([...view.host.querySelectorAll('a')].find(a=>a.textContent==='创建项目')?.getAttribute('href'),'/repository-create?topic=activity&sourceOwner=sample&sourceRepo=repo')
   assert.ok(![...view.host.querySelectorAll('button')].some(b=>b.textContent==='添加已有项目'))
   assert.ok(![...view.host.querySelectorAll('a')].some(a=>a.textContent==='我的项目'))
  }
  assertParticipation();assert.equal(personalReads.length,0)
  const image=view.host.querySelector('img[src="'+banner+'"]');assert.ok(image);assert.equal(image.getAttribute('referrerpolicy'),'no-referrer')
  const initialReads=reads.length
  for(const [naturalWidth,naturalHeight,shape] of [[2340,1000,'landscape'],[1600,900,'landscape'],[5000,800,'wide'],[600,1400,'portrait'],[4000,1000,'landscape'],[4001,1000,'wide'],[1250,1000,'landscape'],[1249,1000,'portrait']]){
   Object.defineProperties(image,{naturalWidth:{configurable:true,value:naturalWidth},naturalHeight:{configurable:true,value:naturalHeight}})
   await act(async()=>image.dispatchEvent(new Event('load')))
   assert.equal(view.host.querySelector('img[src="'+banner+'"]'),image)
   assert.equal(image.closest('[data-cover-shape]').getAttribute('data-cover-shape'),shape)
   assert.equal(view.host.querySelector('h1').textContent,'Activity')
   assert.equal(view.host.querySelector('a[href="https://github.com/sample/repo"]'),null);assertParticipation()
  }
  assert.equal(reads.length,initialReads)
  await act(async()=>image.dispatchEvent(new Event('error')));assert.equal(view.host.querySelector('img[src="'+banner+'"]'),null)
  assert.equal(view.host.querySelector('[data-cover-shape]').getAttribute('data-cover-shape'),'none')
  assert.equal(reads.length,initialReads);assertParticipation()
  assert.doesNotMatch(view.host.textContent,/活动配置预览|活动管理 · 项目配置|检查活动管理权限|展示符合活动条件/)
  let intro=view.host.querySelector('[aria-label="活动简介"]')
  assert.ok(intro)
  assert.equal(intro.querySelector('img')?.getAttribute('src'),media)
  assert.ok(intro.querySelector('a[href="https://example.test/details"]'))
  assert.equal([...view.host.querySelectorAll('button')].find(b=>/活动简介/.test(b.textContent)),undefined)
  // Explicit false retains the existing compact mode.
  snapshot.config={...snapshot.config,fullDescription:false};snapshot.configText+='full-description: false\n'
  await act(async()=>view.host.querySelector('button[aria-label="刷新项目"]').click());await expectLoaded(view.host,/First soft line/,'compact introduction')
  intro=view.host.querySelector('[aria-label="活动简介"]')
  assert.match(intro.textContent,/First soft line\nhard break/)
  assert.equal(intro.querySelector('strong').textContent,'First')
  assert.equal(intro.querySelector('a[href^="javascript:"]'),null)
  assert.equal(intro.querySelector('img'),null)
  assert.match(view.host.textContent,/邮箱：team@example.test/)
  const toggle=()=>[...view.host.querySelectorAll('button')].find(b=>/活动简介/.test(b.textContent))
  // jsdom cannot lay out text: control the observable browser measurement, not CSS internals.
  Object.defineProperties(intro,{scrollHeight:{configurable:true,value:120},clientHeight:{configurable:true,value:60}})
  await act(async()=>window.dispatchEvent(new Event('resize')))
  assert.equal(toggle().getAttribute('aria-expanded'),'false')
  assert.equal(intro.querySelector('a'),null)
  assert.equal(intro.querySelector('img'),null)
  await act(async()=>toggle().click())
  assert.equal(toggle().getAttribute('aria-expanded'),'true')
  assert.ok(intro.querySelector('a[href="https://example.test/details"]'))
  assert.equal(intro.querySelector('a[href^="javascript:"]'),null)
  assert.equal(intro.querySelector('img').getAttribute('src'),media)
  await act(async()=>toggle().click())
  assert.equal(toggle().getAttribute('aria-expanded'),'false')
  assert.equal(intro.querySelector('a'),null)
  assert.equal(intro.querySelector('img'),null)
  Object.defineProperty(intro,'scrollHeight',{configurable:true,value:60})
  await act(async()=>window.dispatchEvent(new Event('resize')))
  assert.equal(toggle(),undefined)
  assert.ok(intro.querySelector('a[href="https://example.test/details"]'))
  const originalReadme=snapshot.readme;snapshot.readme='# Activity'
  await act(async()=>view.host.querySelector('button[aria-label="刷新项目"]').click());await expectLoaded(view.host,/暂无项目/,'empty introduction')
  assert.equal(view.host.querySelector('[aria-label="活动简介"]'),null);assert.equal(toggle(),undefined)
  snapshot.readme=originalReadme
  await act(async()=>view.host.querySelector('button[aria-label="刷新项目"]').click());await expectLoaded(view.host,/First soft line/,'restored introduction')
  assert.equal(checks,0)
  const gear=()=>view.host.querySelector('a[aria-label="活动设置"]')
  const change=async()=>{await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))}
  actor=1;installation='not_installed';await change();assert.equal(checks,0);assert.equal(gear(),null);noEditor();assert.equal(personalReads.length,0)
  installation='installed';await change();assert.equal(checks,1);assert.equal(gear(),null);noEditor();assertParticipation();assert.equal(personalReads.length,1)
  for(const mismatch of [{target:'sample/other'},{branch:'other'},{headSha:'1a'.repeat(20)},{fileSha:null},{canSave:false}]){
   const before=checks;capability=mismatch;await change();assert.equal(checks,before+1);assert.equal(gear(),null);noEditor()
  }
  capability='allowed';await change();assert.equal(checks,7);assert.equal(gear().getAttribute('href'),'/sample/repo/config/topic')
  noEditor()
  actor=null;installation='unknown';await change();assert.equal(gear(),null);noEditor();assert.equal(checks,7)
  actor=1;installation='installed';await change();assert.equal(checks,8);noEditor()
  await act(async()=>gear().click());await expectLoaded(view.host,/活动设置/,'gear settings navigation')
  assert.equal(view.host.querySelector('h1').textContent,'活动设置');assert.equal(checks,8);noEditor()
  assert.equal(back().getAttribute('href'),'/topic/sample/repo')
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='检查活动管理权限').click());await expectLoaded(view.host,/保存设置/,'explicit settings capability');assert.equal(checks,9);assert.equal(view.host.querySelector('#topic-config-topic').value,'activity');assert.equal(view.host.querySelector('#topic-config-cover').value,banner);assert.equal(view.host.querySelector('[role="switch"]').checked,false);assert.ok([...view.host.querySelectorAll('button')].some(b=>b.textContent==='保存设置'));assert.equal(view.host.querySelector('textarea'),null)
  assert.equal(reads.filter(p=>p==='/api/repo-config').length,0)
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='编辑活动详细介绍').click());await expectLoaded(view.host,/保存详细介绍/,'activity README editor')
  assert.equal(reads.filter(p=>p==='/api/repo-config').length,1);assert.equal(view.host.querySelector('#profile-readme').value,snapshot.readme.replace(/\r\n/g,'\n'));assert.equal(view.host.querySelector('#profile-display-name'),null)
  const originalConfig=snapshot.configText,originalConfigSha=snapshot.configSha
  await act(async()=>{const input=view.host.querySelector('#profile-readme');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'# Activity\n\nUpdated event introduction');input.dispatchEvent(new Event('input',{bubbles:true}))})
  assert.ok([...view.host.querySelectorAll('button')].find(b=>b.textContent==='保存设置').disabled)
  const previousConfirm=window.confirm;window.confirm=()=>true
  try{await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='保存详细介绍').click());await expectLoaded(view.host,/检查活动管理权限/,'activity introduction committed and refreshed')}finally{window.confirm=previousConfirm}
  assert.equal(fileWrites.length,1);assert.equal(fileWrites[0].content,'# Activity\r\n\r\nUpdated event introduction');assert.equal(snapshot.configText,originalConfig);assert.equal(snapshot.configSha,originalConfigSha)
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='检查活动管理权限').click());await expectLoaded(view.host,/文件已保存/,'independent activity file receipt')
  await act(async()=>back().click());await expectLoaded(view.host,/暂无项目/,'return from authorized settings')
  assert.equal(view.host.querySelector('h1').textContent,'Activity');noEditor()
  // Fresh settings entries must have a real destination, independent of history or permission.
  for(const variant of ['anonymous','denied','error','inherited']){
   await view.close();await runtime.dispose();actor=['anonymous','inherited'].includes(variant)?null:1;installation=actor?'installed':'unknown';capability='denied';sourceError=variant==='error';inherited=variant==='inherited';noCover=variant==='anonymous'||inherited
   runtime=await makeRuntime();const initial=reads.length,initialChecks=checks
   view=await mounted(h(MemoryRouter,{initialEntries:['/sample/repo/config/topic']},h(App,{ui:runtime.ui})))
   await expectLoaded(view.host,variant==='error'?/受控活动读取失败/:!actor?/登录 GitHub 后核验/:/检查活动管理权限/,'direct settings '+variant)
   assert.equal(checks,initialChecks);noEditor()
   assert.equal(reads.slice(initial).filter(p=>p==='/api/topic-page').length,1)
   assert.equal(reads.slice(initial).filter(p=>p==='/api/topic-projects').length,0)
   const before=checks
   if(variant==='denied'){
    await act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent==='检查活动管理权限').click())
    await expectLoaded(view.host,/permission denied/,'denied settings')
    assert.equal(checks,before+1);noEditor()
    await act(async()=>view.host.querySelector('[aria-label="重新读取活动配置"]').click())
    await expectLoaded(view.host,/检查活动管理权限/,'refreshed direct settings')
    assert.equal(checks,before+1);noEditor()
   }else assert.equal(checks,before)
   assert.equal(back().getAttribute('href'),'/topic/sample/repo')
   assert.equal(view.host.querySelectorAll('nav[aria-label="面包屑"] a').length,1)
   sourceError=false
   await act(async()=>back().click());await expectLoaded(view.host,/暂无项目/,'return from direct settings '+variant)
   assert.equal(view.host.querySelector('h1').textContent,'Activity');noEditor();assertParticipation()
   if(inherited){
    const inheritedImage=view.host.querySelector('img[src="'+banner+'"]');assert.ok(inheritedImage)
    const beforeError=reads.length;await act(async()=>inheritedImage.dispatchEvent(new Event('error')))
    assert.equal(reads.length,beforeError)
   }
   if(noCover){assert.equal(view.host.querySelector('img[src="'+banner+'"]'),null);assert.equal(view.host.querySelector('[data-cover-shape]').getAttribute('data-cover-shape'),'none')}
  }
 }finally{await view.close();await runtime.dispose()}
})

test('production registers source route only; direct slug is confined to Playground', async () => {
  const {createTopicPagePlugin}=await vite.ssrLoadModule('/plugins/topic-page/src/index.tsx')
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const runtime=await pluginRuntime(createTopicPagePlugin())
  try{
    const registered=runtime.ui.getSnapshot().filter(row=>'path' in row).map(row=>row.path)
    assert.deepEqual(registered,['/topic/:owner/:repo'])
    const routes=registered.map(path=>({path}))
    assert.equal(matchRoutes(routes,'/topic/dsh-plugin'),null)
    assert.equal(matchRoutes(routes,'/topic/sample/repo')?.at(-1)?.route.path,
      '/topic/:owner/:repo')
  }finally{await runtime.dispose()}
  let requests=0
  const api=createTopicPageApi(async()=>{requests++;throw Error('unexpected network')})
  await assert.rejects(api.getProjects({topic:'dsh-plugin'},1,new AbortController().signal),
    {status:400,stage:'route'})
  assert.equal(requests,0)
})

test('Topic slug direct/refresh/back/forward and invalid slug remain isolated', isolatedFixture(async () => {
  const runtime = await start('topic-page')
  const basename = '/playground/topic-page'
  const slugPath = basename + '/topic/dsh-plugin'
  const props = { ui: runtime.ui }
  function Controls() {
    const navigate = useNavigate()
    return h('div', null,
      h('button', { id: 'source-nav',
        onClick: () => navigate('/topic/sample/repo') }, '来源模式'),
      h('button', { id: 'back-nav', onClick: () => navigate(-1) }, '上一页'),
      h('button', { id: 'forward-nav', onClick: () => navigate(1) }, '下一页'))
  }
  try {
    const direct = await mounted(h(MemoryRouter, {
      initialEntries: [slugPath], basename,
    }, h(Controls), h(App, props)))
    try {
      await expectLoaded(direct.host, /GitHub Topic：dsh-plugin/, 'slug direct')
      assert.doesNotMatch(direct.host.textContent, /保存设置|报告问题/)
      const slugList=await expectMasonry(direct.host, 'source-less Topic Masonry')
      assert.ok(slugList.querySelectorAll('[data-topic-masonry-item]').length > 0)
      assert.ok([...slugList.children].every(child => child.getAttribute('role') === 'listitem'))
      assert.equal(direct.host.querySelector('details'), null,
        'source-less Topic must not expose source configuration')
      assert.equal(direct.host.querySelectorAll('h1').length, 1)
      await act(async () => {
        direct.host.querySelector('#source-nav').click()
        await sleep(80)
      })
      await expectLoaded(direct.host, /Topic 样例活动/, 'source navigation')
      const sourceList=await expectMasonry(direct.host, 'source Topic Masonry')
      assert.ok(sourceList.querySelectorAll('[data-topic-masonry-item]').length > 0)
      assert.doesNotMatch(direct.host.textContent,/活动配置预览|活动管理 · 项目配置|检查活动管理权限/)
      await act(async () => {
        direct.host.querySelector('#back-nav').click()
        await sleep(80)
      })
      await expectLoaded(direct.host, /GitHub Topic：dsh-plugin/, 'back to slug')
      await act(async () => {
        direct.host.querySelector('#forward-nav').click()
        await sleep(80)
      })
      await expectLoaded(direct.host, /Topic 样例活动/, 'forward to source')
    } finally { await direct.close() }
    const refresh = await mounted(h(MemoryRouter, {
      initialEntries: [slugPath], basename,
    }, h(App, props)))
    try {
      await expectLoaded(refresh.host, /GitHub Topic：dsh-plugin/, 'slug refresh')
    } finally { await refresh.close() }
    const invalid = await mounted(h(MemoryRouter, {
      initialEntries: [basename + '/topic/bad_slug'], basename,
    }, h(App, props)))
    try {
      await expectLoaded(invalid.host, /GitHub Topic slug 无效/, 'invalid slug')
      assert.doesNotMatch(invalid.host.textContent, /保存设置|报告问题/)
    } finally { await invalid.close() }
  } finally { await runtime.dispose() }
}))

test('generic UI owns no Header; host may explicitly place theme and session controls',isolatedFixture(async()=>{
 const runtime=await start('repo-home',true)
 try{
  const wrap=element=>h(MemoryRouter,{initialEntries:['/playground/repo-home/sample/repo'],
    basename:'/playground/repo-home'},element)
  const plain=await mounted(wrap(h(App,{ui:runtime.ui})))
  try{
   await expectLoaded(plain.host,/团队成员/,'composed fixture')
   assert.equal(plain.host.querySelector('nav[aria-label="平台导航"]'),null)
   assert.equal(plain.host.querySelector('button[aria-label*="切换为"]'),null)
   const link=plain.host.querySelector('a[href="/playground/repo-home/sample/repo/channels"]')
   assert.equal(link,null)
   assert.ok(plain.host.querySelector('a[href="/playground/repo-home/sample/repo/members"]'))
  }finally{await plain.close()}
  const channel=await mounted(h(MemoryRouter,{initialEntries:['/playground/repo-home/sample/repo/channels'],basename:'/playground/repo-home'},h(App,{ui:runtime.ui})))
  try{await expectLoaded(channel.host,/暂无进行中的讨论/,'direct channel route remains available')}finally{await channel.close()}
  const withHost=await mounted(wrap(h(App,{ui:runtime.ui},h('header',null,h(ThemeToggle)))))
  try{assert.ok(withHost.host.querySelector('button[aria-label*="切换为"]'))}
  finally{await withHost.close()}
 }finally{await runtime.dispose()}
}))

test('real Public runtime deep link and back navigation survive repeated cached pagehide events',async()=>{
 const {startRuntime}=await vite.ssrLoadModule('/apps/playground/src/runtime.tsx')
 const {disposeOnPageExit}=await vite.ssrLoadModule('/apps/playground/src/runtime-lifecycle.ts')
 const original=globalThis.fetch
 const requests=[]
 globalThis.fetch=async(url,init)=>{
  const path=String(url)
  requests.push(path)
  assert.notEqual(init?.method,'POST')
  if(path==='/api/github-session')return Response.json({authenticated:false})
  if(path==='/api/repo-home?owner=sample&repo=repo')return Response.json(projectData('sample','repo'),{headers:{'X-LabourChain-Repository-Access':'installed'}})
  if(path==='/api/issues?owner=sample&repo=repo&view=ready')return Response.json({readiness:readyEvidence('sample','repo'),issues:[
    {number:1,title:'Real runtime controlled read',comments:0,html_url:'https://github.com/sample/repo/issues/1'}]},{headers:{'X-LabourChain-Repository-Access':'installed'}})
  throw Error('Unexpected request '+path)
 }
 let runtime,view,unbind,disposal,disposeCalls=0
 try{
  runtime=await startRuntime()
  unbind=disposeOnPageExit(()=>{disposeCalls++;return (disposal=runtime.dispose())})
  function Back(){const nav=useNavigate();return h('button',{id:'history-back',onClick:()=>nav(-1)},'测试返回')}
  view=await mounted(h(MemoryRouter,{initialEntries:['/installation-probe.html?setup_action=install']},h(Back),h(App,{ui:runtime.ui})))
  assert.match(view.host.textContent,/页面不存在或暂未提供/)
  await act(async()=>view.host.querySelector('a[href="/"]').click())
  await expectLoaded(view.host,/公开插件 Playground/,'real root after NotFound')
  const field=view.host.querySelector('input[type="url"]')
  await act(async()=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'https://github.com/sample/repo/issues')
   field.dispatchEvent(new Event('input',{bubbles:true}))
  })
  await act(async()=>view.host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
  await expectLoaded(view.host,/Real runtime controlled read/,'resource from real root')
  assert.ok(requests.includes('/api/issues?owner=sample&repo=repo&view=ready'))
  assert.ok(!requests.some(url=>url.startsWith('/api/repo-home?')),'formal discussion list must not read the full homepage')
  assert.ok(!requests.some(url=>url.includes('installation-probe')))
  for(let i=0;i<2;i++){
   await act(async()=>{
    window.dispatchEvent(new window.PageTransitionEvent('pagehide',{persisted:true}))
    window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true}))
   })
   assert.equal(disposeCalls,0)
   assert.match(view.host.textContent,/Real runtime controlled read/)
   assert.doesNotMatch(view.host.textContent,/页面不存在或暂未提供/)
  }
  await act(async()=>view.host.querySelector('#history-back').click())
  await expectLoaded(view.host,/公开插件 Playground/,'back to real root')
  await act(async()=>{
   window.dispatchEvent(new window.PageTransitionEvent('pagehide',{persisted:false}))
   await disposal
  })
  assert.equal(disposeCalls,1)
  await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pagehide',{persisted:false})))
  assert.equal(disposeCalls,1)
 }finally{unbind?.();await view?.close();if(runtime)await (disposal??runtime.dispose());globalThis.fetch=original}
})
test('ordinary links never reinterpret a Topic namespace collision',async()=>{
 const {RepositoryLink}=await vite.ssrLoadModule('/plugins/repo-issues/src/RepositoryLink.tsx')
 const view=await mounted(h(MemoryRouter,null,h('div',null,
  h(RepositoryLink,{to:'/topic/repo/config'},'配置'),
  h(RepositoryLink,{to:'/topic/repo/issues'},'列表'),
  h(RepositoryLink,{to:'/topic/repo/issues/1'},'Issue'),
  h(RepositoryLink,{to:'/topic/repo'},'项目'),
  h(RepositoryLink,{to:'/assets/repo'},'静态路径'))))
 try{
  assert.deepEqual([...view.host.querySelectorAll('a')].map(a=>a.getAttribute('href')),['/topic/repo/issues/1','/topic/repo'])
  assert.equal((view.host.textContent.match(/站内路径不可用/g)||[]).length,3)
 }finally{await view.close()}
})

test('Channel HTTP failure is not displayed as an empty successful page; retry uses the same repository',async()=>{
  const {createChannelPlugin}=await vite.ssrLoadModule('/plugins/channel/src/index.tsx')
  const {createChannelApi}=await vite.ssrLoadModule('/plugins/channel/src/service.ts')
  const requests=[]
  const api=createChannelApi(async(address,init)=>{
    const url=new URL(address,'https://local.test')
    assert.equal(url.pathname,'/api/repo-channels')
    assert.deepEqual(Object.fromEntries(url.searchParams),{owner:'sample',repo:'repo'})
    requests.push(url.href)
    if(requests.length===1)return Response.json({error:'controlled upstream failure'},{status:503})
    return Response.json({state:'ready',branch:'main',channels:[{name:'discussion',label:'channel:discussion',
      issue:{number:4,title:'Recovered discussion',createdAt:'2026-11-01T00:00:00Z',comments:1,author:'writer'}}]},{headers:{'X-LabourChain-Repository-Access':'installed'}})
  })
  const runtime=await pluginRuntime(createChannelPlugin(api,{getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('anonymous verify')}},fixtureProjectApi))
  let view
  try{
    view=await mounted(h(MemoryRouter,{initialEntries:['/sample/repo/channels']},h(App,{ui:runtime.ui})))
    await expectLoaded(view.host,/controlled upstream failure/,'failure')
    assert.equal(view.host.querySelector('a[href="/sample/repo/issues/4"]'),null)
    assert.doesNotMatch(view.host.textContent,/暂无进行中的讨论/)
    const retry=[...view.host.querySelectorAll('button')].find(x=>x.textContent==='重试读取')
    assert.ok(retry)
    await act(async()=>retry.click())
    await expectLoaded(view.host,/Recovered discussion/,'recovery')
    assert.equal(requests.length,2)
    assert.ok(view.host.querySelector('a[href="/sample/repo/issues/4"]'))
  }finally{await view?.close();await runtime.dispose()}
})

function assertCreationProfileFields(host){
 const name=host.querySelector('#repository-name'),description=host.querySelector('#repository-description')
 assert.ok(name&&description)
 assert.ok(name.labels.length>0&&[...name.labels].some(label=>label.textContent.trim()))
 assert.ok(description.labels.length>0&&[...description.labels].some(label=>label.textContent.trim()))
 assert.equal(name.required,true);assert.equal(name.maxLength,100);assert.equal(description.required,false)
 assert.equal(description.tagName,'TEXTAREA')
 const controls=[...name.form.elements];assert.ok(controls.indexOf(name)<controls.indexOf(description))
 const meta=host.querySelector('#'+description.getAttribute('aria-describedby'))
 assert.ok(meta)
 assert.match(meta.textContent,/0\/350/)
 assert.ok(host.querySelector('#repository-name-help'))
}

test('Repository creation actual route: cancel, conflict, unknown remount, identity isolation and trusted navigation',isolatedFixture(async()=>{
 const {createRepositoryCreatePlugin}=await vite.ssrLoadModule('/plugins/repository-create/src/index.tsx')
 const {createRepositoryCreateApi}=await vite.ssrLoadModule('/plugins/repository-create/src/service.ts')
 const {readWriteCheck,putWriteCheck}=await vite.ssrLoadModule('/plugins/shared/src/write-check.ts')
 let actor=42,login='sample',mode='conflict',posts=0,reads=0,sessionWait=null,lastRequest=null
 const api=createRepositoryCreateApi(async(address,init={})=>{
  const url=new URL(address,'https://local.test')
  if(url.pathname==='/api/github-session'){if(sessionWait)await sessionWait;return Response.json(actor?{authenticated:true,user:{id:actor,login,avatarUrl:null},accountInstallation:{state:'installed'}}:{authenticated:false})}
  assert.equal(url.pathname,'/api/repos')
  if(init.method!=='POST'){reads++;return Response.json({state:'repository_unavailable'})}
  posts++;const body=JSON.parse(init.body);lastRequest=body
  assert.equal(body.actorId,actor);assert.equal(body.expectedLogin,login);assert.equal(body.confirmed,true)
  assert.equal(init.headers['X-LabourChain-Write'],'1')
  if(mode==='conflict')return Response.json({error:'该名称已被使用',state:'name_conflict',outcomeUnknown:false},{status:422})
  if(mode==='unknown')return Response.json({error:'unknown',state:'unknown',outcomeUnknown:true},{status:502})
  if(typeof mode==='function')return mode()
  const full=login+'/'+body.name
  return Response.json({state:'created',repository:{id:77,owner:{id:actor,login,type:'User'},name:body.name,full_name:full,
    html_url:'https://github.com/'+full,private:false,visibility:'public',has_issues:true,default_branch:'develop'}},{status:201})
 })
 const {createRepoHomePlugin}=await vite.ssrLoadModule('/plugins/repo-home/src/index.tsx')
 const branches=[];let homeAvailable=false
 const homeApi={getHome:async(owner,repo,branch)=>{branches.push([owner,repo,branch]);if(homeAvailable)return {...projectData(owner,repo),repositoryAccess:'unconfirmed',venture:{state:'config_missing'},readme:{state:'ready',path:'README.md',content:'Created project README'}};throw Error('controlled read failure')},getFeed:async()=>({page:1,hasMore:false,items:[],repositoryAccess:'unconfirmed'}),getCapability:async()=>{throw Error('unexpected capability')},register:async()=>{throw Error('unexpected register')}}
 const runtime=await pluginRuntime([createRepositoryCreatePlugin(api),createRepoHomePlugin(homeApi,{creationApi:api,configApi:{getSessionActor:async()=>actor||null,getAppSession:async()=>appSession(!!actor,actor)},issueApi:{getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('unexpected verify')}}})])
 const open=(path='/repository-create')=>mounted(h(MemoryRouter,{initialEntries:[path]},h(App,{ui:runtime.ui})))
 let view
 const fill=async(id,value)=>act(async()=>{
  const field=view.host.querySelector(id)
  const proto=field.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}))
 })
 const submit=()=>act(async()=>view.host.querySelector('button[type=submit]').click())
 const click=label=>act(async()=>[...view.host.querySelectorAll('button')].find(b=>b.textContent===label).click())
 const scope={actor:42,owner:'sample',repo:'demo',kind:'repository-create'}
 window.sessionStorage.clear()
 try{
  view=await open();await expectLoaded(view.host,/@sample/,'creation actor');assertCreationProfileFields(view.host)
  await fill('#repository-name','demo');await fill('#repository-description','private draft')
  const proto=Object.getPrototypeOf(window.sessionStorage),originalSet=proto.setItem
  try{proto.setItem=function(){throw Error('blocked storage')};await submit();assert.equal(posts,0)}finally{proto.setItem=originalSet}
  await view.close();view=await open();await expectLoaded(view.host,/@sample/,'storage restored')
  await fill('#repository-name','demo')
  await fill('#repository-description','😀'.repeat(351))
  assert.equal(view.host.querySelector('#repository-description').value,'😀'.repeat(350))
  assert.match(view.host.textContent,/350\/350/)
  await fill('#repository-description','private draft')
  const crumbs=()=>view.host.querySelector('nav[aria-label="面包屑"]')
  assert.ok(crumbs().querySelector('[aria-current="page"]'))
  const options=view.host.querySelector('[aria-label="固定初始化选项"]')
  assert.ok(options)
  assert.equal(options.querySelector('input,button,[role="switch"]'),null)
  let cancelPrompts=0
  window.confirm=()=>{cancelPrompts++;return false}
  await click('打开项目');await click('取消')
  assert.equal(cancelPrompts,2)
  assert.equal(view.host.querySelector('#repository-name').value,'demo')
  assert.equal(view.host.querySelector('#repository-description').value,'private draft')
  await submit();assert.equal(posts,0)
  window.confirm=()=>true;await click('打开项目')
  assert.equal(view.host.querySelector('#repository-name'),null)
  await view.close();view=await open();await expectLoaded(view.host,/@sample/,'return after cancel')
  await fill('#repository-name','demo');await fill('#repository-description','private draft\nsecond line')
  let releaseCreate
  mode=()=>new Promise(resolve=>{releaseCreate=resolve})
  await submit()
  assert.equal(posts,1);assert.equal(lastRequest.description,'private draft\nsecond line')
  assert.equal(crumbs().querySelector('button'),null)
  assert.equal([...view.host.querySelectorAll('button')].some(b=>b.textContent==='取消'),false)
  assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
  await act(async()=>releaseCreate(Response.json({error:'该名称已被使用',state:'name_conflict',outcomeUnknown:false},{status:422})))
  await expectLoaded(view.host,/该名称已被使用/,'conflict')
  assert.ok(crumbs().querySelector('button'))
  assert.equal(posts,1);assert.equal(readWriteCheck(scope),null)
  mode='unknown';await submit();await expectLoaded(view.host,/创建结果尚未确认/,'unknown')
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  assert.doesNotMatch(Object.keys(window.sessionStorage).map(k=>window.sessionStorage.getItem(k)).join(' '),/private draft/)
  putWriteCheck({...scope,repo:'other'},{state:'pending'})
  await view.close();view=await open();await expectLoaded(view.host,/暂时无法确认项目是否创建成功/,'remount pending')
  assert.equal(view.host.querySelector('#repository-description').value,'')
  await fill('#repository-name','demo');assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
  assert.ok(view.host.querySelector('a[href="https://github.com/sample/other"]'))
  await fill('#repository-name','another');assert.equal(view.host.querySelector('button[type=submit]').disabled,false)
  await fill('#repository-name','demo');assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
  await act(async()=>view.host.querySelector('button[aria-label="重新检查项目 sample/demo"]').click())
  assert.equal(reads,1);assert.equal(posts,2);assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  assert.deepEqual(readWriteCheck({...scope,repo:'other'}),{state:'pending'})
  actor=43;await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})));await expectLoaded(view.host,/@sample/,'new actor')
  assert.doesNotMatch(view.host.textContent,/创建结果尚未确认|暂时无法确认项目是否创建成功/);assert.equal(view.host.querySelector('#repository-name').value,'')
  await fill('#repository-name','demo')
  mode='success';await submit();await expectLoaded(view.host,/项目已创建/,'verified receipt')
  const success=view.host.querySelector('[aria-label="创建成功"]')
  assert.ok(success);assert.deepEqual([...success.querySelectorAll('a')].map(a=>a.getAttribute('href')),['/sample/demo','https://github.com/sample/demo'])
  assert.equal(view.host.querySelector('#repository-name'),null)
  assert.equal(view.host.querySelector('button[type=submit]'),null)
  assert.equal(view.host.querySelectorAll('[aria-label="创建成功"]').length,1)

  assert.deepEqual(branches,[]);assert.equal(posts,3)
  await act(async()=>success.querySelector('a[href="/sample/demo"]').click())
  await expectLoaded(view.host,/暂时无法打开此项目/,'independent read failure')
  await expectLoaded(view.host,/项目已创建，内容暂未加载/,'trusted receipt fallback')
  assert.ok([...view.host.querySelectorAll('button')].some(b=>b.textContent==='重新读取'))
  assert.ok(view.host.querySelector('a[href="https://github.com/sample/demo"]'))
  assert.doesNotMatch(view.host.textContent,/默认分支|develop/)
  assert.deepEqual(branches,[['sample','demo','develop']])
  assert.deepEqual(readWriteCheck({...scope,actor:43}),{state:'confirmed',source:'https://github.com/sample/demo',defaultBranch:'develop'})
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  assert.equal(posts,3)
  // A delayed receipt identity cannot stop independent project reads.
  await view.close();let releaseSession
  sessionWait=new Promise(resolve=>{releaseSession=resolve})
  view=await open('/sample/demo');await expectLoaded(view.host,/暂时无法打开此项目/,'public read before session')
  assert.doesNotMatch(view.host.textContent,/项目已创建/)
  assert.deepEqual(branches.at(-1),['sample','demo','develop'])
  await act(async()=>releaseSession());sessionWait=null
  assert.doesNotMatch(view.host.textContent,/项目已创建/)
  await view.close();homeAvailable=true;view=await open({pathname:'/sample/demo',state:{creationHandoff:true,creationReceiptShown:true}});await expectProjectReadme(view.host,/Created project README/,'independent README')
  assert.doesNotMatch(view.host.textContent,/项目已创建/,'successful home does not repeat the receipt already shown')
  await view.close();view=await open({pathname:'/sample/demo',state:{creationHandoff:true}});await expectProjectReadme(view.host,/Created project README/,'legacy handoff README')
  await expectLoaded(view.host,/项目已创建/,'legacy recovery handoff still shows the receipt')
  assert.equal(view.host.querySelector('a[href="/sample/demo/channels"]'),null)
  await view.close();view=await open('/sample/demo');await expectProjectReadme(view.host,/Created project README/,'direct README');assert.doesNotMatch(view.host.textContent,/项目已创建/);homeAvailable=false
  await view.close();actor=44;view=await open('/sample/demo');await expectLoaded(view.host,/暂时无法打开此项目/,'different actor public read')
  assert.doesNotMatch(view.host.textContent,/项目已创建/)
  await view.close();actor=0;view=await open('/sample/demo');await expectLoaded(view.host,/暂时无法打开此项目/,'anonymous public read')
  assert.doesNotMatch(view.host.textContent,/项目已创建/)
  // Test definitive and contradictory responses against the real browser decoder and ledger.
  await view.close();actor=45;view=await open();await expectLoaded(view.host,/@sample/,'third actor')
  await fill('#repository-name','verify')
  const verifyScope={...scope,actor:45,repo:'verify'}
  for(const [status,body] of [[429,{state:'rate_limited',error:'controlled rate limit',outcomeUnknown:false}],[502,{state:'preflight_failed',error:'controlled preflight',outcomeUnknown:false}]]){
    mode=()=>Response.json(body,{status});const before=posts;await submit()
    await expectLoaded(view.host,status===429?host=>Boolean(host.querySelector('[role="alert"]')):new RegExp(body.error),'definitive rejection')
    if(status===429){const feedback=view.host.querySelector('[role="alert"]').textContent;assert.match(feedback,/无法.*创建项目/);assert.doesNotMatch(feedback,/结果未知|无法确认|核查/)}
    assert.equal(posts,before+1);assert.equal(readWriteCheck(verifyScope),null)
  }
  for(const [status,body] of [[502,{state:'preflight_failed',error:'contradiction',outcomeUnknown:true}],[429,{state:'rate_limited',error:'contradiction',outcomeUnknown:true}],[422,{}],[403,{state:'name_conflict',error:'wrong status',outcomeUnknown:false}]]){
    mode=()=>Response.json(body,{status});const before=posts;await submit()
    await expectLoaded(view.host,/创建结果尚未确认/,'ambiguous rejection')
    assert.deepEqual(readWriteCheck(verifyScope),{state:'pending'});assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
    await click('我已核查，允许再次提交');assert.equal(posts,before+1);assert.equal(readWriteCheck(verifyScope),null)
  }
  mode='success';let sets=0;const before=posts
  try{
    proto.setItem=function(...args){if(++sets===2)throw Error('receipt storage failed');return originalSet.apply(this,args)}
    await submit();await expectLoaded(view.host,/核查记录保存失败/,'confirmed creation with storage failure')
    assert.equal(sets,2);assert.equal(posts,before+1)
    assert.ok(view.host.querySelector('a[href="https://github.com/sample/verify"]'))
    assert.match(view.host.textContent,/项目已创建：sample\/verify/)
    assert.doesNotMatch(view.host.textContent,/默认分支|develop/)
    assert.doesNotMatch(view.host.textContent,/创建结果尚未确认|暂时无法确认项目是否创建成功/)
    assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
    assert.deepEqual(readWriteCheck(verifyScope),{state:'pending'})
  }finally{proto.setItem=originalSet}
 }finally{window.confirm=()=>true;await view?.close();await runtime.dispose();window.sessionStorage.clear();localStorage.removeItem('labourchain:display-branch:sample/demo')}
}))

test('registered configuration routes keep real parent links and local read recovery without writes or Topic search',async()=>{
 const {createRepoConfigPlugin}=await vite.ssrLoadModule('/plugins/repo-config/src/index.tsx')
 const {createTopicPagePlugin}=await vite.ssrLoadModule('/plugins/topic-page/src/index.tsx')
 const {createRepoConfigFixtureService}=await vite.ssrLoadModule('/apps/playground/src/config-fixture.ts')
 const {createTopicFixtureService}=await vite.ssrLoadModule('/apps/playground/src/topic-fixture.ts')
 const config=createRepoConfigFixtureService(new URLSearchParams(),()=>true)
 const topic=createTopicFixtureService(new URLSearchParams(),()=>false)
 let summaries=0,topicReads=0,searches=0,writes=0
 const topicTargets=[]
 const rejectWrite=async()=>{writes++;throw Error('unexpected write')}
 const configApi={...config,getSummary:async(...args)=>{summaries++;return config.getSummary(...args)},
  save:rejectWrite,sync:rejectWrite,initialize:rejectWrite,checkInitialization:rejectWrite,publish:rejectWrite}
 const topicApi={...topic,saveConfig:rejectWrite,submitReport:rejectWrite,
  getSnapshot:async(route,signal,refresh)=>{
   topicReads++;topicTargets.push(route.owner+'/'+route.repo)
   if(topicReads===1)throw Error('controlled Topic read failure')
   const snapshot=await topic.getSnapshot({owner:'sample',repo:'repo'},signal,refresh)
   return {...snapshot,repository:{owner:route.owner,name:route.repo,full_name:route.owner+'/'+route.repo,html_url:'https://github.com/'+route.owner+'/'+route.repo}}
  },getProjects:async()=>{searches++;throw Error('unexpected Topic search')}}
 const runtime=await pluginRuntime([createRepoConfigPlugin(configApi,{fixture:true,topicApi}),createTopicPagePlugin(topicApi)])
 const Controls=navigationControls('/sample/repo/config/labourchain')
 const view=await mounted(h(MemoryRouter,{initialEntries:['/sample/repo/config']},h(Controls),h(App,{ui:runtime.ui})))
 try{
  const crumbs=(host=view.host)=>host.querySelectorAll('nav[aria-label="面包屑"]')
  function check(current,parents,host=view.host){
   assert.equal(host.querySelectorAll('main').length,1);assert.equal(crumbs(host).length,1)
   assert.equal(crumbs(host)[0].querySelector('[aria-current="page"]').textContent,current)
   assert.deepEqual([...crumbs(host)[0].querySelectorAll('a')].map(a=>a.getAttribute('href')),parents)
   const headerButton=host.querySelector('h1').closest('header').querySelector('button')
   if(current==='项目互动')assert.equal(headerButton?.getAttribute('aria-label'),'重新读取当前设置')
   else assert.equal(headerButton,null)
  }
  await expectLoaded(view.host,/已配置/,'module summary')
  check('项目设置',['/sample/repo'])
  const refresh=()=>view.host.querySelector('button[aria-label="重新读取模块状态"]')

  const before=summaries;await act(async()=>refresh().click())
  await expectLoaded(view.host,/已配置/,'module summary retry');assert.equal(summaries,before+1)
  assert.equal(view.host.querySelector('a[aria-label="查看劳动协作"],a[href="/sample/repo/config/labourchain"]'),null)

  await act(async()=>view.host.querySelector('#target-nav').click())
  await expectLoaded(view.host,/劳动协作设置/,'LabourChain settings')
  check('劳动协作',['/sample/repo','/sample/repo/config'])
  assert.ok(view.host.querySelector('button[aria-label="重新读取劳动协作状态"]').closest('section'))
  await act(async()=>crumbs()[0].querySelector('a[href="/sample/repo/config"]').click())
  await expectLoaded(view.host,/项目功能/,'return to settings')
  await act(async()=>view.host.querySelector('a[aria-label="查看项目互动"]').click())
  await expectLoaded(view.host,/项目互动设置/,'Venture settings')
  check('项目互动',['/sample/repo','/sample/repo/config'])
  assert.ok(view.host.querySelector('button[aria-label="重新读取当前设置"]').closest('header'))
  await act(async()=>crumbs()[0].querySelector('a[href="/sample/repo/config"]').click())
  await expectLoaded(view.host,/项目功能/,'return from Venture')
  await act(async()=>view.host.querySelector('a[aria-label="查看活动设置"]').click())
  await expectLoaded(view.host,/controlled Topic read failure/,'Topic controlled error')
  check('活动设置',['/topic/sample/repo'])
  const retry=view.host.querySelector('button[aria-label="重新读取活动配置"]')
  assert.equal(retry.closest('section').getAttribute('aria-label'),'管理权限')
  await act(async()=>retry.click())
  await expectLoaded(view.host,/登录 GitHub 后核验活动管理权限/,'Topic read recovery')
  assert.equal(topicReads,2);assert.equal(searches,0)
  assert.deepEqual(topicTargets,['sample/repo','sample/repo'])
  for(const owner of ['topic','ToPiC']){
   for(const [kind,current,loaded] of [
    ['labourchain','劳动协作',/现有配置：已配置/],
    ['venture','项目互动',/项目资料/],
    ['topic','活动设置',/登录 GitHub 后核验活动管理权限/],
   ]){
    const project='/'+owner+'/demo'
    const collision=await mounted(h(MemoryRouter,{initialEntries:[project+'/config/'+kind]},h(App,{ui:runtime.ui})))
    try{
     await expectLoaded(collision.host,loaded,owner+' '+kind)
     const nav=crumbs(collision.host)[0]
     const unavailable=[...nav.querySelectorAll('span')].find(node=>node.textContent==='项目设置（站内路径不可用）')
     if(kind==='topic'){
      check(current,['/topic'+project],collision.host)
      assert.ok(nav.querySelector('a'))
      assert.equal(unavailable,undefined)
     }else{
      check(current,[project],collision.host)
      assert.ok(unavailable,'colliding ordinary parent must be explicitly unavailable')
      assert.equal(unavailable.closest('a'),null)
      const readsBefore=topicReads
      await act(async()=>unavailable.click())
      check(current,[project],collision.host)
      assert.equal(topicReads,readsBefore,'unavailable parent must not read another Topic')
     }
     assert.equal(nav.querySelector('a[href="'+project+'/config"]'),null)
     assert.equal(searches,0)
     assert.equal(writes,0)
    }finally{await collision.close()}
   }
  }
  assert.deepEqual(topicTargets,['sample/repo','sample/repo','topic/demo','ToPiC/demo'])
  assert.equal(searches,0);assert.equal(writes,0)
 }finally{await view.close();await runtime.dispose()}
})

test('existing Repo Panel Playground can show controlled MyProjectsList without real HTTP or extra routes',isolatedFixture(async()=>{
 const prior=window.location.href
 window.history.replaceState(null,'','/playground/repo-panel/sample/repo/issues?projectsCase=ready')
 const runtime=await start('repo-panel')
 let view
 try{
  assert.deepEqual(runtime.ui.getSnapshot().filter(r=>'path' in r).map(r=>r.path),expected['repo-panel'])
  view=await mounted(h(MemoryRouter,{initialEntries:['/playground/repo-panel/sample/repo/issues?projectsCase=ready'],basename:'/playground/repo-panel'},h(App,{ui:runtime.ui})))
  await expectLoaded(view.host,/2 个已加载项目/,'personal projects fixture')
  assert.match(view.host.textContent,/已归档/)
 }finally{await view?.close();await runtime.dispose();window.history.replaceState(null,'',prior)}
}))

test('registered activity creation route keeps distinct receipts, explicit confirmation, bounded rejection and no bypass',isolatedFixture(async()=>{
 const {createRepositoryCreatePlugin}=await vite.ssrLoadModule('/plugins/repository-create/src/index.tsx')
 const {createRepositoryCreateApi}=await vite.ssrLoadModule('/plugins/repository-create/src/service.ts')
 const {readWriteCheck,putWriteCheck,writeCheckKey}=await vite.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const path='/repository-create?topic=labourchain&sourceOwner=sample&sourceRepo=repo'
 const source={repository:{id:50,owner:'sample',name:'repo',full_name:'sample/repo',html_url:'https://github.com/sample/repo'},readme:'# Controlled Activity',coverUrl:null,config:{topic:'labourchain',whitelist:false},configState:'ready',configText:'topic: labourchain',configSha:'a'.repeat(40),headSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]}
 const actor={id:42,login:'member',type:'User'}
 const repository={id:77,name:'demo',owner:actor,full_name:'member/demo',html_url:'https://github.com/member/demo',private:false,visibility:'public',has_issues:true,default_branch:'develop'}
 const target={id:77,owner:'member',repo:'demo',full_name:'member/demo',html_url:'https://github.com/member/demo'}
 const createScope={actor:42,owner:'member',repo:'demo',kind:'repository-create'}
 const joinScope={actor:42,owner:'sample',repo:'repo',kind:'topic-participation',sourceId:50,targetId:77,topic:'labourchain',targetOwner:'member',targetRepo:'demo'}
 const initScope={actor:42,owner:'member',repo:'demo',kind:'venture-init'},issueUrl='https://github.com/member/demo/issues/22'
 const initHead='a'.repeat(40),savedHead='c'.repeat(40),savedFile='d'.repeat(40),importId='b'.repeat(64)
 const fullChain=['preview_create_topic','create_topic_repository','join_created_repository','import_interaction','initialize']
 const http=githubHttpFixture('https://labour.test','user-token',{manual:true})
 async function actualPreviewFailure(intent){
  const limited=mode==='preview-rate'
  const upstream=topicReadFixture({config:'topic: invalid_topic\n',projects:null,intercept:(u,init)=>{
    if(u.pathname==='/user')return json(actor)
    if(u.pathname==='/users/member/installation'){
      http.assertApp(init.headers.Authorization)
      return limited?json({},429,{'Retry-After':'15'}):json({id:17,account:actor,suspended_at:null,permissions:{administration:'write',issues:'write',contents:'write'}})
    }
    if(u.pathname==='/repos/sample/repo')return json({id:50,private:false,full_name:'sample/repo',default_branch:'main'})
  }})
  http.activate()
  try{
    const req=http.post('/api/topic-projects',intent),headers=new Headers(req.headers)
    headers.set('referer','https://labour.test'+path)
    const response=await createTopicProjectsEndpoint({fetcher:upstream.fetcher}).fetch(new Request(req,{headers}))
    assert.equal(response.status,limited?429:422)
    assert.equal(upstream.calls.length,limited?2:6)
    assert.ok(upstream.calls.every(call=>call.method==='GET'))
    return response
  }finally{http.restore()}
 }
 let currentActor=42,currentLogin='member',installation='installed',sessionReads=0,mode='success',actions=[],confirmations=0,releaseJoin,releaseInit
 const api=createRepositoryCreateApi(async(address,init={})=>{
  const u=new URL(address,'https://local.test'),method=init.method||'GET'
  if(u.pathname==='/api/github-session'){
   sessionReads++
   const body=sessionWire(!!currentActor,currentActor,currentLogin)
   if(body.authenticated)body.accountInstallation={state:installation}
   return Response.json(body)
  }
  if(u.pathname==='/api/topic-page'){
   assert.equal(method,'GET')
   if(mode==='source-failed')return Response.json({error:'受控来源读取失败'},{status:503})
   if(mode==='source-changed')return Response.json({...source,config:{topic:'changed-topic',whitelist:false}})
   return Response.json(source)
  }
  if(u.pathname==='/api/topic-projects'&&method==='GET'&&u.searchParams.get('view')==='participation_my_project'){
   const match=mode==='bound'?'unique':mode==='binding-conflict'?'multiple':mode==='binding-unknown'?'unconfirmed':'none'
   return Response.json({state:'my_project',actorId:currentActor,sourceId:50,sourceHead:source.headSha,topic:'labourchain',match,...(match==='unique'?{target}:{})})
  }
  if(u.pathname==='/api/repo-config'){
   assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'confirmed')
   if(method==='GET'){
    actions.push('import_interaction')
    assert.deepEqual(Object.fromEntries(u.searchParams),{owner:'member',repo:'demo',view:'import',actorId:'42',expectedRepoId:'77'})
    assert.equal(readWriteCheck(initScope),null)
    if(mode==='fresh-denied')return Response.json({error:'not installed'},{status:403})
    return Response.json({state:mode==='fresh-profile'?'profile_only':mode==='fresh-ready'?'ready':'config_missing',repositoryId:mode==='fresh-id'?78:77,
      branch:mode==='fresh-branch'?'main':'develop',headSha:initHead,fileSha:null,capability:{state:'ready',user:{id:mode==='fresh-actor'?43:42,login:'member'},canInitialize:mode!=='fresh-permission'},
      importPreview:{data:{team:mode==='fresh-legacy'?[{id:'old',name:'Old'}]:[]},importId,source:'main_missing'}},{headers:{'X-LabourChain-Repository-Access':'installed'}})
   }
   assert.equal(method,'POST');actions.push('initialize');const p=JSON.parse(init.body),ledger=readWriteCheck(initScope)
   assert.match(p.operation,/^[a-f\d-]{36}$/i)
   assert.deepEqual(p,{action:'initialize',owner:'member',repo:'demo',actorId:42,branch:'develop',expectedHeadSha:initHead,expectedFileSha:null,expectedRepoId:77,autoFresh:true,confirmInitialMemberPublic:true,confirmed:true,operation:ledger.operation,importId})
   assert.deepEqual(ledger,{state:'pending',operation:p.operation,defaultBranch:'develop',repositoryId:77})
   if(mode==='init-denied')return Response.json({state:'permission_denied',error:'permission changed',outcomeUnknown:false},{status:403})
   if(mode==='init-unknown')throw Error('lost initialization response')
   if(mode==='init-partial')return Response.json({state:'partial_failure',error:'lock failed',outcomeUnknown:false,operation:p.operation,issueNumber:22,issueUrl})
   if(mode==='init-pr')return Response.json({state:'awaiting_pr_merge',operation:p.operation,issueNumber:22,issueUrl,prUrl:'https://github.com/member/demo/pull/8'})
   const body={state:'sync_pending',operation:p.operation,issueNumber:22,issueUrl,branch:'develop',commitSha:savedHead,headSha:savedHead,fileSha:savedFile,
     activation:{repositoryId:mode==='init-bad-receipt'?78:77,actorId:42,operation:p.operation,branch:'develop',headSha:savedHead,fileSha:savedFile,issueId:222,issueNumber:22}}
   if(mode==='init-late')return new Promise(resolve=>{releaseInit=()=>resolve(Response.json(body))})
   return Response.json(body)
  }
  assert.equal(method,'POST');const p=JSON.parse(init.body)
  if(u.pathname==='/api/repos'){actions.push('ordinary');assert.equal(p.confirmed,true);return Response.json({state:'created',repository},{status:201})}
  assert.equal(u.pathname,'/api/topic-projects')
  actions.push(p.action);assert.equal(p.initializeInteraction,true);assert.equal(p.actorId,42);assert.equal(p.sourceId,50);assert.equal(p.sourceHead,source.headSha);assert.equal(p.expectedTopic,'labourchain')
  if(p.action==='preview_create_topic'){
   assert.equal(p.confirmed,undefined)
   if(mode==='grant')return Response.json({state:'administration_required',error:'当前暂不支持为项目添加主题',outcomeUnknown:false},{status:403})
   if(mode==='invalid-config'||mode==='preview-rate')return actualPreviewFailure(p)
   if(mode==='non-json-rate')return new Response('upstream unavailable',{status:429,headers:{'Retry-After':'16'}})
   if(mode==='preview-wrong-status')return Response.json({state:'actor_changed',error:'临时故障',outcomeUnknown:false},{status:502})
   if(mode==='preview-missing-field')return Response.json({state:'actor_changed',error:'临时故障'},{status:403})
   if(mode==='preview-extra-field')return Response.json({state:'unauthenticated',error:'临时故障',outcomeUnknown:false,extra:true},{status:401})
   if(mode==='preview-unknown-outcome')return Response.json({state:'account_installation_required',error:'临时故障',outcomeUnknown:true},{status:403})
   if(mode==='preview-actor-changed'){currentActor=43;currentLogin='other';return Response.json({state:'actor_changed',error:'当前账号已变化',outcomeUnknown:false},{status:403})}
   if(mode==='preview-unauthenticated'){currentActor=0;return Response.json({state:'unauthenticated',error:'请先登录',outcomeUnknown:false},{status:401})}
   if(mode==='preview-installation-required'){installation='not_installed';return Response.json({state:'account_installation_required',error:'安装已撤销',outcomeUnknown:false},{status:403})}
   return Response.json({state:'create_ready',sourceId:50,sourceHead:source.headSha,topic:'labourchain',targetName:'member/demo',proof:'creation-proof'})
  }
  if(p.action==='create_topic_repository'){
   assert.equal(p.proof,'creation-proof');assert.equal(p.confirmed,true);assert.equal(readWriteCheck(createScope).state,'pending')
   assert.equal(readWriteCheck(joinScope),null)
   if(mode==='bad201')return Response.json({state:'created',repository:{...repository,id:0},association:{state:'not_ready'}},{status:201})
   if(mode==='conflict')return Response.json({state:'name_conflict',error:'name conflict',outcomeUnknown:false},{status:422})
    if(mode==='create-rate')return Response.json({state:'account_installation_unknown',error:'GitHub 核验已限流',outcomeUnknown:false},{status:429,headers:{'Retry-After':'18'}})
    if(mode==='create-unknown-rate')return new Response('untrusted',{status:429})
    if(mode==='partial-actor-changed'||mode==='partial-installation-required'){
     const actorChanged=mode==='partial-actor-changed'
     if(actorChanged){currentActor=43;currentLogin='other'}else installation='not_installed'
     return Response.json({state:'created',repository,association:{state:'not_ready',reason:{state:actorChanged?'actor_changed':'account_installation_required',error:actorChanged?'当前账号已变化':'安装已撤销',outcomeUnknown:false,status:403}}},{status:201})
    }
    if(mode==='partial-invalid-reason')return Response.json({state:'created',repository,association:{state:'not_ready',reason:{state:'actor_changed',error:'临时故障',outcomeUnknown:false,status:502}}},{status:201})
   return Response.json({state:'created',repository,association:mode==='partial'?{state:'not_ready',reason:{state:'rate_limited',error:'Raw CDN 已限流',outcomeUnknown:false,status:429,retryAfter:'19'}}:{state:'ready',sourceId:50,topic:'labourchain',names:['existing'],proof:'join-proof'}},{status:201})
  }
  assert.equal(p.action,'join_created_repository');assert.equal(p.proof,'join-proof');assert.equal(p.targetId,77)
  assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'pending')
  if(mode==='unknown')return Response.json({state:'unknown',error:'lost',outcomeUnknown:false},{status:502})
  if(mode==='join-rate')return Response.json({state:'account_installation_unknown',error:'GitHub 安装核验已限流',outcomeUnknown:false},{status:429,headers:{'Retry-After':'20'}})
  // An external tab changes authentication without dispatching a local event.
  if(mode==='join-actor-changed'){
   currentActor=43;currentLogin='other'
   return Response.json({state:'actor_changed',error:'当前账号已变化',outcomeUnknown:false},{status:403})
  }
  if(mode==='join-installation-required'){
   installation='not_installed'
   return Response.json({state:'account_installation_required',error:'安装已撤销',outcomeUnknown:false},{status:403})
  }
  if(mode==='late')return new Promise(resolve=>{releaseJoin=resolve})
  return Response.json({state:mode==='already'?'already_associated':'associated',sourceId:50,topic:'labourchain',target,registered:mode!=='already',names:['existing','labourchain']})
 })
 const {createRepoHomePlugin}=await vite.ssrLoadModule('/plugins/repo-home/src/index.tsx')
 let activityHomeAvailable=true,activityBranches=[],navigateEntry
 const homeApi={getHome:async(owner,repo,branch)=>{activityBranches.push([owner,repo,branch]);if(activityHomeAvailable)return {...projectData(owner,repo),repositoryAccess:'unconfirmed',venture:{state:'config_missing'},readme:{state:'ready',path:'README.md',content:'Activity project README'}};throw Error('controlled activity home read failure')},getFeed:async()=>({page:1,hasMore:false,items:[],repositoryAccess:'unconfirmed'}),getCapability:async()=>{throw Error('unexpected capability')},register:async()=>{throw Error('unexpected register')}}
 const runtime=await pluginRuntime([createRepositoryCreatePlugin(api),createRepoHomePlugin(homeApi,{creationApi:api,configApi:{getSessionActor:async()=>currentActor||null,getAppSession:async()=>appSession(!!currentActor,currentActor)},issueApi:{getSession:async()=>false,getAppSession:async()=>appSession(false),verify:async()=>{throw Error('unexpected verify')}}})])
 function Entry(){navigateEntry=useNavigate();return h(App,{ui:runtime.ui})}
 let view
 const open=async(p=path)=>{
  view=await mounted(h(MemoryRouter,{initialEntries:[p]},h(Entry)))
  if(p===path&&mode!=='bound'){await expectLoaded(view.host,['source-failed','source-changed'].includes(mode)?/活动信息待核验/:/Controlled Activity/,'source');if(currentActor)await expectLoaded(view.host,/@member/,'actor')}
 }
 const fill=async()=>act(async()=>{
  const field=view.host.querySelector('#repository-name')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'demo');field.dispatchEvent(new Event('input',{bubbles:true}))
  const description=view.host.querySelector('#repository-description');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(description,'retained draft');description.dispatchEvent(new Event('input',{bubbles:true}))
 })
 const submit=()=>act(async()=>view.host.querySelector('button[type=submit]').click())
 async function reset(){await view?.close();view=null;window.sessionStorage.clear();actions=[];confirmations=0;currentActor=42;currentLogin='member';installation='installed';sessionReads=0}
 try{
  window.sessionStorage.clear();currentActor=0;await open()
  await expectLoaded(view.host,/登录 GitHub/,'anonymous')
  const login=view.host.querySelector('a[href^="/api/github-login?"]')
  assert.equal(new URL(login.href).searchParams.get('return_to'),path);assert.deepEqual(actions,[])
  await reset();await open(path+'&extra=1');assert.match(view.host.textContent,/活动创建地址无效/);assert.equal(view.host.querySelector('button[type=submit]'),null)
  await reset();mode='bound';await open();await expectProjectReadme(view.host,/Activity project README/,'bound direct route redirects')
  assert.equal(view.host.querySelector('#repository-name'),null);assert.deepEqual(actions,[])
  for(const [scope,record] of [[createScope,{state:'pending'}],[joinScope,{state:'pending',source:target.html_url,priorTopics:['existing']}]]){
   await reset();mode='bound';putWriteCheck(scope,record);const before=activityBranches.length
   await open();await expectLoaded(view.host,/你已拥有参赛项目/,'bound with original pending stays on creation')
   assert.ok(view.host.querySelector('#repository-name'));assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
   assert.equal(activityBranches.length,before);assert.deepEqual(readWriteCheck(scope),record);assert.deepEqual(actions,[])
  }
  for(const [bindingMode,message] of [['binding-conflict',/暂时无法核验参赛项目/],['binding-unknown',/暂时无法核验参赛项目/]]){
   await reset();mode=bindingMode;await open();await expectLoaded(view.host,message,'direct creation gate');await fill();assert.equal(view.host.querySelector('button[type=submit]').disabled,true);await submit();assert.deepEqual(actions,[])
  }
  await reset();mode='success';await open();assertCreationProfileFields(view.host);await fill()
  window.confirm=message=>{confirmations++;assert.match(message,/本人作为项目管理者加入团队，GitHub 用户名和角色公开展示/);return false};await submit();assert.deepEqual(actions,['preview_create_topic']);assert.equal(readWriteCheck(createScope),null)
  window.confirm=()=>{confirmations++;return true};await submit();await expectLoaded(view.host,/项目已创建并成功关联主题/,'double receipt')
  assert.deepEqual(actions,['preview_create_topic',...fullChain]);assert.equal(confirmations,2);assert.equal(readWriteCheck(initScope).state,'confirmed');assert.equal(readWriteCheck(initScope).repositoryId,77)
  assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'confirmed')
  const success=()=>view.host.querySelector('[aria-label="创建成功"]')
  const assertSingle=()=>{
   assert.ok(success());assert.match(success().textContent,/项目互动.*(?:已开通|开通成功)/);assert.match(success().textContent,/主页动态/);assert.deepEqual([...success().querySelectorAll('a')].map(a=>a.getAttribute('href')),['/member/demo','https://github.com/member/demo'])
   assert.equal(view.host.querySelector('#repository-name'),null);assert.equal(view.host.querySelector('button[type=submit]'),null)
   assert.equal(view.host.querySelector('a[href="/topic/sample/repo"]'),null);assert.doesNotMatch(view.host.textContent,/此目标已创建|创建其他项目|已收录/)
  }
  assertSingle()
  await act(async()=>success().querySelector('a[href="/member/demo"]').click())
  await expectProjectReadme(view.host,/Activity project README/,'activity success opens home')
  assert.doesNotMatch(view.host.textContent,/项目已创建/)
  assert.deepEqual(activityBranches.at(-1),['member','demo','develop'])
  assert.deepEqual(actions,['preview_create_topic',...fullChain])
  await reset();mode='already';await open();await fill();await submit();await expectLoaded(view.host,/项目已创建并成功关联主题/,'already associated, not inclusion')
  assertSingle();activityHomeAvailable=false
  await act(async()=>success().querySelector('a[href="/member/demo"]').click())
  await expectLoaded(view.host,/项目已创建，内容暂未加载/,'activity home failure receipt')
  assert.ok(view.host.querySelector('a[href="https://github.com/member/demo"]'))
  assert.ok([...view.host.querySelectorAll('button')].some(b=>b.textContent==='重新读取'))
  assert.deepEqual(actions,fullChain)
  // A successful receipt is not carried into another creation entry or actor.
  await reset();mode='success';await open();await fill();await submit();await expectLoaded(view.host,/项目已创建并成功关联主题/,'entry-bound receipt')
  await act(async()=>navigateEntry('/repository-create'));await expectLoaded(view.host,/@member/,'ordinary entry after activity')
  assert.equal(success(),null);assert.equal(view.host.querySelector('#repository-name').value,'')
  assert.deepEqual(actions,fullChain)
  await act(async()=>navigateEntry(path));await expectLoaded(view.host,/Controlled Activity/,'return activity entry')
  assert.equal(success(),null);await fill();assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
  assert.deepEqual(actions,fullChain)
  await reset();mode='success';await open();await fill();await submit();await expectLoaded(view.host,/项目已创建并成功关联主题/,'actor-bound receipt')
  currentActor=43;currentLogin='other';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')));await expectLoaded(view.host,/@other/,'other actor')
  assert.equal(success(),null);assert.equal(view.host.querySelector('a[href="/member/demo"]'),null)
  assert.deepEqual(actions,fullChain)
  for(const variant of ['bad201','conflict','partial','unknown']){
   await reset();mode=variant;await open();await fill();await submit()
   assert.equal(confirmations,1);assert.deepEqual(actions,variant==='unknown'?['preview_create_topic','create_topic_repository','join_created_repository']:['preview_create_topic','create_topic_repository'])
   assert.equal(readWriteCheck(createScope)?.state,variant==='conflict'?undefined:variant==='bad201'?'pending':'confirmed')
   assert.equal(readWriteCheck(joinScope)?.state,variant==='unknown'?'pending':undefined)
   if(variant==='partial'||variant==='unknown')assert.ok(view.host.querySelector('a[href="/member/demo"]'))
  }
  for(const variant of ['fresh-id','fresh-actor','fresh-branch','fresh-profile','fresh-legacy','fresh-permission','fresh-denied','fresh-ready','init-denied','init-partial','init-pr','init-unknown','init-bad-receipt']){
   await reset();mode=variant;await open();await fill();await submit()
   await expectLoaded(view.host,/项目已创建并成功关联主题；/,'preserve the first two stages')
   const expected=variant.startsWith('fresh-')?fullChain.slice(0,4):fullChain
   assert.deepEqual(actions,expected);assert.equal(confirmations,1);assert.equal(success(),null)
   assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'confirmed')
   assert.equal(readWriteCheck(initScope)?.state,variant.startsWith('fresh-')||variant==='init-denied'?undefined:variant==='init-pr'?'pending_pr':'pending')
   if(variant==='init-partial'){assert.equal(readWriteCheck(initScope).issueNumber,22);assert.equal(readWriteCheck(initScope).source,issueUrl)}
   assert.ok(view.host.querySelector('a[href="/member/demo/config/venture"]'));assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
  }
  await reset();mode='init-late';await open();await fill();await submit();assert.equal(typeof releaseInit,'function')
  currentActor=43;currentLogin='other';await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await act(async()=>releaseInit())
  assert.equal(readWriteCheck(initScope).state,'pending');assert.equal(success(),null);assert.deepEqual(actions,fullChain)
  await reset();mode='init-unknown';await open();await fill();await submit()
  await view.close();view=null;mode='bound';await open();await expectLoaded(view.host,/开通结果待核查/,'original initialization survives remount')
  assert.ok(view.host.querySelector('a[href="/member/demo/config/venture"]'));assert.deepEqual(actions,fullChain)
  await reset();mode='grant';await open();await fill();await submit();await expectLoaded(view.host,/当前暂不支持/,'grant denial')
  assert.deepEqual(actions,['preview_create_topic']);assert.equal(confirmations,0);assert.equal(readWriteCheck(createScope),null)
  assert.equal(view.host.querySelector('input[type=checkbox]'),null)
  assert.ok(view.host.querySelector('button[type=submit]'))

  assert.equal(readWriteCheck(joinScope),null)
  for(const [variant,expected,expectedActions,creationState,joinState] of [
    ['invalid-config',/活动配置无效/,['preview_create_topic'],undefined,undefined],
    ['preview-rate',/15\s*秒/,['preview_create_topic'],undefined,undefined],
    ['non-json-rate',/16\s*秒/,['preview_create_topic'],undefined,undefined],
    ['preview-wrong-status',/活动创建预检响应无效/,['preview_create_topic'],undefined,undefined],
    ['preview-missing-field',/无法核实活动参与权限/,['preview_create_topic'],undefined,undefined],
    ['preview-extra-field',/请重新登录 GitHub/,['preview_create_topic'],undefined,undefined],
    ['preview-unknown-outcome',/无法核实活动参与权限/,['preview_create_topic'],undefined,undefined],
    ['partial-invalid-reason',/暂未加入活动/,['preview_create_topic','create_topic_repository'],'confirmed',undefined],
    ['create-rate',/18\s*秒/,['preview_create_topic','create_topic_repository'],undefined,undefined],
    ['create-unknown-rate',/创建结果尚未确认/,['preview_create_topic','create_topic_repository'],'pending',undefined],
    ['partial',/19\s*秒/,['preview_create_topic','create_topic_repository'],'confirmed',undefined],
    ['join-rate',/20\s*秒/,['preview_create_topic','create_topic_repository','join_created_repository'],'confirmed',undefined]
  ]){
    await reset();mode=variant;await open();await fill();const before=sessionReads
    await submit();await expectLoaded(view.host,expected,'activity creation failure')
    assert.equal(sessionReads,before);assert.deepEqual(actions,expectedActions)
    assert.equal(view.host.querySelector('#repository-name').value,'demo')
    assert.equal(view.host.querySelector('#repository-description').value,'retained draft')
    assert.equal(readWriteCheck(createScope)?.state,creationState);assert.equal(readWriteCheck(joinScope)?.state,joinState)
    if(creationState==='confirmed')assert.ok(view.host.querySelector('a[href="/member/demo"]'))
  }
  for(const variant of ['source-failed','source-changed']){
   await reset();mode=variant;await open();await fill()
   await expectLoaded(view.host,variant==='source-failed'?/受控来源读取失败/:/活动信息已变化/,'unverified source')
   assert.doesNotMatch(view.host.textContent,/Controlled Activity/)
   assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
   await submit();assert.deepEqual(actions,[]);assert.equal(confirmations,0)
   assert.equal(view.host.querySelector('input[type=checkbox]'),null)
   assert.equal(readWriteCheck(createScope),null);assert.equal(readWriteCheck(joinScope),null)
  }
  await reset();mode='success';await open();await fill()
  const originalSameEvent={...joinScope,targetId:78,targetRepo:'other-project'}
  const pendingSameEvent={state:'pending',source:'https://github.com/member/other-project',priorTopics:['existing']}
  putWriteCheck(originalSameEvent,pendingSameEvent)
  await submit();await expectLoaded(view.host,/上次参与结果尚未确认/,'same activity recovery gate')
  assert.deepEqual(actions,[]);assert.deepEqual(readWriteCheck(originalSameEvent),pendingSameEvent);assert.equal(readWriteCheck(createScope),null)
  for(const variant of ['preview-actor-changed','preview-unauthenticated','preview-installation-required','partial-actor-changed','partial-installation-required','join-actor-changed','join-installation-required']){
   await reset();mode=variant;await open();await fill()
   const independent={...joinScope,repo:'other-event',sourceId:51,targetId:78,targetRepo:'other-project'}
   const original={state:'pending',source:'https://github.com/member/other-project',priorTopics:['existing']}
   putWriteCheck(independent,original)
   const before=sessionReads
   let events=0
   const onChange=()=>events++
   window.addEventListener('labourchain:session-change',onChange)
   try{
    await submit()
    const preview=variant.startsWith('preview-'),partial=variant.startsWith('partial-'),changed=variant.endsWith('actor-changed'),anonymous=variant==='preview-unauthenticated'
    await expectLoaded(view.host,changed?/@other/:anonymous?/登录 GitHub/:/未安装APP/,'shared revalidation after definite identity denial')
    assert.equal(events,1);assert.ok(sessionReads>before)
    assert.deepEqual(actions,preview?['preview_create_topic']:partial?['preview_create_topic','create_topic_repository']:['preview_create_topic','create_topic_repository','join_created_repository'])
    assert.equal(confirmations,preview?0:1);assert.equal(readWriteCheck(createScope)?.state,preview?undefined:'confirmed')
    assert.equal(readWriteCheck(joinScope),null);assert.deepEqual(readWriteCheck(independent),original)
    assert.doesNotMatch(view.host.textContent,/项目已创建，暂未加入活动|项目已创建并成功关联主题/)
    assert.equal(view.host.querySelector('a[href="/member/demo"]')?.closest('section')?.textContent.includes('项目已创建，暂未加入活动')??false,false)
    if(changed||anonymous){
     assert.doesNotMatch(view.host.textContent,/@member|member\/demo/)
     assert.equal(view.host.querySelector('a[href="/member/demo"]'),null)
    }
    if(variant.endsWith('installation-required')||anonymous)assert.equal(view.host.querySelector('button[type=submit]'),null)
   }finally{window.removeEventListener('labourchain:session-change',onChange)}
  }
  const proto=Object.getPrototypeOf(window.sessionStorage),set=proto.setItem
  for(const variant of ['success','partial','partial-actor-changed','partial-installation-required']){
   await reset();mode=variant;await open();await fill()
   const independent={...joinScope,repo:'other-event',sourceId:51,targetId:78,targetRepo:'other-project'}
   const original={state:'pending',source:'https://github.com/member/other-project',priorTopics:['existing']}
   putWriteCheck(independent,original)
   const before=sessionReads
   let writes=0,events=0
   const onChange=()=>events++
   window.addEventListener('labourchain:session-change',onChange)
   try{
    proto.setItem=function(...args){if(++writes===2)throw Error('storage failed');return set.apply(this,args)}
    await submit()
    const changed=variant==='partial-actor-changed',revoked=variant==='partial-installation-required'
    await expectLoaded(view.host,changed?/@other/:revoked?/未安装APP/:/核查记录保存失败/,'storage failure with association evidence')
    assert.equal(events,changed||revoked?1:0)
    if(changed||revoked)assert.ok(sessionReads>before)
    else assert.equal(sessionReads,before)
    assert.deepEqual(actions,['preview_create_topic','create_topic_repository'])
    assert.equal(confirmations,1);assert.deepEqual(readWriteCheck(createScope),{state:'pending'})
    assert.equal(readWriteCheck(joinScope),null);assert.deepEqual(readWriteCheck(independent),original)
    if(changed){
     assert.doesNotMatch(view.host.textContent,/@member|member\/demo/)
     assert.equal(view.host.querySelector('a[href="/member/demo"]'),null)
    }else{
     assert.match(view.host.textContent,/核查记录保存失败/)
     assert.ok(view.host.querySelector('a[href="/member/demo"]'))
     if(revoked)assert.equal(view.host.querySelector('button[type=submit]'),null)
     else assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
     assert.ok(![...view.host.querySelectorAll('button')].some(b=>b.textContent==='我已核查，允许再次提交'))
    }
   }finally{proto.setItem=set;window.removeEventListener('labourchain:session-change',onChange)}
  }
  await reset();mode='success';await open();await fill()
  // A valid GitHub join response is not complete success when its ledger cannot be persisted.
  const associationKey=writeCheckKey(joinScope)
  let blockedReceipt=0
  try{
   proto.setItem=function(key,value){if(key===associationKey&&JSON.parse(value).state==='confirmed'){blockedReceipt++;throw Error('association receipt storage failed')}return set.call(this,key,value)}
   await submit();await expectLoaded(view.host,/暂时无法确认是否已加入活动/,'association storage failure')
   assert.equal(blockedReceipt,1)
   assert.equal(success(),null);assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'pending')
   assert.equal(view.host.querySelector('button[type=submit]').disabled,true)
   assert.deepEqual(actions,['preview_create_topic','create_topic_repository','join_created_repository'])
  }finally{proto.setItem=set}
  for(const state of ['pending','confirmed']){
   await reset();mode='success';await open();await fill()
   const key=writeCheckKey(initScope)
   try{
    proto.setItem=function(k,value){if(k===key&&JSON.parse(value).state===state)throw Error('init ledger failure');return set.call(this,k,value)}
    await submit();await expectLoaded(view.host,/项目已创建并成功关联主题；/,'init storage failure preserves earlier receipts')
    assert.equal(success(),null);assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'confirmed')
    assert.deepEqual(actions,state==='pending'?fullChain.slice(0,4):fullChain)
    assert.equal(readWriteCheck(initScope)?.state,state==='pending'?undefined:'pending')
   }finally{proto.setItem=set}
  }
  await reset();mode='late';await open();await fill();await submit();assert.equal(typeof releaseJoin,'function')
  currentActor=43;await act(async()=>window.dispatchEvent(new Event('labourchain:session-change')))
  await act(async()=>releaseJoin(Response.json({state:'associated',sourceId:50,topic:'labourchain',target,registered:true,names:['existing','labourchain']})))
  assert.equal(readWriteCheck(createScope).state,'confirmed');assert.equal(readWriteCheck(joinScope).state,'pending');assert.doesNotMatch(view.host.textContent,/项目已创建并成功关联主题/)
  assert.deepEqual(actions,['preview_create_topic','create_topic_repository','join_created_repository'])
 }finally{window.confirm=()=>true;await view?.close();await runtime.dispose();window.sessionStorage.clear();localStorage.removeItem('labourchain:display-branch:member/demo')}
}))

test('formal resource routes perform one verified first read; anonymous or blocked users do not fan out write-specific requests',async()=>{
 const {startRuntime}=await vite.ssrLoadModule('/apps/playground/src/runtime.tsx')
 const previous=globalThis.fetch,requests=[]
 let status='anonymous',access='installed',failure='',runtime,view,homeCover=true
 const owner='sample',repo='repo'
 const reply=(body,http=200,headers={})=>Response.json(body,{status:http,headers:{'X-LabourChain-Repository-Access':access,...headers}})
 const issue={number:1,title:'Combined issue title',body:'Body',state:'open',labels:[],comments:2,html_url:'https://github.com/sample/repo/issues/1',user:{login:'writer'}}
 const comment=id=>({id,body:'Combined comment '+id,html_url:'https://github.com/sample/repo/issues/1#issuecomment-'+id,created_at:'2026-11-17T00:00:00Z',user:{login:'writer'}})
 globalThis.fetch=async(address,init={})=>{
  const url=new URL(String(address),'https://local.test'),path=url.pathname
  requests.push(path+url.search)
  assert.equal(init.method??'GET','GET')
  if(path==='/api/github-session')return Response.json(status==='anonymous'?{authenticated:false}:{...sessionWire(true,42,'member'),accountInstallation:{state:status}})
  const readiness=readyEvidence(owner,repo,access)
  assert.equal(url.searchParams.get('owner'),owner);assert.equal(url.searchParams.get('repo'),repo)
  if(path==='/api/issue-detail'&&url.searchParams.get('view')==='initial'){
   if(failure==='unavailable')return reply({state:'project_unavailable',error:'not ready'},409)
   if(failure==='throttled')return reply({state:'rate_limited',error:'controlled throttling'},429,{'Retry-After':'10'})
   if(failure==='not-found')return reply({error:'controlled issue not found'},404)
   return reply({readiness:failure==='bad-evidence'?{...readiness,repository:{...readiness.repository,id:0}}:readiness,issue,operationsSource:false,firstComments:{items:[comment(1)],page:1,hasMore:true}})
  }
  if(path==='/api/issue-comments'&&url.searchParams.get('page')==='2')return reply([comment(2)])
  if(path==='/api/issues'&&url.searchParams.get('view')==='ready')return reply({readiness,issues:[{number:1,title:'Combined issue title',comments:2,html_url:issue.html_url}]})
  if(path==='/api/repo-channels'&&url.searchParams.get('view')==='ready')return reply({readiness,state:'ready',branch:'main',headSha:'a'.repeat(40),fileSha:'b'.repeat(40),channels:[{label:'channel:review',name:'review',labelReady:true,issue:{number:1,title:'Combined issue title',createdAt:'2026-11-17T00:00:00Z',comments:2,author:'writer'}}]})
  if(path==='/api/repo-home'&&url.searchParams.get('view')==='readiness')return reply({readiness})
  if(path==='/api/repo-home'&&url.searchParams.get('view')==='members')return reply({readiness,team:{state:'ready',members:[{id:'member-1',name:'Narrow team member'}]}})
  if(path==='/api/repo-home'&&!url.searchParams.has('view')){
   const data=projectData(owner,repo),identity={repositoryId:50,fullName:owner+'/'+repo,branch:'main',headSha:data.venture.headSha}
   return reply({...data,repository:{...data.repository,id:50},venture:{...data.venture,state:'config_missing'},activity:{...identity,state:'available',configSha:'c'.repeat(40)},effectiveBanner:homeCover?{...identity,state:'configured',source:'topic',configurationState:'config_missing',url:'https://images.example/activity.png'}:{...identity,state:'missing'}})
  }
  throw Error('Unexpected business request '+path+url.search)
 }
 const business=()=>requests.filter(x=>!x.startsWith('/api/github-session'))
 async function open(path,matcher){
  await view?.close();requests.length=0
  view=await mounted(h(MemoryRouter,{initialEntries:[path]},h(App,{ui:runtime.ui})))
  await expectLoaded(view.host,matcher,path)
 }
 try{
  runtime=await startRuntime()
  for(const identity of ['anonymous','not_installed','suspended','unknown']){
   status=identity;access='installed'
   await open('/sample/repo/issues/1',/Combined issue title/)
   await expectLoaded(view.host,/Combined comment 1/,'first comments')
   assert.deepEqual(business(),['/api/issue-detail?owner=sample&repo=repo&number=1&view=initial'])
   assert.equal(view.host.querySelector('textarea'),null)
   if(identity==='anonymous'){
    const next=[...view.host.querySelectorAll('button')].find(b=>b.textContent==='加载下一页评论')
    assert.ok(next);await act(async()=>next.click());await expectLoaded(view.host,/Combined comment 2/,'second page')
    assert.deepEqual(business(),['/api/issue-detail?owner=sample&repo=repo&number=1&view=initial','/api/issue-comments?owner=sample&repo=repo&number=1&page=2'])
   }
  }
  for(const identity of ['not_installed','suspended','unknown']){
   status=identity;access='installed'
   for(const [path,matcher,expected] of [['/sample/repo/issues',/Combined issue title/,'/api/issues?owner=sample&repo=repo&view=ready'],['/sample/repo/channels',/Combined issue title/,'/api/repo-channels?owner=sample&repo=repo&view=ready'],['/sample/repo/members',/Narrow team member/,'/api/repo-home?owner=sample&repo=repo&view=members'],['/sample/repo/issues/new',/个人.*APP/,'/api/repo-home?owner=sample&repo=repo&view=readiness'],['/sample/repo/members/register',/个人.*APP/,'/api/repo-home?owner=sample&repo=repo&view=readiness']]){
    await open(path,matcher);assert.deepEqual(business(),[expected],identity+' '+path)
   }
  }
  status='installed';access='unconfirmed'
  for(const path of ['/sample/repo/issues/new','/sample/repo/members/register']){
   await open(path,/目标仓库尚未确认授权/)
   assert.deepEqual(business(),['/api/repo-home?owner=sample&repo=repo&view=readiness'])
   assert.equal(view.host.querySelector('form'),null)
  }
  status='anonymous';access='installed'
  await open('/sample/repo/issues',/Combined issue title/)
  assert.deepEqual(business(),['/api/issues?owner=sample&repo=repo&view=ready'])
  await open('/sample/repo/channels',/Combined issue title/)
  assert.deepEqual(business(),['/api/repo-channels?owner=sample&repo=repo&view=ready'])
  await open('/sample/repo/members',/Narrow team member/)
  assert.deepEqual(business(),['/api/repo-home?owner=sample&repo=repo&view=members'])
  for(const path of ['/sample/repo/issues/new','/sample/repo/members/register']){
   await open(path,/登录 GitHub 后/)
   assert.deepEqual(business(),['/api/repo-home?owner=sample&repo=repo&view=readiness'])
  }
  access='unconfirmed'
  await open('/sample/repo/issues/1',/Combined issue title/)
  await expectLoaded(view.host,/Combined comment 1/,'anonymous first comments')
  assert.deepEqual(business(),['/api/issue-detail?owner=sample&repo=repo&number=1&view=initial'])
  access='installed'
  for(const [kind,matcher] of [['bad-evidence',/项目读取证据无法确认/],['not-found',/controlled issue not found/],['throttled',/controlled throttling/]]){
   failure=kind;await open('/sample/repo/issues/1',matcher)
   assert.deepEqual(business(),['/api/issue-detail?owner=sample&repo=repo&number=1&view=initial'])
   assert.doesNotMatch(view.host.textContent,/Combined issue title|Combined comment 1/)
  }
  failure='unavailable';await open('/sample/repo/issues/1',/controlled throttling/)
  assert.deepEqual(business(),[],'known issue deadline blocks repeated transport reads')
  const clock=Date.now
  try{const later=clock()+11000;Date.now=()=>later;await open('/sample/repo/issues/1',/项目主页|暂无项目说明|repo/)
   await expectLoaded(view.host,/暂无项目说明/,'explicit unavailable home')
  }finally{Date.now=clock}
  assert.ok(business().some(x=>x.startsWith('/api/repo-home?')&&!x.includes('view=')))
  await open('/sample/repo',/查看活动/)
  assert.ok(view.host.querySelector('a[href="/topic/sample/repo"]'))
  const activityBanner=view.host.querySelector('img[src="https://images.example/activity.png"]');assert.ok(activityBanner)
  assert.equal(view.host.querySelector('a[href="/sample/repo/channels"]'),null)
  const firstHomeReads=business()
  assert.deepEqual(firstHomeReads,['/api/repo-home?owner=sample&repo=repo'])
  const beforeImageFailure=firstHomeReads.length
  await act(async()=>activityBanner.dispatchEvent(new Event('error')))
  assert.equal(view.host.querySelector('img[src="https://images.example/activity.png"]'),null)
  assert.equal(business().length,beforeImageFailure)
  homeCover=false;await open('/sample/repo',/查看活动/)
  assert.ok(view.host.querySelector('a[href="/topic/sample/repo"]'))
  assert.equal(view.host.querySelector('img[src="https://images.example/activity.png"]'),null)
  assert.deepEqual(business(),firstHomeReads)
 }finally{await view?.close();await runtime?.dispose();globalThis.fetch=previous}
})


test('formal installed Issue initial read rejects invalid states and restores actor-scoped write checks after invalidation',async()=>{
 const {startRuntime}=await vite.ssrLoadModule('/apps/playground/src/runtime.tsx')
 const {readWriteCheck,putWriteCheck,clearWriteCheck}=await vite.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const {emitSessionChanged}=await vite.ssrLoadModule('/plugins/shared/src/session-change.ts')
 const previous=globalThis.fetch,requests=[]
 const scope={actor:42,owner:'sample',repo:'repo',issue:1,kind:'comment'}
 const labour={...scope,kind:'labour'},otherActor={...scope,actor:43}
 const receipt={state:'confirmed',source:'https://github.com/sample/repo/issues/1#issuecomment-7'}
 const saved=[scope,labour,otherActor].map(key=>[key,readWriteCheck(key)])
 let runtime,view,state='unexpected',installation='installed'
 const initial='/api/issue-detail?owner=sample&repo=repo&number=1&view=initial'
 const verify='/api/github-verify?owner=sample&repo=repo'
 globalThis.fetch=async(address,init={})=>{
  const url=new URL(String(address),'https://local.test'),path=url.pathname+url.search
  requests.push(path)
  assert.equal(init.method??'GET','GET','no mutation may be replayed')
  if(path==='/api/github-session')return Response.json({...sessionWire(true,42,'member'),accountInstallation:{state:installation}})
  if(path===verify)return Response.json({user:{id:42,login:'member'},repository:{full_name:'sample/repo',accessible:true,permissions:{pull:true}}})
  if(path===initial)return Response.json({readiness:readyEvidence('sample','repo'),issue:{number:1,title:'Installed combined Issue',body:'Body',state,labels:[],comments:1,html_url:'https://github.com/sample/repo/issues/1'},operationsSource:false,firstComments:{items:[{id:7,body:'Installed first comment',html_url:'https://github.com/sample/repo/issues/1#issuecomment-7',created_at:'2026-11-17T00:00:00Z'}],page:1,hasMore:false}},{headers:{'X-LabourChain-Repository-Access':'installed'}})
  throw Error('Unexpected request '+path)
 }
 const business=()=>requests.filter(x=>x!=='/api/github-session')
 const button=text=>[...view.host.querySelectorAll('button')].find(b=>b.textContent===text)
 const assertLocked=async()=>{
  await expectLoaded(view.host,/我已在 GitHub 核查，允许再次发表评论/,'restored comment check')
  assert.ok(view.host.querySelector('form[aria-label="参与讨论"]'))
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  assert.deepEqual(readWriteCheck(labour),receipt)
  assert.deepEqual(readWriteCheck(otherActor),{state:'pending'})
  const field=view.host.querySelector('form[aria-label="参与讨论"] textarea')
  await act(async()=>{
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'new comment')
   field.dispatchEvent(new Event('input',{bubbles:true}))
  })
  assert.equal(field.value,'new comment')
  assert.equal(button('发表评论').disabled,true,'pending lock must block a nonempty draft')
  assert.ok(!button('我已在 GitHub 核查，允许再次发表评论').disabled)
 }
 try{
  runtime=await startRuntime()
  for(const invalid of ['unexpected',undefined,null,'OPEN']){
   state=invalid;await view?.close();requests.length=0
   view=await mounted(h(MemoryRouter,{initialEntries:['/sample/repo/issues/1']},h(App,{ui:runtime.ui})))
   await expectLoaded(view.host,/暂时无法读取讨论/,'invalid installed issue')
   assert.deepEqual(business(),[initial])
   assert.doesNotMatch(view.host.textContent,/Installed combined Issue|Installed first comment/)
   assert.equal(view.host.querySelector('textarea'),null)
   assert.equal(view.host.querySelector('button[aria-label^="引用回复"]'),null)
  }
  putWriteCheck(scope,{state:'pending'});putWriteCheck(labour,receipt);putWriteCheck(otherActor,{state:'pending'})
  state='closed';await view.close();requests.length=0
  view=await mounted(h(MemoryRouter,{initialEntries:['/sample/repo/issues/1']},h(App,{ui:runtime.ui})))
  await expectLoaded(view.host,/Installed first comment/,'valid closed Issue')
  await assertLocked()
  assert.equal(business().filter(x=>x===initial).length,1)
  assert.ok(business().includes(verify))
  installation='not_installed'
  await act(async()=>emitSessionChanged())
  await expectLoaded(view.host,/请先在个人 GitHub 账号安装 APP/,'installation invalidated')
  assert.equal(view.host.querySelector('textarea'),null)
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  assert.deepEqual(readWriteCheck(labour),receipt)
  installation='installed';state='open'
  await act(async()=>emitSessionChanged())
  await assertLocked()
  assert.ok(business().filter(x=>x===verify).length>=2)
  assert.equal(business().filter(x=>x===initial).length,3)
 }finally{
  await view?.close();await runtime?.dispose();globalThis.fetch=previous
  for(const [key,value] of saved){if(value)putWriteCheck(key,value);else clearWriteCheck(key)}
 }
})


test('formal home preserves public ready data but stops automatic feed fanout after a partial rate limit',async()=>{
 const {startRuntime}=await vite.ssrLoadModule('/apps/playground/src/runtime.tsx')
 const previous=globalThis.fetch,requests=[]
 let runtime,view
 globalThis.fetch=async(address,init={})=>{
  const url=new URL(String(address),'https://local.test')
  requests.push(url.pathname)
  assert.equal(init.method??'GET','GET')
  if(url.pathname==='/api/github-session')return Response.json({authenticated:false})
  if(url.pathname==='/api/repo-home')return Response.json({...projectData('sample','repo'),readme:{state:'error',status:429,retryAfter:'60',error:'controlled readme rate limit'}},{headers:{'X-LabourChain-Repository-Access':'installed'}})
  throw Error('Unexpected fanout '+url.pathname)
 }
 try{
  runtime=await startRuntime()
  view=await mounted(h(MemoryRouter,{initialEntries:['/sample/repo']},h(App,{ui:runtime.ui})))
  await expectLoaded(view.host,host=>Boolean(host.querySelector('[role="alert"] details')), 'partial home stops feed')
  assert.deepEqual(requests.filter(p=>p!=='/api/github-session'),['/api/repo-home'])
  const retry=view.host.querySelector('button[aria-label="重新读取动态"]')
  assert.ok(retry);await act(async()=>retry.click())
  await expectLoaded(view.host,host=>Boolean(host.querySelector('[role="alert"] details')), 'rate deadline blocks premature retry')
  assert.deepEqual(requests.filter(p=>p!=='/api/github-session'),['/api/repo-home'])
 }finally{await view?.close();await runtime?.dispose();globalThis.fetch=previous}
})


test('registered creation and personal projects respect the current Session deadline, recover once and isolate actual identity changes',isolatedFixture(async()=>{
 const {createRepositoryCreatePlugin}=await vite.ssrLoadModule('/plugins/repository-create/src/index.tsx')
 const {createRepositoryCreateApi}=await vite.ssrLoadModule('/plugins/repository-create/src/service.ts')
 const {default:SessionMenu}=await vite.ssrLoadModule('/plugins/react-ui/src/SessionMenu.tsx')
 const {default:MyProjectsList}=await vite.ssrLoadModule('/plugins/github-access/src/MyProjectsList.tsx')
 const {createPersonalProjectsApi}=await vite.ssrLoadModule('/plugins/github-access/src/personal-projects.ts')
 const {emitSessionChanged}=await vite.ssrLoadModule('/plugins/shared/src/session-change.ts')
 const {readWriteCheck,putWriteCheck}=await vite.ssrLoadModule('/plugins/shared/src/write-check.ts')
 const clock=Date.now,scope={actor:42,owner:'sample',repo:'demo',kind:'repository-create'}
 let now=clock(),mode='limited',actor=42,login='sample',sessionGets=0,projectGets=0,view
 const request=async(address,init={})=>{
  const u=new URL(address,'https://local.test')
  assert.equal(init.method??'GET','GET','rechecks must not replay business writes')
  if(u.pathname==='/api/github-session'){
   sessionGets++
   if(mode==='limited')return Response.json({error:'controlled session rate limit'},{status:429})
   if(mode==='partial')return Response.json({authenticated:true,user:{id:actor,login,avatarUrl:null},
     accountInstallation:{state:'unknown',reason:'rate_limited',retryAfter:'10'}})
   return Response.json({authenticated:true,user:{id:actor,login,avatarUrl:null},accountInstallation:{state:'installed'}})
  }
  assert.equal(u.pathname,'/api/repos');assert.equal(u.searchParams.get('view'),'personal_projects')
  assert.equal(u.searchParams.get('actorId'),String(actor));assert.equal(u.searchParams.get('page'),'1')
  projectGets++
  return Response.json({state:'personal_projects',actorId:actor,items:[],page:1,hasNext:false,windowExhausted:false})
 }
 const api=createRepositoryCreateApi(request),personal=createPersonalProjectsApi(request)
 const runtime=await pluginRuntime(createRepositoryCreatePlugin(api))
 window.sessionStorage.clear()
 const page=()=>view.host.querySelector('section[aria-label="创建项目"]')
 const retry=()=>[...page().querySelectorAll('button')].find(b=>b.textContent==='重新核验账号')
 const projectRefresh=()=>view.host.querySelector('button[aria-label="刷新我的项目"]')
 const retryReady=()=>expectLoaded(view.host,()=>!!page()&&!!retry(),'creation retry available')
 const editor=()=>page()?.querySelector('#repository-name')
 async function fillName(){
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(editor(),'demo');editor().dispatchEvent(new Event('input',{bubbles:true}))})
 }
 try{
  Date.now=()=>now
  putWriteCheck(scope,{state:'pending'})
  view=await mounted(h(MemoryRouter,{initialEntries:['/repository-create']},h(App,{ui:runtime.ui},
   h(SessionMenu,{request}),h(MyProjectsList,{api:personal}))))
  await retryReady();assert.equal(sessionGets,1);assert.equal(projectGets,0);assert.equal(editor(),null)
  // The transport would now succeed, but ordinary retries cannot evade the original fallback.
  mode='ready';now+=59000
  for(let i=0;i<3;i++){
   await act(async()=>retry().click());await retryReady()
   assert.equal(sessionGets,1);assert.equal(projectGets,0);assert.equal(editor(),null)
   assert.equal(page().querySelector('a[href*="github-login"]'),null)
   assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  }
  now+=1000;await act(async()=>retry().click())
  await expectLoaded(view.host,()=>!!editor()&&projectGets===1,'one shared recovery at deadline')
  assert.equal(sessionGets,2);assert.ok(view.host.querySelector('button[aria-label="sample"]'))
  await fillName();assert.ok(page().querySelector('button[type="submit"]').disabled)
  // A restored document is genuine invalidation. Re-read, but retain the confirmed identity
  // when GitHub only throttles the personal installation probe.
  mode='partial';await act(async()=>window.dispatchEvent(new window.PageTransitionEvent('pageshow',{persisted:true})))
  await retryReady();assert.equal(sessionGets,3);assert.equal(projectGets,1);assert.equal(editor(),null)
  assert.ok(view.host.querySelector('button[aria-label="sample"]'));assert.ok(projectRefresh())
  assert.match(page().textContent,/@sample/)
  mode='ready';now+=9000
  for(const click of [retry,projectRefresh,retry,projectRefresh]){
   await act(async()=>click().click());await retryReady()
   assert.equal(sessionGets,3);assert.equal(projectGets,1);assert.equal(editor(),null)
   assert.ok(view.host.querySelector('button[aria-label="sample"]'));assert.ok(projectRefresh())
   assert.match(page().textContent,/@sample/)
   assert.deepEqual(readWriteCheck(scope),{state:'pending'})
  }
  // A different injected request function must not inherit another function's deadline.
  let independentGets=0
  const independent=createRepositoryCreateApi(async()=>{
   independentGets++;return Response.json({authenticated:true,user:{id:99,login:'independent',avatarUrl:null},accountInstallation:{state:'installed'}})
  })
  assert.equal((await independent.getSession(new AbortController().signal)).id,99);assert.equal(independentGets,1)
  // Actual account change must not be blocked by a previous account's still-live wait.
  actor=43;login='other';await act(async()=>emitSessionChanged())
  await expectLoaded(view.host,()=>!!editor()&&projectGets===2,'new account independent recovery')
  assert.equal(sessionGets,4);assert.ok(view.host.querySelector('button[aria-label="other"]'))
  assert.doesNotMatch(page().textContent,/@sample|sample\/demo/)
  assert.equal(editor().value,'');await fillName()
  assert.equal(page().querySelector('button[type="submit"]').disabled,false)
  assert.deepEqual(readWriteCheck(scope),{state:'pending'})
 }finally{Date.now=clock;await view?.close();await runtime.dispose();window.sessionStorage.clear()}
}))
