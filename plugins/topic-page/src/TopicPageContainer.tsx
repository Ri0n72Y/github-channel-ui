import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { validTopicRepository, loadInstalledTopicBatch, parseTopicYaml } from './domain.mjs'
import { reconcileTopicDraft, sameTopicConfigBase, type TopicConfigBase } from './topic-config-draft'
import type { TopicPageApi, TopicRoute, TopicPageError, TopicRepository,
  TopicSnapshot, TopicConfigResult, TopicConfigCapability } from './service'
import TopicPageView from './TopicPageView'
import { subscribeSessionChanged } from '../../shared/src/session-change'

type Cursor = { readonly page: number; readonly offset: number }
type ReadState = {
  snapshot: TopicSnapshot | null; projects: TopicRepository[];
  loading: boolean; loadingMore: boolean; error: TopicPageError | null;
  moreError: TopicPageError | null; cursor: Cursor | null; windowExhausted: boolean
}
// Server proofs expire after ten minutes; stop using them earlier, measured from GET start.
const REPORT_CLIENT_TTL_MS=9*60*1000
type ReportState = {
  open: boolean; initialized:boolean; title: string; body: string; pending: boolean;
  checking: boolean; uncertain: boolean; proof: string; proofDeadline: number;
  message: string; url: string
}
const EMPTY_REPORT: ReportState = {
  open: false, initialized:false, title: '', body: '', pending: false, checking: false,
  uncertain: false, proof: '', proofDeadline:0, message: '', url: '',
}
function asError(value: unknown, stage = 'source'): TopicPageError {
  if (value instanceof Error) return Object.assign(value,
    { stage: (value as TopicPageError).stage || stage,
      observedAt: new Date().toISOString() })
  return Object.assign(new Error('TopicPage 请求失败'),
    { stage, status: 502, observedAt: new Date().toISOString() })
}

/** @summary Load public Topic results and orchestrate an explicitly confirmed user OAuth Issue report. */
export default function TopicPageContainer({ owner, repo, api }: {
  owner: string; repo: string; api: TopicPageApi
}) {
  const route: TopicRoute = { owner, repo }
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<ReadState>({
    snapshot: null, projects: [], loading: true, loadingMore: false,
    error: null, moreError: null, cursor: null, windowExhausted: false,
  })
  const [authenticated, setAuthenticated] = useState(false)
  const [sessionRevision, setSessionRevision] = useState(0)
  const actor=useRef<string|null>(null)
  const sessionCurrent=useRef(false)
  const actorDraft=useRef<{actor:string;initialized:boolean;title:string;body:string;config:string;dirty:boolean}|null>(null)
  const currentDraft=useRef({initialized:false,title:'',body:'',config:'',dirty:false})
  const sourceText=useRef('')
  const capabilityAbort=useRef<AbortController|null>(null)
  const [capability,setCapability]=useState<{scope:string;value:TopicConfigCapability}|null>(null)
  const [checkingCapability,setCheckingCapability]=useState(false)
  useEffect(() => subscribeSessionChanged(() => {
    if(actor.current)actorDraft.current={actor:actor.current,...currentDraft.current}
    actor.current=null
    activeCapabilityScope.current=''
    sessionCurrent.current=false
    setAuthenticated(false)
    capabilityAbort.current?.abort();setCapability(null);setCheckingCapability(false)
    draftDirty.current=false;setDraft(sourceText.current)
    proofAbort.current?.abort()
    const reportPending=Boolean(writeAbort.current)
    const configPending=Boolean(configAbort.current)
    writeAbort.current?.abort();configAbort.current?.abort()
    // Keep drafts detached until the same public session actor is freshly confirmed.
    setReport(prev => ({ ...EMPTY_REPORT, uncertain:prev.uncertain||reportPending, url:prev.url,
      message:prev.uncertain||reportPending?'上次提交结果未知，请先核查 GitHub。':'' }))
    if(configPending)setConfigUncertain(true)
    setSavingConfig(false)
    setSessionRevision(n => n + 1)
  }), [])
  const [report, setReport] = useState<ReportState>(EMPTY_REPORT)
  const [draft,setDraft] = useState('')
  const [configResult,setConfigResult] = useState<TopicConfigResult|null>(null)
  const [configError,setConfigError] = useState('')
  const [savingConfig,setSavingConfig] = useState(false)
  const [configUncertain,setConfigUncertain] = useState(false)
  const configAbort = useRef<AbortController|null>(null)
  const draftDirty = useRef(false)
  const pendingConfigBase = useRef<TopicConfigBase|null>(null)
  const writeAbort = useRef<AbortController | null>(null)
  const proofAbort = useRef<AbortController | null>(null)
  const moreAbort = useRef<AbortController | null>(null)
  const moreLoading = useRef(false)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  if(state.snapshot)sourceText.current=state.snapshot.configText??''
  currentDraft.current={initialized:report.initialized,title:report.title,body:report.body,config:draft,dirty:draftDirty.current}
  const capabilityScope=JSON.stringify([owner,repo,sessionRevision,revision,state.snapshot?.defaultBranch,state.snapshot?.headSha,state.snapshot?.configSha])
  const activeCapabilityScope=useRef(capabilityScope);activeCapabilityScope.current=capabilityScope
  const canManage=authenticated&&!state.loading&&capability?.scope===capabilityScope&&capability.value.canSave===true
  async function checkConfigCapability(){
    const snapshot=state.snapshot
    if(!sessionCurrent.current||!authenticated||!snapshot||state.loading||checkingCapability||savingConfig||!api.getConfigCapability)return
    capabilityAbort.current?.abort()
    const abort=new AbortController();capabilityAbort.current=abort
    setCapability(null);setCheckingCapability(true);setConfigError('')
    try{
      const value=await api.getConfigCapability(route,abort.signal)
      if(abort.signal.aborted||activeCapabilityScope.current!==capabilityScope)return
      if(value.target.toLowerCase()!==(owner+'/'+repo).toLowerCase()||value.branch!==snapshot.defaultBranch||value.headSha!==snapshot.headSha||value.fileSha!==snapshot.configSha||value.canSave!==true)throw Error('Topic 配置或默认分支已变化，请重新读取后核验。')
      setCapability({scope:capabilityScope,value})
    }catch(error){if(!abort.signal.aborted&&activeCapabilityScope.current===capabilityScope)setConfigError(asError(error,'permission').message)}
    finally{if(capabilityAbort.current===abort){capabilityAbort.current=null;setCheckingCapability(false)}}
  }
  useEffect(()=>{setCapability(null);setCheckingCapability(false);return ()=>capabilityAbort.current?.abort()},[capabilityScope])

  useEffect(() => {
    const abort = new AbortController()
    moreAbort.current?.abort()
    moreLoading.current = false
    setState({ snapshot: null, projects: [], loading: true, loadingMore: false,
      error: null, moreError: null, cursor: null, windowExhausted: false })
    if (!validTopicRepository(owner, repo)) {
      setState({ snapshot: null, projects: [], loading: false, loadingMore: false,
        error: Object.assign(new Error('TopicPage URL 仓库参数无效'),
          { stage: 'route', status: 400, observedAt: new Date().toISOString() }),
        moreError: null, cursor: null, windowExhausted: false })
      return () => abort.abort()
    }
    void (async () => {
      let meta: TopicSnapshot | null = null
      try {
        meta = await api.getSnapshot({ owner, repo }, abort.signal, revision > 0)
        if (abort.signal.aborted) return
        setState(prev => ({ ...prev, snapshot: meta }))
        const incomingConfigText = meta.configText
        setDraft(previous => reconcileTopicDraft(previous,incomingConfigText,draftDirty.current))
        if (pendingConfigBase.current &&
            !sameTopicConfigBase(pendingConfigBase.current,meta)) {
          pendingConfigBase.current = null
          setConfigResult(null)
        }
        if (meta.configState === 'missing') {
          setState({snapshot:meta,projects:[],loading:false,loadingMore:false,
            error:null,moreError:null,cursor:null,windowExhausted:false})
          return
        }
        const result = await loadInstalledTopicBatch(meta, (page: number, offset: number) =>
          api.getProjects({ owner, repo }, page, abort.signal, offset, meta!.headSha), abort.signal)
        if (abort.signal.aborted) return
        setState({ snapshot: meta, projects: result.items, loading: false,
          loadingMore: false, error: null, moreError: null,
          cursor: result.cursor, windowExhausted: result.windowExhausted })
      } catch (error) {
        if (!abort.signal.aborted) setState(prev => ({
          ...prev, snapshot: meta, projects: [], loading: false,
          loadingMore: false, error: asError(error), moreError: null,
          cursor: null, windowExhausted: false,
        }))
      }
    })()
    return () => { abort.abort(); moreAbort.current?.abort() }
  }, [api, owner, repo, revision])

  const loadMore = useCallback(async () => {
    const cursor = state.cursor
    if (!cursor || !state.snapshot || moreLoading.current || state.loading) return
    moreLoading.current = true
    const abort = new AbortController()
    moreAbort.current = abort
    setState(prev => ({ ...prev, loadingMore: true, moreError: null }))
    try {
      const result = await loadInstalledTopicBatch(state.snapshot,
        (page: number, offset: number) => api.getProjects({ owner, repo }, page,
          abort.signal, offset, state.snapshot!.headSha), abort.signal, cursor,
        state.projects.map(project => project.id))
      if (abort.signal.aborted) return
      setState(prev => {
        const ids = new Set(prev.projects.map(project => project.id))
        const names = new Set(prev.projects.map(project => project.full_name.toLowerCase()))
        const additional = result.items.filter(project =>
          !ids.has(project.id) && !names.has(project.full_name.toLowerCase()))
        return { ...prev, projects: [...prev.projects, ...additional],
          cursor: result.cursor, loadingMore: false,
          windowExhausted: result.windowExhausted, moreError: null }
      })
    } catch (error) {
      if (!abort.signal.aborted) setState(prev =>
        ({ ...prev, loadingMore: false, moreError: asError(error, 'topic-search') }))
    } finally {
      if (moreAbort.current === abort) {
        moreAbort.current = null
        moreLoading.current = false
      }
    }
  }, [api, owner, repo, state.cursor, state.snapshot, state.loading, state.projects])

  useEffect(() => {
    const target = sentinelRef.current
    if (!target || !state.cursor || state.loading || state.loadingMore ||
        state.moreError || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadMore()
    }, { rootMargin: '260px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [loadMore, state.cursor, state.loading, state.loadingMore, state.moreError])

  useEffect(() => {
    const abort = new AbortController()
    const session=api.getSessionActor?api.getSessionActor(abort.signal):api.getSession(abort.signal).then(authenticated=>({authenticated,actor:null}))
    void session.then(value => {
      if(abort.signal.aborted)return
      sessionCurrent.current=value.authenticated
      setAuthenticated(value.authenticated)
      actor.current=value.actor
      const saved=actorDraft.current
      if(value.authenticated&&value.actor&&saved?.actor===value.actor){
        setReport(prev=>({...prev,initialized:saved.initialized,title:saved.title,body:saved.body}))
        if(saved.dirty){draftDirty.current=true;setDraft(saved.config)}
        else setDraft(sourceText.current)
      }else if(value.authenticated&&sessionRevision>0)setDraft(sourceText.current)
      if(value.authenticated)actorDraft.current=null
    }).catch(() => {
      if (!abort.signal.aborted) setAuthenticated(false)
    })
    return () => abort.abort()
  }, [api, owner, repo, sessionRevision])

  useEffect(() => () => {
    writeAbort.current?.abort()
    proofAbort.current?.abort()
    configAbort.current?.abort()
    capabilityAbort.current?.abort()
  }, [])

  async function saveTopicConfig() {
    const snapshot = state.snapshot
    if (!sessionCurrent.current || !snapshot || !canManage || activeCapabilityScope.current!==capabilityScope || savingConfig || configAbort.current ||
        configUncertain || pendingConfigBase.current !== null) return
    try { parseTopicYaml(draft) }
    catch {setConfigError('Topic YAML 字段或值无效：topic、whitelist、cover（安全图片 URL）');return}
    if (!window.confirm('确认以当前 GitHub 账号维护 topics.config.yaml？受保护分支将创建 PR。')) return
    const abort=new AbortController()
    configAbort.current=abort
    setSavingConfig(true);setConfigError('');setConfigResult(null)
    try {
      const outcome=await api.saveConfig({owner,repo},draft,snapshot.headSha,
        snapshot.configSha,abort.signal)
      if(abort.signal.aborted)return
      setConfigResult(outcome)
      if(outcome.outcomeUnknown)setConfigUncertain(true)
      if(outcome.state==='pending_pr') pendingConfigBase.current={
        headSha:snapshot.headSha,configSha:snapshot.configSha,
      }
      if(outcome.state==='committed'){
        draftDirty.current=false
        setRevision(value=>value+1)
      }
    } catch(error) {
      if(!abort.signal.aborted) {
        const failure=asError(error,'config-write')
        setConfigError(failure.message)
        if(failure.outcomeUnknown)setConfigUncertain(true)
        if([401,403,404,409].includes(failure.status??0))setCapability(null)
      }
    } finally {
      if(configAbort.current===abort)configAbort.current=null
      if(!abort.signal.aborted)setSavingConfig(false)
    }
  }

  useEffect(()=>{
    if(!report.proof||!report.proofDeadline)return
    const id=setTimeout(()=>setReport(prev=>prev.proof===report.proof?{...prev,proof:'',proofDeadline:0,message:'报告权限凭证已过期，请重新核验。草稿已保留。'}:prev),Math.max(0,report.proofDeadline-Date.now()))
    return ()=>clearTimeout(id)
  },[report.proof,report.proofDeadline])

  async function checkReportTarget() {
    if(!sessionCurrent.current||!authenticated||writeAbort.current)return
    proofAbort.current?.abort()
    const controller = new AbortController()
    proofAbort.current = controller
    const deadline=Date.now()+REPORT_CLIENT_TTL_MS
    setReport(prev => ({ ...prev, checking: true, proof: '',proofDeadline:0,
      message: prev.uncertain ? prev.message : '' }))
    try {
      const proof = await api.getReportTarget(route, controller.signal)
      if (!controller.signal.aborted&&proofAbort.current===controller) setReport(prev => ({
        ...prev, checking: false, proof:Date.now()<deadline?proof:'',proofDeadline:deadline,
        ...(Date.now()>=deadline?{message:'报告权限凭证已过期，请重新核验。'}:{})
      }))
    } catch (error) {
      if (!controller.signal.aborted) setReport(prev => ({
        ...prev, checking: false, proof: '',
        message: asError(error, 'permission').message +
          '。当前报告草稿已保留；可在 GitHub 手动创建 Issue。',
      }))
    }
  }
  function openReport() {
    if (!sessionCurrent.current || !authenticated || !state.error) return
    const issueError = state.error
    const stage = issueError.stage || 'source'
    setReport(prev => ({
      open: true, initialized:true, pending: false, checking: true,
      uncertain: prev.uncertain, proof: '', proofDeadline:0, url: prev.url,
      message: prev.uncertain ?
        '上次提交结果未知。请先在 GitHub 检查是否已创建，再确认允许重试。' : '',
      title: prev.initialized?prev.title:
        '[TopicPage] ' + stage + ' 失败：' + owner + '/' + repo,
      body: prev.initialized?prev.body:
        '页面：/topic/' + owner + '/' + repo + '\n阶段：' + stage +
        '\nHTTP：' + (issueError.status || 'unknown') +
        '\n说明：' + issueError.message.slice(0, 600) +
        '\n时间：' + new Date().toISOString(),
    }))
    void checkReportTarget()
  }
  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sessionCurrent.current || writeAbort.current || !api.reportAvailable || !authenticated || report.pending || report.checking ||
        report.uncertain || !report.proof || Date.now()>=report.proofDeadline || !report.title.trim() ||
        !report.body.trim()) return
    const controller = new AbortController()
    writeAbort.current = controller
    setReport(prev => ({ ...prev, pending: true, message: '' }))
    try {
      const url = await api.submitReport(route,
        { title: report.title, body: report.body }, report.proof, controller.signal)
      if (!controller.signal.aborted) setReport(prev =>
        ({ ...EMPTY_REPORT, url }))
    } catch (error) {
      if (!controller.signal.aborted) {
        const failure = asError(error, 'report')
        setReport(prev => ({
          ...prev, pending: false, uncertain: failure.outcomeUnknown === true,
          proof: failure.outcomeUnknown || [401,403,404,410].includes(failure.status??0) ? '' : prev.proof,
          proofDeadline: failure.outcomeUnknown || [401,403,404,410].includes(failure.status??0) ? 0 : prev.proofDeadline,
          message: failure.message + (failure.outcomeUnknown ?
            '。请在 GitHub 核查后，明确点击“已核查，允许再次提交”。' :
            '。草稿已保留，请修改或稍后重试。'),
        }))
      }
    } finally {
      if (writeAbort.current === controller) writeAbort.current = null
    }
  }
  function acknowledgeUnknown() {
    // Explicit user click only. This rechecks authority; it NEVER replays the POST.
    setReport(prev => ({ ...prev, uncertain: false, proof: '', message: '' }))
    void checkReportTarget()
  }
  return <TopicPageView owner={owner} repo={repo}
    snapshot={state.snapshot} projects={state.projects} loading={state.loading}
    error={state.error} windowExhausted={state.windowExhausted}
    canLoadMore={!!state.cursor} loadingMore={state.loadingMore}
    moreError={state.moreError} sentinelRef={sentinelRef}
    onLoadMore={() => { void loadMore() }}
    draft={draft} onDraftChange={next => {
      draftDirty.current=true
      setDraft(next)
    }} authenticated={authenticated}
    configAllowed={canManage} configChecking={checkingCapability} onConfigCheck={()=>{void checkConfigCapability()}}
    configPending={savingConfig} configError={configError} configResult={configResult}
    configUncertain={configUncertain}
    configAwaitingMerge={pendingConfigBase.current !== null}
    onConfigRecheck={() => setRevision(value=>value+1)}
    onConfigSave={() => { void saveTopicConfig() }}
    onConfirmConfigUnknown={() => {
      setConfigUncertain(false);setConfigError('');setConfigResult(null);setCapability(null)
    }}
    report={report} canReport={authenticated && Boolean(state.error)}
    writeEnabled={authenticated&&api.reportAvailable && !!report.proof &&
      !report.uncertain && !report.checking && Date.now()<report.proofDeadline}
    onRetry={() => setRevision(n => n + 1)}
    onOpenReport={openReport}
    onCloseReport={() => {
      proofAbort.current?.abort()
      if (!report.pending) setReport(prev => ({ ...prev, open: false, checking: false,proof:'',proofDeadline:0 }))
    }}
    onConfirmUnknown={acknowledgeUnknown}
    onRecheckReport={()=>{void checkReportTarget()}}
    onReportTitleChange={title => setReport(prev => ({ ...prev, title }))}
    onReportBodyChange={body => setReport(prev => ({ ...prev, body }))}
    onSubmitReport={event => { void submitReport(event) }}/>
}
