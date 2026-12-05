import {RATE_LIMIT_READ,retryHint,writeRateLimitSummary} from './rate-limit-copy'
import {requestStatus,requestState,record,parseReadFailureDetails,type ReadFailureDetails} from './browser-http'

/** Presentation only: preserve the original transport diagnostic separately from the user outcome. */
export type ProblemDetails=ReadFailureDetails & {state?:string}
export type Problem={summary:string;diagnostic?:string;retryAfter?:string;rateLimitReset?:string;retryAction?:'核查'}
export function problemDetails(error:unknown):ProblemDetails{
  return {...parseReadFailureDetails(record(error)??{}),status:requestStatus(error),state:requestState(error),error:error instanceof Error?error.message:'请求失败'}
}
export function readProblem(subject:string,detail:ProblemDetails):Problem{
  const {status,state,error,retryAfter,rateLimitReset}=detail
  const summary=status===429?RATE_LIMIT_READ:
    status===401?'请登录 GitHub 后重新确认权限。':
    status===403&&state==='account_installation_required'?'请安装 APP，授权 Jike Hackathon 访问你的 GitHub 项目。':
    status===403&&state==='account_installation_suspended'?'个人 APP 安装已暂停，请恢复授权后重新确认权限。':
    (status===403||status===502||status===503)&&state==='account_installation_unknown'?'暂时无法确认个人 APP 授权，请重新确认权限。':
    status===403&&(state==='actor_changed'||state==='identity_unverified')?'当前账号身份无法确认，请重新确认权限。':
    status===403?'当前权限不足，暂时无法'+subject+'。请联系项目管理者或重新确认权限。':
    status===404?'无法'+subject+'，相关资源可能不存在或无法访问。':
    status===409?'项目状态已变化，请重新读取后再操作。':
    '暂时无法'+subject+'，请稍后重试。'
  return {summary,diagnostic:error,retryAfter,rateLimitReset}
}
export function writeProblem(subject:string,detail:ProblemDetails,unknown:boolean):Problem{
  const {status,state,error,retryAfter,rateLimitReset}=detail
  if(status===429)return {summary:writeRateLimitSummary(subject,unknown),diagnostic:error,retryAfter,rateLimitReset,...(unknown?{retryAction:'核查' as const}:{})}
  if(unknown)return {summary:'暂时无法确认'+subject+'的结果，请先核查原操作，避免重复提交。',diagnostic:error,retryAfter,rateLimitReset}
  if(status===401||status===403||((status===502||status===503)&&state==='account_installation_unknown')){
    const reason=readProblem('确认权限',detail)
    return {...reason,summary:subject+'未完成。'+reason.summary}
  }
  return {summary:subject+'未完成。'+(status===409?'项目状态已变化，请重新读取。':status===422?'请检查提交内容后重新确认。':'请核对当前状态后再操作。'),diagnostic:error,retryAfter,rateLimitReset}
}
export function ProblemDiagnostic({diagnostic}:{diagnostic?:string}){
  return diagnostic?<details><summary>查看错误详情</summary><p>{diagnostic}</p></details>:null
}
export function ProblemNotice({problem,role='alert'}:{problem:Problem;role?:'alert'|'status'}){
  const hint=retryHint(problem,problem.retryAction)
  return <div role={role}><p>{problem.summary}{hint?' '+hint:''}</p><ProblemDiagnostic diagnostic={problem.diagnostic}/></div>
}
