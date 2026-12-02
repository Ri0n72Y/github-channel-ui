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
  return new Request('https://labour.test'+root+'?'+new URLSearchParams({view,...source,...fields}),
    {headers:cookie?{cookie}:{}})
}
function setup({whitelist=false,listed=true,projects,initial=['existing','alpha'],items,personalStatus=200,grant='write'}={}){
  const state={names:[...initial],grant,personalStatus,actor:account,target:project,installation:17,mode:'ok',puts:[],listed}
  const calls=[]
  const fixture=topicReadFixture({config:'topic: labourchain\nwhitelist: '+whitelist+'\n',
    projects:projects??(whitelist?{'registered.yml':'repository: member/project\n'}:{}),
    intercept:async(u,init)=>{
      const method=init.method||'GET',auth=init.headers?.Authorization,path=u.pathname
      calls.push({path,method,auth,search:u.search})
      if(path==='/repos/sample/repo')return json({id:50,private:false,full_name:'sample/repo',default_branch:'main'})
      if(path==='/user'){assert.equal(auth,'Bearer user-token');return json(state.actor)}
      if(path==='/users/member/installation'){
        http.assertApp(auth)
        return state.personalStatus===200?json({id:17,account,suspended_at:null,permissions:{administration:state.grant}}):json({},state.personalStatus)
      }
      if(path==='/user/installations/17/repositories'){
        assert.equal(auth,'Bearer user-token')
        const repositories=state.listed?(items??[state.target]):[]
        return json({total_count:repositories.length,repositories})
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
  [s=>{s.state.names.push('new-topic')},'topics_changed']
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
