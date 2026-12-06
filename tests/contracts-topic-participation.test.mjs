import { productionRequest } from './helpers/production-request.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTopicProjectsEndpoint } from '../api/_topic-projects.mjs'
import { createTopicParticipationEndpoint } from '../plugins/topic-page/server/_topic-participation.mjs'
import { createTopicSourceStore } from '../plugins/topic-page/server/_topic-source.mjs'
import { githubHttpFixture } from './helpers/github-http.mjs'
import { topicReadFixture, json } from './helpers/topic-read-fixture.mjs'
const http=githubHttpFixture('https://labour.test','user-token')
const root='/api/topic-projects',source={owner:'sample',repo:'repo',actorId:42}
const chosen={targetOwner:'member',targetRepo:'project',targetId:77}
const account={id:42,login:'member',type:'User'}
const project={id:77,owner:account,name:'project',full_name:'member/project',private:false,archived:false,disabled:false,permissions:{admin:true}}
function getRequest(view,fields={},loggedIn=true){
  const cookie=http.post(root,{}, {loggedIn}).headers.get('cookie')
  return productionRequest('https://labour.test'+root+'?'+new URLSearchParams({view,...source,...fields}),
    {headers:cookie?{cookie}:{}})
}
function setup({whitelist=false,listed=true,projects,initial=['existing','alpha'],items,personalStatus=200,grant='write',config}={}){
  const state={names:[...initial],grant,issuesGrant:'write',contentsGrant:'write',personalStatus,actor:account,target:project,installation:17,mode:'ok',puts:[],creates:[],createMode:'ok',listed,otherBinding:false}
  const calls=[]
  const fixture=topicReadFixture({config:config??'topic: labourchain\nwhitelist: '+whitelist+'\n',
    projects:projects??(whitelist?{'registered.yml':'repository: member/project\n'}:{}),
    intercept:async(u,init)=>{
      const method=init.method||'GET',auth=init.headers?.Authorization,path=u.pathname
      calls.push({path,method,auth,search:u.search})
      if(path==='/repos/sample/repo')return state.mode==='source-rate'?json({},429,{'Retry-After':'17'}):json({id:50,private:false,full_name:'sample/repo',default_branch:'main'})
      if(u.hostname==='raw.githubusercontent.com'&&path.endsWith('/topics.config.yaml')&&state.mode==='raw-rate')return new Response('not json',{status:429,headers:{'Retry-After':'19'}})
      if(path==='/user'){assert.equal(auth,'Bearer user-token');return json(state.actor)}
      if(path==='/users/member/installation'){
        http.assertApp(auth)
        return state.personalStatus===200?json({id:17,account,suspended_at:null,permissions:{administration:state.grant,issues:state.issuesGrant,contents:state.contentsGrant}}):json({},state.personalStatus,state.personalStatus===429?{'Retry-After':'21'}:{})
      }
      if(path==='/user/repos'&&method==='POST'){
        assert.equal(auth,'Bearer user-token')
        state.creates.push(JSON.parse(init.body))
        if(state.createMode==='conflict')return json({errors:[{field:'name',code:'already_exists'}]},422)
        if(state.createMode==='unknown')throw Error('controlled create transport loss')
        if(state.createMode==='bad201')return json({id:77},201)
        if(state.createMode==='revoked')state.grant='read'
        if(state.createMode==='post-create-actor')state.actor={...account,id:43,login:'other'}
        if(state.createMode==='post-create-installation')state.personalStatus=404
        if(state.createMode==='post-create-rate')state.mode='raw-rate'
        if(state.createMode==='rate')return json({},429,{'Retry-After':'23'})
        return json({...project,html_url:'https://github.com/member/project',visibility:'public',has_issues:true,default_branch:'develop'},201)
      }
      if(path==='/user/installations/17/repositories'){
        assert.equal(auth,'Bearer user-token')
        const page=Number(u.searchParams.get('page'))
        if(state.listed&&typeof items==='function')return json(items(page))
        const repositories=state.listed?(items??[{...state.target,html_url:'https://github.com/'+state.target.full_name,topics:state.names},...(state.otherBinding?[{...project,id:78,name:'other',full_name:'member/other',html_url:'https://github.com/member/other',topics:['labourchain']}]:[])]):[]
        return json({total_count:repositories.length,repositories:repositories.slice((page-1)*100,page*100)})
      }
      if(path==='/repos/member/project')return json(state.target)
      if(path==='/repos/member/project/installation'){
        http.assertApp(auth);return json({id:state.installation,account,suspended_at:null})
      }
      if(path==='/repos/member/project/topics'){
        if(method==='PUT'){
          assert.equal(auth,'Bearer user-token')
          const body=JSON.parse(init.body)
          state.puts.push(body)
          if(state.mode==='forbidden')return json({message:'denied'},403)
          if(state.mode==='rate')return json({message:'limited'},429,{'retry-after':'5'})
          state.names=body.names
          if(state.mode==='network')throw Error('controlled connection loss')
          if(state.mode==='bad200')return json({names:['labourchain']})
          if(state.mode==='readback')return json(body)
          return json(body)
        }
        if(state.mode==='readback'&&state.puts.length)return json({message:'controlled failure'},503)
        return json({names:state.names})
      }
    }
  })
  const handler=createTopicProjectsEndpoint({fetcher:fixture.fetcher})
  const preview=(change={})=>handler.fetch(getRequest('participation_preview',{...chosen,...change}))
  const post=(proof,change={},options={})=>handler.fetch(http.post(root,{action:'join_topic',...source,...chosen,proof,confirmed:true,...change},options))
  const check=(change={})=>handler.fetch(getRequest('participation_check',{...chosen,sourceId:50,expectedTopic:'labourchain',...change}))
  return {state,calls,handler,preview,post,check,fixture}
}
test('participation candidates are bounded personal public admin repositories; public reads never probe the actor',async()=>{
 const bad=[{...project,id:78,private:true},{...project,id:79,owner:{id:99,login:'member',type:'User'}},
   {...project,id:80,owner:{...account,type:'Organization'}},{...project,id:81,archived:true},{...project,id:82,permissions:{admin:false}},
   {...project,id:83,disabled:true},{...project,id:50,name:'repo',full_name:'member/repo'}]
 const s=setup({items:[project,...bad]})
 const publicPage=await s.handler.fetch(new Request('https://labour.test'+root+'?owner=sample&repo=repo'))
 assert.equal(publicPage.status,200)
 assert.ok(s.calls.every(c=>!c.auth&&!c.path.startsWith('/user')))
 const anonymous=await s.handler.fetch(getRequest('participation_candidates',{page:1},false))
 assert.equal(anonymous.status,401)
 const result=await s.handler.fetch(getRequest('participation_candidates',{page:1}))
 assert.equal(result.status,200,await result.clone().text())
 assert.deepEqual((await result.json()).items.map(x=>x.id),[77])
 assert.equal(s.calls.filter(c=>c.path.endsWith('/topics')).length,0)
 assert.equal((await s.handler.fetch(getRequest('participation_candidates',{page:6}))).status,400)
 assert.deepEqual(s.state.puts,[])
})

test('my project uses complete authorized topics, never Search or per-repository reads',async()=>{
 const candidate=(id,topics)=>({...project,id,name:'project-'+id,full_name:'member/project-'+id,html_url:'https://github.com/member/project-'+id,created_at:id===78?'2026-12-02T00:00:00Z':'2026-12-01T00:00:00Z',topics})
 const first=candidate(77,['existing','labourchain']),other=candidate(78,['different'])
 const filler=Array.from({length:100},(_,i)=>candidate(1000+i,[]))
 for(const [items,match,pages,chosenId=77] of [
  [[first,other],'unique',1],[[other],'none',1],[[first,{...other,topics:['labourchain']}],'unique',1,78],
  [[{...other,topics:['labourchain']},first],'unique',1,78],
  [[first,{...other,topics:['labourchain'],created_at:undefined}],'unconfirmed',1],
  [[first,{...other,topics:undefined}],'unconfirmed',1],[[first,{...other,topics:['bad topic']}],'unconfirmed',1],
  [[first,{...other,topics:['a','a']}],'unconfirmed',1],[[first,{...other,html_url:'https://evil.test/member/project-78'}],'unconfirmed',1],
  [[first,{...other,private:true,topics:undefined}],'unique',1],
  [[...filler,first],'unique',2],[[...filler,{...first,id:1000}],'unconfirmed',2],
  [[...Array.from({length:499},(_,i)=>candidate(3000+i,[])),first],'unique',5],
  [[...filler,...Array.from({length:401},(_,i)=>candidate(2000+i,[]))],'unconfirmed',1],
  [page=>({total_count:page===1?101:102,repositories:page===1?filler:[first,other]}),'unconfirmed',2],
  [[first,{...other,full_name:first.full_name,name:first.name,html_url:first.html_url}],'unconfirmed',1]
 ]){
  const s=setup({items,grant:'read'})
  const meta=await s.handler.fetch(new Request('https://labour.test'+root+'?owner=sample&repo=repo'))
  assert.equal(meta.status,200)
  const store=createTopicSourceStore({fetcher:s.fixture.fetcher})
  const snapshot=await store.snapshot('sample','repo',false,'user-token')
  const handler=createTopicParticipationEndpoint({fetcher:s.fixture.fetcher,store})
  s.calls.length=0
  const fields={sourceId:50,sourceHead:snapshot.headSha,expectedTopic:'labourchain'}
  const result=await handler.fetch(getRequest('participation_my_project',fields))
  assert.equal(result.status,200,await result.clone().text())
  const body=await result.json();assert.equal(body.match,match)
  assert.equal(body.actorId,42);assert.equal(body.sourceId,50);assert.equal(body.sourceHead,snapshot.headSha);assert.equal(body.topic,'labourchain')
  assert.deepEqual(body.target,match==='unique'?{id:chosenId,owner:'member',repo:'project-'+chosenId,full_name:'member/project-'+chosenId,html_url:'https://github.com/member/project-'+chosenId}:undefined)
  assert.equal(s.calls.filter(c=>c.path==='/user/installations/17/repositories').length,pages)
  assert.ok(s.calls.every(c=>c.method==='GET'&&!c.path.startsWith('/repos/')&&!c.path.startsWith('/search/')))
  assert.deepEqual(s.state.puts,[])
  const before=s.calls.length
  assert.equal((await handler.fetch(getRequest('participation_my_project',fields,false))).status,401)
  assert.equal(s.calls.length,before)
  assert.equal((await handler.fetch(getRequest('participation_my_project',{...fields,expectedTopic:'wrong'}))).status,409)
  assert.equal(s.calls.filter(c=>c.path==='/user/installations/17/repositories').length,pages)
 }
})

test('missing actual administration grant and stale actor fail before listing or writing',async()=>{
 for(const variant of [{grant:'read'},{personalStatus:404}]){
  const s=setup(variant)
  const response=await s.handler.fetch(getRequest('participation_candidates',{page:1}))
  assert.equal(response.status,403)
  assert.equal((await response.json()).outcomeUnknown,false)
  assert.ok(!s.calls.some(c=>c.path.includes('/repositories')||c.path.startsWith('/repos/')))
  assert.deepEqual(s.state.puts,[])
 }
 const stale=setup()
 const result=await stale.preview({actorId:99});assert.equal(result.status,403)
 assert.equal((await result.json()).state,'actor_changed')
 assert.deepEqual(stale.calls.map(c=>c.path),['/user'])
})
test('preview binds source actor target and complete Topics; explicit confirmation uses one UAT PUT and verified readback',async()=>{
 const s=setup()
 const preview=await s.preview();assert.equal(preview.status,200,await preview.clone().text())
 const value=await preview.json();assert.equal(value.state,'ready');assert.equal(value.sourceId,50);assert.deepEqual(value.names,['existing','alpha'])
 assert.deepEqual(s.state.puts,[])
 for(const change of [{actorId:43},{targetId:78},{repo:'other'},{confirmed:false},{names:['evil']}]) {
  const denied=await s.post(value.proof,change);assert.ok(denied.status>=400,JSON.stringify(change));assert.deepEqual(s.state.puts,[])
 }
 assert.equal((await s.post(value.proof,{}, {requestOrigin:'https://evil.test'})).status,403)
 const joined=await s.post(value.proof);assert.equal(joined.status,200,await joined.clone().text())
 assert.equal((await joined.json()).state,'associated')
 assert.deepEqual(s.state.puts,[{names:['existing','alpha','labourchain']}])
 const again=await s.post(value.proof);assert.equal(again.status,200)
 assert.equal((await again.json()).state,'already_associated')
 assert.equal(s.state.puts.length,1)
})
test('grant revocation, target mismatch, changed Topics and expired proof never write',async()=>{
 for(const [change,expected] of [
  [s=>{s.state.grant='read'},'administration_required'],
  [s=>{s.state.listed=false},'target_ineligible'],
  [s=>{s.state.installation=99},'target_ineligible'],
  [s=>{s.state.names.push('new-topic')},'topics_changed'],
  [s=>{s.state.otherBinding=true},'already_participating']
 ]){
  const s=setup();const preview=await s.preview();assert.equal(preview.status,200,await preview.clone().text())
  const {proof}=await preview.json();change(s)
  const result=await s.post(proof);assert.equal((await result.json()).state,expected)
  assert.deepEqual(s.state.puts,[])
 }
 const s=setup(),proof=(await (await s.preview()).json()).proof
 const store=createTopicSourceStore({fetcher:s.fixture.fetcher})
 const expired=createTopicParticipationEndpoint({fetcher:s.fixture.fetcher,store,clock:()=>Date.now()+11*60*1000})
 const result=await expired.fetch(http.post(root,{action:'join_topic',...source,...chosen,proof,confirmed:true}))
 assert.equal((await result.json()).state,'invalid_proof');assert.deepEqual(s.state.puts,[])
})
test('whitelist rejects unregistered new association but permits verified already-associated reads; full set is not trimmed',async()=>{
 const denied=setup({whitelist:true,projects:{'other.yml':'repository: member/other\n'}})
 assert.equal((await (await denied.preview()).json()).state,'not_registered');assert.deepEqual(denied.state.puts,[])
 denied.state.names.push('labourchain')
 const already=await (await denied.preview()).json();assert.equal(already.state,'already_associated');assert.equal(already.registered,false)
 const full=setup({initial:Array.from({length:20},(_,i)=>'topic-'+i)})
 assert.equal((await (await full.preview()).json()).state,'topic_limit')
 const malformed=setup({initial:['existing','existing']})
 assert.equal((await (await malformed.preview()).json()).state,'topics_unverified')
 for(const s of [denied,full,malformed])assert.deepEqual(s.state.puts,[])
})
test('unknown PUT and invalid readback are not confirmed; exact same actor can check public original after installation removal',async()=>{
 for(const mode of ['network','bad200','readback','forbidden','rate']){
  const s=setup(),preview=await s.preview();assert.equal(preview.status,200,await preview.clone().text())
  const {proof}=await preview.json();s.state.mode=mode
  const result=await s.post(proof),body=await result.json()
  assert.equal(body.outcomeUnknown,!['forbidden','rate'].includes(mode))
  assert.equal(s.state.puts.length,1)
  s.state.mode='ok';s.state.personalStatus=404
  const before=s.calls.length
  const read=await s.check();assert.equal(read.status,200,await read.clone().text())
  assert.equal((await read.json()).state,['forbidden','rate'].includes(mode)?'not_found':'already_associated')
  assert.ok(s.calls.slice(before).every(c=>c.method==='GET'&&!c.path.includes('/installation')))
  assert.equal(s.state.puts.length,1)
  const wrong=await s.check({actorId:43});assert.equal(wrong.status,403)
  assert.equal((await s.check({sourceId:51})).status,409)
 }
})

const createIntent={...source,expectedTopic:'labourchain',sourceId:50,sourceHead:'b'.repeat(40),expectedLogin:'member',name:'project',description:'A project'}
const createReferer='https://labour.test/repository-create?topic=labourchain&sourceOwner=sample&sourceRepo=repo'
function activityPost(s,action,extra={},referer=createReferer){
 const req=http.post(root,{action,...createIntent,...extra})
 const headers=new Headers(req.headers);if(referer!==null)headers.set('referer',referer)
 return s.handler.fetch(new Request(req,{headers}))
}
async function activityPreview(s){
 const res=await activityPost(s,'preview_create_topic');assert.equal(res.status,200,await res.clone().text())
 const p=await res.json();assert.equal(p.state,'create_ready');assert.equal(p.sourceId,50);assert.equal(p.topic,'labourchain')
 return p.proof
}
test('activity create uses exact referer, current source, personal grant and proof before any creation or Topic write',async()=>{
 for(const [opts,change,referer,status] of [
  [{grant:'read'},{},createReferer,403],
  [{whitelist:true,projects:{'other.yml':'repository: member/other\n'}},{},createReferer,403],
  [{},{actorId:99},createReferer,403],
  [{},{sourceHead:'a'.repeat(40)},createReferer,409],
  [{},{name:'..'},createReferer,400],
  [{},{},null,403],
  [{},{},createReferer+'&extra=1',403],
  [{},{},'https://labour.test/topic/sample/repo',403]
 ]){
  const s=setup(opts),res=await activityPost(s,'preview_create_topic',change,referer)
  assert.equal(res.status,status,await res.clone().text());assert.deepEqual(s.state.creates,[]);assert.deepEqual(s.state.puts,[])
 }
 const failures=[
  [{config:'topic: invalid_topic\n'},'ok',422,/活动配置/],
  [{whitelist:true,projects:{'bad.yml':'unknown: value\n'}},'ok',422,/活动登记名单/],
  [{},'source-rate',429,/GitHub API 已限流/,'17'],
  [{},'raw-rate',429,/Raw CDN 已限流/,'19'],
  [{personalStatus:429},'ok',429,/账号或安装核验已限流/,'21']
 ]
 for(const [options,mode,status,message,retry] of failures){
  const failed=setup(options);failed.state.mode=mode
  const response=await activityPost(failed,'preview_create_topic'),body=await response.json()
  assert.equal(response.status,status);assert.match(body.error,message);assert.equal(body.outcomeUnknown,false)
  if(retry)assert.equal(response.headers.get('Retry-After'),retry)
  assert.deepEqual(failed.state.creates,[]);assert.deepEqual(failed.state.puts,[])
 }
 const existing=setup();existing.state.otherBinding=true
 const denied=await activityPost(existing,'preview_create_topic');assert.equal((await denied.json()).state,'already_participating');assert.deepEqual(existing.state.creates,[])
 const s=setup(),proof=await activityPreview(s)
 s.state.otherBinding=true;const blocked=await activityPost(s,'create_topic_repository',{proof,confirmed:true});assert.equal((await blocked.json()).state,'already_participating');assert.deepEqual(s.state.creates,[]);s.state.otherBinding=false
 for(const change of [{description:'changed'},{name:'other'},{actorId:43},{confirmed:false},{proof:'tampered'}]){
  const res=await activityPost(s,'create_topic_repository',{proof,confirmed:true,...change});assert.ok(res.status>=400,JSON.stringify(change))
  assert.deepEqual(s.state.creates,[]);assert.deepEqual(s.state.puts,[])
 }
 s.state.grant='read'
 assert.equal((await activityPost(s,'create_topic_repository',{proof,confirmed:true})).status,403)
 assert.deepEqual(s.state.creates,[])
})
test('activity default interaction requires existing grants only before creation and binds the consent proof',async()=>{
 for(const key of ['issuesGrant','contentsGrant']){
  const s=setup();s.state[key]='read'
  const denied=await activityPost(s,'preview_create_topic',{initializeInteraction:true});assert.equal(denied.status,403);assert.equal((await denied.json()).state,'initialization_grant_required');assert.deepEqual(s.state.creates,[])
  s.state[key]='write'
  const preview=await activityPost(s,'preview_create_topic',{initializeInteraction:true});assert.equal(preview.status,200);const {proof}=await preview.json()
  s.state[key]='read'
  assert.equal((await activityPost(s,'create_topic_repository',{initializeInteraction:true,proof,confirmed:true})).status,403)
  assert.deepEqual(s.state.creates,[])
  s.state[key]='write'
  assert.equal((await activityPost(s,'create_topic_repository',{proof,confirmed:true})).status,403,'new proof cannot be downgraded')
  const created=await activityPost(s,'create_topic_repository',{initializeInteraction:true,proof,confirmed:true});assert.equal(created.status,201,await created.clone().text())
  const body=await created.json();s.state[key]='read'
  const joined=await activityPost(s,'join_created_repository',{initializeInteraction:true,proof:body.association.proof,targetId:77,confirmed:true})
  assert.equal(joined.status,200,await joined.clone().text());assert.equal(s.state.creates.length,1);assert.equal(s.state.puts.length,1)
 }
})
test('activity creation real 201 and stable target proof precede independent full Topics PUT with readback',async()=>{
 const s=setup(),proof=await activityPreview(s)
 const created=await activityPost(s,'create_topic_repository',{proof,confirmed:true});assert.equal(created.status,201,await created.clone().text())
 const body=await created.json();assert.equal(body.state,'created');assert.equal(body.repository.id,77);assert.equal(body.repository.default_branch,'develop')
 assert.equal(body.association.state,'ready');assert.deepEqual(body.association.names,['existing','alpha'])
 assert.deepEqual(s.state.creates,[{name:'project',description:'A project',private:false,auto_init:true,has_issues:true}]);assert.deepEqual(s.state.puts,[])
 const association={proof:body.association.proof,confirmed:true,targetId:77}
 assert.equal((await activityPost(s,'join_created_repository',{...association,targetId:78})).status,403)
 assert.equal((await activityPost(s,'join_created_repository',{...association,proof})).status,403)
 assert.deepEqual(s.state.puts,[])
 const result=await activityPost(s,'join_created_repository',association);assert.equal(result.status,200,await result.clone().text())
 assert.equal((await result.json()).state,'associated')
 assert.deepEqual(s.state.puts,[{names:['existing','alpha','labourchain']}])
 assert.equal(s.state.creates.length,1)
})
test('activity creation rejection, unknown 201 or post-create grant revocation never authorize Topic write',async()=>{
 for(const [mode,status,state] of [['conflict',422,'name_conflict'],['unknown',502,'unknown'],['bad201',502,'unknown'],['revoked',201,'created'],['post-create-rate',201,'created'],['post-create-actor',201,'created'],['post-create-installation',201,'created'],['rate',429,'rate_limited']]){
  const s=setup(),proof=await activityPreview(s);s.state.createMode=mode
  const result=await activityPost(s,'create_topic_repository',{proof,confirmed:true});assert.equal(result.status,status,await result.clone().text())
  const data=await result.json();assert.equal(data.state,state);assert.equal(s.state.creates.length,1);assert.deepEqual(s.state.puts,[])
  if(status===201){
   assert.equal(data.repository.id,77);assert.equal(data.association.state,'not_ready')
   const [reasonState,message]=({
    revoked:['administration_required',/暂不支持为项目添加主题/],
    'post-create-rate':['rate_limited',/Raw CDN 已限流/],
    'post-create-actor':['actor_changed',/账号已变化/],
    'post-create-installation':['account_installation_required',/安装 APP/]
   })[mode]
   assert.equal(data.association.reason.state,reasonState);assert.match(data.association.reason.error,message)
   assert.equal(data.association.reason.outcomeUnknown,false);assert.equal(data.association.reason.status,mode==='post-create-rate'?429:403)
   assert.equal(data.association.proof,undefined)
   if(mode==='post-create-rate'){assert.equal(data.association.reason.retryAfter,'19');assert.equal(result.headers.get('Retry-After'),'19')}
  }
  else{assert.equal(data.outcomeUnknown,!['conflict','rate'].includes(mode));assert.equal(data.association,undefined);if(mode==='rate')assert.equal(result.headers.get('Retry-After'),'23')}
 }
})
test('activity association independently rejects changed Topics or grant and preserves unknown outcome on lost response',async()=>{
 for(const [mode,expected] of [['topics','topics_changed'],['grant','administration_required'],['other-binding','already_participating'],['network','unknown']]){
  const s=setup(),proof=await activityPreview(s)
  const created=await activityPost(s,'create_topic_repository',{proof,confirmed:true});assert.equal(created.status,201,await created.clone().text())
  const data=await created.json();assert.equal(data.association.state,'ready')
  if(mode==='topics')s.state.names.push('different')
  if(mode==='grant')s.state.grant='read'
  if(mode==='other-binding')s.state.otherBinding=true
  if(mode==='network')s.state.mode='network'
  const res=await activityPost(s,'join_created_repository',{proof:data.association.proof,confirmed:true,targetId:77}),body=await res.json()
  assert.equal(body.state,expected);assert.equal(body.outcomeUnknown,mode==='network');assert.equal(s.state.puts.length,mode==='network'?1:0);assert.equal(s.state.creates.length,1)
 }
})
