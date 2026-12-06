import {githubHttpFixture} from './helpers/github-http.mjs'
import {productionRequest} from './helpers/production-request.mjs'
import {sessionCookie} from '../api/_oauth.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createTopicSourceStore} from '../plugins/topic-page/server/_topic-source.mjs'
import {createTopicPageEndpoint} from '../api/_topic-page.mjs'
import {createTopicProjectsEndpoint} from '../api/_topic-projects.mjs'
import {topicReadFixture,HEAD,ROOT_TREE,PROJECT_TREE,blobSha,json} from './helpers/topic-read-fixture.mjs'

const source='https://labour.test/api/topic-page?owner=sample&repo=repo'
const projects='https://labour.test/api/topic-projects?owner=sample&repo=repo&head='+HEAD
const candidate=id=>({id,full_name:'member/p'+id,name:'p'+id,owner:{login:'member'},
  private:false,html_url:'https://github.com/member/p'+id})
const counts=calls=>[
  calls.filter(c=>c.host==='api.github.com'&&c.path!=='/search/repositories').length,
  calls.filter(c=>c.host==='raw.githubusercontent.com').length,
  calls.filter(c=>c.path==='/search/repositories').length]
function endpoints(m,options={}){
  const store=createTopicSourceStore({fetcher:m.fetcher,...options})
  return {store,meta:createTopicPageEndpoint({fetcher:m.fetcher,store}),
    list:createTopicProjectsEndpoint({fetcher:m.fetcher,store})}
}
const get=(endpoint,url)=>endpoint.fetch(new Request(url))
test('#83 cold 50-file source: 4 core REST, 52 Raw, one Search per page; concurrent requests coalesce',async()=>{
  const declarations=Object.fromEntries(Array.from({length:50},(_,i)=>[
    (i+1)+'-member-p'+(i+1)+'.yaml','repository: member/p'+(i+1)+'\n']))
  let active=0,peak=0
  const config='topic: labourchain\ncover: https://raw.githubusercontent.com/sample/repo/'+HEAD+'/cover.png\n'
  const m=topicReadFixture({projects:declarations,config,cover:'image',intercept:async u=>{
    if(u.hostname==='raw.githubusercontent.com'&&u.pathname.includes('/projects/')){
      active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,1));active--
    }
  },search:u=>({total_count:200,incomplete_results:false,items:
    Array.from({length:100},(_,i)=>candidate((Number(u.searchParams.get('page'))-1)*100+i+1))})})
  const {meta,list}=endpoints(m)
  const [a,b,c]=await Promise.all([get(meta,source),get(list,projects),get(list,projects)])
  assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(c.status,200)
  const snapshot=await a.json(),page=await b.json()
  assert.equal(snapshot.allowedRepositories.length,50)
  assert.equal(snapshot.configSha,blobSha(config))
  assert.equal(snapshot.coverUrl,'https://raw.githubusercontent.com/sample/repo/'+HEAD+'/cover.png')
  assert.equal(page.items.length,50);assert.deepEqual(await c.json(),page)
  assert.deepEqual(counts(m.calls),[4,52,1])
  assert.ok(peak<=5&&peak>1)
  assert.ok(m.calls.every(c=>!c.auth&&c.method==='GET'))
  assert.ok(m.calls.filter(c=>c.host==='raw.githubusercontent.com').every(c=>c.path.includes('/'+HEAD+'/')))
  assert.equal((await get(list,projects+'&page=2')).status,200)
  assert.equal((await get(list,projects+'&page=2')).status,200)
  assert.equal((await get(meta,source)).status,200)
  assert.deepEqual(counts(m.calls),[4,52,2])
})
test('#83 cache TTL, refresh and effective-config invalidation; cold version mismatch refuses pagination',async()=>{
  let now=0,head=HEAD
  const versions=[topicReadFixture({projects:null,config:'topic: labourchain\nwhitelist: false\n'}),
    topicReadFixture({head:'e'.repeat(40),config:'topic: changed\n',projects:null})]
  const m={fetcher:(url,init)=>versions[head===HEAD?0:1].fetcher(url,init)}
  const {store,meta,list}=endpoints(m,{now:()=>now})
  assert.equal((await get(list,projects)).status,200)
  now=119999
  assert.equal((await get(list,projects)).status,200)
  assert.deepEqual(counts(versions[0].calls),[3,2,1])
  now=120001
  assert.equal((await get(list,projects)).status,200)
  assert.deepEqual(counts(versions[0].calls),[3,2,2])
  assert.equal((await get(meta,source+'&refresh=1')).status,200)
  assert.equal((await get(list,projects)).status,200)
  assert.deepEqual(counts(versions[0].calls),[6,4,3])
  head='e'.repeat(40)
  store.invalidate('SAMPLE','REPO')
  const mismatch=await get(list,projects+'&page=2')
  assert.equal(mismatch.status,409);assert.equal((await mismatch.json()).stage,'snapshot')
  assert.deepEqual(counts(versions[1].calls),[3,2,0])
  const cold=endpoints(m)
  assert.equal((await get(cold.list,projects+'&page=2')).status,409)
  assert.equal((await get(meta,source)).status,200)
  now+=300001
  const before=counts(versions[1].calls)
  assert.equal((await get(meta,source)).status,200)
  assert.deepEqual(counts(versions[1].calls),[before[0]+3,before[1]+2,before[2]])
})
test('#83 Raw failure, mismatching blob, truncated tree and Search failure are not cached',async()=>{
  for(const mode of ['raw-429','raw-404','raw-mismatch','truncated','search-incomplete']){
    let fail=true
    const m=topicReadFixture({projects:{'one.yaml':'repository: member/p1\n'},
      intercept:u=>{
        if(!fail)return
        if(mode==='raw-429'&&u.pathname.endsWith('/one.yaml'))return new Response('',{status:429})
        if(mode==='raw-404'&&u.pathname.endsWith('/one.yaml'))return new Response('',{status:404})
        if(mode==='raw-mismatch'&&u.pathname.endsWith('/one.yaml'))return new Response('repository: member/p2\n')
        if(mode==='truncated'&&u.pathname.endsWith(ROOT_TREE))return json({sha:ROOT_TREE,truncated:true,tree:[]})
      },search:()=>({total_count:1,incomplete_results:fail&&mode==='search-incomplete',items:[candidate(1)]})})
    let now=Date.now()
    const {list}=endpoints(m,{now:()=>now})
    const result=await get(list,projects)
    assert.equal(result.status,mode==='raw-429'?429:mode==='raw-404'?404:502,mode)
    if(mode!=='search-incomplete')assert.equal(counts(m.calls)[2],0)
    fail=false
    if(mode==='raw-429'){
      const count=m.calls.length
      assert.equal((await get(list,projects)).status,429)
      assert.equal(m.calls.length,count,'active Raw wait blocks repeat source fan-out')
      now+=61000
    }
    const retry=await get(list,projects)
    assert.equal(retry.status,200,mode);assert.equal((await retry.json()).items[0].id,1)
  }
})
function deferred(){
  let resolve,reject
  const promise=new Promise((a,b)=>{resolve=a;reject=b})
  return {promise,resolve,reject}
}

test('#83 B2 server refresh bypasses old ordinary source, coalesces refresh and blocks its late Search',async()=>{
  const oldStarted=deferred(),oldGate=deferred(),newStarted=deferred(),newGate=deferred()
  let sourceReads=0
  const nextHead='e'.repeat(40)
  const old=topicReadFixture({projects:null,config:'topic: old\nwhitelist: false\n'})
  const next=topicReadFixture({head:nextHead,projects:null,config:'topic: fresh\nwhitelist: false\n',
    search:()=>({total_count:1,incomplete_results:false,items:[candidate(2)]})})
  // Hold the old read at its final Raw request, after the old HEAD/tree
  // have already been resolved.
  let version=old
  const m={fetcher:async(url,init)=>{
    const u=new URL(url)
    const selected=version
    if(u.pathname==='/repos/sample/repo')sourceReads++
    if(selected===old&&u.hostname==='raw.githubusercontent.com'&&u.pathname.endsWith('/topics.config.yaml')){
      oldStarted.resolve();await oldGate.promise
    }
    if(selected===next&&u.pathname==='/repos/sample/repo'){
      newStarted.resolve();await newGate.promise
    }
    return selected.fetcher(url,init)
  }}
  const {meta,list}=endpoints(m)
  const stale=get(list,projects)
  await oldStarted.promise
  version=next
  const refresh=get(meta,source+'&refresh=1')
  await newStarted.promise
  const joined=get(meta,source+'&refresh=1')
  const ordinary=get(meta,source)
  newGate.resolve()
  for(const response of await Promise.all([refresh,joined,ordinary])){
    assert.equal(response.status,200);assert.equal((await response.json()).headSha,nextHead)
  }
  oldGate.resolve()
  assert.equal((await stale).status,409)
  assert.equal(sourceReads,2)
  assert.equal(counts(old.calls)[2],0)
  const current=await get(list,projects.replace(HEAD,nextHead))
  assert.equal(current.status,200);assert.equal((await current.json()).items[0].id,2)
  assert.equal((await (await get(meta,source)).json()).headSha,nextHead)
  assert.equal(sourceReads,2)
})
test('#83 B2 same-HEAD server refresh isolates old pending Search and late completion',async()=>{
  const oldStarted=deferred(),oldGate=deferred(),newStarted=deferred(),newGate=deferred()
  let searches=0
  const m=topicReadFixture({projects:null,config:'topic: labourchain\nwhitelist: false\n',
    search:async()=>{
      const number=++searches
      if(number===1){oldStarted.resolve();await oldGate.promise}
      if(number===2){newStarted.resolve();await newGate.promise}
      return {total_count:1,incomplete_results:false,items:[candidate(number)]}
    }})
  const {meta,list}=endpoints(m)
  await get(meta,source)
  const oldPage=get(list,projects)
  await oldStarted.promise
  assert.equal((await get(meta,source+'&refresh=1')).status,200)
  const newPage=get(list,projects)
  await newStarted.promise
  const joined=get(list,projects)
  newGate.resolve()
  for(const response of await Promise.all([newPage,joined])){
    assert.equal(response.status,200);assert.equal((await response.json()).items[0].id,2)
  }
  oldGate.resolve()
  assert.equal((await oldPage).status,409)
  assert.equal((await (await get(list,projects)).json()).items[0].id,2)
  assert.equal(searches,2)
  assert.deepEqual(counts(m.calls),[6,4,2])
})
test('#83 P2 cache saturation is a diagnostic retryable HTTP 503',async()=>{
  const gate=deferred(),started=deferred()
  let begun=0
  const m={fetcher:async()=>{if(++begun===16)started.resolve();await gate.promise;throw Error('offline')}}
  const {meta}=endpoints(m)
  const pending=Array.from({length:16},(_,i)=>get(meta,source.replace('repo=repo','repo=r'+i)))
  await started.promise
  const saturated=await get(meta,source)
  assert.equal(saturated.status,503)
  const {error,...failure}=await saturated.json();assert.ok(typeof error==='string'&&error.trim());assert.deepEqual(failure,{stage:'source',retryable:true})
  gate.resolve()
  for(const response of await Promise.all(pending))assert.equal(response.status,502)
})

test('#83 configured cover only, no arbitrary server image request or legacy fallback',async()=>{
  const cover='https://raw.githubusercontent.com/sample/repo/'+HEAD+'/poster.webp'
  const external='https://cdn.example.test/render?width=1200#banner'
  for(const value of [null,cover,external,'javascript:alert(1)','https://user:pass@cdn.example.test/image.png']){
    const config='topic: labourchain\nwhitelist: false\n'+(value===null?'':'cover: '+JSON.stringify(value)+'\n')
    const m=topicReadFixture({config,cover:'legacy',projects:null})
    const {meta,list}=endpoints(m)
    const response=await get(meta,source)
    if(value===null||value===cover||value===external){
      assert.equal(response.status,200)
      assert.equal((await response.json()).coverUrl,value)
    }else{
      assert.equal(response.status,422)
      assert.equal((await response.json()).stage,'config')
      assert.equal((await get(list,projects)).status,422)
    }
    assert.equal(m.calls.filter(c=>c.path.includes('poster')||c.path.endsWith('cover.jpg')||c.host==='cdn.example.test').length,0)
    assert.equal(m.calls.filter(c=>c.path==='/search/repositories').length,0)
  }
})

test('display-only Venture fallback shares the source generation and never reads the portrait',async()=>{
  const banner='https://images.example/banner.png',own='https://images.example/topic.png'
  const v1='version: 1\nupdates: 12\nteam: []\ncover: '+banner+'\n'
  const v2='version: 2\nupdates: 12\nteam: []\nbanner: '+banner+'\ncover: https://images.example/portrait.png\n'
  for(const [config,venture,expected,extra] of [
    ['topic: labourchain\ncover: '+own+'\n',v1,{state:'configured',source:'topic',url:own},0],
    ['topic: labourchain\n',null,{state:'missing'},0],
    ['topic: labourchain\n',v1,{state:'configured',source:'venture',url:banner},1],
    ['topic: labourchain\n',v2,{state:'configured',source:'venture',url:banner},1],
    ['topic: labourchain\n',v2.replace('banner: '+banner+'\n',''),{state:'missing'},1],
    ['topic: labourchain\n','invalid',{state:'unavailable'},1],
    [null,v1,{state:'configured',source:'venture',url:banner},1]
  ]){
    const m=topicReadFixture({config,venture,projects:null}),e=endpoints(m)
    const first=await get(e.meta,source)
    assert.equal(first.status,200)
    assert.equal((await first.json()).effectiveBanner,undefined)
    const baseline=counts(m.calls)
    const [a,b]=await Promise.all([get(e.meta,source+'&view=display'),get(e.meta,source+'&view=display')])
    for(const res of [a,b]){
      assert.equal(res.status,200)
      const body=await res.json()
      assert.deepEqual(body.effectiveBanner,expected)
      assert.equal(body.config?.cover??null,expected.source==='topic'?own:null)
    }
    assert.deepEqual(counts(m.calls),[baseline[0],baseline[1]+extra,baseline[2]])
    await get(e.meta,source+'&view=display')
    assert.deepEqual(counts(m.calls),[baseline[0],baseline[1]+extra,baseline[2]])
    assert.equal((await (await get(e.meta,source)).json()).effectiveBanner,undefined)
    e.store.invalidate('sample','repo')
    assert.equal((await get(e.meta,source+'&view=display')).status,200)
    assert.equal(counts(m.calls)[1],2*(baseline[1]+extra))
  }
  for(const status of [404,429]){
    const m=topicReadFixture({venture:v1,projects:null,intercept:u=>u.pathname.endsWith('/venture.config.yaml')?new Response('',{status}):undefined})
    const e=endpoints(m),res=await get(e.meta,source+'&view=display')
    assert.equal(res.status,200)
    const body=await res.json()
    assert.equal(body.effectiveBanner.state,'unavailable')
    assert.equal(body.effectiveBanner.status,status)
    assert.equal(body.configState,'ready')
  }
  for(const transition of ['refresh','invalidate']){
    const started=deferred(),gate=deferred(),freshBanner='https://images.example/fresh.png',otherBanner='https://images.example/other.png'
    const config='topic: labourchain\nwhitelist: false\n',freshHead='e'.repeat(40)
    const old=topicReadFixture({projects:null,config,venture:v1,intercept:async u=>{
      if(u.hostname==='raw.githubusercontent.com'&&u.pathname.endsWith('/venture.config.yaml')){started.resolve();await gate.promise}
    }})
    const fresh=topicReadFixture({head:freshHead,projects:null,config,venture:v1.replace(banner,freshBanner)})
    const other=topicReadFixture({repo:'other',projects:null,config,venture:v1.replace(banner,otherBanner)})
    let active=old
    const e=endpoints({fetcher:(url,init)=>{const path=new URL(url).pathname;return (path.includes('/sample/other')?other:active).fetcher(url,init)}})
    const base=await e.store.snapshot('sample','repo'),otherBase=await e.store.snapshot('sample','other')
    const otherURL=source.replace('repo=repo','repo=other')+'&view=display'
    assert.equal((await (await get(e.meta,otherURL)).json()).effectiveBanner.url,otherBanner)
    const beforeOther=other.calls.length
    const oldDisplay=get(e.meta,source+'&view=display')
    await started.promise
    try{
      assert.equal(await e.store.snapshot('sample','repo'),base)
      const page=await get(e.list,projects);assert.equal(page.status,200)
      assert.equal((await (await get(e.meta,source)).json()).effectiveBanner,undefined)
      active=fresh
      if(transition==='invalidate')e.store.invalidate('sample','repo')
      const next=await get(e.meta,source+'&view=display'+(transition==='refresh'?'&refresh=1':''))
      assert.equal(next.status,200);assert.equal((await next.json()).effectiveBanner.url,freshBanner)
      assert.equal((await e.store.snapshot('sample','repo')).headSha,freshHead)
      assert.equal(e.store.isCurrent('sample','repo',base),false)
      assert.equal(await e.store.snapshot('sample','other'),otherBase)
      assert.equal((await (await get(e.meta,otherURL)).json()).effectiveBanner.url,otherBanner)
      assert.equal(other.calls.length,beforeOther)
    }finally{gate.resolve()}
    const stale=await oldDisplay;assert.equal(stale.status,409);assert.equal((await stale.json()).stage,'snapshot')
    assert.equal((await (await get(e.meta,source+'&view=display')).json()).effectiveBanner.url,freshBanner)
    assert.equal((await (await get(e.meta,source)).json()).effectiveBanner,undefined)
    assert.deepEqual(counts(old.calls),[3,3,1])
    assert.deepEqual(counts(fresh.calls),[3,3,0])
  }
})

test('Topic public source and Search use valid sealed sessions without sending credentials to Raw; separate cache and quota scopes',async()=>{
 const http=githubHttpFixture('https://labour.test','topic-fixture-one',{manual:true})
 http.activate()
 try{
  const key=Buffer.from(process.env.GITHUB_OAUTH_COOKIE_KEY,'base64url')
  const cookie=token=>sessionCookie(token,3600,key,'https://labour.test').split(';')[0]
  const auth=(endpoint,url,token)=>endpoint.fetch(productionRequest(url,{headers:token?{cookie:cookie(token)}:{}}))
  let throttle=false,privateNow=false,hidden=false,now=Date.now()
  const m=topicReadFixture({projects:null,config:'topic: labourchain\nwhitelist: false\n',
   intercept:(u,init)=>{
    if(privateNow&&u.pathname==='/repos/sample/repo')return json({id:50,full_name:'sample/repo',private:true,default_branch:'main'})
    if(throttle&&u.pathname==='/search/repositories'&&init.headers.Authorization==='Bearer topic-fixture-one')return json({},429,{'Retry-After':'30','X-RateLimit-Resource':'search','X-GitHub-Request-Id':'TEST:1'})
   },
   search:()=>({total_count:1,incomplete_results:false,items:[{...candidate(1),private:hidden}]})})
  const logs=[],logger={error(){},warn(v){logs.push(v)}}
  const store=createTopicSourceStore({fetcher:m.fetcher,logger,now:()=>now})
  const meta=createTopicPageEndpoint({fetcher:m.fetcher,store}),list=createTopicProjectsEndpoint({fetcher:m.fetcher,store})
  const anon=await auth(meta,source)
  assert.equal(anon.status,200);assert.deepEqual(counts(m.calls),[3,2,0])
  const first=await auth(meta,source,'topic-fixture-one')
  assert.equal(first.status,200);assert.deepEqual(counts(m.calls),[7,4,0])
  assert.ok(m.calls.filter(c=>c.host==='raw.githubusercontent.com').every(c=>!c.auth))
  assert.ok(m.calls.slice(5).filter(c=>c.host==='api.github.com').every(c=>c.auth==='Bearer topic-fixture-one'))
  const [a,b]=await Promise.all([auth(list,projects,'topic-fixture-one'),auth(list,projects,'topic-fixture-one')])
  assert.equal(a.status,200);assert.deepEqual(await a.json(),await b.json())
  assert.deepEqual(counts(m.calls),[7,4,1])
  const beforeRefresh=counts(m.calls)
  const [freshA,freshB]=await Promise.all([auth(meta,source+'&refresh=1','topic-fixture-one'),auth(meta,source+'&refresh=1','topic-fixture-one')])
  assert.equal(freshA.status,200);assert.equal(freshB.status,200)
  assert.deepEqual(counts(m.calls),[beforeRefresh[0]+4,beforeRefresh[1]+2,beforeRefresh[2]])
  const after=counts(m.calls)
  // A later explicit recheck is not suppressed by a success cooldown.
  assert.equal((await auth(meta,source+'&refresh=1','topic-fixture-one')).status,200)
  assert.deepEqual(counts(m.calls),[after[0]+4,after[1]+2,after[2]])
  throttle=true
  const limited=await auth(list,projects,'topic-fixture-one')
  assert.equal(limited.status,429);assert.equal(limited.headers.get('Retry-After'),'30')
  const stopped=m.calls.length
  const retry=await auth(list,projects,'topic-fixture-one');assert.equal(retry.status,429)
  assert.equal(m.calls.length,stopped)
  assert.equal((await auth(list,projects)).status,200)
  assert.equal((await auth(list,projects,'topic-fixture-two')).status,200)
  assert.equal(m.calls.filter(c=>c.path==='/search/repositories'&&c.auth==='Bearer topic-fixture-one').length,2)
  privateNow=true;store.invalidate('sample','repo')
  assert.equal((await auth(meta,source,'topic-fixture-two')).status,404)
  privateNow=false;hidden=true;store.invalidate('sample','repo')
  const rejected=await auth(list,projects,'topic-fixture-two')
  assert.equal(rejected.status,502);assert.doesNotMatch(await rejected.text(),/member\/p1|totalCount|topic-fixture/)
  const forged=await meta.fetch(productionRequest(source,{headers:{cookie:'__Host-lc-session=tampered'}}))
  assert.equal(forged.status,200)
  assert.ok(m.calls.filter(c=>c.host==='raw.githubusercontent.com').every(c=>!c.auth))
 }finally{http.restore()}
})
