import { browserRequest,record,requestFailure,requestStatus,requestState,readRateLimitDetails,type RequestFailure,type RequestFn } from '../../shared/src/browser-http'
import { createTopicPageApi } from '../../topic-page/src/service'
import { createParticipationApi,parseReceipt,definitiveRejection,type ParticipationReceipt } from '../../topic-page/src/participation-service'
import { parseCreationReceipt,type CreationActor,type CreationReceipt } from './domain.mjs'
import type { TopicCreationRoute } from '../../repo-issues/src/target.mjs'
export type ActivityIntent={owner:string;repo:string;expectedTopic:string;sourceId:number;sourceHead:string;actorId:number;expectedLogin:string;name:string;description:string;initializeInteraction?:true}
export type ActivityCreated={repository:CreationReceipt;association:{state:'ready';names:string[];proof:string}|{state:'not_ready';failure?:RequestFailure}}
const proofValue=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=10000
const keys=(p:Record<string,unknown>,fields:string[])=>Object.keys(p).length===fields.length&&Object.keys(p).every(k=>fields.includes(k))
const unknown=()=>requestFailure('操作结果待确认，请核查原项目',502,{outcomeUnknown:true})
export function creationFailureText(error:unknown):string{
  const message=error instanceof Error?error.message:'操作未完成'
  if(requestStatus(error)!==429)return message
  const detail=error as RequestFailure,numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,12}$/.test(v)
  const seconds=Math.max(numeric(detail.retryAfter)?Number(detail.retryAfter):0,
    numeric(detail.rateLimitReset)?Math.ceil(Number(detail.rateLimitReset)-Date.now()/1000):0)
  return message+(seconds>0?' 请至少等待 '+seconds+' 秒后手动重试。':' 当前请求受限，请稍后手动重试。')
}
/** Session invalidation requires an explicit, status-consistent identity rejection. */
export function activitySessionInvalidated(error:unknown):boolean{
  if(!(error instanceof Error)||!('outcomeUnknown' in error)||error.outcomeUnknown!==false)return false
  const state=requestState(error),status=requestStatus(error)
  return state==='actor_changed'&&status===403||state==='unauthenticated'&&status===401||
    (state==='account_installation_required'||state==='account_installation_suspended')&&status===403||
    state==='account_installation_unknown'&&[401,403].includes(status)
}
function previewFailure(response:Response,p:Record<string,unknown>|null){
  const trusted=definitiveRejection(p,response.status)
  const message=trusted&&typeof p?.error==='string'?p.error:
    response.status===429?'GitHub 请求已限流。':response.status===422?'活动配置或登记条件无效，请联系活动管理者。':
    response.status===401?'请重新登录 GitHub。':response.status===403?'无法核实活动参与权限，请检查账号和 APP 授权。':'活动创建预检响应无效。'
  return requestFailure(message,response.status,{state:trusted&&typeof p?.state==='string'?p.state:response.status===429?'rate_limited':undefined,
    outcomeUnknown:false,...readRateLimitDetails(response)})
}
function associationFailure(value:unknown):RequestFailure|undefined{
  const reason=record(value)
  if(!reason||typeof reason.status!=='number'||Object.keys(reason).some(k=>!['state','error','outcomeUnknown','status','actionUrl','retryAfter','rateLimitReset'].includes(k)))return
  const {status,retryAfter,rateLimitReset,...body}=reason
  if(!definitiveRejection(body,status))return
  const numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,12}$/.test(v)
  return requestFailure(body.error as string,status,{state:body.state as string,outcomeUnknown:false,
    ...(status===429&&numeric(retryAfter)?{retryAfter}:{}),...(status===429&&numeric(rateLimitReset)?{rateLimitReset}:{})})
}
export function createActivityCreationApi(request:RequestFn=browserRequest){
  const topicApi=createTopicPageApi(request),participation=createParticipationApi(request)
  async function post(action:string,intent:ActivityIntent,signal:AbortSignal,extra:object={},status=200){
    let response:Response,p:Record<string,unknown>|null
    const write=action!=='preview_create_topic'
    try{
      response=await request('/api/topic-projects',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},body:JSON.stringify({action,...intent,...extra})})
    }catch{throw write?unknown():requestFailure('活动创建预检网络请求未完成',502)}
    if(!write)signal.throwIfAborted()
    try{p=record(await response.json())}
    catch{
      if(write)throw unknown()
      signal.throwIfAborted()
      if(!response.ok)throw previewFailure(response,null)
      throw requestFailure('活动创建预检响应无效',502)
    }
    if(!write)signal.throwIfAborted()
    if(!response.ok){
      if(!write)throw previewFailure(response,p)
      const creationReject=action==='create_topic_repository'&&p&&keys(p,['state','error','outcomeUnknown'])&&
        p.outcomeUnknown===false&&typeof p.error==='string'&&p.error.trim()&&
        ((p.state==='name_conflict'||p.state==='validation')&&response.status===422||p.state==='preflight_failed'&&[502,503].includes(response.status))
      if(creationReject||definitiveRejection(p,response.status))
        throw requestFailure(typeof p?.error==='string'?p.error:'活动创建条件无法确认',response.status,{state:typeof p?.state==='string'?p.state:undefined,outcomeUnknown:false,...readRateLimitDetails(response)})
      throw unknown()
    }
    if(response.status!==status||!p)throw write?unknown():requestFailure('活动创建预检响应无效',502)
    return p
  }
  return Object.freeze({
    snapshot(route:TopicCreationRoute,signal:AbortSignal){return topicApi.getSnapshot({owner:route.owner,repo:route.repo},signal,true)},
    binding(route:TopicCreationRoute,actor:number,source:{sourceId:number;sourceHead:string;topic:string},signal:AbortSignal){return participation.myProject!({owner:route.owner,repo:route.repo},actor,source,signal)},
    async preview(intent:ActivityIntent,signal:AbortSignal){
      const p=await post('preview_create_topic',intent,signal)
      if(!keys(p,['state','sourceId','sourceHead','topic','targetName','proof'])||p.state!=='create_ready'||p.sourceId!==intent.sourceId||p.sourceHead!==intent.sourceHead||
        p.topic!==intent.expectedTopic||p.targetName!==(intent.expectedLogin+'/'+intent.name).toLowerCase()||!proofValue(p.proof))throw Error('活动创建预检响应无效')
      return p.proof
    },
    async create(intent:ActivityIntent,proof:string,signal:AbortSignal):Promise<ActivityCreated>{
      const p=await post('create_topic_repository',intent,signal,{proof,confirmed:true},201)
      const actor:CreationActor={id:intent.actorId,login:intent.expectedLogin}
      const repository=parseCreationReceipt(p.repository,actor,intent.name)
      if(!keys(p,['state','repository','association'])||p.state!=='created'||!repository||repository.id===intent.sourceId)throw unknown()
      // The creation is already proven. Bad/missing association evidence must never undo it or authorize a PUT.
      const a=record(p.association)
      if(a&&keys(a,['state','sourceId','topic','names','proof'])&&a.state==='ready'&&a.sourceId===intent.sourceId&&a.topic===intent.expectedTopic&&
        Array.isArray(a.names)&&a.names.length<=20&&a.names.every(n=>typeof n==='string'&&/^[a-z0-9-]{1,50}$/.test(n))&&new Set(a.names).size===a.names.length&&proofValue(a.proof))
        return {repository,association:{state:'ready',names:a.names as string[],proof:a.proof}}
      const failure=a?.state==='not_ready'&&keys(a,['state','reason'])?associationFailure(a.reason):undefined
      return {repository,association:{state:'not_ready',...(failure?{failure}:{})}}
    },
    async join(intent:ActivityIntent,created:ActivityCreated,signal:AbortSignal):Promise<ParticipationReceipt>{
      if(created.association.state!=='ready')throw requestFailure('尚未取得关联凭证',400,{outcomeUnknown:false})
      const repo=created.repository
      const p=await post('join_created_repository',intent,signal,{proof:created.association.proof,confirmed:true,targetId:repo.id})
      try{
        const result=parseReceipt(p,{id:repo.id,owner:repo.owner.login,repo:repo.name,full_name:repo.full_name,html_url:repo.html_url},['associated','already_associated'])
        if(result.sourceId!==intent.sourceId||result.topic!==intent.expectedTopic||!created.association.names.every(n=>result.names.includes(n)))throw Error()
        return result
      }catch{throw unknown()}
    }
  })
}
