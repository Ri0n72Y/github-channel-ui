import {readFailureText,writeFailureText} from '../../shared/src/rate-limit-copy'
import ProfileFilesEditor from '../../repo-config/src/ProfileFilesEditor'
import {useVentureWrites,anonymousVentureActor} from '../../shared/src/useVentureWrites'
import type {AppSession} from '../../github-access/src/access'
import { beginWriteCheck, clearWriteCheck, putWriteCheck, readWriteCheck, stableActor, validateWriteCheck, WRITE_CHECK_ERROR, type WriteCheck, type WriteCheckScope } from '../../shared/src/write-check'
import { uncertainWriteResult,requestState } from '../../shared/src/browser-http'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { validTopicRepository, loadInstalledTopicBatch } from './domain.mjs'
import { reconcileTopicDraft, sameTopicConfigBase, topicFormSubmission, topicSourceForm, NEW_TOPIC_DRAFT, type TopicConfigDraft, type TopicConfigBase } from './topic-config-draft'
import type { TopicPageApi, TopicRoute, TopicPageError, TopicRepository,
  TopicSnapshot, TopicConfigResult, TopicConfigCapability } from './service'
import TopicPageView from './TopicPageView'
import {useTopicCovers} from './useTopicCovers'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import {retainSessionSnapshot} from '../../github-access/src/access'
import { subscribeSessionChanged,recheckSessionAfterRejection,currentSessionGeneration } from '../../shared/src/session-change'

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
export default function TopicPageContainer({ owner, repo, api, configOnly=false }: {
  owner: string; repo: string; api: TopicPageApi; configOnly?:boolean
}) {
  const route: TopicRoute = { owner, repo }
  useEffect(()=>retainSessionSnapshot(),[owner,repo])
  const [revision, setRevision] = useState(0)
  const retryPart=useRef<'all'|'list'>('all')
  const snapshotRevision=useRef(-1)
  const [state, setState] = useState<ReadState>({
    snapshot: null, projects: [], loading: true, loadingMore: false,
    error: null, moreError: null, cursor: null, windowExhausted: false,
  })
  const [authenticated, setAuthenticated] = useState(false)
  const [sessionResolved,setSessionResolved]=useState(false)
  const [canUseApp,setCanUseApp]=useState(false)
  const [appMessage,setAppMessage]=useState('')
  const [sessionRevision, setSessionRevision] = useState(0)
  const actor=useRef<number|null>(null)
  const [actorId,setActorId]=useState<number|null>(null)
  const coverScope=JSON.stringify([currentSessionGeneration(),authenticated,actorId])
  const covers=useTopicCovers(api,state.projects,!configOnly&&sessionResolved&&!state.loading&&!state.error&&snapshotRevision.current===revision,authenticated,coverScope)
  const [reportChecked,setReportChecked]=useState('')
  const [configChecked,setConfigChecked]=useState('')
  const [ledgerError,setLedgerError]=useState({report:'',config:''})
  const [configReceipt,setConfigReceipt]=useState('')
  const previousConfigKey=useRef('')
  const sessionCurrent=useRef(false)
  const sessionAbort=useRef<AbortController|null>(null)
  const actorDraft=useRef<{actor:number;initialized:boolean;title:string;body:string;config:TopicConfigDraft;dirty:boolean}|null>(null)
  const currentDraft=useRef({initialized:false,title:'',body:'',config:'' as TopicConfigDraft,dirty:false})
  const sourceText=useRef('')
  const capabilityAbort=useRef<AbortController|null>(null)
  const [capability,setCapability]=useState<{scope:string;value:TopicConfigCapability}|null>(null)
  const [checkingCapability,setCheckingCapability]=useState(false)
  useEffect(() => subscribeSessionChanged(() => {
    if(actor.current)actorDraft.current={actor:actor.current,...currentDraft.current}
    actor.current=null;setActorId(null)
    setReportChecked('');setConfigChecked('');setLedgerError({report:'',config:''})
    setConfigResult(null);setConfigReceipt('');setConfigError('');setConfigPermissionError('');setConfigUncertain(false);pendingConfigBase.current=null
    activeCapabilityScope.current=''
    sessionCurrent.current=false;setCanUseApp(false);setAppMessage('')
    sessionAbort.current?.abort()
    setAuthenticated(false);setSessionResolved(false)
    capabilityAbort.current?.abort();setCapability(null);setCheckingCapability(false)
    draftDirty.current=false;setDraft(sourceText.current)
    proofAbort.current?.abort()
    writeAbort.current?.abort();configAbort.current?.abort()
    writeAbort.current=null;configAbort.current=null
    // Pending records already exist in sessionStorage; do not expose the old actor's results.
    setReport({...EMPTY_REPORT})
    setSavingConfig(false)
    setSessionRevision(n => n + 1)
  }), [])
  const [report, setReport] = useState<ReportState>(EMPTY_REPORT)
  const [draft,setDraft] = useState<TopicConfigDraft>('')
  const [configResult,setConfigResult] = useState<TopicConfigResult|null>(null)
  const [configError,setConfigError] = useState('')
  const [configPermissionError,setConfigPermissionError]=useState('')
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
  if(state.snapshot)sourceText.current=state.snapshot.configText??NEW_TOPIC_DRAFT
  currentDraft.current={initialized:report.initialized,title:report.title,body:report.body,config:draft,dirty:draftDirty.current}
  const capabilityScope=JSON.stringify([owner,repo,actorId,sessionRevision,revision,state.snapshot?.defaultBranch,state.snapshot?.headSha,state.snapshot?.configSha])
  const activeCapabilityScope=useRef(capabilityScope);activeCapabilityScope.current=capabilityScope
  const reportScope:WriteCheckScope|null=stableActor(actorId)?{actor:actorId,owner,repo,kind:'topic-report'}:null
  const configScope:WriteCheckScope|null=configOnly&&stableActor(actorId)&&state.snapshot?{actor:actorId,owner,repo,kind:'topic-config',branch:state.snapshot.defaultBranch}:null
  const reportKey=reportScope?JSON.stringify([actorId,owner.toLowerCase(),repo.toLowerCase(),sessionRevision]):''
  const configKey=configScope?JSON.stringify([reportKey,configScope.branch]):''
  const reportReady=!!reportKey&&reportChecked===reportKey&&!ledgerError.report
  const configReady=!!configKey&&configChecked===configKey&&!ledgerError.config
  const verifiedCapability=canUseApp&&stableActor(actorId)&&!state.loading&&capability?.scope===capabilityScope&&capability.value.canSave===true
  const canManage=configOnly&&configReady&&verifiedCapability
  const [readmeDirty,setReadmeDirty]=useState(false)
  const getFileActor=useCallback(async(_signal:AbortSignal):Promise<AppSession>=>({authenticated:configOnly&&authenticated,actor:configOnly&&canUseApp?actorId:null,installation:configOnly&&canUseApp?'installed':'unknown'}),[configOnly,authenticated,canUseApp,actorId,sessionRevision])
  const readmeWrites=useVentureWrites(configOnly?getFileActor:anonymousVentureActor,owner,repo,['venture-readme'])
  const readmeSourceId=state.snapshot?.repository.id
  const readmeAllowed=canManage&&stableActor(actorId)&&stableActor(readmeSourceId)&&readmeWrites.actor===actorId
  const settingsPath=!configOnly&&verifiedCapability?resourcePath(owner,repo,'config/topic'):null
  useEffect(()=>{
    setReportChecked('');setLedgerError(prev=>({...prev,report:''}))
    if(!reportScope)return
    try{
      const record=readWriteCheck(reportScope)
      setReport(prev=>({...prev,uncertain:record?.state==='pending',url:record?.state==='confirmed'?record.source??'':'',
        message:record?.state==='pending'?'上次提交结果未知，请先核查 GitHub。':prev.message}))
      setReportChecked(reportKey)
    }catch{setLedgerError(prev=>({...prev,report:WRITE_CHECK_ERROR}))}
  },[reportKey])
  useEffect(()=>{
    setConfigChecked('');setLedgerError(prev=>({...prev,config:''}))
    if(!configScope)return
    if(previousConfigKey.current!==configKey){pendingConfigBase.current=null;setConfigResult(null);setConfigReceipt('');previousConfigKey.current=configKey}
    try{
      const record=readWriteCheck(configScope)
      setConfigUncertain(record?.state==='pending')
      setConfigReceipt(record?.state==='confirmed'?record.source??'':'')
      if(record?.state==='pending_pr'){
        pendingConfigBase.current={headSha:record.headSha!,configSha:record.fileSha??null}
        setConfigResult({state:'pending_pr',effective:false,branch:configScope.branch!,prUrl:record.source})
      }else if(record?.state==='pending'&&record.source){
        setConfigResult({state:'partial_failure',effective:false,branch:configScope.branch!,branchUrl:record.source,
          error:'上次维护尚需核查。'})
      }
      setConfigChecked(configKey)
    }catch{setLedgerError(prev=>({...prev,config:WRITE_CHECK_ERROR}))}
  },[configKey])
  function checkPendingConfigBase(snapshot:TopicSnapshot){
    if(!configScope||!configReady||!pendingConfigBase.current||sameTopicConfigBase(pendingConfigBase.current,snapshot))return
    try{
      const record=readWriteCheck(configScope)
      if(record?.state==='pending_pr')putWriteCheck(configScope,{state:'confirmed',source:record.source})
      pendingConfigBase.current=null;setConfigResult(null);setConfigReceipt(record?.source??'')
    }catch{setLedgerError(prev=>({...prev,config:WRITE_CHECK_ERROR}))}
  }
  useEffect(()=>{if(state.snapshot&&!state.loading)checkPendingConfigBase(state.snapshot)},[configKey,configReady,state.snapshot,state.loading])
  async function checkConfigCapability(discovery=false){
    const snapshot=state.snapshot
    if(!sessionCurrent.current||!authenticated||!stableActor(actorId)||actor.current!==actorId||!snapshot||state.loading||checkingCapability||savingConfig||capabilityAbort.current||!api.getConfigCapability)return
    if(discovery?configOnly||snapshotRevision.current!==revision||!resourcePath(owner,repo,'config/topic')||!!state.error:!configOnly||!configReady||!configScope)return
    const abort=new AbortController();capabilityAbort.current=abort
    setCapability(null);setCheckingCapability(true);setConfigPermissionError('')
    try{
      const value=await api.getConfigCapability(route,abort.signal,actorId)
      if(abort.signal.aborted||activeCapabilityScope.current!==capabilityScope)return
      if(value.target.toLowerCase()!==(owner+'/'+repo).toLowerCase()||value.branch!==snapshot.defaultBranch||value.headSha!==snapshot.headSha||value.fileSha!==snapshot.configSha||value.canSave!==true)throw Error('Topic 配置或默认分支已变化，请重新读取后核验。')
      setCapability({scope:capabilityScope,value})
    }catch(error){if(!abort.signal.aborted&&activeCapabilityScope.current===capabilityScope){if(!discovery){setConfigPermissionError(readFailureText(error,asError(error,'permission').message));if(requestState(error)==='actor_changed')recheckSessionAfterRejection(error)}}}
    finally{if(capabilityAbort.current===abort){capabilityAbort.current=null;setCheckingCapability(false)}}
  }
  useEffect(()=>{setCapability(null);setCheckingCapability(false);return ()=>{capabilityAbort.current?.abort();capabilityAbort.current=null}},[capabilityScope])
  const discoveredScope=useRef('')
  useEffect(()=>{
    if(configOnly||!canUseApp||!stableActor(actorId)||!state.snapshot||snapshotRevision.current!==revision||state.loading||state.error||!api.getConfigCapability||
      discoveredScope.current===capabilityScope||!resourcePath(owner,repo,'config/topic'))return
    discoveredScope.current=capabilityScope
    void checkConfigCapability(true)
  },[configOnly,canUseApp,actorId,capabilityScope,state.loading,state.error,api])

  useEffect(() => {
    const abort = new AbortController()
    const listOnly=retryPart.current==='list';retryPart.current='all'
    moreAbort.current?.abort()
    moreLoading.current = false
    setState(old=>({snapshot:listOnly?old.snapshot:null,projects:listOnly?old.projects:[],loading:true,loadingMore:false,
      error:null,moreError:null,cursor:listOnly?old.cursor:null,windowExhausted:listOnly?old.windowExhausted:false}))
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
        meta = await api.getSnapshot({ owner, repo }, abort.signal, revision > 0&&!listOnly,!configOnly)
        if (abort.signal.aborted) return
        snapshotRevision.current=revision
        setState(prev => ({ ...prev, snapshot: meta }))
        const incomingConfigText = meta.configText
        setDraft(previous => reconcileTopicDraft(previous,incomingConfigText,draftDirty.current))

        if (configOnly || meta.configState === 'missing') {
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
  }, [api, owner, repo, revision,configOnly])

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
    sessionAbort.current=abort
    const session=api.getSessionActor?api.getSessionActor(abort.signal):api.getSession(abort.signal).then(authenticated=>({authenticated,actor:null,installation:'unknown' as const}))
    void session.then(value => {
      if(abort.signal.aborted)return
      const verified=stableActor(value.actor)?value.actor:null
      sessionCurrent.current=value.authenticated&&verified!==null&&value.installation==='installed'
      setCanUseApp(sessionCurrent.current)
      setAppMessage(value.installation==='not_installed'?'个人 GitHub 账号尚未安装 APP。':value.installation==='suspended'?'个人 APP 安装已暂停。':'个人 APP 安装状态待确认。')
      setAuthenticated(value.authenticated);setSessionResolved(true)
      actor.current=verified;setActorId(verified)
      const saved=actorDraft.current
      if(sessionCurrent.current&&verified!==null&&saved?.actor===verified){
        setReport(prev=>({...prev,initialized:saved.initialized,title:saved.title,body:saved.body}))
        if(saved.dirty){draftDirty.current=true;setDraft(saved.config)}
        else setDraft(sourceText.current)
      }else if(value.authenticated&&sessionRevision>0)setDraft(sourceText.current)
      if(value.authenticated&&(sessionCurrent.current||saved?.actor!==verified))actorDraft.current=null
    }).catch(() => {
      if (!abort.signal.aborted){sessionCurrent.current=false;setCanUseApp(false);setAppMessage('');actor.current=null;setActorId(null);setAuthenticated(false);setSessionResolved(true)}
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
    if (!sessionCurrent.current || !snapshot || !canManage || activeCapabilityScope.current!==capabilityScope || savingConfig || readmeWrites.pending || readmeDirty || configAbort.current ||
        configUncertain || pendingConfigBase.current !== null) return
    const text=topicFormSubmission(snapshot,draft)
    if(text===null)return
    if (!window.confirm('确认保存活动设置？若需审核，合并后生效。')) return
    if(!configScope||actor.current!==configScope.actor)return
    try{beginWriteCheck(configScope)}catch(error){setConfigError(asError(error,'config-write').message);setConfigUncertain(true);return}
    const abort=new AbortController()
    configAbort.current=abort
    setSavingConfig(true);setConfigError('');setConfigResult(null)
    try {
      const outcome=await api.saveConfig({owner,repo},text,snapshot.headSha,
        snapshot.configSha,abort.signal,configScope.actor)
      if(abort.signal.aborted)return
      // The pending record was written before dispatch. Never display an untrusted
      // first response or replace that record with an unverified receipt.
      const commitSource=outcome.commitSha===undefined?undefined:'https://github.com/'+owner+'/'+repo+'/commit/'+outcome.commitSha
      const record:WriteCheck=outcome.state==='partial_failure'
        ?{state:'pending',...(outcome.branchUrl!==undefined?{source:outcome.branchUrl}:{})}
        :outcome.state==='pending_pr'
          ?{state:'pending_pr',source:outcome.prUrl,headSha:snapshot.headSha,fileSha:snapshot.configSha}
          :{state:'confirmed',...(commitSource!==undefined?{source:commitSource}:{})}
      try{
        for(const source of [outcome.prUrl,outcome.branchUrl,commitSource]){
          if(source!==undefined)validateWriteCheck(configScope,{state:'pending',source})
        }
        validateWriteCheck(configScope,record)
        if(outcome.outcomeUnknown&&outcome.state!=='partial_failure')throw Error('unknown')
      }catch{
        setCapability(null);setConfigUncertain(true)
        setConfigError('Topic 配置提交结果或来源无法确认，请先在 GitHub 核查。草稿已保留。')
        return
      }
      try{putWriteCheck(configScope,record)}
      catch{setLedgerError(prev=>({...prev,config:WRITE_CHECK_ERROR}));setCapability(null);setConfigUncertain(true);return}
      setConfigResult(outcome)
      if(outcome.state==='partial_failure'){
        setCapability(null);setConfigUncertain(true)
      }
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
        setConfigError(writeFailureText(failure,'保存活动设置',uncertainWriteResult(failure),failure.message))
        if(uncertainWriteResult(failure))setConfigUncertain(true)
        else try{clearWriteCheck(configScope)}catch{setLedgerError(prev=>({...prev,config:WRITE_CHECK_ERROR}));setConfigUncertain(true)}
        if(!uncertainWriteResult(failure)&&(requestState(failure).startsWith('account_installation_')||requestState(failure)==='actor_changed'))recheckSessionAfterRejection(failure)
        else if([401,403,404,409].includes(failure.status??0)){setCapability(null);setConfigPermissionError(failure.message)}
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
    if(!sessionCurrent.current||!authenticated||!reportReady||!reportScope||writeAbort.current)return
    proofAbort.current?.abort()
    const controller = new AbortController()
    proofAbort.current = controller
    const deadline=Date.now()+REPORT_CLIENT_TTL_MS
    setReport(prev => ({ ...prev, checking: true, proof: '',proofDeadline:0,
      message: prev.uncertain ? prev.message : '' }))
    try {
      const proof = await api.getReportTarget(route, controller.signal,reportScope.actor)
      if (!controller.signal.aborted&&proofAbort.current===controller) setReport(prev => ({
        ...prev, checking: false, proof:Date.now()<deadline?proof:'',proofDeadline:deadline,
        ...(Date.now()>=deadline?{message:'报告权限凭证已过期，请重新核验。'}:{})
      }))
    } catch (error) {
      if (!controller.signal.aborted) setReport(prev => ({
        ...prev, checking: false, proof: '',
        message: readFailureText(error,asError(error, 'permission').message) +
          '。当前报告草稿已保留；可在 GitHub 手动创建 Issue。',
      }))
      if(!controller.signal.aborted&&requestState(error)==='actor_changed')recheckSessionAfterRejection(error)
    }
  }
  function openReport() {
    if (!authenticated || !reportReady || !reportScope || actor.current!==reportScope.actor || (!sessionCurrent.current&&!report.uncertain) || (!state.error&&!report.uncertain)) return
    const issueError = state.error??Object.assign(Error('请核查上次报告提交结果。'),{stage:'report'}) as TopicPageError
    const stage = issueError.stage || 'source'
    setReport(prev => ({
      open: true, initialized:true, pending: false, checking: sessionCurrent.current,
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
    if(sessionCurrent.current)void checkReportTarget()
  }
  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sessionCurrent.current || writeAbort.current || !api.reportAvailable || !authenticated || report.pending || report.checking ||
        report.uncertain || !report.proof || Date.now()>=report.proofDeadline || !report.title.trim() ||
        !report.body.trim()) return
    if(!reportScope||actor.current!==reportScope.actor||!reportReady)return
    try{beginWriteCheck(reportScope)}catch(error){setReport(prev=>({...prev,uncertain:true,proof:'',message:asError(error,'report').message}));return}
    const controller = new AbortController()
    writeAbort.current = controller
    setReport(prev => ({ ...prev, pending: true, message: '' }))
    try {
      const url = await api.submitReport(route,
        { title: report.title, body: report.body }, report.proof, controller.signal,reportScope.actor)
      if (!controller.signal.aborted){
        try{putWriteCheck(reportScope,{state:'confirmed',source:url})}
        catch{setLedgerError(prev=>({...prev,report:WRITE_CHECK_ERROR}))}
        setReport({...EMPTY_REPORT,url})
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const failure = asError(error, 'report')
        const unknown=uncertainWriteResult(failure)
        if(!unknown)try{clearWriteCheck(reportScope)}catch{setLedgerError(prev=>({...prev,report:WRITE_CHECK_ERROR}))}
        setReport(prev => ({
          ...prev, pending: false, uncertain: unknown,
          proof: unknown || [401,403,404,410].includes(failure.status??0) ? '' : prev.proof,
          proofDeadline: unknown || [401,403,404,410].includes(failure.status??0) ? 0 : prev.proofDeadline,
          message: failure.status===429?writeFailureText(failure,'提交报告',unknown,failure.message)+(unknown?' 请在 GitHub 核查后，明确点击“已核查，允许再次提交”。':' 草稿已保留。'):failure.message + (unknown ?
            '。请在 GitHub 核查后，明确点击“已核查，允许再次提交”。' :
            '。草稿已保留，请修改或稍后重试。'),
        }))
        if(!unknown&&(requestState(failure).startsWith('account_installation_')||requestState(failure)==='actor_changed'))recheckSessionAfterRejection(failure)
      }
    } finally {
      if (writeAbort.current === controller) writeAbort.current = null
    }
  }
  function acknowledgeUnknown() {
    // Explicit user click only. This rechecks authority; it NEVER replays the POST.
    if(!sessionCurrent.current||!reportScope||!reportReady||actor.current!==reportScope.actor||writeAbort.current)return
    try{clearWriteCheck(reportScope)}catch{setLedgerError(prev=>({...prev,report:WRITE_CHECK_ERROR}));return}
    setReport(prev => ({ ...prev, uncertain: false, proof: '', message: '' }))
    void checkReportTarget()
  }
  return <TopicPageView owner={owner} repo={repo} configOnly={configOnly} participation={configOnly?undefined:api.participation}
    snapshot={state.snapshot} projects={covers.projects} coverLimited={covers.limited} onProjectRefresh={()=>{if(covers.limited&&!state.error){covers.refresh();return}if(state.moreError){void loadMore();return}retryPart.current=state.snapshot&&state.error?.stage==='topic-search'?'list':'all';covers.refresh();setRevision(n=>n+1)}} loading={state.loading} navigationActor={authenticated?actorId:null} navigationRevision={sessionRevision+':'+revision} navigationAllowed={canUseApp&&snapshotRevision.current===revision&&!state.loading&&!state.error}
    error={state.error} windowExhausted={state.windowExhausted}
    canLoadMore={!!state.cursor} loadingMore={state.loadingMore}
    moreError={state.moreError} sentinelRef={sentinelRef}
    onLoadMore={() => { void loadMore() }}
    draft={draft} onDraftChange={next => {
      if(readmeDirty||readmeWrites.pending)return
      const current=state.snapshot?topicSourceForm(state.snapshot):null
      draftDirty.current=!current||JSON.stringify(next)!==JSON.stringify(current)
      setDraft(next)
    }} authenticated={authenticated} appAllowed={canUseApp} appMessage={appMessage}
    settingsPath={settingsPath??undefined} configAllowed={canManage} configChecking={checkingCapability} onConfigCheck={()=>{void checkConfigCapability()}}
    configPending={savingConfig||readmeWrites.pending} configFileDirty={readmeDirty}
    onDiscardConfigDraft={draftDirty.current?()=>{if(canManage&&!savingConfig&&!readmeWrites.pending&&window.confirm('放弃未保存的活动设置修改？')){draftDirty.current=false;setDraft(sourceText.current)}}:undefined}
    readmeEditor={configOnly&&api.getProfileFiles&&api.writeProfileFile&&api.checkProfileFile?<ProfileFilesEditor api={api} owner={owner} repo={repo} writes={readmeWrites} readmeOnly enabled={readmeAllowed} expectedActor={actorId??undefined} expectedRepositoryId={readmeSourceId} interactionDirty={draftDirty.current} interactionLoading={savingConfig||state.loading} interactionHead={state.snapshot?.headSha} onDirty={setReadmeDirty} onSaved={()=>setRevision(n=>n+1)} autoOpen={false}/>:undefined} configPermissionError={ledgerError.config||configPermissionError} configError={ledgerError.config||configError} configResult={configResult}
    configReceipt={configReceipt} writeCheckError={ledgerError.report|| (authenticated&&!actorId?'当前会话缺少已验证的稳定 GitHub 身份，暂不能提交。':'')}
    configUncertain={configUncertain}
    configAwaitingMerge={pendingConfigBase.current !== null}
    onConfigRecheck={() => setRevision(value=>value+1)}
    onConfigSave={() => { void saveTopicConfig() }}
    onConfirmConfigUnknown={() => {
      if(!canManage||!configScope||!configReady||actor.current!==configScope.actor||configAbort.current)return
      try{clearWriteCheck(configScope)}catch{setLedgerError(prev=>({...prev,config:WRITE_CHECK_ERROR}));return}
      pendingConfigBase.current=null;setConfigUncertain(false);setConfigError('');setConfigResult(null);setCapability(null)
    }}
    report={report} canReport={reportReady && (report.uncertain || canUseApp && Boolean(state.error))}
    writeEnabled={canUseApp&&reportReady&&api.reportAvailable && !!report.proof &&
      !report.uncertain && !report.checking && Date.now()<report.proofDeadline}
    onRetry={() => {retryPart.current=state.snapshot&&state.error?.stage==='topic-search'?'list':'all';setRevision(n => n + 1)}}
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
