import {createHash} from 'node:crypto'

// Process-local, bounded deadlines and in-flight reads only. No credentials,
// response payloads or settled permissions survive in these maps.
const deadlines=new WeakMap(), flights=new WeakMap()
const numeric=v=>typeof v==='string'&&/^\d{1,12}$/.test(v)
export const readCredentialScope=token=>token?'session:'+createHash('sha256').update(token).digest('hex'):'anonymous'
export const appReadScope=env=>'app:'+String(env.GITHUB_APP_ID||env.GITHUB_APP_CLIENT_ID||'unconfigured')
export const installationReadScope=(env,id)=>appReadScope(env)+':installation:'+id
const keyFor=(scope,resource)=>resource+'|'+(resource==='raw'?'anonymous':scope)
export function readQuotaWait(fetcher,scope,resource='core',now=Date.now){
  const key=keyFor(scope,resource),map=deadlines.get(fetcher),wait=map?.get(key)
  if(!wait)return undefined
  const remaining=wait.until-now()
  if(remaining<=0){map.delete(key);return undefined}
  return {'Retry-After':String(Math.ceil(remaining/1000)),...(wait.reset?{'X-RateLimit-Reset':wait.reset}:{})}
}
export function noteReadQuota(response,{fetcher,scope,resource='core',stage,authentication,hints={},logger=console,now=Date.now}){
  const time=now(),retry=hints['Retry-After'],reset=hints['X-RateLimit-Reset']
  let until=Math.max(numeric(retry)?time+Number(retry)*1000:0,numeric(reset)?Number(reset)*1000:0)
  if(until<=time)until=time+60000
  let map=deadlines.get(fetcher);if(!map){map=new Map();deadlines.set(fetcher,map)}
  for(const [key,value] of map)if(value.until<=time)map.delete(key)
  const key=keyFor(scope,resource),previous=map.get(key)
  // At the cap, do not evict an active deadline or block other credentials.
  // The real 429 still reaches this caller; new scopes are not retained.
  if((previous||map.size<256)&&(!previous||previous.until<until))map.set(key,{until,reset})
  const diagnostic={event:'github_upstream_read_rate_limit',status:response.status,stage,authentication,resource}
  for(const [header,field] of [['x-ratelimit-limit','limit'],['x-ratelimit-remaining','remaining'],['x-ratelimit-reset','reset'],['retry-after','retryAfter']]){
    const value=response.headers.get(header);if(numeric(value))diagnostic[field]=value
  }
  const actualResource=response.headers.get('x-ratelimit-resource'),requestId=response.headers.get('x-github-request-id')
  if(actualResource&&/^[a-z_]{1,32}$/.test(actualResource))diagnostic.apiResource=actualResource
  if(requestId&&/^[a-zA-Z0-9:-]{1,100}$/.test(requestId))diagnostic.requestId=requestId
  logger.warn?.(diagnostic)
  return hints
}
/** Concurrent equivalent display reads only; callers validate their own response. */
export function pendingRead(fetcher,key,load,busy){
  let map=flights.get(fetcher);if(!map){map=new Map();flights.set(fetcher,map)}
  const previous=map.get(key);if(previous)return previous
  if(map.size>=64)return Promise.reject(busy())
  const promise=Promise.resolve().then(load).finally(()=>{if(map.get(key)===promise)map.delete(key)})
  map.set(key,promise);return promise
}
