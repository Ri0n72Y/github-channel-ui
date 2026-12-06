import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
import {resolve} from 'node:path'
import {observeHttp} from './helpers/observe-http.mjs'
const root=resolve(import.meta.dirname,'..')
let vite
before(async()=>{
  vite=await createServer({root,configFile:false,logLevel:'silent',
    plugins:[react()],server:{middlewareMode:true}})
})
after(async()=>await vite?.close())
const route={owner:'sample',repo:'repo'}
const signal=()=>new AbortController().signal
const sourceSnapshot=()=>({repository:{owner:'sample',name:'repo',full_name:'sample/repo',
  html_url:'https://github.com/sample/repo'},readme:'# Activity',coverUrl:null,
  config:{topic:'labourchain',whitelist:true},configState:'ready',
  configText:'topic: labourchain\nwhitelist: true\n',headSha:'a'.repeat(40),
  configSha:'b'.repeat(40),defaultBranch:'main',allowedRepositories:[]})
test('browser source and complete Search page share requests across local slices and abort consumers',async()=>{
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const sample=sourceSnapshot()
  const calls=[]
  const api=createTopicPageApi(async(url)=>{
    const u=new URL(url,'https://local.test');calls.push(u)
    if(u.pathname==='/api/topic-page')return Response.json(sample)
    if(u.pathname!=='/api/topic-projects')throw Error('Unexpected Topic request: '+u.pathname)
    return Response.json({page:1,offset:0,perPage:100,totalCount:60,hasNext:false,
      nextPage:null,nextOffset:null,windowExhausted:false,
      items:Array.from({length:60},(_,i)=>({id:i+1,full_name:'member/p'+i,name:'p'+i,owner:'member',
        description:'',html_url:'https://github.com/member/p'+i,stargazers_count:0,language:null}))})
  })
  const controller=new AbortController()
  const first=api.getSnapshot(route,controller.signal)
  const second=api.getSnapshot(route,signal())
  controller.abort()
  await assert.rejects(first,{name:'AbortError'})
  const snapshot=await second
  assert.equal(calls.length,1)
  const slices=await Promise.all([0,25,50].map(offset=>api.getProjects(route,1,signal(),offset,snapshot.headSha)))
  assert.deepEqual(slices.flatMap(p=>p.items.map(item=>item.id)),
    Array.from({length:60},(_,i)=>i+1))
  assert.deepEqual(slices.map(p=>p.items.length),[25,25,10])
  assert.deepEqual(slices.map(p=>p.nextOffset),[25,50,null])
  assert.equal(calls.length,2)
  assert.equal(calls[1].searchParams.get('head'),snapshot.headSha)
  assert.equal(calls[1].searchParams.get('offset'),'0')
  await api.getSnapshot(route,signal(),true)
  await assert.rejects(api.getProjects(route,1,signal(),25,snapshot.headSha),
    {status:409,stage:'snapshot'})
  await api.getProjects(route,1,signal(),0,snapshot.headSha)
  assert.deepEqual(calls.map(u=>[u.pathname,u.searchParams.get('owner'),u.searchParams.get('repo'),
    u.searchParams.get('page'),u.searchParams.get('offset'),u.searchParams.get('head'),u.searchParams.get('refresh')]),[
    ['/api/topic-page','sample','repo',null,null,null,null],
    ['/api/topic-projects','sample','repo','1','0',sample.headSha,null],
    ['/api/topic-page','sample','repo',null,null,null,'1'],
    ['/api/topic-projects','sample','repo','1','0',sample.headSha,null],
  ])
})

function refreshGate(){
  let resolve
  const promise=new Promise(a=>{resolve=a})
  return {promise,resolve}
}
test('B2 browser explicit refresh bypasses ordinary pending, coalesces and preserves consumer Abort',async()=>{
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const sample=sourceSnapshot()
  const fresh={...sample,headSha:'e'.repeat(40)}
  const oldStarted=refreshGate(),oldGate=refreshGate(),newStarted=refreshGate(),newGate=refreshGate()
  const calls=[]
  const api=createTopicPageApi(async(url)=>{
    const u=new URL(url,'https://local.test');calls.push(u)
    if(u.searchParams.get('refresh')==='1'){
      newStarted.resolve();await newGate.promise;return Response.json(fresh)
    }
    oldStarted.resolve();await oldGate.promise;return Response.json(sample)
  })
  const old=api.getSnapshot(route,signal())
  await oldStarted.promise
  const abandoned=new AbortController()
  const refresh=api.getSnapshot(route,abandoned.signal,true)
  await newStarted.promise
  const joined=api.getSnapshot(route,signal(),true)
  const ordinary=api.getSnapshot(route,signal())
  abandoned.abort()
  await assert.rejects(refresh,{name:'AbortError'})
  newGate.resolve()
  for(const snapshot of await Promise.all([joined,ordinary]))assert.equal(snapshot.headSha,fresh.headSha)
  oldGate.resolve()
  assert.equal((await old).headSha,sample.headSha)
  assert.equal((await api.getSnapshot(route,signal())).headSha,fresh.headSha)
  assert.equal(calls.length,2)
  assert.deepEqual(calls.map(u=>u.searchParams.get('refresh')),[null,'1'])
})
test('B2 browser same-HEAD refresh isolates pending Search and rejects late old slices',async()=>{
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const sample=sourceSnapshot()
  const oldStarted=refreshGate(),oldGate=refreshGate(),newStarted=refreshGate(),newGate=refreshGate()
  let sourceReads=0,searchReads=0
  const api=createTopicPageApi(async(url)=>{
    const u=new URL(url,'https://local.test')
    if(u.pathname==='/api/topic-page'){sourceReads++;return Response.json(sample)}
    const number=++searchReads
    if(number===1){oldStarted.resolve();await oldGate.promise}
    if(number===2){newStarted.resolve();await newGate.promise}
    return Response.json({page:1,offset:0,perPage:100,totalCount:30,hasNext:false,
      nextPage:null,nextOffset:null,windowExhausted:false,
      items:Array.from({length:30},(_,i)=>({id:number*100+i,full_name:'member/p'+i,name:'p'+i,owner:'member',
        description:'',html_url:'https://github.com/member/p'+i,stargazers_count:0,language:null}))})
  })
  const snapshot=await api.getSnapshot(route,signal())
  const old=api.getProjects(route,1,signal(),0,snapshot.headSha)
  const rejected=assert.rejects(old,{status:409,stage:'snapshot'})
  await oldStarted.promise
  await api.getSnapshot(route,signal(),true)
  const fresh=api.getProjects(route,1,signal(),0,snapshot.headSha)
  await newStarted.promise
  const joined=api.getProjects(route,1,signal(),25,snapshot.headSha)
  newGate.resolve()
  const [a,b]=await Promise.all([fresh,joined])
  assert.equal(a.items[0].id,200);assert.equal(b.items[0].id,225)
  oldGate.resolve();await rejected
  assert.equal((await api.getProjects(route,1,signal(),0,snapshot.headSha)).items[0].id,200)
  assert.equal(sourceReads,2);assert.equal(searchReads,2)
})

test('browser API revalidates configured cover and ignores standalone legacy URL',async()=>{
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const sample=sourceSnapshot()
  const cover='https://cdn.example.test/render?width=1200#banner'
  const apiFor=payload=>createTopicPageApi(async()=>Response.json(payload))
  assert.equal((await apiFor({...sample,coverUrl:cover}).getSnapshot(route,signal())).coverUrl,null)
  assert.equal((await apiFor({...sample,config:{...sample.config,cover}}).getSnapshot(route,signal())).coverUrl,cover)
  await assert.rejects(apiFor({...sample,config:{...sample.config,cover:'javascript:alert(1)'}})
    .getSnapshot(route,signal()),{status:502,stage:'config'})
})

test('Topic Config verifies capability and actual write outcome and invalidates only the affected source caches for committed or uncertain writes',async()=>{
 const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const ready={state:'ready',target:'sample/repo',branch:'main',headSha:'eff24933566442b13db33ea82b5292a0736bbb1b',fileSha:'b8d969c44a31d3af37c2d6a3f5615c9639ae66cf',mode:'commit',canSave:true}
 let capability=ready,capabilityStatus=200,capabilityReads=0
 const capabilityApi=createTopicPageApi(observeHttp(async(address,init={})=>{
  const u=new URL(address,'https://local.test');capabilityReads++
  assert.equal(u.pathname,'/api/topic-config');assert.equal(init.method||'GET','GET')
  assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store')
  assert.equal(u.searchParams.get('owner'),'sample');assert.equal(u.searchParams.get('repo'),'repo')
  assert.equal(u.searchParams.get('capability'),'1');assert.equal(u.searchParams.get('actorId'),'42')
  return Response.json(capability,{status:capabilityStatus})
 }))
 const check=()=>capabilityApi.getConfigCapability(route,signal(),42)
 for(const value of [ready,{...ready,fileSha:null,mode:'pr'},{...ready,headSha:ready.headSha.toUpperCase(),fileSha:ready.fileSha.toUpperCase()}]){
  capability=value;const {state,...expected}=value;const before=capabilityReads
  assert.deepEqual(await check(),expected);assert.equal(capabilityReads,before+1)
 }
 for(const field of ['headSha','fileSha']){
  for(const invalid of ['g'.repeat(40),String.fromCharCode(92).repeat(40),'a'.repeat(39),'a'.repeat(41),42]){
   capability={...ready,[field]:invalid};const before=capabilityReads
   await assert.rejects(check(),{status:502});assert.equal(capabilityReads,before+1)
  }
 }
 for(const patch of [{headSha:null},{fileSha:undefined},{target:'sample/other'},{canSave:false},{branch:''},{mode:'unknown'}]){
  capability={...ready,...patch};const before=capabilityReads
  await assert.rejects(check(),{status:502});assert.equal(capabilityReads,before+1)
 }
 capabilityStatus=403;capability={error:'permission denied'};await assert.rejects(check(),{status:403})
 const sample=sourceSnapshot(),other={owner:'sample',repo:'other'}
 const otherSnapshot={...sample,repository:{owner:'sample',name:'other',full_name:'sample/other',
  html_url:'https://github.com/sample/other'}}
 const draft='topic: edited-topic\nwhitelist: true\n'
 const calls=[],writeBodies=[]
 let reply=()=>Response.json({state:'pending_pr',branch:'maintenance',effective:false,prUrl:'https://github.com/sample/repo/pull/81'})
 let generation=0
 const api=createTopicPageApi(observeHttp(async(address,init={})=>{
  const u=new URL(address,'https://local.test'),method=init.method||'GET'
  assert.equal(u.origin,'https://local.test')
  assert.equal(init.credentials,'same-origin')
  assert.equal(init.cache,'no-store')
  if(u.pathname==='/api/topic-config'&&method==='POST'){
   calls.push('write')
   assert.equal(u.search,'')
   assert.equal(init.headers['X-LabourChain-Write'],'1')
   writeBodies.push(JSON.parse(init.body))
   return reply()
  }
  assert.equal(method,'GET')
  assert.equal(u.searchParams.get('owner'),'sample')
  const repo=u.searchParams.get('repo')
  assert.ok(['repo','other'].includes(repo))
  if(u.pathname==='/api/topic-page'){
   calls.push('snapshot:'+repo)
   return Response.json(repo==='repo'?sample:otherSnapshot)
  }
  assert.equal(u.pathname,'/api/topic-projects')
  assert.equal(u.searchParams.get('head'),sample.headSha)
  assert.equal(u.searchParams.get('page'),'1')
  assert.equal(u.searchParams.get('offset'),'0')
  calls.push('projects:'+repo)
  return Response.json({page:1,offset:0,perPage:100,totalCount:30,hasNext:false,nextPage:null,
   nextOffset:null,windowExhausted:false,items:Array.from({length:30},(_,i)=>({
    id:1+i+(repo==='repo'?generation*100:1000),full_name:'member/p'+i,name:'p'+i,
    owner:'member',description:'',html_url:'https://github.com/member/p'+i,stargazers_count:0,language:null}))})
 }))
 const read=async target=>{
  const snapshot=await api.getSnapshot(target,signal())
  return api.getProjects(target,1,signal(),0,snapshot.headSha)
 }
 const save=()=>api.saveConfig(route,draft,sample.headSha,sample.configSha,signal(),42)
 assert.equal((await read(route)).items[0].id,1)
 assert.equal((await read(other)).items[0].id,1001)
 assert.deepEqual(await save(),{state:'pending_pr',branch:'maintenance',effective:false,prUrl:'https://github.com/sample/repo/pull/81'})
 const expectedBody={...route,content:draft,expectedHeadSha:sample.headSha,expectedFileSha:sample.configSha,confirmed:true,actorId:42}
 assert.deepEqual(writeBodies,[expectedBody])
 for(const [response,expected] of [
  [()=>Response.json({error:'stale version'},{status:409}),{status:409,outcomeUnknown:false}],
  [()=>Response.json({state:'pending_pr',branch:'maintenance',effective:true,prUrl:'https://github.com/sample/repo/pull/81'}),{status:502,outcomeUnknown:true}],
  [()=>{throw TypeError('connection lost')},{status:502,outcomeUnknown:true}],
 ]){
  reply=response
  const before=calls.length
  await assert.rejects(save(),expected)
  assert.deepEqual(calls.slice(before),['write'])
  if(expected.outcomeUnknown)await assert.rejects(api.getProjects(route,1,signal(),0,sample.headSha),{status:409,stage:'snapshot'})
  else assert.equal((await read(route)).items[0].id,1)
 }
 // Unknown outcomes evict only their own source; pending PR and definitive rejection do not.
 assert.equal((await read(route)).items[0].id,1)
 assert.equal((await read(other)).items[0].id,1001)
 assert.deepEqual(calls,['snapshot:repo','projects:repo','snapshot:other','projects:other',...Array(4).fill('write'),'snapshot:repo','projects:repo'])
 reply=()=>Response.json({state:'committed',branch:'main',effective:true,commitSha:'c'.repeat(40)})
 generation=1
 assert.equal((await save()).state,'committed')
 await assert.rejects(api.getProjects(route,1,signal(),0,sample.headSha),{status:409,stage:'snapshot'})
 // A subsequent source read may still observe the previous HEAD. Its old local slices must not be reused.
 await api.getSnapshot(route,signal())
 await assert.rejects(api.getProjects(route,1,signal(),25,sample.headSha),{status:409,stage:'snapshot'})
 assert.equal((await read(route)).items[0].id,101)
 assert.equal((await read(other)).items[0].id,1001)
 assert.deepEqual(calls.slice(-3),['write','snapshot:repo','projects:repo'])
 assert.deepEqual(writeBodies,Array(5).fill(expectedBody))
})

test('participation browser transport accepts only exact receipt and definite rejection contracts',async()=>{
 const {createParticipationApi}=await vite.ssrLoadModule('/plugins/topic-page/src/participation-service.ts')
 const target={id:77,owner:'member',repo:'project',full_name:'member/project',html_url:'https://github.com/member/project'}
 const common={sourceId:50,topic:'labourchain',target,registered:true}
 const preview={...common,state:'ready',names:['existing'],sourceHead:'b'.repeat(40),proof:'proof'}
 const receipt={...common,state:'associated',names:['existing','labourchain']}
 let response,calls=0
 const api=createParticipationApi(async(url,init)=>{calls++;assert.equal(url,'/api/topic-projects');assert.equal(init.method,'POST');return response})
 for(const [body,status] of [
  [{...receipt,state:['associated']},200],[{...receipt,state:'unknown'},200],
  [{...receipt,outcomeUnknown:true},200],[{...receipt,error:'contradiction'},200],
  [receipt,201],[{...receipt,names:['labourchain']},200],
  [{outcomeUnknown:false},502],[{state:'unknown',error:'unknown',outcomeUnknown:false},502],
  [{state:'rejected',outcomeUnknown:false},403],[{state:'rejected',error:' ',outcomeUnknown:false},403],
  [{state:['rejected'],error:'denied',outcomeUnknown:false},403],
  [{state:'administration_required',error:'denied',outcomeUnknown:false},502],
  [{state:'rejected',error:'denied',outcomeUnknown:false,receipt},403],
  [{state:'target_authorization_required',error:'denied',outcomeUnknown:false,actionUrl:'https://evil.test'},403]
 ]){
  response=Response.json(body,{status});const before=calls
  await assert.rejects(api.join(route,42,preview,signal()),{outcomeUnknown:true})
  assert.equal(calls,before+1)
 }
 for(const [state,status] of [['administration_required',403],['source_changed',409],['rejected',502],['rejected',503],['rate_limited',429],['account_installation_unknown',502]]){
  response=Response.json({state,error:'verified rejection',outcomeUnknown:false},{status})
  await assert.rejects(api.join(route,42,preview,signal()),{state,status,outcomeUnknown:false})
 }
 response=Response.json(receipt)
 assert.deepEqual(await api.join(route,42,preview,signal()),receipt)
})

test('base to display upgrades once without changing config fields or replaying source on each viewer',async()=>{
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const sample=sourceSnapshot(),calls=[]
  const inherited='https://images.example/banner.png'
  const api=createTopicPageApi(async url=>{
    const u=new URL(url,'https://local.test');calls.push(u)
    return Response.json({...sample,...(u.searchParams.get('view')==='display'?{effectiveBanner:{state:'configured',source:'venture',url:inherited}}:{})})
  })
  const base=await api.getSnapshot(route,signal())
  assert.equal(base.effectiveBanner,undefined)
  const display=await Promise.all([api.getSnapshot(route,signal(),false,true),api.getSnapshot(route,signal(),false,true)])
  for(const value of display){
    assert.deepEqual(value.effectiveBanner,{state:'configured',source:'venture',url:inherited})
    assert.equal(value.config.cover,undefined)
    assert.equal(value.coverUrl,null)
  }
  assert.equal(calls.length,2)
  assert.equal(calls[1].searchParams.get('view'),'display')
  assert.equal(await api.getSnapshot(route,signal()),base)
  await api.getSnapshot(route,signal(),false,true)
  assert.equal(calls.length,2)
  api.invalidateSource(route)
  await api.getSnapshot(route,signal(),false,true)
  assert.equal(calls.length,3)
  assert.equal((await api.getSnapshot(route,signal())).effectiveBanner,undefined)
  assert.equal(calls.length,3)
  // A display-only request can outlive its base generation. The real browser transport must reject it.
  for(const transition of ['refresh','write']){
    const started=refreshGate(),gate=refreshGate(),otherRoute={owner:'sample',repo:'other'}
    const fresh={...sample,headSha:'e'.repeat(40)},other={...sample,repository:{...sample.repository,name:'other',full_name:'sample/other',html_url:'https://github.com/sample/other'}}
    const freshBanner='https://images.example/fresh.png',otherBanner='https://images.example/other.png'
    let generation=0,otherReads=0,searchReads=0
    const browser=createTopicPageApi(async url=>{
      const u=new URL(url,'https://local.test'),isOther=u.searchParams.get('repo')==='other',show=u.searchParams.get('view')==='display'
      if(u.pathname==='/api/topic-projects'){
        searchReads++
        return Response.json({page:1,offset:0,perPage:100,totalCount:0,hasNext:false,nextPage:null,nextOffset:null,windowExhausted:false,items:[]})
      }
      assert.equal(u.pathname,'/api/topic-page')
      if(isOther){otherReads++;return Response.json({...other,...(show?{effectiveBanner:{state:'configured',source:'venture',url:otherBanner}}:{})})}
      const selected=generation?fresh:sample,urlValue=generation?freshBanner:inherited
      if(show&&!generation){started.resolve();await gate.promise}
      return Response.json({...selected,...(show?{effectiveBanner:{state:'configured',source:'venture',url:urlValue}}:{})})
    })
    const previous=await browser.getSnapshot(route,signal())
    await browser.getSnapshot(otherRoute,signal(),false,true)
    const otherBase=await browser.getSnapshot(otherRoute,signal()),beforeOther=otherReads
    const stale=browser.getSnapshot(route,signal(),false,true),rejected=assert.rejects(stale,{status:409,stage:'snapshot'})
    await started.promise
    try{
      assert.equal(await browser.getSnapshot(route,signal()),previous)
      await browser.getProjects(route,1,signal(),0,previous.headSha);assert.equal(searchReads,1)
      generation=1
      if(transition==='write'){
        const {createRepoConfigApi}=await vite.ssrLoadModule('/plugins/repo-config/src/service.ts')
        const invalidations=[],requests=[]
        let reply=()=>Response.json({state:'awaiting_pr_merge',prUrl:'https://github.com/sample/repo/pull/88'})
        const configApi=createRepoConfigApi(async(url,init)=>{
          requests.push(JSON.parse(init.body));assert.equal(url,'/api/repo-config');assert.equal(init.method,'POST');return reply()
        },(owner,repo)=>{invalidations.push([owner,repo]);browser.invalidateSource({owner,repo})})
        const context={actorId:42,branch:'main',expectedHeadSha:sample.headSha,expectedFileSha:sample.configSha}
        const save=()=>configApi.save('sample','repo','version: 1\nupdates: 12\nteam: []\n',sample.headSha,sample.configSha,signal(),context)
        assert.equal((await save()).state,'awaiting_pr_merge');assert.deepEqual(invalidations,[])
        reply=()=>Response.json({state:'rejected',error:'verified rejection',outcomeUnknown:false},{status:409})
        await assert.rejects(save(),{outcomeUnknown:false});assert.deepEqual(invalidations,[])
        assert.equal(await browser.getSnapshot(route,signal()),previous)
        reply=()=>Response.json({state:'sync_pending',commitSha:'c'.repeat(40),fileSha:'d'.repeat(40)})
        assert.equal((await save()).state,'sync_pending');assert.deepEqual(invalidations,[['sample','repo']])
        await assert.rejects(browser.getProjects(route,1,signal(),0,previous.headSha),{status:409,stage:'snapshot'})
        await browser.getSnapshot(route,signal())
        reply=()=>Response.json({state:'partial_failure',error:'unknown',outcomeUnknown:true})
        assert.equal((await save()).outcomeUnknown,true)
        assert.deepEqual(invalidations,[['sample','repo'],['sample','repo']])
        await browser.getSnapshot(route,signal())
        reply=()=>{throw Error('connection lost')}
        await assert.rejects(save(),{outcomeUnknown:true})
        assert.deepEqual(invalidations,Array(3).fill(['sample','repo']))
        assert.equal(requests.length,5);assert.ok(requests.every(x=>x.owner==='sample'&&x.repo==='repo'&&x.action==='save_config'))
      }
      const next=await browser.getSnapshot(route,signal(),transition==='refresh',true)
      assert.equal(next.headSha,fresh.headSha);assert.equal(next.effectiveBanner.url,freshBanner)
      assert.equal(await browser.getSnapshot(otherRoute,signal()),otherBase)
      assert.equal((await browser.getSnapshot(otherRoute,signal(),false,true)).effectiveBanner.url,otherBanner)
      assert.equal(otherReads,beforeOther)
    }finally{gate.resolve()}
    await rejected
    assert.equal((await browser.getSnapshot(route,signal(),false,true)).effectiveBanner.url,freshBanner)
    assert.equal((await browser.getSnapshot(route,signal())).effectiveBanner,undefined)
  }

  // Exercise the actual Home HTTP decoder: preserve ordinary data and reject contradictory projections.
  const {createRepoHomeApi}=await vite.ssrLoadModule('/plugins/repo-home/src/service.ts')
  const identity={repositoryId:50,fullName:'sample/repo',branch:'main',headSha:sample.headSha}
  const local='https://images.example/local.png',portrait='https://images.example/portrait.png'
  const home={repository:{id:50,full_name:'sample/repo',name:'repo',description:'project',html_url:'https://github.com/sample/repo',default_branch:'main'},branch:'main',
    readme:{state:'ready',content:'# Project',path:'README.md'},team:{state:'empty',members:[]},
    venture:{state:'ready',version:2,branch:'main',headSha:sample.headSha,fileSha:sample.configSha,updates:12},
    activity:{...identity,state:'available',configSha:'c'.repeat(40)},
    effectiveBanner:{...identity,state:'configured',source:'topic',configurationState:'ready',url:inherited}}
  for(const [venture,activity,projection,expected,expectedActivity] of [
    [{}, {}, {},'topic','available'],
    [{cover:portrait}, {}, {},'topic','available'],
    [{banner:'javascript:alert(1)'}, {}, {},undefined,'available'],
    [{banner:null}, {}, {},undefined,'available'],
    [{banner:local}, {}, {},undefined,'available'],
    [{banner:local}, {}, {source:'venture',url:local},'venture','available'],
    [{}, {state:['available']}, {},undefined,'unknown'],
    [{}, {repositoryId:51}, {},undefined,'unknown'],
    [{}, {headSha:'f'.repeat(40)}, {},undefined,'unknown'],
    [{}, {}, {fullName:'sample/other'},undefined,'available'],
    [{version:1,cover:local}, {}, {},undefined,'available'],
    [{}, {}, {state:'missing',url:undefined,source:undefined},undefined,'available']
  ]){
    const wire={...home,venture:{...home.venture,...venture},activity:{...home.activity,...activity},effectiveBanner:{...home.effectiveBanner,...projection}}
    let reads=0
    const api=createRepoHomeApi(async url=>{reads++;assert.equal(new URL(url,'https://local.test').pathname,'/api/repo-home');return Response.json(wire)})
    const value=await api.getHome('sample','repo','main',signal())
    assert.equal(value.activity.state,expectedActivity)
    assert.equal(value.effectiveBanner.source,expected)
    assert.equal(value.venture.state,'ready');assert.equal(value.readme.content,'# Project')
    if(venture.banner===local||venture.cover===local)assert.equal(value.venture.banner,local)
    assert.equal(reads,1)
  }
})


test('browser Cover cache coalesces public repository identity, remembers absence and preserves success after failed refresh',async()=>{
  const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
  const p=id=>({id,full_name:'member/p'+id,name:'p'+id,owner:'member',html_url:'https://github.com/member/p'+id,description:'',stargazers_count:0,language:null})
  const old='https://cdn.example.test/old.webp',fresh='https://cdn.example.test/new.webp',calls=[]
  const gate=refreshGate()
  let phase='initial'
  const api=createTopicPageApi(async(address,init)=>{
    const u=new URL(address,'https://local.test'),id=Number(u.searchParams.get('repositoryId'));calls.push(id)
    assert.equal(u.pathname,'/api/topic-projects');assert.equal(u.searchParams.get('view'),'cover');assert.equal(u.searchParams.get('owner'),'member');assert.equal(u.searchParams.get('repo'),'p'+id)
    assert.equal(init.method??'GET','GET')
    if(id===1&&phase==='initial')await gate.promise
    if(phase==='failure')return Response.json({error:'limited'},{status:429})
    return Response.json({repositoryId:id,full_name:'member/p'+id,cover_url:id===2?null:phase==='fresh'?fresh:old})
  })
  const controller=new AbortController(),a=api.getProjectCover(p(1),controller.signal),b=api.getProjectCover(p(1),signal())
  controller.abort();await assert.rejects(a,{name:'AbortError'});gate.resolve()
  assert.equal(await b,old);assert.equal(await api.getProjectCover(p(1),signal()),old)
  assert.equal(await api.getProjectCover(p(2),signal()),null);assert.equal(await api.getProjectCover(p(2),signal()),null)
  assert.deepEqual(calls,[1,2])
  phase='failure';await assert.rejects(api.getProjectCover(p(1),signal(),true),{status:429})
  assert.equal(await api.getProjectCover(p(1),signal()),old)
  await assert.rejects(api.getProjectCover(p(3),signal()),{status:429})
  assert.deepEqual(calls,[1,2,1])
  phase='fresh';await assert.rejects(api.getProjectCover(p(3),signal()),{status:429})
  assert.deepEqual(calls,[1,2,1])
  const clock=Date.now
  try{const later=clock()+61000;Date.now=()=>later
   assert.equal(await api.getProjectCover(p(3),signal()),fresh)
   assert.equal(await api.getProjectCover(p(1),signal(),true),fresh)
  }finally{Date.now=clock}
  assert.deepEqual(calls,[1,2,1,3,1])
  await assert.rejects(api.getProjectCover({...p(1),html_url:'https://github.com/other/p1'},signal()),{status:400})
  assert.deepEqual(calls,[1,2,1,3,1])
})

test('Topic waits survive a document reload in the same session, isolate new sessions, and do not persist credentials',async()=>{
 const {topicBudget,checkTopicBudget,noteTopicBudget}=await vite.ssrLoadModule('/plugins/topic-page/src/topic-read-budget.ts')
 const {browserRequest}=await vite.ssrLoadModule('/plugins/shared/src/browser-http.ts')
 const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const previous={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,now:Date.now}
 const storage=new Map(),sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
 const marker='a'.repeat(43),next='b'.repeat(43)
 const reload=value=>{
   globalThis.window=Object.assign(new EventTarget(),{sessionStorage})
   globalThis.document={cookie:'__Host-lc-topic-read-epoch='+value}
 }
 let calls=0,now=Date.now()
 try{
  Date.now=()=>now;reload(marker)
  globalThis.fetch=async()=>{calls++;return Response.json({error:'limited',stage:'repository'},{status:429,headers:{'Retry-After':'30','X-LC-Topic-Quota-Mode':'session','X-LC-Topic-Quota-Resource':'core'}})}
  const first=createTopicPageApi(browserRequest)
  await assert.rejects(first.getSnapshot(route,signal()),{status:429});assert.equal(calls,1)
  reload(marker)
  const again=createTopicPageApi(browserRequest)
  await assert.rejects(again.getSnapshot(route,signal(),true),{status:429});assert.equal(calls,1)
  checkTopicBudget(browserRequest,topicBudget('search'),signal())
  const stored=JSON.parse(storage.get('labourchain:topic-read-waits:v1'))
  assert.deepEqual(stored,{epoch:marker,waits:{source:now+30000}})
  reload(next)
  globalThis.fetch=async()=>{calls++;return Response.json(sourceSnapshot())}
  assert.equal((await createTopicPageApi(browserRequest).getSnapshot(route,signal())).headSha,sourceSnapshot().headSha)
  assert.equal(calls,2)
  const stale=topicBudget('source');reload(marker)
  noteTopicBudget(browserRequest,stale,{status:429,retryAfter:'90'},'session')
  now+=31000
  checkTopicBudget(browserRequest,topicBudget('source'),signal())
  // Raw CDN is independent of the account's credential.
  noteTopicBudget(browserRequest,topicBudget('source'),{status:429,retryAfter:'15'},'anonymous','raw')
  reload(next);assert.throws(()=>checkTopicBudget(browserRequest,topicBudget('source'),signal()),{status:429})
  checkTopicBudget(browserRequest,topicBudget('cover'),signal())
  now+=16000;checkTopicBudget(browserRequest,topicBudget('source'),signal())
 }finally{
  Date.now=previous.now;globalThis.fetch=previous.fetch
  if(previous.window===undefined)delete globalThis.window;else globalThis.window=previous.window
  if(previous.document===undefined)delete globalThis.document;else globalThis.document=previous.document
 }
})

test('public uploaded Cover projection survives ordinary reload, invalidates on version, expiry and account change',async()=>{
 const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {browserRequest}=await vite.ssrLoadModule('/plugins/shared/src/browser-http.ts')
 const previous={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,now:Date.now}
 const storage=new Map(),sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
 const marker='c'.repeat(43),other='d'.repeat(43),old='https://raw.githubusercontent.com/member/p1/'+'a'.repeat(40)+'/cover.jpg',fresh='https://raw.githubusercontent.com/member/p1/'+'b'.repeat(40)+'/cover.webp'
 const project={id:1,owner:'member',name:'p1',full_name:'member/p1',html_url:'https://github.com/member/p1',description:'',language:null,stargazers_count:0,pushedAt:'2026-12-01T00:00:00Z'}
 let now=Date.now(),value=old,calls=[]
 function reload(epoch=marker){globalThis.window=Object.assign(new EventTarget(),{sessionStorage});globalThis.document={cookie:'__Host-lc-topic-read-epoch='+epoch};return createTopicPageApi(browserRequest)}
 try{
  Date.now=()=>now
  globalThis.fetch=async address=>{const u=new URL(address,'https://local.test');calls.push(u);return value==='limited'?Response.json({error:'limited',stage:'cover'},{status:429,headers:{'Retry-After':'1','X-LC-Topic-Quota-Mode':'session'}}):Response.json({repositoryId:1,full_name:'member/p1',cover_url:value})}
  assert.equal(await reload().getProjectCover(project,signal(),false,true),old)
  assert.equal(await reload().getProjectCover(project,signal(),false,true),old);assert.equal(calls.length,1)
  value=fresh;const changed={...project,pushedAt:'2026-12-02T00:00:00Z'}
  assert.equal(await reload().getProjectCover(changed,signal(),false,true),fresh)
  assert.equal(calls.at(-1).searchParams.get('refresh'),'1')
  value=null;now+=31000
  assert.equal(await reload().getProjectCover(changed,signal(),false,true),null)
  assert.equal(await reload().getProjectCover(changed,signal(),false,true),null);assert.equal(calls.length,3)
  value='https://cdn.example.test/opaque?signature=secret'
  assert.equal(await reload(other).getProjectCover(changed,signal(),false,true),value)
  assert.doesNotMatch([...storage.values()].join(' '),/signature|secret/)
  await reload(other).getProjectCover(changed,signal(),false,true);assert.equal(calls.length,5)
  value='limited';await assert.rejects(reload(other).getProjectCover(changed,signal(),true,true),{status:429})
  await assert.rejects(reload(other).getProjectCover(changed,signal(),false,true),{status:429});assert.equal(calls.length,6)
  value=fresh;now+=2000;assert.equal(await reload(other).getProjectCover(changed,signal(),false,true),fresh);assert.equal(calls.length,7)
 }finally{
  Date.now=previous.now;globalThis.fetch=previous.fetch
  if(previous.window===undefined)delete globalThis.window;else globalThis.window=previous.window
  if(previous.document===undefined)delete globalThis.document;else globalThis.document=previous.document
 }
})


test('Cover pending version and real session changes cannot persist or deliver superseded results',async()=>{
 const {createTopicPageApi}=await vite.ssrLoadModule('/plugins/topic-page/src/service.ts')
 const {browserRequest}=await vite.ssrLoadModule('/plugins/shared/src/browser-http.ts')
 const {emitSessionChanged}=await vite.ssrLoadModule('/plugins/shared/src/session-change.ts')
 const previous={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch}
 const storage=new Map(),sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
 const marker='e'.repeat(43),project={id:1,owner:'member',name:'p1',full_name:'member/p1',html_url:'https://github.com/member/p1',description:'',language:null,stargazers_count:0,pushedAt:'2026-12-01T00:00:00Z'}
 const changed={...project,pushedAt:'2026-12-02T00:00:00Z'}
 const old='https://raw.githubusercontent.com/member/p1/'+'a'.repeat(40)+'/cover.jpg',fresh='https://raw.githubusercontent.com/member/p1/'+'b'.repeat(40)+'/cover.webp'
 const calls=[],gates=[]
 const wire=cover=>Response.json({repositoryId:1,full_name:'member/p1',cover_url:cover})
 try{
  globalThis.window=Object.assign(new EventTarget(),{sessionStorage})
  globalThis.document={cookie:'__Host-lc-topic-read-epoch='+marker}
  globalThis.fetch=async address=>{calls.push(new URL(address,'https://local.test'));const gate=refreshGate();gates.push(gate);return await gate.promise}
  const api=createTopicPageApi(browserRequest)
  const consumer=new AbortController(),a=api.getProjectCover(project,consumer.signal,false,true),aRejected=assert.rejects(a,{name:'AbortError'})
  const oldShared=assert.rejects(api.getProjectCover(project,signal(),false,true),{name:'AbortError'})
  consumer.abort();await aRejected
  const b=api.getProjectCover(changed,signal(),false,true),joined=api.getProjectCover(changed,signal(),false,true)
  assert.equal(calls.length,2);assert.equal(calls[1].searchParams.get('version'),changed.pushedAt)
  assert.equal(calls[1].searchParams.get('refresh'),'1')
  gates[1].resolve(wire(fresh));assert.equal(await b,fresh);assert.equal(await joined,fresh)
  gates[0].resolve(wire(old));await oldShared
  const stored=()=>JSON.parse(storage.get('labourchain:public-cover-projections:v1')).entries['1:member/p1']
  assert.equal(stored().version,changed.pushedAt);assert.equal(stored().value,fresh)
  const a2=api.getProjectCover(project,signal(),true,true),a2Rejected=assert.rejects(a2,{name:'AbortError'})
  const b2=api.getProjectCover(changed,signal(),false,true),joined2=api.getProjectCover(changed,signal(),false,true)
  assert.equal(calls.length,4);assert.equal(calls[3].searchParams.get('refresh'),'1')
  gates[2].resolve(wire(old));await a2Rejected
  gates[3].resolve(wire(fresh));assert.equal(await b2,fresh);assert.equal(await joined2,fresh)
  assert.equal(stored().version,changed.pushedAt);assert.equal(stored().value,fresh)
  const stale=api.getProjectCover(changed,signal(),true,true),staleRejected=assert.rejects(stale,{name:'AbortError'})
  emitSessionChanged()
  const next=api.getProjectCover(changed,signal(),false,true)
  assert.equal(calls.length,6)
  gates[5].resolve(wire(null));assert.equal(await next,null)
  gates[4].resolve(wire(old));await staleRejected
  assert.equal(stored().value,null)
  assert.equal(await api.getProjectCover(changed,signal(),false,true),null);assert.equal(calls.length,6)
 }finally{
  for(const gate of gates)gate.resolve(wire(null))
  globalThis.fetch=previous.fetch
  if(previous.window===undefined)delete globalThis.window;else globalThis.window=previous.window
  if(previous.document===undefined)delete globalThis.document;else globalThis.document=previous.document
 }
})
