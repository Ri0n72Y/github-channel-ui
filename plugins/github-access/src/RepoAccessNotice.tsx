import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { parseGitHubRepositoryUrl, validLoginReturnPath } from '../../repo-issues/src/target.mjs'
import { inspectRepoAccess, loginHref, type AccessResult, type RepoAccessReason } from './access'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import type { RequestFn } from '../../shared/src/browser-http'
import styles from './RepoAccessNotice.module.css'

const AccessRequestContext=createContext<RequestFn|undefined>(undefined)
export function RepoAccessRequestProvider({request,children}:{request:RequestFn;children:ReactNode}){
  return <AccessRequestContext.Provider value={request}>{children}</AccessRequestContext.Provider>
}
const labels: Record<AccessResult['state'],string> = {
  repo_access_required:'暂时无法读取此项目，正在确认访问权限',
  repository_unavailable:'项目不存在、无法访问或未公开',
  installation_suspended:'项目访问已暂停，请联系项目管理者',
  needs_installation:'项目尚未开启平台访问，请联系项目管理者',
  needs_repository_authorization:'项目尚未授权平台访问，请联系项目管理者',
  connected:'当前仓库已授权，可以重新读取',
  login_required:'请登录 GitHub，确认此项目的访问权限',
  account_installation_required:'请安装 APP，授权 Jike Hackathon 访问你的 GitHub 项目',
  account_installation_suspended:'个人 APP 安装已暂停，请恢复后重试',
  account_installation_unknown:'个人 APP 安装状态暂无法确认，请重试',
  rate_limited:'GitHub API 限流，请稍后重试',
  probe_error:'暂时无法确认仓库授权，请重试',
}
/** One notice per page. Probe only after a structured read denial; no success-path request. */
export default function RepoAccessNotice({owner,repo,reason,onRetry,request,retryDisabled=false}:{
  owner:string;repo:string;reason:RepoAccessReason;onRetry():void;request?:RequestFn;retryDisabled?:boolean
}) {
  const {pathname,search}=useLocation()
  const target=parseGitHubRepositoryUrl('https://github.com/'+owner+'/'+repo)
  const returnPath=validLoginReturnPath(pathname+search)==='/'?pathname:pathname+search
  const inheritedRequest=useContext(AccessRequestContext)
  const activeRequest=request??inheritedRequest
  const [revision,setRevision]=useState(0)
  useEffect(()=>subscribeSessionChanged(()=>setRevision(n=>n+1)),[])
  const [result,setResult]=useState<{key:string;value:AccessResult}|null>(null)
  const key=owner+'/'+repo+'/'+reason+'/'+revision
  useEffect(()=>{
    if(reason!=='repo_access_required'&&reason!=='needs_installation'&&reason!=='needs_repository_authorization')return
    const abort=new AbortController()
    // StrictMode setup/cleanup must not start duplicate probes.
    const timer=setTimeout(()=>{void inspectRepoAccess(owner,repo,abort.signal,activeRequest).then(value=>{
      if(!abort.signal.aborted)setResult({key,value})
    }).catch(()=>{})},0)
    return()=>{clearTimeout(timer);abort.abort()}
  },[owner,repo,reason,key,activeRequest])
  const value:AccessResult=result?.key===key?result.value:{state:reason}
  return <section className={styles.notice} aria-label="仓库访问授权">
    <h2>暂时无法访问项目</h2>
    <p role="status">{labels[value.state]}{value.retryAfter?'；请至少等待 '+value.retryAfter+' 秒后重试':value.rateLimitReset?'；限流解除时间 '+new Date(Number(value.rateLimitReset)*1000).toLocaleString():''}</p>
    {value.state==='login_required'&&<a href={loginHref(returnPath)}>登录 GitHub</a>}
    {value.actionUrl&&<a href={value.actionUrl} target="_blank" rel="noopener noreferrer">在 GitHub 管理授权</a>}
    {target && <a href={target.url} target="_blank" rel="noopener noreferrer">在 GitHub 查看项目</a>}
    <button className={value.state==='login_required'||value.actionUrl?styles.secondaryAction:undefined} type="button" disabled={retryDisabled} onClick={onRetry}>重新核验并读取</button>
  </section>
}

/** Non-blocking read-only notice: no additional automatic installation probe. */
export function RepositoryReadNotice({owner,repo,access,onRetry,retryDisabled=false,compact=false}:{
  owner:string;repo:string;access:'unconfirmed'|'unknown';onRetry():void;retryDisabled?:boolean;compact?:boolean
}){
  const target=parseGitHubRepositoryUrl('https://github.com/'+owner+'/'+repo)
  if(compact)return <button type="button" disabled={retryDisabled} onClick={onRetry}>重新确认权限</button>
  return <section className={styles.notice} aria-label="仓库只读访问">
    <h2>项目只读访问</h2>
    <p role="status">{access==='unconfirmed'
      ? '可以阅读此项目。参与讨论或修改内容，请联系项目管理者授权 GitHub App。'
      : '仓库授权状态暂无法确认；已读内容可查看，暂不能参与互动。'}</p>
    {target&&<a href={target.url} target="_blank" rel="noopener noreferrer">在 GitHub 查看项目</a>}
    <button type="button" disabled={retryDisabled} onClick={onRetry}>重新核验并读取</button>
  </section>
}
