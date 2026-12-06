import {readRateLimitCopy} from '../../shared/src/rate-limit-copy'
import {problemDetails,type ProblemDetails} from '../../shared/src/RequestProblem'
import {SettingsIcon,SettingsActionIcon,ArrowRightIcon} from '../../shared/src/Presentation'
import {safeConfiguredImageUrl} from '../../shared/src/image-url.mjs'
import {parseReadFailureDetails,record,type ReadFailureDetails} from '../../shared/src/browser-http'
import {retainSessionSnapshot} from '../../github-access/src/access'
import { repoIssuesApi } from '../../repo-issues/src/api'
import { useRepositoryParticipation, type ParticipationApi } from '../../github-access/src/useRepositoryParticipation'
import { subscribeSessionChanged } from '../../shared/src/session-change'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import { parseGitHubRepositoryUrl } from '../../repo-issues/src/target.mjs'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useEffect, useRef, useState } from 'react'
import { Link as RouterLink,useLocation,useParams } from 'react-router'
import { SafeMarkdown } from './SafeMarkdown'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import type { RepoHomeApi, RepoHomeData, RepoFeedPage } from './service'
import { readDisplayBranch, displayBranchKey } from './service'
import { MemberManagementLink, TeamStrip, TeamStatus } from './Team'
import { useMemberWriteAccess } from './useMemberWriteAccess'
import VentureUpdates from './VentureUpdates'
import {repoConfigApi,type RepoConfigApi} from '../../repo-config/src/service'
import styles from './RepoHome.module.css'
import {CreationReceipt,useCreationReceipt} from '../../repository-create/src/CreationReceipt'
import type {RepositoryCreateApi} from '../../repository-create/src/service'
import type {WriteCheck} from '../../shared/src/write-check'

// Restore this local presentation switch to expose the existing channel route on project home.
const SHOW_PROJECT_CHANNELS=false
const valid = (owner?: string, repo?: string) => !!owner && !!repo &&
  /^[a-z\d-]{1,39}$/i.test(owner) && /^[a-z\d._-]{1,100}$/i.test(repo)
const errorText = (e: unknown) => e instanceof Error ? e.message : '网络请求失败'

export type RepoHomeTheme = 'dark' | 'light'

/** Validate a configured or supplied presentation image without fetching it. */
export function safeRepoTitleCover(value: unknown, owner: string, repo: string): string | null {
  return safeConfiguredImageUrl(value)
}

function TitleCover({ url }: { url: string | null }) {
  const [status,setStatus]=useState<'loading'|'loaded'|'failed'>('loading')
  return <div className={styles.coverLayer} aria-hidden="true">
    {url&&status!=='failed'&&<img src={url} alt="" referrerPolicy="no-referrer" data-loaded={status==='loaded'} onLoad={()=>setStatus('loaded')} onError={()=>setStatus('failed')}/>}
  </div>
}

/** Use measured card width without CSS containment on the fixed Popover ancestors. */
export function titleLayout(width: number) {
  return width >= 1100 ? 'wide' : width >= 700 ? 'medium' : width >= 480 ? 'narrow' : 'small'
}

/** @summary Orchestrate independent hero/team loading and one-at-a-time cancellable issue pagination. */
export default function RepoHomePage(props:{ api: RepoHomeApi; theme?: RepoHomeTheme; coverUrl?: string; issueApi?:ParticipationApi;creationApi?:RepositoryCreateApi;creationFixture?:boolean;configApi?:RepoConfigApi }) {
  const {owner='',repo=''}=useParams<'owner'|'repo'>()
  const {state}=useLocation()
  const receipt=useCreationReceipt(owner,repo,props.creationApi,props.creationFixture)
  return <RepoHomeContent key={owner+'/'+repo} {...props} creationReceipt={receipt} showCreationReceipt={state?.creationHandoff===true} creationReceiptShown={state?.creationReceiptShown===true}/>
}
function RepoHomeContent({ api, theme, coverUrl, issueApi=repoIssuesApi, creationReceipt,showCreationReceipt=false,creationReceiptShown=false,configApi=repoConfigApi,creationFixture=false }: { api: RepoHomeApi; theme?: RepoHomeTheme; coverUrl?: string; issueApi?:ParticipationApi;creationReceipt:WriteCheck|null;showCreationReceipt?:boolean;creationReceiptShown?:boolean;configApi?:RepoConfigApi;creationFixture?:boolean }) {
  const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
  useEffect(()=>retainSessionSnapshot(),[owner,repo])
  // A local viewing preference. GitHub repository-wide configuration is managed separately.
  const branch = readDisplayBranch(owner,repo,creationReceipt?.defaultBranch??'')
  const [loaded, setLoaded] = useState<{scope:string;data:RepoHomeData}|null>(null)
  const [homeError, setHomeError] = useState('')
  const [homeFailure,setHomeFailure]=useState<ReadFailureDetails|null>(null)
  const [preferenceError,setPreferenceError]=useState('')
  const [homeLoading, setHomeLoading] = useState(true)
  const [loadedFeed,setFeed]=useState<{scope:string;revision:number;value:RepoFeedPage}|null>(null)
  const [feedError, setFeedError] = useState(''),[feedFailure,setFeedFailure]=useState<ProblemDetails|null>(null)
  const [feedLoading, setFeedLoading] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [feedRevision,setFeedRevision]=useState(0)
  const manualFeedScope=useRef<string|null>(null)
  const scope=JSON.stringify([owner,repo,branch,generation])
  const data=loaded?.scope===scope?loaded.data:null
  const feed=loadedFeed?.scope===scope&&loadedFeed.revision===feedRevision?loadedFeed.value:null
  const projectReady=data?.venture?.state==='ready'
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(scope)
  const readInstalled=!accessReason&&values.home==='installed'&&!readOnly
  const readUncertain=Object.values(values).includes('unknown')
  const participation=useRepositoryParticipation(issueApi,owner,repo,scope,Boolean(data)&&readInstalled)
  const admin=Boolean(data)&&readInstalled&&participation.admin
  // Enter the independently gated management view only with verified repository administration.
  // The link never grants file-write capability and remains useful for a restricted branch or source.
  const profileMode=!!configApi.getProfileFiles&&!!configApi.writeProfileFile&&!!configApi.checkProfileFile
  const profileEntry=admin&&profileMode?resourcePath(owner,repo,'config/venture'):null
  const memberWrite=useMemberWriteAccess(api,owner,repo,data?.venture?.branch??'',generation,projectReady&&admin,participation.actor??undefined)
  useEffect(()=>subscribeSessionChanged(()=>setGeneration(n=>n+1)),[])
  const [readmeOpen,setReadmeOpen]=useState(false)
  useEffect(()=>setReadmeOpen(false),[scope])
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
  }, [Boolean(data),projectReady])
  useEffect(() => {
    const controller = new AbortController()
    setHomeLoading(true); setHomeError('');setHomeFailure(null)
    if (valid(owner, repo)) {
      void api.getHome(owner, repo, branch, controller.signal).then(result => {
        if (controller.signal.aborted) return
        observe('home',result.repositoryAccess)
        setLoaded({scope,data:result})
      }).catch(e => { if (!controller.signal.aborted) { observe('home',undefined); if(!report(e)){setHomeError(errorText(e));setHomeFailure(parseReadFailureDetails(record(e)??{}))} } })
        .finally(() => { if (!controller.signal.aborted) setHomeLoading(false) })
    } else { setHomeLoading(false); setHomeError('仓库 URL 参数无效') }
    return () => controller.abort()
  }, [api, owner, repo, branch, scope, report, observe])

  useEffect(()=>{
    const abort=new AbortController();setFeed(null);setFeedLoading(true);setFeedError('');setFeedFailure(null)
    if(!projectReady){setFeedLoading(false);return()=>abort.abort()}
    if((data?.readme.status===429||data?.activity?.status===429)&&manualFeedScope.current!==scope){
      setFeedLoading(false);setFeedError('GitHub API 已限流；请在限制解除后重新读取运营动态。');setFeedFailure({status:429,...(data?.readme.status===429?data.readme:data?.activity)});return()=>abort.abort()
    }
    void api.getFeed(owner,repo,1,abort.signal).then(result=>{
      if(!abort.signal.aborted){observe('feed',result.repositoryAccess);setFeed({scope,revision:feedRevision,value:result})}
    }).catch(e=>{if(!abort.signal.aborted){observe('feed',undefined);setFeedError(errorText(e));setFeedFailure(problemDetails(e));if((e as {state?:string;status?:number})?.state==='project_unavailable'&&(e as {status?:number}).status===409)setLoaded(previous=>previous?.scope===scope?{scope,data:{...previous.data,repositoryAccess:previous.data.repositoryAccess,venture:{state:'error',branch:previous.data.repository.default_branch,error:'项目互动状态已变化，请重新读取。',status:409},team:{state:'missing',members:[]}}}:previous)}})
      .finally(()=>{if(!abort.signal.aborted)setFeedLoading(false)})
    return()=>abort.abort()
  },[api,owner,repo,scope,feedRevision,projectReady,data?.venture?.headSha,data?.readme.status,data?.activity?.status,observe])
  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const source = parseGitHubRepositoryUrl('https://github.com/' + owner + '/' + repo)
  const sourceUrl = source?.owner === owner && source.name === repo ? source.url : null
  // Preserve explicit activity/project banners and the legacy host image.
  // A verified v2 project cover is the final fallback, not another network read.
  const cover=data?safeRepoTitleCover(data.effectiveBanner?.state==='configured'?data.effectiveBanner.url:
    data.profile?.banner??(projectReady?data.venture?.banner??coverUrl:undefined)??data.titleCoverFallback,owner,repo):null
  const activityPath=data?.activity?.state==='available'?resourcePath(owner,repo,'topic'):null
  const displayName=data?.profile?.displayName??data?.venture?.displayName??data?.repository.name??repo
  const projectMark=<span className={styles.projectMark} aria-hidden="true">{Array.from(displayName)[0]?.toUpperCase()??'?'}</span>
  const intro=data?.repository.description
  const readyIntro=data?.repository.description
  const initializePath=admin&&['config_missing','profile_only'].includes(data?.venture?.state??'')?resourcePath(owner,repo,'config/venture'):null
  const retryHome=()=>{setPreferenceError('');setGeneration(n=>n+1)}
  const retryButton=<button type="button" onClick={retryHome}>重新读取</button>
  function readFailure(detail:{error?:string;status?:number;retryAfter?:string;rateLimitReset?:string}){
    return detail.status===429?readRateLimitCopy(detail):detail.error
  }
  function useDefaultBranch(){
    if(!data||data.readme.state!=='branch_missing'||!data.venture?.headSha||data.venture.state==='sync_branch_missing')return
    try{localStorage.setItem(displayBranchKey(owner,repo),data.repository.default_branch);retryHome()}
    catch{setPreferenceError('无法保存本机阅读设置，请检查浏览器存储权限。')}
  }
  function readme(){
    if(!data)return null
    if(data.readme.state==='missing')return <p className={styles.muted}>暂无项目说明。</p>
    if(data.readme.state==='branch_missing'){
      if(data.venture?.state==='sync_branch_missing'&&data.branch===data.repository.default_branch)return null
      return <div role="status"><p>展示分支 {data.branch} 不存在，请核实本机阅读设置。</p>
        {data.venture?.headSha&&data.branch!==data.repository.default_branch&&<button type="button" onClick={useDefaultBranch}>使用默认分支 {data.repository.default_branch} 阅读</button>} {retryButton}
        {preferenceError&&<p role="alert">{preferenceError}</p>}</div>
    }
    if(data.readme.state==='error')return <div role="status"><p>{data.readme.status===429?readFailure(data.readme):'暂时无法读取项目说明。'+(readFailure(data.readme)??'')}</p>{retryButton}</div>
    return typeof data.readme.content==='string'?<SafeMarkdown body={data.readme.content} article/>:null
  }
  return <section className={[styles.page,styles.homePage].join(' ')} data-lc-theme={theme}>
    <div className={styles.homeLayout}>
      {showCreationReceipt&&creationReceipt&&(!creationReceiptShown||!data&&!homeLoading)&&<CreationReceipt receipt={creationReceipt} unavailable={!data&&!homeLoading} retry={()=>setGeneration(n=>n+1)}/>}
      {!data&&homeLoading&&<p role="status">正在读取项目…</p>}
      {!data&&accessReason&&<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={()=>setGeneration(n=>n+1)}/>}
      {!data&&homeError&&<p role="alert">{homeFailure?.status===429?readFailure(homeFailure):'暂时无法打开此项目。'} <button type="button" onClick={()=>setGeneration(n=>n+1)}>重试</button>{sourceUrl&&<> <a href={sourceUrl} target="_blank" rel="noopener noreferrer">查看项目来源</a></>}</p>}
      {data&&!projectReady&&<>
        <div className={styles.titleCard+' '+styles.unopenedCard} ref={titleCard} data-title-layout={layout}>
          <TitleCover key={cover??''} url={cover}/>
          <header className={styles.titleContent}>
            {projectMark}
            <div className={styles.titleIdentity}>
              <h1>{displayName}</h1>
              {intro&&<p className={styles.titleIntro}>{intro}</p>}
            </div>
            {(activityPath||profileEntry||admin)&&<div className={styles.titleActions}>
              {activityPath&&<RouterLink className={styles.primaryLink} to={activityPath}><SettingsActionIcon name="link"/>查看活动</RouterLink>}
              {profileEntry&&<RouterLink className={styles.secondaryLink} to={profileEntry+'?profile=1'}><SettingsActionIcon name="edit"/>编辑项目信息</RouterLink>}
              {admin&&<Link className={styles.settingsLink} to={base+'/config'} aria-label="项目设置" title="项目设置"><SettingsIcon/></Link>}
            </div>}
          </header>
          <div className={styles.unopenedReading}>
            {data.venture?.state==='sync_branch_missing'&&<div role="alert"><p>{admin?`实际默认分支 ${data.venture.branch} 不存在。请在 GitHub 修正默认分支。`:'项目暂时无法完整显示，请联系项目管理者。'}</p>
              {sourceUrl&&<a href={admin?sourceUrl+'/settings':sourceUrl} target="_blank" rel="noopener noreferrer">{admin?'前往 GitHub 仓库设置':'查看 GitHub 仓库'}</a>} {retryButton}</div>}
            {data.venture?.state==='error'&&<div role="status"><p>{data.venture.status===429?readFailure(data.venture):'暂时无法核验项目互动状态。'+(readFailure(data.venture)??'')}</p>{retryButton}</div>}
            {data.venture&&['invalid_config','source_invalid','source_unlocked'].includes(data.venture.state)&&<p role="status">{admin?'项目互动设置需要修复。'+(readFailure(data.venture)??''):'项目暂时无法完整显示，请联系项目管理者。'}</p>}
            {data.readme.state==='ready'&&typeof data.readme.content==='string'?<details key={scope} className={styles.secondaryDetails} open={readmeOpen} onToggle={event=>setReadmeOpen(event.currentTarget.open)}>
              <summary>阅读完整项目介绍</summary>{readmeOpen&&<div className={styles.readingBody}>{readme()}</div>}
            </details>:readme()}
          </div>
        </div>
        {initializePath&&<Link to={initializePath} className={styles.initializeCard}><div><h2>开通项目互动</h2><p>配置项目介绍、团队与频道</p></div><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14m-7-7 7 7-7 7"/></svg></Link>}
      </>}
      {data&&projectReady&&<>
        {(readOnly||readUncertain||accessReason)&&<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={()=>setGeneration(n=>n+1)} retryDisabled={homeLoading||feedLoading} compact={!accessReason&&!homeLoading&&!feedLoading&&!feedError&&['ready','missing'].includes(data.readme.state)&&['ready','empty'].includes(data.team.state)&&['ready','closed'].includes(feed?.state??'')}/>}
        <div className={styles.titleCard} ref={titleCard} data-title-layout={layout}>
          <TitleCover key={cover??''} url={cover}/>
          <header className={styles.titleContent}>
            {projectMark}
            <div className={styles.titleIdentity}>
              <h1>{displayName}</h1>
              {readyIntro&&<p className={styles.titleIntro}>{readyIntro}</p>}
              <section className={styles.teamPanel} aria-labelledby="team-heading" data-team-state={data.team.state}>
                <h2 id="team-heading">团队成员</h2>
                <TeamStatus team={data.team} base={base} branch={data.venture?.branch} onRetry={()=>setGeneration(n=>n+1)}/>
                {data.team.state==='ready'&&<TeamStrip members={data.team.members} base={base}/>}
                <div className={styles.teamActions}>
                  {(data.team.state==='ready'||data.team.state==='empty')&&<Link to={base+'/members'}><ArrowRightIcon/>查看全部成员</Link>}
                  {admin&&<MemberManagementLink base={base} state={memberWrite.state} icon/>}
                </div>
              </section>
            </div>
            {(SHOW_PROJECT_CHANNELS||activityPath||profileEntry||admin)&&<div className={styles.titleActions}>
              {SHOW_PROJECT_CHANNELS&&<Link className={styles.primaryLink} to={base+'/channels'}><SettingsActionIcon name="channel"/>项目频道</Link>}
              {activityPath&&<RouterLink className={styles.secondaryLink} to={activityPath}><SettingsActionIcon name="link"/>查看活动</RouterLink>}
              {profileEntry&&<RouterLink className={styles.secondaryLink} to={profileEntry+'?profile=1'}><SettingsActionIcon name="edit"/>编辑项目信息</RouterLink>}
              {admin&&<Link className={styles.settingsLink} to={base+'/config'} aria-label="项目设置" title="项目设置"><SettingsIcon/></Link>}
            </div>}
          </header>
        </div>
      </>}
        <VentureUpdates visible={projectReady} owner={owner} repo={repo} repositoryId={data?.repository.id} recoveryActor={admin&&participation.actor?participation.actor:undefined} api={configApi} fixture={creationFixture}
          admin={projectReady&&admin} feed={feed} accessBlocked={!!accessReason||readOnly||values.home!=='installed'} loading={feedLoading} error={feedError} errorDetails={feedFailure??undefined} onReload={()=>{manualFeedScope.current=scope;setFeedRevision(n=>n+1)}}/>
        {data&&projectReady&&<div className={styles.readingBody}>{readme()}</div>}
    </div>
  </section>
}
