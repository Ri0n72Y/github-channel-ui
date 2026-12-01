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
  accessBlocked?: boolean
  interactionBlocked?: boolean
  onRetry(): void
}
const stateText: Record<string, string> = {
  config_missing: '尚未配置频道。',
  invalid_config: '频道配置无效。',
  sync_branch_missing: 'Venture 默认分支不存在。',
  no_channels: '尚未配置频道。',
  snapshot_incomplete: '讨论读取不完整，暂时无法确定当前频道，请重试。',
}
function issueUrl(owner: string, repo: string, number: number) {
  return '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
    '/issues/' + number
}

/** @summary Display one repository's Channel selection with existing Issue detail navigation. */
export default function ChannelView({ owner, repo, loading, snapshot, error, accessBlocked=false, interactionBlocked=false, onRetry }: Props) {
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
    {error && !accessBlocked && <div className={styles.error} role="alert">读取失败：{error} <button type="button" onClick={onRetry}>重试读取</button></div>}
    {!loading && snapshot && snapshot.state !== 'ready' &&
      <section className={styles.notice} role="status">
        <h2>频道暂不可用</h2>
        <p>{stateText[snapshot.state] || snapshot.state}</p>
        {snapshot.error && <p>{snapshot.error}</p>}
        {snapshot.state==='snapshot_incomplete'&&!accessBlocked&&!error&&<button type="button" onClick={onRetry}>重试读取</button>}
        {snapshot.state==='no_channels'&&!interactionBlocked&&!accessBlocked&&!error&&
          <div className={styles.noticeActions}><Link to={base+'/config/venture'}>项目设置</Link>
          <p>先在项目设置中添加频道名称，再同步对应标签。</p></div>}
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
    {!loading&&!error&&!accessBlocked&&snapshot&&['ready','no_channels'].includes(snapshot.state)&&<div className={styles.noticeActions}><Link to={base+'/issues'}>全部讨论</Link>{!interactionBlocked&&<Link to={base+'/config/venture'}>新建频道设置</Link>}</div>}
  </section>
}
