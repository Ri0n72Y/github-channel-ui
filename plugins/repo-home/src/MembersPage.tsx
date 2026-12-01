import { repoIssuesApi } from '../../repo-issues/src/api'
import { useSessionStatus, type SessionApi } from '../../github-access/src/useRepositoryParticipation'
import { loginHref } from '../../github-access/src/access'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { readDisplayBranch, type RepoHomeApi, type RepoHomeData } from './service'
import { MemberManagementLink, MemberProfile, TeamStatus } from './Team'
import styles from './RepoHome.module.css'
import { useMemberWriteAccess } from './useMemberWriteAccess'
/** @summary Read the selected branch team file and display cards in its exact stored order. */
export default function MembersPage({ api, issueApi=repoIssuesApi }: { api: RepoHomeApi; issueApi?:SessionApi }) {
  const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<{scope:string;data:RepoHomeData}|null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const branch = readDisplayBranch(owner, repo,'')
  const scope=JSON.stringify([owner,repo,branch,revision])
  const data=loaded?.scope===scope?loaded.data:null
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(owner+'/'+repo+'/'+branch+'/'+revision)
  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const readInstalled=data?.venture?.state==='ready'&&values.home==='installed'&&!accessReason
  const session=useSessionStatus(issueApi,scope+'/'+revision,readInstalled)
  const memberWrite = useMemberWriteAccess(api, owner, repo, data?.venture?.branch??'', revision, data?.venture?.state==='ready'&&readInstalled&&session==='authenticated')
  useEffect(()=>subscribeSessionChanged(()=>setRevision(n=>n+1)),[])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    void api.getHome(owner, repo, branch, controller.signal).then(result => {
      if (!controller.signal.aborted) {observe('home',result.repositoryAccess);setLoaded({scope,data:result})}
    }).catch(e => { if (!controller.signal.aborted) {observe('home',undefined);if(!report(e))setError(e instanceof Error ? e.message : String(e))} })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [api, owner, repo, branch, scope, revision, report, observe])
  if(data&&data.venture?.state!=='ready')return <p role="status">团队暂不可用。<Link to={base}>返回项目</Link></p>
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
    {accessReason?<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={()=>setRevision(n=>n+1)}/>: (readOnly||(values.home==='unknown'&&data))&&<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={()=>setRevision(n=>n+1)} retryDisabled={loading}/>}
    {readInstalled&&session==='anonymous'&&<p><a href={loginHref(base+'/members')}>登录 GitHub 检查成员登记权限</a></p>}
    {readInstalled&&session==='error'&&<p role="status">登录状态暂无法确认。 <button type="button" onClick={()=>setRevision(n=>n+1)}>重新核验</button></p>}
    {readInstalled&&memberWrite.state==='denied'&&<p className={styles.memberPermission}>当前账号没有成员登记权限。</p>}
    {readInstalled&&memberWrite.state==='error'&&<div className={styles.memberPermission} role="status">
      登记权限暂无法验证：{memberWrite.error}
      <button type="button" onClick={memberWrite.retry}>重试检查</button>
    </div>}
    {(loading || error || (data && data.team.state !== 'ready')) && <div className={styles.memberReadStatus}>
      {loading && <p role="status">正在读取成员文件…</p>}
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
