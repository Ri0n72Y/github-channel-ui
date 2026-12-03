import { Service, type Context } from '@deepseek-ai/cordis'
import { repoIssuesApi, type Repo, type Issue, type RepoIssuesApi,
  type RepoLookupError } from './api'
import { repoAccessReason } from '../../github-access/src/access'
import { requestStatus,requestState,parseReadFailureDetails,record,type ReadFailureDetails } from '../../shared/src/browser-http'
import { parseGitHubRepositoryUrl } from './target.mjs'
export type { Repo, Issue } from './api'

export interface RepoIssueState {
  readonly repos:readonly Repo[]; readonly selected:string; readonly issues:readonly Issue[];
  readonly loading:boolean;readonly error:string;readonly errorDetails?:ReadFailureDetails & {state?:string}
  readonly availability:string;readonly actionUrl:string|null;readonly targetUrl:string
}
export interface RepoIssueStore {
  readonly api:Readonly<RepoIssuesApi>
  readonly readyRead?:boolean
  readonly getSnapshot:()=>RepoIssueState
  readonly subscribe:(listener:()=>void)=>(()=>void)
  readonly connect:(url:string,resetPrevious?:boolean)=>Promise<void>
  readonly select:(fullName:string)=>Promise<void>
  readonly refresh:()=>Promise<void>
  readonly cancel:()=>void
  readonly dispose:()=>void
}
/** @summary No global repo enumeration: the user supplies an exact GitHub URL per connection. */
export function createRepoIssuesStore(api:Readonly<RepoIssuesApi>=repoIssuesApi,readyRead=api===repoIssuesApi):Readonly<RepoIssueStore>{
  const listeners=new Set<()=>void>()
  let snapshot:RepoIssueState=Object.freeze({repos:Object.freeze([]),selected:'',
    issues:Object.freeze([]),loading:false,error:'',errorDetails:undefined,availability:'target_required',
    actionUrl:null,targetUrl:''})
  let revision=0
  let controller:AbortController|null=null
  function getSnapshot(){return snapshot}
  function subscribe(listener:()=>void){
    listeners.add(listener)
    return ()=>{listeners.delete(listener)}
  }
  function publish(next:RepoIssueState){
    snapshot=Object.freeze({...next,
      repos:Object.freeze([...next.repos]),issues:Object.freeze([...next.issues])})
    listeners.forEach(listener=>listener())
  }
  function begin(){
    controller?.abort()
    controller=new AbortController()
    return {revision:++revision,signal:controller.signal}
  }
  function current(request:{revision:number;signal:AbortSignal}){
    return request.revision===revision&&!request.signal.aborted
  }
  async function connect(url:string,resetPrevious=false){
    const request=begin()
    const target=parseGitHubRepositoryUrl(url)
    if(!target){
      publish({...snapshot,repos:[],selected:'',issues:[],loading:false,
        errorDetails:undefined,error:'请输入完整的 https://github.com/owner/repo 地址',
        availability:'invalid_target',actionUrl:null,targetUrl:''})
      return
    }
    const sameTarget=!resetPrevious&&snapshot.targetUrl.toLowerCase()===target.url.toLowerCase()
    publish({...snapshot,...(sameTarget?{}:{repos:[],selected:'',issues:[]}),loading:true,error:'',errorDetails:undefined,
      availability:'checking',actionUrl:null,targetUrl:target.url})
    try{
      const issues=await (readyRead&&api.getReadyIssues?api.getReadyIssues:api.getIssues)(target.owner,target.name,request.signal)
      if(!current(request))return
      const repo={owner:target.owner,name:target.name,full_name:target.full_name}
      publish({...snapshot,repos:[repo],selected:repo.full_name,issues,
        loading:false,error:'',availability:issues.repositoryAccess==='installed'?'connected':issues.repositoryAccess==='unconfirmed'?'read_only':'read_unknown',actionUrl:null})
    }catch(error){
      if(!current(request))return
      const issue=error as Partial<RepoLookupError>
      const status=requestStatus(error)
      const retain=issue.state!=='project_unavailable'&&sameTarget&&Boolean(snapshot.selected)&&!repoAccessReason(error)&&
        (status===408||status===429||status>=500)
      publish({...snapshot,...(retain?{}:{repos:[],selected:'',issues:[]}),loading:false,
        errorDetails:{...parseReadFailureDetails(record(error)??{}),status,state:requestState(error)},error:error instanceof Error?error.message:'仓库安装授权核验失败',
        availability:retain?'stale':typeof issue.state==='string'&&(issue.state!=='project_unavailable'||status===409)?issue.state:'verification_error',
        actionUrl:typeof issue.actionUrl==='string'?issue.actionUrl:null})
    }
  }
  async function select(fullName:string){
    const repo=snapshot.repos.find(item=>item.full_name===fullName)
    if(!repo)return
    await connect('https://github.com/'+repo.full_name)
  }
  async function refresh(){
    // Initial root mount must not call /api/repos with an unknown target.
    const target=snapshot.targetUrl
    if(target)await connect(target)
  }
  function cancel(){controller?.abort();revision++}
  function dispose(){
    cancel()
    listeners.clear()
  }
  return Object.freeze({api,readyRead:readyRead&&!!api.getReadyIssues,getSnapshot,subscribe,connect,select,refresh,cancel,dispose})
}
declare module '@deepseek-ai/cordis' {
  interface Context {repoIssues:RepoIssuesService}
}
/** @summary Cordis owns lifecycle; the scoped API remains an immutable plain object. */
export class RepoIssuesService extends Service {
  readonly store=createRepoIssuesStore()
  constructor(ctx:Context){
    super(ctx,'repoIssues')
    ctx.effect(()=>()=>this.store.dispose())
  }
}
