import {RATE_LIMIT_READ} from '../../shared/src/rate-limit-copy'
import {safeGitHubAvatarUrl} from '../../shared/src/image-url.mjs'
import { subscribeSessionChanged,currentSessionGeneration } from '../../shared/src/session-change'

import { browserRequest, readResponse, readScopedResponse, checkReadRateLimit, noteReadRateLimit, parseReadFailureDetails, requestState, requestStatus, responseObject, record, type RequestFailure, type RequestFn } from '../../shared/src/browser-http'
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
export type AccessResult = {state:RepoAccessReason|'connected'|'login_required'|'account_installation_required'|'account_installation_suspended'|'account_installation_unknown'|'rate_limited'|'probe_error'; actionUrl?:string;retryAfter?:string;rateLimitReset?:string}
export async function inspectRepoAccess(owner:string,repo:string,signal:AbortSignal,request:RequestFn=browserRequest):Promise<AccessResult> {
  try {
    const app=await readAppSession(signal,request)
    signal.throwIfAborted()
    if(!app.authenticated)return {state:'login_required'}
    if(app.installation==='not_installed')return {state:'account_installation_required',...(app.actionUrl?{actionUrl:app.actionUrl}:{})}
    if(app.installation==='suspended')return {state:'account_installation_suspended'}
    if(app.installation!=='installed'||app.actor===null)return {state:'account_installation_unknown'}
    const body=await readAccessFlight(request,'recovery',owner,repo,app.actor,signal)
    const result=responseObject(body)
    if(result.state!=='repository_unavailable' && (typeof result.repository!=='string' ||
        result.repository.toLowerCase()!==(owner+'/'+repo).toLowerCase()))return {state:'probe_error'}
    if(result.state==='connected')return {state:'connected'}
    if(accessStates.some(value=>value===result.state) && result.state!=='repo_access_required')
      return {state:result.state as RepoAccessReason,actionUrl:officialActionUrl(result.action_url)}
    return {state:'probe_error'}
  }catch(error){
    if(signal.aborted)throw error
    if(requestStatus(error)===429){const limited=error as RequestFailure;return {state:'rate_limited',...(limited.retryAfter?{retryAfter:limited.retryAfter}:{}),...(limited.rateLimitReset?{rateLimitReset:limited.rateLimitReset}:{})}}
    return {state:requestStatus(error)===401?'login_required':'probe_error'}
  }
}
type PendingSession = { controller:AbortController; promise:Promise<unknown>; users:number }
const pendingSessions=new WeakMap<RequestFn,PendingSession>()
type SessionSnapshot={users:number;value?:unknown;scope?:string;limited?:boolean;unsubscribe:()=>void}
const sessionSnapshots=new WeakMap<RequestFn,SessionSnapshot>()
/** Retain one current generation only while the application's Header is mounted. */
export function retainSessionSnapshot(request:RequestFn=browserRequest):()=>void{
  let entry=sessionSnapshots.get(request)
  if(!entry){
    const next:SessionSnapshot={users:0,unsubscribe:()=>{}}
    next.unsubscribe=subscribeSessionChanged(()=>{
      // Keep only a partial, non-authorizing identity snapshot during this same epoch's active wait.
      // Actual identity invalidation advances scope before these listeners run.
      if(!next.limited||next.scope!==sessionScope()||!sessionReadLimit(request)){
        delete next.value;delete next.limited;delete next.scope
      }
      pendingSessions.get(request)?.controller.abort()
    })
    sessionSnapshots.set(request,next);entry=next
  }
  const active=entry;active.users++
  return ()=>{if(--active.users===0&&sessionSnapshots.get(request)===active){active.unsubscribe();sessionSnapshots.delete(request)}}
}
const sessionScope=()=> 'session:'+currentSessionGeneration()
/** An explicit recheck must not bypass the current generation's wait by first invalidating it. */
export function sessionReadLimit(request:RequestFn=browserRequest):RequestFailure|undefined{
  try{checkReadRateLimit(request,sessionScope(),new AbortController().signal)}
  catch(error){if(requestStatus(error)===429)return error as RequestFailure;throw error}
}
/** Share concurrent reads and the mounted Header's current generation; no persistent authorization. */
export function readSessionPayload(signal:AbortSignal,request:RequestFn=browserRequest):Promise<unknown>{
  if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'))
  const scope=sessionScope(),snapshot=sessionSnapshots.get(request)
  if(snapshot&&snapshot.scope!==scope){delete snapshot.value;delete snapshot.limited;delete snapshot.scope}
  if(snapshot&&Object.hasOwn(snapshot,'value')&&!snapshot.limited)return Promise.resolve(snapshot.value)
  try{checkReadRateLimit(request,scope,signal)}catch(error){
    // Preserve only the server-confirmed identity with unknown installation, never a successful capability.
    if(requestStatus(error)===429&&snapshot?.limited&&Object.hasOwn(snapshot,'value'))return Promise.resolve(snapshot.value)
    return Promise.reject(error)
  }
  if(snapshot?.limited){delete snapshot.value;delete snapshot.limited;delete snapshot.scope}
  let entry=pendingSessions.get(request)
  if(!entry||entry.controller.signal.aborted){
    const controller=new AbortController()
    const next:PendingSession={controller,users:0,promise:Promise.resolve(null)}
    const unsubscribe=subscribeSessionChanged(()=>controller.abort())
    next.promise=readScopedResponse(request,scope,'/api/github-session',controller.signal).then(({body})=>{
      if(controller.signal.aborted||sessionScope()!==scope)throw new DOMException('Aborted','AbortError')
      const payload=record(body),account=record(payload?.accountInstallation)
      const limited=payload?.authenticated===true&&account?.state==='unknown'&&account.reason==='rate_limited'
      if(limited)noteReadRateLimit(request,scope,parseReadFailureDetails({status:429,retryAfter:account?.retryAfter,rateLimitReset:account?.rateLimitReset}))
      const current=sessionSnapshots.get(request)
      if(current){current.value=body;current.scope=scope;current.limited=limited}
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
export type AppSession={authenticated:boolean;actor:number|null;installation:AccountInstallationState;avatarUrl?:string;actionUrl?:string;retryAfter?:string;reason?:string}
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
  const avatarUrl=actor!==null?safeGitHubAvatarUrl(user?.avatarUrl):null
  return {authenticated:true,actor,installation,...(avatarUrl?{avatarUrl}:{}),...(actionUrl?{actionUrl}:{}),...(retryAfter?{retryAfter}:{}),...(reason?{reason}:{})}
}
export async function readAppSession(signal:AbortSignal,request:RequestFn=browserRequest):Promise<AppSession>{
  return parseAppSession(await readSessionPayload(signal,request))
}
export function appSessionMessage(session:AppSession):string{
  if(!session.authenticated)return '请先登录 GitHub'
  if(session.installation==='not_installed')return '请先在个人 GitHub 账号安装 APP'
  if(session.installation==='suspended')return '个人 APP 安装已暂停，恢复后请重试。'
  // Session snapshots may outlive a relative Retry-After; do not present a stale countdown.
  if(session.reason==='rate_limited'||session.retryAfter)return RATE_LIMIT_READ
  return '暂时无法确认个人 APP 安装状态，请重试。'
}

/** Narrow actor-scoped reads: share only pending verification or recovery, never the result. */
type AccessFlight={controller:AbortController;promise:Promise<unknown>;users:number}
const accessFlights=new WeakMap<RequestFn,Map<string,AccessFlight>>()
function readAccessFlight(request:RequestFn,purpose:'verify'|'recovery',owner:string,repo:string,actor:number,signal:AbortSignal):Promise<unknown>{
  if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'))
  const key=JSON.stringify([purpose,actor,owner.toLowerCase(),repo.toLowerCase()])
  let flights=accessFlights.get(request)
  if(!flights){flights=new Map();accessFlights.set(request,flights)}
  const entries=flights
  let flight=entries.get(key)
  if(!flight||flight.controller.signal.aborted){
    const controller=new AbortController()
    const next:AccessFlight={controller,promise:Promise.resolve(null),users:0}
    const unsubscribe=subscribeSessionChanged(()=>controller.abort())
    const url=(purpose==='verify'?'/api/github-verify?':'/api/github-installation-probe?')+new URLSearchParams({owner,repo})
    next.promise=readScopedResponse(request,key,url,controller.signal).then(({body})=>{
      controller.signal.throwIfAborted()
      return body
    }).finally(()=>{
      unsubscribe()
      if(entries.get(key)===next)entries.delete(key)
    })
    entries.set(key,next);flight=next
  }
  const active=flight
  active.users++
  return new Promise((resolve,reject)=>{
    let done=false
    const finish=(callback:()=>void)=>{
      if(done)return
      done=true
      signal.removeEventListener('abort',cancel)
      active.controller.signal.removeEventListener('abort',cancel)
      active.users--
      callback()
      if(active.users===0&&entries.get(key)===active){entries.delete(key);active.controller.abort()}
    }
    const cancel=()=>finish(()=>reject(new DOMException('Aborted','AbortError')))
    signal.addEventListener('abort',cancel,{once:true})
    active.controller.signal.addEventListener('abort',cancel,{once:true})
    active.promise.then(value=>finish(()=>resolve(value)),error=>finish(()=>reject(error)))
    if(signal.aborted||active.controller.signal.aborted)cancel()
  })
}
export async function readRepositoryVerification(request:RequestFn,owner:string,repo:string,signal:AbortSignal,actor?:number){
  // Legacy explicit service callers retain their original API; formal routes supply a verified session actor.
  if(actor===undefined)return (await readResponse(request,'/api/github-verify?'+new URLSearchParams({owner,repo}),signal)).body
  if(!Number.isSafeInteger(actor)||actor<=0)throw Error('当前 GitHub 账号无法确认')
  return readAccessFlight(request,'verify',owner,repo,actor,signal)
}
