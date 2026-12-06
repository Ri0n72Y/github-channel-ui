import {topicBudget,checkTopicBudget,noteTopicBudget} from './topic-read-budget'
import { readAppSession, officialActionUrl, type AppSession } from '../../github-access/src/access'
import { browserRequest, record, requestFailure, responseObject, checkReadRateLimit,noteReadRateLimit,readRateLimitDetails,type RequestFn } from '../../shared/src/browser-http'
import { stableActor } from '../../shared/src/write-check'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { validTopicRepository } from './domain.mjs'
import type { TopicRoute } from './service'
export type ParticipationProject={id:number;owner:string;repo:string;full_name:string;html_url:string}
export type ParticipationMatch={match:'unique';target:ParticipationProject}|{match:'none'|'unconfirmed'}
export type ParticipationSource={sourceId:number;sourceHead:string;topic:string}
export type ParticipationPage={items:ParticipationProject[];page:number;hasNext:boolean;windowExhausted:boolean}
export type ParticipationReceipt={state:'ready'|'associated'|'already_associated'|'not_found';sourceId:number;topic:string;
  target:ParticipationProject;registered:boolean;names:string[];sourceHead?:string;proof?:string}
export type ParticipationError=Error&{status:number;state?:string;outcomeUnknown?:boolean;actionUrl?:string;retryAfter?:string}
export interface ParticipationApi{
  fixture?:boolean
  session(signal:AbortSignal):Promise<AppSession>
  // Optional for legacy injected fixtures; the production service always supplies this read.
  myProject?(route:TopicRoute,actor:number,source:ParticipationSource,signal:AbortSignal):Promise<ParticipationMatch>
  candidates(route:TopicRoute,actor:number,page:number,signal:AbortSignal):Promise<ParticipationPage>
  preview(route:TopicRoute,actor:number,target:ParticipationProject,signal:AbortSignal):Promise<ParticipationReceipt>
  join(route:TopicRoute,actor:number,preview:ParticipationReceipt,signal:AbortSignal):Promise<ParticipationReceipt>
  check(route:TopicRoute,actor:number,target:ParticipationProject,sourceId:number,topic:string,signal:AbortSignal):Promise<ParticipationReceipt>
}
const endpoint='/api/topic-projects'
const topicName=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9-]{1,50}$/.test(v)
const project=(value:unknown):ParticipationProject=>{
  const p=responseObject(value)
  if(!stableActor(p.id)||typeof p.owner!=='string'||typeof p.repo!=='string'||!validTopicRepository(p.owner,p.repo)||
    typeof p.full_name!=='string'||p.full_name.toLowerCase()!==(p.owner+'/'+p.repo).toLowerCase()||
    p.html_url!=='https://github.com/'+p.full_name)throw Error('项目身份无法确认')
  return {id:p.id,owner:p.owner,repo:p.repo,full_name:p.full_name,html_url:p.html_url}
}
const fields=(p:ParticipationProject)=>({targetOwner:p.owner,targetRepo:p.repo,targetId:String(p.id)})
export function parseReceipt(value:unknown,target:ParticipationProject,states:string[]):ParticipationReceipt{
  const p=responseObject(value),actual=project(p.target)
  if(typeof p.state!=='string'||!states.includes(p.state)||
    Object.keys(p).some(k=>!['state','sourceId','topic','target','registered','names',...(p.state==='ready'?['proof','sourceHead']:[])].includes(k))||!stableActor(p.sourceId)||p.sourceId===actual.id||actual.id!==target.id||
    actual.full_name.toLowerCase()!==target.full_name.toLowerCase()||!topicName(p.topic)||typeof p.registered!=='boolean'||
    !Array.isArray(p.names)||p.names.length>20||!p.names.every(topicName)||new Set(p.names).size!==p.names.length||
    (p.state==='ready'||p.state==='not_found')===p.names.includes(p.topic)||
    (p.state==='ready'||p.state==='associated')&&p.registered!==true||
    p.state==='ready'&&(typeof p.proof!=='string'||!p.proof||typeof p.sourceHead!=='string'||!(/^[a-f0-9]{40}$/i.test(p.sourceHead))))
    throw Error('参与结果无法确认')
  return {state:p.state as ParticipationReceipt['state'],sourceId:p.sourceId,topic:p.topic,target:actual,
    registered:p.registered,names:p.names as string[],...(typeof p.proof==='string'?{proof:p.proof}:{}),...(typeof p.sourceHead==='string'?{sourceHead:p.sourceHead}:{})}
}
// Only explicit, consistent endpoint rejection envelopes prove the write was not accepted.
const rejectedStatuses:Readonly<Record<string,readonly number[]>>=Object.freeze({
  rejected:[400,401,403,404,409,413,415,422,429,502,503],
  unauthenticated:[401],actor_changed:[403],administration_required:[403],initialization_grant_required:[403],
  account_installation_required:[403],account_installation_suspended:[403],
  account_installation_unknown:[401,403,429,502,503],
  target_ineligible:[403],target_authorization_required:[403],
  repository_unavailable:[404],repo_access_required:[403],installation_suspended:[403],
  invalid_proof:[403],source_changed:[409],topics_unverified:[502],
  not_registered:[403],topic_limit:[409],topics_changed:[409],already_participating:[409],participation_conflict:[409],participation_unconfirmed:[409],rate_limited:[429]
})
export function definitiveRejection(p:Record<string,unknown>|null,status:number):boolean{
  if(!p||typeof p.state!=='string'||!Object.hasOwn(rejectedStatuses,p.state)||
    !rejectedStatuses[p.state].includes(status)||p.outcomeUnknown!==false||
    typeof p.error!=='string'||!p.error.trim())return false
  if(p.state==='target_authorization_required'){
    const url=officialActionUrl(p.actionUrl)
    if(!url||!/^https:\/\/github\.com\/settings\/installations\/\d+\/?$/i.test(url))return false
  }
  return Object.keys(p).every(k=>['state','error','outcomeUnknown',...(p.state==='target_authorization_required'?['actionUrl']:[])].includes(k))
}
export function createParticipationApi(request:RequestFn=browserRequest):ParticipationApi{
  async function call(url:string,signal:AbortSignal,body?:object,scope?:string){
    let response:Response,data:unknown
    const write=body!==undefined
    const budget=!write&&scope?topicBudget('participation'):null
    if(budget)checkTopicBudget(request,budget,signal)
    if(!write&&scope)checkReadRateLimit(request,scope,signal)
    try{
      response=await request(url,{signal,credentials:'same-origin',cache:'no-store',...(write?{method:'POST',headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},body:JSON.stringify(body)}:{})})
      if(!write){signal.throwIfAborted();if(scope&&response.status===429){const details={status:429,...readRateLimitDetails(response)};noteReadRateLimit(request,scope,details);if(budget)noteTopicBudget(request,budget,details,'session')}}
      try{data=await response.json()}catch(error){if(!write&&response.status===429)throw requestFailure('GitHub API 已限流',429,{state:'rate_limited',...readRateLimitDetails(response)});throw error}
    }catch(error){if(!write){signal.throwIfAborted();if(error instanceof Error&&'status' in error&&error.status===429)throw error}throw requestFailure(write?'参与结果待确认，请核查原项目':'暂时无法读取参与信息',502,{outcomeUnknown:write})}
    if(!write)signal.throwIfAborted()
    if(!response.ok){
      const p=record(data),actionUrl=officialActionUrl(p?.actionUrl),retryAfter=response.headers.get('retry-after')
      throw Object.assign(requestFailure(typeof p?.error==='string'?p.error:'暂时无法确认参与条件',response.status,
        {state:typeof p?.state==='string'?p.state:undefined,outcomeUnknown:write&&!definitiveRejection(p,response.status)}),
        {...(actionUrl&&p?.state==='target_authorization_required'?{actionUrl}:{}),...(retryAfter&&/^\d{1,12}$/.test(retryAfter)?{retryAfter}:{})})
    }
    if(response.status!==200)throw requestFailure('参与结果无法确认',502,{outcomeUnknown:write})
    return data
  }
  const get=(route:TopicRoute,actor:number,view:string,extra:Record<string,string>,signal:AbortSignal)=>
    call(endpoint+'?'+new URLSearchParams({...route,actorId:String(actor),view,...extra}),signal,undefined,
      JSON.stringify([view,actor,route.owner.toLowerCase(),route.repo.toLowerCase(),extra.targetId??null,extra.sourceId??null]))
  return {
    session:signal=>readAppSession(signal,request),
    async myProject(route,actor,source,signal){
      const p=responseObject(await get(route,actor,'participation_my_project',{sourceId:String(source.sourceId),sourceHead:source.sourceHead,expectedTopic:source.topic},signal))
      if(p.state!=='my_project'||p.actorId!==actor||p.sourceId!==source.sourceId||p.sourceHead!==source.sourceHead||p.topic!==source.topic||
        !['unique','none','multiple','unconfirmed'].includes(String(p.match))||typeof p.match!=='string'||
        Object.keys(p).some(k=>!['state','actorId','sourceId','sourceHead','topic','match',...(p.match==='unique'?['target']:[])].includes(k)))
        throw Error('我的项目响应无法确认')
      if(p.match==='multiple')return {match:'unconfirmed'} // Older deployments did not provide a selected target.
      if(p.match==='none'||p.match==='unconfirmed')return {match:p.match}
      if(p.match!=='unique')throw Error('我的项目响应无法确认')
      const target=project(p.target)
      if(target.id===source.sourceId||target.full_name.toLowerCase()===(route.owner+'/'+route.repo).toLowerCase()||!resourcePath(target.owner,target.repo))throw Error('我的项目身份无法确认')
      return {match:'unique',target}
    },
    async candidates(route,actor,page,signal){
      const p=responseObject(await get(route,actor,'participation_candidates',{page:String(page)},signal))
      if(p.state!=='candidates'||p.page!==page||!Array.isArray(p.items)||p.items.length>100||typeof p.hasNext!=='boolean'||typeof p.windowExhausted!=='boolean'||p.hasNext&&page>=5)
        throw Error('项目列表响应无效')
      return {page,items:p.items.map(project),hasNext:p.hasNext,windowExhausted:p.windowExhausted}
    },
    async preview(route,actor,target,signal){return parseReceipt(await get(route,actor,'participation_preview',fields(target),signal),target,['ready','already_associated'])},
    async join(route,actor,preview,signal){
      const target=preview.target
      const result=await call(endpoint,signal,{...route,actorId:actor,action:'join_topic',targetOwner:target.owner,targetRepo:target.repo,targetId:target.id,proof:preview.proof,confirmed:true})
      try{
        const value=parseReceipt(result,target,['associated','already_associated'])
        if(value.sourceId!==preview.sourceId||value.topic!==preview.topic||!preview.names.every(n=>value.names.includes(n)))throw Error()
        return value
      }catch{throw requestFailure('参与结果待确认，请核查原项目',502,{outcomeUnknown:true})}
    },
    async check(route,actor,target,sourceId,topic,signal){
      const value=parseReceipt(await get(route,actor,'participation_check',{...fields(target),sourceId:String(sourceId),expectedTopic:topic},signal),target,['already_associated','not_found'])
      if(value.sourceId!==sourceId||value.topic!==topic)throw Error('原活动身份无法确认')
      return value
    }
  }
}
