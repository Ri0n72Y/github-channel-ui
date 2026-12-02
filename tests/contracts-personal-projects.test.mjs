import { productionRequest } from './helpers/production-request.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createReposHandler } from '../api/repos.mjs'
import { githubHttpFixture } from './helpers/github-http.mjs'

const origin='https://local.test',path='/api/repos'
const http=githubHttpFixture(origin,'fixture-user-token')
const actor={id:42,login:'member',type:'User'}
const project=(id,fields={})=>({id,owner:actor,name:'project-'+id,full_name:'member/project-'+id,private:false,archived:false,disabled:false,permissions:{admin:false},...fields})
function request({actorId=42,page=1,loggedIn=true,query='',headers={},method='GET'}={}){
 const cookie=http.post(path,{}, {loggedIn}).headers.get('cookie')
 return productionRequest(origin+path+'?view=personal_projects&actorId='+actorId+'&page='+page+query,{method,headers:{...(cookie?{cookie}:{}),...headers}})
}
function setup({installationStatus=200,install={},list,actorResponse=actor,listStatus=200,listHeaders={}}={}){
 const calls=[]
 const handler=createReposHandler({fetcher:async(url,init={})=>{
  const u=new URL(url),auth=init.headers?.Authorization
  calls.push({path:u.pathname,query:u.search,method:init.method||'GET',auth,redirect:init.redirect})
  assert.equal(u.origin,'https://api.github.com')
  if(u.pathname==='/user'){assert.equal(auth,'Bearer fixture-user-token');return Response.json(actorResponse)}
  if(u.pathname==='/users/member/installation'){http.assertApp(auth);return Response.json({id:17,account:actor,suspended_at:null,permissions:{metadata:'read'},...install},{status:installationStatus})}
  if(u.pathname==='/user/installations/17/repositories'){
   assert.equal(auth,'Bearer fixture-user-token');assert.equal(u.searchParams.get('per_page'),'100')
   return Response.json(typeof list==='function'?list(Number(u.searchParams.get('page'))):list??{total_count:1,repositories:[project(1)]},{status:listStatus,headers:listHeaders})
  }
  throw Error('Unexpected upstream '+u.pathname)
 }})
 return {handler,calls}
}
test('personal projects strict read dispatch rejects anonymous, ambiguous query, cross-origin and POST before upstream',async()=>{
 const {handler,calls}=setup()
 for(const [options,status] of [
  [{loggedIn:false},401],[{query:'&owner=member&repo=p'},400],[{query:'&actorId=42'},400],
  [{query:'&view=personal_projects'},400],[{query:'&extra=1'},400],[{page:0},400],[{page:6},400],
  [{actorId:'01'},400],[{actorId:9007199254740992},400],[{method:'POST'},405],
  [{headers:{origin:'https://evil.test'}},403],[{headers:{referer:'https://evil.test/page'}},403],
  [{headers:{'sec-fetch-site':'cross-site'}},403]
 ]){
  const res=await handler.fetch(request(options));assert.equal(res.status,status,JSON.stringify(options));assert.equal(res.headers.get('cache-control'),'no-store')
 }
 const unknown=await handler.fetch(productionRequest(origin+path+'?view=unknown'))
 assert.equal(unknown.status,400);assert.deepEqual(calls,[])
})
test('personal projects verifies current UAT actor and actual personal installation before listing',async()=>{
 for(const [opts,status,state,paths] of [
  [{actorResponse:{...actor,id:43}},403,'actor_changed',['/user']],
  [{installationStatus:404},403,'account_installation_required',['/user','/users/member/installation']],
  [{install:{suspended_at:'2026-12-01T00:00:00Z'}},403,'account_installation_suspended',['/user','/users/member/installation']],
  [{install:{account:{...actor,id:99}}},502,'account_installation_unknown',['/user','/users/member/installation']],
  [{installationStatus:503},503,'account_installation_unknown',['/user','/users/member/installation']]
 ]){
  const s=setup(opts),res=await s.handler.fetch(request());assert.equal(res.status,status,await res.clone().text());assert.equal((await res.json()).state,state)
  assert.deepEqual(s.calls.map(c=>c.path),paths);assert.ok(s.calls.every(c=>c.method==='GET'))
 }
})
test('personal projects read without Administration, admin, Topic or Venture; filter unauthorized and unsafe identities and expose only public DTO',async()=>{
 const items=[project(1,{fork:true}),project(2,{archived:true}),project(3,{private:true}),project(4,{owner:{...actor,id:99}}),
  project(5,{owner:{...actor,type:'Organization'}}),project(6,{disabled:true}),project(7,{full_name:'evil/project-7'}),
  project(8,{id:0}),project(9,{disabled:undefined}),project(10,{archived:undefined}),project(11,{name:'..',full_name:'member/..'}),
  project(1)]
 const s=setup({list:{total_count:items.length,repositories:items}})
 const res=await s.handler.fetch(request());assert.equal(res.status,200,await res.clone().text())
 assert.deepEqual(await res.json(),{state:'personal_projects',actorId:42,page:1,hasNext:false,windowExhausted:false,
  items:[1,2].map(id=>({id,owner:'member',repo:'project-'+id,full_name:'member/project-'+id,html_url:'https://github.com/member/project-'+id,archived:id===2}))})
 assert.equal(res.headers.get('cache-control'),'no-store')
 assert.deepEqual(s.calls.map(c=>c.path),['/user','/users/member/installation','/user/installations/17/repositories'])
 assert.ok(s.calls.every(c=>c.method==='GET'&&c.redirect==='manual'))
})
test('personal projects pagination uses one bounded upstream page and preserves empty filtered pages, cap and failures',async()=>{
 const s=setup({list:p=>({total_count:501,repositories:Array.from({length:100},(_,i)=>project(p*100+i,{private:p===1}))})})
 for(const p of [1,5]){
  const res=await s.handler.fetch(request({page:p}));assert.equal(res.status,200,await res.clone().text())
  const body=await res.json();assert.equal(body.items.length,p===1?0:100);assert.equal(body.hasNext,p===1);assert.equal(body.windowExhausted,p===5)
  assert.equal(Object.hasOwn(body,'total_count'),false)
 }
 assert.deepEqual(s.calls.filter(c=>c.path.endsWith('/repositories')).map(c=>c.query),['?per_page=100&page=1','?per_page=100&page=5'])
 for(const list of [{total_count:101,repositories:[project(1)]},{total_count:1,repositories:[]},{total_count:0,repositories:[project(1)]},{total_count:'1',repositories:[project(1)]}]){
  const v=setup({list}),res=await v.handler.fetch(request());assert.equal(res.status,502);assert.equal(Object.hasOwn(await res.json(),'items'),false)
 }
 const limited=setup({listStatus:403,listHeaders:{'Retry-After':'8','X-RateLimit-Remaining':'0','X-RateLimit-Reset':'1800000000'}})
 const res=await limited.handler.fetch(request());assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'8');assert.equal(res.headers.get('x-ratelimit-reset'),'1800000000')
 for(const status of [401,403,404,503]){
  const v=setup({listStatus:status}),res=await v.handler.fetch(request());assert.equal(res.status,status===503?502:status)
  assert.equal(Object.hasOwn(await res.json(),'items'),false)
 }
})
