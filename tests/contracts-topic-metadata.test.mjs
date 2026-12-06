import test from 'node:test'
import {createHash} from 'node:crypto'
import {githubHttpFixture} from './helpers/github-http.mjs'
import {productionRequest} from './helpers/production-request.mjs'
import assert from 'node:assert/strict'
import { createTopicPageEndpoint } from '../api/_topic-page.mjs'
import { topicReadFixture, HEAD } from './helpers/topic-read-fixture.mjs'
import { createTopicProjectsEndpoint } from '../api/_topic-projects.mjs'

const respond = (code,body,headers={})=>Response.json(body,{status:code,headers})
function fixture(options={}){
  const errors=[]
  const m=topicReadFixture({privateRepo:options.private===true,config:options.config||'topic: labourchain\nwhitelist: true\n',
    search:()=>options.rateLimit?respond(403,{}, {'x-ratelimit-remaining':'0'}):{
      total_count:options.totalCount??1200,incomplete_results:false,
      items:[{id:42,full_name:'Member/Project',name:'Project',owner:{login:'Member'},
        html_url:'https://github.com/Member/Project',private:false}]}})
  return {...m,errors,projectFileCalls:()=>m.calls.filter(c=>c.host==='raw.githubusercontent.com'&&c.path.includes('/projects/')).length,
    logger:{error:(...args)=>errors.push(args)}}
}
const url = endpoint => 'https://example.test/api/' + endpoint + '?owner=sample&repo=repo'

test('#31 read-only metadata endpoint logs failed whitelist file without leaking headers', async () => {
  const m = fixture()
  const response = await createTopicPageEndpoint({
    fetcher: m.fetcher, logger: m.logger,
  }).fetch(new Request(url('topic-page')))
  assert.equal(response.status, 200)
  const value = await response.json()
  assert.deepEqual(value.allowedRepositories, ['member/project'])
  assert.equal(value.coverUrl, null)
  assert.equal(m.projectFileCalls(), 2)
  assert.equal(m.errors.length, 1)
  assert.ok(m.errors[0].join(' ').includes('projects/broken.yml'))
  assert.ok(!m.errors[0].join(' ').includes('Bearer'))
  assert.ok(m.calls.every(call => !call.auth), 'public GitHub fetch must not expose OAuth')
  assert.equal(m.calls.some(call => call.path.includes('/issues')), false)
  const cover='https://cdn.example.test/render?width=1200#banner'
  const withCover=fixture({config:'topic: labourchain\nwhitelist: true\ncover: '+cover+'\nfull-description: false\n'})
  const configured=await createTopicPageEndpoint({fetcher:withCover.fetcher,logger:withCover.logger}).fetch(new Request(url('topic-page')))
  assert.equal(configured.status,200)
  const result=await configured.json()
  assert.equal(result.coverUrl,cover);assert.equal(result.config.cover,cover);assert.equal(result.config.fullDescription,false)
  assert.deepEqual(withCover.calls.map(c=>[c.host,c.path]),m.calls.map(c=>[c.host,c.path]))
})

test('private source repository cannot expose Topic metadata',async()=>{
  const privateRepo=fixture({private:true})
  const invalid=await createTopicPageEndpoint({fetcher:privateRepo.fetcher}).fetch(new Request(url('topic-page')))
  assert.equal(invalid.status,404)
  // A complete root tree proving absence permits the activity; a listed blob
  // whose raw GET fails must still propagate that actual error.
  const missing=topicReadFixture({readme:null,projects:null})
  const result=await createTopicPageEndpoint({fetcher:missing.fetcher}).fetch(new Request(url('topic-page')))
  assert.equal(result.status,200);assert.equal((await result.json()).readme,'')
  assert.equal(missing.calls.some(c=>c.path.endsWith('/README.md')),false)
  for(const status of [403,404,503]){
    const failed=topicReadFixture({intercept:u=>u.hostname==='raw.githubusercontent.com'&&u.pathname.endsWith('/README.md')?new Response('',{status}):undefined})
    const response=await createTopicPageEndpoint({fetcher:failed.fetcher}).fetch(new Request(url('topic-page')))
    assert.equal(response.status,status===503?502:status)
  }
})

test('#31 Topic API POST is rejected and source target validation occurs before GitHub', async () => {
  const m = fixture()
  const p = createTopicPageEndpoint({ fetcher: m.fetcher })
  const get = createTopicProjectsEndpoint({ fetcher: m.fetcher })
  assert.equal((await p.fetch(new Request(url('topic-page'), { method: 'POST' }))).status, 405)
  assert.equal((await get.fetch(new Request(url('topic-projects'), { method: 'POST' }))).status, 405)
  const invalidUrl = new URL(url('topic-page'))
  invalidUrl.searchParams.set('repo', '../../evil')
  assert.equal((await p.fetch(new Request(invalidUrl))).status, 400)
  assert.equal(m.calls.length, 0)
})


test('#69 Topic Search forwards only original trusted GitHub image metadata', async () => {
  const fixtureData = fixture()
  const endpoint = createTopicProjectsEndpoint({
    fetcher: (url, init) => new URL(url).pathname === '/search/repositories'
      ? respond(200, { total_count: 1, items: [{
        id:42, full_name: 'member/project', name: 'project',
        html_url: 'https://github.com/member/project', private: false,
        owner: { login: 'member', avatar_url: 'https://avatars.githubusercontent.com/u/42?v=4' },
        open_graph_image_url: 'https://repository-images.githubusercontent.com/42/cover.png',
      }] }) : fixtureData.fetcher(url, init),
  })
  const response = await endpoint.fetch(new Request(url('topic-projects') + '&page=1'))
  assert.equal(response.status, 200)
  const item = (await response.json()).items[0]
  assert.equal(item.owner_avatar_url, 'https://avatars.githubusercontent.com/u/42?v=4')
  assert.equal(item.cover_url, 'https://repository-images.githubusercontent.com/42/cover.png')

  const rejected = createTopicProjectsEndpoint({
    fetcher: (url, init) => new URL(url).pathname === '/search/repositories'
      ? respond(200, { total_count: 1, items: [{
        id:42, full_name: 'member/project', name: 'project',
        html_url: 'https://github.com/member/project', private: false,
        owner: { login: 'member', avatar_url: 'https://evil.invalid/avatar.png' },
        open_graph_image_url: 'javascript:alert(1)',
      }] }) : fixtureData.fetcher(url, init),
  })
  const denied = (await (await rejected.fetch(new Request(url('topic-projects') + '&page=1'))).json()).items[0]
  assert.equal(Object.hasOwn(denied, 'cover_url'), false)
  assert.equal(Object.hasOwn(denied, 'owner_avatar_url'), false)
})


test('project Cover is a bounded public default-HEAD projection, not a readiness read or Social preview write',async()=>{
  const http=githubHttpFixture('https://example.test','cover-user-token',{manual:true})
  const head='a'.repeat(40),treeSha='b'.repeat(40),base='/repos/member/project',path='/api/topic-projects?view=cover&owner=member&repo=project&repositoryId=42'
  const url='https://cdn.example.test/project.webp'
  const project={id:42,private:false,full_name:'member/project',default_branch:'develop'}
  const file=(text)=>{const bytes=Buffer.from(text);return {path:'venture.config.yaml',type:'file',encoding:'base64',size:bytes.length,sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),content:bytes.toString('base64')}}
  async function run({text='version: 2\nkind: profile\ndisplay-name: Project\ncover: '+url+'\n',loggedIn=false,metadata=project,treePatch={},entryPatch={},fileStatus=200,latePrivate=false,expectedStatus=200,expectedCover=url,expectedReads}={}){
    const calls=[],data=text===null?null:file(text)
    const endpoint=createTopicProjectsEndpoint({fetcher:async(address,init)=>{
      const u=new URL(address);calls.push(u.pathname)
      assert.equal(u.origin,'https://api.github.com');assert.equal(init.method??'GET','GET')
      assert.equal(init.headers.Authorization,loggedIn?'Bearer cover-user-token':undefined)
      if(u.pathname===base)return respond(200,latePrivate&&calls.length>1?{...project,private:true}:metadata)
      if(u.pathname===base+'/branches/develop')return respond(200,{name:'develop',commit:{sha:head,commit:{tree:{sha:treeSha}}}})
      if(u.pathname===base+'/git/trees/'+treeSha)return respond(200,{sha:treeSha,truncated:false,tree:data?[{path:data.path,type:'blob',mode:'100644',sha:data.sha,size:data.size,...entryPatch}]:[],...treePatch})
      if(u.pathname===base+'/contents/venture.config.yaml'){assert.equal(u.searchParams.get('ref'),head);return respond(fileStatus,data,fileStatus===429?{'Retry-After':'60'}:{})}
      throw Error('Unexpected '+address)
    }})
    const cookie=loggedIn?http.post(path,{}).headers.get('cookie'):null
    const response=await endpoint.fetch(productionRequest('https://example.test'+path,{headers:cookie?{cookie}:{}}))
    assert.equal(response.status,expectedStatus,await response.clone().text())
    if(expectedStatus===200)assert.deepEqual(await response.json(),{repositoryId:42,full_name:'member/project',cover_url:expectedCover})
    if(expectedStatus===429)assert.equal(response.headers.get('Retry-After'),'60')
    assert.equal(calls.length,expectedReads)
  }
  http.activate()
  try{
    await run({expectedReads:4})
    await run({loggedIn:true,expectedReads:5})
    await run({text:null,expectedCover:null,expectedReads:3})
    await run({text:'version: 1\nupdates: 12\nteam: []\ncover: '+url+'\n',expectedCover:null,expectedReads:4})
    await run({metadata:{...project,private:true},loggedIn:true,expectedStatus:404,expectedReads:1})
    await run({metadata:{...project,id:43},expectedStatus:404,expectedReads:1})
    await run({loggedIn:true,latePrivate:true,expectedStatus:404,expectedReads:5})
    await run({treePatch:{truncated:true},expectedStatus:502,expectedReads:3})
    await run({entryPatch:{mode:'120000'},expectedStatus:422,expectedReads:3})
    await run({fileStatus:404,expectedStatus:404,expectedReads:4})
    await run({fileStatus:429,expectedStatus:429,expectedReads:4})
    await run({text:'version: 2\nkind: profile\ndisplay-name: Project\ncover: javascript:bad\n',expectedStatus:422,expectedReads:4})
    let calls=0
    const endpoint=createTopicProjectsEndpoint({fetcher:async()=>{calls++;throw Error('unexpected read')}})
    for(const suffix of ['&owner=other','&repositoryId=43','&branch=main','&topic=labourchain']){
      assert.equal((await endpoint.fetch(new Request('https://example.test'+path+suffix))).status,400)
    }
    assert.equal((await endpoint.fetch(new Request('https://example.test'+path,{method:'POST'}))).status,405);assert.equal(calls,0)
  }finally{http.restore()}
})

test('Cover upstream cache coalesces requests and explicit recheck observes deletion or visibility changes',async()=>{
 const head='a'.repeat(40),tree='b'.repeat(40),path='https://example.test/api/topic-projects?view=cover&owner=member&repo=project&repositoryId=42'
 let calls=0,privateNow=false
 const endpoint=createTopicProjectsEndpoint({fetcher:async address=>{
  calls++;const u=new URL(address)
  if(u.pathname==='/repos/member/project')return respond(200,{id:42,private:privateNow,full_name:'member/project',default_branch:'main'})
  if(u.pathname.endsWith('/branches/main'))return respond(200,{name:'main',commit:{sha:head,commit:{tree:{sha:tree}}}})
  if(u.pathname.endsWith('/git/trees/'+tree))return respond(200,{sha:tree,truncated:false,tree:[]})
  throw Error('unexpected '+address)
 }})
 const get=(suffix='')=>endpoint.fetch(new Request(path+suffix))
 const [a,b]=await Promise.all([get(),get()])
 assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(calls,3)
 assert.equal((await get()).status,200);assert.equal(calls,3)
 privateNow=true
 assert.equal((await get('&refresh=1')).status,404);assert.equal(calls,4)
 assert.equal((await get()).status,404);assert.equal(calls,5)
 privateNow=false;assert.equal((await get()).status,200);assert.equal(calls,8)
})


test('Cover partitions overlapping normal and refresh reads by observed version, including late old completion',async()=>{
 const base='/repos/member/project',path='https://example.test/api/topic-projects?view=cover&owner=member&repo=project&repositoryId=42'
 const a='a'.repeat(40),b='b'.repeat(40),ta='c'.repeat(40),tb='d'.repeat(40)
 const oldVersion='2026-12-01T00:00:00Z',newVersion='2026-12-02T00:00:00Z'
 for(const oldRefresh of [false,true]){
  let release,entered,phase='A',calls=0
  const blocked=new Promise(r=>release=r),started=new Promise(r=>entered=r)
  const cover='https://raw.githubusercontent.com/member/project/'+b+'/cover.webp'
  const bytes=Buffer.from('version: 2\nkind: profile\ndisplay-name: Project\ncover: '+cover+'\n')
  const data={path:'venture.config.yaml',type:'file',encoding:'base64',size:bytes.length,sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),content:bytes.toString('base64')}
  const endpoint=createTopicProjectsEndpoint({fetcher:async address=>{
   calls++;const u=new URL(address)
   if(u.pathname===base)return respond(200,{id:42,private:false,full_name:'member/project',default_branch:'main'})
   if(u.pathname===base+'/branches/main')return respond(200,{name:'main',commit:{sha:phase==='A'?a:b,commit:{tree:{sha:phase==='A'?ta:tb}}}})
   if(u.pathname===base+'/git/trees/'+ta){entered();await blocked;return respond(200,{sha:ta,truncated:false,tree:[]})}
   if(u.pathname===base+'/git/trees/'+tb)return respond(200,{sha:tb,truncated:false,tree:[{path:data.path,type:'blob',mode:'100644',sha:data.sha,size:data.size}]})
   if(u.pathname===base+'/contents/venture.config.yaml'){assert.equal(u.searchParams.get('ref'),b);return respond(200,data)}
   throw Error('unexpected '+address)
  }})
  const get=(version,refresh=false)=>endpoint.fetch(new Request(path+'&version='+encodeURIComponent(version)+(refresh?'&refresh=1':'')))
  const old=get(oldVersion,oldRefresh)
  try{
   await started;phase='B'
   const [fresh,joined]=await Promise.all([get(newVersion,true),get(newVersion,true)])
   assert.equal(fresh.status,200);assert.equal(joined.status,200)
   assert.equal((await fresh.json()).cover_url,cover);assert.equal((await joined.json()).cover_url,cover)
   assert.equal(calls,7)
   release();assert.equal((await (await old).json()).cover_url,null)
   assert.equal((await (await get(newVersion)).json()).cover_url,cover);assert.equal(calls,7)
   assert.equal((await get('invalid')).status,400);assert.equal(calls,7)
  }finally{release();await old}
 }
})
