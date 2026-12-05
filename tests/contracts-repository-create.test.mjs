import test from 'node:test'
import assert from 'node:assert/strict'
import {createReposHandler} from '../api/repos.mjs'
import {githubHttpFixture} from './helpers/github-http.mjs'
const http=githubHttpFixture('https://local.test','fixture-user-token')
const handler=createReposHandler()
const intent={actorId:42,expectedLogin:'sample',name:'demo-project',description:'A project',confirmed:true}
const profile={id:42,login:'sample',type:'User'}
const repo={id:100,owner:profile,name:intent.name,full_name:'sample/'+intent.name,
  html_url:'https://github.com/sample/'+intent.name,private:false,visibility:'public',has_issues:true,default_branch:'develop'}
function remote({user=profile,result=repo,status=201,headers={},fail=false,personalStatus=200}={}){
 const calls=[]
 http.use(async(address,init={})=>{
  const url=new URL(address),method=init.method||'GET'
  assert.equal(url.origin,'https://api.github.com')
  if(url.pathname==='/users/sample/installation')http.assertApp(init.headers.Authorization)
  else assert.equal(init.headers.Authorization,'Bearer fixture-user-token')
  assert.equal(init.redirect,'manual')
  calls.push({path:url.pathname,method,body:init.body?JSON.parse(init.body):undefined})
  if(url.pathname==='/user'&&method==='GET')return Response.json(user)
  if(url.pathname==='/users/sample/installation'){assert.equal(method,'GET');return Response.json({id:70,account:profile,suspended_at:null},{status:personalStatus})}
  assert.equal(url.pathname,'/user/repos');assert.equal(method,'POST')
  if(fail)throw Error('unknown transport')
  return Response.json(result,{status,headers})
 })
 return calls
}
test('Repository creation binds actual personal identity and fixed public initialization',async()=>{
 const calls=remote()
 const response=await handler.fetch(http.post('/api/repos',intent))
 assert.equal(response.status,201,await response.clone().text())
 assert.deepEqual(calls,[{path:'/user',method:'GET',body:undefined},{path:'/users/sample/installation',method:'GET',body:undefined},
  {path:'/user/repos',method:'POST',body:{name:intent.name,description:intent.description,private:false,auto_init:true,has_issues:true}}])
 const result=await response.json()
 assert.equal(result.repository.default_branch,'develop');assert.equal(result.repository.path,'/sample/demo-project')
 assert.equal(result.repository.html_url,repo.html_url);assert.equal(response.headers.get('cache-control'),'no-store')
 assert.doesNotMatch(JSON.stringify(result),/fixture-user-token/)
})
test('Creation rejects invalid confirmation, settings, names, origin and session before GitHub',async()=>{
 const calls=remote()
 for(const fields of [{confirmed:false},{owner:'other'},{private:true},{visibility:'private'},{auto_init:false},{license_template:'mit'},{actorId:0},{expectedLogin:'api'},{name:'..'},{name:'bad/name'},{name:'repo.git'},{name:'bad\n'},{description:'a'.repeat(351)}]){
  const response=await handler.fetch(http.post('/api/repos',{...intent,...fields}));assert.equal(response.status,400,JSON.stringify(fields))
 }
 assert.equal((await handler.fetch(http.post('/api/repos',intent,{loggedIn:false}))).status,401)
 assert.equal((await handler.fetch(http.post('/api/repos',intent,{requestOrigin:'https://evil.test'}))).status,403)
 assert.equal((await handler.fetch(http.post('/api/repos?owner=other',intent))).status,400)
 const base=http.post('/api/repos',intent),headers=new Headers(base.headers);headers.delete('x-labourchain-write')
 const invalidOrigin=await handler.fetch(new Request(base.url,{method:'POST',headers,body:JSON.stringify(intent)}))
 assert.equal(invalidOrigin.status,403);const {error,...rejection}=await invalidOrigin.json();assert.ok(typeof error==='string'&&error.trim());assert.deepEqual(rejection,{state:'rejected',outcomeUnknown:false})
 assert.deepEqual(calls,[])
})
test('Changed actor/login or non-personal upstream user cannot create repository',async()=>{
 for(const user of [{...profile,id:43},{...profile,login:'other'},{...profile,type:'Organization'},{...profile,id:null}]){
  const calls=remote({user})
  assert.equal((await handler.fetch(http.post('/api/repos',intent))).status,403)
  assert.deepEqual(calls.map(c=>c.method),['GET'])
 }
})
test('Create distinguishes definite rejection and unknown outcomes; only trusted 201 confirms',async()=>{
 for(const [status,result,headers,expected,state] of [
  [401,{}, {},401,'rejected'],[403,{}, {},403,'rejected'],
  [403,{}, {'x-ratelimit-remaining':'0'},429,'rate_limited'],[429,{}, {'Retry-After':'12','X-RateLimit-Reset':'1234567890'},429,'rate_limited'],
  [422,{errors:[{field:'name',code:'already_exists'}]}, {},422,'name_conflict'],[422,{}, {},422,'validation'],
  [500,{}, {},502,'unknown'],[200,repo,{},502,'unknown'],
  [201,{...repo,private:true},{},502,'unknown'],[201,{...repo,owner:{...profile,id:43}},{},502,'unknown'],
  [201,{...repo,id:0},{},502,'unknown'],[201,{...repo,html_url:'https://evil.test/sample/demo-project'},{},502,'unknown'],
  [201,{...repo,default_branch:''},{},502,'unknown'],[201,{...repo,full_name:'other/demo-project'},{},502,'unknown']
 ]){
  const calls=remote({status,result,headers})
  const response=await handler.fetch(http.post('/api/repos',intent)),body=await response.json()
  assert.equal(response.status,expected);assert.equal(body.state,state)
  assert.equal(body.outcomeUnknown,state==='unknown');assert.equal(calls.filter(c=>c.method==='POST').length,1)
  assert.equal(Object.hasOwn(body,'repository'),false)
  if(status===429){assert.equal(response.headers.get('Retry-After'),'12');assert.equal(response.headers.get('X-RateLimit-Reset'),'1234567890')}
 }
 const calls=remote({fail:true}),response=await handler.fetch(http.post('/api/repos',intent))
 assert.equal((await response.json()).outcomeUnknown,true);assert.equal(calls.filter(c=>c.method==='POST').length,1)
})

test('missing or unavailable personal installation rejects before repository creation',async()=>{
 for(const status of [404,403,429,503]){
  const calls=remote({personalStatus:status});const response=await handler.fetch(http.post('/api/repos',intent));const body=await response.json()
  assert.equal(body.state,status===404?'account_installation_required':'account_installation_unknown');assert.equal(body.outcomeUnknown,false)
  assert.deepEqual(calls.map(c=>[c.method,c.path]),[['GET','/user'],['GET','/users/sample/installation']])
 }
})
