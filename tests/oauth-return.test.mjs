import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { FLOW_COOKIE, SESSION_COOKIE, newFlow, readFlow, validLoginReturnPath, sessionCookie, seal, readSession, oauthCredentials } from '../api/_oauth.mjs'

test('OAuth return targets are explicitly allowlisted', () => {
  assert.equal(validLoginReturnPath('/installation-probe.html'), '/')
  assert.equal(validLoginReturnPath('/repository-create'),'/repository-create')
  assert.equal(validLoginReturnPath('/repository-create/repo'),'/repository-create/repo')
  for(const path of ['/repository-create/','/repository-create?next=evil','/repository-create#x','/repository%2dcreate','/REPOSITORY-CREATE'])assert.equal(validLoginReturnPath(path),'/')
  for (const path of ['/sample/repo','/sample/repo/members','/sample/repo/members/register',
    '/sample/repo/config','/sample/repo/config/venture','/sample/repo/config/labourchain','/sample/repo/config/topic','/sample/repo/channels','/sample/repo/issues/28']) {
    assert.equal(validLoginReturnPath(path), path)
  }
  assert.equal(validLoginReturnPath('/topic/sample/repo'), '/topic/sample/repo')
  assert.equal(validLoginReturnPath('/sample/repo/issues/new'),'/sample/repo/issues/new')
  assert.equal(validLoginReturnPath('/sample/repo/issues/new?channel=ideas'),'/sample/repo/issues/new?channel=ideas')
  for(const bad of ['/sample/repo/issues/1?channel=ideas','/sample/repo/issues/new?channel=ideas&next=evil','/sample/repo/issues/new?channel=%2f','/sample/repo/issues/new?channel=ideas#other','/api/repo/issues/new?channel=ideas','/sample/repo/issues/new?channel=ideas&channel=other','/sample/repo/issues/new?channel=ideas\n'])assert.equal(validLoginReturnPath(bad),'/')
  assert.equal(validLoginReturnPath('/sample/repo/issues'),'/sample/repo/issues')
  assert.equal(validLoginReturnPath('/sample/..'),'/')
  for (const input of ['//evil.example', 'https://evil.example', '/api/github-callback', '/assets/repo', '/assets/repo/issues/1', '/installation-probe.html?next=evil', '/sample/repo/issues/28?next=evil',
    '/sample/repo/issues/0', '/sample/repo/issues/a', '/sample/repo/issues/28/extra', '/topic/bad/name/extra',
    '/topic/sample/repo?next=evil', '/api/github-logout', '/sample/repo?next=evil',
    '/sample/repo/../../api/github-callback', '/sample/repo/channels?unsafe=1', null]) {
    assert.equal(validLoginReturnPath(input), '/')
  }
})

test('OAuth flow seals a validated return target and rejects mismatched state', () => {
  const key = randomBytes(32)
  for (const [input, expected] of [
    [undefined, '/'],
    ['/installation-probe.html', '/'],
    ['/repository-create','/repository-create'],
    ['/sample/repo/issues/28', '/sample/repo/issues/28'],
    ['/sample/repo/issues/new?channel=ideas','/sample/repo/issues/new?channel=ideas'],
    ['/OwNeR/RePo/ISSUES/28', '/OwNeR/RePo/issues/28'],
    ['https://evil.example', '/'],
  ]) {
    const flow = newFlow(key, input,'https://example.test')
    const request = new Request('https://example.test/api/github-callback', {
      headers: { cookie: FLOW_COOKIE + '=' + flow.cookie },
    })
    assert.equal(readFlow(request, key, flow.state,'https://example.test')?.returnPath, expected, input)
    assert.equal(readFlow(request, key, 'invalid','https://example.test'), null)
    assert.equal(readFlow(request, randomBytes(32), flow.state,'https://example.test'), null)
  }
})

test('#115 OAuth canonicalizes only static route segments and preserves repository identity', () => {
  const cases = [
    ['/OwNeR/RePo','/OwNeR/RePo'],
    ['/OwNeR/ISSUES','/OwNeR/ISSUES'],
    ['/OwNeR/RePo/ISSUES','/OwNeR/RePo/issues'],
    ['/OwNeR/RePo/iSsUeS/NeW','/OwNeR/RePo/issues/new'],
    ['/OwNeR/RePo/ISSUES/28','/OwNeR/RePo/issues/28'],
    ['/OwNeR/RePo/MeMbErS','/OwNeR/RePo/members'],
    ['/OwNeR/RePo/MEMBERS/REGISTER','/OwNeR/RePo/members/register'],
    ['/OwNeR/RePo/CONFIG','/OwNeR/RePo/config'],
    ['/OwNeR/RePo/CONFIG/VENTURE','/OwNeR/RePo/config/venture'],
    ['/OwNeR/RePo/CONFIG/LABOURCHAIN','/OwNeR/RePo/config/labourchain'],
    ['/OwNeR/RePo/CONFIG/TOPIC','/OwNeR/RePo/config/topic'],
    ['/OwNeR/RePo/CHANNELS','/OwNeR/RePo/channels'],
    ['/OwNeR/RePo/ISSUES/','/OwNeR/RePo/issues/'],
    ['/Topic/OwNeR/RePo','/topic/OwNeR/RePo'],
    ['/TOPIC/OwNeR/CONFIG','/topic/OwNeR/CONFIG'],
    ['/ToPiC/RePo/CHANNELS','/topic/RePo/CHANNELS'],
    ['/ToPiC/RePo/MEMBERS','/topic/RePo/MEMBERS'],
    ['/ToPiC/RePo/ISSUES','/topic/RePo/ISSUES'],
    ['/TOPIC/Api/Repo','/topic/Api/Repo'],
    ['/Topic/RePo','/Topic/RePo'],
    ['/Topic/RePo/ISSUES/28','/Topic/RePo/issues/28'],
    ['/Topic/RePo/MEMBERS/REGISTER','/Topic/RePo/members/register'],
  ]
  for (const [input, expected] of cases) {
    assert.equal(validLoginReturnPath(input), expected, input)
    assert.equal(validLoginReturnPath(expected), expected, 'idempotence: '+input)
  }
  for (const input of [
    '/API/RePo','/AsSeTs/RePo/ISSUES/1','/PLAYGROUND/RePo','/OwNeR/RePo/UNKNOWN',
    '/OwNeR/RePo/REPOSITORY','/OwNeR/RePo/TOPIC','/OwNeR/RePo/ISSUE',
    '/OwNeR/RePo/ISSUES/01','/OwNeR/RePo/ISSUES/9007199254740992',
    '/OwNeR/RePo/MEMBERS/UNKNOWN','/OwNeR/RePo/ISSUES/NEW/extra',
    '/OwNeR/RePo/ISSUES//','/OwNeR//ISSUES','//evil.example/ISSUES',
    '/OwNeR/RePo/ISSUES?next=evil','/OwNeR/RePo/ISSUES#evil',
    '/OwNeR/RePo/%49SSUES','/OwNeR/RePo/ISSUES%2F1','/OwNeR/RePo/ISSUES\\1',
    '/OwNeR/../ISSUES','/OwNeR/RePo/ISSUES/1\n','/INSTALLATION-PROBE.HTML',
  ]) assert.equal(validLoginReturnPath(input),'/',input)
})


test('activity creation OAuth return accepts only the canonical three-parameter route',()=>{
 const path='/repository-create?topic=labourchain&sourceOwner=sample&sourceRepo=repo'
 assert.equal(validLoginReturnPath(path),path)
 const key=randomBytes(32),flow=newFlow(key,path,'https://example.test')
 assert.equal(readFlow(new Request('https://example.test/api/github-callback',{headers:{cookie:FLOW_COOKIE+'='+flow.cookie}}),key,flow.state,'https://example.test')?.returnPath,path)
 for(const value of [path+'&next=evil',path+'&topic=other',path.replace('topic=','Topic='),path.replace('labourchain','LabourChain'),path.replace('repo','%72epo'),path+'#x',path+'\n',path.replace('sourceRepo=repo','sourceRepo=..'),'/repository-create?sourceOwner=sample&sourceRepo=repo&topic=labourchain'])
  assert.equal(validLoginReturnPath(value),'/')
})


test('#160 actual OAuth handlers bind flow, PKCE and Session to each trusted production origin',async()=>{
 const login=(await import('../api/github-login.mjs')).default
 const callback=(await import('../api/github-callback.mjs')).default
 const session=(await import('../api/github-session.mjs')).default
 const logout=(await import('../api/_github-logout.mjs')).default
 const {writeRequestBody}=await import('../api/_issue-interaction.mjs')
 const verify=(await import('../api/github-verify.mjs')).default
 const recovery=(await import('../api/_github-installation-probe.mjs')).default
 const grouped=(await import('../api/repo-access.mjs')).default
 const key=randomBytes(32)
 const a='https://first.example.test',b='https://second.example.test',unregistered='https://third.example.test'
 const path='/sample/repo/issues/new?channel=ideas'
 const env={GITHUB_APP_CLIENT_ID:'Iv123.fixture',GITHUB_APP_CLIENT_SECRET:'test-secret',
   GITHUB_OAUTH_COOKIE_KEY:key.toString('base64url'),VERCEL:'1',VERCEL_ENV:'production'}
 const names=[...Object.keys(env),'GITHUB_OAUTH_CALLBACK_URL']
 const previous=Object.fromEntries(names.map(name=>[name,process.env[name]]))
 const originalFetch=globalThis.fetch,clock=Date.now
 const calls=[],flows=new Map(),cookies=new Map()
 function request(origin,pathname,{headers={},...init}={}){
  const host=new URL(origin).host
  const merged=new Headers({host,'x-forwarded-host':host,'x-forwarded-proto':'https'})
  for(const [name,value] of Object.entries(headers)){if(value===null)merged.delete(name);else merged.set(name,value)}
  return new Request(origin+pathname,{...init,headers:merged})
 }
 const csrf=origin=>({origin,'x-labourchain-write':'1','sec-fetch-site':'same-origin','content-type':'application/json'})
 const cookiePart=(response,name)=>response.headers.getSetCookie().find(c=>c.startsWith(name+'='))?.split(';')[0]
 function checkCookies(response){
  for(const value of response.headers.getSetCookie()){
   assert.match(value,/; Path=\//);assert.match(value,/; HttpOnly/);assert.match(value,/; Secure/);assert.match(value,/; SameSite=Lax/)
   assert.doesNotMatch(value,/; Domain=/i)
  }
  assert.equal(response.headers.get('cache-control'),'no-store')
 }
 async function start(origin,returnPath=path,headers={}){
  const result=await login.fetch(request(origin,'/api/github-login?return_to='+encodeURIComponent(returnPath),{headers}))
  assert.equal(result.status,302)
  checkCookies(result)
  const auth=new URL(result.headers.get('location'))
  assert.equal(auth.origin,'https://github.com');assert.equal(auth.pathname,'/login/oauth/authorize')
  const params=auth.searchParams
  assert.equal(params.get('redirect_uri'),origin+'/api/github-callback')
  assert.equal(params.get('client_id'),env.GITHUB_APP_CLIENT_ID)
  assert.equal(params.get('code_challenge_method'),'S256')
  assert.match(params.get('state'),/^[A-Za-z0-9_-]{43}$/)
  assert.match(params.get('code_challenge'),/^[A-Za-z0-9_-]{43}$/)
  const flow={cookie:cookiePart(result,FLOW_COOKIE),state:params.get('state'),challenge:params.get('code_challenge')}
  assert.ok(flow.cookie)
  flows.set(origin,flow)
  return flow
 }
 function finish(origin,flow,code='good-code',headers={}){
  return callback.fetch(request(origin,'/api/github-callback?code='+code+'&state='+encodeURIComponent(flow.state),{headers:{cookie:flow.cookie,...headers}}))
 }
 const noExchange=async(promise,status=400)=>{
  const n=calls.length,result=await promise
  assert.equal(result.status,status);assert.equal(calls.length,n)
  assert.equal(cookiePart(result,SESSION_COOKIE),undefined)
  return result
 }
 try{
  Object.assign(process.env,env)
  // Stale deployment settings must not select or restrict the callback.
  process.env.GITHUB_OAUTH_CALLBACK_URL=a+'/api/github-callback'
  assert.equal(oauthCredentials().clientId,env.GITHUB_APP_CLIENT_ID)
  globalThis.fetch=async(address,init)=>{
   calls.push({address,method:init?.method||'GET'})
   if(address==='https://github.com/login/oauth/access_token'){
    assert.equal(init.method,'POST');assert.equal(init.redirect,'error')
    const body=init.body,uri=body.get('redirect_uri'),origin=new URL(uri).origin
    assert.equal(uri,origin+'/api/github-callback')
    assert.equal(body.get('client_id'),env.GITHUB_APP_CLIENT_ID);assert.equal(body.get('client_secret'),env.GITHUB_APP_CLIENT_SECRET)
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),flows.get(origin).challenge)
    if(origin===unregistered)return Response.json({error:'redirect_uri_mismatch'})
    assert.ok(origin===a||origin===b)
    return Response.json({access_token:'private-'+(origin===a?'a':'b'),token_type:'bearer',expires_in:3600})
   }
   if(address==='https://api.github.com/user'){
    // An actor without installation evidence is safe for Session display only.
    assert.match(init.headers.Authorization,/^Bearer private-[ab]$/)
    return Response.json({id:42,login:'worker'})
   }
   assert.fail('Unexpected upstream '+address)
  }
  for(const origin of [a,b]){
   const flow=await start(origin)
   const result=await finish(origin,flow)
   assert.equal(result.status,303);assert.equal(result.headers.get('location'),path)
   checkCookies(result);assert.match(result.headers.getSetCookie().find(c=>c.startsWith(FLOW_COOKIE+'=')),/Max-Age=0/)
   const cookie=cookiePart(result,SESSION_COOKIE);assert.ok(cookie);assert.doesNotMatch(cookie,/private-[ab]/)
   cookies.set(origin,cookie)
   const res=await session.fetch(request(origin,'/api/github-session',{headers:{cookie}}))
   assert.equal(res.status,200);const data=await res.json();assert.equal(data.authenticated,true);assert.equal(data.user.id,42)
   assert.doesNotMatch(JSON.stringify(data),/private-[ab]/)
   const accepted=await writeRequestBody(request(origin,'/api/github-issue-create',{method:'POST',headers:{...csrf(origin),cookie},body:'{"owner":"sample","repo":"repo"}'}))
   assert.deepEqual(accepted,{body:{owner:'sample',repo:'repo'}})
   // Actual logout dispatcher target, secure local cookies only.
   const out=await logout.fetch(request(origin,'/api/github-logout',{method:'POST',headers:{...csrf(origin),cookie}}))
   assert.equal(out.status,200);checkCookies(out);assert.equal(out.headers.getSetCookie().length,2)
   assert.ok(out.headers.getSetCookie().every(c=>c.includes('Max-Age=0')))
  }
  assert.notEqual(flows.get(a).state,flows.get(b).state)
  assert.notEqual(flows.get(a).challenge,flows.get(b).challenge)
  const flow=flows.get(a),cookie=cookies.get(a)
  await noExchange(finish(b,flow))
  await noExchange(finish(a,{...flow,state:'wrong-state'}))
  await noExchange(finish(a,{...flow,cookie:FLOW_COOKIE+'=tampered'}))
  const original=Date.now
  try{const expired=original()+601000;Date.now=()=>expired;await noExchange(finish(a,flow))}finally{Date.now=original}
  const legacyFlow=seal({state:flow.state,verifier:'a'.repeat(43),returnPath:path,exp:clock()+600000},'oauth',key)
  await noExchange(finish(a,{...flow,cookie:FLOW_COOKIE+'='+legacyFlow}))
  const count=calls.length
  assert.deepEqual(await (await session.fetch(request(b,'/api/github-session',{headers:{cookie}}))).json(),{authenticated:false})
  assert.equal((await verify.fetch(request(b,'/api/github-verify?owner=sample&repo=repo',{headers:{cookie}}))).status,401)
  assert.equal((await recovery.fetch(request(b,'/api/github-installation-probe?owner=sample&repo=repo',{headers:{cookie}}))).status,401)
  for(const query of ['topic-config&capability=1&actorId=42','topic-report&actorId=42','topic-projects&view=participation_candidates&actorId=42&page=1']){
   const response=await grouped.fetch(request(b,'/api/repo-access?owner=sample&repo=repo&__lc_route='+query,{headers:{cookie}}))
   assert.equal(response.status,401,query)
  }
  assert.equal(calls.length,count,'copied session cannot trigger upstream reads')
  for(const headers of [{host:'evil.invalid'},{'x-forwarded-host':'evil.invalid'},{host:'evil.invalid','x-forwarded-host':'evil.invalid'},
    {'x-forwarded-host':null},{host:null},{'x-forwarded-proto':'http'},{'x-forwarded-proto':'https,http'},
    {'x-forwarded-host':'first.example.test, evil.invalid'}, {'x-forwarded-host':'first.example.test@evil.invalid'}]){
   const n=calls.length
   assert.equal((await login.fetch(request(a,'/api/github-login',{headers}))).status,400)
   await noExchange(finish(a,flow,'good-code',headers))
   assert.equal((await logout.fetch(request(a,'/api/github-logout',{method:'POST',headers:{...csrf(a),...headers,cookie}}))).status,403)
   assert.equal((await writeRequestBody(request(a,'/api/github-issue-create',{method:'POST',headers:{...csrf(a),...headers,cookie},body:'{}'}))).error.status,403)
   assert.equal(calls.length,n)
  }
  for(const origin of ['http://first.example.test','https://localhost','https://127.0.0.1','https://first.example.test:8443']){
   assert.equal((await login.fetch(request(origin,'/api/github-login'))).status,400,origin)
  }
  // Origin/Referer/Forwarded are never used to select a callback.
  await start(a,'https://evil.invalid',{origin:'https://evil.invalid',referer:'https://evil.invalid/',forwarded:'host=evil.invalid;proto=https'})
  assert.equal((await finish(a,flows.get(a))).headers.get('location'),'/')
  for(const headers of [{...csrf(b)},{...csrf(a),origin:null},{...csrf(a),'sec-fetch-site':'cross-site'},{...csrf(a),'x-labourchain-write':null}]){
   const n=calls.length
   assert.equal((await logout.fetch(request(a,'/api/github-logout',{method:'POST',headers:{...headers,cookie}}))).status,403)
   assert.equal((await writeRequestBody(request(a,'/api/github-issue-create',{method:'POST',headers:{...headers,cookie},body:'{}'}))).error.status,403)
   assert.equal(calls.length,n)
  }
  const notRegistered=await start(unregistered)
  // The provider denies the unregistered callback, never creates a Session.
  await noExchange(callback.fetch(request(unregistered,'/api/github-callback?error=redirect_uri_mismatch&state='+notRegistered.state,{headers:{cookie:notRegistered.cookie}})))
  const denied=await finish(unregistered,notRegistered)
  assert.equal(denied.status,502);assert.equal(cookiePart(denied,SESSION_COOKIE),undefined)
  for(const [vercel,environment] of [['1','preview'],['1','development'],[undefined,'production']]){
   if(vercel===undefined)delete process.env.VERCEL;else process.env.VERCEL=vercel
   process.env.VERCEL_ENV=environment
   assert.equal((await login.fetch(request(a,'/api/github-login'))).status,503)
  }
  Object.assign(process.env,env)
  const oldCookie=SESSION_COOKIE+'='+seal({token:'old-token',exp:clock()+3600000},'session',key)
  assert.equal(readSession(request(a,'/api/github-session',{headers:{cookie:oldCookie}})),null)
  assert.throws(()=>sessionCookie('old-token',3600,key),/Invalid session origin/)
  assert.equal((await login.fetch(new Request(a+'/api/github-login'))).status,400,'old setting must not bypass ingress proof')
  // A malformed residual value must not disable either domain.
  for(const residual of ['https://unrelated.invalid/api/github-callback','not a URL','']){
   process.env.GITHUB_OAUTH_CALLBACK_URL=residual
   for(const origin of [a,b]){
    const attempt=await start(origin)
    assert.equal((await finish(origin,attempt)).status,303)
    assert.equal(readSession(request(origin,'/api/github-session',{headers:{cookie:cookies.get(origin)}})).origin,origin)
   }
  }
  assert.equal(readSession(request(a,'/api/github-session',{headers:{cookie:cookies.get(b)}})),null)
  assert.equal(readSession(request(a,'/api/github-session',{headers:{cookie:oldCookie}})),null)
 }finally{
  globalThis.fetch=originalFetch;Date.now=clock
  for(const [name,value] of Object.entries(previous)){if(value===undefined)delete process.env[name];else process.env[name]=value}
 }
})
