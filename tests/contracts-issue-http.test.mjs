import { productionRequest } from './helpers/production-request.mjs'
import {ventureFile,operationsIssue,projectHead,projectFileSha} from './helpers/project-wire-fixture.mjs'
import {observeHttp} from './helpers/observe-http.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { resolveInstalledRepository } from '../api/_installation-probe.mjs'
import { issueReadAccess, issueGitHubGet } from '../api/_issue-access.mjs'
import issueDetail from '../api/_issue-detail.mjs'
import issueComments from '../api/_issue-comments.mjs'
import issueConfig from '../api/_issue-config.mjs'
import issuePost from '../api/github-issue-comment.mjs'
import { SESSION_COOKIE, sessionCookie } from '../api/_oauth.mjs'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = { GITHUB_APP_ID: '1234',
  GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) }
const repo = { id: 50, private: false, full_name: 'sample/repo',default_branch:'main',
  owner: { login: 'sample', type: 'User' } }
const installation = { id: 77, account: { login: 'sample' }, suspended_at: null }
const issue = { number: 1, title: 'Full original issue', body: 'Original body', state: 'closed',
  labels: [{ name: 'channel:discussion' }], comments: 101, html_url: 'https://github.com/sample/repo/issues/1',
  user: { login: 'sample' }, extra_field: { preserved: true } }
const result = (status, body, headers = {}) => new Response(
  body === undefined ? null : JSON.stringify(body),
  { status, headers: { 'content-type': 'application/json', ...headers } })

function fakeGitHub({ membership = true,ready=true,personalStatus=200,actorId=9,login='worker',issueResponse,commentResponse } = {}) {
  const calls = []
  const fetcher = observeHttp(async (url, options) => {
    const u = new URL(url)
    const path = u.pathname
    const method = options?.method || 'GET'
    calls.push({ path, method, auth: options?.headers?.Authorization, body: options?.body,
      search: u.search })
    assert.equal(u.origin, 'https://api.github.com')
    if (path === '/repos/sample/repo' && method === 'GET') return result(200, repo)
    if (path === '/repos/sample/repo/installation') return result(200, installation)
    if (path === '/app/installations/77') return result(200, {
      ...installation, permissions: { issues: 'write', contents: 'read', metadata: 'read' },
    })
    if (path === '/app/installations/77/access_tokens') {
      assert.equal(method, 'POST')
      assert.deepEqual(JSON.parse(options.body).repository_ids, [50])
      const permissions = JSON.parse(options.body).permissions
      assert.ok(Object.keys(permissions).length > 0 &&
        Object.keys(permissions).every(p => ['issues', 'contents'].includes(p) &&
          permissions[p] === 'read'))
      return result(201, { token: 'installation-read-token' })
    }
    if(path==='/repos/sample/repo/branches/main')return result(200,{name:'main',commit:{sha:projectHead}})
    if(path==='/repos/sample/repo/contents/venture.config.yaml')return ready?result(200,ventureFile()):result(404,{})
    if(path==='/repos/sample/repo/issues/12')return result(200,operationsIssue('sample','repo'))
    if (path === '/repos/sample/repo/issues/1' && method === 'GET') {
      return issueResponse?issueResponse():result(200, issue)
    }
    if (path === '/repos/sample/repo/issues/1/comments' && method === 'GET') {
      return result(200, [{ id: 111, body: 'Raw GitHub comment', extra: 'preserved' }], {
        link: '<https://api.github.com/repos/sample/repo/issues/1/comments?per_page=100&page=2>; rel="next"',
      })
    }
    if (path === '/repos/sample/repo/issues/1/comments' && method === 'POST') {
      assert.equal(options.headers.Authorization, 'Bearer user-oauth-token')
      if(commentResponse)return commentResponse()
      return result(201, { id: 12, body: JSON.parse(options.body).body,
        html_url: 'https://github.com/sample/repo/issues/1#issuecomment-12',
        created_at: '2026-11-05T00:00:00Z', user: { login: 'worker' } })
    }
    if (path === '/repos/sample/repo/contents/labourchain.config.yaml') {
      return result(200, { type: 'file', encoding: 'base64',
        content: Buffer.from('channel: [discussion]').toString('base64') })
    }
    if (path === '/user/installations/77/repositories') {
      return result(200, { repositories: membership ? [repo] : [] })
    }
    if(path==='/users/'+login+'/installation'){assert.equal(method,'GET');assert.match(options?.headers?.Authorization,/^Bearer ey/);return result(personalStatus,{id:71,account:{id:actorId,login,type:'User'},suspended_at:null})}
    if (path === '/user') return result(200, { id: actorId, login, type:'User' })
    throw new Error('Unexpected GitHub request: ' + method + ' ' + u.href)
  })
  return { calls, fetcher }
}


test('raw issue, comments, configuration and pagination are passed through, not summarized', async () => {
  const original = globalThis.fetch
  const previousId = process.env.GITHUB_APP_ID, previousKey = process.env.GITHUB_APP_PRIVATE_KEY
  const mock = fakeGitHub()
  process.env.GITHUB_APP_ID = env.GITHUB_APP_ID
  process.env.GITHUB_APP_PRIVATE_KEY = env.GITHUB_APP_PRIVATE_KEY
  globalThis.fetch = mock.fetcher
  const url = 'https://example.test/api/issue-detail?owner=sample&repo=repo&number=1'
  try {
    const issueRes = await issueDetail.fetch(new Request(url))
    assert.equal(issueRes.status, 200)
    assert.deepEqual(await issueRes.json(), issue)
    const commentsRes = await issueComments.fetch(new Request(url.replace('issue-detail', 'issue-comments')))
    assert.equal(commentsRes.status, 200)
    assert.match(commentsRes.headers.get('link'), /rel="next"/)
    assert.deepEqual(await commentsRes.json(), [{ id: 111, body: 'Raw GitHub comment', extra: 'preserved' }])
    const configRes = await issueConfig.fetch(new Request(url.replace('issue-detail', 'issue-config')))
    assert.equal(configRes.status, 200)
    assert.equal((await configRes.json()).type, 'file')
  } finally {
    globalThis.fetch = original
    process.env.GITHUB_APP_ID = previousId
    process.env.GITHUB_APP_PRIVATE_KEY = previousKey
  }
})


test('OAuth comment write checks same origin, session and dynamic membership; uses only user token', async () => {
  const previous = { fetch: globalThis.fetch, ...Object.fromEntries(
    ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_APP_CLIENT_ID',
      'GITHUB_APP_CLIENT_SECRET', 'VERCEL','VERCEL_ENV',
      'GITHUB_OAUTH_COOKIE_KEY', 'GITHUB_INSTALLATION_ID'].map(k => [k, process.env[k]])) }
  const key = randomBytes(32).toString('base64url')
  Object.assign(process.env, { ...env, GITHUB_APP_CLIENT_ID: 'Iv-example',
    GITHUB_APP_CLIENT_SECRET: 'testing-secret',
    VERCEL:'1', VERCEL_ENV:'production',
    GITHUB_OAUTH_COOKIE_KEY: key })
  delete process.env.GITHUB_INSTALLATION_ID
  const cookie = sessionCookie('user-oauth-token', 3600, Buffer.from(key, 'base64url'),'https://example.test')
  const request = (number=1,actorId=9,body='Test comment') => productionRequest('https://example.test/api/github-issue-comment', {
    method: 'POST', headers: { origin: 'https://example.test',
      'content-type': 'application/json', 'x-labourchain-write': '1',
      cookie: SESSION_COOKIE + '=' + cookie.split('=')[1].split(';')[0] },
    body: JSON.stringify({ owner: 'sample', repo: 'repo', number, body, actorId }),
  })
  try {
    let mock = fakeGitHub()
    globalThis.fetch = mock.fetcher
    const response = await issuePost.fetch(request())
    assert.equal(response.status, 201, await response.clone().text())
    assert.equal((await response.json()).comment.body, 'Test comment')
    assert.ok(mock.calls.some(call => call.path === '/user/installations/77/repositories'))
    assert.ok(mock.calls.some(call => call.method === 'POST' &&
      call.path === '/repos/sample/repo/issues/1/comments' &&
      call.auth === 'Bearer user-oauth-token'))

    for(const body of ['![x](https://cdn.example.test/x.png)\n@[video](https://cdn.example.test/a.mp4)','@[video](https://example.test/watch)','<img src="https://cdn.example.test/x.png">','a \x60open\r\r![x](https://cdn.example.test/x.png)\r\rclose\x60\r\r@[video](https://cdn.example.test/a.mp4)','a \x60open\n===\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','# a \x60open\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','![x](https://mini-tools.uk/upload?lang=zh-CN)','![x](https://mini-tools.uk/upload/?lang=en)']){
      mock=fakeGitHub();globalThis.fetch=mock.fetcher
      const rejected=await issuePost.fetch(request(1,9,body));assert.equal(rejected.status,400);assert.equal((await rejected.json()).outcomeUnknown,false);assert.ok(mock.calls.every(c=>c.method==='GET'||c.path.endsWith('/access_tokens')))
    }
    for(const [options,number,status] of [[{},12,403],[{ready:false},1,409]]){
      mock=fakeGitHub(options);globalThis.fetch=mock.fetcher
      assert.equal((await issuePost.fetch(request(number))).status,status)
      assert.ok(!mock.calls.some(call=>call.method==='POST'&&call.path.includes('/comments')))
    }
    for(const personalStatus of [404,403,429,503]){
      mock=fakeGitHub({personalStatus});globalThis.fetch=mock.fetcher
      const blocked=await issuePost.fetch(request()),body=await blocked.json()
      assert.equal(body.state,personalStatus===404?'account_installation_required':'account_installation_unknown');assert.equal(body.outcomeUnknown,false)
      assert.deepEqual(mock.calls.map(c=>[c.method,c.path]),[['GET','/user'],['GET','/users/worker/installation']])
    }
    for(const [stage,code,body,headers,status,retry] of [
      ['issueResponse',429,{message:'Too many requests'},{'Retry-After':'12'},429,'12'],
      ['commentResponse',403,{message:'You have exceeded a secondary rate limit.'},{'Retry-After':'25'},429,'25'],
      ['commentResponse',403,{message:'Resource not accessible by integration'},{},403,null],
    ]){
      mock=fakeGitHub({[stage]:()=>result(code,body,headers)});globalThis.fetch=mock.fetcher
      const blocked=await issuePost.fetch(request())
      assert.equal(blocked.status,status);assert.equal(blocked.headers.get('retry-after'),retry)
      assert.equal(mock.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/comments')).length,stage==='commentResponse'?1:0)
    }
    // Both actual accounts have personal installation and target membership.
    // A stale confirmation for A must never cause a business write as B.
    mock=fakeGitHub({actorId:10,login:'worker-b'});globalThis.fetch=mock.fetcher
    const stale=await issuePost.fetch(request()),staleBody=await stale.json()
    assert.equal(stale.status,403);assert.equal(staleBody.state,'actor_changed');assert.equal(staleBody.outcomeUnknown,false)
    assert.deepEqual(mock.calls.map(c=>[c.method,c.path]),[['GET','/user'],['GET','/users/worker-b/installation']])
    const current=await issuePost.fetch(request(1,10));assert.equal(current.status,201)
    assert.equal(mock.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/comments')).length,1)
    mock=fakeGitHub();globalThis.fetch=mock.fetcher
    assert.equal((await issuePost.fetch(request(1,null))).status,400)
    assert.ok(mock.calls.every(c=>c.method==='GET'&&!c.path.startsWith('/repos/')))
    mock = fakeGitHub({ membership: false })
    globalThis.fetch = mock.fetcher
    assert.equal((await issuePost.fetch(request())).status, 403)
    assert.ok(!mock.calls.some(call => call.method === 'POST' &&
      call.path === '/repos/sample/repo/issues/1/comments'))
    const wrongOrigin = request()
    wrongOrigin.headers.set('origin', 'https://evil.example')
    assert.equal((await issuePost.fetch(wrongOrigin)).status, 403)
  } finally {
    globalThis.fetch = previous.fetch
    for (const k of Object.keys(previous)) {
      if (k === 'fetch') continue
      if (previous[k] === undefined) delete process.env[k]
      else process.env[k] = previous[k]
    }
  }
})


test('B1: primary and secondary GitHub rate limits are 429; actual permission 403 remains 403', async () => {
  const cases = [
    ['primary 403', result(403, { message: 'API rate limit exceeded' },
      { 'x-ratelimit-remaining': '0' }), 429],
    ['secondary 403 with Retry-After and remaining quota', result(403,
      { message: 'You have exceeded a secondary rate limit.' },
      { 'retry-after': '60', 'x-ratelimit-remaining': '100' }), 429],
    ['secondary 403 with only a GitHub error message', result(403,
      { message: 'You have exceeded a secondary rate limit. Please wait.' },
      { 'x-ratelimit-remaining': '100' }), 429],
    ['secondary 403 with abuse detection message', result(403,
      { message: 'You have triggered an abuse detection mechanism.' }), 429],
    ['explicit GitHub 429', result(429, { message: 'Too many requests' }), 429],
    ['true permission 403', result(403,
      { message: 'Resource not accessible by integration' },
      { 'x-ratelimit-remaining': '100' }), 403],
  ]
  for (const [label, failure, expected] of cases) {
    const source = fakeGitHub()
    const fetcher = (url, init) =>
      new URL(url).pathname === '/repos/sample/repo/issues/1' ?
        Promise.resolve(failure.clone()) : source.fetcher(url, init)
    await assert.rejects(
      issueGitHubGet({ fetcher, token: 'installation-read-token' },
        '/repos/sample/repo/issues/1'),
      error => error.status === expected &&
        (expected === 429 ? /rate limit/i.test(error.message) : /permission/i.test(error.message)),
      label,
    )
  }
})

test('B1: token creation reports secondary throttling instead of permission denial', async () => {
  for (const [failure, expected] of [
    [result(403, { message: 'You have exceeded a secondary rate limit.' },
      { 'x-ratelimit-remaining': '100' }), 429],
    [result(403, { message: 'Not authorized' }, { 'retry-after': '60' }), 429],
    [result(403, { message: 'Resource not accessible by integration' }), 403],
  ]) {
    const source = fakeGitHub()
    const fetcher = (url, init) =>
      new URL(url).pathname === '/app/installations/77/access_tokens' ?
        Promise.resolve(failure.clone()) : source.fetcher(url, init)
    await assert.rejects(
      issueReadAccess({ owner: 'sample', repo: 'repo', env, fetcher }),
      error => error.status === expected,
    )
  }
})

test('B1: repository metadata and dynamic Installation checks distinguish throttling from forbidden', async () => {
  for (const path of ['/repos/sample/repo', '/repos/sample/repo/installation']) {
    for (const [label, failure, expected] of [
      ['secondary header', result(403, { message: 'Forbidden' },
        { 'retry-after': '60', 'x-ratelimit-remaining': '100' }), 429],
      ['secondary message', result(403, { message: 'You have exceeded a secondary rate limit.' },
        { 'x-ratelimit-remaining': '100' }), 429],
      ['primary', result(403, { message: 'API rate limit exceeded' },
        { 'x-ratelimit-remaining': '0' }), 429],
      ['permission', result(403, { message: 'Resource not accessible by integration' },
        { 'x-ratelimit-remaining': '100' }), 403],
    ]) {
      const source = fakeGitHub()
      const fetcher = (url, init) => new URL(url).pathname === path ?
        Promise.resolve(failure.clone()) : source.fetcher(url, init)
      await assert.rejects(resolveInstalledRepository({
        owner: 'sample', repo: 'repo', env, fetcher,
      }), error => error.status === expected, path + ': ' + label)
    }
  }
})



