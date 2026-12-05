import {RATE_LIMIT_READ} from '../../shared/src/rate-limit-copy'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import { Link as RouteLink } from 'react-router'
import { channelIssueCreatePath } from '../../repo-issues/src/target.mjs'
import type { ChannelSnapshot } from './service'
import styles from './ChannelView.module.css'
import { LocalTime } from '../../shared/src/Presentation'

type Props = {
  owner: string
  repo: string
  loading: boolean
  snapshot: ChannelSnapshot | null
  error: string
  errorStatus?:number
  accessBlocked?: boolean
  interactionBlocked?: boolean
  onRetry(): void
}
const stateText: Record<string, string> = {
  config_missing: '尚未配置频道。',
  invalid_config: '频道配置无效。',
  sync_branch_missing: '项目的默认分支不存在，请联系项目管理者。',
  no_channels: '管理员可以在项目设置中添加频道。',
  snapshot_incomplete: '讨论读取不完整，暂时无法确定当前频道，请重试。',
}
function issueUrl(owner: string, repo: string, number: number) {
  return '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
    '/issues/' + number
}

/** @summary Display one repository's Channel selection with existing Issue detail navigation. */
export default function ChannelView({ owner, repo, loading, snapshot, error, errorStatus, accessBlocked=false, interactionBlocked=false, onRetry }: Props) {
  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  return <section className={styles.page}>
    <nav className={styles.breadcrumb} aria-label="频道导航">
      <Link to={base}>项目主页</Link><span aria-hidden="true">/</span><span>频道</span>
    </nav>
    <header className={styles.header}>
      <div className={styles.identity}>
        <p className={styles.eyebrow}>{owner}/{repo}</p>
        <h1>项目频道</h1>
        <p>选择频道，查看并参与当前讨论。</p>
      </div>
    </header>
    {loading && <p role="status">正在加载频道…</p>}
    {error && !accessBlocked && <div className={styles.error} role="alert">{errorStatus===429?RATE_LIMIT_READ:errorStatus===404?'项目不存在或无法访问。':errorStatus===403?'暂时无法访问频道。':'暂时无法读取频道。'} <button type="button" onClick={onRetry}>重试读取</button><details><summary>查看错误详情</summary><p>{error}</p></details></div>}
    {!loading && snapshot && snapshot.state !== 'ready' &&
      <section className={styles.notice} role="status">
        <h2>{snapshot.state==='no_channels'?'暂无频道':'暂时无法读取频道'}</h2>
        {snapshot.state!=='no_channels'&&<p>{stateText[snapshot.state] || '暂时无法确认频道状态。'}</p>}
        {snapshot.error && <details><summary>查看错误详情</summary><p>{snapshot.error}</p></details>}
        {snapshot.state==='snapshot_incomplete'&&!accessBlocked&&!error&&<button type="button" onClick={onRetry}>重试读取</button>}
        {snapshot.state==='no_channels'&&!interactionBlocked&&!accessBlocked&&!error&&
          <p>在项目设置中添加频道并应用变更。</p>}
      </section>}
    {!loading && snapshot?.state === 'ready' && <>
      <ul className={styles.grid}>
        {snapshot.channels.map(channel=>{
          const identity=<div className={styles.cardIdentity}>
            <span className={styles.channelMark} aria-hidden="true">#</span>
            <div><h2>{channel.name}</h2></div>
          </div>
          const createPath=channelIssueCreatePath(owner,repo,channel.label)
          return <li className={styles.card} key={channel.label}>
            {channel.issue?<Link className={styles.cardLink} to={issueUrl(owner,repo,channel.issue.number)}>
              {identity}
              <div className={styles.issueSummary}>
                <p className={styles.status}>当前讨论</p>
                <h3>{channel.issue.title}</h3>
                <p className={styles.meta}>作者：{channel.issue.author || '未知'} ·
                  创建时间：<LocalTime value={channel.issue.createdAt}/> · 评论：{channel.issue.comments}</p>
              </div>
            </Link>:<>{identity}<p className={styles.empty}>暂无进行中的讨论。</p>
              {!interactionBlocked&&!accessBlocked&&!error&&(channel.labelReady===true&&createPath?<RouteLink to={createPath}>新建频道</RouteLink>:<Link to={base+'/config/venture'}>先完成频道设置</Link>)}</>}
          </li>
        })}
      </ul>
    </>}
    {!loading&&!error&&!accessBlocked&&snapshot&&['ready','no_channels'].includes(snapshot.state)&&<div className={styles.noticeActions}><Link to={base+'/issues'}>全部讨论</Link>{!interactionBlocked&&<Link to={base+'/config/venture'}>添加频道</Link>}</div>}
  </section>
}
