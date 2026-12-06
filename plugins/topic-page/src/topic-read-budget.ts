import {browserRequest,checkReadRateLimit,noteReadRateLimit,requestFailure,type RequestFn,type ReadFailureDetails} from '../../shared/src/browser-http'
import {currentSessionGeneration} from '../../shared/src/session-change'

const STORAGE='labourchain:topic-read-waits:v1'
const RAW_STORAGE='labourchain:topic-raw-wait:v1'
const families=['source','search','cover','participation'] as const
type Family=typeof families[number]
const epoch=()=>{
  if(typeof document==='undefined')return ''
  const value=document.cookie.split(';').map(part=>part.trim()).find(part=>part.startsWith('__Host-lc-topic-read-epoch='))?.split('=')[1]
  return value&&/^[A-Za-z0-9_-]{43}$/.test(value)?value:''
}
type Budget={epoch:string;generation:number;family:Family;scope:string}
export function topicBudget(family:Family):Budget{
  const marker=epoch(),generation=currentSessionGeneration()
  return {epoch:marker,generation,family,scope:'topic-budget:'+family+':'+(marker||generation)}
}
function storage(budget:Budget):Record<string,number>{
  try{
    const raw=JSON.parse(window.sessionStorage.getItem(STORAGE)??'null')
    if(!raw||raw.epoch!==budget.epoch||typeof raw.waits!=='object'||!raw.waits)return {}
    const now=Date.now(),values:Record<string,number>={}
    for(const family of families){const until=raw.waits[family];if(Number.isSafeInteger(until)&&until>now)values[family]=until}
    return values
  }catch{return {}}
}
export function checkTopicBudget(request:RequestFn,budget:Budget,signal:AbortSignal){
  checkReadRateLimit(request,budget.scope,signal)
  if(request!==browserRequest||typeof window==='undefined')return
  let until=storage(budget)[budget.family]
  if(budget.family==='source'){try{const raw=Number(window.sessionStorage.getItem(RAW_STORAGE));if(Number.isSafeInteger(raw))until=Math.max(until??0,raw)}catch{}}
  if(until>Date.now())throw requestFailure('GitHub API 已限流，请稍后重试',429,{state:'rate_limited',retryAfter:String(Math.ceil((until-Date.now())/1000))})
}
export function noteTopicBudget(request:RequestFn,budget:Budget,details:ReadFailureDetails,mode:string|null,resource:string|null=null){
  if(details.status!==429)return
  // A response issued in a prior credential generation cannot extend the
  // current session's in-memory or persisted wait. Raw is still a separate
  // public resource and is not attributed to a personal credential.
  if(epoch()!==budget.epoch||(!budget.epoch&&currentSessionGeneration()!==budget.generation))return
  noteReadRateLimit(request,budget.scope,details)
  if(request!==browserRequest||typeof window==='undefined'||
     !budget.epoch&&mode!=='anonymous'&&resource!=='raw')return
  const now=Date.now(),numeric=(v:unknown)=>typeof v==='string'&&/^\d{1,12}$/.test(v)
  let until=Math.max(numeric(details.retryAfter)?now+Number(details.retryAfter)*1000:0,numeric(details.rateLimitReset)?Number(details.rateLimitReset)*1000:0)
  if(until<=now)until=now+60000
  // No response bodies, identities, tokens or credentials are stored.
  // An opaque epoch change discards the previous tab's deadlines.
  try{
    if(resource==='raw'&&budget.family==='source'){
      const prior=Number(window.sessionStorage.getItem(RAW_STORAGE));window.sessionStorage.setItem(RAW_STORAGE,String(Math.max(until,Number.isSafeInteger(prior)?prior:0)));return
    }
    const waits=storage(budget);waits[budget.family]=Math.max(until,waits[budget.family]??0)
    window.sessionStorage.setItem(STORAGE,JSON.stringify({epoch:budget.epoch,waits}))
  }catch{/* Storage disabled: in-memory and server limits still apply. */}
}
