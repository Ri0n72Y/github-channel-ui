import { productionRequest } from './helpers/production-request.mjs'
import {ventureFile,operationsIssue,projectHead,projectFileSha} from './helpers/project-wire-fixture.mjs'
import {observeHttp} from './helpers/observe-http.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import issueCreate from '../api/github-issue-create.mjs'
import { SESSION_COOKIE, sessionCookie } from '../api/_oauth.mjs'

// No real GitHub writes: every outbound request is intercepted by the fixture.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const appKey = privateKey.export({ type: 'pkcs8', format: 'pem' })
const mockResponse = (status, data) => Response.json(data, { status })
const target = (owner = 'sample', name = 'repo') => ({
  id: owner === 'sample' ? 50 : 51, full_name: owner + '/' + name,
  private: false, default_branch:'develop', owner: { login: owner, type: 'User' },
})
const install = owner => ({ id: 77, account: { login: owner }, suspended_at: null })

function fakeGitHub({ probe = 'ok', member = 'ok', privateRepo = false, push=true,admin=true, appIssues='write', config='valid', source={},active=false,competing=false, label='valid', resultLabels=[{name:'channel:ideas'}], createStatus=201,personalStatus=200,probeResponse,memberResponse,createResponse } = {}) {
  const calls = []
  let created=null
  const fetcher = observeHttp(async (url, opts = {}) => {
    const u = new URL(url), path = u.pathname, method = opts.method || 'GET'
    assert.equal(u.origin, 'https://api.github.com')
    calls.push({ path, method, auth: opts.headers?.Authorization, body: opts.body })
    if (path === '/repos/sample/repo' || path === '/repos/other/repo') {
      if (privateRepo) return mockResponse(200, { ...target(), private: true })
      return mockResponse(200, path === '/repos/sample/repo' ? target() : target('other'))
    }
    if (path === '/repos/sample/repo/installation' || path === '/repos/other/repo/installation') {
      if(probeResponse)return probeResponse()
      if (probe === 'removed') return mockResponse(404, { message: 'not installed' })
      if (probe === 'forbidden') return mockResponse(403, { message: 'forbidden' })
      if (probe === 'limited') return mockResponse(429, { message: 'rate limit' })
      return mockResponse(200, { ...install(path.includes('/other/') ? 'other' : 'sample'),
        suspended_at: probe === 'suspended' ? '2026-11-22T00:00:00Z' : null })
    }
    if (path === '/user/installations/77/repositories') {
      if(memberResponse)return memberResponse()
      if (member === 'forbidden') return mockResponse(403, { message: 'forbidden' })
      if (member === 'limited') return Response.json(
        { message: 'API rate limit exceeded' },
        { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
      return mockResponse(200, { repositories: member === 'ok' ? [{...target(),permissions:{push,admin}}] : [] })
    }
    if(path==='/users/operator/installation'){assert.equal(method,'GET');assert.match(opts.headers?.Authorization,/^Bearer ey/);return mockResponse(personalStatus,{id:71,account:{id:9,login:'operator',type:'User'},suspended_at:null})}
    if(path==='/user')return mockResponse(200,{id:9,login:'operator',type:'User'})
    if(path==='/app/installations/77')return mockResponse(200,{...install('sample'),permissions:{issues:appIssues,contents:'read'}})
    if(path==='/repos/sample/repo/issues/12'&&method==='GET')return mockResponse(200,operationsIssue('sample','repo',source))
    if(path==='/repos/sample/repo/branches/develop'&&method==='GET')return mockResponse(200,{name:'develop',commit:{sha:'b'.repeat(40)}})
    if(path==='/repos/sample/repo/contents/venture.config.yaml'&&method==='GET'){
      assert.equal(u.searchParams.get('ref'),'b'.repeat(40))
      assert.equal(opts.headers.Authorization,'Bearer user-oauth-token')
      if(config==='missing')return mockResponse(404,{})
      const content='version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: ['+(config==='valid'?'ideas':'other')+']\n'
      return mockResponse(200,{type:'file',path:'venture.config.yaml',encoding:'base64',size:Buffer.byteLength(content),sha:'a'.repeat(40),content:Buffer.from(content).toString('base64')})
    }
    if(path==='/repos/sample/repo/labels/channel%3Aideas'&&method==='GET'){
      assert.equal(opts.headers.Authorization,'Bearer user-oauth-token')
      return label==='valid'?mockResponse(200,{name:'channel:ideas'}):mockResponse(404,{})
    }
    const activity=(number=41)=>({id:500+number,number,title:'ideas',state:'open',labels:[{name:'channel:ideas'}],comments:0,created_at:'2026-12-01T00:00:00Z',html_url:'https://github.com/sample/repo/issues/'+number,user:{login:'operator'}})
    if(path==='/repos/sample/repo/issues'&&method==='GET')return mockResponse(200,[...(active?[activity()]:[]),...(created?[created]:[]),...(created&&competing?[activity(43)]:[])])
    if(path==='/repos/sample/repo/issues/42'&&method==='GET')return mockResponse(created?200:404,created||{})
    if (path === '/repos/sample/repo/issues' && method === 'POST') {
      if(createResponse)return createResponse()
      const body=JSON.parse(opts.body)
      created={...activity(42),title:body.title,labels:body.labels?resultLabels:[]}
      return mockResponse(createStatus, created)
    }
    throw Error('Unexpected GitHub API request: ' + method + ' ' + path)
  })
  return { fetcher, calls,
    postCount: () => calls.filter(x => x.method === 'POST' && /\/issues$/.test(x.path)).length }
}

async function withSession(task) {
  const original = globalThis.fetch
  const keys = ['GITHUB_APP_ID','GITHUB_APP_PRIVATE_KEY','GITHUB_APP_CLIENT_ID',
    'GITHUB_APP_CLIENT_SECRET','VERCEL','VERCEL_ENV','GITHUB_OAUTH_COOKIE_KEY',
    'GITHUB_INSTALLATION_ID']
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  const secret = randomBytes(32).toString('base64url')
  Object.assign(process.env, {
    GITHUB_APP_ID: '1234', GITHUB_APP_PRIVATE_KEY: appKey,
    GITHUB_APP_CLIENT_ID: 'Iv-example', GITHUB_APP_CLIENT_SECRET: 'test-secret',
    VERCEL:'1', VERCEL_ENV:'production',
    GITHUB_OAUTH_COOKIE_KEY: secret,
  })
  delete process.env.GITHUB_INSTALLATION_ID
  const cookie = sessionCookie('user-oauth-token', 3600, Buffer.from(secret, 'base64url'),'https://example.test')
  const request = ({ owner = 'sample', repo = 'repo', origin = 'https://example.test',
    loggedIn = true, ...fields } = {}) => productionRequest('https://example.test/api/github-issue-create', {
    method: 'POST', headers: {
      origin, 'content-type': 'application/json', 'x-labourchain-write': '1',
      ...(loggedIn ? { cookie: SESSION_COOKIE + '=' + cookie.split('=')[1].split(';')[0] } : {}),
    },
    body: JSON.stringify({ owner, repo, title: 'Scoped Issue', body: '', actorId:9, ...fields }),
  })
  try { await task({ request, mock: config => {
    const instance = fakeGitHub(config)
    globalThis.fetch = instance.fetcher
    return instance
  } }) }
  finally {
    globalThis.fetch = original
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

test('#101 Issue POST resolves its exact App Installation without a global ID', async () =>
  withSession(async ({ request, mock }) => {
    const github = mock()
    const response = await issueCreate.fetch(request())
    assert.equal(response.status, 201, await response.clone().text())
    assert.deepEqual(await response.json(), { issue: { number: 42, title: 'Scoped Issue',
      html_url: 'https://github.com/sample/repo/issues/42' } })
    assert.equal(github.postCount(), 1)
    assert.ok(github.calls.some(c => c.path === '/repos/sample/repo/installation'))
    assert.ok(github.calls.some(c => c.path === '/user/installations/77/repositories'))
    assert.ok(github.calls.some(c => c.path === '/repos/sample/repo/issues' &&
      c.method === 'POST' && c.auth === 'Bearer user-oauth-token'))
    assert.ok(!github.calls.some(c => c.method === 'POST' &&
      c.path.startsWith('/app/installations/')))
  }))

test('#101 revoked, suspended, private, cross-repo and throttled targets never create Issues', async () =>
  withSession(async ({ request, mock }) => {
    const cases = [
      { label: 'App no longer installed', config: { probe: 'removed' }, expected: 403 },
      { label: 'suspended installation', config: { probe: 'suspended' }, expected: 403 },
      { label: 'private repository', config: { privateRepo: true }, expected: 404 },
      { label: 'App lookup forbidden', config: { probe: 'forbidden' }, expected: 403 },
      { label: 'App lookup throttled', config: { probe: 'limited' }, expected: 429 },
      { label: 'user membership revoked', config: { member: 'removed' }, expected: 403 },
      { label: 'membership forbidden', config: { member: 'forbidden' }, expected: 403 },
      { label: 'membership rate limited', config: { member: 'limited' }, expected: 429 },
      { label: 'other repository outside selected membership',
        config: {}, request: { owner: 'other' }, expected: 403 },
      { label: 'cross-origin', config: {}, request: { origin: 'https://evil.example' }, expected: 403 },
      { label: 'no user session', config: {}, request: { loggedIn: false }, expected: 401 },
    ]
    for (const scenario of cases) {
      const github = mock(scenario.config)
      const response = await issueCreate.fetch(request(scenario.request))
      assert.equal(response.status, scenario.expected,
        scenario.label + ': ' + await response.clone().text())
      assert.equal(github.postCount(), 0, scenario.label + ': unexpected GitHub Issue POST')
    }
  }))

test('channel creation validates existing user permission, actual default branch Venture and label before one POST',async()=>
 withSession(async({request,mock})=>{
  const context={actorId:9,branch:'develop',expectedHeadSha:'b'.repeat(40),expectedFileSha:'a'.repeat(40),title:'ideas',body:'First discussion'}
  for(const [options,channel,status,extra={}] of [
   [{},'channel:other:bad',400],[{admin:false,push:true},'channel:ideas',403],[{appIssues:'read'},'channel:ideas',403],
   [{config:'absent'},'channel:ideas',422],[{label:'missing'},'channel:ideas',409],[{config:'missing'},'channel:ideas',409],
   [{source:{locked:false}},'channel:ideas',409],[{},'channel:ideas',403,{actorId:10}],[{},'channel:ideas',409,{expectedHeadSha:'0'.repeat(40)}]
  ]){
   const github=mock(options),response=await issueCreate.fetch(request({...context,...extra,channel}))
   assert.equal(response.status,status,await response.clone().text())
   assert.equal(github.postCount(),0)
  }
  const active=mock({active:true}),blocked=await issueCreate.fetch(request({...context,channel:'channel:ideas'}))
  assert.equal(blocked.status,409);assert.equal((await blocked.json()).path,'/sample/repo/issues/41');assert.equal(active.postCount(),0)
  for(const [labels,state] of [[[{name:'channel:ideas'}],'associated'],[[],'not_associated'],[[{name:'Channel:Ideas'}],'not_associated'],
    [[{name:'channel:ideas'},{name:'channel:other'}],'not_associated'],[null,'unconfirmed']]){
   const github=mock({resultLabels:labels}),response=await issueCreate.fetch(request({...context,channel:'channel:ideas'}))
   assert.equal(response.status,201,await response.clone().text())
   assert.deepEqual((await response.json()).channel,{label:'channel:ideas',state})
   assert.equal(github.postCount(),1)
   const post=github.calls.find(c=>c.method==='POST'&&c.path.endsWith('/issues'))
   assert.equal(post.auth,'Bearer user-oauth-token')
   assert.deepEqual(JSON.parse(post.body),{title:'ideas',body:'First discussion',labels:['channel:ideas']})
   assert.equal(github.calls.filter(c=>c.method==='POST').length,1)
  }
  const race=mock({competing:true}),raced=await issueCreate.fetch(request({...context,channel:'channel:ideas'}))
  assert.equal(raced.status,201);assert.equal((await raced.json()).channel.state,'unconfirmed');assert.equal(race.postCount(),1)
 }))

test('ordinary discussion is permitted for a verified non-admin only after the project opens',async()=>withSession(async({request,mock})=>{
 for(const body of ['![x](https://cdn.example.test/x.png)\n@[video](https://cdn.example.test/a.mp4)','@[video](https://example.test/watch)','![x][ref]\n\n[ref]: https://cdn.example.test/x.png','a \x60open\r\r![x](https://cdn.example.test/x.png)\r\rclose\x60\r\r@[video](https://cdn.example.test/a.mp4)','a \x60open\n===\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','# a \x60open\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','![x](https://mini-tools.uk/upload?lang=zh-CN)','![x](https://mini-tools.uk/upload/?lang=en)']){
   const remote=mock({admin:false}),response=await issueCreate.fetch(request({body}));assert.equal(response.status,400);assert.equal((await response.json()).outcomeUnknown,false);assert.equal(remote.postCount(),0)
 }
 for(const [options,status] of [[{admin:false},201],[{config:'missing'},409],[{source:{locked:false}},409]]){
  const remote=mock(options),response=await issueCreate.fetch(request())
  assert.equal(response.status,status);assert.equal(remote.postCount(),status===201?1:0)
 }
}))

test('ordinary discussion actor mismatch is a definitive preflight rejection with zero POST',async()=>withSession(async({request,mock})=>{
 const remote=mock({admin:false}),response=await issueCreate.fetch(request({actorId:10}))
 assert.equal(response.status,403);const {error,...rejection}=await response.json();assert.ok(typeof error==='string'&&error.trim());assert.deepEqual(rejection,{state:'actor_changed',outcomeUnknown:false});assert.equal(remote.postCount(),0)
}))

test('personal installation rejection precedes ordinary and channel issue authorization',async()=>withSession(async({request,mock})=>{
 for(const personalStatus of [404,403,429,503])for(const channel of [undefined,'channel:ideas']){
  const github=mock({personalStatus}),response=await issueCreate.fetch(request(channel?{channel,title:'ideas',body:'First discussion'}:{})),body=await response.json()
  assert.equal(body.state,personalStatus===404?'account_installation_required':'account_installation_unknown');assert.equal(body.outcomeUnknown,false)
  assert.deepEqual(github.calls.map(c=>[c.method,c.path]),[['GET','/user'],['GET','/users/operator/installation']])
 }
}))

test('Issue creation preserves upstream throttling hints through preflight and explicit rejection without replay',async()=>
 withSession(async({request,mock})=>{
  const reset=String(Math.floor(Date.now()/1000)+120)
  const cases=[
   [429,{message:'Too many requests'},{'Retry-After':'17'},429,'17',null],
   [403,{message:'API rate limit exceeded'},{'X-RateLimit-Remaining':'0','X-RateLimit-Reset':reset},429,null,reset],
   [403,{message:'You have exceeded a secondary rate limit.'},{'X-RateLimit-Remaining':'100','X-RateLimit-Reset':reset,'Retry-After':'23'},429,'23',null],
   [403,{message:'You have exceeded a secondary rate limit.'},{'Retry-After':'invalid'},429,null,null],
   [403,{message:'Resource not accessible by integration'},{'X-RateLimit-Remaining':'100','X-RateLimit-Reset':reset},403,null,null]
  ]
  // Drive the real writeContext and its endpoint wrapper; a failed preflight never reaches POST.
  for(const [code,body,headers,status,retry,expectedReset] of cases){
   for(const stage of ['memberResponse','probeResponse','createResponse']){
    const github=mock({[stage]:()=>Response.json(body,{status:code,headers})})
    const response=await issueCreate.fetch(request())
    assert.equal(response.status,status,stage+': '+await response.clone().text())
    assert.equal(response.headers.get('retry-after'),retry)
    assert.equal(response.headers.get('x-ratelimit-reset'),expectedReset)
    const value=await response.json()
    assert.equal(value.state,'rejected');assert.equal(value.outcomeUnknown,false)
    assert.equal(github.postCount(),stage==='createResponse'?1:0)
   }
  }
 }))
