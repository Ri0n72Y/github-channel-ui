import {safeGitHubAvatarUrl} from '../../shared/src/image-url.mjs'
import { repositoryAccess, withRepositoryAccess, type ReadEvidence } from '../../github-access/src/repository-access'
import {parseProjectReadEvidence,type ProjectReadEvidence} from './project-read-evidence'
import type { Member } from './domain.mjs'
import {validCreationBranch} from '../../repository-create/src/domain.mjs'
import {safeVentureCover,validVentureDisplayName} from './venture-domain.mjs'
import { browserRequest, readResponse, readScopedResponse, noteReadRateLimit, record, requestFailure, requestStatus,
  responseObject, readRateLimitDetails, parseReadFailureDetails, type ReadFailureDetails, type RequestFn } from '../../shared/src/browser-http'

export type Team = { readonly state: 'ready' | 'empty' | 'missing' | 'invalid' | 'error';
  readonly members: readonly Member[]; readonly error?: string; readonly sha?: string | null }
export type RepoHomeData = ReadEvidence & {
  readonly repository: { readonly full_name: string; readonly name: string; readonly id?:number;
    readonly description: string | null; readonly html_url: string; readonly default_branch: string }
  readonly branch: string
  readonly readme: ReadFailureDetails & { readonly state: 'ready' | 'missing' | 'branch_missing' | 'error';
    readonly content?: string; readonly path?: string }
  readonly team: Team
  readonly activity?:ReadFailureDetails & {state:'available'|'missing'|'invalid'|'unknown'}
  readonly profile?:{displayName?:string;description?:string;banner?:string;cover?:string}
  readonly effectiveBanner?:{state:'configured';source:'topic'|'venture';url:string}|{state:'missing'|'unavailable'}
  /** Already validated v2 cover for Title, only when configured banner is absent. */
  readonly titleCoverFallback?:string
  readonly venture?: ReadFailureDetails & {state:string;branch:string;headSha?:string;fileSha?:string|null;displayName?:string;description?:string;version?:1|2;banner?:string;cover?:string;updates?:number;error?:string}
}
export type RepoFeedIssue = { readonly id: number; readonly number: number; readonly state: string;
  readonly title: string; readonly body: string | null; readonly html_url: string;
  readonly updated_at: string; readonly user?: { readonly login: string } | null;
  readonly pull_request?: unknown }
export type VentureUpdate={id:number;body:string;createdAt:string;updatedAt:string;author:string|null;authorId?:number;authorAvatarUrl?:string;url:string}
export type RepoFeedPage = ReadEvidence & { readonly page: number; readonly items: readonly VentureUpdate[];
  readonly hasMore: boolean;state:string;branch?:string;headSha?:string;fileSha?:string|null;issue?:{number:number;locked:boolean;state:string};url?:string }
export type MemberCapability = { readonly user: { readonly login: string; readonly id: number };
  readonly branch: string; readonly protected: boolean; readonly mode: 'pr' | 'commit' }
export type MemberSubmitResult = { readonly status: 'committed' | 'pending_pr';
  readonly url: string; readonly sha: string; readonly requestedBy: string }

export type MemberReadData=ReadEvidence & Pick<RepoHomeData,'team'|'venture'>
export interface RepoHomeApi {
  readonly getReadiness?:(owner:string,repo:string,signal:AbortSignal)=>Promise<ProjectReadEvidence>
  readonly getMembers?:(owner:string,repo:string,signal:AbortSignal)=>Promise<MemberReadData>
  readonly getHome: (owner: string, repo: string, branch: string, signal: AbortSignal) => Promise<RepoHomeData>
  readonly getFeed: (owner: string, repo: string, page: number, signal: AbortSignal,
    labelFilter?: readonly string[]) => Promise<RepoFeedPage>
  readonly getCapability: (owner: string, repo: string, branch: string,
    signal: AbortSignal, actor?:number) => Promise<MemberCapability>
  readonly register: (owner: string, repo: string, branch: string, member: Omit<Member,'id'>,
    signal: AbortSignal, actorId?:number, expectedLogin?:string) => Promise<MemberSubmitResult>
}

export function repoHomeError(message: string, status: number): Error & { readonly status: number } {
  return requestFailure(message, status)
}
export function repoHomeStatus(error: unknown): number { return requestStatus(error) }
/** Member registration remains on the authorized main branch, independent of local read preferences. */
export const memberWriteBranch = 'main' as const
export function displayBranchKey(owner: string, repo: string) {
  return 'labourchain:display-branch:' + owner.toLowerCase() + '/' + repo.toLowerCase()
}
export function readDisplayBranch(owner: string, repo: string, fallback='main') {
  try { return localStorage.getItem(displayBranchKey(owner, repo)) || fallback }
  catch { return fallback }
}
function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw repoHomeError('仓库响应字段无效：' + name, 502)
  return value
}
function parseTeam(value: unknown): Team {
  const team = responseObject(value)
  if (!['ready','empty','missing','invalid','error'].includes(String(team.state)) ||
      !Array.isArray(team.members)) throw repoHomeError('成员数据响应无效', 502)
  const members = team.members.map(item => {
    const member = responseObject(item)
    const links = member.links
    if (links !== undefined && (!Array.isArray(links) || links.some(link => {
      const v = record(link)
      return !v || typeof v.label !== 'string' || typeof v.url !== 'string'
    }))) throw repoHomeError('成员链接响应无效', 502)
    return {
      id: requiredString(member.id, 'member.id'), name: requiredString(member.name, 'member.name'),
      ...(typeof member.role === 'string' ? {role:member.role} : {}),
      ...(typeof member.bio === 'string' ? {bio:member.bio} : {}),
      ...(typeof member.githubUsername === 'string' ? {githubUsername:member.githubUsername} : {}),
      ...(typeof member.avatarUrl === 'string' ? {avatarUrl:member.avatarUrl} : {}),
      ...(Array.isArray(links) ? {links:links.map(v => ({
        label: requiredString(record(v)?.label, 'link.label'),
        url: requiredString(record(v)?.url, 'link.url'),
      }))} : {}),
    }
  })
  return {
    state: team.state as Team['state'], members,
    ...(typeof team.error === 'string' ? {error:team.error} : {}),
    ...(typeof team.sha === 'string' || team.sha === null ? {sha:team.sha} : {}),
  }
}
function parseHome(value: unknown,owner:string,name:string): RepoHomeData {
  const body = responseObject(value)
  const repo = responseObject(body.repository)
  const readme = responseObject(body.readme)
  const v=responseObject(body.venture)
  if(typeof v.state!=='string'||!validCreationBranch(v.branch)||v.branch!==repo.default_branch)throw repoHomeError('Venture 来源无效',502)
  const venture:NonNullable<RepoHomeData['venture']>={state:v.state,branch:v.branch,...parseReadFailureDetails(v),
    ...(v.state!=='sync_branch_missing'&&typeof v.headSha==='string'&&/^[a-f0-9]{40}$/i.test(v.headSha)?{headSha:v.headSha}:{})}
  // Keep field presence separate from URL validation: invalid is not missing.
  const legacyBanner=v.banner!==undefined?v.banner:v.version!==2?v.cover:undefined
  const legacyLocalBanner=safeVentureCover(legacyBanner,owner,name)
  if(v.state==='ready'){
    if(typeof v.headSha!=='string'||! /^[a-f0-9]{40}$/i.test(v.headSha)||typeof v.fileSha!=='string'||! /^[a-f0-9]{40}$/i.test(v.fileSha)||typeof v.updates!=='number'||!Number.isSafeInteger(v.updates)||v.updates<1)throw repoHomeError('Venture 版本无效',502)
    if(v.version!==undefined&&v.version!==1&&v.version!==2)throw repoHomeError('Venture 版本无效',502)
    Object.assign(venture,{headSha:v.headSha,fileSha:v.fileSha,updates:v.updates,version:v.version??1,
      displayName:validVentureDisplayName(v.displayName)?v.displayName:undefined,
      description:typeof v.description==='string'?v.description:undefined,
      banner:legacyLocalBanner??undefined,
      cover:v.version===2?safeVentureCover(v.cover,owner,name)??undefined:undefined})
  }
  if (!['ready','missing','branch_missing','error'].includes(String(readme.state))) {
    throw repoHomeError('README 状态无效', 502)
  }
  if(typeof repo.full_name!=='string'||repo.full_name.toLowerCase()!==(owner+'/'+name).toLowerCase())throw repoHomeError('项目身份未确认',502)
  const identity=(item:Record<string,unknown>|null)=>!!item&&typeof repo.id==='number'&&Number.isSafeInteger(repo.id)&&repo.id>0&&item.repositoryId===repo.id&&typeof item.fullName==='string'&&item.fullName.toLowerCase()===String(repo.full_name).toLowerCase()&&item.branch===venture.branch&&!!venture.headSha&&item.headSha===venture.headSha
  const profileWire=record(body.profile)
  const validDescription=(value:unknown):value is string=>typeof value==='string'&&Array.from(value).length<=350&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
  const profile=profileWire&&identity(profileWire)&&['ready','profile_only','source_invalid','source_unlocked','error'].includes(venture.state)&&
    typeof profileWire.fileSha==='string'&&/^[a-f0-9]{40}$/i.test(profileWire.fileSha)&&profileWire.fileSha===v.fileSha&&
    (profileWire.version===1||profileWire.version===2)&&
    (venture.state!=='profile_only'||profileWire.version===2&&validVentureDisplayName(profileWire.displayName))&&
    (profileWire.displayName===undefined||validVentureDisplayName(profileWire.displayName))&&
    (profileWire.description===undefined||validDescription(profileWire.description))&&
    (profileWire.banner===undefined||safeVentureCover(profileWire.banner,owner,name)!==null)&&
    (profileWire.cover===undefined||profileWire.version===2&&safeVentureCover(profileWire.cover,owner,name)!==null)?
    {displayName:profileWire.displayName as string|undefined,description:profileWire.description as string|undefined,
      banner:profileWire.banner as string|undefined,cover:profileWire.cover as string|undefined}:undefined
  const rawBanner=profile?profile.banner:legacyBanner
  const localBanner=safeVentureCover(rawBanner,owner,name)
  const a=record(body.activity),b=record(body.effectiveBanner)
  const activity:RepoHomeData['activity']=a?{state:identity(a)&&typeof a.state==='string'&&['available','missing','invalid'].includes(a.state)&&(a.state!=='available'||typeof a.configSha==='string'&&/^[a-f0-9]{40}$/i.test(a.configSha))?a.state as 'available'|'missing'|'invalid':'unknown',...parseReadFailureDetails(a)}:undefined
  const url=safeVentureCover(b?.url,owner,name)
  const configurationMatches=b?.configurationState==='ready'&&['ready','source_invalid','source_unlocked','error'].includes(venture.state)||b?.configurationState==='config_missing'&&venture.state==='config_missing'||b?.configurationState==='profile_only'&&venture.state==='profile_only'&&!!profile
  const effectiveBanner:RepoHomeData['effectiveBanner']=b?identity(b)&&configurationMatches&&b.state==='configured'&&url&&((b.source==='venture'&&(b.configurationState==='ready'||b.configurationState==='profile_only')&&(rawBanner===undefined?venture.state!=='ready'&&venture.state!=='profile_only':localBanner===url))||(b.source==='topic'&&activity?.state==='available'&&rawBanner===undefined))?{state:'configured',source:b.source as 'venture'|'topic',url}:{state:'unavailable'}:undefined
  // Never treat an invalid explicit banner as absence. Narrow projections
  // must pass the existing repository, branch, HEAD and file SHA checks above.
  const titleCoverFallback=rawBanner===undefined&&legacyBanner===undefined?
    profile?.cover??(venture.state==='ready'&&venture.version===2?venture.cover:undefined):undefined
  return {
    ...(profile?{profile}:{}),...(activity?{activity}:{}),...(effectiveBanner?{effectiveBanner}:{}),...(titleCoverFallback?{titleCoverFallback}:{}),
    repository: {
      ...(typeof repo.id==='number'&&Number.isSafeInteger(repo.id)&&repo.id>0?{id:repo.id}:{}),
      full_name: requiredString(repo.full_name, 'full_name'),
      name: requiredString(repo.name, 'name'),
      description: repo.description === null ? null : requiredString(repo.description, 'description'),
      html_url: requiredString(repo.html_url, 'html_url'),
      default_branch: requiredString(repo.default_branch, 'default_branch'),
    },
    branch: requiredString(body.branch, 'branch'),
    readme: {
      state: readme.state as RepoHomeData['readme']['state'],
      ...(typeof readme.content === 'string' ? {content:readme.content} : {}),
      ...(typeof readme.path === 'string' ? {path:readme.path} : {}),
      ...parseReadFailureDetails(readme),
    },
    team: venture.state==='ready'?parseTeam(body.team):{state:'missing',members:[]},venture,
  }
}
function parseFeed(value:unknown,owner:string,repo:string):RepoFeedPage{
  const data=responseObject(value),states=['ready','closed','config_missing','profile_only','invalid_config','source_invalid','source_unlocked','snapshot_incomplete','sync_branch_missing']
  if(!states.includes(String(data.state))||data.page!==1||data.hasMore!==false||!Array.isArray(data.items)||data.items.length>1000)
    throw repoHomeError('运营动态响应无效',502)
  const raw=record(data.issue),number=raw?.number
  const base='https://github.com/'+owner+'/'+repo+'/issues/'
  const safeSource=(url:unknown,suffix:RegExp):url is string=>typeof url==='string'&&url.slice(0,base.length).toLowerCase()===base.toLowerCase()&&suffix.test(url.slice(base.length))
  if(data.url!==undefined&&!safeSource(data.url,/^[1-9]\d*$/))throw repoHomeError('运营来源无效',502)
  const good=data.state==='ready'||data.state==='closed'
  if(good&&(typeof number!=='number'||!Number.isSafeInteger(number)||number<1||raw?.locked!==true||raw?.state!==(data.state==='closed'?'closed':'open')||
     !safeSource(data.url,new RegExp('^'+number+'$'))))throw repoHomeError('运营 Issue 无效',502)
  if(!good&&data.items.length)throw repoHomeError('异常运营源不得展示动态',502)
  const ids=new Set<number>()
  const items=data.items.map(item=>{
    const c=responseObject(item)
    if(typeof c.id!=='number'||!Number.isSafeInteger(c.id)||c.id<1||ids.has(c.id)||typeof c.body!=='string'||
      typeof c.createdAt!=='string'||typeof c.updatedAt!=='string'||!Number.isFinite(Date.parse(c.createdAt))||
      !Number.isFinite(Date.parse(c.updatedAt))||Date.parse(c.updatedAt)<Date.parse(c.createdAt)||
      (c.author!==null&&typeof c.author!=='string')||(c.authorId!==undefined&&(!Number.isSafeInteger(c.authorId)||Number(c.authorId)<=0||c.author===null))||!safeSource(c.url,new RegExp('^'+number+'#issuecomment-'+c.id+'$')))
      throw repoHomeError('运营评论响应无效',502)
    ids.add(c.id)
    return {id:c.id,body:c.body,createdAt:c.createdAt,updatedAt:c.updatedAt,author:c.author as string|null,...(typeof c.authorId==='number'?{authorId:c.authorId}:{}),...(typeof c.authorId==='number'&&safeGitHubAvatarUrl(c.authorAvatarUrl)?{authorAvatarUrl:safeGitHubAvatarUrl(c.authorAvatarUrl)!}:{}),url:c.url}
  }).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.id-a.id)
  return {state:data.state as string,page:1,hasMore:false,items,
    ...(typeof data.branch==='string'?{branch:data.branch}:{}),...(typeof data.headSha==='string'?{headSha:data.headSha}:{}),
    ...(typeof data.fileSha==='string'||data.fileSha===null?{fileSha:data.fileSha}:{}),
    ...(good?{issue:{number:number as number,locked:true,state:raw!.state as string}}:{}),
    ...(typeof data.url==='string'?{url:data.url}:{})}
}
function parseCapability(value: unknown): MemberCapability {
  const data=responseObject(value), user=responseObject(data.user)
  if (!Number.isSafeInteger(user.id) || typeof data.protected !== 'boolean' ||
      (data.mode !== 'pr' && data.mode !== 'commit')) {
    throw repoHomeError('成员权限响应无效', 502)
  }
  return {user:{id:user.id as number,login:requiredString(user.login,'login')},
    branch:requiredString(data.branch,'branch'), protected:data.protected, mode:data.mode}
}
function parseRegistration(value: unknown,status:number,owner:string,repo:string): MemberSubmitResult {
  const data=responseObject(value)
  if ((data.status!=='committed'||status!==201)&&(data.status!=='pending_pr'||status!==202)||(data.outcomeUnknown!==undefined&&data.outcomeUnknown!==false)||data.error!==undefined||data.state!==undefined||typeof data.sha!=='string'||! /^[a-f\d]{40}$/i.test(data.sha)||typeof data.requestedBy!=='string'||! /^[a-z\d-]{1,39}$/i.test(data.requestedBy)||typeof data.url!=='string'||/[\s\\%]/u.test(data.url)) {
    throw repoHomeError('成员提交响应无效', 502)
  }
  const base='https://github.com/'+owner+'/'+repo
  const suffix=data.url.slice(base.length)
  if(data.url.slice(0,base.length).toLowerCase()!==base.toLowerCase()||(data.status==='committed'?suffix.toLowerCase()!=='/commit/'+data.sha.toLowerCase():! /^\/pull\/[1-9]\d*$/.test(suffix)))throw repoHomeError('成员提交来源无效',502)
  return {status:data.status as MemberSubmitResult['status'],url:requiredString(data.url,'url'),sha:requiredString(data.sha,'sha'),
    requestedBy:requiredString(data.requestedBy,'requestedBy')}
}
function params(owner:string,repo:string,extra:Record<string,string>={}){
  return new URLSearchParams({owner,repo,...extra}).toString()
}
/** @summary Publish a fixed, immutable API; native fetch uses its original global receiver. */
export function createRepoHomeApi(request:RequestFn=browserRequest):Readonly<RepoHomeApi>{
  const homeScope=(owner:string,repo:string)=>'project-home:'+owner.toLowerCase()+'/'+repo.toLowerCase()
  async function getHome(owner:string,repo:string,branch:string,signal:AbortSignal){
    const scope=homeScope(owner,repo)
    const {body,response}=await readScopedResponse(request,scope,'/api/repo-home?'+params(owner,repo,branch?{branch}:{}),signal)
    const parsed=parseHome(body,owner,repo)
    noteReadRateLimit(request,scope,parsed.readme)
    if(parsed.venture)noteReadRateLimit(request,scope,parsed.venture)
    if(parsed.activity)noteReadRateLimit(request,scope,parsed.activity)
    return withRepositoryAccess(parsed,repositoryAccess(response))
  }
  async function getReadiness(owner:string,repo:string,signal:AbortSignal){
    const {body,response}=await readScopedResponse(request,homeScope(owner,repo),'/api/repo-home?'+params(owner,repo,{view:'readiness'}),signal)
    const value=responseObject(body)
    if(Object.keys(value).some(k=>k!=='readiness'))throw repoHomeError('项目读取响应无效',502)
    return parseProjectReadEvidence(value.readiness,owner,repo,response)
  }
  async function getMembers(owner:string,repo:string,signal:AbortSignal):Promise<MemberReadData>{
    const {body,response}=await readScopedResponse(request,homeScope(owner,repo),'/api/repo-home?'+params(owner,repo,{view:'members'}),signal)
    const value=responseObject(body),readiness=parseProjectReadEvidence(value.readiness,owner,repo,response)
    if(Object.keys(value).some(k=>!['readiness','team'].includes(k)))throw repoHomeError('成员读取响应无效',502)
    return withRepositoryAccess({venture:readiness.project,team:parseTeam(value.team)},readiness.repositoryAccess)
  }
  async function getFeed(owner:string,repo:string,page:number,signal:AbortSignal,
    labels:readonly string[]=[]){
    if(page!==1||labels.length)throw repoHomeError('运营动态不支持任意分页或标签',400)
    const query:Record<string,string>={page:String(page)}
    const {body,response}=await readScopedResponse(request,homeScope(owner,repo),'/api/repo-feed?'+params(owner,repo,query),signal)
    return withRepositoryAccess(parseFeed(body,owner,repo),repositoryAccess(response))
  }
  async function getCapability(owner:string,repo:string,branch:string,signal:AbortSignal,actor?:number){
    const url='/api/repo-member-permission?'+params(owner,repo,branch?{branch}:{})
    const {body}=await (actor!==undefined?readScopedResponse(request,'member-capability:'+owner.toLowerCase()+'/'+repo.toLowerCase()+':'+actor,url,signal):readResponse(request,url,signal))
    return parseCapability(body)
  }
  async function register(owner:string,repo:string,branch:string,member:Omit<Member,'id'>,
    signal:AbortSignal,actorId?:number,expectedLogin?:string){
    let response:Response,body:unknown
    try {
      response=await request('/api/repo-member-register',{signal,credentials:'same-origin',cache:'no-store',
        method:'POST',headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
        body:JSON.stringify({owner,repo,branch,member,actorId})})
      body=await response.json()
    } catch { throw requestFailure('成员写入响应未知，请先核查 GitHub',502,{outcomeUnknown:true}) }
    if(!response.ok){
      const data=record(body)
      const definite=data?.outcomeUnknown===false&&typeof data.error==='string'&&data.error.trim().length>0&&
        ((data.state==='rejected'&&[400,401,403,404,405,409,410,413,415,422].includes(response.status))||
         (data.state==='repo_access_required'&&response.status===403)||
         ((data.state==='account_installation_required'||data.state==='account_installation_suspended'||data.state==='actor_changed')&&response.status===403)||
         (data.state==='account_installation_unknown'&&[401,403,429,502,503].includes(response.status)))&&
        Object.keys(data).every(key=>['state','error','outcomeUnknown'].includes(key))
      throw requestFailure(typeof data?.error==='string'?data.error:'成员写入结果未知',response.status,
        {state:definite?String(data?.state):'unknown',outcomeUnknown:!definite,...readRateLimitDetails(response)})
    }
    try { const result=parseRegistration(body,response.status,owner,repo)
      if(typeof expectedLogin!=='string'||result.requestedBy.toLowerCase()!==expectedLogin.toLowerCase())throw repoHomeError('成员提交操作者无法核验',502)
      return result
    }
    catch (error) {
      throw requestFailure(error instanceof Error ? error.message : '成员写入响应无效',
        502, { outcomeUnknown: true })
    }
  }
  return Object.freeze({getHome,getReadiness,getMembers,getFeed,getCapability,register})
}
export const repoHomeApi=createRepoHomeApi()
