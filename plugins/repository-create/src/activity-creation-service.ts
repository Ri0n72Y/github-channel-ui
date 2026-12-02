import { browserRequest,record,responseObject,requestFailure,type RequestFn } from '../../shared/src/browser-http'
import { createTopicPageApi } from '../../topic-page/src/service'
import { parseReceipt,definitiveRejection,type ParticipationReceipt } from '../../topic-page/src/participation-service'
import { parseCreationReceipt,type CreationActor,type CreationReceipt } from './domain.mjs'
import type { TopicCreationRoute } from '../../repo-issues/src/target.mjs'
export type ActivityIntent={owner:string;repo:string;expectedTopic:string;sourceId:number;sourceHead:string;actorId:number;expectedLogin:string;name:string;description:string}
export type ActivityCreated={repository:CreationReceipt;association:{state:'ready';names:string[];proof:string}|{state:'not_ready'}}
const proofValue=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=10000
const keys=(p:Record<string,unknown>,fields:string[])=>Object.keys(p).length===fields.length&&Object.keys(p).every(k=>fields.includes(k))
const unknown=()=>requestFailure('操作结果待确认，请核查原项目',502,{outcomeUnknown:true})
export function createActivityCreationApi(request:RequestFn=browserRequest){
  const topicApi=createTopicPageApi(request)
  async function post(action:string,intent:ActivityIntent,signal:AbortSignal,extra:object={},status=200){
    let response:Response,p:Record<string,unknown>|null
    const write=action!=='preview_create_topic'
    try{
      response=await request('/api/topic-projects',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},body:JSON.stringify({action,...intent,...extra})})
      p=record(await response.json())
    }catch{throw write?unknown():requestFailure('无法核验活动创建条件',502)}
    if(!response.ok){
      const creationReject=action==='create_topic_repository'&&p&&keys(p,['state','error','outcomeUnknown'])&&
        p.outcomeUnknown===false&&typeof p.error==='string'&&p.error.trim()&&
        ((p.state==='name_conflict'||p.state==='validation')&&response.status===422||p.state==='preflight_failed'&&[502,503].includes(response.status))
      if(!write||creationReject||definitiveRejection(p,response.status))
        throw requestFailure(typeof p?.error==='string'?p.error:'活动创建条件无法确认',response.status,{state:typeof p?.state==='string'?p.state:undefined,outcomeUnknown:false})
      throw unknown()
    }
    if(response.status!==status||!p)throw write?unknown():requestFailure('活动创建预检响应无效',502)
    return p
  }
  return Object.freeze({
    snapshot(route:TopicCreationRoute,signal:AbortSignal){return topicApi.getSnapshot({owner:route.owner,repo:route.repo},signal,true)},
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
      return {repository,association:{state:'not_ready'}}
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
