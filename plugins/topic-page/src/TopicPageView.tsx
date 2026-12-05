import {readRateLimitCopy} from '../../shared/src/rate-limit-copy'
import {RefreshIcon} from '../../shared/src/Presentation'
import { useRef, type FormEvent, type RefObject, type ReactNode } from 'react'
import {Link} from 'react-router'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import TopicPageHead from './TopicPageHead'
import TopicParticipation from './TopicParticipation'
import type { ParticipationApi } from './participation-service'
import TopicMasonry from './TopicMasonry'
import TopicStatus from './TopicStatus'
import TopicConfigEditor from './TopicConfigEditor'
import {NEW_TOPIC_DRAFT,type TopicConfigDraft,type TopicFormValues} from './topic-config-draft'
import TopicReportDialog from './TopicReportDialog'
import type { TopicPageError, TopicRepository, TopicSnapshot, TopicConfigResult } from './service'
import styles from './topic-page.module.css'

export type TopicPageViewProps = {
  participation?:ParticipationApi; settingsPath?:string; navigationActor?:number|null; navigationRevision?:string; navigationAllowed?:boolean;
  readmeEditor?:ReactNode; configFileDirty?:boolean; onDiscardConfigDraft?:()=>void;
  configOnly?:boolean; owner: string; repo: string; snapshot: TopicSnapshot | null;
  projects: TopicRepository[]; loading: boolean; coverLimited?:boolean; onProjectRefresh?:()=>void;
  error: TopicPageError | null; windowExhausted: boolean;
  canLoadMore?: boolean; loadingMore?: boolean; moreError?: TopicPageError | null;
  sentinelRef?: RefObject<HTMLDivElement | null>; onLoadMore?: () => void;
  draft?: TopicConfigDraft; authenticated?: boolean; appAllowed?:boolean; appMessage?:string; configPending?: boolean; configAllowed?:boolean; configChecking?:boolean; onConfigCheck?:()=>void;
  configError?: string; configPermissionError?:string; configResult?: TopicConfigResult | null; configUncertain?: boolean;
  configReceipt?:string;writeCheckError?:string;
  configAwaitingMerge?: boolean; onConfigRecheck?: () => void;
  onDraftChange?: (value: TopicFormValues) => void; onConfigSave?: () => void;
  onConfirmConfigUnknown?: () => void;
  report: { open: boolean; title: string; body: string; pending: boolean;
    checking: boolean; uncertain: boolean; message: string; url: string };
  writeEnabled: boolean; canReport: boolean;
  onRetry(): void; onOpenReport(): void; onCloseReport(): void;
  onConfirmUnknown(): void; onRecheckReport?():void;
  onReportTitleChange(value: string): void; onReportBodyChange(value: string): void;
  onSubmitReport(event: FormEvent<HTMLFormElement>): void;
}

/** @summary Render Topic projects, explicit search bounds and an editable report without business fetches. */
export default function TopicPageView(props: TopicPageViewProps) {
  const reportButtonRef=useRef<HTMLButtonElement>(null)
  const githubIssuesUrl = 'https://github.com/' + encodeURIComponent(props.owner) + '/' +
    encodeURIComponent(props.repo) + '/issues'
  const base = githubIssuesUrl + '/new'
  const login = '/api/github-login?return_to=' + encodeURIComponent(
    props.configOnly?'/'+props.owner+'/'+props.repo+'/config/topic':'/topic/' + props.owner + '/' + props.repo)
  const editor=props.configAllowed && props.snapshot && <TopicConfigEditor
        snapshot={props.snapshot} draft={props.draft ?? props.snapshot.configText ?? NEW_TOPIC_DRAFT}
        authenticated={props.authenticated === true} appAllowed={props.appAllowed===true} appMessage={props.appMessage} allowed={props.configAllowed===true} checking={props.configChecking===true} onCheck={props.onConfigCheck??(()=>{})}
        pending={props.configPending === true} fileEditing={props.configFileDirty===true} uncertain={props.configUncertain === true}
        awaitingMerge={props.configAwaitingMerge === true}
        onRecheck={props.onConfigRecheck ?? (()=>{})}
        error={props.configError ?? ''} result={props.configResult ?? null} receipt={props.configReceipt}
        loginUrl={login} onChange={props.onDraftChange ?? (() => {})}
        onSave={props.onConfigSave ?? (() => {})}
        onConfirmUnknown={props.onConfirmConfigUnknown ?? (() => {})}/>
  if(props.configOnly){
    const topicPath=resourcePath(props.owner,props.repo,'topic')
    return <section className={styles.configOnlyPage} aria-label="活动设置">
      <nav className={styles.configBreadcrumb} aria-label="面包屑">{topicPath&&<><Link to={topicPath}>活动主页</Link><span aria-hidden="true">/</span></>}<span aria-current="page">活动设置</span></nav>
      <header className={styles.configHeader}><p>{props.owner}/{props.repo}</p><h1>活动设置</h1></header>
      <section className={styles.configReadPanel} aria-label={props.configAllowed?"设置状态":"管理权限"}>
        <div className={styles.configReadHead}><h2>{props.configAllowed?'设置状态':'管理权限'}</h2>
        {props.configAllowed||props.error||props.configPermissionError?<button type="button" aria-label="重新读取活动配置" title="重新读取活动配置" disabled={props.loading||props.configChecking||props.configPending} onClick={props.onRetry}><RefreshIcon/></button>:null}</div>
        {!props.configAllowed&&!props.loading&&!props.error&&(!props.authenticated?<a href={login}>登录 GitHub 后核验活动管理权限</a>:!props.appAllowed?<p role="status">{props.appMessage||'个人 APP 安装状态待确认。'}</p>:<button type="button" disabled={props.configChecking} onClick={props.onConfigCheck}>{props.configChecking?'正在核验活动管理权限…':'检查活动管理权限'}</button>)}
        {!props.configAllowed&&props.configPermissionError&&<p role="alert">{props.configPermissionError}</p>}
        {props.loading&&<p role="status">读取中…</p>}{props.error&&<div role="alert"><p>{props.error.status===429?readRateLimitCopy(props.error as {retryAfter?:string;rateLimitReset?:string}):props.error.status===403?'暂时无法访问活动设置。':props.error.status===404?'活动不存在或无法访问。':'暂时无法读取活动设置。'}</p><details><summary>查看错误详情</summary><p>{props.error.message}</p></details>{props.error.stage==='config'&&props.error.status===422&&<> <a href={'https://github.com/'+props.owner+'/'+props.repo} target="_blank" rel="noopener noreferrer">在 GitHub 检查配置</a></>}</div>}{props.configAllowed&&props.snapshot&&!props.loading&&<p>{props.snapshot.configState==='missing'?'尚未设置':'已配置'}</p>}
      </section>
      {props.configFileDirty&&<p role="status">请先保存或放弃详细介绍草稿。</p>}
      {editor}
      {props.configAllowed&&props.onDiscardConfigDraft&&<button type="button" disabled={props.configPending||props.configFileDirty} onClick={props.onDiscardConfigDraft}>放弃未保存的设置修改</button>}
      {props.readmeEditor}
    </section>
  }
  return <div className={styles.page}>
    {props.participation?<TopicParticipation owner={props.owner} repo={props.repo} api={props.participation} snapshot={props.snapshot} projects={props.projects} listError={!!props.error} onRefresh={props.onRetry} settingsPath={props.settingsPath} navigationActor={props.navigationActor} navigationRevision={props.navigationRevision} navigationAllowed={props.navigationAllowed===true}/>:props.snapshot && <TopicPageHead snapshot={props.snapshot} settingsPath={props.settingsPath}/>}
    <section className={styles.section} aria-labelledby="topic-projects-heading">
      <div className={styles.sectionHeading}>
        <div className={styles.feedTitle}><h2 id="topic-projects-heading">参与项目</h2></div>
        <div className={styles.projectActions}>
          <span className={styles.count}>{props.loading||props.error||props.canLoadMore||props.loadingMore||props.moreError||props.windowExhausted?'已显示 '+props.projects.length+' 个项目':props.projects.length+' 个项目'}</span>
          {!props.error && <button type="button" onClick={props.onProjectRefresh??props.onRetry} disabled={props.loading} aria-label="刷新项目" title="刷新项目"><RefreshIcon/></button>}
        </div>
      </div>
      <TopicStatus loading={props.loading} error={props.error}
        windowExhausted={props.windowExhausted} count={props.projects.length}
        onRetry={props.onRetry}
        reportButtonRef={reportButtonRef}
        onReport={props.canReport ? props.onOpenReport : undefined}
        reportUrl={props.report.url}
        loginUrl={props.authenticated?undefined:login}/>
      {props.snapshot?.configState === 'missing' ?
        <div className={styles.empty} role="status">
          活动项目尚未设置。请联系活动管理者。
        </div> :
        !props.loading && !props.error && !props.windowExhausted && !props.canLoadMore && !props.moreError && props.projects.length === 0 &&
        <div className={styles.empty}>暂无项目</div>}
      {props.coverLimited&&<p role="alert" className={styles.errorText}>暂时无法加载项目封面。{!props.authenticated?<><a href={login}>请先登录 GitHub</a>，然后手动刷新项目。</>:'请稍后手动刷新项目。'}</p>}
      {props.projects.length > 0 && <TopicMasonry projects={props.projects}/>}
      {props.moreError && <div role="alert" className={styles.errorText}>
        <p>{props.moreError.status===429?readRateLimitCopy(props.moreError as {retryAfter?:string;rateLimitReset?:string})+' 已显示的项目可能不完整。':'加载更多失败，已显示的项目可能不完整。'}</p><details><summary>查看错误详情</summary><p>{props.moreError.message}</p></details>
      </div>}
      {props.canLoadMore && <div className={styles.loadMore} ref={props.sentinelRef}>
        <button type="button" onClick={props.onLoadMore} disabled={props.loadingMore}>
          {props.loadingMore ? '正在加载更多…' :
            props.moreError ? '重试加载更多' : '加载更多'}
        </button>
      </div>}
    </section>
    {props.writeCheckError&&<p role="alert">{props.writeCheckError}</p>}
    {!props.error&&props.report.url&&<p role="status"><a href={props.report.url} target="_blank" rel="noopener noreferrer">查看已提交报告</a></p>}
    {!props.error&&props.report.uncertain&&props.canReport&&<button type="button" onClick={props.onOpenReport}>核查上次报告提交</button>}
    {props.report.open && <TopicReportDialog
      returnFocusRef={reportButtonRef}
      title={props.report.title} body={props.report.body}
      pending={props.report.pending} checking={props.report.checking}
      uncertain={props.report.uncertain} message={props.report.message} canAcknowledge={props.appAllowed===true}
      writeEnabled={props.writeEnabled} githubNewIssueUrl={base}
      githubIssuesUrl={githubIssuesUrl} loginUrl={login}
      onTitleChange={props.onReportTitleChange} onBodyChange={props.onReportBodyChange}
      onCancel={props.onCloseReport} onConfirmUnknown={props.onConfirmUnknown} onRecheck={props.onRecheckReport}
      onSubmit={props.onSubmitReport}/>}
  </div>
}
