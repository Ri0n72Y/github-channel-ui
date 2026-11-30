import {readSessionPayload} from '../../github-access/src/access'
import {browserRequest,readResponse,record,requestFailure,type RequestFn} from '../../shared/src/browser-http'
import {validCreationActor,creationPath,validDescription,parseCreationReceipt,type CreationActor,type CreationReceipt} from './domain.mjs'
export type CreationUser=CreationActor&{avatarUrl:string|null}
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
    return {id:user.id,login:user.login,avatarUrl}
  }
  async function create(actor:CreationActor,name:string,description:string,signal:AbortSignal):Promise<CreationReceipt>{
    if(!validCreationActor(actor)||!creationPath(actor.login,name)||!validDescription(description))throw requestFailure('仓库创建参数无效',400)
    const {body,response}=await readResponse(request,'/api/repos',signal,{method:'POST',
      headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
      body:JSON.stringify({actorId:actor.id,expectedLogin:actor.login,name,description,confirmed:true})})
    const data=record(body),receipt=parseCreationReceipt(data?.repository,actor,name)
    if(response.status!==201||data?.state!=='created'||!receipt)throw requestFailure('仓库创建结果尚未确认，请先在 GitHub 核查。',502,{outcomeUnknown:true})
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
  return Object.freeze({getSession,create,check})
}
export type RepositoryCreateApi=ReturnType<typeof createRepositoryCreateApi>
export const repositoryCreateApi=createRepositoryCreateApi()
