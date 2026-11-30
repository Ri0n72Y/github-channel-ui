import { repositoryAccess, withRepositoryAccess, type ReadEvidence } from '../../github-access/src/repository-access'
import {readSessionPayload} from '../../github-access/src/access'
import {stableActor} from '../../shared/src/write-check'
import type {VentureConfig} from '../../repo-home/src/venture-domain.mjs'
export type ConfigLabelPlan = {
  createLabels: ReadonlyArray<{ name: string }>
  removeIssueLabels: ReadonlyArray<{ number: number; labels: readonly string[] }>
  impact: { definitions: number; issues: number; removals: number }
  hasChanges: boolean
  requiresConfirmation: boolean
}
export type ConfigCapability = {
  state: string
  user?: { login: string; id: number }
  userPermissions?: { pull: boolean; triage: boolean; push: boolean; maintain: boolean; admin: boolean }
  appPermissions?: Record<string, string>
  protectedBranch?: boolean
  branchHead?: string
  canSaveConfig?: boolean
  canInitialize?:boolean
  canPublish?:boolean
  canCreateLabels?: boolean
  canRemoveLabels?: boolean
  missingAppPermissions?: readonly string[]
  error?: string
}
export type ConfigSnapshot = ReadEvidence & {
  state: string
  branch?: string
  headSha?: string
  fileSha?: string | null
  configText?: string | null
  config?: { state: string; defaultPreview?: string; error?: string; namespaces?: Record<string, string[]> }
  snapshotId?: string
  counts?: { labels: number; issueObjects: number }
  plan?: ConfigLabelPlan | null
  capability?: ConfigCapability
  prUrl?: string
  error?: string
  importPreview?:{data:Pick<VentureConfig,'team'|'namespaces'>;importId:string;source:string}
}
export type ConfigActionResult = {
  state: string
  error?: string
  prUrl?: string
  prNumber?: number
  branch?: string
  branchUrl?: string
  commitSha?: string
  fileSha?: string
  headSha?: string
  requestedBy?: string
  createdLabels?: readonly string[]
  removedAssociations?: number | ReadonlyArray<{ number: number; label: string }>
  failed?: ReadonlyArray<{ kind: string; error: string; stage?: string; name?: string;
    number?: number; label?: string; retryAfter?: string | null }>
  pending?: ReadonlyArray<{ readonly number: number; readonly labels: readonly string[] }> |
    ConfigLabelPlan | null
  retryAfter?: string | null
  previewId?: string
  requiresRefresh?: boolean
  noChanges?: boolean
  reconciled?: boolean
  operation?:string
  issueNumber?:number
  issueUrl?:string
  outcomeUnknown?:boolean
  comment?:{id:number;body:string;createdAt:string;updatedAt:string;author:string|null;url:string}
}

import { browserRequest, readResponse, record, requestFailure, requestState,
  responseObject, type RequestFn } from '../../shared/src/browser-http'

export type ConfigViewKind='venture'|'import'|'capability'
export type VentureWriteContext={actorId:number;branch:string;expectedHeadSha:string;expectedFileSha:string|null}
export type ModuleSummary=ReadEvidence&{branch:string;modules:Record<'venture'|'labourchain'|'topic',{implemented:boolean;state:string;error?:string}>}
export interface RepoConfigApi {
  readonly get:(owner:string,repo:string,signal:AbortSignal,view?:ConfigViewKind)=>Promise<ConfigSnapshot>
  readonly getSummary:(owner:string,repo:string,signal:AbortSignal)=>Promise<ModuleSummary>
  readonly getSessionActor:(signal:AbortSignal)=>Promise<number|null>
  readonly save:(owner:string,repo:string,content:string,head:string,file:string|null,signal:AbortSignal,context?:VentureWriteContext)=>Promise<ConfigActionResult>
  readonly sync:(owner:string,repo:string,previewId:string,confirmed:boolean,signal:AbortSignal,context?:VentureWriteContext)=>Promise<ConfigActionResult>
  readonly initialize:(owner:string,repo:string,operation:string,importId:string,issueNumber:number|undefined,signal:AbortSignal,context:VentureWriteContext)=>Promise<ConfigActionResult>
  readonly checkInitialization:(owner:string,repo:string,operation:string,importId:string,signal:AbortSignal,context:VentureWriteContext)=>Promise<ConfigActionResult>
  readonly publish:(owner:string,repo:string,issueNumber:number,content:string,signal:AbortSignal,context:VentureWriteContext)=>Promise<ConfigActionResult>
}
export async function readVentureActor(signal:AbortSignal,request:RequestFn=browserRequest):Promise<number|null>{
  const value=record(await readSessionPayload(signal,request)),user=record(value?.user)
  if(value?.authenticated===false)return null
  if(value?.authenticated!==true||!stableActor(user?.id))throw Error('当前 GitHub 会话缺少稳定身份')
  return user.id
}
export function ventureContext(snapshot:ConfigSnapshot,actor:number):VentureWriteContext|null{
  return snapshot.capability?.user?.id===actor&&stableActor(actor)&&typeof snapshot.branch==='string'&&
    typeof snapshot.headSha==='string'&&/^[a-f\d]{40}$/i.test(snapshot.headSha)&&
    (snapshot.fileSha===null||typeof snapshot.fileSha==='string'&&/^[a-f\d]{40}$/i.test(snapshot.fileSha))
    ?{actorId:actor,branch:snapshot.branch,expectedHeadSha:snapshot.headSha,expectedFileSha:snapshot.fileSha}:null
}
export function configState(error: unknown): string { return requestState(error) }
export function configError(message: string,status: number,state='error'){
  return requestFailure(message,status,{state,outcomeUnknown:false})
}
function optionalString(value:unknown, field:string){
  if (value===undefined) return undefined
  if (typeof value!=='string')throw configError('Config 响应字段无效：'+field,502)
  return value
}
function optionalBool(value:unknown,field:string){
  if(value===undefined)return undefined
  if(typeof value!=='boolean')throw configError('Config 响应字段无效：'+field,502)
  return value
}
function parseCapability(value:unknown):ConfigCapability|undefined{
  if(value===undefined)return undefined
  const c=responseObject(value,'Config 权限状态无效'),user=c.user===undefined?null:responseObject(c.user)
  const userPermissions=record(c.userPermissions),appPermissions=record(c.appPermissions)
  return {
    state:typeof c.state==='string'?c.state:'error',
    ...(user&&typeof user.login==='string'&&stableActor(user.id)?
      {user:{login:user.login,id:user.id}}:{}),
    ...(userPermissions?{userPermissions:{
      pull:userPermissions.pull===true,triage:userPermissions.triage===true,
      push:userPermissions.push===true,maintain:userPermissions.maintain===true,
      admin:userPermissions.admin===true}}:{}),
    ...(appPermissions?{appPermissions:Object.fromEntries(
      Object.entries(appPermissions).filter((entry):entry is [string,string]=>
        typeof entry[1]==='string'))}:{}),
    ...(optionalBool(c.protectedBranch,'protectedBranch')===undefined?{}:
      {protectedBranch:optionalBool(c.protectedBranch,'protectedBranch')}),
    ...(optionalString(c.branchHead,'branchHead')?{branchHead:c.branchHead as string}:{}),
    ...(['canSaveConfig','canInitialize','canPublish','canCreateLabels','canRemoveLabels'] as const).reduce(
      (out,key)=>{const v=optionalBool(c[key],key);return v===undefined?out:{...out,[key]:v}},
      {} as Record<string,boolean>),
    ...(Array.isArray(c.missingAppPermissions)?{
      missingAppPermissions:c.missingAppPermissions.filter((p):p is string=>typeof p==='string')}:{}),
    ...(typeof c.error==='string'?{error:c.error}:{}),
  }
}
function parsePlan(value:unknown):ConfigLabelPlan|null|undefined{
  if(value===null)return null
  if(value===undefined)return undefined
  const p=responseObject(value,'Config Label 计划无效'),impact=responseObject(p.impact)
  if(!Array.isArray(p.createLabels)||!Array.isArray(p.removeIssueLabels)||
      typeof p.hasChanges!=='boolean'||typeof p.requiresConfirmation!=='boolean'||
      !Number.isSafeInteger(impact.definitions)||!Number.isSafeInteger(impact.issues)||
      !Number.isSafeInteger(impact.removals))throw configError('Config Label 计划无效',502)
  return {
    createLabels:p.createLabels.map(v=>{const row=responseObject(v);if(typeof row.name!=='string'||!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(row.name))
      throw configError('Config Label 名称无效',502);return {name:row.name}}),
    removeIssueLabels:p.removeIssueLabels.map(v=>{const row=responseObject(v)
      if(!Number.isSafeInteger(row.number)||!Array.isArray(row.labels)||
        row.labels.some(x=>typeof x!=='string'||!x.toLowerCase().startsWith('channel:')))throw configError('Config Issue Label 无效',502)
      return {number:row.number as number,labels:row.labels as string[]}}),
    impact:{definitions:impact.definitions as number,issues:impact.issues as number,
      removals:impact.removals as number},
    hasChanges:p.hasChanges,requiresConfirmation:p.requiresConfirmation,
  }
}
function parseSnapshot(value:unknown):ConfigSnapshot{
  const s=responseObject(value,'Config 响应格式无效')
  if(typeof s.state!=='string')throw configError('Config 状态无效',502)
  const config=s.config===undefined?undefined:responseObject(s.config)
  const counts=s.counts===undefined?undefined:responseObject(s.counts)
  const namespaces=config?record(config.namespaces):null
  const imported=s.importPreview===undefined?null:responseObject(s.importPreview)
  if(imported&&(!record(imported.data)||typeof imported.importId!=='string'||!/^[a-f0-9]{64}$/.test(imported.importId)||typeof imported.source!=='string'))throw configError('Venture 迁移预览无效',502)
  return {
    state:s.state,
    ...(optionalString(s.branch,'branch')===undefined?{}:{branch:s.branch as string}),
    ...(s.headSha===null||optionalString(s.headSha,'headSha')===undefined?{}:{headSha:s.headSha as string}),
    ...(s.fileSha===null?{fileSha:null}:optionalString(s.fileSha,'fileSha')===undefined?
      {}:{fileSha:s.fileSha as string}),
    ...(s.configText===null?{configText:null}:optionalString(s.configText,'configText')===undefined?
      {}:{configText:s.configText as string}),
    ...(config?{config:{
      state:typeof config.state==='string'?config.state:'error',
      ...(optionalString(config.defaultPreview,'defaultPreview')?{defaultPreview:config.defaultPreview as string}:{}),
      ...(optionalString(config.error,'error')?{error:config.error as string}:{}),
      ...(namespaces?{namespaces:Object.fromEntries(
        Object.entries(namespaces).map(([key,value])=>{
          if(!Array.isArray(value)||value.some(x=>typeof x!=='string'))
            throw configError('Config 命名空间响应无效',502)
          return [key,value as string[]]
        }))}:{}),
    }}:{}),
    ...(optionalString(s.snapshotId,'snapshotId')?{snapshotId:s.snapshotId as string}:{}),
    ...(counts?{counts:{
      labels:Number.isSafeInteger(counts.labels)?counts.labels as number:0,
      issueObjects:Number.isSafeInteger(counts.issueObjects)?counts.issueObjects as number:0,
    }}:{}),
    ...(s.plan!==undefined?{plan:parsePlan(s.plan)}:{}),
    ...(imported?{importPreview:{data:imported.data as Pick<VentureConfig,'team'|'namespaces'>,importId:imported.importId as string,source:imported.source as string}}:{}),
    ...(s.capability!==undefined?{capability:parseCapability(s.capability)}:{}),
    ...(optionalString(s.prUrl,'prUrl')?{prUrl:s.prUrl as string}:{}),
    ...(optionalString(s.error,'error')?{error:s.error as string}:{}),
  }
}
/** @summary Reject malformed optional wire fields before any value reaches React. */
function optionalActionNumber(value:unknown,field:string):number|undefined{
  if(value===undefined)return undefined
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)
    throw configError('Config 写入数字字段无效：'+field,502)
  return value
}
function nullableActionString(value:unknown,field:string):string|null|undefined{
  if(value===null)return null
  return optionalString(value,field)
}
function parseFailed(value:unknown):ConfigActionResult['failed']{
  if(value===undefined)return undefined
  if(!Array.isArray(value))throw configError('Config 部分失败列表无效',502)
  return value.map(item=>{
    const row=responseObject(item,'Config 部分失败项无效')
    if(typeof row.kind!=='string'||typeof row.error!=='string')
      throw configError('Config 部分失败项字段无效',502)
    const number=optionalActionNumber(row.number,'failed.number')
    return {
      kind:row.kind,error:row.error,
      ...(optionalString(row.stage,'failed.stage')===undefined?{}:
        {stage:row.stage as string}),
      ...(optionalString(row.name,'failed.name')===undefined?{}:
        {name:row.name as string}),
      ...(number===undefined?{}:{number}),
      ...(optionalString(row.label,'failed.label')===undefined?{}:
        {label:row.label as string}),
      ...(row.retryAfter===undefined?{}:
        {retryAfter:nullableActionString(row.retryAfter,'failed.retryAfter')}),
    }
  })
}
function parseRemovedAssociations(value:unknown):ConfigActionResult['removedAssociations']{
  if(value===undefined)return undefined
  if(typeof value==='number')return optionalActionNumber(value,'removedAssociations')
  if(!Array.isArray(value))throw configError('Config 移除关联结果无效',502)
  return value.map(item=>{
    const row=responseObject(item,'Config 移除关联项无效')
    if(typeof row.label!=='string')throw configError('Config 移除关联标签无效',502)
    const number=optionalActionNumber(row.number,'removedAssociations.number')
    if(number===undefined||number===0)throw configError('Config 移除关联编号无效',502)
    return {number,label:row.label}
  })
}
function parsePending(value:unknown):ConfigActionResult['pending']{
  if(value===undefined)return undefined
  if(value===null)return null
  if(!Array.isArray(value))return parsePlan(value)
  return value.map(item=>{
    const row=responseObject(item,'Config 待处理项无效')
    const number=optionalActionNumber(row.number,'pending.number')
    if(number===undefined||number===0||!Array.isArray(row.labels)||
      row.labels.some(label=>typeof label!=='string'))
      throw configError('Config 待处理关联无效',502)
    return {number,labels:[...row.labels] as string[]}
  })
}
/** @summary Require a recognized action-specific outcome before trusting a successful POST. */
function validPullRequestUrl(value:unknown):boolean{
  if(typeof value!=='string')return false
  try{
    const url=new URL(value)
    return url.protocol==='https:'&&url.hostname==='github.com'&&
      !url.username&&!url.password&&
      /^\/[^/]+\/[^/]+\/pull\/[1-9][0-9]*$/.test(url.pathname)
  }catch{return false}
}
function parseAction(value:unknown,action:'save_config'|'sync_labels'):ConfigActionResult{
  const data=responseObject(value,'Config 写入响应无效')
  if(typeof data.state!=='string')throw configError('Config 写入状态无效',502)
  const result:ConfigActionResult={state:data.state}
  const strings=['prUrl','branch','branchUrl','commitSha','fileSha',
    'headSha','requestedBy','error','previewId'] as const
  for(const key of strings){
    const value=optionalString(data[key],key)
    if(value!==undefined)Object.assign(result,{[key]:value})
  }
  const prNumber=optionalActionNumber(data.prNumber,'prNumber')
  if(prNumber!==undefined){
    if(prNumber===0)throw configError('Config PR 编号无效',502)
    Object.assign(result,{prNumber})
  }
  const retryAfter=nullableActionString(data.retryAfter,'retryAfter')
  if(retryAfter!==undefined)Object.assign(result,{retryAfter})
  for(const key of ['noChanges','reconciled','requiresRefresh'] as const){
    const value=optionalBool(data[key],key)
    if(value!==undefined)Object.assign(result,{[key]:value})
  }
  if(data.createdLabels!==undefined){
    if(!Array.isArray(data.createdLabels)||
      data.createdLabels.some(label=>typeof label!=='string'))
      throw configError('Config Label 写入结果无效',502)
    Object.assign(result,{createdLabels:[...data.createdLabels] as string[]})
  }
  const removedAssociations=parseRemovedAssociations(data.removedAssociations)
  if(removedAssociations!==undefined)Object.assign(result,{removedAssociations})
  const failed=parseFailed(data.failed)
  if(failed!==undefined)Object.assign(result,{failed})
  const pending=parsePending(data.pending)
  if(pending!==undefined)Object.assign(result,{pending})
  const state=result.state
  if(action==='save_config'){
    if(state==='awaiting_pr_merge'){
      if(!validPullRequestUrl(result.prUrl))throw configError('维护 PR 地址缺失或无效',502)
    }else if(state==='sync_pending'){
      if(typeof result.commitSha!=='string'||!/^[a-f0-9]{40}$/i.test(result.commitSha)||
        typeof result.fileSha!=='string'||!/^[a-f0-9]{40}$/i.test(result.fileSha))
        throw configError('Config Commit 结果缺少有效 SHA',502)
    }else if(state==='ready'){
      if(result.noChanges!==true)throw configError('Config 无变更确认缺失',502)
    }else if(state==='partial_failure'){
      if(!result.error)throw configError('Config 部分失败信息缺失',502)
    }else throw configError('Config 写入状态无效',502)
  }else if(state==='ready'){
    if(!Array.isArray(result.createdLabels)||result.removedAssociations===undefined)
      throw configError('Label 同步成功结果不完整',502)
  }else if(state==='partial_failure'){
    if(!result.failed?.length)throw configError('Label 同步部分失败信息缺失',502)
  }else throw configError('Label 同步状态无效',502)
  return result
}

const sameRepo=(url:unknown,owner:string,repo:string,suffix:RegExp):url is string=>{
  if(typeof url!=='string'||/[\s\\%]/u.test(url))return false
  const base='https://github.com/'+owner+'/'+repo
  return url.slice(0,base.length).toLowerCase()===base.toLowerCase()&&suffix.test(url.slice(base.length))
}
const SHA=/^[a-f0-9]{40}$/i
export function definitiveVentureRejection(error:unknown){return error instanceof Error&&'outcomeUnknown' in error&&error.outcomeUnknown===false}
function parseResult(value:unknown,action:string,owner:string,repo:string,operation?:string,issueNumber?:number):ConfigActionResult{
  const data=responseObject(value)
  let result:ConfigActionResult
  if(action==='check_initialize'){
    if(data.operation!==operation||data.outcomeUnknown!==true||!['operation_found','operation_not_found'].includes(String(data.state)))throw Error('初始化核查结果无效')
    if(data.state==='operation_not_found'){
      if(Object.keys(data).some(k=>!['state','operation','outcomeUnknown'].includes(k)))throw Error('初始化核查结果矛盾')
      return {state:'operation_not_found',operation,outcomeUnknown:true}
    }
    if(!stableActor(data.issueNumber)||!sameRepo(data.issueUrl,owner,repo,new RegExp('^/issues/'+data.issueNumber+'
    if(data.state==='partial_failure'){
      if(typeof data.error!=='string'||data.outcomeUnknown!==true)throw Error('运营发布响应不完整')
      if(data.issueUrl!==undefined&&!sameRepo(data.issueUrl,owner,repo,new RegExp('^/issues/'+issueNumber+'
    }else{
      const c=responseObject(data.comment)
      if(data.state!=='published'||!stableActor(c.id)||typeof c.body!=='string'||typeof c.createdAt!=='string'||typeof c.updatedAt!=='string'||
        !Number.isFinite(Date.parse(c.createdAt))||!Number.isFinite(Date.parse(c.updatedAt))||(c.author!==null&&typeof c.author!=='string')||
        !sameRepo(c.url,owner,repo,new RegExp('^/issues/'+issueNumber+'#issuecomment-'+c.id+'$')))throw Error('运营评论来源无效')
      result={state:'published',comment:{id:c.id,body:c.body,createdAt:c.createdAt,updatedAt:c.updatedAt,author:c.author as string|null,url:c.url}}
    }
  }else result=parseAction(data,action==='sync_labels'?'sync_labels':'save_config')
  if(data.outcomeUnknown!==undefined){
    if(typeof data.outcomeUnknown!=='boolean'||data.outcomeUnknown===true&&result.state!=='partial_failure')throw Error('Venture 写入状态矛盾')
    result.outcomeUnknown=data.outcomeUnknown
  }
  if(result.prUrl!==undefined&&!sameRepo(result.prUrl,owner,repo,/^\/pull\/[1-9]\d*$/))throw Error('维护 PR 来源无效')
  if(result.branchUrl!==undefined&&(!sameRepo(result.branchUrl,owner,repo,/^\/tree\/[a-z\d._/-]+$/i)||result.branchUrl.split('/').some(x=>x==='..'||x==='.')))throw Error('维护分支来源无效')
  if(result.commitSha!==undefined&&!SHA.test(result.commitSha))throw Error('提交 SHA 无效')
  if(result.fileSha!==undefined&&!SHA.test(result.fileSha))throw Error('文件 SHA 无效')
  if(result.failed?.some(x=>x.label!==undefined&&!x.label.toLowerCase().startsWith('channel:')||x.name!==undefined&&!x.name.toLowerCase().startsWith('channel:'))||Array.isArray(result.pending)&&result.pending.some(x=>x.labels.some((l:string)=>!l.toLowerCase().startsWith('channel:')))||result.createdLabels?.some(x=>!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(x))||Array.isArray(result.removedAssociations)&&result.removedAssociations.some(x=>!x.label.toLowerCase().startsWith('channel:')))throw Error('返回了非 Channel Label 操作')
  if(operation!==undefined){
    if(data.operation!==operation)throw Error('初始化操作标识不匹配')
    result.operation=operation
    if(data.issueNumber!==undefined){
      if(!stableActor(data.issueNumber)||!sameRepo(data.issueUrl,owner,repo,new RegExp('^/issues/'+data.issueNumber+'$'))||
        issueNumber!==undefined&&data.issueNumber!==issueNumber)throw Error('初始化 Issue 来源无效')
      result.issueNumber=data.issueNumber;result.issueUrl=data.issueUrl
    }else if(result.state!=='partial_failure')throw Error('初始化结果缺少运营 Issue')
  }
  return result
}
function params(owner:string,repo:string,extra:Record<string,string>={}){return new URLSearchParams({owner,repo,...extra}).toString()}
export function createRepoConfigApi(request:RequestFn=browserRequest):Readonly<RepoConfigApi>{
  async function get(owner:string,repo:string,signal:AbortSignal,view:ConfigViewKind='venture'){
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view}),signal)
    return withRepositoryAccess(parseSnapshot(body),repositoryAccess(response))
  }
  async function getSummary(owner:string,repo:string,signal:AbortSignal):Promise<ModuleSummary>{
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view:'summary'}),signal)
    const data=responseObject(body),modules=responseObject(data.modules)
    if(data.state!=='ready'||typeof data.branch!=='string')throw Error('模块配置状态响应无效')
    const parsed={} as ModuleSummary['modules']
    for(const name of ['venture','labourchain','topic'] as const){
      const item=responseObject(modules[name])
      if(item.implemented!==(name!=='labourchain')||!['config_missing','ready','invalid_config','error'].includes(String(item.state)))throw Error('模块配置状态响应无效')
      parsed[name]={implemented:item.implemented as boolean,state:item.state as string,...(typeof item.error==='string'?{error:item.error}:{})}
    }
    return withRepositoryAccess({branch:data.branch,modules:parsed},repositoryAccess(response))
  }
  async function mutate(owner:string,repo:string,action:string,context:VentureWriteContext|undefined,fields:Record<string,unknown>,signal:AbortSignal){
    if(!context||!stableActor(context.actorId)||!SHA.test(context.expectedHeadSha)||typeof context.branch!=='string')
      throw requestFailure('请重新核验当前账号与 Venture 版本',409,{outcomeUnknown:false})
    let response:Response,data:Record<string,unknown>|null
    try{
      response=await request(action==='publish_update'?'/api/repo-feed':'/api/repo-config',{
        method:'POST',signal,credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
        body:JSON.stringify({action,owner,repo,...context,confirmed:true,...fields})})
      data=record(await response.json())
    }catch{throw requestFailure('Venture 写入结果未知，请核查 GitHub',502,{outcomeUnknown:true})}
    if(!response.ok){
      const rejection:Record<string,readonly number[]>={rejected:[400,401,403,404,405,409,410,413,415,422,429],preflight_failed:[502,503],unauthenticated:[401],permission_denied:[403],user_permission_missing:[403],repo_access_required:[403],actor_changed:[403],invalid_target:[400,409],stale_preview:[409],source_invalid:[409],snapshot_incomplete:[409],permission_check_failed:[409,502],protection_unknown:[409,502],invalid_import:[422],invalid_config:[422],confirmation_required:[400]}
      if(data?.outcomeUnknown===false&&typeof data.state==='string'&&Object.hasOwn(rejection,data.state)&&rejection[data.state].includes(response.status)&&typeof data.error==='string'&&data.error.trim()&&
        Object.keys(data).every(key=>['state','error','outcomeUnknown'].includes(key)))
        throw requestFailure(data.error,response.status,{state:data.state,outcomeUnknown:false})
      throw requestFailure('Venture 写入结果未知，请核查 GitHub',response.status,{outcomeUnknown:true})
    }
    try{return parseResult(data,action,owner,repo,typeof fields.operation==='string'?fields.operation:undefined,typeof fields.issueNumber==='number'?fields.issueNumber:undefined)}
    catch(error){throw requestFailure(error instanceof Error?error.message:'Venture 写入响应无效',502,{outcomeUnknown:true})}
  }
  return Object.freeze({get,getSummary,getSessionActor:(signal:AbortSignal)=>readVentureActor(signal,request),
    save:(owner:string,repo:string,content:string,head:string,file:string|null,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'save_config',context,{content,expectedHeadSha:head,expectedFileSha:file},signal),
    sync:(owner:string,repo:string,previewId:string,confirmed:boolean,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'sync_labels',context,{previewId,confirmRemovals:confirmed},signal),
    initialize:(owner:string,repo:string,operation:string,importId:string,issueNumber:number|undefined,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,issueNumber===undefined?'initialize':'resume_initialize',context,{operation,importId,...(issueNumber===undefined?{}:{issueNumber})},signal),
    checkInitialization:(owner:string,repo:string,operation:string,importId:string,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,'check_initialize',context,{operation,importId},signal),
    publish:(owner:string,repo:string,issueNumber:number,content:string,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,'publish_update',context,{issueNumber,content},signal),
  })
}
export const repoConfigApi=createRepoConfigApi()
))||Object.keys(data).some(k=>!['state','operation','outcomeUnknown','issueNumber','issueUrl'].includes(k)))throw Error('原运营 Issue 来源无效')
    return {state:'operation_found',operation,issueNumber:data.issueNumber,issueUrl:data.issueUrl,outcomeUnknown:true}
  }
  if(action==='publish_update'){
    if(data.state==='partial_failure'){
      if(typeof data.error!=='string'||data.outcomeUnknown!==true)throw Error('运营发布响应不完整')
      result={state:'partial_failure',error:data.error,outcomeUnknown:true}
    }else{
      const c=responseObject(data.comment)
      if(data.state!=='published'||!stableActor(c.id)||typeof c.body!=='string'||typeof c.createdAt!=='string'||typeof c.updatedAt!=='string'||
        !Number.isFinite(Date.parse(c.createdAt))||!Number.isFinite(Date.parse(c.updatedAt))||(c.author!==null&&typeof c.author!=='string')||
        !sameRepo(c.url,owner,repo,new RegExp('^/issues/'+issueNumber+'#issuecomment-'+c.id+'$')))throw Error('运营评论来源无效')
      result={state:'published',comment:{id:c.id,body:c.body,createdAt:c.createdAt,updatedAt:c.updatedAt,author:c.author as string|null,url:c.url}}
    }
  }else result=parseAction(data,action==='sync_labels'?'sync_labels':'save_config')
  if(data.outcomeUnknown!==undefined){
    if(typeof data.outcomeUnknown!=='boolean'||data.outcomeUnknown===true&&result.state!=='partial_failure')throw Error('Venture 写入状态矛盾')
    result.outcomeUnknown=data.outcomeUnknown
  }
  if(result.prUrl!==undefined&&!sameRepo(result.prUrl,owner,repo,/^\/pull\/[1-9]\d*$/))throw Error('维护 PR 来源无效')
  if(result.branchUrl!==undefined&&(!sameRepo(result.branchUrl,owner,repo,/^\/tree\/[a-z\d._/-]+$/i)||result.branchUrl.split('/').some(x=>x==='..'||x==='.')))throw Error('维护分支来源无效')
  if(result.commitSha!==undefined&&!SHA.test(result.commitSha))throw Error('提交 SHA 无效')
  if(result.fileSha!==undefined&&!SHA.test(result.fileSha))throw Error('文件 SHA 无效')
  if(result.failed?.some(x=>x.label!==undefined&&!x.label.toLowerCase().startsWith('channel:')||x.name!==undefined&&!x.name.toLowerCase().startsWith('channel:'))||Array.isArray(result.pending)&&result.pending.some(x=>x.labels.some((l:string)=>!l.toLowerCase().startsWith('channel:')))||result.createdLabels?.some(x=>!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(x))||Array.isArray(result.removedAssociations)&&result.removedAssociations.some(x=>!x.label.toLowerCase().startsWith('channel:')))throw Error('返回了非 Channel Label 操作')
  if(operation!==undefined){
    if(data.operation!==operation)throw Error('初始化操作标识不匹配')
    result.operation=operation
    if(data.issueNumber!==undefined){
      if(!stableActor(data.issueNumber)||!sameRepo(data.issueUrl,owner,repo,new RegExp('^/issues/'+data.issueNumber+'$'))||
        issueNumber!==undefined&&data.issueNumber!==issueNumber)throw Error('初始化 Issue 来源无效')
      result.issueNumber=data.issueNumber;result.issueUrl=data.issueUrl
    }else if(result.state!=='partial_failure')throw Error('初始化结果缺少运营 Issue')
  }
  return result
}
function params(owner:string,repo:string,extra:Record<string,string>={}){return new URLSearchParams({owner,repo,...extra}).toString()}
export function createRepoConfigApi(request:RequestFn=browserRequest):Readonly<RepoConfigApi>{
  async function get(owner:string,repo:string,signal:AbortSignal,view:ConfigViewKind='venture'){
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view}),signal)
    return withRepositoryAccess(parseSnapshot(body),repositoryAccess(response))
  }
  async function getSummary(owner:string,repo:string,signal:AbortSignal):Promise<ModuleSummary>{
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view:'summary'}),signal)
    const data=responseObject(body),modules=responseObject(data.modules)
    if(data.state!=='ready'||typeof data.branch!=='string')throw Error('模块配置状态响应无效')
    const parsed={} as ModuleSummary['modules']
    for(const name of ['venture','labourchain','topic'] as const){
      const item=responseObject(modules[name])
      if(item.implemented!==(name!=='labourchain')||!['config_missing','ready','invalid_config','error'].includes(String(item.state)))throw Error('模块配置状态响应无效')
      parsed[name]={implemented:item.implemented as boolean,state:item.state as string,...(typeof item.error==='string'?{error:item.error}:{})}
    }
    return withRepositoryAccess({branch:data.branch,modules:parsed},repositoryAccess(response))
  }
  async function mutate(owner:string,repo:string,action:string,context:VentureWriteContext|undefined,fields:Record<string,unknown>,signal:AbortSignal){
    if(!context||!stableActor(context.actorId)||!SHA.test(context.expectedHeadSha)||typeof context.branch!=='string')
      throw requestFailure('请重新核验当前账号与 Venture 版本',409,{outcomeUnknown:false})
    let response:Response,data:Record<string,unknown>|null
    try{
      response=await request(action==='publish_update'?'/api/repo-feed':'/api/repo-config',{
        method:'POST',signal,credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
        body:JSON.stringify({action,owner,repo,...context,confirmed:true,...fields})})
      data=record(await response.json())
    }catch{throw requestFailure('Venture 写入结果未知，请核查 GitHub',502,{outcomeUnknown:true})}
    if(!response.ok){
      if(data?.outcomeUnknown===false&&[400,401,403,404,405,409,410,413,415,422,429,502,503].includes(response.status)&&typeof data.state==='string'&&typeof data.error==='string'&&data.error.trim()&&
        Object.keys(data).every(key=>['state','error','outcomeUnknown'].includes(key)))
        throw requestFailure(data.error,response.status,{state:data.state,outcomeUnknown:false})
      throw requestFailure('Venture 写入结果未知，请核查 GitHub',response.status,{outcomeUnknown:true})
    }
    try{return parseResult(data,action,owner,repo,typeof fields.operation==='string'?fields.operation:undefined,typeof fields.issueNumber==='number'?fields.issueNumber:undefined)}
    catch(error){throw requestFailure(error instanceof Error?error.message:'Venture 写入响应无效',502,{outcomeUnknown:true})}
  }
  return Object.freeze({get,getSummary,getSessionActor:(signal:AbortSignal)=>readVentureActor(signal,request),
    save:(owner:string,repo:string,content:string,head:string,file:string|null,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'save_config',context,{content,expectedHeadSha:head,expectedFileSha:file},signal),
    sync:(owner:string,repo:string,previewId:string,confirmed:boolean,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'sync_labels',context,{previewId,confirmRemovals:confirmed},signal),
    initialize:(owner:string,repo:string,operation:string,importId:string,issueNumber:number|undefined,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,issueNumber===undefined?'initialize':'resume_initialize',context,{operation,importId,...(issueNumber===undefined?{}:{issueNumber})},signal),
    publish:(owner:string,repo:string,issueNumber:number,content:string,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,'publish_update',context,{issueNumber,content},signal),
  })
}
export const repoConfigApi=createRepoConfigApi()
)))throw Error('运营核查来源无效')
      result={state:'partial_failure',error:data.error,outcomeUnknown:true,...(typeof data.issueUrl==='string'?{issueUrl:data.issueUrl}:{})}
    }else{
      const c=responseObject(data.comment)
      if(data.state!=='published'||!stableActor(c.id)||typeof c.body!=='string'||typeof c.createdAt!=='string'||typeof c.updatedAt!=='string'||
        !Number.isFinite(Date.parse(c.createdAt))||!Number.isFinite(Date.parse(c.updatedAt))||(c.author!==null&&typeof c.author!=='string')||
        !sameRepo(c.url,owner,repo,new RegExp('^/issues/'+issueNumber+'#issuecomment-'+c.id+'$')))throw Error('运营评论来源无效')
      result={state:'published',comment:{id:c.id,body:c.body,createdAt:c.createdAt,updatedAt:c.updatedAt,author:c.author as string|null,url:c.url}}
    }
  }else result=parseAction(data,action==='sync_labels'?'sync_labels':'save_config')
  if(data.outcomeUnknown!==undefined){
    if(typeof data.outcomeUnknown!=='boolean'||data.outcomeUnknown===true&&result.state!=='partial_failure')throw Error('Venture 写入状态矛盾')
    result.outcomeUnknown=data.outcomeUnknown
  }
  if(result.prUrl!==undefined&&!sameRepo(result.prUrl,owner,repo,/^\/pull\/[1-9]\d*$/))throw Error('维护 PR 来源无效')
  if(result.branchUrl!==undefined&&(!sameRepo(result.branchUrl,owner,repo,/^\/tree\/[a-z\d._/-]+$/i)||result.branchUrl.split('/').some(x=>x==='..'||x==='.')))throw Error('维护分支来源无效')
  if(result.commitSha!==undefined&&!SHA.test(result.commitSha))throw Error('提交 SHA 无效')
  if(result.fileSha!==undefined&&!SHA.test(result.fileSha))throw Error('文件 SHA 无效')
  if(result.failed?.some(x=>x.label!==undefined&&!x.label.toLowerCase().startsWith('channel:')||x.name!==undefined&&!x.name.toLowerCase().startsWith('channel:'))||Array.isArray(result.pending)&&result.pending.some(x=>x.labels.some((l:string)=>!l.toLowerCase().startsWith('channel:')))||result.createdLabels?.some(x=>!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(x))||Array.isArray(result.removedAssociations)&&result.removedAssociations.some(x=>!x.label.toLowerCase().startsWith('channel:')))throw Error('返回了非 Channel Label 操作')
  if(operation!==undefined){
    if(data.operation!==operation)throw Error('初始化操作标识不匹配')
    result.operation=operation
    if(data.issueNumber!==undefined){
      if(!stableActor(data.issueNumber)||!sameRepo(data.issueUrl,owner,repo,new RegExp('^/issues/'+data.issueNumber+'$'))||
        issueNumber!==undefined&&data.issueNumber!==issueNumber)throw Error('初始化 Issue 来源无效')
      result.issueNumber=data.issueNumber;result.issueUrl=data.issueUrl
    }else if(result.state!=='partial_failure')throw Error('初始化结果缺少运营 Issue')
  }
  return result
}
function params(owner:string,repo:string,extra:Record<string,string>={}){return new URLSearchParams({owner,repo,...extra}).toString()}
export function createRepoConfigApi(request:RequestFn=browserRequest):Readonly<RepoConfigApi>{
  async function get(owner:string,repo:string,signal:AbortSignal,view:ConfigViewKind='venture'){
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view}),signal)
    return withRepositoryAccess(parseSnapshot(body),repositoryAccess(response))
  }
  async function getSummary(owner:string,repo:string,signal:AbortSignal):Promise<ModuleSummary>{
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view:'summary'}),signal)
    const data=responseObject(body),modules=responseObject(data.modules)
    if(data.state!=='ready'||typeof data.branch!=='string')throw Error('模块配置状态响应无效')
    const parsed={} as ModuleSummary['modules']
    for(const name of ['venture','labourchain','topic'] as const){
      const item=responseObject(modules[name])
      if(item.implemented!==(name!=='labourchain')||!['config_missing','ready','invalid_config','error'].includes(String(item.state)))throw Error('模块配置状态响应无效')
      parsed[name]={implemented:item.implemented as boolean,state:item.state as string,...(typeof item.error==='string'?{error:item.error}:{})}
    }
    return withRepositoryAccess({branch:data.branch,modules:parsed},repositoryAccess(response))
  }
  async function mutate(owner:string,repo:string,action:string,context:VentureWriteContext|undefined,fields:Record<string,unknown>,signal:AbortSignal){
    if(!context||!stableActor(context.actorId)||!SHA.test(context.expectedHeadSha)||typeof context.branch!=='string')
      throw requestFailure('请重新核验当前账号与 Venture 版本',409,{outcomeUnknown:false})
    let response:Response,data:Record<string,unknown>|null
    try{
      response=await request(action==='publish_update'?'/api/repo-feed':'/api/repo-config',{
        method:'POST',signal,credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
        body:JSON.stringify({action,owner,repo,...context,confirmed:true,...fields})})
      data=record(await response.json())
    }catch{throw requestFailure('Venture 写入结果未知，请核查 GitHub',502,{outcomeUnknown:true})}
    if(!response.ok){
      if(data?.outcomeUnknown===false&&[400,401,403,404,405,409,410,413,415,422,429,502,503].includes(response.status)&&typeof data.state==='string'&&typeof data.error==='string'&&data.error.trim()&&
        Object.keys(data).every(key=>['state','error','outcomeUnknown'].includes(key)))
        throw requestFailure(data.error,response.status,{state:data.state,outcomeUnknown:false})
      throw requestFailure('Venture 写入结果未知，请核查 GitHub',response.status,{outcomeUnknown:true})
    }
    try{return parseResult(data,action,owner,repo,typeof fields.operation==='string'?fields.operation:undefined,typeof fields.issueNumber==='number'?fields.issueNumber:undefined)}
    catch(error){throw requestFailure(error instanceof Error?error.message:'Venture 写入响应无效',502,{outcomeUnknown:true})}
  }
  return Object.freeze({get,getSummary,getSessionActor:(signal:AbortSignal)=>readVentureActor(signal,request),
    save:(owner:string,repo:string,content:string,head:string,file:string|null,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'save_config',context,{content,expectedHeadSha:head,expectedFileSha:file},signal),
    sync:(owner:string,repo:string,previewId:string,confirmed:boolean,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'sync_labels',context,{previewId,confirmRemovals:confirmed},signal),
    initialize:(owner:string,repo:string,operation:string,importId:string,issueNumber:number|undefined,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,issueNumber===undefined?'initialize':'resume_initialize',context,{operation,importId,...(issueNumber===undefined?{}:{issueNumber})},signal),
    publish:(owner:string,repo:string,issueNumber:number,content:string,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,'publish_update',context,{issueNumber,content},signal),
  })
}
export const repoConfigApi=createRepoConfigApi()
))||Object.keys(data).some(k=>!['state','operation','outcomeUnknown','issueNumber','issueUrl'].includes(k)))throw Error('原运营 Issue 来源无效')
    return {state:'operation_found',operation,issueNumber:data.issueNumber,issueUrl:data.issueUrl,outcomeUnknown:true}
  }
  if(action==='publish_update'){
    if(data.state==='partial_failure'){
      if(typeof data.error!=='string'||data.outcomeUnknown!==true)throw Error('运营发布响应不完整')
      result={state:'partial_failure',error:data.error,outcomeUnknown:true}
    }else{
      const c=responseObject(data.comment)
      if(data.state!=='published'||!stableActor(c.id)||typeof c.body!=='string'||typeof c.createdAt!=='string'||typeof c.updatedAt!=='string'||
        !Number.isFinite(Date.parse(c.createdAt))||!Number.isFinite(Date.parse(c.updatedAt))||(c.author!==null&&typeof c.author!=='string')||
        !sameRepo(c.url,owner,repo,new RegExp('^/issues/'+issueNumber+'#issuecomment-'+c.id+'$')))throw Error('运营评论来源无效')
      result={state:'published',comment:{id:c.id,body:c.body,createdAt:c.createdAt,updatedAt:c.updatedAt,author:c.author as string|null,url:c.url}}
    }
  }else result=parseAction(data,action==='sync_labels'?'sync_labels':'save_config')
  if(data.outcomeUnknown!==undefined){
    if(typeof data.outcomeUnknown!=='boolean'||data.outcomeUnknown===true&&result.state!=='partial_failure')throw Error('Venture 写入状态矛盾')
    result.outcomeUnknown=data.outcomeUnknown
  }
  if(result.prUrl!==undefined&&!sameRepo(result.prUrl,owner,repo,/^\/pull\/[1-9]\d*$/))throw Error('维护 PR 来源无效')
  if(result.branchUrl!==undefined&&(!sameRepo(result.branchUrl,owner,repo,/^\/tree\/[a-z\d._/-]+$/i)||result.branchUrl.split('/').some(x=>x==='..'||x==='.')))throw Error('维护分支来源无效')
  if(result.commitSha!==undefined&&!SHA.test(result.commitSha))throw Error('提交 SHA 无效')
  if(result.fileSha!==undefined&&!SHA.test(result.fileSha))throw Error('文件 SHA 无效')
  if(result.failed?.some(x=>x.label!==undefined&&!x.label.toLowerCase().startsWith('channel:')||x.name!==undefined&&!x.name.toLowerCase().startsWith('channel:'))||Array.isArray(result.pending)&&result.pending.some(x=>x.labels.some((l:string)=>!l.toLowerCase().startsWith('channel:')))||result.createdLabels?.some(x=>!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(x))||Array.isArray(result.removedAssociations)&&result.removedAssociations.some(x=>!x.label.toLowerCase().startsWith('channel:')))throw Error('返回了非 Channel Label 操作')
  if(operation!==undefined){
    if(data.operation!==operation)throw Error('初始化操作标识不匹配')
    result.operation=operation
    if(data.issueNumber!==undefined){
      if(!stableActor(data.issueNumber)||!sameRepo(data.issueUrl,owner,repo,new RegExp('^/issues/'+data.issueNumber+'$'))||
        issueNumber!==undefined&&data.issueNumber!==issueNumber)throw Error('初始化 Issue 来源无效')
      result.issueNumber=data.issueNumber;result.issueUrl=data.issueUrl
    }else if(result.state!=='partial_failure')throw Error('初始化结果缺少运营 Issue')
  }
  return result
}
function params(owner:string,repo:string,extra:Record<string,string>={}){return new URLSearchParams({owner,repo,...extra}).toString()}
export function createRepoConfigApi(request:RequestFn=browserRequest):Readonly<RepoConfigApi>{
  async function get(owner:string,repo:string,signal:AbortSignal,view:ConfigViewKind='venture'){
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view}),signal)
    return withRepositoryAccess(parseSnapshot(body),repositoryAccess(response))
  }
  async function getSummary(owner:string,repo:string,signal:AbortSignal):Promise<ModuleSummary>{
    const {body,response}=await readResponse(request,'/api/repo-config?'+params(owner,repo,{view:'summary'}),signal)
    const data=responseObject(body),modules=responseObject(data.modules)
    if(data.state!=='ready'||typeof data.branch!=='string')throw Error('模块配置状态响应无效')
    const parsed={} as ModuleSummary['modules']
    for(const name of ['venture','labourchain','topic'] as const){
      const item=responseObject(modules[name])
      if(item.implemented!==(name!=='labourchain')||!['config_missing','ready','invalid_config','error'].includes(String(item.state)))throw Error('模块配置状态响应无效')
      parsed[name]={implemented:item.implemented as boolean,state:item.state as string,...(typeof item.error==='string'?{error:item.error}:{})}
    }
    return withRepositoryAccess({branch:data.branch,modules:parsed},repositoryAccess(response))
  }
  async function mutate(owner:string,repo:string,action:string,context:VentureWriteContext|undefined,fields:Record<string,unknown>,signal:AbortSignal){
    if(!context||!stableActor(context.actorId)||!SHA.test(context.expectedHeadSha)||typeof context.branch!=='string')
      throw requestFailure('请重新核验当前账号与 Venture 版本',409,{outcomeUnknown:false})
    let response:Response,data:Record<string,unknown>|null
    try{
      response=await request(action==='publish_update'?'/api/repo-feed':'/api/repo-config',{
        method:'POST',signal,credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
        body:JSON.stringify({action,owner,repo,...context,confirmed:true,...fields})})
      data=record(await response.json())
    }catch{throw requestFailure('Venture 写入结果未知，请核查 GitHub',502,{outcomeUnknown:true})}
    if(!response.ok){
      if(data?.outcomeUnknown===false&&[400,401,403,404,405,409,410,413,415,422,429,502,503].includes(response.status)&&typeof data.state==='string'&&typeof data.error==='string'&&data.error.trim()&&
        Object.keys(data).every(key=>['state','error','outcomeUnknown'].includes(key)))
        throw requestFailure(data.error,response.status,{state:data.state,outcomeUnknown:false})
      throw requestFailure('Venture 写入结果未知，请核查 GitHub',response.status,{outcomeUnknown:true})
    }
    try{return parseResult(data,action,owner,repo,typeof fields.operation==='string'?fields.operation:undefined,typeof fields.issueNumber==='number'?fields.issueNumber:undefined)}
    catch(error){throw requestFailure(error instanceof Error?error.message:'Venture 写入响应无效',502,{outcomeUnknown:true})}
  }
  return Object.freeze({get,getSummary,getSessionActor:(signal:AbortSignal)=>readVentureActor(signal,request),
    save:(owner:string,repo:string,content:string,head:string,file:string|null,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'save_config',context,{content,expectedHeadSha:head,expectedFileSha:file},signal),
    sync:(owner:string,repo:string,previewId:string,confirmed:boolean,signal:AbortSignal,context?:VentureWriteContext)=>
      mutate(owner,repo,'sync_labels',context,{previewId,confirmRemovals:confirmed},signal),
    initialize:(owner:string,repo:string,operation:string,importId:string,issueNumber:number|undefined,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,issueNumber===undefined?'initialize':'resume_initialize',context,{operation,importId,...(issueNumber===undefined?{}:{issueNumber})},signal),
    publish:(owner:string,repo:string,issueNumber:number,content:string,signal:AbortSignal,context:VentureWriteContext)=>
      mutate(owner,repo,'publish_update',context,{issueNumber,content},signal),
  })
}
export const repoConfigApi=createRepoConfigApi()
