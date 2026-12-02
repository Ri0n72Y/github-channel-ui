import { inspectPersonalInstallation, ProbeError } from './_installation-probe.mjs'
import { parseGitHubRepositoryUrl } from '../../repo-issues/src/target.mjs'

/** Server-only evidence. No grant decision and no browser serialization. */
export async function personalRepositoryEvidence(actor,fetcher){
  const result=await inspectPersonalInstallation({actor,fetcher,includeEvidence:true})
  if(result.state!=='installed'){
    const state=result.state==='not_installed'?'account_installation_required':result.state==='suspended'?'account_installation_suspended':'account_installation_unknown'
    throw Object.assign(new ProbeError('请重新核验个人 APP 安装状态',result.status||403,state),{
      rateLimitHeaders:{...(result.retryAfter?{'Retry-After':result.retryAfter}:{}),...(result.rateLimitReset?{'X-RateLimit-Reset':result.rateLimitReset}:{})}
    })
  }
  if(!Number.isSafeInteger(result.installation?.id)||result.installation.id<=0)
    throw new ProbeError('安装身份无法确认',502,'rejected')
  return result
}
/** The caller supplies its authenticated GET adapter; path and pagination remain fixed. */
export async function personalRepositoryPage(get,installation,token,page){
  if(!Number.isSafeInteger(installation)||installation<=0||!Number.isInteger(page)||page<1||page>5)
    throw new ProbeError('项目分页参数无效',400,'rejected')
  const {data}=await get('/user/installations/'+installation+'/repositories?per_page=100&page='+page,token)
  if(!Number.isSafeInteger(data?.total_count)||data.total_count<0||!Array.isArray(data.repositories)||
    data.repositories.length!==Math.min(100,Math.max(0,data.total_count-(page-1)*100)))
    throw new ProbeError('项目列表响应不完整',502,'rejected')
  return data
}
/** Explicit public DTO; no permission metadata, no source/Topic/admin eligibility. */
export function personalPublicProject(item,actor){
  if(!Number.isSafeInteger(item?.id)||item.id<=0||item.private!==false||item.disabled!==false||
    typeof item.archived!=='boolean'||item.owner?.id!==actor.id||item.owner.type!=='User'||
    typeof item.owner.login!=='string'||item.owner.login.toLowerCase()!==actor.login.toLowerCase()||
    typeof item.name!=='string'||typeof item.full_name!=='string')return null
  const target=parseGitHubRepositoryUrl('https://github.com/'+item.full_name)
  if(!target||target.full_name!==item.full_name||target.owner.toLowerCase()!==item.owner.login.toLowerCase()||
    target.name.toLowerCase()!==item.name.toLowerCase())return null
  return {id:item.id,owner:target.owner,repo:target.name,full_name:target.full_name,html_url:target.url,archived:item.archived}
}
