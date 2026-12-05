import {readFailureText} from '../../shared/src/rate-limit-copy'
import { repoIssuesApi } from '../../repo-issues/src/api'
import { useRepositoryParticipation, type ParticipationApi } from '../../github-access/src/useRepositoryParticipation'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import {requestState,requestStatus} from '../../shared/src/browser-http'
import { readDisplayBranch, type RepoHomeApi, type MemberReadData } from './service'
import { MemberManagementLink, MemberProfile, TeamStatus } from './Team'
import styles from './RepoHome.module.css'
import { useMemberWriteAccess } from './useMemberWriteAccess'
/** @summary Read the selected branch team file and display cards in its exact stored order. */
export default function MembersPage({ api, issueApi=repoIssuesApi,narrowRead=false }: { api: RepoHomeApi; issueApi?:ParticipationApi;narrowRead?:boolean }) {
  const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<{scope:string;data:MemberReadData}|null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [unavailable,setUnavailable]=useState(false)
  const branch = narrowRead?'':readDisplayBranch(owner, repo,'')
  const scope=JSON.stringify([owner,repo,branch,revision])
  const data=loaded?.scope===scope?loaded.data:null
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(owner+'/'+repo+'/'+branch+'/'+revision)
  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const readInstalled=data?.venture?.state==='ready'&&values.home==='installed'&&!accessReason
  const participation=useRepositoryParticipation(issueApi,owner,repo,scope+'/'+revision,readInstalled)
  const session=participation.session
  const memberWrite = useMemberWriteAccess(api, owner, repo, data?.venture?.branch??'', revision, data?.venture?.state==='ready'&&readInstalled&&participation.admin,participation.actor??undefined)
  useEffect(()=>subscribeSessionChanged(()=>setRevision(n=>n+1)),[])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('');setUnavailable(false)
    const read=narrowRead&&api.getMembers?api.getMembers(owner,repo,controller.signal):api.getHome(owner,repo,branch,controller.signal)
    void read.then(result => {
      if (!controller.signal.aborted) {observe('home',result.repositoryAccess);setLoaded({scope,data:result})}
    }).catch(e => { if (!controller.signal.aborted) {observe('home',undefined);setUnavailable(requestStatus(e)===409&&requestState(e)==='project_unavailable');if(!report(e))setError(readFailureText(e,String(e)))} })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [api, owner, repo, branch, scope, revision, report, observe,narrowRead])
  if(unavailable||data&&data.venture?.state!=='ready')return <p role="status">团队暂不可用。<Link to={base}>返回项目</Link></p>
  return <section className={[styles.page, styles.membersPage].join(' ')}>
    <nav className={styles.membersBreadcrumb} aria-label="成员页面导航">
      <Link to={base}>项目主页</Link><span aria-hidden="true"> / </span><span>团队成员</span>
    </nav>
    <header className={styles.membersHeader}>
      <div className={styles.membersHeading}>
        <h1>团队成员 {data?.team.state === 'ready' || data?.team.state === 'empty'
          ? '(' + data.team.members.length + ')' : ''}</h1>
      </div>
      {readInstalled&&<MemberManagementLink base={base} state={memberWrite.state} />}
    </header>
    {accessReason?<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={()=>setRevision(n=>n+1)}/>: (readOnly||(values.home==='unknown'&&data))&&<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={()=>setRevision(n=>n+1)} retryDisabled={loading} compact={!loading&&!error&&!!data&&['ready','empty'].includes(data.team.state)}/> }
    
    {readInstalled&&session==='error'&&<p role="status">登录状态暂无法确认。 <button type="button" onClick={()=>setRevision(n=>n+1)}>重新核验</button></p>}

    {readInstalled&&memberWrite.state==='error'&&<div className={styles.memberPermission} role="status">
      登记权限暂无法验证：{memberWrite.error}
      <button type="button" onClick={memberWrite.retry}>重试检查</button>
    </div>}
    {(loading || error || (data && data.team.state !== 'ready')) && <div className={styles.memberReadStatus}>
      {loading && <p role="status">正在加载成员…</p>}
      {error && <p role="alert">{error} <button type="button" onClick={() => setRevision(n => n + 1)}>重试</button></p>}
      {data && <TeamStatus team={data.team} base={base} branch={data.venture?.branch} onRetry={() => setRevision(n => n + 1)} />}
    </div>}
    {data?.team.state === 'ready' && <div className={styles.memberGrid}>
      {data.team.members.map(member => <article className={styles.memberCard} key={member.id}>
        <MemberProfile member={member} variant="card" />
      </article>)}
    </div>}
  </section>
}
