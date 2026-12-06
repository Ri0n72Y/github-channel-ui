import { sessionCookie } from '../api/_oauth.mjs'
import {blobSha} from './helpers/topic-read-fixture.mjs'
import { productionRequest } from './helpers/production-request.mjs'
import {ventureFile,operationsIssue,projectHead,projectFileSha} from './helpers/project-wire-fixture.mjs'
import {observeHttp} from './helpers/observe-http.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { issueReadAccess, publicIssueReadAccess, issueGitHubGet } from '../api/_issue-access.mjs'
import { createIssuesHandler } from '../api/issues.mjs'
import repoHome from '../api/_repo-home.mjs'
import repoFeed from '../api/_repo-feed.mjs'
import issueDetail from '../api/_issue-detail.mjs'
import legacyIssue from '../api/github-issue.mjs'
import issueComments from '../api/_issue-comments.mjs'
import issueReadDispatcher from '../api/issue-read.mjs'
import repoAccessDispatcher from '../api/repo-access.mjs'
import issueConfig from '../api/_issue-config.mjs'
import { createRepoConfigHandler } from '../api/_repo-config.mjs'
import repoChannels from '../api/_repo-channels.mjs'
import memberRegister from '../api/_repo-member-register.mjs'
import issueComment from '../api/github-issue-comment.mjs'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = { GITHUB_APP_ID: '1234',
  GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) }
const repository = {
  id: 50, name: 'ledger', full_name: 'collective/ledger', private: false,
  default_branch: 'main', html_url: 'https://github.com/collective/ledger',
  description: 'A public repository',
  owner: { login: 'collective', type: 'User' },
}
const installation = { id: 17, account: { login: 'collective' }, suspended_at: null,
  permissions: { issues: 'write', contents: 'read', metadata: 'read' } }
const reply = (status, data, headers = {}) =>
  new Response(data === undefined ? null : JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json', ...headers },
  })

function fakeGitHub(options = {}) {
  const calls = []
  let sourceReads=0
  const fetcher = observeHttp(async (url, init = {}) => {
    const path = new URL(url).pathname
    const method = init.method || 'GET'
    assert.equal(new URL(url).origin, 'https://api.github.com')
    assert.equal(init.redirect, 'manual')
    calls.push({ path, method, body: init.body, auth: init.headers?.Authorization })
    if (path === '/repos/collective/ledger' && method === 'GET')
      return options.repositoryResponse?.clone() || reply(200, repository)
    if (path === '/repos/collective/ledger/installation' && method === 'GET')
      return options.targetInstallationResponse?.clone() || (options.missingInstallation ? reply(404) :
        reply(200, { id: 17, account: { login: 'collective' }, suspended_at: null }))
    if (path === '/app/installations/17' && method === 'GET')
      return options.installationResponse?.clone() || reply(200, {
        ...installation, ...options.installation,
      })
    if (path === '/app/installations/17/access_tokens' && method === 'POST') {
      const payload = JSON.parse(init.body)
      assert.deepEqual(payload.repository_ids, [50], 'never issue an all-repository token')
      const scopes = Object.keys(payload.permissions || {}).sort()
      assert.ok(['issues', 'contents'].every(p => !scopes.includes(p) ||
        payload.permissions[p] === 'read'))
      assert.ok(scopes.length > 0 && scopes.every(p => p === 'issues' || p === 'contents'),
        'never request unrelated App permissions')
      assert.match(init.headers.Authorization, /^Bearer ey/)
      return options.tokenResponse || reply(201, {
        token: 'scoped-read-token', repositories: [{ id: 50 }],
      })
    }
    if (path === '/repos/collective/ledger/branches/main' && method === 'GET'){
      if(options.branchGate)await options.branchGate
      if(options.branchNetwork)throw Error('network unavailable')
      return options.branchResponse?.clone()||reply(200, { name: 'main', commit: { sha: 'a'.repeat(40) } })
    }
    if (path === '/repos/collective/ledger/branches/feature' && method === 'GET')
      return options.displayResponse?.clone()||reply(200,{name:'feature',commit:{sha:'c'.repeat(40)}})
    if (path === '/repos/collective/ledger/readme' && method === 'GET')
      return options.readmeResponse?.clone()||reply(404)
    if(path==='/repos/collective/ledger/contents/venture.config.yaml'&&method==='GET')return options.ventureResponse?.clone()||reply(200,ventureFile())
    if(path==='/repos/collective/ledger/contents/topics.config.yaml'&&method==='GET')return options.topicResponse?.clone()||reply(404)
    if(path==='/repos/collective/ledger/git/trees/'+'d'.repeat(40)&&method==='GET')return options.treeResponse?.clone()||reply(404)
    if(path==='/repos/collective/ledger/contents/README.md'&&method==='GET')return options.rootReadmeResponse?.clone()||reply(404)
    if (path === '/repos/collective/ledger/contents/team-member.json' && method === 'GET')
      return reply(404)
    if (path === '/repos/collective/ledger/contents/labourchain.config.yaml' && method === 'GET')
      return options.configResponse?.clone() || reply(404)
    if(path==='/repos/collective/ledger/issues/12'&&method==='GET')return reply(200,operationsIssue('collective','ledger',options.sourceSequence?.[sourceReads++]??options.source))
    if(path==='/repos/collective/ledger/issues/12/comments'&&method==='GET')return reply(200,[])
    if (path === '/repos/collective/ledger/issues/2' && method === 'GET')
      return options.issueResponse || reply(200, { id: 2, number: 2, title: 'A normal Issue', body: '',
        state: 'open', html_url: 'https://github.com/collective/ledger/issues/2' })
    if (path === '/repos/collective/ledger/issues/2/comments' && method === 'GET')
      return options.commentsResponse || reply(200, [])
    if (path === '/repos/collective/ledger/labels' && method === 'GET') return reply(200, [])
    if (path === '/repos/collective/ledger/issues' && method === 'GET')
      return reply(200, [{ id: 2, number: 2, title: 'A normal Issue', state: 'open', labels: [], comments: 0, html_url: 'https://github.com/collective/ledger/issues/2' }])
    throw Error('Unexpected mocked GitHub call ' + method + ' ' + path)
  })
  return { fetcher, calls }
}

const readAccess = mock => issueReadAccess({
  owner: 'collective', repo: 'ledger', env, fetcher: mock.fetcher,
})

const prefix='/repos/collective/ledger'
const target='?owner=collective&repo=ledger'
const routes=mock=>[
 [createIssuesHandler(),'/api/issues'+target,{issues:'read',contents:'read'},200,'/issues'],
 [repoHome,'/api/repo-home'+target+'&branch=main',{issues:'read',contents:'read'},200,'/branches/main'],
 [repoFeed,'/api/repo-feed'+target+'&page=1',{issues:'read',contents:'read'},200,'/contents/venture.config.yaml'],
 [issueDetail,'/api/issue-detail'+target+'&number=2',{issues:'read',contents:'read'},200,'/issues/2'],
 [issueComments,'/api/issue-comments'+target+'&number=2&page=1',{issues:'read',contents:'read'},200,'/issues/2/comments'],
 [issueConfig,'/api/issue-config'+target,{issues:'read',contents:'read'},422,'/contents/labourchain.config.yaml'],
 [legacyIssue,'/api/github-issue'+target+'&number=2',{issues:'read',contents:'read'},200,'/issues/2'],
 [repoChannels,'/api/repo-channels'+target,{issues:'read',contents:'read'},200,'/contents/venture.config.yaml'],
]
async function visitor(mock,run){
 const old=globalThis.fetch,backup=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]))
 Object.assign(process.env,env);globalThis.fetch=mock.fetcher
 try{await run(routes(mock))}finally{
  globalThis.fetch=old
  for(const [key,value] of Object.entries(backup)){
   if(value===undefined)delete process.env[key]
   else process.env[key]=value
  }
 }
}
const get=(handler,path)=>handler.fetch(new Request('https://labour.test'+path))

test('every installed public read entry requests only the grants needed for its resource and dispatches the actual read',async()=>{
 const mock=fakeGitHub()
 await visitor(mock,async endpoints=>{
  for(const [handler,path,permissions,status,resource] of endpoints){
   const before=mock.calls.length
   const response=await get(handler,path)
   assert.equal(response.status,status,path)
   if(status===200)assert.equal(response.headers.get('X-LabourChain-Repository-Access'),'installed',path)
   const calls=mock.calls.slice(before)
   assert.deepEqual(calls.slice(0,3).map(c=>c.path),[prefix,prefix+'/installation','/app/installations/17'],path)
   const tokens=calls.filter(c=>c.path.endsWith('/access_tokens'))
   assert.equal(tokens.length,1,path)
   assert.deepEqual(JSON.parse(tokens[0].body),{repository_ids:[50],permissions},path)
   const reads=calls.slice(calls.indexOf(tokens[0])+1)
   assert.ok(reads.some(c=>c.path===prefix+resource),path)
   assert.ok(reads.every(c=>c.method==='GET'&&c.auth==='Bearer scoped-read-token'&&c.path.startsWith(prefix)),path)
  }
 })
})

test('missing App grants and explicit target Installation 404 permit bounded anonymous reads with distinct access evidence',async()=>{
 const fallback=fakeGitHub({installation:{permissions:{metadata:'read'}}})
 await visitor(fallback,async endpoints=>{
  for(const [handler,path,,status,resource] of endpoints){
   const before=fallback.calls.length
   const response=await get(handler,path)
   assert.equal(response.status,status,path)
   if(status===200)assert.equal(response.headers.get('X-LabourChain-Repository-Access'),'installed',path)
   const calls=fallback.calls.slice(before)
   assert.deepEqual(calls.slice(0,3).map(c=>c.path),[prefix,prefix+'/installation','/app/installations/17'],path)
   const reads=calls.slice(3)
   assert.ok(reads.some(c=>c.path===prefix+resource),path)
   assert.ok(reads.every(c=>c.method==='GET'&&!c.auth&&c.path.startsWith(prefix)),path)
  }
 })
 const revoked=fakeGitHub({missingInstallation:true})
 await visitor(revoked,async endpoints=>{
  for(const [handler,path,,status,resource] of endpoints){
   const before=revoked.calls.length
   const response=await get(handler,path)
   assert.equal(response.status,status,path)
   if(status===200)assert.equal(response.headers.get('X-LabourChain-Repository-Access'),'unconfirmed',path)
   const calls=revoked.calls.slice(before)
   assert.deepEqual(calls.slice(0,2).map(c=>c.path),[prefix,prefix+'/installation'],path)
   assert.ok(calls.slice(2).some(c=>c.path===prefix+resource),path)
   assert.ok(calls.slice(2).every(c=>c.method==='GET'&&!c.auth&&c.path.startsWith(prefix)),path)
   assert.equal(calls.filter(c=>c.path===prefix).length,1,path)
  }
  await assert.rejects(readAccess(revoked),{status:403,state:'repo_access_required'})
 })
})

test('narrow App grants can read their own resources without unrelated permission, mixed-resource reads fall back without token issuance',async()=>{
 for(const granted of ['issues','contents']){
  const mock=fakeGitHub({installation:{permissions:{[granted]:'read'}}})
  const permitted=await issueReadAccess({owner:'collective',repo:'ledger',env,
   permissions:[granted],fetcher:mock.fetcher})
  assert.equal(permitted.token,'scoped-read-token')
  assert.deepEqual(JSON.parse(mock.calls.find(c=>c.path.endsWith('/access_tokens')).body),
   {repository_ids:[50],permissions:{[granted]:'read'}})
  const mixed=await readAccess(mock)
  assert.equal(mixed.anonymous,true)
  assert.equal(mixed.token,null)
  assert.equal(mock.calls.filter(c=>c.path.endsWith('/access_tokens')).length,1)
 }
})

test('inconclusive or mismatched public repository and installation evidence prevents any resource access',async()=>{
 for(const [options,status] of [
  [{repositoryResponse:reply(200,{...repository,private:true})},404],
  [{repositoryResponse:reply(200,{...repository,full_name:'other/repo'})},502],
  [{installation:{id:18}},403],
  [{installation:{account:{login:'other'}}},403],
  [{installation:{suspended_at:'2026-11-15T01:00:00Z'}},403],
  [{installationResponse:reply(404,{})},403],
  [{installationResponse:reply(200,{...installation,permissions:null})},502],
  [{installationResponse:reply(503,{})},503],
  [{installationResponse:reply(403,{}, {'retry-after':'60'})},429],
 ]){
  const mock=fakeGitHub(options)
  await assert.rejects(readAccess(mock),{status})
  assert.ok(mock.calls.every(c=>c.method==='GET'))
  assert.ok(mock.calls.every(c=>[prefix,prefix+'/installation','/app/installations/17'].includes(c.path)))
 }
})

test('a missing or mismatched scoped grant is not usable and GitHub diagnostics are never passed through',async()=>{
 for(const tokenResponse of [
  reply(201,{token:'fixture',repositories:[{id:50},{id:60}]}),
  reply(201,{token:'fixture',repositories:[{id:60}]}),
  reply(201,{repositories:[{id:50}]}),
 ]){
  const mock=fakeGitHub({tokenResponse})
  await assert.rejects(readAccess(mock),{status:502})
  assert.equal(mock.calls.filter(c=>c.path.endsWith('/access_tokens')).length,1)
  assert.equal(mock.calls.length,4)
 }
 const mock=fakeGitHub({tokenResponse:reply(422,{message:'upstream private diagnostic',errors:[{field:'permissions'}]})})
 await assert.rejects(readAccess(mock),error=>error.status===422&&
  /permission scope/.test(error.message)&&!error.message.includes('upstream private diagnostic'))
 assert.equal(mock.calls.length,4)
})

test('anonymous fallback refuses unrelated repositories and non-public resources before HTTP',async()=>{
 const mock=fakeGitHub({installation:{permissions:{}}})
 const access=await readAccess(mock)
 for(const path of ['/repos/collective/another-repo/issues',prefix+'/pulls',prefix+'/git/refs',prefix+'/actions/secrets','/user',prefix+'/contents/other.json',prefix+'/contents/%2e%2e/issues',prefix+'/branches/%2e%2e',prefix+'/issues?per_page=101',prefix+'/issues?page=1&page=2',prefix+'/issues?access_token=bad']){
  await assert.rejects(issueGitHubGet(access,path),{status:403})
 }
 assert.deepEqual(mock.calls.map(c=>c.path),[prefix,prefix+'/installation','/app/installations/17'])
})
test('#72 verified public anonymous read never substitutes for OAuth on write routes', async () => {
  const mock = fakeGitHub({ installation: { permissions: {} } })
  const access = await readAccess(mock)
  assert.equal(access.anonymous, true)
  const before = mock.calls.length
  const original = globalThis.fetch
  const oauthEnv = {
    GITHUB_APP_CLIENT_ID: 'Iv-test',
    GITHUB_APP_CLIENT_SECRET: 'test-secret',
    VERCEL:'1', VERCEL_ENV:'production',
    GITHUB_OAUTH_COOKIE_KEY: Buffer.alloc(32, 7).toString('base64url'),
  }
  const saved = Object.fromEntries(Object.keys(oauthEnv).map(k => [k, process.env[k]]))
  Object.assign(process.env, oauthEnv)
  globalThis.fetch = mock.fetcher
  const body = { owner: 'collective', repo: 'ledger' }
  const routes = [
    [memberRegister, '/api/repo-member-register', { ...body, branch: 'main', member: { name: 'Guest' } }],
    [issueComment, '/api/github-issue-comment', { ...body, number: 2, body: 'Guest comment' }],
    [createRepoConfigHandler({ fetcher: mock.fetcher }), '/api/repo-config',
      { ...body, action: 'save_config', branch: 'main', content: 'namespaces: {}' }],
  ]
  try {
    for (const [handler, path, payload] of routes) {
      const response = await handler.fetch(productionRequest('https://labour.test' + path, {
        method: 'POST', headers: {
          origin: 'https://labour.test', 'content-type': 'application/json',
          'x-labourchain-write': '1',
        }, body: JSON.stringify(payload),
      }))
      assert.equal(response.status, 401, path + ': an anonymous reader cannot write')
    }
    assert.equal(mock.calls.length, before, 'no anonymous write request reaches GitHub')
  } finally {
    globalThis.fetch = original
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

 test('public read opt-in does not turn ambiguous Installation errors into anonymous fallback',async()=>{
  for(const [response,status] of [[reply(403,{}),403],[reply(401,{}),502],[reply(429,{}),429],[reply(503,{}),503],[reply(200,{id:17,account:{login:'collective'},suspended_at:'2026-11-15T00:00:00Z'}),403]]){
    const mock=fakeGitHub({targetInstallationResponse:response})
    await assert.rejects(publicIssueReadAccess({owner:'collective',repo:'ledger',env,fetcher:mock.fetcher}),{status})
    assert.deepEqual(mock.calls.map(c=>c.path),[prefix,prefix+'/installation'])
  }
 })

test('configured unconfirmed repositories preserve raw Config and comment pages, channel data while management preview requires a verified admin',async()=>{
 const yaml='namespaces:\\n  channel: [review]\\n'.replaceAll('\\n','\n')
 const file={type:'file',encoding:'base64',content:Buffer.from(yaml).toString('base64'),size:Buffer.byteLength(yaml),sha:'b'.repeat(40)}
 const next='<https://api.github.com/repos/collective/ledger/issues/2/comments?page=2>; rel="next"'
 const venture='version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [review]\n'
 const mock=fakeGitHub({missingInstallation:true,configResponse:reply(200,file),ventureResponse:reply(200,{...file,path:'venture.config.yaml',content:Buffer.from(venture).toString('base64'),size:Buffer.byteLength(venture)}),commentsResponse:reply(200,[],{Link:next})})
 await visitor(mock,async()=>{
  const config=await get(issueConfig,'/api/issue-config'+target)
  assert.equal(config.status,200)
  assert.equal(config.headers.get('X-LabourChain-Repository-Access'),'unconfirmed')
  assert.deepEqual(await config.json(),file)
  const comments=await get(issueComments,'/api/issue-comments'+target+'&number=2')
  assert.equal(comments.headers.get('link'),next)
  assert.deepEqual(await comments.json(),[])
  const channels=await get(repoChannels,'/api/repo-channels'+target)
  assert.equal(channels.status,200)
  assert.equal((await channels.json()).state,'ready')
  const before=mock.calls.length
  const preview=createRepoConfigHandler({fetcher:mock.fetcher,readSession:()=>null})
  const response=await get(preview,'/api/repo-config'+target+'&view=venture')
  assert.equal(response.status,401)
  assert.equal(Object.hasOwn(await response.json(),'configText'),false)
  assert.equal(mock.calls.length,before,'anonymous settings reads never reach GitHub')
  assert.ok(mock.calls.every(c=>c.method==='GET'))
  assert.ok(mock.calls.filter(c=>!c.path.endsWith('/installation')).every(c=>!c.auth))
 })
})
test('public anonymous resource throttling preserves error status and numeric retry hints',async()=>{
 const mock=fakeGitHub({missingInstallation:true,commentsResponse:reply(403,{message:'rate limit exceeded'},{'Retry-After':'60','X-RateLimit-Reset':'1796000000'})})
 await visitor(mock,async()=>{
  const response=await get(issueComments,'/api/issue-comments'+target+'&number=2')
  assert.equal(response.status,429)
  assert.equal(response.headers.get('retry-after'),'60')
  assert.equal(response.headers.get('x-ratelimit-reset'),'1796000000')
  assert.equal(response.headers.get('X-LabourChain-Repository-Access'),null)
  assert.match((await response.json()).error,/rate limit/)
 })
})

test('all product read routes fail closed before dependent discussion content on unopened projects',async()=>{
 for(const options of [{ventureResponse:reply(404)},{ventureResponse:reply(200,ventureFile('invalid'))},{source:{locked:false}},{source:{pull_request:{}}}]){
  const mock=fakeGitHub(options)
  await visitor(mock,async endpoints=>{
   for(const [handler,path] of endpoints){
    const start=mock.calls.length,response=await get(handler,path),body=await response.json()
    if(handler===repoHome){assert.equal(response.status,200);assert.notEqual(body.venture.state,'ready');assert.deepEqual(body.team.members,[])}
    else{assert.equal(response.status,409,path);assert.equal(body.state,'project_unavailable',path);assert.equal(response.headers.get('X-LabourChain-Repository-Access'),'installed')}
    assert.ok(mock.calls.slice(start).every(c=>![prefix+'/issues',prefix+'/issues/2',prefix+'/issues/2/comments',prefix+'/contents/labourchain.config.yaml',prefix+'/labels'].includes(c.path)))
   }
  })
 }
})

test('home distinguishes actual and display branches without extra probes or writes',async()=>{
 const readme=reply(200,{type:'file',encoding:'base64',path:'README.md',size:5,content:Buffer.from('hello').toString('base64')})
 for(const [options,branch,ventureState,readmeState] of [
  [{branchResponse:reply(404)},'main','sync_branch_missing','branch_missing'],
  [{branchResponse:reply(404),readmeResponse:readme},'feature','sync_branch_missing','ready'],
  [{displayResponse:reply(404)},'feature','ready','branch_missing'],
  [{ventureResponse:reply(404)},'main','config_missing','missing'],
  [{},'main','ready','missing'],
  [{ventureResponse:reply(200,ventureFile('version: 1\nupdates: 12\nteam: []\ncover: https://raw.githubusercontent.com/collective/ledger/'+ 'a'.repeat(40)+'/legacy.png\n'))},'main','ready','missing'],
  [{ventureResponse:reply(200,ventureFile('version: 2\nupdates: 12\nteam: []\ncover: https://raw.githubusercontent.com/collective/ledger/'+ 'a'.repeat(40)+'/portrait.png\n'))},'main','ready','missing']
 ]){
  const mock=fakeGitHub({missingInstallation:true,...options})
  await visitor(mock,async()=>{
   const response=await get(repoHome,'/api/repo-home'+target+'&branch='+branch),body=await response.json()
   assert.equal(response.status,200);assert.equal(response.headers.get('X-LabourChain-Repository-Access'),'unconfirmed')
   assert.equal(body.venture.state,ventureState);assert.equal(body.readme.state,readmeState)
   assert.equal(body.repository.default_branch,'main');assert.equal(body.branch,branch)
   assert.equal(mock.calls.filter(c=>c.path===prefix+'/branches/main').length,1)
   if(ventureState==='sync_branch_missing'){
    assert.equal(body.venture.headSha,null)
    assert.ok(!mock.calls.some(c=>c.path===prefix+'/contents/venture.config.yaml'||c.path===prefix+'/issues/12'))
   }
   if(readmeState==='branch_missing')assert.ok(!mock.calls.some(c=>c.path===prefix+'/readme'))
   if(ventureState==='ready'){
    assert.deepEqual(body.team.members,[])
    if(options.ventureResponse&&body.venture.version===1){assert.match(body.venture.banner,/legacy\.png$/);assert.equal(body.venture.cover,undefined)}
    if(body.venture.version===2){assert.equal(body.venture.banner,undefined);assert.match(body.venture.cover,/portrait\.png$/)}
   }
   assert.ok(mock.calls.every(c=>c.method==='GET'&&!c.path.split('/').includes('commits')&&!c.path.includes('/git/refs')))
  })
 }
})
test('home keeps branch read failures distinct from missing branches and preserves bounded retry hints',async()=>{
 for(const [options,status] of [
  [{branchResponse:reply(401)},401],
  [{branchResponse:reply(403)},403],
  [{branchResponse:reply(409)},409],
  [{branchResponse:reply(429,{}, {'Retry-After':'60','X-RateLimit-Reset':'1796000000'})},429],
  [{branchResponse:reply(503)},502],
  [{branchNetwork:true},502],
  [{branchResponse:new Response('not JSON',{status:200})},502],
  [{branchResponse:reply(200,{name:'main',commit:{sha:'invalid'}})},502]
 ]){
  const mock=fakeGitHub({missingInstallation:true,...options})
  await visitor(mock,async()=>{
   const response=await get(repoHome,'/api/repo-home'+target),body=await response.json()
   assert.equal(response.status,200);assert.equal(body.venture.state,'error');assert.equal(body.readme.state,'error')
   assert.equal(body.venture.status,status);assert.equal(body.readme.status,status)
   if(status===409){assert.match(body.venture.error,/读取冲突/);assert.doesNotMatch(body.venture.error,/写入冲突/)}
   if(status===429){assert.equal(body.venture.retryAfter,'60');assert.equal(body.readme.rateLimitReset,'1796000000')}
   assert.equal(mock.calls.filter(c=>c.path===prefix+'/branches/main').length,1)
   assert.ok(!mock.calls.some(c=>c.path===prefix+'/readme'||c.path.startsWith(prefix+'/contents/')||c.path.startsWith(prefix+'/issues')))
  })
 }
})

test('phase-one controlled HTTP budgets: exact repository readiness, combined issue first read, and independent home/feed',async()=>{
 const channelConfig=ventureFile('version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [review]\n')
 const next='<https://api.github.com/repos/collective/ledger/issues/2/comments?per_page=100&page=2>; rel="next"'
 for(const [options,evidence,overhead,tokens] of [
  [{},'installed',3,1],
  [{missingInstallation:true},'unconfirmed',2,0],
  [{installation:{permissions:{metadata:'read'}}},'installed',3,0]
 ]){
  const mock=fakeGitHub({...options,ventureResponse:reply(200,channelConfig),commentsResponse:reply(200,[{id:5,body:'raw preserved',extra:true}],{Link:next})})
  await visitor(mock,async()=>{
   const measure=async(handler,path,businessReads)=>{
    const before=mock.calls.length,res=await get(handler,path)
    assert.equal(res.status,200,path+': '+await res.clone().text())
    const calls=mock.calls.slice(before)
    assert.equal(calls.filter(c=>c.method==='GET').length,overhead+businessReads,path)
    assert.equal(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/access_tokens')).length,tokens,path)
    assert.ok(calls.every(c=>c.method==='GET'||c.path.endsWith('/access_tokens')))
    assert.equal(calls.filter(c=>c.path===prefix).length,1,'exact verified root must be read once')
    assert.equal(res.headers.get('X-LabourChain-Repository-Access'),evidence)
    return {body:await res.json(),calls}
   }
   const ready={repository:{id:50,full_name:'collective/ledger',default_branch:'main'},
    project:{state:'ready',branch:'main',headSha:projectHead,fileSha:projectFileSha},repositoryAccess:evidence}
   const initial=await measure(issueReadDispatcher,'/api/issue-read'+target+'&number=2&view=initial&__lc_route=issue-detail',5)
   assert.deepEqual(initial.body.readiness,ready)
   assert.equal(initial.body.issue.number,2);assert.equal(initial.body.operationsSource,false)
   assert.deepEqual(initial.body.firstComments,{items:[{id:5,body:'raw preserved',extra:true}],page:1,hasMore:true})
   assert.deepEqual(initial.calls.slice(-2).map(c=>c.path),[prefix+'/issues/2',prefix+'/issues/2/comments'])
   const issues=await measure(createIssuesHandler(),'/api/issues'+target+'&view=ready',4)
   assert.deepEqual(issues.body.readiness,ready);assert.equal(issues.body.issues.length,1)
   const channel=await measure(repoAccessDispatcher,'/api/repo-access'+target+'&view=ready&__lc_route=repo-channels',5)
   assert.deepEqual(channel.body.readiness,ready);assert.equal(channel.body.state,'ready')
   const readiness=await measure(repoAccessDispatcher,'/api/repo-access'+target+'&view=readiness&__lc_route=repo-home',3)
   assert.deepEqual(readiness.body,{readiness:ready})
   const members=await measure(repoHome,'/api/repo-home'+target+'&view=members',3)
   assert.deepEqual(members.body,{readiness:ready,team:{state:'empty',members:[],sha:projectFileSha}})
   const home=await measure(repoHome,'/api/repo-home'+target,4)
   assert.equal(home.body.venture.state,'ready');assert.equal(home.body.readme.state,'missing')
   const feed=await measure(repoFeed,'/api/repo-feed'+target,5)
   assert.equal(feed.body.state,'ready')
   assert.deepEqual(feed.calls.filter(c=>c.path.startsWith(prefix+'/issues/12')).map(c=>c.path),
    [prefix+'/issues/12',prefix+'/issues/12/comments',prefix+'/issues/12'])
  })
 }
})
test('opt-in readiness rejects ambiguous queries, unavailable project, invalid detail and throttled comments without losing status',async()=>{
 const mock=fakeGitHub()
 await visitor(mock,async()=>{
  for(const [handler,path] of [
   [issueDetail,'/api/issue-detail'+target+'&number=2&view=initial&view=initial'],
   [issueDetail,'/api/issue-detail'+target+'&number=2&view=initial&page=2'],
   [issueReadDispatcher,'/api/issue-read'+target+'&number=2&view=initial&__lc_route=issue-detail&__lc_route=issue-detail'],
   [createIssuesHandler(),'/api/issues'+target+'&view=unexpected'],
   [repoChannels,'/api/repo-channels'+target+'&view=ready&branch=main'],
   [repoHome,'/api/repo-home'+target+'&view=readiness&owner=collective']
  ]){
   assert.equal((await get(handler,path)).status,400,path)
   assert.deepEqual(mock.calls,[])
  }
 })
 for(const options of [
  {ventureResponse:reply(404)},
  {source:{locked:false}},
  {source:{pull_request:{}}}
 ]){
  const unavailable=fakeGitHub(options)
  await visitor(unavailable,async()=>{
   for(const [handler,path] of [[issueDetail,'/api/issue-detail'+target+'&number=2&view=initial'],
    [repoHome,'/api/repo-home'+target+'&view=readiness'],[repoHome,'/api/repo-home'+target+'&view=members'],
    [createIssuesHandler(),'/api/issues'+target+'&view=ready'],[repoChannels,'/api/repo-channels'+target+'&view=ready']]){
    const res=await get(handler,path);assert.equal(res.status,409);assert.equal((await res.json()).state,'project_unavailable')
   }
   assert.ok(unavailable.calls.every(c=>![prefix+'/readme',prefix+'/issues/2',prefix+'/issues/2/comments',prefix+'/labels',prefix+'/issues'].includes(c.path)))
  })
 }
 for(const [options,status] of [
  [{issueResponse:reply(404,{})},404],
  [{issueResponse:reply(200,{number:2,html_url:'https://github.com/other/repo/issues/2'})},502],
  [{issueResponse:reply(200,{number:2,pull_request:{},html_url:'https://github.com/collective/ledger/issues/2'})},404]
 ]){
  const invalid=fakeGitHub(options)
  await visitor(invalid,async()=>{
   const res=await get(issueDetail,'/api/issue-detail'+target+'&number=2&view=initial');assert.equal(res.status,status)
   assert.ok(!invalid.calls.some(c=>c.path.endsWith('/comments')))
  })
 }
 const limited=fakeGitHub({commentsResponse:reply(429,{message:'limited'},{'Retry-After':'15','X-RateLimit-Reset':'1800000000'})})
 await visitor(limited,async()=>{
  const res=await get(issueDetail,'/api/issue-detail'+target+'&number=2&view=initial')
  assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'15')
  const body=await res.json();assert.equal(Object.hasOwn(body,'firstComments'),false)
  assert.equal(limited.calls.at(-1).path,prefix+'/issues/2/comments')
 })
 const changed=fakeGitHub({sourceSequence:[{}, {locked:false}]})
 await visitor(changed,async()=>{
  const res=await get(repoFeed,'/api/repo-feed'+target)
  assert.equal(res.status,200);assert.equal((await res.json()).state,'snapshot_incomplete')
  assert.equal(changed.calls.filter(c=>c.path===prefix+'/issues/12').length,2)
 })
})


test('combined detail rejects malformed Issue states before comments while preserving legacy detail and valid states',async()=>{
 const issue={number:2,title:'Controlled Issue',body:'',labels:[],comments:0,html_url:'https://github.com/collective/ledger/issues/2'}
 const combined='/api/issue-read'+target+'&number=2&view=initial&__lc_route=issue-detail'
 for(const state of [undefined,null,'unexpected','OPEN',42]){
  const mock=fakeGitHub({issueResponse:reply(200,{...issue,state})})
  await visitor(mock,async()=>{
   const res=await get(issueReadDispatcher,combined)
   assert.equal(res.status,502)
   const body=await res.json()
   assert.equal(Object.hasOwn(body,'readiness'),false)
   assert.equal(Object.hasOwn(body,'firstComments'),false)
   assert.ok(mock.calls.some(c=>c.path===prefix+'/issues/2'))
   assert.ok(!mock.calls.some(c=>c.path.endsWith('/comments')))
  })
 }
 for(const state of ['open','closed']){
  const mock=fakeGitHub({issueResponse:reply(200,{...issue,state})})
  await visitor(mock,async()=>{
   const res=await get(issueReadDispatcher,combined)
   assert.equal(res.status,200)
   assert.equal((await res.json()).issue.state,state)
   assert.equal(mock.calls.filter(c=>c.path===prefix+'/issues/2/comments').length,1)
  })
 }
 const legacy=fakeGitHub({issueResponse:reply(200,{...issue,state:'unexpected'})})
 await visitor(legacy,async()=>{
  const res=await get(issueReadDispatcher,'/api/issue-read'+target+'&number=2&__lc_route=issue-detail')
  assert.equal(res.status,200)
  assert.deepEqual(await res.json(),{...issue,state:'unexpected'})
  assert.ok(!legacy.calls.some(c=>c.path.endsWith('/comments')))
 })
})


test('home stops not-yet-started public project reads after a concurrent display-branch rate limit',async()=>{
 let release
 const branchGate=new Promise(resolve=>{release=resolve})
 const mock=fakeGitHub({branchGate,displayResponse:reply(429,{}, {'Retry-After':'60'})})
 await visitor(mock,async()=>{
  const pending=get(repoHome,'/api/repo-home'+target+'&branch=feature')
  for(let i=0;i<100&&!mock.calls.some(c=>c.path===prefix+'/branches/feature');i++)await new Promise(resolve=>setImmediate(resolve))
  assert.ok(mock.calls.some(c=>c.path===prefix+'/branches/feature'))
  await new Promise(resolve=>setImmediate(resolve))
  release()
  const res=await pending,body=await res.json()
  assert.equal(res.status,200)
  assert.equal(body.readme.status,429);assert.equal(body.venture.status,429)
  assert.equal(body.venture.retryAfter,'60')
  assert.ok(!mock.calls.some(c=>c.path===prefix+'/readme'||c.path.startsWith(prefix+'/contents/')||c.path.startsWith(prefix+'/issues')))
 })
})

test('home activity proof stays on the default HEAD and adds at most three same-credential reads',async()=>{
  const head='a'.repeat(40),tree='d'.repeat(40),banner='https://images.example/activity.png'
  const topic='topic: labourchain\ncover: '+banner+'\n',readme='# Activity'
  const file=(path,text)=>({type:'file',path,encoding:'base64',size:Buffer.byteLength(text),sha:blobSha(text),content:Buffer.from(text).toString('base64')})
  const entry=(path,text)=>({path,type:'blob',mode:'100644',size:Buffer.byteLength(text),sha:blobSha(text)})
  const branchResponse=reply(200,{name:'main',commit:{sha:head,commit:{tree:{sha:tree}}}})
  const valid=[entry('topics.config.yaml',topic),entry('README.md',readme)]
  for(const [branch,entries,topicResponse,expected,extra] of [
    ['main',[],reply(404),'missing',1],
    ['main',[valid[0]],reply(200,file('topics.config.yaml',topic)),'available',2],
    ['main',[valid[0]],reply(404),'unknown',2],
    ['main',[valid[0],{...valid[1],mode:'120000'}],reply(200,file('topics.config.yaml',topic)),'invalid',1],
    ['main',valid,reply(200,file('topics.config.yaml',topic)),'available',2],
    ['feature',valid,reply(200,file('topics.config.yaml',topic)),'available',3],
    ['main',valid,reply(429,{}, {'Retry-After':'60'}),'unknown',2],
    ['main',valid,reply(200,file('topics.config.yaml','wrong content')),'unknown',2],
  ]){
    const mock=fakeGitHub({missingInstallation:true,branchResponse,ventureResponse:reply(404),
      readmeResponse:reply(200,file('README.md',readme)),rootReadmeResponse:reply(200,file('README.md',readme)),topicResponse,
      treeResponse:reply(200,{sha:tree,truncated:false,tree:entries})})
    await visitor(mock,async()=>{
      const response=await get(repoHome,'/api/repo-home'+target+'&branch='+branch)
      assert.equal(response.status,200)
      const body=await response.json()
      assert.equal(body.venture.state,'config_missing')
      assert.equal(body.activity.state,expected)
      if(expected==='available'){
        assert.equal(body.activity.headSha,head);assert.equal(body.activity.repositoryId,50)
        assert.equal(body.effectiveBanner.source,'topic');assert.equal(body.effectiveBanner.url,banner)
      }else assert.notEqual(body.effectiveBanner.state,'configured')
      const optional=mock.calls.filter(c=>c.path.includes('/git/trees/')||c.path.endsWith('/contents/topics.config.yaml')||c.path.endsWith('/contents/README.md'))
      assert.equal(optional.length,extra)
      assert.ok(optional.every(c=>c.method==='GET'&&!c.auth))
      assert.ok(mock.calls.every(c=>c.method==='GET'))
    })
  }
  // The original configuration read is reused; only a proven regular blob permits inheritance.
  const portrait='https://images.example/portrait.png',local='https://images.example/local.png'
  const v2='version: 2\nupdates: 12\nteam: []\ncover: '+portrait+'\n'
  const own=v2+'banner: '+local+'\n',invalid=v2+'banner: javascript:alert(1)\n'
  const noCover='topic: labourchain\n'
  for(const [venture,entryPatch,topicText,expected,expectedSource] of [
    [v2,{},topic,'configured','topic'],
    [own,{mode:'120000'},topic,'configured','venture'],
    [v2,{mode:'120000'},topic,'unavailable'],
    [v2,{type:'tree'},topic,'unavailable'],
    [v2,{size:Buffer.byteLength(v2)+1},topic,'unavailable'],
    [v2,{sha:'1'.repeat(40)},topic,'unavailable'],
    [v2,null,topic,'unavailable'],
    [invalid,{},topic,'unavailable'],
    [v2,{},noCover,'missing']
  ]){
    const entries=[entry('topics.config.yaml',topicText),valid[1],...(entryPatch===null?[]:[{...entry('venture.config.yaml',venture),...entryPatch}])]
    const mock=fakeGitHub({missingInstallation:true,branchResponse,ventureResponse:reply(200,file('venture.config.yaml',venture)),
      readmeResponse:reply(200,file('README.md',readme)),topicResponse:reply(200,file('topics.config.yaml',topicText)),
      treeResponse:reply(200,{sha:tree,truncated:false,tree:entries})})
    await visitor(mock,async()=>{
      const res=await get(repoHome,'/api/repo-home'+target)
      assert.equal(res.status,200)
      const body=await res.json()
      assert.equal(body.venture.state,venture===invalid?'invalid_config':'ready')
      assert.equal(body.readme.content,readme)
      assert.equal(body.activity.state,'available')
      assert.equal(body.effectiveBanner.state,expected)
      assert.equal(body.effectiveBanner.source,expectedSource)
      if(expectedSource)assert.equal(body.effectiveBanner.url,expectedSource==='topic'?banner:local)
      assert.equal(mock.calls.filter(c=>c.path.endsWith('/contents/venture.config.yaml')).length,1)
      assert.equal(mock.calls.filter(c=>c.path.includes('/git/trees/')||c.path.endsWith('/contents/topics.config.yaml')||c.path.endsWith('/contents/README.md')).length,2)
      assert.ok(mock.calls.every(c=>c.method==='GET'))
    })
  }
})

test('public read routes authenticate only repository metadata with the existing sealed session',async()=>{
 const oauthEnv={GITHUB_APP_CLIENT_ID:'Iv-test',GITHUB_APP_CLIENT_SECRET:'test-secret',VERCEL:'1',VERCEL_ENV:'production',GITHUB_OAUTH_COOKIE_KEY:Buffer.alloc(32,7).toString('base64url')}
 const saved=Object.fromEntries(Object.keys(oauthEnv).map(k=>[k,process.env[k]]))
 Object.assign(process.env,oauthEnv)
 const cookie=sessionCookie('fixture-user-token',3600,Buffer.alloc(32,7),'https://labour.test').split(';')[0]
 const request=(path,session=cookie)=>productionRequest('https://labour.test'+path,{headers:{cookie:session}})
 try{
  for(const options of [{},{missingInstallation:true},{installation:{permissions:{metadata:'read'}}}]){
   const mock=fakeGitHub(options)
   await visitor(mock,async endpoints=>{
    for(const [handler,path,,status] of endpoints){
     const before=mock.calls.length
     const response=await handler.fetch(request(path))
     assert.equal(response.status,status,path)
     const calls=mock.calls.slice(before)
     assert.equal(calls[0].path,prefix,path)
     assert.equal(calls[0].auth,'Bearer fixture-user-token',path)
     assert.equal(calls.filter(c=>c.auth==='Bearer fixture-user-token').length,1,path)
     assert.match(calls[1].auth,/^Bearer ey/)
     if(options.missingInstallation||options.installation)assert.equal(calls.filter(c=>c.method==='POST').length,0,path)
     else assert.equal(calls.filter(c=>c.method==='POST').length,1,path)
     assert.doesNotMatch(await response.text(),/fixture-user-token/)
    }
   })
  }
  const anonymous=fakeGitHub({missingInstallation:true})
  await visitor(anonymous,async()=>{
   assert.equal((await repoHome.fetch(request('/api/repo-home'+target,'__Host-lc-session=invalid'))).status,200)
   assert.equal(anonymous.calls[0].auth,undefined)
  })
  for(const [response,status] of [
   [reply(200,{...repository,private:true}),404],
   [reply(200,{...repository,visibility:'internal'}),404],
   [reply(429,{},{'Retry-After':'30'}),429],
  ]){
   const mock=fakeGitHub({repositoryResponse:response})
   await visitor(mock,async()=>{
    const res=await repoHome.fetch(request('/api/repo-home'+target))
    assert.equal(res.status,status)
    assert.equal(mock.calls.length,1,'no alternate credential or installation request')
    assert.equal(mock.calls[0].auth,'Bearer fixture-user-token')
    if(status===429)assert.equal(res.headers.get('Retry-After'),'30')
   })
  }
 }finally{
  for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v}
 }
})

test('concurrent project home and issue reads share only a pending access flight; strict fresh checks remain independent',async()=>{
 const mock=fakeGitHub()
 await visitor(mock,async()=>{
  const pair=await Promise.all([get(repoHome,'/api/repo-home'+target),get(issueComments,'/api/issue-comments'+target+'&number=2&page=1')])
  assert.deepEqual(pair.map(r=>r.status),[200,200])
  assert.equal(mock.calls.filter(c=>c.path===prefix).length,1,'two display requests share one metadata GET instead of two')
  assert.equal(mock.calls.filter(c=>c.path===prefix+'/installation').length,1)
  assert.equal(mock.calls.filter(c=>c.path.endsWith('/access_tokens')).length,1,'one scoped token POST instead of two')
  const before=mock.calls.length
  assert.equal((await get(repoHome,'/api/repo-home'+target)).status,200)
  assert.equal(mock.calls.slice(before).filter(c=>c.path===prefix).length,1,'a subsequent explicit read is fresh')
  assert.equal(mock.calls.slice(before).filter(c=>c.method==='POST').length,1)
  const count=mock.calls.length
  const options={owner:'collective',repo:'ledger',env,fetcher:mock.fetcher,metadataToken:'fixture-user-token'}
  await Promise.all([publicIssueReadAccess(options),issueReadAccess(options)])
  const reads=mock.calls.slice(count)
  assert.equal(reads.filter(c=>c.path===prefix&&c.auth==='Bearer fixture-user-token').length,2)
  assert.equal(reads.filter(c=>c.method==='POST').length,2,'strict read must not reuse public access evidence')
  const split=mock.calls.length
  await Promise.all([publicIssueReadAccess(options),publicIssueReadAccess({...options,metadataToken:'another-user'})])
  assert.equal(mock.calls.slice(split).filter(c=>c.path===prefix).length,2,'credentials remain isolated')
 })
})

test('repository metadata 429 stops same-session Topic and repository requests without changing credentials',async()=>{
 const {github}=await import('../plugins/topic-page/server/_topic.mjs')
 const mock=fakeGitHub({repositoryResponse:reply(429,{}, {'Retry-After':'30'})})
 const options={owner:'collective',repo:'ledger',env,fetcher:mock.fetcher,metadataToken:'fixture-user-token'}
 await assert.rejects(publicIssueReadAccess(options),{status:429})
 const count=mock.calls.length
 await assert.rejects(publicIssueReadAccess(options),{status:429})
 await assert.rejects(github(prefix,{fetcher:mock.fetcher,token:'fixture-user-token'}),{status:429})
 assert.equal(mock.calls.length,count,'active core wait stops repeat metadata and Topic core reads')
 await assert.rejects(publicIssueReadAccess({...options,metadataToken:'another-user'}),{status:429})
 assert.equal(mock.calls.length,count+1)
 assert.equal(mock.calls.at(-1).auth,'Bearer another-user')
 await assert.rejects(publicIssueReadAccess({...options,metadataToken:undefined}),{status:429})
 assert.equal(mock.calls.length,count+2)
 assert.equal(mock.calls.at(-1).auth,undefined)
})
