import {createActivityCreationApi} from './activity-creation-service'
import {createRepoConfigApi} from '../../repo-config/src/service'
import {readSessionPayload,parseAppSession,type AccountInstallationState} from '../../github-access/src/access'
import {browserRequest,readResponse,record,requestFailure,readRateLimitDetails,type RequestFn} from '../../shared/src/browser-http'
import {validCreationActor,creationPath,validDescription,parseCreationReceipt,type CreationActor,type CreationReceipt} from './domain.mjs'
export type CreationUser=CreationActor&{avatarUrl:string|null;installation:AccountInstallationState;actionUrl?:string}
// Only the creation endpoint's explicit, consistent rejection contract can release a pending write.
const rejectionStatus:Readonly<Record<string,readonly number[]>>=Object.freeze({
  account_installation_required:[403],account_installation_suspended:[403],account_installation_unknown:[401,403,429,502,503],rejected:[400,401,403,405,413,415],actor_changed:[403],name_conflict:[422],
  validation:[422],rate_limited:[429],preflight_failed:[502,503],
})
function unknownCreation(){return requestFailure('仓库创建结果尚未确认，请先在 GitHub 核查。',502,{outcomeUnknown:true})}
export function definitiveCreationRejection(error:unknown):boolean{
  return error instanceof Error&&'outcomeUnknown' in error&&error.outcomeUnknown===false
}

export function createRepositoryCreateApi(request:RequestFn=browserRequest){
  async function getSession(signal:AbortSignal):Promise<CreationUser|null>{
    const body=record(await readSessionPayload(signal,request))
    if(body?.authenticated===false)return null
    const user=record(body?.user)
    const avatar=user?.avatarUrl
    if(body?.authenticated!==true||!validCreationActor(user))throw Error('当前 GitHub 账号无法核验')
    let avatarUrl:string|null=null
    if(typeof avatar==='string'){
      try{const u=new URL(avatar);if(u.protocol==='https:'&&u.hostname==='avatars.githubusercontent.com'&&!u.username&&!u.password&&!u.port)avatarUrl=u.href}catch{}
    }
    const app=parseAppSession(body)
    return {id:user.id,login:user.login,avatarUrl,installation:app.installation,...(app.actionUrl?{actionUrl:app.actionUrl}:{})}
  }
  async function create(actor:CreationActor,name:string,description:string,signal:AbortSignal):Promise<CreationReceipt>{
    if(!validCreationActor(actor)||!creationPath(actor.login,name)||!validDescription(description))
      throw requestFailure('仓库创建参数无效',400,{state:'rejected',outcomeUnknown:false})
    let response:Response,data:Record<string,unknown>|null
    try{
      response=await request('/api/repos',{method:'POST',signal,credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
        body:JSON.stringify({actorId:actor.id,expectedLogin:actor.login,name,description,confirmed:true})})
      data=record(await response.json())
    }catch{throw unknownCreation()}
    if(!response.ok){
      const state=data?.state
      if(data?.outcomeUnknown===false&&typeof state==='string'&&Object.hasOwn(rejectionStatus,state)&&
        rejectionStatus[state].includes(response.status)&&typeof data.error==='string'&&data.error.trim()&&
        Object.keys(data).every(key=>['error','state','outcomeUnknown'].includes(key)))
        throw requestFailure(data.error,response.status,{state,outcomeUnknown:false,...readRateLimitDetails(response)})
      throw unknownCreation()
    }
    const receipt=parseCreationReceipt(data?.repository,actor,name)
    if(response.status!==201||data?.state!=='created'||!receipt||
      Object.keys(data).some(key=>!['state','repository'].includes(key)))throw unknownCreation()
    return receipt
  }
  async function check(owner:string,name:string,signal:AbortSignal):Promise<boolean>{
    if(!creationPath(owner,name))throw Error('仓库参数无效')
    const {body}=await readResponse(request,'/api/repos?'+new URLSearchParams({owner,repo:name}),signal)
    const data=record(body),target=record(data?.repository)
    if(data?.state==='connected'){
      if(typeof target?.full_name!=='string'||target.full_name.toLowerCase()!==(owner+'/'+name).toLowerCase())throw Error('仓库核查响应不匹配')
      return true
    }
    if(!['repository_unavailable','installation_suspended','needs_installation','needs_repository_authorization'].includes(String(data?.state)))throw Error('仓库核查响应无法确认')
    return false
  }
  const config=createRepoConfigApi(request)
  return Object.freeze({getSession,create,check,activity:createActivityCreationApi(request),interaction:{get:config.get,initialize:config.initialize}})
}
export type RepositoryCreateApi=ReturnType<typeof createRepositoryCreateApi>
export const repositoryCreateApi=createRepositoryCreateApi()
