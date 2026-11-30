import { repoIssuesApi } from '../../repo-issues/src/api'
import { useRepositoryParticipation, type ParticipationApi } from '../../github-access/src/useRepositoryParticipation'
import { loginHref } from '../../github-access/src/access'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import { parseGitHubRepositoryUrl } from '../../repo-issues/src/target.mjs'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { summarizeReadme } from './domain.mjs'
import { SafeMarkdown } from './SafeMarkdown'
import type { RepoHomeApi, RepoHomeData, RepoFeedIssue } from './service'
import { memberWriteBranch, readDisplayBranch } from './service'
import { MemberManagementLink, TeamStrip, TeamStatus } from './Team'
import { useMemberWriteAccess } from './useMemberWriteAccess'
import { RepoIssueActivityCard } from './RepoIssueActivityCard'
import styles from './RepoHome.module.css'
import {CreationReceipt,useCreationReceipt} from '../../repository-create/src/CreationReceipt'
import type {RepositoryCreateApi} from '../../repository-create/src/service'
import type {WriteCheck} from '../../shared/src/write-check'

const valid = (owner?: string, repo?: string) => !!owner && !!repo &&
  /^[a-z\d-]{1,39}$/i.test(owner) && /^[a-z\d._-]{1,100}$/i.test(repo)
const errorText = (e: unknown) => e instanceof Error ? e.message : '网络请求失败'

export type RepoHomeTheme = 'dark' | 'light'

/** Optional presentation input only. No production source or file convention is enabled. */
export function safeRepoTitleCover(value: unknown, owner: string, repo: string): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  const match = /^https:\/\/raw\.githubusercontent\.com\/([a-z\d-]{1,39})\/([a-z\d._-]{1,100})\/([a-f\d]{40})\/([a-z\d._/-]+\.(?:png|jpe?g|gif|webp|avif))$/i.exec(value)
  if (!match || match[0] !== value || ['.','..'].includes(match[2]) || match[1].toLowerCase() !== owner.toLowerCase() ||
      match[2].toLowerCase() !== repo.toLowerCase() || match[4].split('/').some(p => !p || p === '.' || p === '..')) return null
  return value
}

function TitleCover({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  return failed ? null : <div className={styles.coverLayer} aria-hidden="true">
    <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  </div>
}

/** Use measured card width without CSS containment on the fixed Popover ancestors. */
export function titleLayout(width: number) {
  return width >= 1100 ? 'wide' : width >= 700 ? 'medium' : width >= 480 ? 'narrow' : 'small'
}

function ReadmeDetails({content}:{content:string}) {
  const [open,setOpen]=useState(false)
  return <details className={styles.secondaryDetails} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>站内阅读项目说明</summary>
    {open && <>
      <p>显示本次已取得的 README；相对链接、图片及其他不支持的格式请查看 GitHub 原文。</p>
      <SafeMarkdown body={content} article />
    </>}
  </details>
}

/** @summary Orchestrate independent hero/team loading and one-at-a-time cancellable issue pagination. */
export default function RepoHomePage(props:{ api: RepoHomeApi; theme?: RepoHomeTheme; coverUrl?: string; issueApi?:ParticipationApi;creationApi?:RepositoryCreateApi;creationFixture?:boolean }) {
  const {owner='',repo=''}=useParams<'owner'|'repo'>()
  const {receipt,checking}=useCreationReceipt(owner,repo,props.creationApi,props.creationFixture)
  const branch=readDisplayBranch(owner,repo,receipt?.defaultBranch)
  if(checking)return <p role="status">正在核验仓库创建结果…</p>
  return <RepoHomeContent key={owner+'/'+repo+'/'+branch} {...props} creationReceipt={receipt}/>
}
function RepoHomeContent({ api, theme, coverUrl, issueApi=repoIssuesApi, creationReceipt }: { api: RepoHomeApi; theme?: RepoHomeTheme; coverUrl?: string; issueApi?:ParticipationApi;creationReceipt:WriteCheck|null }) {
  const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
  // A local viewing preference. GitHub repository-wide configuration is managed separately.
  const branch = readDisplayBranch(owner,repo,creationReceipt?.defaultBranch)
  const [data, setData] = useState<RepoHomeData | null>(null)
  const [homeError, setHomeError] = useState('')
  const [homeLoading, setHomeLoading] = useState(true)
  const [items, setItems] = useState<RepoFeedIssue[]>([])
  const [feedError, setFeedError] = useState('')
  const [feedLoading, setFeedLoading] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [generation, setGeneration] = useState(0)
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(owner+'/'+repo+'/'+branch+'/'+generation)
  const readInstalled=!accessReason&&values.home==='installed'&&values.feed==='installed'
  const readUncertain=Object.values(values).includes('unknown')
  const participation=useRepositoryParticipation(issueApi,owner,repo,owner+'/'+repo+'/'+branch+'/'+generation,readInstalled)
  const memberWrite=useMemberWriteAccess(api,owner,repo,memberWriteBranch,generation,Boolean(data)&&readInstalled&&participation.session==='authenticated')
  useEffect(()=>subscribeSessionChanged(()=>setGeneration(n=>n+1)),[])
  const nextPage = useRef(1), pendingPage = useRef<AbortController | null>(null), stopped = useRef(false)
  const controllers = useRef<Set<AbortController>>(new Set())
  const sentinel = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<ReturnType<typeof titleLayout>>('small')
  const titleCard = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = titleCard.current
    if (!node) return
    const measure = () => setLayout(titleLayout(node.getBoundingClientRect().width))
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(node)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setHomeLoading(true); setHomeError('')
    if (valid(owner, repo)) {
      void api.getHome(owner, repo, branch, controller.signal).then(result => {
        if (controller.signal.aborted) return
        observe('home',result.repositoryAccess)
        setData(result)
      }).catch(e => { if (!controller.signal.aborted) { observe('home',undefined); if(!report(e))setHomeError(errorText(e)) } })
        .finally(() => { if (!controller.signal.aborted) setHomeLoading(false) })
    } else { setHomeLoading(false); setHomeError('仓库 URL 参数无效') }
    return () => controller.abort()
  }, [api, owner, repo, branch, generation, report, observe])

  const loadPage = useCallback(async () => {
    if (!valid(owner, repo) || pendingPage.current || stopped.current) return
    const page = nextPage.current
    const controller = new AbortController()
    pendingPage.current = controller
    controllers.current.add(controller)
    setFeedLoading(true); setFeedError('')
    try {
      const result = await api.getFeed(owner, repo, page, controller.signal, [])
      if (controller.signal.aborted) return
      if (result.page !== page || !Array.isArray(result.items)) throw Error('分页响应无效')
      observe('feed',result.repositoryAccess)
      setItems(previous => {
        const current=page===1?[]:previous
        const ids = new Set(current.map(i => i.id))
        return [...current, ...result.items.filter(i => !i.pull_request && !ids.has(i.id) && ids.add(i.id))]
          .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      })
      nextPage.current = page + 1
      setHasMore(result.hasMore)
      if (!result.hasMore) stopped.current = true
    } catch (e) {
      if (!controller.signal.aborted) { stopped.current = true; observe('feed',undefined); if(!report(e)) setFeedError(errorText(e)) }
    } finally {
      controllers.current.delete(controller)
      if (pendingPage.current === controller) pendingPage.current = null
      if (!controller.signal.aborted) setFeedLoading(false)
    }
  }, [api, owner, repo, report, observe])

  useEffect(() => {
    controllers.current.forEach(c => c.abort()); controllers.current.clear()
    pendingPage.current = null; stopped.current = false; nextPage.current = 1
    setHasMore(true); setFeedError(''); setFeedLoading(false)
    void loadPage()
    return () => { controllers.current.forEach(c => c.abort()); controllers.current.clear(); stopped.current = true }
  }, [loadPage, generation])

  useEffect(() => {
    const node = sentinel.current
    if (!node || !hasMore || !!feedError || feedLoading) return
    let timeout: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(entries => {
      if (entries.some(x => x.isIntersecting)) {
        if (timeout) clearTimeout(timeout)
        timeout = setTimeout(() => { void loadPage() }, 200)
      }
    }, { rootMargin: '400px 0px' })
    observer.observe(node)
    return () => { observer.disconnect(); if (timeout) clearTimeout(timeout) }
  }, [hasMore, feedError, feedLoading, items.length, loadPage])

  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const source = parseGitHubRepositoryUrl('https://github.com/' + owner + '/' + repo)
  const sourceUrl = source?.owner === owner && source.name === repo ? source.url : null
  const readmePath = data?.readme.path
  const safeReadmePath = typeof readmePath === 'string' && readmePath.split('/').every(part=>
    part && part!=='.' && part!=='..' && !/[\\\u0000-\u001f\u007f]/.test(part))
  const readmeUrl = data?.readme.state === 'ready' && safeReadmePath && readmePath
    ? 'https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
      '/blob/' + encodeURIComponent(data.branch) + '/' + readmePath.split('/').map(encodeURIComponent).join('/')
    : ''
  const description = data?.repository.description?.trim() || ''
  const readmeSummary = data?.readme.state === 'ready'
    ? summarizeReadme(data.readme.content || '', data.repository.name).trim() : ''
  const compact = (value: string) => value.replace(/\s+/g, ' ').trim()
  const descKey = compact(description).toLowerCase(), readmeText = compact(readmeSummary)
  const readmeKey = readmeText.toLowerCase()
  const summary = descKey && readmeKey && !descKey.includes(readmeKey)
    ? (readmeKey.startsWith(descKey)
      ? readmeText.slice(compact(description).length).replace(/^[\s.。:：;；,，-]+/, '') : readmeText) : ''
  const cover = data ? safeRepoTitleCover(coverUrl, owner, repo) : null
  return <section className={[styles.page, styles.homePage].join(' ')} data-lc-theme={theme}>
    <div className={styles.homeLayout}>
    {creationReceipt&&<CreationReceipt receipt={creationReceipt} unavailable={!homeLoading&&!data} retry={()=>setGeneration(n=>n+1)}/>}
    {accessReason?<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={()=>setGeneration(n=>n+1)}/>: (readOnly||(readUncertain&&Boolean(data||items.length)))&&<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={()=>setGeneration(n=>n+1)} retryDisabled={homeLoading||feedLoading}/>}
    <div className={styles.titleCard} ref={titleCard} data-title-layout={layout} hidden={Boolean(accessReason&&!data)}>
    {homeLoading && <p role="status">正在读取项目介绍与团队…</p>}
    {homeError && <p role="alert">{homeError} <button type="button" onClick={() => setGeneration(n => n + 1)}>重试介绍</button>
      {!accessReason && sourceUrl && <> <a href={sourceUrl} target="_blank" rel="noopener noreferrer">在 GitHub 查看原仓库</a></>}
    </p>}
    {data && <>
      {cover && <TitleCover key={cover} url={cover}/>}
      <header className={styles.titleContent}>
        <div className={styles.titleIdentity}>
          <span className={styles.projectMark} aria-hidden="true">{Array.from(data.repository.name.trim())[0]?.toUpperCase() || '?'}</span>
          <div className={styles.identityCopy}>
            <p className={styles.eyebrow}>{data.repository.full_name}</p>
            <h1>{data.repository.name}</h1>
            {description || readmeSummary ? <p className={styles.titleIntro}>{[description || readmeSummary, summary].filter(Boolean).join(" ")}</p> :
              <p className={styles.muted}>暂无项目简介。</p>}
          </div>
        </div>
        <div className={styles.titleReadme}>
          <h2>项目说明</h2>
          {data.readme.state === 'missing' && <p className={styles.muted}>暂无 README。</p>}
          {data.readme.state === 'error' && <p role="status">
            README 读取失败：{data.readme.error} <button type="button" onClick={() => setGeneration(n => n + 1)}>重试</button>
          </p>}
          {data.readme.state==='ready' && typeof data.readme.content==='string' && readmeUrl &&
            <ReadmeDetails key={data.branch+'/'+readmePath} content={data.readme.content}/>}
          {readmeUrl ? <a className={styles.readmeLink} href={readmeUrl} target="_blank" rel="noopener noreferrer">完整项目说明（GitHub）</a> :
            data.readme.state!=='missing' && <a className={styles.readmeLink} href={'https://github.com/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo)} target="_blank" rel="noopener noreferrer">在 GitHub 查看项目说明</a>}
        </div>
        <div className={[styles.actions, styles.titleActions].join(' ')}>
          <Link to={base + '/channels'}>项目频道</Link>
          <details className={styles.secondaryDetails}>
            <summary>项目设置与来源</summary>
            <p>当前展示分支：<code>{branch}</code></p>
            <Link to={base + '/config'}>仓库配置与本机偏好</Link>
            <a href={data.repository.html_url} target="_blank" rel="noopener noreferrer">GitHub 仓库</a>
          </details>
        </div>
      </header>
    </>}
    {(!accessReason||data)&&<section className={[styles.section, styles.teamPanel].join(' ')} aria-labelledby="team-heading"
      data-team-state={data?.team.state || (homeLoading ? 'loading' : 'unavailable')}>
      <h2 id="team-heading">团队成员</h2>
      {data ? <TeamStatus team={data.team} base={base} branch={branch}
        onRetry={() => setGeneration(n => n + 1)} /> : !homeLoading && !accessReason && <p>团队信息不可用。</p>}
      {data?.team.state === 'ready' && <TeamStrip members={data.team.members} base={base} />}
      <div className={[styles.sectionHead, styles.teamActions].join(' ')}>
        <Link to={base + '/members'}>查看全部成员</Link>
        {readInstalled && data && ['ready', 'empty', 'missing'].includes(data.team.state) &&
          <MemberManagementLink base={base} state={memberWrite.state} />}
      </div>
    </section>}
    </div>
    {(!accessReason||items.length>0)&&<section className={[styles.section, styles.feedSection].join(' ')} aria-labelledby="feed-heading">
      <div className={styles.sectionHead}><h2 id="feed-heading" tabIndex={-1}>项目动态</h2>
        {readInstalled&&participation.state==='allowed'&&<Link to={base + '/issues/new'}>发布动态</Link>}
        </div>
      {readInstalled&&participation.state==='anonymous'&&<p><a href={loginHref(base)}>登录 GitHub 参与项目互动</a></p>}
      {readInstalled&&participation.state==='error'&&<p role="status">互动权限暂无法确认。 <button type="button" onClick={()=>setGeneration(n=>n+1)}>重新核验</button></p>}
      <div className={styles.feed}>{items.map(issue => <RepoIssueActivityCard
        key={issue.id} issue={issue} base={base} />)}</div>
      {items.length === 0 && !feedLoading && !feedError && !hasMore && <p>暂无项目动态。</p>}
      {feedError && <p role="alert">动态读取失败：{feedError} <button type="button" onClick={() => { stopped.current = false; setFeedError(''); void loadPage() }}>重试本页</button></p>}
      {feedLoading && <p role="status">正在加载动态…</p>}
      {!accessReason && !feedLoading && !feedError && hasMore && <button type="button" onClick={() => void loadPage()}>加载更多</button>}
      {!hasMore && <p className={styles.muted}>已加载全部动态</p>}
      <div ref={sentinel} aria-hidden="true" />
    </section>}
    </div>
  </section>
}
