import {topicBudget,checkTopicBudget,noteTopicBudget} from './topic-read-budget'
import {readCoverProjection,writeCoverProjection,dropCoverProjection} from './cover-projection-cache'
import {createProfileApi,type ProfileApi} from '../../repo-config/src/profile-service'
import { createParticipationApi, type ParticipationApi } from './participation-service'
import { readSessionStatus, readAppSession,type AppSession } from '../../github-access/src/access'
import {parseGitHubRepositoryUrl} from '../../repo-issues/src/target.mjs'
export type TopicRoute = { owner: string; repo: string }
export type TopicSlugRoute = { topic: string }
export type TopicReadRoute = TopicRoute | TopicSlugRoute
export type TopicRepository = {
  id: number; full_name: string; name: string; owner: string | null;
  description: string; html_url: string; stargazers_count: number;
  language: string | null;
  /** Optional actual Venture Cover or original trusted GitHub Search image. */
  cover_url?: string; fallback_cover_url?:string; owner_avatar_url?: string; pushedAt?:string
}
export type TopicSnapshot = {
  repository: { owner: string; name: string; full_name: string; html_url: string; id?:number }
  readme: string; coverUrl: string | null;
  effectiveBanner?: {state:'configured';source:'topic'|'venture';url:string}|{state:'missing'|'unavailable'};
  config: { topic: string; whitelist: boolean; cover?: string; fullDescription?: boolean } | null;
  configState: 'ready' | 'missing'; configText: string | null;
  configSha: string | null; headSha: string; defaultBranch: string;
  allowedRepositories: readonly string[]
}
export type TopicProjectsPage = {
  page: number; offset: number; perPage: number; totalCount: number;
  hasNext: boolean; nextPage: number | null; nextOffset: number | null;
  windowExhausted: boolean; items: readonly TopicRepository[]
}
export type TopicPageError = Error & { stage?: string; status?: number; retryable?: boolean; observedAt?: string; outcomeUnknown?: boolean }
export type ReportIssue = { title: string; body: string }
export type TopicConfigResult = {
  readonly state: 'committed' | 'pending_pr' | 'unchanged' | 'partial_failure';
  readonly effective: boolean; readonly branch: string;
  readonly prUrl?: string; readonly branchUrl?: string;
  readonly commitSha?: string; readonly error?: string; readonly outcomeUnknown?: boolean
}
export type TopicConfigCapability={target:string;branch:string;headSha:string;fileSha:string|null;mode:'pr'|'commit';canSave:true}
export interface TopicPageApi extends Partial<ProfileApi> {
  readonly reportAvailable: boolean
  readonly participation?:ParticipationApi
  getSnapshot(route: TopicRoute, signal: AbortSignal, refresh?: boolean, display?:boolean): Promise<TopicSnapshot>
  invalidateSource?(route:TopicRoute):void
  getProjects(route: TopicReadRoute, page: number, signal: AbortSignal, offset?: number, head?: string): Promise<TopicProjectsPage>
  getProjectCover?(project:TopicRepository,signal:AbortSignal,refresh?:boolean,authenticated?:boolean,sessionScope?:string):Promise<string|null>
  getSession(signal: AbortSignal): Promise<boolean>
  getSessionActor?(signal:AbortSignal):Promise<AppSession>
  getConfigCapability?(route:TopicRoute,signal:AbortSignal,actorId:number):Promise<TopicConfigCapability>
  getReportTarget(route: TopicRoute, signal: AbortSignal, actorId:number): Promise<string>
  submitReport(route: TopicRoute, report: ReportIssue, proof: string, signal: AbortSignal, actorId:number): Promise<string>
  saveConfig(route: TopicRoute, content: string, headSha: string,
    configSha: string | null, signal: AbortSignal, actorId:number): Promise<TopicConfigResult>
}

import { safeTopicCoverUrl } from './domain.mjs'
import { createTopicReadCache } from './topic-read-cache.mjs'
import { browserRequest, record, requestFailure, responseObject,
  personalInstallationDenied,checkReadRateLimit,noteReadRateLimit,readRateLimitDetails,type RequestFn } from '../../shared/src/browser-http'

function topicError(message:string,status:number,stage='source',
  outcomeUnknown=false):TopicPageError{
  return Object.assign(new Error(message),{status,stage,retryable:!outcomeUnknown,outcomeUnknown})
}
function query(route:TopicReadRoute,page?:number,offset?:number,head?:string){
  return new URLSearchParams(page===undefined?route:{...route,page:String(page),offset:String(offset||0),...(head?{head}:{})}).toString()
}
async function read(request:RequestFn,url:string,signal:AbortSignal,scope?:string):Promise<unknown>{
  const family=scope?.startsWith('topic-source:')?'source':scope?.startsWith('topic-search:')?'search':scope?.startsWith('topic-cover:')?'cover':null
  const budget=family?topicBudget(family):null
  if(budget){try{checkTopicBudget(request,budget,signal)}catch(error){if(error instanceof Error)Object.assign(error,{stage:family==='search'?'topic-search':family==='cover'?'cover':'source'});throw error}}
  else if(scope)checkReadRateLimit(request,scope,signal)
  signal.throwIfAborted()
  const response=await request(url,{cache:'no-store',signal,credentials:'same-origin'})
  signal.throwIfAborted()
  let hints=readRateLimitDetails(response)
  const note=(details:{status:number;retryAfter?:string;rateLimitReset?:string})=>budget?noteTopicBudget(request,budget,details,response.headers.get('X-LC-Topic-Quota-Mode'),response.headers.get('X-LC-Topic-Quota-Resource')):scope?noteReadRateLimit(request,scope,details):undefined
  let body:unknown
  try{body=await response.json()}
  catch{signal.throwIfAborted();if(response.status===429){note({status:429,...hints});throw Object.assign(topicError('GitHub API 已限流',429),hints)};throw topicError('TopicPage API 响应无效',502)}
  signal.throwIfAborted()
  if(!response.ok){
    const result=record(body)
    if(response.status===429){
      const numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,12}$/.test(v)
      const longest=(a:string|undefined,b:unknown)=>numeric(b)&&(!a||Number(b)>Number(a))?b:a
      hints={retryAfter:longest(hints.retryAfter,result?.retryAfter),rateLimitReset:longest(hints.rateLimitReset,result?.rateLimitReset)}
      note({status:429,...hints})
    }
    const error=topicError(typeof result?.error==='string'?result.error:
      'HTTP '+response.status,response.status,
      typeof result?.stage==='string'?result.stage:'source')
    error.retryable=result?.retryable!==false
    throw Object.assign(error,{state:result?.state,...hints})
  }
  return body
}
function required(value:unknown,name:string):string{
  if(typeof value!=='string')throw topicError('Topic 字段无效：'+name,502)
  return value
}
function parseSnapshot(value:unknown,display=false):TopicSnapshot{
  const snapshot=responseObject(value),repo=responseObject(snapshot.repository),
    config=snapshot.config===null?null:responseObject(snapshot.config)
  if(!['ready','missing'].includes(String(snapshot.configState))||
    (config===null)!==(snapshot.configState==='missing')||
    config && (typeof config.whitelist!=='boolean'||config.fullDescription!==undefined&&typeof config.fullDescription!=='boolean')||
    !Array.isArray(snapshot.allowedRepositories)||
    snapshot.allowedRepositories.some(p=>typeof p!=='string')||
    snapshot.coverUrl!==null&&typeof snapshot.coverUrl!=='string')
    throw topicError('Topic 元数据无效',502)
  const cover = config?.cover === undefined ? null : safeTopicCoverUrl(config.cover)
  if (config?.cover !== undefined && !cover) throw topicError('Topic 封面 URL 无效',502,'config')
  const projected=record(snapshot.effectiveBanner), inherited=safeTopicCoverUrl(projected?.url)
  const effectiveBanner:TopicSnapshot['effectiveBanner']=!display?undefined:cover?{state:'configured',source:'topic',url:cover}:projected?.state==='configured'&&projected.source==='venture'&&inherited?{state:'configured',source:'venture',url:inherited}:{state:projected?.state==='missing'?'missing':'unavailable'}
  return {...(effectiveBanner?{effectiveBanner}:{}),repository:{owner:required(repo.owner,'owner'),name:required(repo.name,'name'),
    full_name:required(repo.full_name,'full_name'),html_url:required(repo.html_url,'html_url'),...(typeof repo.id==='number'&&Number.isSafeInteger(repo.id)&&repo.id>0?{id:repo.id}:{})},
    readme:required(snapshot.readme,'readme'),coverUrl:cover,
    config:config?{topic:required(config.topic,'topic'),whitelist:config.whitelist as boolean,...(cover?{cover}:{}),...(typeof config.fullDescription==='boolean'?{fullDescription:config.fullDescription}:{})}:null,
    configState:snapshot.configState as TopicSnapshot['configState'],
    configText:snapshot.configText===null?null:required(snapshot.configText,'configText'),
    configSha:snapshot.configSha===null?null:required(snapshot.configSha,'configSha'),
    headSha:required(snapshot.headSha,'headSha'),
    defaultBranch:required(snapshot.defaultBranch,'defaultBranch'),
    allowedRepositories:[...snapshot.allowedRepositories as string[]]}
}
function trustedSearchCover(value:unknown){
  const safe=safeTopicCoverUrl(value)
  if(!safe)return null
  const url=new URL(safe)
  return url.protocol==='https:'&&!url.port&&['opengraph.githubassets.com','repository-images.githubusercontent.com'].includes(url.hostname)?safe:null
}
function coverTarget(project:TopicRepository){
  const target=parseGitHubRepositoryUrl(project.html_url)
  return target&&Number.isSafeInteger(project.id)&&project.id>0&&target.full_name.toLowerCase()===project.full_name.toLowerCase()&&target.owner.toLowerCase()===project.owner?.toLowerCase()&&target.name.toLowerCase()===project.name.toLowerCase()?target:null
}
export function projectCoverKey(project:TopicRepository){return coverTarget(project)?project.id+':'+project.full_name.toLowerCase():null}
function parseProject(value:unknown):TopicRepository{
  const p=responseObject(value,'Topic 项目响应无效')
  if(!Number.isSafeInteger(p.stargazers_count)||
    (p.owner!==null&&typeof p.owner!=='string')||
    (p.language!==null&&typeof p.language!=='string'))
    throw topicError('Topic 项目字段无效',502)
  if(!Number.isSafeInteger(p.id)||typeof p.id!=='number'||p.id<=0)
    throw topicError('Topic 项目仓库 ID 无效',502)
  const result:TopicRepository={id:p.id,full_name:required(p.full_name,'full_name'),
    name:required(p.name,'name'),owner:p.owner as string|null,
    description:required(p.description,'description'),
    html_url:required(p.html_url,'html_url'),
    stargazers_count:p.stargazers_count as number,language:p.language as string|null,
    ...(typeof p.pushedAt==='string'&&Number.isFinite(Date.parse(p.pushedAt))?{pushedAt:p.pushedAt}:{})}
  const cover=trustedSearchCover(p.cover_url)
  if(cover)return {
    ...result,cover_url:cover,
    ...(typeof p.owner_avatar_url==='string'?{owner_avatar_url:p.owner_avatar_url}:{})}
  return typeof p.owner_avatar_url==='string'?{...result,owner_avatar_url:p.owner_avatar_url}:result
}
function parsePage(value:unknown):TopicProjectsPage{
  const p=responseObject(value)
  if(!Array.isArray(p.items)||!Number.isSafeInteger(p.page)||
    !Number.isSafeInteger(p.offset)||![0,25,50,75].includes(p.offset as number)||
    !Number.isSafeInteger(p.perPage)||p.perPage!==100||
    !Number.isSafeInteger(p.totalCount)||typeof p.hasNext!=='boolean'||
    typeof p.windowExhausted!=='boolean'||
    (p.hasNext && (!Number.isSafeInteger(p.nextPage)||
      ![0,25,50,75].includes(p.nextOffset as number)))||
    (!p.hasNext && (p.nextPage!==null||p.nextOffset!==null))||
    p.hasNext && p.windowExhausted)
    throw topicError('Topic 搜索分页游标无效',502,'topic-search')
  return {page:p.page as number,offset:p.offset as number,perPage:100,
    totalCount:p.totalCount as number,hasNext:p.hasNext,
    nextPage:p.nextPage as number|null,nextOffset:p.nextOffset as number|null,
    windowExhausted:p.windowExhausted,items:p.items.map(parseProject)}
}
/** Abort one consumer, not the shared bounded request used by other consumers. */
function observe<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const cancel=()=>reject(new DOMException('Aborted','AbortError'))
    if(signal.aborted){cancel();return}
    signal.addEventListener('abort',cancel,{once:true})
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel))
  })
}
const sourceKey=(route:TopicRoute)=>route.owner.toLowerCase()+'/'+route.repo.toLowerCase()+'|'
/** @summary Cache public snapshots and whole Search pages; 25-card display slices stay in memory. */
export function createTopicPageApi(request:RequestFn=browserRequest):Readonly<TopicPageApi>{
  const snapshots=createTopicReadCache<TopicSnapshot>({ttl:300000,limit:16})
  // Keep a loaded page stable across its local display slices for the source TTL.
  // The server's upstream Search TTL is shorter (120s); explicit refresh clears both.
  const pages=createTopicReadCache<TopicProjectsPage>({ttl:300000,limit:80})
  const displays=new WeakMap<TopicSnapshot,Promise<TopicSnapshot>>()
  // Public presentation only: remember confirmed absence as null, retain successful values on refresh failure.
  // Bounded for the Search window, not a limit on eligible projects. No persistent credentials or drafts.
  const covers=new Map<string,{value:string|null;expires:number;version:string}>()
  const latestCover=new Map<string,{generation:symbol;version:string;recheck:boolean;promise:Promise<string|null>}>()
  let pendingCount=0,coverSession:string|undefined,reusePersisted=true
  async function getProjectCover(project:TopicRepository,signal:AbortSignal,refresh=false,authenticated=false,sessionScope=''){
    signal.throwIfAborted()
    const target=coverTarget(project),identity=projectCoverKey(project)
    if(!target||!identity)throw topicError('项目封面目标无效',400,'cover')
    const budget=topicBudget('cover')
    const session=JSON.stringify([budget.epoch,budget.generation,authenticated,sessionScope])
    // A changed live session must not consume the prior document generation's projection,
    // even if its opaque marker is unchanged. A fresh document may reuse a matching short-TTL projection.
    if(coverSession!==undefined&&coverSession!==session){reusePersisted=false;covers.clear();latestCover.clear()}
    coverSession=session
    const key=identity,version=project.pushedAt??'',cached=covers.get(key),active=latestCover.get(key)
    const persisted=request===browserRequest?readCoverProjection(identity,version,budget.epoch,authenticated):undefined
    const changed=!!active&&active.version!==version
    if(!refresh&&!changed&&cached&&cached.version===version&&cached.expires>Date.now())return cached.value
    if(!refresh&&!changed&&reusePersisted&&persisted?.valid)return persisted.value
    const recheck=refresh||changed||!!cached&&(cached.version!==version||cached.expires<=Date.now())||!!persisted&&(!persisted.valid||!reusePersisted)
    // Only the latest in-flight generation can be joined; late old completions are discarded.
    if(active&&active.version===version&&(!recheck||active.recheck))return observe(active.promise,signal)
    if(pendingCount>=1000)throw topicError('项目封面读取繁忙',503,'cover')
    const generation=Symbol()
    const current=()=>{const now=topicBudget('cover');return coverSession===session&&now.epoch===budget.epoch&&now.generation===budget.generation&&latestCover.get(key)?.generation===generation}
    pendingCount++
    const pending=(async()=>{
      const data=responseObject(await read(request,'/api/topic-projects?'+new URLSearchParams({view:'cover',owner:target.owner,repo:target.name,repositoryId:String(project.id),...(version?{version}:{}),...(recheck?{refresh:'1'}:{})}),AbortSignal.timeout(60000),'topic-cover:'+(authenticated?'authenticated':'anonymous')))
      const cover=data.cover_url===null?null:safeTopicCoverUrl(data.cover_url)
      if(data.repositoryId!==project.id||typeof data.full_name!=='string'||data.full_name.toLowerCase()!==target.full_name.toLowerCase()||data.cover_url!==null&&!cover)
        throw topicError('项目封面回读无法核验',502,'cover')
      if(!current())throw new DOMException('Aborted','AbortError')
      covers.delete(key);covers.set(key,{value:cover,expires:Date.now()+30000,version})
      if(covers.size>1000)covers.delete(covers.keys().next().value!)
      if(request===browserRequest)writeCoverProjection(identity,version,budget.epoch,authenticated,cover)
      return cover
    })().catch(error=>{
      if(!current())throw new DOMException('Aborted','AbortError')
      if([404,409].includes(error?.status)){
        covers.delete(key);if(request===browserRequest)dropCoverProjection(identity,budget.epoch,authenticated)
      }
      throw error
    }).finally(()=>{pendingCount--;if(latestCover.get(key)?.generation===generation)latestCover.delete(key)})
    latestCover.set(key,{generation,version,recheck,promise:pending})
    return observe(pending,signal)
  }
  function invalidateSource(route:TopicRoute){const key=sourceKey(route);snapshots.invalidate(key);pages.invalidate(key)}
  async function getSnapshot(route:TopicRoute,signal:AbortSignal,refresh=false,display=false){
    if(signal.aborted)throw new DOMException('Aborted','AbortError')
    const key=sourceKey(route)
    const load=async(project:boolean,reload:boolean)=>{
      const response=await read(request,'/api/topic-page?'+query(route)+(reload?'&refresh=1':'')+(project?'&view=display':''),
        AbortSignal.timeout(120000),'topic-source:'+key)
      const value=parseSnapshot(response,project)
      if(value.repository.full_name.toLowerCase()!==(route.owner+'/'+route.repo).toLowerCase()||
          !/^[a-f0-9]{40}$/i.test(value.headSha))
        throw topicError('Topic 来源快照无效',502,'snapshot')
      return value
    }
    const base=await observe(snapshots.get(key,async()=>{
      const value=await load(display,refresh)
      const {effectiveBanner,...source}=value
      if(effectiveBanner)displays.set(source,Promise.resolve(value))
      return source
    },refresh,()=>pages.invalidate(key)),signal)
    if(!display)return base
    if(snapshots.peek(key)!==base)throw topicError('来源快照已失效，请刷新 TopicPage',409,'snapshot')
    if(base.config?.cover)return base
    let pending=displays.get(base)
    if(!pending){
      pending=load(true,false).then(value=>{
        if(value.headSha!==base.headSha||value.configSha!==base.configSha||value.defaultBranch!==base.defaultBranch||value.repository.id!==base.repository.id||value.configText!==base.configText)
          throw topicError('展示来源已变化，请刷新 TopicPage',409,'snapshot')
        return {...base,effectiveBanner:value.effectiveBanner}
      }).catch(error=>{
        if(error?.status===409)throw error
        return {...base,effectiveBanner:{state:'unavailable'} as const}
      })
      displays.set(base,pending)
    }
    const value=await observe(pending,signal)
    if(snapshots.peek(key)!==base)throw topicError('来源快照已失效，请刷新 TopicPage',409,'snapshot')
    return value
  }
  async function getProjects(route:TopicReadRoute,page:number,signal:AbortSignal,offset=0,head?:string){
    if ('topic' in route) throw topicError('正式 Topic 查询必须指定来源仓库',400,'route')
    if(signal.aborted)throw new DOMException('Aborted','AbortError')
    if(!head||!Number.isInteger(page)||page<1||page>10||![0,25,50,75].includes(offset))
      throw topicError('Topic 搜索分页游标无效',400,'topic-search')
    const prefix=sourceKey(route)
    const snapshot=snapshots.peek(prefix)
    if(!snapshot||snapshot.headSha!==head)
      throw topicError('来源快照已失效，请刷新 TopicPage',409,'snapshot')
    const key=prefix+head+'|'+page
    // Never splice a newly fetched Search page onto an already consumed local slice.
    if(offset!==0&&!pages.has(key))throw topicError('项目分页缓存已失效，请刷新 TopicPage',409,'snapshot')
    const whole=await observe(pages.get(key,async()=>{
      const value=parsePage(await read(request,'/api/topic-projects?'+query(route,page,0,head),
        AbortSignal.timeout(120000),'topic-search:'+prefix))
      if(value.page!==page||value.offset!==0||value.items.length>100||
          value.hasNext&&(value.nextPage!==page+1||page===10||value.nextOffset!==0))
        throw topicError('Topic Search 完整页无效',502,'topic-search')
      return value
    }),signal)
    if(snapshots.peek(prefix)!==snapshot)
      throw topicError('来源快照已失效，请刷新 TopicPage',409,'snapshot')
    const moreLocal=offset+25<whole.items.length
    return {...whole,offset,items:whole.items.slice(offset,offset+25),
      hasNext:moreLocal||whole.hasNext,nextPage:moreLocal?page:whole.nextPage,
      nextOffset:moreLocal?offset+25:whole.nextOffset,
      windowExhausted:!moreLocal&&whole.windowExhausted}
  }
  async function getSession(signal:AbortSignal){return readSessionStatus(signal,request)}
  async function getSessionActor(signal:AbortSignal){return readAppSession(signal,request)
  }
  async function getConfigCapability(route:TopicRoute,signal:AbortSignal,actorId:number):Promise<TopicConfigCapability>{
    const data=responseObject(await read(request,'/api/topic-config?'+query(route)+'&capability=1&actorId='+actorId,signal,'topic-config:'+actorId+':'+sourceKey(route)))
    if(data.state!=='ready'||data.canSave!==true||typeof data.target!=='string'||data.target.toLowerCase()!==(route.owner+'/'+route.repo).toLowerCase()||typeof data.branch!=='string'||!data.branch||typeof data.headSha!=='string'||!/^[a-f0-9]{40}$/i.test(data.headSha)||data.fileSha!==null&&(typeof data.fileSha!=='string'||!/^[a-f0-9]{40}$/i.test(data.fileSha))||data.mode!=='pr'&&data.mode!=='commit')throw topicError('Topic 管理能力响应无效',502)
    return {target:data.target,branch:data.branch,headSha:data.headSha,fileSha:data.fileSha,mode:data.mode,canSave:true}
  }
  async function getReportTarget(route:TopicRoute,signal:AbortSignal,actorId:number){
    const data=responseObject(await read(request,'/api/topic-report?'+query(route)+'&actorId='+actorId,signal,'topic-report:'+actorId+':'+sourceKey(route)))
    if(data.state!=='ready'||typeof data.proof!=='string'||!data.proof)
      throw topicError('报告仓库权限核查失败，请重新登录或检查仓库权限',403,'permission')
    return data.proof
  }
  async function submitReport(route:TopicRoute,report:ReportIssue,proof:string,signal:AbortSignal,actorId:number){
    // Never automatically retry uncertain writes.
    let response:Response
    try{response=await request('/api/topic-report',{method:'POST',
      credentials:'same-origin',cache:'no-store',signal,
      headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
      body:JSON.stringify({...route,title:report.title,body:report.body,confirmed:true,proof,actorId})})}
    catch{throw topicError('创建结果未知；请先到 GitHub 检查是否已创建 Issue，再决定是否重试',
      502,'report',true)}
    let body:unknown
    try{body=await response.json()}
    catch{throw topicError('GitHub 写入响应无法核实；请先到 GitHub 检查，避免重复创建',
      502,'report',true)}
    const result=record(body)
    if(!response.ok){
      if(personalInstallationDenied(result,response.status)||result?.state==='actor_changed'&&response.status===403&&result.outcomeUnknown===false)throw Object.assign(topicError(String(result?.error),response.status,'report',false),{state:result?.state})
      throw topicError(typeof result?.error==='string'?result.error:
        '创建 Issue 失败，HTTP '+response.status,response.status,'report',
        result?.outcomeUnknown===true)
    }
    const issue=record(result?.issue),url=issue?.html_url,id=issue?.number
    let safe=false
    if(typeof url==='string'&&Number.isSafeInteger(id)&&typeof id==='number'&&id>0){
      try{const parsed=new URL(url)
        safe=parsed.protocol==='https:'&&parsed.hostname==='github.com'&&
          !parsed.search&&!parsed.hash&&parsed.pathname.toLowerCase()===
          ('/'+route.owner+'/'+route.repo+'/issues/'+id).toLowerCase()
      }catch{safe=false}
    }
    if(response.status!==201||result?.state!=='created'||!safe){
      throw topicError('Issue 已提交，但 GitHub 返回的创建结果无法确认；请先核查再重试',
        502,'report',true)
    }
    return url as string
  }
  async function saveConfig(route:TopicRoute,content:string,headSha:string,
    configSha:string|null,signal:AbortSignal,actorId:number):Promise<TopicConfigResult>{
    // A single user-confirmed POST; uncertain outcomes must not be replayed automatically.
    let response:Response
    try{response=await request('/api/topic-config',{
      method:'POST',credentials:'same-origin',cache:'no-store',signal,
      headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
      body:JSON.stringify({...route,content,expectedHeadSha:headSha,
        expectedFileSha:configSha,confirmed:true,actorId}),
    })}catch{
      invalidateSource(route)
      throw topicError('Topic 配置提交结果未知，请先检查 GitHub',502,'config-write',true)
    }
    let body:unknown
    try{body=await response.json()}
    catch{invalidateSource(route);throw topicError('Topic 配置响应无法核验，请先检查 GitHub',502,'config-write',true)}
    const data=record(body)
    if(!response.ok){
      if(personalInstallationDenied(data,response.status)||data?.state==='actor_changed'&&response.status===403&&data.outcomeUnknown===false)throw Object.assign(topicError(String(data?.error),response.status,'config-write',false),{state:data?.state,...readRateLimitDetails(response)})
      if(data?.outcomeUnknown===true)invalidateSource(route)
      throw Object.assign(topicError(typeof data?.error==='string'?data.error:
        'Topic 配置提交失败，HTTP '+response.status,response.status,'config-write',
        data?.outcomeUnknown===true),readRateLimitDetails(response))
    }
    if(!data||!['committed','pending_pr','unchanged','partial_failure'].includes(
      String(data.state))||typeof data.branch!=='string'||
      typeof data.effective!=='boolean'){
      invalidateSource(route)
      throw topicError('Topic 配置提交状态无法核验，请先检查 GitHub',502,'config-write',true)
    }
    const state=data.state as TopicConfigResult['state']
    if(state==='pending_pr' && (data.effective!==false ||
        typeof data.prUrl!=='string')||state==='committed' && data.effective!==true){
      invalidateSource(route)
      throw topicError('Topic Config 写入结果无法确认',502,'config-write',true)
    }
    if(state==='committed'||data.outcomeUnknown===true)invalidateSource(route)
    return {state,branch:data.branch,effective:data.effective,
      ...(typeof data.prUrl==='string'?{prUrl:data.prUrl}:{}),
      ...(typeof data.branchUrl==='string'?{branchUrl:data.branchUrl}:{}),
      ...(typeof data.commitSha==='string'?{commitSha:data.commitSha}:{}),
      ...(typeof data.error==='string'?{error:data.error}:{}),
      ...(data.outcomeUnknown===true?{outcomeUnknown:true}:{})}
  }
  return Object.freeze({...createProfileApi(request,(owner,repo)=>invalidateSource({owner,repo})),reportAvailable:true,participation:createParticipationApi(request),getSnapshot,getProjects,getProjectCover,getSession,
    getReportTarget,submitReport,saveConfig,getConfigCapability,getSessionActor,invalidateSource})
}
export const topicPageApi=createTopicPageApi()
