import { repositoryAccess, withRepositoryAccess, type ReadEvidence } from '../../github-access/src/repository-access'
import {parseProjectReadEvidence,type ProjectReadEvidence} from '../../repo-home/src/project-read-evidence'
import { officialActionUrl, readSessionStatus,readAppSession,readRepositoryVerification,type AppSession } from '../../github-access/src/access'
import { browserRequest, readResponse, readScopedResponse, readRateLimitDetails, record, requestFailure,
  responseObject, type RequestFn } from '../../shared/src/browser-http'

export interface Repo { readonly owner:string; readonly name:string; readonly full_name:string }
export type RepoLookupError = Error & { readonly status:number; readonly state?:string; readonly actionUrl?:string }
/** Reject cross-repository, protocol, redirect, and non-Issue links after a possibly successful write. */
export function trustedCreatedIssueUrl(url: string, number: number, repo: Repo): string | null {
  try {
    const target = new URL(url)
    if (target.origin !== 'https://github.com' || target.username || target.password ||
        target.search || target.hash || target.port ||
        !Number.isSafeInteger(number) || number < 1) return null
    const parts = target.pathname.split('/')
    if (parts.length !== 5 || parts[0] !== '' ||
        parts[1].toLowerCase() !== repo.owner.toLowerCase() ||
        parts[2].toLowerCase() !== repo.name.toLowerCase() ||
        parts[3] !== 'issues' || parts[4] !== String(number)) return null
    return target.href
  } catch { return null }
}

export interface Issue { readonly number:number; readonly title:string;
  readonly html_url:string; readonly comments:number }
export interface Verification {
  readonly user:{readonly id:number;readonly login:string}
  readonly repository:{readonly full_name:string;readonly accessible:boolean;
    readonly permissions:Readonly<{admin:boolean;maintain:boolean;push:boolean;
      triage:boolean;pull:boolean}>|null}
}
export type IssueCreateContext={actorId:number}
export type ChannelCreateContext=IssueCreateContext&{branch:string;expectedHeadSha:string;expectedFileSha:string}
export type CreatedChannelState = 'associated' | 'not_associated' | 'unconfirmed'
export interface RepoIssuesApi {
  /** Read only the explicitly selected public target; no global Installation listing. */
  readonly getRepositories:(signal:AbortSignal,target?:Repo)=>Promise<readonly Repo[]>
  readonly getReadyIssues?:(owner:string,repo:string,signal:AbortSignal)=>Promise<readonly Issue[] & ReadEvidence & {readonly readiness:ProjectReadEvidence}>
  readonly getIssues:(owner:string,repo:string,signal:AbortSignal)=>Promise<readonly Issue[] & ReadEvidence>
  readonly getSession:(signal:AbortSignal)=>Promise<boolean>
  readonly getAppSession:(signal:AbortSignal)=>Promise<AppSession>
  readonly verify:(owner:string,repo:string,signal:AbortSignal,actor?:number)=>Promise<Verification>
  readonly createIssue:(repo:Repo,title:string,body:string,signal:AbortSignal,channel?:string,context?:IssueCreateContext|ChannelCreateContext)=>
    Promise<{readonly number:number;readonly html_url:string;readonly channelState?:CreatedChannelState}>
}
function requiredString(value:unknown,name:string):string {
  if(typeof value!=='string')throw requestFailure('GitHub 响应字段无效：'+name,502)
  return value
}
function number(value:unknown,name:string):number {
  if(!Number.isSafeInteger(value)||typeof value!=='number')
    throw requestFailure('GitHub 响应数字字段无效：'+name,502)
  return value
}
const allowedStates = new Set(['repository_unavailable', 'installation_suspended',
  'needs_installation', 'needs_repository_authorization'])
function parseScopedRepository(value:unknown,target:Repo):readonly Repo[] {
  const data=responseObject(value,'仓库安装状态响应无效')
  if (data.state === 'connected') {
    const row=responseObject(data.repository,'仓库身份响应无效')
    const owner=requiredString(row.owner,'owner')
    const name=requiredString(row.name,'name')
    const full_name=requiredString(row.full_name,'full_name')
    if (full_name !== owner + '/' + name ||
        full_name.toLowerCase() !== target.full_name.toLowerCase()) {
      throw requestFailure('GitHub Installation 仓库身份不匹配',502)
    }
    return [{ owner,name,full_name }]
  }
  if (allowedStates.has(data.state as string)) {
    const state=data.state as string
    const message=state === 'needs_installation' ? '此公开仓库尚未安装 GitHub App' :
      state === 'needs_repository_authorization' ? '此仓库未包含在 GitHub App 的当前授权范围' :
      state === 'installation_suspended' ? '此仓库的 GitHub App Installation 已暂停' :
      '目标仓库不存在或不是公开仓库'
    throw Object.assign(requestFailure(message,state==='repository_unavailable'?404:403,
      {state}), {actionUrl:officialActionUrl(data.action_url)}) as RepoLookupError
  }
  throw requestFailure('GitHub Installation 状态无法确认',502)
}

function parseIssues(value:unknown):readonly Issue[] {
  const data=responseObject(value)
  if(!Array.isArray(data.issues))throw requestFailure('Issue 列表无效',502)
  return data.issues.map(item=>{
    const row=responseObject(item)
    return {number:number(row.number,'number'),title:requiredString(row.title,'title'),
      html_url:requiredString(row.html_url,'html_url'),comments:number(row.comments,'comments')}
  })
}
function parseVerification(value:unknown):Verification {
  const data=responseObject(value),user=responseObject(data.user),
    repo=responseObject(data.repository)
  if(typeof repo.accessible!=='boolean')throw requestFailure('GitHub 权限响应无效',502)
  const p=repo.permissions===null?null:responseObject(repo.permissions)
  return {user:{id:number(user.id,'id'),login:requiredString(user.login,'login')},
    repository:{full_name:requiredString(repo.full_name,'full_name'),
      accessible:repo.accessible,permissions:p?{
        admin:p.admin===true,maintain:p.maintain===true,push:p.push===true,
        triage:p.triage===true,pull:p.pull===true}:null}}
}
/** @summary Consolidate the root Repo panel HTTP surface into a stable, readonly API. */
export function createRepoIssuesApi(request:RequestFn=browserRequest):Readonly<RepoIssuesApi>{
  async function getRepositories(signal:AbortSignal,target?:Repo){
    if (!target) throw requestFailure('请先输入完整的 GitHub 仓库 URL',400,
      {state:'target_required'})
    const {body}=await readResponse(request,
      '/api/repos?'+new URLSearchParams({owner:target.owner,repo:target.name}),signal)
    return parseScopedRepository(body,target)
  }
  async function getIssues(owner:string,repo:string,signal:AbortSignal){
    const {body,response}=await readScopedResponse(request,'project-issues:'+owner.toLowerCase()+'/'+repo.toLowerCase(),
      '/api/issues?'+new URLSearchParams({owner,repo}),signal)
    return withRepositoryAccess(parseIssues(body),repositoryAccess(response))
  }
  async function getReadyIssues(owner:string,repo:string,signal:AbortSignal){
    const {body,response}=await readScopedResponse(request,'project-issues:'+owner.toLowerCase()+'/'+repo.toLowerCase(),'/api/issues?'+new URLSearchParams({owner,repo,view:'ready'}),signal)
    const value=responseObject(body),readiness=parseProjectReadEvidence(value.readiness,owner,repo,response)
    if(Object.keys(value).some(k=>!['issues','readiness'].includes(k)))throw requestFailure('Issue 列表响应无效',502)
    const items=parseIssues(value)
    if(items.some(item=>!trustedCreatedIssueUrl(item.html_url,item.number,{owner,name:repo,full_name:owner+'/'+repo})))throw requestFailure('Issue 来源无法确认',502)
    return Object.assign(withRepositoryAccess(items,readiness.repositoryAccess),{readiness})
  }
  async function getSession(signal:AbortSignal){return readSessionStatus(signal,request)}
  async function verify(owner:string,repo:string,signal:AbortSignal,actor?:number){
    return parseVerification(await readRepositoryVerification(request,owner,repo,signal,actor))
  }
  async function createIssue(repo:Repo,title:string,content:string,signal:AbortSignal,channel?:string,context?:IssueCreateContext|ChannelCreateContext){
    if(!context||!Number.isSafeInteger(context.actorId)||context.actorId<=0)throw requestFailure('请重新核验当前 GitHub 账号',400,{state:'invalid_actor',outcomeUnknown:false})
    let response:Response
    try{response=await request('/api/github-issue-create',{
      method:'POST',credentials:'same-origin',cache:'no-store',signal,
      headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
      body:JSON.stringify({owner:repo.owner,repo:repo.name,title,body:content,actorId:context.actorId,...(channel?{channel,branch:(context as ChannelCreateContext).branch,expectedHeadSha:(context as ChannelCreateContext).expectedHeadSha,expectedFileSha:(context as ChannelCreateContext).expectedFileSha}:{})}),
    })}catch{throw requestFailure('创建结果未知，请先去 GitHub 检查再决定是否重试',502)}
    let payload:unknown
    try{payload=await response.json()}
    catch{throw requestFailure('创建结果无法核实，请先去 GitHub 检查',502)}
    const data=record(payload)
    if(!response.ok){
      const allowed:Record<string,number[]>={account_installation_required:[403],account_installation_suspended:[403],account_installation_unknown:[401,403,429,502,503],rejected:[400,401,403,404,405,409,410,413,415,422,429],preflight_failed:[502,503],invalid_actor:[400],actor_changed:[403],project_unavailable:[409],stale_preview:[409],channel_already_active:[409]}
      const state=typeof data?.state==='string'?data.state:''
      const active=state==='channel_already_active'
      const match=active&&channel&&typeof data?.path==='string'?/^\/([^/]+)\/([^/]+)\/issues\/([1-9]\d*)$/.exec(data.path):null
      const validActive=!!match&&match[1].toLowerCase()===repo.owner.toLowerCase()&&match[2].toLowerCase()===repo.name.toLowerCase()&&Number.isSafeInteger(Number(match[3]))
      if(data?.outcomeUnknown===false&&typeof data.error==='string'&&data.error.trim()&&Object.hasOwn(allowed,state)&&allowed[state].includes(response.status)&&
        (data.relogin===undefined||data.relogin===true&&response.status===401)&&(!active||validActive)&&
        Object.keys(data).every(key=>['error','state','outcomeUnknown','relogin',...(active?['path']:[])].includes(key))){
        // Known preflight/remote rejection: even a 502 preflight is safe to unlock.
        const failure=requestFailure(data.error,response.status,{state,relogin:data.relogin===true,outcomeUnknown:false,...readRateLimitDetails(response)})
        if(validActive&&match)Object.assign(failure,{activeIssue:Number(match[3])})
        throw failure
      }
      throw requestFailure('创建结果未知，请先去 GitHub 检查',502,{outcomeUnknown:true})
    }
    const issue=record(data?.issue),result=record(data?.channel)
    if(response.status!==201||!data||Object.keys(data).some(k=>!['issue','channel','outcomeUnknown'].includes(k))||
      (data.outcomeUnknown!==undefined&&data.outcomeUnknown!==false)||!issue||issue.title!==title.trim()||
      typeof issue.number!=='number'||typeof issue.html_url!=='string'||!trustedCreatedIssueUrl(issue.html_url,issue.number,repo)||
      Object.keys(issue).some(k=>!['number','title','html_url'].includes(k))||
      (channel?(!result||result.label!==channel||(typeof result.state!=='string'||!['associated','not_associated','unconfirmed'].includes(result.state))||Object.keys(result).some(k=>!['label','state'].includes(k))):data.channel!==undefined))
      throw requestFailure('创建结果无法核实，请先去 GitHub 检查',502,{outcomeUnknown:true})
    return {number:issue.number,html_url:issue.html_url,...(channel?{channelState:result!.state as CreatedChannelState}:{})}
  }
  return Object.freeze({getRepositories,getIssues,getReadyIssues,getSession,getAppSession:(signal:AbortSignal)=>readAppSession(signal,request),verify,createIssue})
}
export const repoIssuesApi=createRepoIssuesApi()
