/** @summary Keep native fetch receiver and a request-function test seam; no Service instances. */
export type RequestFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
export type RequestFailure = Error & { readonly status: number; readonly state?: string;
  readonly relogin?: boolean; readonly outcomeUnknown?: boolean; readonly retryAfter?:string; readonly rateLimitReset?:string }

export function browserRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init)
}
export function requestFailure(message: string, status: number,
  detail: { readonly state?: string; readonly relogin?: boolean;
    readonly outcomeUnknown?: boolean; readonly retryAfter?:string; readonly rateLimitReset?:string } = {}): RequestFailure {
  return Object.assign(new Error(message), { status, ...detail })
}
export function requestStatus(value: unknown): number {
  return value instanceof Error && 'status' in value &&
    typeof value.status === 'number' ? value.status : 502
}
export function requestState(value: unknown): string {
  return value instanceof Error && 'state' in value &&
    typeof value.state === 'string' ? value.state : 'error'
}
/** Exact account-installation preflight response: no business write was attempted. */
export function personalInstallationDenied(value:unknown,status:number):boolean{
  const data=record(value),state=data?.state
  return !!data&&data.outcomeUnknown===false&&typeof data.error==='string'&&!!data.error.trim()&&
    ((state==='account_installation_required'||state==='account_installation_suspended')&&status===403||
     state==='account_installation_unknown'&&[401,403,429,502,503].includes(status))&&
    Object.keys(data).every(key=>['state','error','outcomeUnknown'].includes(key))
}
/** @summary Fail closed after a write when transport, response, or partial completion is uncertain. */
export function uncertainWriteResult(error: unknown): boolean {
  if (!error || typeof error !== 'object') return true
  if ('outcomeUnknown' in error && error.outcomeUnknown === true) return true
  if(error instanceof Error&&personalInstallationDenied({state:requestState(error),error:error.message,outcomeUnknown:'outcomeUnknown' in error?error.outcomeUnknown:undefined},requestStatus(error)))return false
  if ('state' in error && error.state === 'partial_failure') return true
  if ('status' in error && typeof error.status === 'number') {
    return error.status >= 500 || error.status === 408 || error.status === 429
  }
  return true
}
export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ?
    value as Record<string, unknown> : null
}
export function responseObject(value: unknown, message = '服务器响应格式无效'): Record<string, unknown> {
  const result = record(value)
  if (!result) throw requestFailure(message, 502)
  return result
}
/** @summary Decode JSON once and retain structured GitHub errors without trusting unknown data. */
export async function readResponse(request: RequestFn, url: string,
  signal: AbortSignal, init: RequestInit = {}): Promise<{ readonly body: unknown; readonly response: Response }> {
  const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(init.method?.toUpperCase() || 'GET')
  if(!isWrite)signal.throwIfAborted()
  let response: Response
  try {
    response = await request(url, { ...init, signal, credentials: 'same-origin',
      cache: 'no-store' })
  } catch (error) {
    if (!isWrite) throw error
    throw requestFailure(error instanceof Error ? error.message : '请求中断', 502,
      { outcomeUnknown: true })
  }
  if(!isWrite)signal.throwIfAborted()
  let body: unknown
  try { body = await response.json() }
  catch {
    if(!isWrite){signal.throwIfAborted();if(response.status===429)throw requestFailure('GitHub API 已限流',429,{state:'rate_limited',...readRateLimitDetails(response)})}
    throw requestFailure('服务端响应格式无效',502,{outcomeUnknown:isWrite})
  }
  if(!isWrite)signal.throwIfAborted()
  if (!response.ok) {
    const data = record(body)
    const message = typeof data?.error === 'string' ? data.error : 'HTTP ' + response.status
    throw requestFailure(message, response.status, {
      state: typeof data?.state === 'string' ? data.state : undefined,
      relogin: data?.relogin === true,
      ...readRateLimitDetails(response),
      outcomeUnknown: isWrite && !personalInstallationDenied(data,response.status) && (data?.outcomeUnknown === true ||
        data?.state === 'partial_failure' || response.status >= 500 ||
        response.status === 408 || response.status === 429),
    })
  }
  return { body, response }
}

/** A definitive authentication/authorization failure invalidates prior write evidence. */
export function writePermissionDenied(error:unknown):boolean {
  return !uncertainWriteResult(error)&&[401,403].includes(requestStatus(error))
}

/** Optional, bounded diagnostics for partial read responses (not write outcomes). */
export type ReadFailureDetails={error?:string;status?:number;retryAfter?:string;rateLimitReset?:string}
export function parseReadFailureDetails(value:Record<string,unknown>):ReadFailureDetails {
  const status=typeof value.status==='number'&&Number.isInteger(value.status)&&value.status>=400&&value.status<=599?value.status:undefined
  const numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,12}$/.test(v)
  return {...(typeof value.error==='string'?{error:value.error}:{}),...(status===undefined?{}:{status}),
    ...(status===429&&numeric(value.retryAfter)?{retryAfter:value.retryAfter}:{}),
    ...(status===429&&numeric(value.rateLimitReset)?{rateLimitReset:value.rateLimitReset}:{})}
}

/** Only server-supplied numerical rate-limit hints are retained. No response cache. */
export function readRateLimitDetails(response:Response):{retryAfter?:string;rateLimitReset?:string}{
  if(response.status!==429)return {}
  const retry=response.headers.get('Retry-After'),reset=response.headers.get('X-RateLimit-Reset')
  return {...(retry&&/^\d{1,12}$/.test(retry)?{retryAfter:retry}:{}),
    ...(reset&&/^\d{1,12}$/.test(reset)?{rateLimitReset:reset}:{})}
}
type ReadWait={until:number;error:RequestFailure}
const readWaits=new WeakMap<RequestFn,Map<string,ReadWait>>()
/** Explicit read-family scope only; never intercept writes or cache successful authorization. */
export function noteReadRateLimit(request:RequestFn,scope:string,details:ReadFailureDetails){
  if(details.status!==429)return
  const numeric=(v:unknown)=>typeof v==='string'&&/^\d{1,12}$/.test(v)
  const now=Date.now();let until=Math.max(numeric(details.retryAfter)?now+Number(details.retryAfter)*1000:0,
    numeric(details.rateLimitReset)?Number(details.rateLimitReset)*1000:0)
  // Only a confirmed 429 reaches this point. A missing/expired hint is not permission to retry.
  if(until<=now)until=now+60000
  let waits=readWaits.get(request)
  if(!waits){waits=new Map();readWaits.set(request,waits)}
  for(const [key,value] of waits)if(value.until<=now)waits.delete(key)
  const previous=waits.get(scope)
  if(previous&&previous.until>=until)return
  // This is a small bounded set of retry deadlines, not a cross-navigation response cache.
  if(!previous&&waits.size>=64)return
  waits.set(scope,{until,error:requestFailure(details.error??'GitHub API 已限流，请稍后重试',429,
    {state:'rate_limited',retryAfter:details.retryAfter,rateLimitReset:details.rateLimitReset})})
}
export function checkReadRateLimit(request:RequestFn,scope:string,signal:AbortSignal){
  signal.throwIfAborted()
  const waits=readWaits.get(request),wait=waits?.get(scope)
  if(wait&&wait.until>Date.now())throw requestFailure(wait.error.message,429,
    {state:'rate_limited',retryAfter:String(Math.ceil((wait.until-Date.now())/1000)),rateLimitReset:wait.error.rateLimitReset})
  if(wait)waits?.delete(scope)
}
export async function readScopedResponse(request:RequestFn,scope:string,url:string,signal:AbortSignal){
  checkReadRateLimit(request,scope,signal)
  try{return await readResponse(request,url,signal)}
  catch(error){
    if(!signal.aborted&&requestStatus(error)===429&&error instanceof Error)
      noteReadRateLimit(request,scope,{status:429,error:error.message,
        retryAfter:(error as RequestFailure).retryAfter,rateLimitReset:(error as RequestFailure).rateLimitReset})
    throw error
  }
}
