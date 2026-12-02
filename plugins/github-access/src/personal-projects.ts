import { readAppSession, type AppSession } from './access'
import { browserRequest, record, requestFailure, responseObject,checkReadRateLimit,noteReadRateLimit,readRateLimitDetails,type RequestFn } from '../../shared/src/browser-http'
import { parseGitHubRepositoryUrl } from '../../repo-issues/src/target.mjs'
import { stableActor } from '../../shared/src/write-check'
export type PersonalProject={id:number;owner:string;repo:string;full_name:string;html_url:string;archived:boolean}
export type PersonalProjectsPage={actorId:number;items:PersonalProject[];page:number;hasNext:boolean;windowExhausted:boolean}
export interface PersonalProjectsApi{
  session(signal:AbortSignal):Promise<AppSession>
  page(actorId:number,page:number,signal:AbortSignal):Promise<PersonalProjectsPage>
}
export type PersonalProjectsFailure=Error&{status:number;state?:string;retryAfter?:string;rateLimitReset?:string}
function parseProject(value:unknown):PersonalProject{
  const p=responseObject(value)
  const target=typeof p.html_url==='string'?parseGitHubRepositoryUrl(p.html_url):null
  if(!target||target.url!==p.html_url||!stableActor(p.id)||p.owner!==target.owner||p.repo!==target.name||
    p.full_name!==target.full_name||typeof p.archived!=='boolean'||Object.keys(p).some(k=>!['id','owner','repo','full_name','html_url','archived'].includes(k)))
    throw requestFailure('项目身份无法确认',502,{state:'identity_unverified'})
  return {id:p.id,owner:target.owner,repo:target.name,full_name:target.full_name,html_url:target.url,archived:p.archived}
}
export function createPersonalProjectsApi(request:RequestFn=browserRequest):PersonalProjectsApi{
  return Object.freeze<PersonalProjectsApi>({
    session:signal=>readAppSession(signal,request),
    async page(actorId,page,signal){
      if(!stableActor(actorId)||!Number.isInteger(page)||page<1||page>5)throw requestFailure('个人项目请求参数无效',400)
      const scope='personal-projects:'+actorId
      checkReadRateLimit(request,scope,signal)
      const response=await request('/api/repos?'+new URLSearchParams({view:'personal_projects',actorId:String(actorId),page:String(page)}),{signal,credentials:'same-origin',cache:'no-store'})
      signal.throwIfAborted()
      if(response.status===429)noteReadRateLimit(request,scope,{status:429,...readRateLimitDetails(response)})
      let value:unknown;try{value=await response.json()}catch{signal.throwIfAborted();throw requestFailure('个人项目响应无效',response.ok?502:response.status,readRateLimitDetails(response))}
      signal.throwIfAborted()
      if(response.status!==200){
        const p=record(value),retry=response.headers.get('retry-after'),reset=response.headers.get('x-ratelimit-reset')
        throw Object.assign(requestFailure(typeof p?.error==='string'?p.error:'暂时无法读取个人项目',response.status,{state:typeof p?.state==='string'?p.state:undefined}),
          {...(response.status===429&&retry&&/^\d{1,12}$/.test(retry)?{retryAfter:retry}:{}),...(response.status===429&&reset&&/^\d{1,12}$/.test(reset)?{rateLimitReset:reset}:{})})
      }
      const p=responseObject(value)
      if(p.state!=='personal_projects'||p.actorId!==actorId||p.page!==page||!Array.isArray(p.items)||p.items.length>100||
        typeof p.hasNext!=='boolean'||typeof p.windowExhausted!=='boolean'||p.hasNext&&page===5||p.windowExhausted&&page!==5||
        Object.keys(p).some(k=>!['state','actorId','items','page','hasNext','windowExhausted'].includes(k)))throw requestFailure('个人项目响应无法确认',502,{state:'identity_unverified'})
      let items:PersonalProject[];try{items=p.items.map(parseProject)}catch{throw requestFailure('项目身份无法确认',502,{state:'identity_unverified'})}
      if(new Set(items.map(x=>x.id)).size!==items.length||new Set(items.map(x=>x.owner.toLowerCase())).size>1)throw requestFailure('个人项目身份无法确认',502,{state:'identity_unverified'})
      return {actorId,items,page,hasNext:p.hasNext,windowExhausted:p.windowExhausted}
    }
  })
}
export const personalProjectsApi=createPersonalProjectsApi()
