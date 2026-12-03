import test from 'node:test'
import assert from 'node:assert/strict'
import {readProjectState,requireProjectReady,readVentureSource,readVentureUpdates} from '../plugins/repo-home/server/_venture-source.mjs'
import {readAuthorizationHeaders} from '../plugins/github-access/server/_issue-access.mjs'
import {createIssuesHandler} from '../plugins/repo-issues/server/issues.mjs'
const owner='sample',repo='repo',base='/repos/sample/repo',head='a'.repeat(40),sha='b'.repeat(40)
const metadata={full_name:'sample/repo',private:false,default_branch:'develop'}
const configText='version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [ideas]\n'
const file=text=>({type:'file',path:'venture.config.yaml',encoding:'base64',content:Buffer.from(text).toString('base64'),size:Buffer.byteLength(text),sha})
const url='https://github.com/sample/repo/issues/12',api='https://api.github.com'+base
const issue={id:99,number:12,repository_url:api,html_url:url,state:'open',locked:true,labels:[],comments:2,updated_at:'2026-11-30T00:00:00Z'}
const comment=(id,created,updated=created)=>({id,body:'update '+id,user:{login:'sample',id:42,avatar_url:id===2?'https://avatars.githubusercontent.com/u/42?v=4':'https://invalid.test/avatar.png'},created_at:created,updated_at:updated,
 issue_url:api+'/issues/12',html_url:url+'#issuecomment-'+id})
function fixture({config=file(configText),current=issue,pages=[[comment(1,'2026-11-01T00:00:00Z','2026-11-29T00:00:00Z')],[comment(2,'2026-11-02T00:00:00Z')]],nextLast=false}={}){
 const calls=[]
 const access={anonymous:true,owner,repo}
 const read=async(a,path,missing=false)=>{
  assert.equal(a,access);readAuthorizationHeaders(a,path);calls.push(path)
  if(path===base)return {data:metadata}
  if(path===base+'/branches/develop')return {data:{name:'develop',commit:{sha:head}}}
  if(path===base+'/contents/venture.config.yaml?ref='+head){assert.equal(missing,true);return config===null?null:{data:config}}
  if(path===base+'/issues/12'){assert.equal(missing,true);return current===null?null:{data:current}}
  const match=/\/issues\/12\/comments\?per_page=100&page=(\d+)$/.exec(path)
  assert.ok(match,'unexpected read: '+path)
  const i=Number(match[1])-1
  return {data:pages[i],link:i+1<pages.length||nextLast?'<https://api.github.com/next>; rel="next"':''}
 }
 return {access,read,calls}
}
test('Venture source uses actual default branch HEAD, fixed file allowlist and never reads legacy config',async()=>{
 const f=fixture(),s=await readVentureSource(f.access,owner,repo,f)
 assert.equal(s.state,'ready');assert.equal(s.branch,'develop');assert.equal(s.headSha,head)
 assert.deepEqual(s.namespaces,{channel:['channel:ideas']})
 assert.deepEqual(f.calls,[base,base+'/branches/develop',base+'/contents/venture.config.yaml?ref='+head])
 const banner='https://cdn.example.test/render?width=1200#banner'
 const imageFixture=fixture({config:file(configText+'cover: '+banner+'\n')})
 const imageSource=await readVentureSource(imageFixture.access,owner,repo,imageFixture)
 assert.equal(imageSource.state,'ready');assert.deepEqual(imageFixture.calls,f.calls)
 for(const path of [base+'/contents/other.yaml?ref='+head,base+'/contents/venture.config.yaml?ref='+head+'&ref=main','/repos/other/repo/contents/venture.config.yaml?ref='+head])
  assert.throws(()=>readAuthorizationHeaders(f.access,path))
 for(const config of [null,{...file(configText),path:'other.yaml'},{...file(configText),size:999},file('bad')]){
  const f=fixture({config});const source=await readVentureSource(f.access,owner,repo,f)
  assert.equal(source.state,config===null?'config_missing':'invalid_config')
  const updates=await readVentureUpdates(f.access,owner,repo,source,f)
  assert.deepEqual(updates.items,[]);assert.equal(f.calls.length,3)
 }
})
test('Venture reads only locked source comments, complete pages and created-time ordering',async()=>{
 const f=fixture(),s=await readVentureSource(f.access,owner,repo,f)
 const result=await readVentureUpdates(f.access,owner,repo,s,f)
 assert.equal(result.state,'ready');assert.deepEqual(result.items.map(x=>x.id),[2,1]);assert.equal(result.items[0].authorAvatarUrl,'https://avatars.githubusercontent.com/u/42?v=4');assert.equal(result.items[1].authorAvatarUrl,undefined)
 assert.deepEqual(f.calls.slice(3),[base+'/issues/12',base+'/issues/12/comments?per_page=100&page=1',base+'/issues/12/comments?per_page=100&page=2',base+'/issues/12'])
})
test('Venture does not present unlocked, missing, PR, cross-repo or partial source as an official timeline',async()=>{
 for(const [current,state] of [[null,'source_invalid'],[{...issue,locked:false},'source_unlocked'],
  [{...issue,pull_request:{}},'source_invalid'],[{...issue,repository_url:'https://api.github.com/repos/other/repo'},'source_invalid']]){
  const f=fixture({current}),s=await readVentureSource(f.access,owner,repo,f)
  const result=await readVentureUpdates(f.access,owner,repo,s,f)
  assert.equal(result.state,state);assert.deepEqual(result.items,[]);assert.equal(f.calls.length,4)
 }
 const f=fixture(),s=await readVentureSource(f.access,owner,repo,f)
 assert.equal((await readVentureUpdates(f.access,owner,repo,s,{...f,maxPages:1})).state,'snapshot_incomplete')
 const mismatch=fixture({current:{...issue,comments:3}}),source=await readVentureSource(mismatch.access,owner,repo,mismatch)
 assert.equal((await readVentureUpdates(mismatch.access,owner,repo,source,mismatch)).state,'snapshot_incomplete')
})
test('Venture closed source keeps history; duplicate or mismatched comments fail closed',async()=>{
 const f=fixture({current:{...issue,state:'closed'}}),s=await readVentureSource(f.access,owner,repo,f)
 assert.equal((await readVentureUpdates(f.access,owner,repo,s,f)).state,'closed')
 for(const pages of [[[comment(1,'2026-11-01T00:00:00Z')],[comment(1,'2026-11-01T00:00:00Z')]],
  [[{...comment(1,'2026-11-01T00:00:00Z'),issue_url:api+'/issues/13'}]]]){
  const f=fixture({pages}),s=await readVentureSource(f.access,owner,repo,f)
  await assert.rejects(readVentureUpdates(f.access,owner,repo,s,f),/运营评论/)
 }
})

test('project readiness reads only effective configuration and locked source metadata',async()=>{
 for(const [options,state,count] of [
   [{config:null},'config_missing',3],
   [{config:file('version: 2\nkind: profile\ndisplay-name: Profile\n')},'profile_only',3],
   [{config:file('bad')},'invalid_config',3],
   [{current:null},'source_invalid',4],
   [{current:{...issue,locked:false}},'source_unlocked',4],
   [{current:{...issue,pull_request:{}}},'source_invalid',4],
   [{current:{...issue,repository_url:'https://api.github.com/repos/elsewhere/repo'}},'source_invalid',4],
   [{current:{...issue,state:'closed'}},'ready',4],
   [{},'ready',4]
 ]){
   const f=fixture(options)
   const project=await readProjectState(f.access,owner,repo,f)
   assert.equal(project.state,state)
   assert.equal(f.calls.length,count)
   assert.ok(f.calls.every(path=>!path.includes('/comments')))
   if(state!=='ready')await assert.rejects(requireProjectReady(f.access,owner,repo,f),e=>e.status===409&&e.state==='project_unavailable')
 }
})
test('ordinary issue list does not fetch discussions before readiness and excludes operations source',async()=>{
 for(const options of [{config:null},{config:file('version: 2\nkind: profile\ndisplay-name: Profile\n')},{current:{...issue,locked:false}},{}]){
   const f=fixture(options);let reads=0
   const handler=createIssuesHandler({readAccess:async()=>f.access,projectRead:f.read,githubGet:async()=>{
     reads++
     return {link:'',data:[{number:12,title:'Operations',comments:2,html_url:url},{number:13,title:'Discussion',comments:0,html_url:'https://github.com/sample/repo/issues/13'}]}
   }})
   const response=await handler.fetch(new Request('https://labourchain.test/api/issues?owner=sample&repo=repo'))
   if(Object.keys(options).length){assert.equal(response.status,409);assert.equal(reads,0)}
   else{assert.equal(response.status,200);assert.equal(reads,1);assert.deepEqual((await response.json()).issues.map(x=>x.number),[13])}
 }
})
