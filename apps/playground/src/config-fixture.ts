import type {ConfigActionResult,ConfigSnapshot,RepoConfigApi} from '../../../plugins/repo-config/src/service'
import {configError} from '../../../plugins/repo-config/src/service'
const CONFIG='version: 1\nupdates: 12\nteam: []\nnamespaces:\n  channel: [wishlist]\n'
const plan={createLabels:[{name:'channel:wishlist'}],removeIssueLabels:[{number:12,labels:['channel:obsolete']}],impact:{definitions:1,issues:1,removals:1},hasChanges:true,requiresConfirmation:true}
export function createRepoConfigFixtureService(query:URLSearchParams,isAuthenticated=()=>true):RepoConfigApi{
 const mode=query.get('configCase')||'changes',branch=query.get('fixtureBranch')||'main'
 let content:string|null=mode==='missing'?null:mode==='invalid'?'version: [':CONFIG
 let labelReady=mode==='no-changes',associationsCleared=mode==='no-changes',issueNumber=12
 const authorized=()=>isAuthenticated()&&mode!=='denied'&&mode!=='unconfirmed'
 const capability=()=>({state:isAuthenticated()?'ready':'unauthenticated',user:isAuthenticated()?{id:42,login:'fixture-operator'}:undefined,
  protectedBranch:mode==='pr',canSaveConfig:authorized(),canInitialize:authorized(),canPublish:authorized(),canCreateLabels:authorized(),canRemoveLabels:authorized()})
 function check(signal:AbortSignal){if(signal.aborted)throw new DOMException('Aborted','AbortError')}
 function write(signal:AbortSignal){check(signal);if(!authorized())throw configError('受控权限拒绝',403,'permission_denied')}
 return {
  async getAppSession(signal){check(signal);const authenticated=isAuthenticated();return {authenticated,actor:authenticated?42:null,installation:authenticated?'installed':'unknown'}},
  async getSessionActor(signal){check(signal);return isAuthenticated()?42:null},
  async getSummary(_owner,_repo,signal){write(signal);return {repositoryAccess:mode==='unconfirmed'?'unconfirmed':'installed',branch,
    modules:{venture:{implemented:true,state:content===null?'config_missing':mode==='invalid'?'invalid_config':'ready'},labourchain:{implemented:false,state:'ready'},topic:{implemented:true,state:'config_missing'}}}},
  async get(_owner,_repo,signal,view):Promise<ConfigSnapshot>{
    write(signal)
    const common={repositoryAccess:mode==='unconfirmed'?'unconfirmed' as const:'installed' as const,branch,headSha:'a'.repeat(40),fileSha:content===null?null:'b'.repeat(40),configText:content,capability:capability()}
    if(content===null)return {...common,state:'config_missing',...(view==='import'&&authorized()?{importPreview:{data:{team:[],namespaces:{channel:['wishlist']}},importId:'c'.repeat(64),source:'main'}}:{})}
    if(mode==='invalid')return {...common,state:'invalid_config'}
    const currentPlan={createLabels:labelReady?[]:plan.createLabels,removeIssueLabels:associationsCleared?[]:plan.removeIssueLabels,impact:{definitions:labelReady?0:1,issues:associationsCleared?0:1,removals:associationsCleared?0:1},hasChanges:!labelReady||!associationsCleared,requiresConfirmation:!associationsCleared}
    return {...common,state:currentPlan.hasChanges?'sync_pending':'ready',config:{state:'ready',namespaces:{channel:['channel:wishlist']}},snapshotId:'c'.repeat(64),plan:currentPlan}
  },
  async save(owner,repo,next,_head,_file,signal):Promise<ConfigActionResult>{
    write(signal)
    if(mode==='pr')return {state:'awaiting_pr_merge',prUrl:'https://github.com/'+owner+'/'+repo+'/pull/88',prNumber:88,branch:'labourchain/venture-fixture',commitSha:'d'.repeat(40)}
    content=next;return {state:'sync_pending',commitSha:'d'.repeat(40),fileSha:'e'.repeat(40)}
  },
  async sync(_owner,_repo,_previewId,confirmed,signal,_context,createOnlyChannel){
    write(signal)
    if(createOnlyChannel){
      if(createOnlyChannel!=='channel:wishlist')throw configError('标签不匹配',409,'stale_preview')
      const createdLabels=labelReady?[]:[createOnlyChannel];labelReady=true
      return {state:'ready',createdLabels,removedAssociations:[]}
    }
    if(!associationsCleared&&!confirmed)throw configError('请先确认清理清单',400,'confirmation_required')
    const createdLabels=labelReady?[]:['channel:wishlist'];labelReady=true
    if(mode==='partial')return {state:'partial_failure',createdLabels,removedAssociations:[],outcomeUnknown:true,error:'受控限流'}
    const removedAssociations=associationsCleared?[]:[{number:12,label:'channel:obsolete'}];associationsCleared=true
    return {state:'ready',createdLabels,removedAssociations}
  },
  async checkInitialization(owner,repo,operation,_importId,signal){
    write(signal);return query.get('initCase')==='not-found'?{state:'operation_not_found',operation,outcomeUnknown:true}:{state:'operation_found',operation,issueNumber,issueUrl:'https://github.com/'+owner+'/'+repo+'/issues/'+issueNumber,outcomeUnknown:true}
  },
  async initialize(owner,repo,operation,_importId,number,signal){
    write(signal);issueNumber=number??12
    const common={operation,issueNumber,issueUrl:'https://github.com/'+owner+'/'+repo+'/issues/'+issueNumber}
    if(query.get('initCase')==='partial'&&!number)return {...common,state:'partial_failure',outcomeUnknown:true,error:'受控锁定失败'}
    content=CONFIG.replace('version: 1','version: 2').replace('updates: 12','updates: '+issueNumber);return {...common,state:'sync_pending',commitSha:'d'.repeat(40)}
  },
  async publish(owner,repo,number,body,signal){
    write(signal)
    if(query.get('publishCase')==='unknown')return {state:'partial_failure',outcomeUnknown:true,error:'受控发布未知'}
    const now=new Date().toISOString()
    return {state:'published',comment:{id:12345,body,createdAt:now,updatedAt:now,author:'fixture-operator',url:'https://github.com/'+owner+'/'+repo+'/issues/'+number+'#issuecomment-12345'}}
  },
 }
}
