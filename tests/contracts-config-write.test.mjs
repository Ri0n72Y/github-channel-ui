import {createHash} from 'node:crypto'
import {profileImageBytes,IMAGE_LIMIT} from '../plugins/repo-config/server/_profile-image.mjs'
import {parseVentureDocument,prepareVentureProfilePatch} from '../plugins/repo-home/src/venture-domain.mjs'
import { productionRequest } from './helpers/production-request.mjs'
import {observeHttp} from './helpers/observe-http.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRepoConfigHandler } from '../api/_repo-config.mjs'
import {createVentureConfigHandler} from '../plugins/repo-config/server/_venture-config.mjs'
import {parseVentureConfig,serializeVentureConfig,VENTURE_LIMIT} from '../plugins/repo-home/src/venture-domain.mjs'
import { githubHttpFixture } from './helpers/github-http.mjs'
const http=githubHttpFixture('https://example.test','user-oauth-token')

const OWNER = 'octocat'
const REPO = 'demo'
const BASE = '/repos/' + OWNER + '/' + REPO
const HEAD = 'a'.repeat(40)
const FILE_SHA = 'b'.repeat(40)
const COMMIT_SHA = 'c'.repeat(40)
const NEW_FILE_SHA = 'd'.repeat(40)
const CONFIG = 'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [todo]\n'
const NEXT_CONFIG = 'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [todo, done]\n'
const respond = (status, data, headers = {}) => new Response(
  data == null ? null : JSON.stringify(data),
  { status, headers: { 'content-type': 'application/json', ...headers } },
)
const file = (content, sha = FILE_SHA) => ({
  type: 'file', encoding: 'base64', path: 'venture.config.yaml',
  content: Buffer.from(content, 'utf8').toString('base64'),
  size: Buffer.byteLength(content), sha,
})
const issue = (labels = ['channel:old']) => ({
  number: 1, state: 'open', labels: labels.map(name => ({ name })),
})

function actorEntries(options = {}) {
  return {
    '/user': () => respond(200, { id: 7, login: 'fixture-operator', type:'User' }),
    '/user/installations/17/repositories': () => respond(200, {
      repositories: [{
        id:10,full_name: OWNER + '/' + REPO, private: false,
        permissions: options.userPermissions || {
          pull: true, triage: true, push: true, maintain: false, admin: true,
        },
      }],
    }),
    '/app/installations/17': () => respond(200, {
      id: 17, account: { login: 'octocat' }, suspended_at: null,
      permissions: options.appPermissions || {
        contents: 'write', issues: 'write', pull_requests: 'write',
      },
    }),
    [BASE + '/branches/'+(options.defaultBranch??'develop')]: () => respond(200, {
      name: options.defaultBranch??'develop', protected: options.protected !== false, commit: { sha: HEAD },
    }),
    [BASE + '/rules/branches/'+(options.defaultBranch??'develop')]: () => respond(200, options.mainRules || []),
  }
}

function mockFetcher(options = {}) {
  const calls = []
  let repoDescription=options.description??null
  let mainContent = options.content === undefined ? CONFIG : options.content
  const fixed=options.rootFiles!==undefined
  const blob=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
  const extras=new Map(Object.entries(options.rootFiles??{}).map(([path,text])=>[path,Buffer.from(text)]))
  let mainFileSha = fixed&&mainContent!==null?blob(Buffer.from(mainContent)):options.fileSha || FILE_SHA
  let operationIssue=null,lockAttempts=0,createdOps=0
  const legacyHead='e'.repeat(40)
  let mainHead = HEAD
  const treeSha='9'.repeat(40),history=new Map()
  const files=()=>new Map([...(mainContent===null?[]:[['venture.config.yaml',Buffer.from(mainContent)]]),...extras])
  const remember=()=>history.set(mainHead,files())
  if(fixed)remember()
  let labels = options.labels || [{ name: 'channel:old' }]
  let currentIssue = options.issue || issue()
  let edited=false,deleted=false,editComment={id:91,body:'Original update',created_at:'2026-11-30T00:00:00Z',updated_at:'2026-11-30T00:00:00Z',user:{id:options.editAuthor??7,login:'fixture-operator'},issue_url:'https://api.github.com'+BASE+'/issues/'+(options.editIssue??12),html_url:'https://github.com/'+OWNER+'/'+REPO+'/issues/'+(options.editIssue??12)+'#issuecomment-91'}
  const branches = new Map()
  let createdLabelsCount = 0
  let removedLabelsCount = 0
  let completedPutCount = 0
  const fetcher = observeHttp(async (url, init = {}) => {
    const parsed = new URL(url)
    assert.equal(parsed.origin,'https://api.github.com')
    const path = decodeURIComponent(parsed.pathname)
    const method = (init.method || 'GET').toUpperCase()
    const authorization = init.headers?.Authorization
    calls.push({ path, method, authorization, search:parsed.search, body: init.body || null })
    if (path === BASE + '/branches/'+(options.defaultBranch??'develop') && method === 'GET') {
      if(options.missingDefaultBranch)return respond(404,{message:'Branch not found'})
      if (options.failMainAfterLabelCreate && createdLabelsCount > 0) {
        return respond(429, { message: 'rate limited' }, { 'retry-after': '60' })
      }
      if (options.failMainAfterIssueDeletes && removedLabelsCount >= 10) {
        return respond(503, { message: 'temporary upstream error' })
      }
      if (options.failDirectVerification && completedPutCount > 0) {
        return respond(503, { message: 'failed to verify main commit' })
      }
    }
    if (options.failBranchVerification && completedPutCount > 0 &&
        path.startsWith(BASE + '/branches/labourchain/venture-')) {
      return respond(503, { message: 'failed to verify maintenance branch commit' })
    }
    if(path==='/users/fixture-operator/installation'){assert.equal(method,'GET');http.assertApp(authorization);return respond(options.personalStatus??200,{id:71,account:{id:7,login:'fixture-operator',type:'User'},suspended_at:null})}
    if (path === '/user' || path.startsWith('/user/installations/') ||
        path === '/app/installations/17' ||
        path === BASE + '/rules/branches/'+(options.defaultBranch??'develop')) {
      const value = actorEntries(options)[path]
      if (path==='/user' || path.startsWith('/user/installations/')) {
        assert.equal(authorization,'Bearer user-oauth-token')
        if(options.notMember&&path.startsWith('/user/installations/'))return respond(200,{repositories:[]})
      }
      if(path==='/app/installations/17')http.assertApp(authorization)
      if (value) return value()
    }
    if (path === BASE) {
      if(method==='PATCH'){assert.equal(authorization,'Bearer user-oauth-token');const payload=JSON.parse(init.body);assert.deepEqual(Object.keys(payload),['description']);repoDescription=payload.description;if(options.descriptionUnknown)throw Error('lost response')}
      return respond(200,{id:10,private:false,full_name:OWNER+'/'+REPO,default_branch:options.defaultBranch??'develop',owner:{login:OWNER,type:'User'},description:repoDescription})
    }
    if (path === BASE+'/installation') {
      http.assertApp(authorization)
      return respond(options.revoked?404:200,{id:17,account:{login:OWNER},suspended_at:null})
    }
    if (path === '/app/installations/17/access_tokens') {
      http.assertApp(authorization)
      assert.deepEqual(JSON.parse(init.body).repository_ids,[10])
      return respond(201,{token:'app-install-read-token'})
    }
    if (path.startsWith(BASE + '/rules/branches/')) {
      const name = path.slice((BASE + '/rules/branches/').length)
      return branches.has(name) && !options.newBranchRulesUnavailable ?
        respond(200, []) : respond(404, {})
    }
    if (path === BASE + '/branches/'+(options.defaultBranch??'develop')) {
      return respond(200, { name: options.defaultBranch??'develop', protected: options.protected !== false,
        commit: { sha: mainHead,...(fixed?{commit:{tree:{sha:treeSha}}}:{}) } })
    }
    if(path===BASE+'/branches/main'&&options.legacy)return respond(200,{name:'main',commit:{sha:legacyHead}})
    if(path===BASE+'/contents/team-member.json'&&options.legacy){assert.equal(parsed.searchParams.get('ref'),legacyHead);return respond(200,{...file(JSON.stringify({version:1,members:options.legacyMembers??[{id:'old-member',name:'Old Member'}]}),'f'.repeat(40)),path:'team-member.json'})}
    if(path===BASE+'/contents/labourchain.config.yaml'&&options.legacy){assert.equal(parsed.searchParams.get('ref'),legacyHead);return respond(200,{...file('namespaces:\n  channel: [review]\n  status: [todo]\n','0'.repeat(40)),path:'labourchain.config.yaml'})}
    if([BASE+'/contents/team-member.json',BASE+'/contents/labourchain.config.yaml'].includes(path)&&method==='GET')return respond(404,{})
    if (path.startsWith(BASE + '/branches/')) {
      const name = path.slice((BASE + '/branches/').length)
      const entry = branches.get(name)
      return entry ? respond(200, { name, protected: false, commit: { sha: entry.head } }) : respond(404, {})
    }
    if(fixed&&path===BASE+'/git/trees/'+treeSha)return respond(200,{sha:treeSha,truncated:options.truncated===true,tree:[...files()].map(([path,bytes])=>({path,type:'blob',mode:options.unsafePath===path?'120000':'100644',sha:blob(bytes),size:bytes.length}))})
    if(fixed&&path.startsWith(BASE+'/contents/')&&method==='GET'){
      const name=path.slice((BASE+'/contents/').length),ref=parsed.searchParams.get('ref'),seen=history.get(ref)
      if(seen){
        const bytes=seen.get(name)
        if(!bytes)return respond(404,{})
        if(options.failFixedRead&&ref!==HEAD)return respond(503,{message:'readback unavailable'})
        return respond(200,{path:name,type:'file',encoding:'base64',content:bytes.toString('base64'),size:bytes.length,sha:blob(bytes)})
      }
    }
    if(fixed&&path.startsWith(BASE+'/contents/')&&method==='PUT'&&JSON.parse(init.body).branch===(options.defaultBranch??'develop')){
      const body=JSON.parse(init.body),name=path.slice((BASE+'/contents/').length),before=files().get(name)
      assert.equal(body.sha,before?blob(before):undefined)
      const bytes=Buffer.from(body.content,'base64'),sha=blob(bytes)
      if(name==='venture.config.yaml'){mainContent=bytes.toString('utf8');mainFileSha=sha}else extras.set(name,bytes)
      mainHead=String((++completedPutCount)%9+1).repeat(40);remember()
      return respond(before?200:201,{commit:{sha:mainHead},content:{sha,path:name}})
    }
    if (path === BASE + '/contents/venture.config.yaml' && method === 'GET') {
      const ref=parsed.searchParams.get('ref')
      const entry=[...branches.values()].find(b=>b.head===ref&&ref!==mainHead)
      if(entry)return entry.content===null?respond(404,{}):respond(200,file(entry.content,entry.fileSha))
      if(ref===mainHead)return mainContent==null?respond(404,{}):respond(200,file(mainContent,mainFileSha))
      throw Error('unexpected config SHA '+ref)
    }
    if (path === BASE + '/git/refs' && method === 'POST') {
      const body = JSON.parse(init.body)
      const name = body.ref.replace('refs/heads/', '')
      branches.set(name, { content: mainContent, fileSha: mainFileSha, head: body.sha })
      return respond(201, { ref: body.ref, object: { sha: body.sha } })
    }
    if (path.startsWith(BASE + '/git/ref/heads/')) {
      const name = path.slice((BASE + '/git/ref/heads/').length)
      const entry = branches.get(name)
      return entry ? respond(200, {ref:'refs/heads/'+name,object: { sha: entry.head } }) : respond(404, {})
    }
    if (path === BASE + '/contents/venture.config.yaml' && method === 'PUT') {
      const body = JSON.parse(init.body)
      const next = Buffer.from(body.content, 'base64').toString('utf8')
      if(mainContent===null&&body.branch===(options.defaultBranch??'develop'))assert.equal(body.sha,undefined)
      if (body.branch === (options.defaultBranch??'develop')) {
        mainContent = next; mainFileSha = NEW_FILE_SHA; mainHead = COMMIT_SHA
      } else {
        const entry = branches.get(body.branch)
        if (!entry) return respond(404, {})
        entry.content = next; entry.fileSha = NEW_FILE_SHA; entry.head = COMMIT_SHA
      }
      completedPutCount++
      return respond(200, { commit: { sha: COMMIT_SHA }, content: { sha: NEW_FILE_SHA } })
    }
    if(path===BASE+'/pulls'&&method==='GET')return respond(200,[])
    if (path === BASE + '/pulls' && method === 'POST') {
      const payload=JSON.parse(init.body)
      return respond(201,{number:88,state:'open',html_url:'https://github.com/octocat/demo/pull/88',head:{ref:payload.head,repo:{full_name:OWNER+'/'+REPO}},base:{ref:payload.base,repo:{full_name:OWNER+'/'+REPO}}})
    }
    if (path === BASE + '/labels' && method === 'GET') {
      if(options.caseConflictAfterCreate&&createdLabelsCount>0)labels=labels.map(label=>label.name==='channel:new'?{...label,name:'Channel:New'}:label)
      return respond(200, labels)
    }
    if (path === BASE + '/labels' && method === 'POST') {
      const data = JSON.parse(init.body)
      labels = [...labels, { name: data.name, color: data.color }]
      createdLabelsCount++
      return respond(201, { name: data.name, color: data.color })
    }
    if (path.startsWith(BASE + '/labels/') && method === 'GET') {
      const name = path.slice((BASE + '/labels/').length)
      const label = labels.find(item => item.name.toLowerCase() === name.toLowerCase())
      return label ? respond(200, label) : respond(404, {})
    }
    const source={id:121,number:12,state:options.closed?'closed':'open',locked:!options.unlocked,labels:[],comments:0,updated_at:'2026-11-30T00:00:00Z',repository_url:'https://api.github.com'+BASE,html_url:'https://github.com/'+OWNER+'/'+REPO+'/issues/12'}
    if(path===BASE+'/issues/12'&&method==='GET')return respond(200,source)
    if(path===BASE+'/issues'&&method==='POST'){
      createdOps++;const payload=JSON.parse(init.body)
      operationIssue={...source,id:222,number:22,locked:false,html_url:'https://github.com/'+OWNER+'/'+REPO+'/issues/22',user:{id:7,login:'fixture-operator'},body:payload.body}
      if(options.createUnknown)throw Error('network interrupted after issue created')
      return respond(201,operationIssue)
    }
    if(path===BASE+'/issues/22'&&method==='GET')return options.finalIssueFailure&&completedPutCount>0?respond(503,{}):operationIssue?respond(200,operationIssue):respond(404,{})
    if(path===BASE+'/issues/22/lock'&&method==='PUT'){
      if(++lockAttempts===1&&options.lockFailure)return respond(503,{message:'lock unavailable'})
      operationIssue={...operationIssue,locked:true};return respond(204,null)
    }
    if(path===BASE+'/issues/comments/91'){
      assert.equal(authorization,'Bearer user-oauth-token')
      if(method==='GET'){
        if(deleted)return options.deleteReadbackFailure?respond(503,{}):respond(404,{})
        if(edited&&options.editReadbackFailure)return respond(503,{message:'readback unavailable'})
        return respond(200,edited&&options.editReadbackMismatch?{...editComment,body:'another version'}:editComment)
      }
      if(method==='DELETE'){
        assert.equal(deleted,false,'no automatic retry');deleted=true
        if(options.deleteUnknown)throw Error('network interrupted after deletion')
        if(options.delete404)return respond(404,{})
        return respond(204,null)
      }
      if(method==='PATCH'){
        assert.equal(edited,false,'no automatic retry');edited=true
        editComment={...editComment,body:JSON.parse(init.body).body,updated_at:'2026-11-30T00:00:01Z'}
        if(options.editUnknown)throw Error('network interrupted after edit')
        return respond(200,options.editBadReceipt?{...editComment,id:92}:editComment)
      }
    }
    if(path===BASE+'/issues/12/comments'&&method==='POST'){
      const payload=JSON.parse(init.body)
      const comment={id:91,body:payload.body,created_at:'2026-11-30T00:00:00Z',updated_at:'2026-11-30T00:00:00Z',user:{id:7,login:'fixture-operator'},issue_url:'https://api.github.com'+BASE+'/issues/12',html_url:'https://github.com/'+OWNER+'/'+REPO+'/issues/12#issuecomment-91'}
      if(options.publishUnknown)throw Error('network interrupted after publishing')
      return respond(201,comment)
    }
    if (path === BASE + '/issues' && method === 'GET') {
      const ordinary=mainContent===null||fixed||operationIssue?{id:101,body:null,...currentIssue}:currentIssue
      return respond(200,operationIssue?(options.duplicateOperation?[ordinary,operationIssue,{...operationIssue,id:223,number:23}]:[ordinary,operationIssue]):[ordinary])
    }
    if (path === BASE + '/issues/1' && method === 'GET') return respond(200, currentIssue)
    if (path.startsWith(BASE + '/issues/1/labels/') && method === 'DELETE') {
      const name = path.slice((BASE + '/issues/1/labels/').length)
      currentIssue = { ...currentIssue,
        labels: currentIssue.labels.filter(label => label.name !== name) }
      removedLabelsCount++
      return respond(200, currentIssue.labels)
    }
    throw Error('Unexpected ' + method + ' ' + path)
  })
  http.use(fetcher)
  return { fetcher, calls, getIssue: () => currentIssue,
    getLabels: () => labels, getMainContent: () => mainContent,
    getMainHead: () => mainHead, getBranch: name => branches.get(name),getOperation:()=>operationIssue,getCreatedOps:()=>createdOps,getFiles:files,getFileSha:()=>mainFileSha }
}

const writes = calls => calls.filter(call=>call.method!=='GET' && !call.path.endsWith('/access_tokens'))


const savePayload={owner:OWNER,repo:REPO,action:'save_config',branch:'develop',actorId:7,confirmed:true,
 content:NEXT_CONFIG,expectedHeadSha:HEAD,expectedFileSha:FILE_SHA}
const mainSavePayload={...savePayload,branch:'main'}
const submit=(mock,payload,options)=>createRepoConfigHandler({fetcher:mock.fetcher})
 .fetch(http.post('/api/repo-config',payload,options))
function checkWrites(mock,expected){
 const calls=writes(mock.calls)
 assert.deepEqual(calls.map(c=>[c.method,c.path]),expected)
 assert.ok(calls.every(c=>c.authorization==='Bearer user-oauth-token'))
 return calls
}

test('Config saves exactly the reviewed bytes to unprotected actual default branch and verifies the committed version', async () => {
  const mock=mockFetcher({defaultBranch:'main',protected:false}),invalidations=[]
  const handler=createRepoConfigHandler({fetcher:mock.fetcher,invalidateTopicSource:(...args)=>invalidations.push(args)})
  const response=await handler.fetch(http.post('/api/repo-config',{
    owner:OWNER,repo:REPO,action:'save_config',branch:'main',actorId:7,confirmed:true,content:NEXT_CONFIG,
    expectedHeadSha:HEAD,expectedFileSha:FILE_SHA,
  }))
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{state:'sync_pending',commitSha:COMMIT_SHA,
    fileSha:NEW_FILE_SHA,branch:'main',headSha:COMMIT_SHA,requestedBy:'fixture-operator'})
  assert.equal(mock.getMainContent(),NEXT_CONFIG)
  assert.equal(mock.getMainHead(),COMMIT_SHA)
  assert.deepEqual(invalidations,[[OWNER,REPO]])
  const [put]=checkWrites(mock,[['PUT',BASE+'/contents/venture.config.yaml']])
  assert.equal(put.method,'PUT')
  assert.equal(put.path,BASE+'/contents/venture.config.yaml')
  const body=JSON.parse(put.body)
  assert.equal(body.branch,'main')
  assert.equal(body.sha,FILE_SHA)
  assert.equal(Buffer.from(body.content,'base64').toString('utf8'),NEXT_CONFIG)
  assert.match(body.message,/@fixture-operator/)
  const after=mock.calls.slice(mock.calls.indexOf(put)+1)
  assert.ok(after.some(call=>call.method==='GET'&&call.path===BASE+'/branches/main'))
  assert.ok(after.some(call=>call.method==='GET'&&call.path===put.path))
})

test('Config protected actual default branch receives only a reviewed PR with the exact maintenance branch and content', async () => {
  const next=NEXT_CONFIG.replace('version: 1','version: 2')+'banner: https://cdn.example.test/render?width=1200#banner\ncover: http://cdn.example.test/portrait?id=42\n'
  const mock=mockFetcher({defaultBranch:'main'}),invalidations=[]
  const handler=createRepoConfigHandler({fetcher:mock.fetcher,invalidateTopicSource:(...args)=>invalidations.push(args)})
  const response=await handler.fetch(http.post('/api/repo-config',{
    owner:OWNER,repo:REPO,action:'save_config',branch:'main',actorId:7,confirmed:true,content:next,
    expectedHeadSha:HEAD,expectedFileSha:FILE_SHA,
  }))
  const data=await response.json()
  assert.equal(response.status,200)
  assert.equal(data.state,'awaiting_pr_merge')
  assert.deepEqual(invalidations,[])
  assert.equal(data.prUrl,'https://github.com/octocat/demo/pull/88')
  assert.equal(data.commitSha,COMMIT_SHA)
  assert.equal(data.fileSha,NEW_FILE_SHA)
  assert.match(data.branch,/^labourchain\/venture-/)
  const [ref,put,pr]=checkWrites(mock,[['POST',BASE+'/git/refs'],['PUT',BASE+'/contents/venture.config.yaml'],['POST',BASE+'/pulls']])
  assert.deepEqual([ref.method,ref.path],['POST',BASE+'/git/refs'])
  assert.deepEqual(JSON.parse(ref.body),{ref:'refs/heads/'+data.branch,sha:HEAD})
  assert.deepEqual([put.method,put.path],['PUT',BASE+'/contents/venture.config.yaml'])
  const update=JSON.parse(put.body)
  assert.equal(update.branch,data.branch)
  assert.equal(update.sha,FILE_SHA)
  assert.equal(Buffer.from(update.content,'base64').toString('utf8'),next)
  assert.deepEqual([pr.method,pr.path],['POST',BASE+'/pulls'])
  const opened=JSON.parse(pr.body)
  assert.equal(opened.head,data.branch)
  assert.equal(opened.base,'main')
  assert.equal(opened.draft,false)
  assert.match(opened.body,/@fixture-operator/)
  assert.equal(mock.getMainContent(),CONFIG)
  assert.equal(mock.getMainHead(),HEAD)
  assert.deepEqual(mock.getBranch(data.branch),{content:next,fileSha:NEW_FILE_SHA,head:COMMIT_SHA})
  const verification=mock.calls.slice(mock.calls.indexOf(put)+1,mock.calls.indexOf(pr))
  assert.ok(verification.some(call=>call.method==='GET'&&call.path===BASE+'/branches/'+data.branch))
})

async function syncPreviewId(mock) {
  const response=await createRepoConfigHandler({fetcher:mock.fetcher}).fetch(productionRequest(
    'https://example.test/api/repo-config?view=venture&owner='+OWNER+'&repo='+REPO,{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
  assert.equal(response.status,200)
  const preview=await response.json()
  assert.equal(preview.state,'sync_pending')
  assert.match(preview.snapshotId,/^[a-f0-9]{64}$/)
  mock.calls.length=0
  return preview.snapshotId
}

test('Label sync commits only the reviewed current plan after explicit confirmation and becomes idempotent',async()=>{
 const mock=mockFetcher({content:'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [new]\n',
   issue:issue(['channel:old','status:todo','external:keep']),labels:[{name:'channel:old'},{name:'status:todo'},{name:'external:keep'}]})
 const previewId=await syncPreviewId(mock)
 const payload={owner:OWNER,repo:REPO,action:'sync_labels',branch:'develop',actorId:7,confirmed:true,expectedHeadSha:HEAD,expectedFileSha:FILE_SHA,previewId,confirmRemovals:true}
 for(const [changes,status,state] of [
  [{previewId:'0'.repeat(64)},409,'stale_preview'],
  [{confirmRemovals:false},400,'confirmation_required'],
 ]){
  const response=await submit(mock,{...payload,...changes})
  assert.equal(response.status,status)
  assert.equal((await response.json()).state,state)
  assert.deepEqual(writes(mock.calls),[])
  assert.deepEqual(mock.getIssue().labels.map(x=>x.name),['channel:old','status:todo','external:keep'])
 }
 const response=await submit(mock,payload),data=await response.json()
 assert.equal(response.status,200)
 assert.equal(data.state,'ready')
 assert.deepEqual(data.createdLabels,['channel:new'])
 assert.deepEqual(data.removedAssociations,[{number:1,label:'channel:old'}])
 const [create]=checkWrites(mock,[['POST',BASE+'/labels'],['DELETE',BASE+'/issues/1/labels/channel:old']])
 assert.equal(JSON.parse(create.body).name,'channel:new')
 assert.deepEqual(mock.getIssue().labels.map(x=>x.name),['status:todo','external:keep'])
 assert.deepEqual(mock.getLabels().map(x=>x.name),['channel:old','status:todo','external:keep','channel:new'])
 const after=await createRepoConfigHandler({fetcher:mock.fetcher}).fetch(productionRequest(
  'https://example.test/api/repo-config?view=venture&owner='+OWNER+'&repo='+REPO,{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
 assert.equal(after.status,200)
 assert.equal((await after.json()).state,'ready')
 assert.equal(writes(mock.calls).length,2)
})

test('Config refuses unauthorized targets or stale reviewed content before any mutation',async()=>{
 for(const [options,changes,requestOptions,status,state] of [
  [{},{},{loggedIn:false},401],
  [{},{},{requestOrigin:'https://wrong.test'},403],
  [{revoked:true},{},{},403],
  [{notMember:true},{},{},403],
  [{userPermissions:{push:true,admin:false}},{},{},403,'permission_denied'],
  [{userPermissions:{maintain:true,admin:false}},{},{},403,'permission_denied'],
  [{userPermissions:{triage:true,admin:false}},{},{},403,'permission_denied'],
  [{appPermissions:{contents:'read',issues:'write',pull_requests:'write'}},{},{},403,'permission_denied'],
  [{},{expectedHeadSha:'0'.repeat(40)},{},409,'stale_preview'],
  [{},{expectedFileSha:'0'.repeat(40)},{},409,'stale_preview'],
 ]){
  const mock=mockFetcher({...options,defaultBranch:'main'})
  const response=await submit(mock,{...mainSavePayload,...changes},requestOptions)
  assert.equal(response.status,status,JSON.stringify([options,changes]))
  if(state)assert.equal((await response.json()).state,state)
  assert.deepEqual(writes(mock.calls),[])
  assert.equal(mock.getMainContent(),CONFIG)
  assert.equal(mock.getMainHead(),HEAD)
 }
 const v2=mockFetcher({defaultBranch:'main',content:CONFIG.replace('version: 1','version: 2')})
 const downgrade=await submit(v2,mainSavePayload)
 assert.equal(downgrade.status,422);assert.equal((await downgrade.json()).state,'invalid_config');assert.deepEqual(writes(v2.calls),[])
 const mock=mockFetcher({defaultBranch:'main'})
 const response=await createRepoConfigHandler({fetcher:mock.fetcher}).fetch(productionRequest(
  'https://example.test/api/repo-config?owner=octocat&repo=demo&branch=feature'))
 assert.equal(response.status,400)
 assert.equal((await response.json()).state,'invalid_target')
 assert.deepEqual(mock.calls,[])
})

test('protected Config refuses a missing maintenance Ruleset after creating a ref, without PUT', async () => {
  const mock = mockFetcher({defaultBranch:'main', newBranchRulesUnavailable: true })
  const payload = {
    owner: OWNER, repo: REPO, action: 'save_config', branch: 'main',actorId:7,confirmed:true,
    content: NEXT_CONFIG, expectedHeadSha: HEAD, expectedFileSha: FILE_SHA,
  }
  const handler = createRepoConfigHandler({
    fetcher: mock.fetcher,
  })
  const response = await handler.fetch(http.post('/api/repo-config',payload))
  const result = await response.json()
  assert.equal(response.status, 200)
  assert.equal(result.state, 'partial_failure')
  assert.match(result.error, /GitHub|Rulesets/)
  assert.ok(result.branchUrl.includes('/tree/labourchain/venture-'))
  const created = mock.calls.find(call => call.path === BASE + '/git/refs' && call.method === 'POST')
  const inspected = mock.calls.find(call => call.path.startsWith(BASE +
    '/rules/branches/labourchain/venture-'))
  assert.ok(created)
  assert.ok(inspected)
  assert.ok(mock.calls.indexOf(created) < mock.calls.indexOf(inspected))
  assert.equal(mock.calls.filter(call => call.method === 'PUT').length, 0)
})

test('Label sync readback throttling preserves the created label and leaves cleanup pending', async () => {
  const mock = mockFetcher({
    content: 'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [new]\n',
    labels: [{ name: 'channel:old' }],
    failMainAfterLabelCreate: true,
  })
  const previewId = await syncPreviewId(mock)
  const payload = {
    owner: OWNER, repo: REPO, action: 'sync_labels', branch: 'develop',actorId:7,confirmed:true,expectedHeadSha:HEAD,expectedFileSha:FILE_SHA,
    previewId, confirmRemovals: true,
  }
  const handler = createRepoConfigHandler({
    fetcher: mock.fetcher,
  })
  const res = await handler.fetch(http.post('/api/repo-config',payload))
  const data = await res.json()
  assert.equal(res.status, 200)
  assert.equal(data.state, 'partial_failure')
  assert.deepEqual(data.createdLabels, ['channel:new'])
  assert.deepEqual(data.removedAssociations, [])
  assert.equal(data.failed[0].kind, 'verify_channel')
  assert.equal(data.failed[0].retryAfter, '60')
  assert.equal(data.requiresRefresh, true)
  assert.deepEqual(mock.getIssue().labels.map(x=>x.name),['channel:old'])
  assert.equal(mock.calls.filter(call => call.method === 'POST' &&
    call.path === BASE + '/labels').length, 1)
  assert.equal(mock.calls.filter(call => call.method === 'DELETE').length, 0)
})

test('Label sync verification failure after a deletion batch preserves every confirmed removal', async () => {
  const names = Array.from({ length: 10 }, (_, i) => 'channel:old-' + i)
  const mock = mockFetcher({
    content: 'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: []\n',
    labels: names.map(name => ({ name })),
    issue: issue(names),
    failMainAfterIssueDeletes: true,
  })
  const previewId = await syncPreviewId(mock)
  const payload = {
    owner: OWNER, repo: REPO, action: 'sync_labels', branch: 'develop',actorId:7,confirmed:true,expectedHeadSha:HEAD,expectedFileSha:FILE_SHA,
    previewId, confirmRemovals: true,
  }
  const handler = createRepoConfigHandler({
    fetcher: mock.fetcher,
  })
  const res = await handler.fetch(http.post('/api/repo-config',payload))
  const data = await res.json()
  assert.equal(res.status, 200)
  assert.equal(data.state, 'partial_failure')
  assert.deepEqual(data.createdLabels, [])
  assert.equal(data.removedAssociations.length, 10)
  assert.deepEqual(data.removedAssociations.map(item => item.label), names)
  assert.equal(data.failed[0].kind, 'verify_channel')
  assert.equal(data.requiresRefresh, true)
  assert.equal(data.outcomeUnknown,true)
  assert.deepEqual(mock.getIssue().labels, [])
  assert.equal(mock.calls.filter(call => call.method === 'DELETE').length, 10)
})

test('a committed Config that cannot be read back retains its evidence and cannot be reported as verified',async()=>{
 for(const protectedBranch of [false,true]){
  const mock=mockFetcher({defaultBranch:'main',protected:protectedBranch,
   ...(protectedBranch?{failBranchVerification:true}:{failDirectVerification:true})})
  const invalidations=[]
  const response=await createRepoConfigHandler({fetcher:mock.fetcher,invalidateTopicSource:(...args)=>invalidations.push(args)}).fetch(http.post('/api/repo-config',mainSavePayload)),data=await response.json()
  assert.equal(response.status,200)
  assert.equal(data.state,'partial_failure')
  assert.deepEqual(invalidations,[[OWNER,REPO]])
  assert.equal(data.commitSha,COMMIT_SHA)
  assert.equal(data.fileSha,NEW_FILE_SHA)
  assert.equal(data.outcomeUnknown,true)
  assert.equal(data.requiresRefresh,true)
  const calls=checkWrites(mock,protectedBranch?
   [['POST',BASE+'/git/refs'],['PUT',BASE+'/contents/venture.config.yaml']]:
   [['PUT',BASE+'/contents/venture.config.yaml']])
  const put=JSON.parse(calls.at(-1).body)
  assert.equal(Buffer.from(put.content,'base64').toString('utf8'),NEXT_CONFIG)
  if(protectedBranch){
   assert.match(data.branchUrl,/\/tree\/labourchain\/venture-/)
   assert.equal(mock.getMainContent(),CONFIG)
   assert.deepEqual(mock.getBranch(put.branch),{content:NEXT_CONFIG,fileSha:NEW_FILE_SHA,head:COMMIT_SHA})
  }else{
   assert.equal(mock.getMainContent(),NEXT_CONFIG)
   assert.equal(mock.getMainHead(),COMMIT_SHA)
  }
 }
})

test('Venture forbids legacy status writes and arbitrary sync branches at the real endpoint',async()=>{
 for(const changes of [{action:'save_config',content:'namespaces:\n  status: [done]\n'},{branch:'develop'},{actorId:8},{confirmed:false},{action:'sync_status'}]){
  const mock=mockFetcher({defaultBranch:'main',protected:false})
  const res=await submit(mock,{...mainSavePayload,...changes})
  assert.ok(res.status>=400,await res.clone().text())
  assert.deepEqual(writes(mock.calls),[])
 }
})

const operation='c48c4b68-3376-4fda-8d8c-d20b1488ff8a'
const initialMember={id:'github-7',name:'fixture-operator',githubUsername:'fixture-operator',role:'项目管理者'}
async function importPreview(mock,state='config_missing'){
 const res=await createRepoConfigHandler({fetcher:mock.fetcher}).fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view=import',{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
 const value=await res.json();assert.equal(res.status,200,JSON.stringify(value));assert.equal(value.state,state);assert.ok(value.importPreview)
 return value.importPreview
}
test('Venture initialization preserves existing profile and legacy main data while creating and locking one Issue',async()=>{
 const profileText='version: 2\nkind: profile\ndisplay-name: Project\ndescription: ""\n'
 for(const content of [null,profileText]){
  const mock=mockFetcher({content,protected:false,legacy:true,...(content===null?{}:{rootFiles:{}})})
  const preview=await importPreview(mock,content===null?'config_missing':'profile_only')
  assert.deepEqual(preview.data,{team:[{id:'old-member',name:'Old Member'}],namespaces:{channel:['review']}})
  const payload={...savePayload,action:'initialize',expectedFileSha:content===null?null:mock.getFileSha(),operation,importId:preview.importId,confirmInitialMemberPublic:true}
  const response=await submit(mock,payload),result=await response.json()
  assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.state,'sync_pending');assert.equal(result.issueNumber,22)
  assert.equal(mock.getOperation().locked,true);assert.equal(mock.getCreatedOps(),1)
  checkWrites(mock,[['POST',BASE+'/issues'],['PUT',BASE+'/issues/22/lock'],['PUT',BASE+'/contents/venture.config.yaml']])
  const parsed=parseVentureConfig(mock.getMainContent(),OWNER,REPO)
  assert.equal(parsed.state,'ready')
  assert.deepEqual(parsed.config,{version:2,updates:22,...preview.data,team:[...preview.data.team,initialMember],...(content===null?{}:{'display-name':'Project',description:''})})
 }
})
test('Venture initial administrator preserves case-insensitive imported membership and rejects ID collision before writing',async()=>{
 const existing={id:'legacy-7',name:'Existing name',role:'Designer',githubUsername:'Fixture-Operator'}
 for(const [member,collision] of [[existing,false],[{id:'github-7',name:'Another member',githubUsername:'other'},true]]){
  const mock=mockFetcher({content:null,protected:false,legacy:true,legacyMembers:[member]})
  const preview=await importPreview(mock),payload={...savePayload,action:'initialize',expectedFileSha:null,operation,importId:preview.importId}
  const response=await submit(mock,collision?{...payload,confirmInitialMemberPublic:true}:payload),body=await response.json()
  if(collision){assert.ok(response.status>=400,JSON.stringify(body));assert.deepEqual(writes(mock.calls),[]);assert.equal(mock.getMainContent(),null)}
  else{
   assert.equal(body.state,'sync_pending');assert.deepEqual(parseVentureConfig(mock.getMainContent(),OWNER,REPO).config.team,[existing])
   checkWrites(mock,[['POST',BASE+'/issues'],['PUT',BASE+'/issues/22/lock'],['PUT',BASE+'/contents/venture.config.yaml']])
  }
 }
})
test('Venture initial member consent and complete configuration capacity are checked before any business write',async()=>{
 const mock=mockFetcher({content:null,protected:false})
 const preview=await importPreview(mock),payload={...savePayload,action:'initialize',expectedFileSha:null,operation,importId:preview.importId}
 for(const flag of [undefined,false,'true']){
  const response=await submit(mock,{...payload,confirmInitialMemberPublic:flag}),body=await response.json()
  assert.equal(response.status,400,JSON.stringify(body));assert.equal(body.state,'confirmation_required');assert.equal(body.outcomeUnknown,false);assert.ok(typeof body.error==='string'&&body.error.trim())
  assert.deepEqual(writes(mock.calls),[]);assert.equal(mock.getMainContent(),null)
 }
 const member={id:'x',name:'Legacy'}
 const candidate={version:2,updates:Number.MAX_SAFE_INTEGER,team:[member],namespaces:{channel:['review']}}
 const size=Buffer.byteLength(serializeVentureConfig(candidate,OWNER,REPO),'utf8')
 member.id='x'.repeat(1+VENTURE_LIMIT-size-8)
 assert.ok(Buffer.byteLength(serializeVentureConfig(candidate,OWNER,REPO),'utf8')<=VENTURE_LIMIT)
 assert.throws(()=>serializeVentureConfig({...candidate,updates:22,team:[member,initialMember]},OWNER,REPO))
 const large=mockFetcher({content:null,protected:false,legacy:true,legacyMembers:[member]})
 const imported=await importPreview(large)
 const rejected=await submit(large,{...payload,importId:imported.importId,confirmInitialMemberPublic:true}),body=await rejected.json()
 assert.equal(rejected.status,422,JSON.stringify(body));assert.equal(body.state,'invalid_import');assert.equal(body.outcomeUnknown,false)
 assert.deepEqual(writes(large.calls),[]);assert.equal(large.getCreatedOps(),0);assert.equal(large.getMainContent(),null)
})
test('activity fresh initialization binds repository, preserves stages and measures actual controlled requests',async()=>{
 const narrow=async(mock,extra={})=>createRepoConfigHandler({fetcher:mock.fetcher}).fetch(productionRequest('https://example.test/api/repo-config?'+new URLSearchParams({owner:OWNER,repo:REPO,view:'import',actorId:7,expectedRepoId:10,...extra}),{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
 for(const opts of [{defaultBranch:'main'},{defaultBranch:'develop'},{defaultBranch:'develop',finalIssueFailure:true},{defaultBranch:'develop',protected:true}]){
  const mock=mockFetcher({content:null,protected:false,...opts})
  const response=await narrow(mock),preview=await response.json()
  assert.equal(response.status,200,JSON.stringify(preview));assert.equal(preview.repositoryId,10);assert.equal(preview.capability.user.id,7);assert.equal(preview.state,'config_missing');assert.equal(preview.fileSha,null)
  assert.deepEqual(preview.importPreview.data,{team:[]});assert.deepEqual(writes(mock.calls),[])
  assert.ok(!mock.calls.some(c=>c.path.endsWith('/access_tokens')))
  const previewCalls=mock.calls.slice(),payload={...savePayload,branch:opts.defaultBranch,action:'initialize',expectedFileSha:null,operation,importId:preview.importPreview.importId,expectedRepoId:10,autoFresh:true,confirmInitialMemberPublic:true}
  const old=await submit(mock,{...payload,confirmInitialMemberPublic:undefined});assert.equal(old.status,400);assert.equal((await old.json()).state,'confirmation_required');assert.deepEqual(writes(mock.calls),[])
  const rejected=await submit(mock,{...payload,expectedRepoId:11});assert.ok(rejected.status>=400);assert.deepEqual(writes(mock.calls),[])
  const before=mock.calls.length
  const result=await submit(mock,payload),body=await result.json()
  assert.equal(result.status,200,JSON.stringify(body))
  const calls=mock.calls.slice(before),count=arr=>({GET:arr.filter(c=>c.method==='GET').length,T:arr.filter(c=>c.path.endsWith('/access_tokens')).length,W:writes(arr).length})
  console.info('activity-init controlled HTTP',JSON.stringify({branch:opts.defaultBranch,mode:opts.finalIssueFailure?'final-read-failure':opts.protected?'protected':'direct',preflight:count(previewCalls),initialize:count(calls),paths:Object.fromEntries([...new Set(calls.map(x=>x.method+' '+x.path))].map(key=>[key,calls.filter(x=>x.method+' '+x.path===key).length]))}))
  const configPuts=calls.filter(call=>call.method==='PUT'&&call.path===BASE+'/contents/venture.config.yaml')
  assert.equal(configPuts.length,1);assert.deepEqual(parseVentureConfig(Buffer.from(JSON.parse(configPuts[0].body).content,'base64').toString('utf8'),OWNER,REPO).config.team,[initialMember])
  if(opts.protected){assert.equal(body.state,'awaiting_pr_merge');assert.equal(body.activation,undefined);assert.equal(mock.getMainContent(),null)}
  else{
   checkWrites(mock,[['POST',BASE+'/issues'],['PUT',BASE+'/issues/22/lock'],['PUT',BASE+'/contents/venture.config.yaml']])
   assert.equal(mock.getOperation().locked,true)
   if(opts.finalIssueFailure){assert.equal(body.state,'partial_failure');assert.equal(body.issueNumber,22);assert.equal(body.commitSha,COMMIT_SHA);assert.equal(body.activation,undefined)}
   else{
    assert.equal(body.state,'sync_pending');assert.deepEqual(body.activation,{repositoryId:10,actorId:7,operation,branch:opts.defaultBranch,headSha:COMMIT_SHA,fileSha:NEW_FILE_SHA,issueId:222,issueNumber:22})
    const check={owner:OWNER,repo:REPO,action:'check_initialize',actorId:7,branch:opts.defaultBranch,confirmed:true,operation,reconcileOnly:true,expectedRepoId:10}
    const confirmed=await submit(mock,check);assert.equal(confirmed.status,200,await confirmed.clone().text())
    assert.deepEqual(await confirmed.json(),{state:'operation_ready',operation,repositoryId:10,issueNumber:22,issueUrl:'https://github.com/'+OWNER+'/'+REPO+'/issues/22',outcomeUnknown:true})
    for(const change of [{expectedRepoId:11},{actorId:8},{branch:'other'},{operation:'c48c4b68-3376-4fda-8d8c-d20b1488ff8b'}])assert.ok((await submit(mock,{...check,...change})).status>=400)
    assert.equal(writes(mock.calls).length,3)
   }
  }
 }
 for(const options of [{content:null,legacy:true},{content:'version: 2\nkind: profile\ndisplay-name: Existing\n',rootFiles:{}},{content:null,appPermissions:{contents:'read',issues:'write'}}]){
  const mock=mockFetcher({protected:false,...options})
  const preview=await narrow(mock),value=await preview.json()
  assert.ok(preview.status>=400||!value.importPreview||value.capability.canInitialize===false)
  const result=await submit(mock,{...savePayload,action:'initialize',operation,importId:'a'.repeat(64),expectedFileSha:options.content===null?null:mock.getFileSha(),expectedRepoId:10,autoFresh:true})
  assert.ok(result.status>=400);assert.deepEqual(writes(mock.calls),[])
 }
 for(const extra of [{expectedRepoId:11},{actorId:8}]){
  const mock=mockFetcher({content:null,protected:false});assert.ok((await narrow(mock,extra)).status>=400);assert.deepEqual(writes(mock.calls),[])
 }
})

test('Venture lock or unknown create interruption resumes only the verified original Issue, never creates a second Issue',async()=>{
 for(const failure of [{lockFailure:true},{createUnknown:true}]){
  const mock=mockFetcher({content:null,protected:false,...failure})
  const preview=await importPreview(mock),payload={...savePayload,action:'initialize',expectedFileSha:null,operation,importId:preview.importId}
  const first=await submit(mock,{...payload,confirmInitialMemberPublic:true}),result=await first.json()
  assert.equal(first.status,200,JSON.stringify(result));assert.equal(result.state,'partial_failure');assert.equal(result.operation,operation)
  assert.equal(mock.getMainContent(),null);assert.equal(mock.getCreatedOps(),1)
  const repeat=await submit(mock,{...payload,confirmInitialMemberPublic:true});assert.equal((await repeat.json()).state,'partial_failure');assert.equal(mock.getCreatedOps(),1)
  const wrong=await submit(mock,{...payload,action:'resume_initialize',issueNumber:12,confirmInitialMemberPublic:true});assert.equal(wrong.status,409)
  const before=writes(mock.calls).length
  const old=await submit(mock,{...payload,action:'resume_initialize',issueNumber:22});assert.equal(old.status,400);assert.equal((await old.json()).state,'confirmation_required');assert.equal(writes(mock.calls).length,before)
  const resumed=await submit(mock,{...payload,action:'resume_initialize',issueNumber:22,confirmInitialMemberPublic:true});const data=await resumed.json()
  assert.equal(resumed.status,200,JSON.stringify(data));assert.equal(data.state,'sync_pending');assert.equal(mock.getCreatedOps(),1)
  assert.equal(mock.getOperation().locked,true);assert.equal(parseVentureConfig(mock.getMainContent(),OWNER,REPO).config.updates,22);assert.deepEqual(parseVentureConfig(mock.getMainContent(),OWNER,REPO).config.team,[initialMember])
 }
})
test('Venture publication uses only the locked configured Issue and preserves unknown comment outcome',async()=>{
 for(const options of [{},{unlocked:true},{closed:true},{publishUnknown:true},{userPermissions:{pull:true,push:false,triage:true}}]){
  const mock=mockFetcher({protected:false,...options})
  const handler=createVentureConfigHandler({fetcher:mock.fetcher,publication:true})
  const payload={...savePayload,action:'publish_update',issueNumber:12,content:'Operation update'}
  if(!Object.keys(options).length)for(const content of [Array(10).fill('![x](https://cdn.example.test/x.png)').join('\n'),'![x](https://cdn.example.test/x.png)\n@[video](https://cdn.example.test/a.mp4)','@[video](https://example.test/watch)','<video src="https://cdn.example.test/a.mp4">','a \x60open\r\r![x](https://cdn.example.test/x.png)\r\rclose\x60\r\r@[video](https://cdn.example.test/a.mp4)','a \x60open\n===\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','# a \x60open\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','![x](https://mini-tools.uk/upload?lang=zh-CN)','![x](https://mini-tools.uk/upload/?lang=en)']){
     const invalid=await handler.fetch(http.post('/api/repo-feed',{...payload,content}));assert.equal(invalid.status,400);assert.equal((await invalid.json()).outcomeUnknown,false);assert.deepEqual(writes(mock.calls),[])
   }
   const wrong=await handler.fetch(http.post('/api/repo-feed',{...payload,issueNumber:1}));assert.ok(wrong.status>=400);assert.deepEqual(writes(mock.calls),[])
  const res=await handler.fetch(http.post('/api/repo-feed',payload)),data=await res.json()
  if(options.unlocked||options.closed||options.userPermissions){assert.ok(res.status>=400,JSON.stringify(data));assert.deepEqual(writes(mock.calls),[])}
  else{assert.equal(res.status,200,JSON.stringify(data));assert.equal(data.state,options.publishUnknown?'partial_failure':'published');checkWrites(mock,[['POST',BASE+'/issues/12/comments']]);if(options.publishUnknown)assert.equal(data.outcomeUnknown,true);else assert.equal(data.comment.url,'https://github.com/'+OWNER+'/'+REPO+'/issues/12#issuecomment-91')}
 }
})

test('Venture editing checks the actual author, original comment version, media and one PATCH with readback',async()=>{
 const payload={...savePayload,action:'edit_update',issueNumber:12,commentId:91,expectedBody:'Original update',expectedUpdatedAt:'2026-11-30T00:00:00Z',content:'Updated\n\n@[video](https://cdn.example.test/a.mp4)'}
 const invoke=(mock,body=payload)=>createVentureConfigHandler({fetcher:mock.fetcher,publication:true}).fetch(http.post('/api/repo-feed',body))
 const pub=mockFetcher({protected:false})
 const published=await invoke(pub,{...savePayload,action:'publish_update',issueNumber:12,content:'New update'})
 assert.equal(published.status,200)
 const normal=mockFetcher({protected:false})
 const response=await invoke(normal),result=await response.json()
 assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.state,'edited')
 assert.equal(result.comment.id,91);assert.equal(result.comment.authorId,7);assert.equal(result.comment.body,payload.content)
 const [patch]=checkWrites(normal,[['PATCH',BASE+'/issues/comments/91']]);assert.deepEqual(JSON.parse(patch.body),{body:payload.content})
 assert.deepEqual(normal.calls.filter(c=>c.path===BASE+'/issues/comments/91').map(c=>c.method),['GET','PATCH','GET'])
 assert.equal(normal.calls.filter(c=>c.method==='GET').length,pub.calls.filter(c=>c.method==='GET').length+2)
 assert.equal(normal.calls.length,pub.calls.length+2)
 for(const [options,change,status] of [
  [{editAuthor:8},{},403],[{editIssue:13},{},403],[{},{expectedBody:'stale'},409],[{},{expectedUpdatedAt:'2026-11-29T00:00:00Z'},409],
  [{},{content:'![x](https://cdn.example.test/x.png)\n@[video](https://cdn.example.test/a.mp4)'},400],
  [{},{content:Array(10).fill('![x](https://cdn.example.test/x.png)').join('\n')},400],
   ...['a \x60open\r\r![x](https://cdn.example.test/x.png)\r\rclose\x60\r\r@[video](https://cdn.example.test/a.mp4)','a \x60open\n===\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','# a \x60open\n![x](https://cdn.example.test/x.png)\nclose\x60\n\n@[video](https://cdn.example.test/a.mp4)','![x](https://mini-tools.uk/upload?lang=zh-CN)','![x](https://mini-tools.uk/upload/?lang=en)'].map(content=>[{}, {content},400]),
  [{},{issueNumber:1},403],[{},{confirmed:false},403],[{},{actorId:8},403],[{unlocked:true},{},409],[{closed:true},{},409],
  [{userPermissions:{admin:false}},{},403],[{appPermissions:{issues:'read',contents:'write'}},{},403]
 ]){
  const mock=mockFetcher({protected:false,...options}),denied=await invoke(mock,{...payload,...change}),body=await denied.json()
  assert.equal(denied.status,status,JSON.stringify({options,change,body}));assert.equal(body.outcomeUnknown,false);assert.deepEqual(writes(mock.calls),[])
 }
 for(const options of [{editUnknown:true},{editBadReceipt:true},{editReadbackFailure:true},{editReadbackMismatch:true}]){
  const mock=mockFetcher({protected:false,...options}),unknown=await invoke(mock),body=await unknown.json()
  assert.equal(unknown.status,200,JSON.stringify(body));assert.equal(body.state,'partial_failure');assert.equal(body.outcomeUnknown,true)
  checkWrites(mock,[['PATCH',BASE+'/issues/comments/91']])
  assert.equal(mock.calls.filter(c=>c.path===BASE+'/issues/comments/91'&&c.method==='GET').length,options.editUnknown||options.editBadReceipt?1:2)
 }
})

test('initialization read-only original-operation check returns no match or original Issue without mutations',async()=>{
 const mock=mockFetcher({content:null,protected:false,createUnknown:true})
 const preview=await importPreview(mock),payload={...savePayload,action:'initialize',expectedFileSha:null,operation,importId:preview.importId}
 const check=()=>submit(mock,{...payload,action:'check_initialize'})
 const missing=await check();assert.equal(missing.status,200);assert.deepEqual(await missing.json(),{state:'operation_not_found',operation,outcomeUnknown:true});assert.deepEqual(writes(mock.calls),[])
 const initial=await submit(mock,{...payload,confirmInitialMemberPublic:true});assert.equal((await initial.json()).state,'partial_failure')
 const before=writes(mock.calls).length
 const found=await check();assert.equal(found.status,200);assert.deepEqual(await found.json(),{state:'operation_found',operation,issueNumber:22,issueUrl:'https://github.com/'+OWNER+'/'+REPO+'/issues/22',outcomeUnknown:true})
 assert.equal(writes(mock.calls).length,before);assert.equal(mock.getCreatedOps(),1)
})

test('stored initialization reconciliation without personal installation is read-only and actor/branch bound',async()=>{
 const mock=mockFetcher({content:null,protected:false,personalStatus:404})
 const payload={owner:OWNER,repo:REPO,action:'check_initialize',actorId:7,branch:'develop',confirmed:true,operation,reconcileOnly:true}
 const result=await submit(mock,payload);assert.equal(result.status,200,await result.clone().text());assert.deepEqual(await result.json(),{state:'operation_not_found',operation,outcomeUnknown:true})
 assert.deepEqual(writes(mock.calls),[]);assert.ok(!mock.calls.some(c=>c.path==='/users/fixture-operator/installation'))
 for(const change of [{actorId:8},{branch:'main'},{action:'resume_initialize',issueNumber:22},{action:'initialize'},{issueNumber:22}]){
  const rejected=await submit(mock,{...payload,...change});assert.ok(rejected.status>=400,JSON.stringify(change));assert.deepEqual(writes(mock.calls),[])
 }
})

test('duplicate original operation markers deny recovery check without additional mutations',async()=>{
 const mock=mockFetcher({content:null,protected:false,createUnknown:true,duplicateOperation:true})
 const preview=await importPreview(mock),payload={...savePayload,action:'initialize',expectedFileSha:null,operation,importId:preview.importId}
 assert.equal((await (await submit(mock,{...payload,confirmInitialMemberPublic:true})).json()).state,'partial_failure')
 const before=writes(mock.calls).length
 const response=await submit(mock,{...payload,action:'check_initialize'})
 assert.equal(response.status,409);assert.equal(writes(mock.calls).length,before)
})

test('admin-only config reads and targeted create-only sync never remove unrelated labels',async()=>{
 for(const userPermissions of [{push:true},{maintain:true},{triage:true},{pull:true}]){
  const mock=mockFetcher({userPermissions}),handler=createRepoConfigHandler({fetcher:mock.fetcher})
  for(const view of ['summary','venture','capability','import']){
   const response=await handler.fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view='+view,{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
   assert.equal(response.status,403);assert.equal(Object.hasOwn(await response.json(),'configText'),false)
  }
  assert.ok(!mock.calls.some(c=>c.path===BASE+'/labels'||c.path===BASE+'/issues'||c.path===BASE+'/contents/venture.config.yaml'))
  assert.deepEqual(writes(mock.calls),[])
 }
 const mock=mockFetcher({content:'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [new, other]\n',issue:issue(['channel:old','status:todo'])})
 const previewId=await syncPreviewId(mock),payload={...savePayload,action:'sync_labels',previewId,confirmRemovals:false,createOnly:true,channel:'channel:new'}
 const response=await submit(mock,payload),body=await response.json()
 assert.equal(response.status,200);assert.equal(body.state,'ready');assert.deepEqual(body.createdLabels,['channel:new']);assert.deepEqual(body.removedAssociations,[])
 assert.deepEqual(mock.getIssue().labels.map(x=>x.name),['channel:old','status:todo'])
 const [write]=checkWrites(mock,[['POST',BASE+'/labels']]);assert.equal(JSON.parse(write.body).name,'channel:new')
})

test('case-conflicting channel label is reported without a rename or write',async()=>{
 const mock=mockFetcher({content:'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [new]\n',labels:[{name:'Channel:New'}]})
 const handler=createRepoConfigHandler({fetcher:mock.fetcher}),response=await handler.fetch(productionRequest('https://example.test/api/repo-config?view=venture&owner='+OWNER+'&repo='+REPO,{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
 const body=await response.json();assert.equal(response.status,200);assert.equal(body.state,'label_conflict');assert.equal(body.plan,null);assert.ok(typeof body.error==='string'&&body.error.trim());assert.deepEqual(writes(mock.calls),[])
})

test('create-only sync cannot report success when the exact label changes casing during readback',async()=>{
 const mock=mockFetcher({content:'version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [new, other]\n',issue:issue(['channel:old','status:todo']),caseConflictAfterCreate:true})
 const previewId=await syncPreviewId(mock),payload={...savePayload,action:'sync_labels',previewId,confirmRemovals:false,createOnly:true,channel:'channel:new'}
 const response=await submit(mock,payload),body=await response.json()
 assert.equal(response.status,200);assert.equal(body.state,'partial_failure');assert.equal(body.outcomeUnknown,true)
 assert.deepEqual(body.createdLabels,['channel:new']);assert.deepEqual(body.removedAssociations,[])
 assert.deepEqual(mock.getIssue().labels.map(x=>x.name),['channel:old','status:todo'])
 const [write]=checkWrites(mock,[['POST',BASE+'/labels']]);assert.equal(JSON.parse(write.body).name,'channel:new')
})

test('missing actual default branch preserves explicit management state and denies all writes',async()=>{
 const mock=mockFetcher({missingDefaultBranch:true}),handler=createRepoConfigHandler({fetcher:mock.fetcher})
 for(const view of ['summary','venture','capability','import']){
  const response=await handler.fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view='+view,{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
  assert.equal(response.status,200);const body=await response.json()
  assert.equal(body.branch,'develop');assert.equal(body.state,'sync_branch_missing')
  if(view==='summary')for(const module of Object.values(body.modules))assert.equal(module.state,'sync_branch_missing')
  else{assert.equal(body.headSha,null);assert.equal(body.fileSha,null);assert.equal(body.importPreview,undefined)
   for(const key of ['canSaveConfig','canInitialize','canPublish','canCreateLabels','canRemoveLabels'])assert.equal(body.capability[key],false)}
 }
 const denied=await submit(mock,savePayload);assert.equal(denied.status,409);assert.equal((await denied.json()).outcomeUnknown,false)
 assert.deepEqual(writes(mock.calls),[])
 assert.ok(!mock.calls.some(c=>c.path.startsWith(BASE+'/contents/')||c.path.startsWith(BASE+'/rules/')||c.path.startsWith(BASE+'/issues')||c.path.startsWith(BASE+'/commits')))
})

test('personal installation gate rejects all Venture mutations and management capability before target access',async()=>{
 for(const personalStatus of [404,429,503]){
  const expected=personalStatus===404?'account_installation_required':'account_installation_unknown'
  for(const action of ['save_config','sync_labels','initialize','resume_initialize']){
   const mock=mockFetcher({personalStatus}),response=await submit(mock,{...savePayload,action}),body=await response.json()
   assert.equal(body.state,expected);assert.equal(body.outcomeUnknown,false);assert.deepEqual(writes(mock.calls),[])
   assert.deepEqual(mock.calls.map(c=>c.path),['/user','/users/fixture-operator/installation'])
  }
  const feed=mockFetcher({personalStatus}),publication=createVentureConfigHandler({fetcher:feed.fetcher,publication:true})
  const denied=await publication.fetch(http.post('/api/repo-feed',{...savePayload,action:'publish_update',issueNumber:12,content:'Operation update'}));const failure=await denied.json();assert.equal(failure.state,expected);assert.equal(failure.outcomeUnknown,false);assert.deepEqual(feed.calls.map(c=>c.path),['/user','/users/fixture-operator/installation']);assert.deepEqual(writes(feed.calls),[])
  const mock=mockFetcher({personalStatus}),handler=createRepoConfigHandler({fetcher:mock.fetcher})
  const response=await handler.fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view=capability',{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}));assert.equal((await response.json()).state,expected);assert.deepEqual(mock.calls.map(c=>c.path),['/user','/users/fixture-operator/installation'])
 }
})

test('user-visible configuration save refuses non-main default without mutation',async()=>{const mock=mockFetcher({protected:false});const r=await submit(mock,savePayload);assert.equal(r.status,409);assert.equal((await r.json()).state,'invalid_target');assert.deepEqual(writes(mock.calls),[])})

const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
const contentDigest=bytes=>createHash('sha256').update(bytes).digest('hex')
function fixedMock(options={}){return mockFetcher({defaultBranch:'main',protected:false,rootFiles:{'README.md':'# Existing\r\n'},...options})}
function fixedPayload(mock,action,path,expectedText,fields){
 const before=mock.getFiles().get(path)
 return {owner:OWNER,repo:REPO,action,actorId:7,confirmed:true,branch:'main',expectedRepoId:10,expectedHeadSha:mock.getMainHead(),expectedFileSha:before?gitBlob(before):null,expectedDigest:contentDigest(Buffer.from(expectedText)),...fields}
}
test('independent profile and README writes preserve interaction configuration and never require an operations Issue',async t=>{
 const historical=CONFIG+'description: "old\\nintro"\n'
 const older=fixedMock({content:historical,appPermissions:{contents:'write'}})
 const preserved={'display-name':'Renamed',description:'old\nintro'}
 const existing=prepareVentureProfilePatch(historical,preserved,OWNER,REPO)
 const oldResult=await submit(older,fixedPayload(older,'save_profile','venture.config.yaml',existing.text,{profile:preserved}))
 assert.equal((await oldResult.json()).state,'file_committed')
 assert.equal(parseVentureConfig(older.getMainContent(),OWNER,REPO).config.description,'old\nintro')
 for(const description of ['new\nintro','new\rintro','new\u2028intro','new\u2029intro','new intro','']){
  const res=await submit(older,fixedPayload(older,'save_profile','venture.config.yaml','unused',{profile:{'display-name':'Renamed',description}}))
  assert.equal(res.status,422,await res.clone().text())
 }
 checkWrites(older,[['PUT',BASE+'/contents/venture.config.yaml']])
 const mock=fixedMock({appPermissions:{contents:'write'}})
 const handler=createRepoConfigHandler({fetcher:mock.fetcher})
 const narrow=await handler.fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view=readme&actorId=7',{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
 assert.equal(narrow.status,200);const file=await narrow.json();assert.equal(file.state,'readme_file');assert.equal(file.readme.text,'# Existing\r\n');assert.equal(file.canSaveFiles,true);assert.equal(file.config,undefined);assert.equal(file.images,undefined)
 assert.ok(!mock.calls.some(c=>c.path.includes('/contents/venture.config.yaml')))
 const profile={'display-name':'New name'}
 const expected=prepareVentureProfilePatch(CONFIG,profile,OWNER,REPO).text
 const payload=fixedPayload(mock,'save_profile','venture.config.yaml',expected,{profile})
 const response=await submit(mock,payload),result=await response.json()
 assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.state,'file_committed')
 assert.deepEqual(parseVentureConfig(mock.getMainContent(),OWNER,REPO).config,{version:1,updates:12,team:[],namespaces:{channel:['todo']},'display-name':'New name'})
 assert.equal(mock.getFiles().get('README.md').toString(),'# Existing\r\n')
 const readme=await submit(mock,fixedPayload(mock,'save_readme','README.md','',{content:''})),readmeReceipt=await readme.json()
 assert.equal(readmeReceipt.state,'file_committed')
 assert.equal(mock.getFiles().get('README.md').length,0)
 assert.equal(mock.getMainContent(),expected)
 assert.ok(!mock.calls.some(c=>c.path.includes('/issues/')))
 checkWrites(mock,[['PUT',BASE+'/contents/venture.config.yaml'],['PUT',BASE+'/contents/README.md']])
 // Observe the two existing readback views after the same confirmed write.
 // Controlled upstream evidence only: never treat it as authorization to share capabilities.
 const readback=async view=>{
  const before=mock.calls.length
  const response=await handler.fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view='+view+'&actorId=7',{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
  assert.equal(response.status,200,await response.clone().text())
  return {body:await response.json(),calls:mock.calls.slice(before)}
 }
 const profileRead=await readback('profile'),ventureRead=await readback('venture')
 assert.equal(profileRead.body.actorId,7);assert.equal(profileRead.body.repositoryId,10)
 assert.equal(ventureRead.body.repositoryId,10);assert.equal(ventureRead.body.capability.user.id,7)
 assert.equal(profileRead.body.branch,'main');assert.equal(ventureRead.body.branch,'main')
 assert.equal(profileRead.body.headSha,readmeReceipt.headSha);assert.equal(ventureRead.body.headSha,readmeReceipt.headSha)
 assert.equal(profileRead.body.config.sha,ventureRead.body.fileSha)
 assert.equal(profileRead.body.readme.text,'')
 const counts=calls=>{
  const result=new Map()
  for(const c of calls.filter(c=>c.method==='GET')){
   const credential=c.authorization==='Bearer user-oauth-token'?'user':c.authorization==='Bearer app-install-read-token'?'installation':c.authorization?.startsWith('Bearer ey')?'app-jwt':'anonymous'
   const key=credential+' '+c.path+c.search
   result.set(key,(result.get(key)||0)+1)
  }
  return result
 }
 const profileCounts=counts(profileRead.calls),ventureCounts=counts(ventureRead.calls)
 t.diagnostic('controlled readback C '+JSON.stringify({profileGets:profileRead.calls.filter(c=>c.method==='GET').length,ventureGets:ventureRead.calls.filter(c=>c.method==='GET').length,profileTokenPosts:profileRead.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/access_tokens')).length,ventureTokenPosts:ventureRead.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/access_tokens')).length,overlap:[...profileCounts].filter(([key])=>ventureCounts.has(key)).map(([key,n])=>[key,n,ventureCounts.get(key)])}))
 checkWrites(mock,[['PUT',BASE+'/contents/venture.config.yaml'],['PUT',BASE+'/contents/README.md']])
})
test('fixed README writes reject unsafe branch and file evidence, and preserve unknown committed results',async()=>{
 for(const [options,override] of [
  [{defaultBranch:'develop'},{}],[{protected:true},{}],[{truncated:true},{}],[{unsafePath:'README.md'},{}],[{}, {expectedHeadSha:'f'.repeat(40)}],[{userPermissions:{push:true}},{}]
 ]){
  const mock=fixedMock(options),payload=fixedPayload(mock,'save_readme','README.md','# New',{content:'# New'})
  const res=await submit(mock,{...payload,...override})
  assert.ok(res.status>=400,JSON.stringify([options,override,await res.clone().json()]));assert.deepEqual(writes(mock.calls),[])
  assert.equal(mock.getFiles().get('README.md').toString(),'# Existing\r\n')
 }
 const mock=fixedMock({failFixedRead:true}),payload=fixedPayload(mock,'save_readme','README.md','# New',{content:'# New'})
 const response=await submit(mock,payload),receipt=await response.json()
 assert.equal(receipt.state,'file_unknown');assert.equal(receipt.outcomeUnknown,true)
 assert.equal(receipt.commitSha,mock.getMainHead());assert.equal(receipt.fileSha,gitBlob(Buffer.from('# New')))
 assert.equal(mock.getFiles().get('README.md').toString(),'# New')
 checkWrites(mock,[['PUT',BASE+'/contents/README.md']])
})


test('repository description writes only authorized metadata, preserves old YAML and verifies uncertain outcomes',async()=>{
 const payload={owner:OWNER,repo:REPO,action:'save_description',actorId:7,confirmed:true,expectedRepoId:10,expectedDescription:'',description:'中文项目介绍'}
 const options={appPermissions:{administration:'write'},content:CONFIG+'description: legacy\n'}
 const mock=fixedMock(options),result=await submit(mock,payload)
 assert.equal(result.status,200,await result.clone().text());assert.deepEqual(await result.json(),{state:'description_saved',actorId:7,repositoryId:10,description:payload.description})
 assert.equal(mock.getMainContent(),options.content);checkWrites(mock,[['PATCH',BASE]])
 for(const [opts,fields,status] of [[{appPermissions:{contents:'write'}},{},403],[{userPermissions:{admin:false}},{},403],[{}, {expectedDescription:'stale'},409],[{}, {description:'a\nb'},422]]){
   const denied=fixedMock({...options,...opts}),res=await submit(denied,{...payload,...fields});assert.equal(res.status,status,await res.clone().text());assert.deepEqual(writes(denied.calls),[])
 }
 const unknown=fixedMock({...options,descriptionUnknown:true}),res=await submit(unknown,payload);assert.equal((await res.json()).outcomeUnknown,true);checkWrites(unknown,[['PATCH',BASE]])
})

// Structural JPEG fixture, not a claim of successful pixel decoding.
function boundedJpeg(size){
 const segment=(marker,payload)=>{const head=Buffer.from([255,marker,0,0]);head.writeUInt16BE(payload.length+2,2);return Buffer.concat([head,payload])}
 const table=Buffer.concat([Buffer.from([0,1]),Buffer.alloc(15),Buffer.from([0])])
 const base=Buffer.concat([Buffer.from([255,216]),segment(219,Buffer.concat([Buffer.from([0]),Buffer.alloc(64,1)])),segment(192,Buffer.from([8,0,1,0,1,1,1,17,0])),segment(196,Buffer.concat([table,Buffer.from([16]),table.subarray(1)])),segment(218,Buffer.from([1,1,0,0,63,0])),Buffer.from([0,255,217])])
 const extra=[];let remaining=size-base.length
 while(remaining){let total=Math.min(65537,remaining);if(remaining-total>0&&remaining-total<4)total-=4-(remaining-total);extra.push(segment(224,Buffer.alloc(total-4)));remaining-=total}
 return Buffer.concat([base.subarray(0,2),...extra,base.subarray(2)])
}

test('historical cover candidates are byte-verified only on explicit selection at the pinned root',async()=>{
 const mock=fixedMock({rootFiles:{'README.md':'# Existing','cover.jpg':boundedJpeg(1024),'cover.webp':Buffer.from('not an image')},appPermissions:{contents:'write'}})
 const handler=createRepoConfigHandler({fetcher:mock.fetcher})
 async function view(extra=''){
  const before=mock.calls.length
  const response=await handler.fetch(productionRequest('https://example.test/api/repo-config?owner='+OWNER+'&repo='+REPO+'&view=profile&actorId=7'+extra,{headers:{cookie:http.post('/api/repo-config',{}).headers.get('cookie')}}))
  return {response,body:await response.json(),calls:mock.calls.slice(before)}
 }
 const normal=await view()
 assert.equal(normal.response.status,200,JSON.stringify(normal.body))
 assert.equal(normal.body.images['cover.jpg'].state,'ready')
 assert.equal(normal.body.images['cover.jpg'].recoverable,undefined)
 assert.equal(normal.calls.filter(c=>c.path.includes('/contents/cover.')).length,0)
 const valid=await view('&recoverCover=cover.jpg')
 assert.equal(valid.response.status,200,JSON.stringify(valid.body))
 assert.equal(valid.body.images['cover.jpg'].recoverable,true)
 assert.equal(valid.calls.filter(c=>c.method==='GET'&&c.path.endsWith('/contents/cover.jpg')).length,1)
 assert.equal(valid.body.headSha,normal.body.headSha)
 const invalid=await view('&recoverCover=cover.webp')
 assert.equal(invalid.response.status,200)
 assert.equal(invalid.body.images['cover.webp'].recoverable,undefined)
 const denied=await view('&recoverCover=README.md')
 assert.ok(denied.response.status>=400)
 assert.deepEqual(writes(mock.calls),[])
})

test('project cover and banner keep the exact per-file 1 MiB upload boundary',async()=>{
 assert.equal(IMAGE_LIMIT,1048576)
 const at=boundedJpeg(IMAGE_LIMIT),over=boundedJpeg(IMAGE_LIMIT+1)
 assert.equal(profileImageBytes(at.toString('base64'),'jpg').length,IMAGE_LIMIT)
 assert.throws(()=>profileImageBytes(over.toString('base64'),'jpg'))
 for(const slot of ['cover','banner']){
  const mock=fixedMock({appPermissions:{contents:'write'}}),handler=createRepoConfigHandler({fetcher:mock.fetcher})
  const payload={...fixedPayload(mock,'upload_profile_image',slot+'.jpg','',{slot,format:'jpg',replace:false,content:over.toString('base64')}),expectedDigest:contentDigest(over)}
  const response=await handler.fetch(http.post('/api/repo-config?upload=profile_image',payload));assert.ok(response.status>=400,await response.clone().text());assert.equal((await response.json()).outcomeUnknown,false);assert.deepEqual(writes(mock.calls),[])
 }
})

test('Venture deletion binds administrator, repository and exact comment; 204 differs from unknown and readback failure',async()=>{
 const {content:ignored,...base}=savePayload
 const payload={...base,action:'delete_update',expectedRepoId:10,issueNumber:12,commentId:91,expectedBody:'Original update',expectedUpdatedAt:'2026-11-30T00:00:00Z'}
 const invoke=(mock,body=payload)=>createVentureConfigHandler({fetcher:mock.fetcher,publication:true}).fetch(http.post('/api/repo-feed',body))
 for(const options of [{editAuthor:8},{deleteReadbackFailure:true},{delete404:true},{deleteUnknown:true}]){
  const mock=mockFetcher({protected:false,...options}),response=await invoke(mock),body=await response.json()
  assert.equal(response.status,200,JSON.stringify(body));checkWrites(mock,[['DELETE',BASE+'/issues/comments/91']])
  if(options.delete404||options.deleteUnknown){assert.equal(body.state,'partial_failure');assert.equal(body.outcomeUnknown,true)}
  else{assert.deepEqual(body,{state:'deleted',deletion:{actorId:7,repositoryId:10,issueNumber:12,commentId:91,url:'https://github.com/'+OWNER+'/'+REPO+'/issues/12#issuecomment-91',readback:!options.deleteReadbackFailure}})}
 }
 for(const [options,change] of [[{editIssue:13},{}],[{unlocked:true},{}],[{closed:true},{}],[{userPermissions:{admin:false}},{}],[{appPermissions:{issues:'read',contents:'write'}},{}],[{},{expectedRepoId:11}],[{},{expectedBody:'stale'}],[{},{actorId:8}],[{},{confirmed:false}],[{},{issueNumber:1}]]){
  const mock=mockFetcher({protected:false,...options}),response=await invoke(mock,{...payload,...change}),body=await response.json()
  assert.ok(response.status>=400,JSON.stringify(body));assert.equal(body.outcomeUnknown,false);assert.deepEqual(writes(mock.calls),[])
 }
 const content=Array.from({length:9},(_,i)=>'![图](https://cdn.example.test/'+i+'.png)').join('\n')
 const pub=mockFetcher({protected:false}),publish=await invoke(pub,{...base,action:'publish_update',issueNumber:12,content});assert.equal((await publish.json()).state,'published')
 const edit=mockFetcher({protected:false}),edited=await invoke(edit,{...base,action:'edit_update',issueNumber:12,commentId:91,expectedBody:'Original update',expectedUpdatedAt:payload.expectedUpdatedAt,content});assert.equal((await edited.json()).state,'edited')
})
