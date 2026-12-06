import test from 'node:test'
import {generateKeyPairSync,verify} from 'node:crypto'
import assert from 'node:assert/strict'
import { createGithubSessionHandler, publicGitHubProfile } from '../api/github-session.mjs'
import { createGithubLogoutHandler } from '../api/_github-logout.mjs'

const origin = 'https://labour.test'
const req = (path, init = {}) => new Request(origin + path, init)
const csrf = { origin, 'x-labourchain-write': '1', 'sec-fetch-site': 'same-origin' }

test('#76 GitHub session never returns OAuth token and validates real public identity', async () => {
  const handler = createGithubSessionHandler({
    read: () => ({ token: 'private-secret-token' }),
    getUser: async (path, token) => {
      assert.equal(path, '/user')
      assert.equal(token, 'private-secret-token')
      return Response.json({ id: 1234, login: 'Ri0n72Y',
        avatar_url: 'https://avatars.githubusercontent.com/u/16500109?v=4',
        email: 'secret@example.com', access_token: 'private-secret-token' })
    },
  })
  const response = await handler.fetch(req('/api/github-session'))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { authenticated: true,
    user: { login: 'Ri0n72Y', id:1234,
      avatarUrl: 'https://avatars.githubusercontent.com/u/16500109?v=4' },accountInstallation:{state:'unknown',reason:'identity_unverified'} })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('set-cookie'), null)
  const anonymous = await createGithubSessionHandler({ read: () => null }).fetch(
    req('/api/github-session'))
  assert.deepEqual(await anonymous.json(), { authenticated: false })
})

test('#76 session distinguishes expired tokens, invalid public data and upstream failures', async () => {
  for (const [code, expected] of [[401,200],[403,503],[429,429],[503,503]]) {
    const handler = createGithubSessionHandler({
      read: () => ({token:'private'}),
      getUser: async () => new Response(null,{status:code}),
    })
    const result = await handler.fetch(req('/api/github-session'))
    assert.equal(result.status, expected)
    const body = await result.json()
    if(code===401)assert.equal(body.authenticated,false)
    else assert.equal(body.authenticated,undefined)
    assert.doesNotMatch(JSON.stringify(body), /private/)
  }
  for(const [code,body,upstream,status,retry,reset] of [
    [429,{}, {'Retry-After':'11'},429,'11',null],
    [403,{message:'API rate limit exceeded'}, {'X-RateLimit-Remaining':'0','X-RateLimit-Reset':'1800000000'},429,null,'1800000000'],
    [403,{message:'You have exceeded a secondary rate limit.'},{'Retry-After':'12','X-RateLimit-Remaining':'10','X-RateLimit-Reset':'1800000000'},429,'12',null],
    [403,{message:'Resource not accessible by integration'},{'X-RateLimit-Remaining':'10'},503,null,null]
  ]){
    const handler=createGithubSessionHandler({read:()=>({token:'private'}),getUser:async()=>Response.json(body,{status:code,headers:upstream})})
    const response=await handler.fetch(req('/api/github-session'))
    assert.equal(response.status,status);assert.equal(response.headers.get('retry-after'),retry);assert.equal(response.headers.get('x-ratelimit-reset'),reset)
    assert.equal((await response.json()).authenticated,undefined)
  }
  const invalid = await createGithubSessionHandler({
    read: () => ({ token:'private' }),
    getUser: async () => Response.json({login:'bad/slash',avatar_url:'http://bad.test'}),
  }).fetch(req('/api/github-session'))
  assert.equal(invalid.status,502)
  const unavailable = await createGithubSessionHandler({
    read: () => {throw Error('oauth-secret')},
  }).fetch(req('/api/github-session'))
  assert.equal(unavailable.status,503)
  assert.doesNotMatch(await unavailable.text(),/oauth-secret/)
  assert.deepEqual(publicGitHubProfile({login:'octocat',avatar_url:'https://evil.invalid'}),{
    login:'octocat',avatarUrl:null,
  })
})

test('#76 logout requires explicit same-origin POST and clears only local secure cookies', async () => {
  const logout = createGithubLogoutHandler({ config: () => ({origin}) })
  for(const [method,headers,status] of [
    ['GET',csrf,405], ['POST',{},403],
    ['POST',{...csrf,origin:'https://evil.invalid'},403],
    ['POST',{...csrf,'x-labourchain-write':'0'},403],
    ['POST',{...csrf,'sec-fetch-site':'cross-site'},403],
  ]) {
    const response = await logout.fetch(req('/api/github-logout',{method,headers}))
    assert.equal(response.status,status)
    assert.equal(response.headers.get('set-cookie'),null)
  }
  const response = await logout.fetch(req('/api/github-logout',{
    method:'POST',headers:{...csrf,cookie:'__Host-lc-session=sealed-token'},
  }))
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{authenticated:false})
  const setCookies = response.headers.getSetCookie?.() || []
  assert.equal(setCookies.length,3)
  assert.ok(setCookies.some(c=>c.startsWith('__Host-lc-session=;')))
  assert.ok(setCookies.some(c=>c.startsWith('__Host-lc-oauth=;')))
  for(const cookie of setCookies) {
    assert.match(cookie,/Max-Age=0/)
    if(cookie.startsWith('__Host-lc-topic-read-epoch='))assert.doesNotMatch(cookie,/HttpOnly/);else assert.match(cookie,/HttpOnly/)
    assert.match(cookie,/Secure/)
    assert.match(cookie,/SameSite=Lax/)
  }
  assert.equal(response.headers.get('cache-control'),'no-store')
})

test('session adds only a positive safe integer GitHub ID, retaining legacy profile compatibility',()=>{
 for(const id of [undefined,0,-1,1.5,Number.MAX_SAFE_INTEGER+1,'42',null]){
  assert.deepEqual(publicGitHubProfile({login:'octocat',id}),{login:'octocat',avatarUrl:null})
 }
 assert.deepEqual(publicGitHubProfile({login:'renamed',id:42,token:'secret'}),{login:'renamed',avatarUrl:null,id:42})
})

test('session proves only the current personal installation and exposes no credentials',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
 const env={GITHUB_APP_ID:'123',GITHUB_APP_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),GITHUB_APP_SLUG:'test-app'}
 const actor={id:42,login:'sample',type:'User',avatar_url:'https://avatars.githubusercontent.com/u/42'}
 const installation={id:5,account:{id:42,login:'sample',type:'User'},target_id:42,target_type:'User',app_id:123,suspended_at:null}
 for(const [response,state,extra] of [
  [()=>Response.json(installation),'installed',{}],
  [()=>Response.json({...installation,repository_selection:'selected'}),'installed',{}],
  [()=>Response.json({...installation,suspended_at:'2026-11-30T10:00:00Z'}),'suspended',{}],
  [()=>new Response(null,{status:404}),'not_installed',{actionUrl:'https://github.com/apps/test-app/installations/new'}],
  [()=>Response.json({...installation,account:{...installation.account,id:99}}),'unknown',{}],
  [()=>Response.json({...installation,account:{...installation.account,type:'Organization'}}),'unknown',{}],
  [()=>Response.json({...installation,suspended_at:undefined}),'unknown',{}],
  [()=>new Response(null,{status:403}),'unknown',{}],
  [()=>new Response(null,{status:401}),'unknown',{}],
  [()=>new Response(null,{status:302,headers:{location:'https://evil.test'}}),'unknown',{}],
  [()=>new Response('bad JSON',{status:200}),'unknown',{}],
  [()=>new Response(null,{status:429,headers:{'Retry-After':'30'}}),'unknown',{retryAfter:'30'}]
 ]){
  const calls=[]
  const handler=createGithubSessionHandler({env,read:()=>({token:'private-token'}),
   getUser:async(path,token,init)=>{assert.equal(path,'/user');assert.equal(init.redirect,'manual');return Response.json(actor)},
   fetcher:async(address,init)=>{
    calls.push(address);assert.equal(address,'https://api.github.com/users/sample/installation');assert.equal(init.redirect,'manual')
    const [h,p,sig]=init.headers.Authorization.slice(7).split('.')
    assert.equal(JSON.parse(Buffer.from(p,'base64url')).iss,'123')
    assert.ok(verify('RSA-SHA256',Buffer.from(h+'.'+p),publicKey,Buffer.from(sig,'base64url')))
    return response()
   }})
  const result=await handler.fetch(req('/api/github-session')),body=await result.json()
  assert.equal(result.status,200);assert.equal(body.authenticated,true);assert.equal(body.user.id,42)
  assert.equal(body.accountInstallation.state,state);assert.equal(calls.length,1)
  for(const [k,v] of Object.entries(extra))assert.equal(body.accountInstallation[k],v)
  if(state!=='not_installed')assert.equal(body.accountInstallation.actionUrl,undefined)
  assert.doesNotMatch(JSON.stringify(body),/private-token|installationId|target_id/)
 }
})
test('personal installation action lookup does not convert an unavailable URL into installed or unknown identity',async()=>{
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048})
 const env={GITHUB_APP_ID:'123',GITHUB_APP_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'})}
 for(const slug of ['valid-app','bad/path']){
  const calls=[]
  const handler=createGithubSessionHandler({env,read:()=>({token:'private'}),getUser:async()=>Response.json({id:42,login:'sample',type:'User'}),fetcher:async(url)=>{calls.push(new URL(url).pathname);return url.endsWith('/installation')?new Response(null,{status:404}):Response.json({id:123,slug})}})
  const body=await (await handler.fetch(req('/api/github-session'))).json()
  assert.equal(body.accountInstallation.state,'not_installed')
  assert.equal(body.accountInstallation.actionUrl,slug==='valid-app'?'https://github.com/apps/valid-app/installations/new':undefined)
  assert.deepEqual(calls,['/users/sample/installation','/app'])
 }
})
