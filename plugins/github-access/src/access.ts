import { subscribeSessionChanged } from '../../shared/src/session-change'

import { browserRequest, readResponse, requestState, requestStatus, responseObject, record, type RequestFn } from '../../shared/src/browser-http'
import { validLoginReturnPath } from '../../repo-issues/src/target.mjs'

const accessStates = ['repo_access_required','repository_unavailable','installation_suspended',
  'needs_installation','needs_repository_authorization'] as const
export type RepoAccessReason = typeof accessStates[number]
export function repoAccessReason(error:unknown): RepoAccessReason | null {
  const state=requestState(error)
  return accessStates.find(value=>value===state) || null
}
export function officialActionUrl(value:unknown):string|undefined {
  if(typeof value!=='string' || /[\s%\\?#]/u.test(value))return undefined
  return /^https:\/\/github\.com\/(?:apps\/[a-z\d-]{1,100}\/installations\/new|(?:settings|organizations\/[a-z\d-]{1,39}\/settings)\/installations\/[1-9]\d*\/?)$/i
    .test(value) ? value : undefined
}
export function loginHref(path:string) {
  return '/api/github-login?'+new URLSearchParams({return_to:validLoginReturnPath(path)})
}
export type AccessResult = {state:RepoAccessReason|'connected'|'login_required'|'rate_limited'|'probe_error'; actionUrl?:string}
export async function inspectRepoAccess(owner:string,repo:string,signal:AbortSignal,request:RequestFn=browserRequest):Promise<AccessResult> {
  try {
    if(!await readSessionStatus(signal,request))return {state:'login_required'}
    if(signal.aborted)throw new DOMException('Aborted','AbortError')
    const {body}=await readResponse(request,'/api/github-installation-probe?'+new URLSearchParams({owner,repo}),signal)
    const result=responseObject(body)
    if(result.state!=='repository_unavailable' && (typeof result.repository!=='string' ||
        result.repository.toLowerCase()!==(owner+'/'+repo).toLowerCase()))return {state:'probe_error'}
    if(result.state==='connected')return {state:'connected'}
    if(accessStates.some(value=>value===result.state) && result.state!=='repo_access_required')
      return {state:result.state as RepoAccessReason,actionUrl:officialActionUrl(result.action_url)}
    return {state:'probe_error'}
  }catch(error){
    if(signal.aborted)throw error
    return {state:requestStatus(error)===401?'login_required':requestStatus(error)===429?'rate_limited':'probe_error'}
  }
}
type PendingSession = { controller:AbortController; promise:Promise<unknown>; users:number }
const pendingSessions=new WeakMap<RequestFn,PendingSession>()
type SessionSnapshot={users:number;value?:unknown;unsubscribe:()=>void}
const sessionSnapshots=new WeakMap<RequestFn,SessionSnapshot>()
/** Retain one current generation only while the application's Header is mounted. */
export function retainSessionSnapshot(request:RequestFn=browserRequest):()=>void{
  let entry=sessionSnapshots.get(request)
  if(!entry){
    const next:SessionSnapshot={users:0,unsubscribe:()=>{}}
    next.unsubscribe=subscribeSessionChanged(()=>{delete next.value;pendingSessions.get(request)?.controller.abort()})
    sessionSnapshots.set(request,next);entry=next
  }
  const active=entry;active.users++
  return ()=>{if(--active.users===0&&sessionSnapshots.get(request)===active){active.unsubscribe();sessionSnapshots.delete(request)}}
}
/** Share concurrent reads and the mounted Header's current generation; no persistent authorization. */
export function readSessionPayload(signal:AbortSignal,request:RequestFn=browserRequest):Promise<unknown>{
  if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'))
  const snapshot=sessionSnapshots.get(request)
  if(snapshot&&Object.hasOwn(snapshot,'value'))return Promise.resolve(snapshot.value)
  let entry=pendingSessions.get(request)
  if(!entry||entry.controller.signal.aborted){
    const controller=new AbortController()
    const next:PendingSession={controller,users:0,promise:Promise.resolve(null)}
    const unsubscribe=subscribeSessionChanged(()=>controller.abort())
    next.promise=readResponse(request,'/api/github-session',controller.signal).then(({body})=>{
      if(controller.signal.aborted)throw new DOMException('Aborted','AbortError')
      const current=sessionSnapshots.get(request)
      if(current)current.value=body
      return body
    }).finally(()=>{
      unsubscribe()
      if(pendingSessions.get(request)===next)pendingSessions.delete(request)
    })
    pendingSessions.set(request,next);entry=next
  }
  const active=entry
  active.users++
  return new Promise((resolve,reject)=>{
    let done=false
    function finish(callback:()=>void){
      if(done)return
      done=true
      signal.removeEventListener('abort',cancel)
      active.controller.signal.removeEventListener('abort',cancel)
      active.users--
      callback()
      if(active.users===0&&pendingSessions.get(request)===active){
        pendingSessions.delete(request);active.controller.abort()
      }
    }
    function cancel(){finish(()=>reject(new DOMException('Aborted','AbortError')))}
    signal.addEventListener('abort',cancel,{once:true})
    active.controller.signal.addEventListener('abort',cancel,{once:true})
    active.promise.then(body=>finish(()=>resolve(body)),error=>finish(()=>reject(error)))
    if(signal.aborted||active.controller.signal.aborted)cancel()
  })
}
export async function readSessionStatus(signal:AbortSignal,request:RequestFn=browserRequest):Promise<boolean>{
  const body=await readSessionPayload(signal,request)
  const value=responseObject(body).authenticated
  if(typeof value!=='boolean')throw Error('Session 响应无效')
  return value
}


export type AccountInstallationState='installed'|'not_installed'|'suspended'|'unknown'
export type AppSession={authenticated:boolean;actor:number|null;installation:AccountInstallationState;actionUrl?:string;retryAfter?:string;reason?:string}
export function parseAppSession(value:unknown):AppSession{
  const body=responseObject(value)
  if(body.authenticated===false)return {authenticated:false,actor:null,installation:'unknown'}
  if(body.authenticated!==true)throw Error('Session 响应无效')
  const user=record(body.user),account=record(body.accountInstallation)
  const actor=typeof user?.id==='number'&&Number.isSafeInteger(user.id)&&user.id>0&&typeof user.login==='string'&&/^[a-z\d-]{1,39}$/i.test(user.login)&&!user.login.startsWith('-')&&!user.login.endsWith('-')?user.id:null
  const state=account?.state
  const installation:AccountInstallationState=actor!==null&&(state==='installed'||state==='not_installed'||state==='suspended'||state==='unknown')?state:'unknown'
  const action=officialActionUrl(account?.actionUrl)
  const actionUrl=installation==='not_installed'&&action&&/^https:\/\/github\.com\/apps\/[a-z\d-]{1,100}\/installations\/new$/i.test(action)?action:undefined
  const retryAfter=typeof account?.retryAfter==='string'&&/^\d{1,12}$/.test(account.retryAfter)?account.retryAfter:undefined
  const reason=typeof account?.reason==='string'&&['identity_unverified','verification_failed','rate_limited','action_unavailable'].includes(account.reason)?account.reason:undefined
  return {authenticated:true,actor,installation,...(actionUrl?{actionUrl}:{}),...(retryAfter?{retryAfter}:{}),...(reason?{reason}:{})}
}
export async function readAppSession(signal:AbortSignal,request:RequestFn=browserRequest):Promise<AppSession>{
  return parseAppSession(await readSessionPayload(signal,request))
}
export function appSessionMessage(session:AppSession):string{
  if(!session.authenticated)return '请先登录 GitHub'
  if(session.installation==='not_installed')return '请先在个人 GitHub 账号安装 APP'
  if(session.installation==='suspended')return '个人 APP 安装已暂停，恢复后请重试。'
  if(session.retryAfter)return '安装状态暂无法确认，请至少等待 '+session.retryAfter+' 秒后重试。'
  return '暂时无法确认个人 APP 安装状态，请重试。'
}
