import {record,requestStatus} from './browser-http'

/** UI copy only. Never infer an HTTP status from a message or change request scheduling. */
export const RATE_LIMIT_READ='暂时无法加载，请稍后再试。'
type WaitHints={retryAfter?:unknown;rateLimitReset?:unknown}
const numeric=(v:unknown)=>typeof v==='string'&&/^\d{1,12}$/.test(v)?Number(v):0
export function retryHint(detail:WaitHints,action='重试',now=Date.now()):string{
 const seconds=Math.max(numeric(detail.retryAfter),Math.ceil(numeric(detail.rateLimitReset)-now/1000))
 if(seconds<=0)return ''
 return '请在 '+(seconds<60?seconds+' 秒':Math.ceil(seconds/60)+' 分钟')+'后'+action+'。'
}
export function readRateLimitCopy(detail:WaitHints={}):string{
 const hint=retryHint(detail)
 return RATE_LIMIT_READ+(hint?' '+hint:'')
}
export function writeRateLimitSummary(subject:string,unknown:boolean):string{
 return unknown?'暂时无法确认是否已'+subject+'，请先查看结果。':'暂时无法'+subject+'，请稍后再试。'
}
export function writeRateLimitCopy(subject:string,detail:WaitHints,unknown:boolean):string{
 const hint=retryHint(detail,unknown?'核查':'重试')
 return writeRateLimitSummary(subject,unknown)+(hint?' '+hint:'')
}
export function readFailureText(error:unknown,fallback:string):string{
 return requestStatus(error)===429?readRateLimitCopy(record(error)??{}):error instanceof Error?error.message:fallback
}
export function writeFailureText(error:unknown,subject:string,unknown:boolean,fallback:string):string{
 return requestStatus(error)===429?writeRateLimitCopy(subject,record(error)??{},unknown):error instanceof Error?error.message:fallback
}
