import ProjectGate from '../../repo-home/src/ProjectGate'
import type {RepoHomeApi} from '../../repo-home/src/service'
import {ProblemNotice,readProblem} from '../../shared/src/RequestProblem'
import { verifiedParticipation } from '../../github-access/src/useRepositoryParticipation'
import { UnsupportedRepositoryRoute } from '../../repo-issues/src/RepositoryLink'
import { parseGitHubRepositoryUrl, resourcePath } from '../../repo-issues/src/target.mjs'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { repoAccessReason, loginHref } from '../../github-access/src/access'
import { Navigate,useParams, useLocation, useNavigate } from 'react-router'
import type { Context } from '@deepseek-ai/cordis'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { RepoIssueStore } from '../../repo-issues/src/index'
import type { Verification as GithubVerification } from '../../repo-issues/src/api'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import { IssueWorkspace } from './issue-workspace'
import styles from './RepoPanel.module.css'

type Verification = { status: 'idle' | 'loading' | 'success' | 'error'; data?: GithubVerification; message?: string; relogin?: boolean }

/** @summary Display the repositories and Issues exposed by the repository service. */
export function RepoPanel({ store }: { store: RepoIssueStore }) {
  const {owner,repo} = useParams<'owner'|'repo'>()
  const location = useLocation()
  const navigate=useNavigate()
  const routePath=owner&&repo?resourcePath(owner,repo,'issues'):null
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [routeStarted,setRouteStarted]=useState('')
  const currentRoute=owner&&repo?owner+'/'+repo:''
  const s=owner&&repo&&((store.readyRead&&routeStarted!==currentRoute)||snapshot.targetUrl.toLowerCase()!==('https://github.com/'+owner+'/'+repo).toLowerCase())
    ? {...snapshot,repos:[],selected:'',issues:[],error:'',availability:'checking',actionUrl:null,targetUrl:'',loading:true}:snapshot
  // Only the verified current repository supplies list and publication navigation.
  const workspaceTarget=parseGitHubRepositoryUrl(s.targetUrl)
  const workspaceAvailable=Boolean(workspaceTarget&&['connected','read_only','read_unknown','checking','stale'].includes(s.availability)&&
    s.repos.some(item=>item.full_name.toLowerCase()===workspaceTarget.full_name.toLowerCase()&&
      item.full_name===s.selected))
  const accessReason=repoAccessReason(Object.assign(new Error(s.error),{state:s.availability}))
  const [session, setSession] = useState<'checking' | 'connected' | 'anonymous' | 'blocked' | 'error'>('checking')
  const sessionActor=useRef<number|null>(null)
  const [verification, setVerification] = useState<Verification>({ status: 'idle' })
  const verifyRevision = useRef(0)
  const verifyAbort = useRef<AbortController|null>(null)
  const [sessionRevision,setSessionRevision]=useState(0)
  const [repositoryUrl,setRepositoryUrl]=useState('')
  const [inputError,setInputError]=useState('')
  useEffect(()=>subscribeSessionChanged(()=>{
    sessionActor.current=null;verifyRevision.current++;verifyAbort.current?.abort();setSession('checking');setSessionRevision(n=>n+1);setVerification({status:'idle'})
    void store.refresh()
  }),[store])

  function submitRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const target=parseGitHubRepositoryUrl(repositoryUrl)
    const path=target&&resourcePath(target.owner,target.name,'issues')
    if(!target||!path){
      setInputError('请输入有效的 GitHub 项目链接。此地址可能与站内保留路径冲突。')
      return
    }
    setInputError('')
    verifyRevision.current++
    verifyAbort.current?.abort()
    setVerification({ status: 'idle' })
    if(owner&&repo&&target.full_name.toLowerCase()!==(owner+'/'+repo).toLowerCase())navigate(path)
    else void store.connect(owner&&repo?'https://github.com/'+owner+'/'+repo:target.url)
  }

  const verifyUserAndRepo=useCallback(async function verifyUserAndRepo() {
    const repo = s.repos.find(item => item.full_name === s.selected)
    if (!repo || session !== 'connected' || s.availability!=='connected') return
    const revision = ++verifyRevision.current
    verifyAbort.current?.abort()
    const controller=new AbortController()
    verifyAbort.current=controller
    setVerification({ status: 'loading' })
    try {
      const data=await store.api.verify(repo.owner,repo.name,controller.signal,sessionActor.current??undefined)
      if (revision !== verifyRevision.current || controller.signal.aborted) return
      if(data.user.id!==sessionActor.current)throw Error('当前 GitHub 账号已变化，请重新核验')
      setVerification({status:'success',data})
    } catch (error) {
      if (revision !== verifyRevision.current || controller.signal.aborted) return
      setVerification({status:'error',
        message:error instanceof Error?error.message:'网络请求失败',
        relogin:Boolean(error instanceof Error&&'relogin' in error&&error.relogin===true)})
    }
  },[store,session,s.selected,s.availability,s.loading])
  useEffect(()=>{
    if(session==='connected'&&s.availability==='connected'&&!s.loading&&s.selected)void verifyUserAndRepo()
    else {verifyRevision.current++;verifyAbort.current?.abort();setVerification({status:'idle'})}
    return ()=>{verifyRevision.current++;verifyAbort.current?.abort()}
  },[session,s.availability,s.loading,s.selected,verifyUserAndRepo])

  useEffect(()=>{verifyRevision.current++;verifyAbort.current?.abort();setVerification({status:'idle'});setInputError('');if(owner&&repo&&routePath) {const url='https://github.com/'+owner+'/'+repo;setRepositoryUrl(url);void store.connect(url,store.readyRead===true);setRouteStarted(owner+'/'+repo)} return ()=>{store.cancel();verifyRevision.current++;verifyAbort.current?.abort()}},[store,owner,repo,routePath])
  useEffect(()=>{
    const controller=new AbortController()
    setSession('checking')
    void store.api.getAppSession(controller.signal).then(value=>{
      if(!controller.signal.aborted){sessionActor.current=value.actor;setSession(!value.authenticated?'anonymous':value.installation==='installed'&&value.actor!==null?'connected':'blocked')}
    }).catch(()=>{
      if(!controller.signal.aborted)setSession('error')
    })
    return ()=>{
      controller.abort();verifyRevision.current++;verifyAbort.current?.abort()
    }
  },[store,sessionRevision])
  function refreshRepository() {
    verifyRevision.current++
    verifyAbort.current?.abort()
    setVerification({ status: 'idle' })
    void store.refresh()
  }
  if(owner&&repo&&!routePath)return <UnsupportedRepositoryRoute/>
  if(store.readyRead&&!s.loading&&s.availability==='project_unavailable'&&owner&&repo){const base=resourcePath(owner,repo);if(base)return <Navigate to={base} replace/>}
  return <div className={styles.shell}>
    <header><h1>全部讨论</h1><div className={styles.actions}>
      {session === 'connected'||session === 'checking'||session === 'blocked'
        ? null
        : session === 'error'
            ? <button type="button" onClick={()=>setSessionRevision(n=>n+1)}>登录状态检查失败，重试</button>
            : <a href={loginHref(location.pathname)}>使用 GitHub 登录</a>}
      {!accessReason && <button type="button" disabled={!s.targetUrl || s.loading} onClick={refreshRepository}>重新核验</button>}
    </div></header>
    <p>{s.selected ? '当前项目：'+s.selected : '输入 GitHub 项目链接，查看讨论。'}</p>
    <form className={styles.repoForm} onSubmit={submitRepository}>
      <label htmlFor="lc-repo-url">GitHub 项目链接</label>
      <input id="lc-repo-url" className={styles.repoInput} type="url"
        autoComplete="url" required value={repositoryUrl}
        placeholder="https://github.com/owner/repo"
        aria-invalid={Boolean(inputError)} aria-describedby={inputError?'lc-repo-url-error':undefined}
        onChange={event => {setRepositoryUrl(event.target.value);setInputError('')}} />
      <button type="submit">打开讨论列表</button>
    </form>
    {inputError&&<p id="lc-repo-url-error" role="alert">{inputError}</p>}
    {s.availability === 'checking' && <p role="status">正在读取项目…</p>}
    {s.actionUrl && !accessReason && <p><a href={s.actionUrl} target="_blank" rel="noopener noreferrer">
      前往 GitHub 安装或管理授权</a></p>}
    {session==='connected'&&s.availability==='connected'&&verification.status==='error'&&<div role="status">
      <p>暂时无法确认参与权限。{verification.relogin&&<> · <a href={loginHref(location.pathname)}>重新登录</a></>}</p>
      <button type="button" disabled={!s.selected} onClick={()=>void verifyUserAndRepo()}>重新确认权限</button>
    </div>}
    {session==='connected'&&s.availability==='connected'&&verification.status==='success'&&verification.data&&!verifiedParticipation(verification.data,workspaceTarget?.owner??'',workspaceTarget?.name??'')&&<button type="button" onClick={()=>void verifyUserAndRepo()}>重新确认权限</button>}
    {s.loading && s.availability === 'connected' && <p role="status">正在读取讨论…</p>}
    {accessReason&&s.targetUrl&&<RepoAccessNotice owner={s.targetUrl.split('/')[3]} repo={s.targetUrl.split('/')[4]} reason={accessReason} onRetry={refreshRepository} retryDisabled={s.loading}/>}
    {workspaceTarget&&['read_only','read_unknown'].includes(s.availability)&&<RepositoryReadNotice owner={workspaceTarget.owner} repo={workspaceTarget.name} access={s.availability==='read_only'?'unconfirmed':'unknown'} onRetry={refreshRepository} retryDisabled={s.loading} compact={!s.loading&&!s.error}/>}
    {s.availability==='stale'&&<p role="status">重新读取失败，当前显示上次读取的讨论，暂不能参与互动。请重新核验。</p>}
    {s.error && !accessReason && (s.availability==='invalid_target'?<p role="alert">{s.error}</p>:<ProblemNotice problem={readProblem('读取讨论',{...s.errorDetails,error:s.error})}/>)}
    {workspaceTarget && <IssueWorkspace
        key={workspaceTarget.full_name.toLowerCase()}
        repo={workspaceTarget}
        available={workspaceAvailable}
        issues={workspaceAvailable?s.issues:[]}
        loggedIn={session === 'connected'||session==='blocked'} interactionBlocked={s.availability!=='connected'||s.loading||session!=='connected'||verification.status!=='success'||!verification.data||!verifiedParticipation(verification.data,workspaceTarget.owner,workspaceTarget.name)} />}

  </div>
}

/** @summary Contribute the Issues panel while both Cordis services are available. */
export const repoPanel = {
  name: 'repo-panel',
  inject: ['reactUI', 'repoIssues'],
  apply(ctx: Context) {
    const store = ctx.repoIssues.store
    function RepoPanelEntry() {
      const {owner='',repo=''}=useParams<'owner'|'repo'>()
      if(!resourcePath(owner,repo,'issues'))return <UnsupportedRepositoryRoute/>
      if(store.readyRead)return <RepoPanel key={owner+'/'+repo} store={store}/>
      return <ProjectGate key={owner+'/'+repo} owner={owner} repo={repo}><RepoPanel store={store}/></ProjectGate>
    }
    ctx.effect(() => ctx.reactUI.registerPage({
      id: 'repo-panel', path: '/:owner/:repo/issues', Component: RepoPanelEntry,
    }))
  },
}
