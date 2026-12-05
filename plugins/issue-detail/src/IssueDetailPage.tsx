import {writeRateLimitCopy} from '../../shared/src/rate-limit-copy'
import {problemDetails,type ProblemDetails} from '../../shared/src/RequestProblem'
import {useProjectReady} from '../../repo-home/src/ProjectGate'
import { beginWriteCheck, clearWriteCheck, putWriteCheck, readWriteCheck, WRITE_CHECK_ERROR, type WriteCheckScope } from '../../shared/src/write-check'
import { mergeRepositoryAccess } from '../../github-access/src/repository-access'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { readPublicationReceipt, publicationChannelMessage } from '../../repo-issues/src/publication-receipt'
import { appSessionMessage, loginHref } from '../../github-access/src/access'
import RepoAccessNotice, { RepositoryReadNotice } from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate,useHref, useLocation, useParams } from 'react-router'
import { formatLabourComment, summarizeIssueComments, validIssueTarget } from './domain.mjs'
import { COMMENT_LIMIT, buildCommentReply, createQuoteReply, commentPermalink } from './quote-reply.mjs'
import {mediaProblem} from '../../shared/src/floor-media.mjs'
import { loadIssueContent } from './load-issue.mjs'
import { issueRequestError, issueRequestStatus, type GithubComment, type GithubIssue,
  type IssueDetailApi } from './service'
import IssueDetailView from './IssueDetailView'
import { subscribeSessionChanged,recheckSessionAfterRejection } from '../../shared/src/session-change'
import { uncertainWriteResult, writePermissionDenied, requestStatus,requestState } from '../../shared/src/browser-http'
import type { FormNotice, IssueDetailViewActions, IssueDetailViewModel,
  LabourDraft, LabourField, PermissionView, QuoteReply } from './view-model'

type FormKind = 'comment' | 'labour'

type Load = {
  key: string; loading: boolean; refreshing: boolean; issue: GithubIssue | null; comments: GithubComment[];
  page: number; hasMore: boolean; fetchingMore: boolean;
  lastRead: string; error: ({ message: string; status: number;state?:string } & ProblemDetails) | null; pageError: string; pageFailure?:ProblemDetails
}
const empty: Load = { key: '', loading: true, refreshing: false, issue: null, comments: [], page: 0, hasMore: false,
  fetchingMore: false, lastRead: '', error: null, pageError: '',pageFailure:undefined }
type Auth = {
  key: string; status: 'checking' | 'anonymous' | 'authorized' | 'denied' | 'error'; message: string;installationBlocked?:boolean
  userId?: number; epoch?: number; readEpoch?:number
}

function safeGitHubUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.origin === 'https://github.com' && !url.username && !url.password
      ? url.href : null
  } catch { return null }
}
function asIssueError(error: unknown) {
  return {...problemDetails(error),message: error instanceof Error ? error.message : '请求失败',
    status: issueRequestStatus(error),state:requestState(error)}
}
function uniqueComments(items: readonly GithubComment[]) {
  const seen = new Set<number>()
  return items.filter(item => Number.isSafeInteger(item.id) &&
    (!seen.has(item.id) && Boolean(seen.add(item.id))))
}
const initialLabour: LabourDraft = {work:'',hours:'0.5',outcome:'',commits:'',start:'',end:''}
function sameLabourDraft(a:LabourDraft,b:LabourDraft){
  return (Object.keys(a) as LabourField[]).every(field=>a[field]===b[field])
}

/** @summary Orchestrate URL-bound Issue requests, OAuth checks and writes; prepare data for the pure View. */
export default function IssueDetailPage({ service,initialRead=false }: { service: IssueDetailApi;initialRead?:boolean }) {
  const gateReady=useProjectReady(),wasReady=useRef(false)
  const { owner, repo, number } = useParams<'owner' | 'repo' | 'number'>()
  const location = useLocation()
  const [state, setState] = useState<Load>(empty)
  const [auth, setAuth] = useState<Auth>({ key: '', status: 'checking', message: '' })
  const [reload, setReload] = useState(0)
  const [authRevision, setAuthRevision] = useState(0)
  const [draft,setDraft]=useState('')
  const [quote,setQuote]=useState<QuoteReply|null>(null)
  const [labour,setLabour]=useState<LabourDraft>({...initialLabour})
  const activeScope=useRef('')
  const [restoredScope,setRestoredScope]=useState('')
  const [storageError,setStorageError]=useState('')
  const detachedDraft=useRef<{scope:string;draft:string;quote:QuoteReply|null;labour:LabourDraft}|null>(null)
  const currentDraft=useRef({draft,quote,labour})
  currentDraft.current={draft,quote,labour}
  const lastUserId=useRef<number|null>(null)
  const authAbort=useRef<AbortController|null>(null)
  const writeInFlight=useRef<{kind:FormKind;abort:AbortController;scope:string}|null>(null)
  const transactions=useRef(new Map<string,{unknown:FormKind[];notices:Partial<Record<FormKind,FormNotice>>}>())
  function rememberTransaction(scope:string,kind:FormKind,notice:FormNotice|null,unknown=false){
    const old=transactions.current.get(scope)??{unknown:[],notices:{}}
    const next={unknown:unknown?[...new Set([...old.unknown,kind])]:old.unknown,notices:{...old.notices}}
    if(notice)next.notices[kind]=notice;else delete next.notices[kind]
    transactions.current.set(scope,next)
  }
  const [pendingKind,setPendingKind]=useState<FormKind|null>(null)
  const [unknownKinds,setUnknownKinds]=useState<FormKind[]>([])
  useEffect(()=>subscribeSessionChanged(()=>{
    if(lastUserId.current&&activeScope.current)detachedDraft.current={scope:activeScope.current,...currentDraft.current}
    activeScope.current=''
    authAbort.current?.abort()
    setRestoredScope('');setStorageError('')
    if(publishedRefresh.current){
      publishedRefresh.current=null
      controller.current?.abort()
    }
    setReload(n=>n+1)
    lastUserId.current=null
    const flight=writeInFlight.current
    if(flight){
      rememberTransaction(flight.scope,flight.kind,{kind:flight.kind,tone:'error',message:'会话已变化，提交状态未知，请先在 GitHub 检查，避免重复发表。'},true)
      flight.abort.abort()
    }
    writeInFlight.current=null
    setPendingKind(null)
    setUnknownKinds([])
    setDraft('')
    setQuote(null)
    setLabour({...initialLabour})
    setAuth({key:'',status:'checking',message:''})
    setNotices({comment:null,labour:null})
    setAuthRevision(n=>n+1)
  }),[])
  useEffect(()=>()=>{activeScope.current='';writeInFlight.current?.abort.abort();writeInFlight.current=null},[])
  const [notices,setNotices]=useState<Record<FormKind,FormNotice|null>>({comment:null,labour:null})
  const publishedRefresh=useRef<{kind:FormKind;url:string;routeKey:string}|null>(null)
  const revision = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const pageInFlight = useRef<number | null>(null)
  useEffect(() => {
    if (pageInFlight.current !== null && state.page >= pageInFlight.current) {
      pageInFlight.current = null
    }
  }, [state.page])
  const valid = validIssueTarget(owner, repo, number)
  const numberValue = Number(number)
  const target = (owner || '') + '/' + (repo || '')
  const homeHref=useHref('/')
  const repositoryHref=useHref(resourcePath(owner||'',repo||'')||'/')
  const routeKey = target + '/issues/' + (number || '')
  const {reason:accessReason,report,observe,values,readOnly}=useRepoAccess(routeKey+'/'+reload)

  const readInstalled=values.detail==='installed'&&values.comments==='installed'&&!accessReason
  const readUncertain=Object.values(values).includes('unknown')
  const projectReady=gateReady&&(!initialRead||state.key===routeKey&&!!state.issue&&!state.loading&&!state.refreshing&&!state.error&&values.detail!==undefined&&values.comments!==undefined)

  useEffect(() => {
    const current = ++revision.current
    const published = publishedRefresh.current?.routeKey === routeKey ? publishedRefresh.current : null
    if (!published) publishedRefresh.current = null
    // Re-read only the already viewed prefix after a confirmed write, never chase new pages.
    const pageLimit = published && state.key === routeKey ? Math.max(1, state.page) : 1
    if(writeInFlight.current?.abort.signal.aborted){writeInFlight.current=null;setPendingKind(null)}
    pageInFlight.current = null
    const abort = new AbortController()
    controller.current = abort
    if(!gateReady)return()=>{abort.abort();revision.current++}
    // Keep the mounted reading surface and its scroll position during same-Issue refresh.
    setState(previous => previous.key === routeKey && previous.issue
      ? { ...previous, refreshing: true, fetchingMore: false }
      : { ...empty, key: routeKey })
    if (!valid || !owner || !repo) {
      setState({ ...empty, key: routeKey, loading: false,
        error: { message: '无效的 Issue URL', status: 404 } })
      return () => { abort.abort(); writeInFlight.current?.abort.abort(); revision.current++ }
    }
    void (async () => {
      try {
        // Generic Issue reading must not depend on Channel configuration.
        const loaded = initialRead&&service.getInitial?await service.getInitial(owner,repo,numberValue,abort.signal):await loadIssueContent(service, owner, repo, numberValue, abort.signal)
        if (!loaded) throw issueRequestError('该地址不是有效的 GitHub Issue', 404)
        const { issue, first } = loaded
        if (current !== revision.current || abort.signal.aborted) return
        let commentEvidence=mergeRepositoryAccess(first.repositoryAccess)
        let page = 1, hasMore = first.hasMore
        const comments = [...first.items]
        while (page < pageLimit && hasMore) {
          abort.signal.throwIfAborted()
          const next = await service.getComments(owner, repo, numberValue, page + 1, abort.signal)
          abort.signal.throwIfAborted()
          if (current !== revision.current) return
          commentEvidence=mergeRepositoryAccess(commentEvidence,next.repositoryAccess)
          comments.push(...next.items)
          page++
          hasMore = next.hasMore
        }
        if (current !== revision.current || abort.signal.aborted) return
        wasReady.current=true
        observe('detail',issue.repositoryAccess)
        observe('comments',commentEvidence)
        if(published && publishedRefresh.current===published){setNotices(previous=>{
          const current=previous[published.kind]
          return current?.url===published.url?{...previous,[published.kind]:{...current,message:'已发表；讨论列表已重新读取。'}}:previous
        });publishedRefresh.current=null}
        setState({ key: routeKey, loading: false, refreshing: false, issue, comments: uniqueComments(comments),
          page, hasMore, fetchingMore: false,
          lastRead: new Date().toISOString(), error: null, pageError: '',pageFailure:undefined })
      } catch (error) {
        if (current !== revision.current || abort.signal.aborted) return
        observe('detail',undefined)
        report(error)
        if(published && publishedRefresh.current===published){setNotices(previous=>{
          const current=previous[published.kind]
          return current?.url===published.url?{...previous,[published.kind]:{...current,message:'GitHub 已确认发表；讨论列表刷新失败，请通过评论来源核实。'}}:previous
        });publishedRefresh.current=null}
        const failure=asIssueError(error)
        setState(previous=>(error as {state?:string})?.state!=='project_unavailable'&&previous.key===routeKey&&previous.issue
          ? {...previous,refreshing:false,fetchingMore:false,error:failure,pageError:failure.message,pageFailure:failure}
          : {...empty,key:routeKey,loading:false,error:failure})
      }
    })()
    return () => { abort.abort(); writeInFlight.current?.abort.abort(); revision.current++ }
  }, [service, owner, repo, number, valid, numberValue, routeKey, reload, report, observe, gateReady,initialRead])

  useEffect(() => {
    const abort = new AbortController()
    authAbort.current=abort
    setAuth({ key: routeKey, status: 'checking', message: '',epoch:authRevision,readEpoch:reload })
    if (!projectReady || !valid || !owner || !repo || !readInstalled) return () => abort.abort()
    void (async () => {
      try {
        const app=await service.getAppSession(abort.signal)
        if(abort.signal.aborted)return
        if (!app.authenticated) {
          if (!abort.signal.aborted) setAuth({ key: routeKey, status: 'anonymous', message: '',epoch:authRevision,readEpoch:reload })
          return
        }
        if(app.installation!=='installed'||app.actor===null){
          setAuth({key:routeKey,status:'denied',installationBlocked:true,userId:app.actor??undefined,message:appSessionMessage(app),epoch:authRevision,readEpoch:reload});return
        }
        const verified = await service.verify(owner, repo, abort.signal,app.actor)
        if (!abort.signal.aborted) setAuth(verified.repository.accessible &&
          Number.isSafeInteger(verified.user?.id) && verified.user.id===app.actor &&
          verified.repository.full_name?.toLowerCase()===target.toLowerCase()
          ? { key: routeKey, status: 'authorized',userId:verified.user.id,epoch:authRevision,readEpoch:reload,
            message: '当前账号身份与项目访问权限已确认。' }
          : { key: routeKey, status: 'denied',epoch:authRevision,readEpoch:reload,
            message: '当前账号身份或项目访问权限无法确认。' })
      } catch (error) {
        if (!abort.signal.aborted) setAuth({
          key: routeKey, status: 'error', message: asIssueError(error).message,epoch:authRevision,readEpoch:reload,
        })
      }
    })()
    return () => abort.abort()
  }, [service, owner, repo, valid, routeKey, authRevision, reload, readInstalled, projectReady])

  const issue = state.key === routeKey && !state.loading ? state.issue : null
  const completePages = Boolean(issue && !state.refreshing && !state.hasMore && !state.pageError && !state.error && !accessReason &&
    state.comments.length === issue.comments)
  const summary = useMemo(() => summarizeIssueComments(
    state.key === routeKey ? state.comments : [], completePages),
  [state.key, state.comments, routeKey, completePages])
  const authStatus = auth.key === routeKey && auth.epoch===authRevision && auth.readEpoch===reload ? auth.status : 'checking'
  const identity = projectReady && (authStatus==='authorized'||authStatus==='denied'&&auth.installationBlocked) && auth.userId && valid && owner && repo && resourcePath(owner,repo,'issue',numberValue)
    ? {owner,repo,number:numberValue,userId:auth.userId} : null
  if(identity)lastUserId.current=identity.userId
  const scope=routeKey.toLowerCase()+':'+(identity?.userId??lastUserId.current??'pending')
  function checkScope(kind:FormKind):WriteCheckScope|null{
    return identity?{actor:identity.userId,owner:identity.owner,repo:identity.repo,kind,issue:numberValue}:null
  }
  const commentBody=buildCommentReply(draft,quote)
  const loginUrl = loginHref(location.pathname)
  const canWrite = projectReady && authStatus === 'authorized' && Boolean(identity) && Boolean(issue) && issue?.operationsSource!==true &&
    restoredScope===scope&&!storageError&&readInstalled && !state.refreshing && !accessReason && !state.error && !state.pageError
  useEffect(()=>{
    activeScope.current=scope
    setDraft('')
    setQuote(null)
    setLabour({...initialLabour})
    setPendingKind(null)
    setRestoredScope('');setStorageError('')
    const saved=transactions.current.get(scope)
    const detached=detachedDraft.current
    if(identity&&authStatus==='authorized'&&detached?.scope===scope){setDraft(detached.draft);setQuote(detached.quote);setLabour(detached.labour)}
    if(identity)detachedDraft.current=null
    const unknown=new Set<FormKind>(saved?.unknown??[])
    const next:Record<FormKind,FormNotice|null>={comment:saved?.notices.comment??null,labour:saved?.notices.labour??null}
    if(identity){
      try{
        for(const kind of ['comment','labour'] as const){
          const record=readWriteCheck({actor:identity.userId,owner:identity.owner,repo:identity.repo,issue:identity.number,kind})
          if(record?.state==='pending'){unknown.add(kind);next[kind]={kind,tone:'error',message:'上次提交状态未知，请先在 GitHub 检查，避免重复发表。'}}
          else if(record?.state==='confirmed'&&record.source){next[kind]={kind,tone:'success',message:'GitHub 已确认发表。',url:record.source}}
        }
        setRestoredScope(scope)
      }catch{setStorageError(WRITE_CHECK_ERROR)}
    }
    setUnknownKinds([...unknown]);setNotices(next)
    return ()=>{if(activeScope.current===scope)activeScope.current=''}
  },[scope])

  const permission: PermissionView = {
    state: readOnly||readUncertain?'denied':authStatus,
    allowed: canWrite,
    reason: issue?.operationsSource===true?'此讨论仅供阅读，请通过项目动态查看运营记录。':readOnly||readUncertain ? '当前仅可阅读，暂不能提交。' : accessReason ? '仓库访问授权需要恢复；已读内容暂时保留，禁止提交。'
      : state.error && issue ? '重新读取失败；已读内容可能过时，暂不能提交。'
      : authStatus === 'checking' ? '正在检查登录和提交权限。'
      : authStatus === 'anonymous' ? '登录 GitHub 后参与讨论或登记劳动。'
      : authStatus === 'denied' ? (auth.message||'当前账号没有此项目的访问授权，不能提交。')
      : authStatus === 'error' ? '无法确认写入权限：' + auth.message + '。'
      : state.refreshing ? '正在刷新讨论，暂不能提交。'
      : storageError|| (canWrite ? '' : '讨论尚未成功加载，暂不能提交。'),
    loginHref: !auth.installationBlocked&&issue?.operationsSource!==true&&readInstalled&&(authStatus === 'anonymous' || authStatus === 'denied' ||
      authStatus === 'error') ? loginUrl : null,
    loginText: authStatus === 'anonymous' ? 'GitHub 登录' : '重新授权',
  }

  async function loadMore() {
    if (!projectReady || !valid || !owner || !repo || !issue || !state.hasMore || state.refreshing ||
        state.fetchingMore || accessReason || state.error || pageInFlight.current !== null) return
    const page = state.page + 1
    pageInFlight.current = page
    const current = revision.current
    setState(previous => ({ ...previous, fetchingMore: true, pageError: '',pageFailure:undefined }))
    try {
      const next = await service.getComments(owner, repo, numberValue, page,
        controller.current?.signal || new AbortController().signal)
      if (current !== revision.current || controller.current?.signal.aborted) return
      observe('comments',next.repositoryAccess)
      setState(previous => previous.key !== routeKey || previous.page !== page - 1
        ? previous : ({ ...previous, fetchingMore: false, page,
          comments: uniqueComments([...previous.comments, ...next.items]),
          lastRead: new Date().toISOString(), hasMore: next.hasMore, pageError: '',pageFailure:undefined }))
    } catch (error) {
      if (current === revision.current) {
        if (pageInFlight.current === page) pageInFlight.current = null
        observe('comments',undefined)
        report(error)
        setState(previous => ({
          ...previous, fetchingMore: false, pageError: asIssueError(error).message,pageFailure:problemDetails(error),
        }))
      }
    } finally {
      // A completed page remains locked until React commits its new cursor.
      if (current === revision.current && pageInFlight.current === page &&
          controller.current?.signal.aborted) pageInFlight.current = null
    }
  }

  async function submit(body: string, kind: FormKind) {
    if (!canWrite || pendingKind || writeInFlight.current || unknownKinds.includes(kind) || transactions.current.get(scope)?.unknown.includes(kind) ||
        !owner || !repo || !valid || !body.trim() || !scope || activeScope.current!==scope) return
    if (body.length > COMMENT_LIMIT) {
      setNotices(previous=>({...previous,[kind]:{kind,tone:'error',message:'提交内容（含引用）超过 20000 字符，请缩短后重试。'}}))
      return
    }
    const mediaError=kind==='comment'?mediaProblem(body,'issue-floor'):''
    if(mediaError){setNotices(previous=>({...previous,comment:{kind:'comment',tone:'error',message:mediaError}}));return}
    if (!window.confirm('确认以当前 GitHub 身份在 ' + target + ' #' + numberValue + ' 公开发表这条' +
      (kind === 'labour' ? '劳动记录' : '评论') + '？')) return
    const ledger=checkScope(kind)
    if(!ledger)return
    try{beginWriteCheck(ledger)}catch(error){
      setNotices(previous=>({...previous,[kind]:{kind,tone:'error',message:asIssueError(error).message}}))
      try{if(readWriteCheck(ledger)?.state==='pending')setUnknownKinds(previous=>[...new Set([...previous,kind])]);else setStorageError(WRITE_CHECK_ERROR)}catch{setStorageError(WRITE_CHECK_ERROR)}
      return
    }
    const submittedDraft=draft
    const submittedQuote=quote
    const submittedLabour={...labour}
    const current=revision.current
    const abort=new AbortController()
    const flight={kind,abort,scope}
    writeInFlight.current=flight
    setPendingKind(kind)
    rememberTransaction(scope,kind,null)
    setNotices(previous=>({...previous,[kind]:null}))
    const active=()=>writeInFlight.current===flight&&!abort.signal.aborted&&
      current===revision.current&&activeScope.current===scope
    try {
      const response=await service.postComment(owner,repo,numberValue,body,abort.signal,ledger.actor)
      if(!active())return
      const permalink=commentPermalink(response.html_url,owner,repo,numberValue,response.id)
      if(!Number.isSafeInteger(response.id)||response.id<=0||!permalink)
        throw issueRequestError('GitHub 返回的评论结果无法确认',502)
      if(kind==='comment'){
        setDraft(value=>value===submittedDraft?'':value)
        setQuote(value=>value===submittedQuote?null:value)
      }else{
        setLabour(value=>sameLabourDraft(value,submittedLabour)?{...initialLabour}:value)
      }
      publishedRefresh.current={kind,url:permalink,routeKey}
      setState(previous=>previous.key===routeKey?{...previous,refreshing:true}:previous)
      const confirmed:FormNotice={kind,tone:'success',message:'GitHub 已确认发表：评论 #'+response.id+'。',url:permalink}
      try{putWriteCheck(ledger,{state:'confirmed',source:permalink})}catch{setStorageError(WRITE_CHECK_ERROR)}
      rememberTransaction(scope,kind,confirmed)
      setNotices(previous=>({...previous,[kind]:confirmed}))
      setReload(value=>value+1)
    } catch(error) {
      if(!active())return
      const unknown=uncertainWriteResult(error)
      if(unknown)setUnknownKinds(previous=>previous.includes(kind)?previous:[...previous,kind])
      const detail=asIssueError(error)
      const notice:FormNotice={kind,tone:'error',message:requestStatus(error)===429?writeRateLimitCopy(kind==='labour'?'登记劳动':'发表评论',detail,unknown):detail.message+(unknown
        ? '。提交状态未知，请先在 GitHub 检查，避免重复发表。'
        : '。提交未成功，请修正内容后重试。')}
      if(unknown)rememberTransaction(scope,kind,notice,true)
      else try{clearWriteCheck(ledger)}catch{setStorageError(WRITE_CHECK_ERROR)}
      setNotices(previous=>({...previous,[kind]:notice}))
      if(!unknown&&(requestState(error).startsWith('account_installation_')||requestState(error)==='actor_changed'))recheckSessionAfterRejection(error)
      else if(writePermissionDenied(error)){
        setAuth({key:routeKey,status:requestStatus(error)===401?'anonymous':'denied',message:asIssueError(error).message,epoch:authRevision,readEpoch:reload})
        report(error)
      }
    } finally {
      if(writeInFlight.current===flight){writeInFlight.current=null;setPendingKind(null)}
    }
  }

  function submitLabour() {
    try {
      const shas = labour.commits.split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
      const toRfc3339 = (value: string) => {
        if (!value) return ''
        const date = new Date(value)
        return Number.isFinite(date.getTime()) ? date.toISOString() : value
      }
      const body = formatLabourComment({ work: labour.work, hr: Number(labour.hours),
        outcome: labour.outcome, commits: shas,
        start: toRfc3339(labour.start), end: toRfc3339(labour.end) })
      void submit(body, 'labour')
    } catch (error) {
      const field = error instanceof Error && 'field' in error ? error.field : null
      const advancedField = field === 'commits' || field === 'time' ? field : undefined
      const message = field === 'commits' ? '请填写完整、无重复的 Commit SHA。'
        : field === 'time' ? '请填写成对、有效且顺序正确的起止时间。'
        : '请检查工作内容、至少 0.5 小时且按 0.5 递增的估时及成果内容。'
      setNotices(previous=>({...previous,labour:{kind:'labour',tone:'error',message,advancedField}}))
    }
  }

  const warnings: string[] = []
  if(issue&&(accessReason||state.error))warnings.push('当前保留上次已读取的内容；恢复授权后重新读取 Issue 与第一页评论。')

  const latestOutcome = [...summary.records].filter(record => !record.conflicted && record.outcome)
    .sort((a, b) => (Date.parse(b.comment.created_at) || 0) -
      (Date.parse(a.comment.created_at) || 0))[0]
  const receipt=owner&&repo&&valid?readPublicationReceipt(location.state,owner,repo,numberValue):null
  const model: IssueDetailViewModel = {
    routeKey,
    navigation: { homeHref, repositoryHref, repository: target },
    publication:receipt?{number:receipt.number,url:receipt.url,channelMessage:publicationChannelMessage(receipt),draftClearFailed:Boolean(receipt.draftClearFailed)}:null,
    load: {
      phase: state.key !== routeKey || state.loading ? 'loading'
        : state.error && !issue ? 'error' : 'ready',
      error: state.key === routeKey ? state.error?.message || null : null,
      statusCode: state.key === routeKey ? state.error?.status || null : null,
      failure:state.key===routeKey?state.error??undefined:undefined,
    },
    issue: issue ? {
      number: issue.number, title: issue.title, state: issue.state === 'open' ? 'Open' : 'Closed',
      author: issue.user?.login || '未知', created: issue.created_at || '未知',
      body: issue.body || '（无正文）', sourceUrl: safeGitHubUrl(issue.html_url),
      updated: issue.updated_at || '未知',
      labourSummary: {
        hours: summary.hours, complete: summary.complete,
        statusText: summary.complete
          ? '已读取全部评论；仅计入有效、无冲突的主观工时。'
          : '部分记录尚未加载，工时可能不完整；冲突记录不计入。',
        outcome: latestOutcome ? {
          text: latestOutcome.outcome!, author: latestOutcome.comment.user?.login || '未知',
          time: latestOutcome.comment.created_at,
          sourceUrl: safeGitHubUrl(latestOutcome.comment.html_url),
        } : null,
        outcomeEmptyText: summary.complete
          ? '暂无成果。'
          : '已读取记录中暂无成果，部分记录可能尚未加载。',
      },
      pagination: {
        loaded: state.comments.length, expected: issue.comments, hasMore: state.hasMore,
        fetchingMore: state.fetchingMore, error: state.pageError, failure:state.pageFailure,lastRead: state.lastRead,
        warnings, complete: completePages,
      },
      discussion: {
        comments: summary.discussion.map(item => ({
          id: item.id, author: item.user?.login || '未知', time: item.created_at,
          body: item.body || '（空评论）', sourceUrl: commentPermalink(item.html_url, owner || '', repo || '', numberValue, item.id),
        })),
        emptyText: completePages
          ? '暂无评论。'
          : '已读取的评论中尚无普通讨论；还有评论可能未取得。',
      },
      labour: {
        records: summary.records.map(record => ({
          id: record.comment.id, author: record.comment.user?.login || '未知',
          time: record.comment.created_at, work: record.work, hours: record.hours,
          outcome: record.outcome, conflicted: record.conflicted,
          occurrence: record.startEnd
            ? record.startEnd.start + ' — ' + record.startEnd.end : '未登记',
          sourceUrl: safeGitHubUrl(record.comment.html_url),
          commits: record.commits.map(sha => ({
            sha, href: 'https://github.com/' + target + '/commit/' + sha,
          })),
        })),
        emptyText: completePages
          ? '暂无劳动记录。'
          : '已读取的评论中尚无有效劳动记录；仍有评论可能未取得。',
        invalidCount: summary.invalidCandidates.length,
      },
    } : null,
    form: { draft:activeScope.current===scope?draft:'', quote:activeScope.current===scope?quote:null, commentLength: commentBody.length, refreshing: state.refreshing,
      labour:activeScope.current===scope?labour:initialLabour, pending: Boolean(pendingKind), pendingKind,
      notices:activeScope.current===scope?notices:{comment:null,labour:null}, permission, unknownKinds:activeScope.current===scope?unknownKinds:[] },
  }

  function retryRead(){
    if(writeInFlight.current||state.refreshing)return
    setState(previous=>({...previous,refreshing:true}))
    if(accessReason||state.error){setAuth({key:routeKey,status:'checking',message:''});setAuthRevision(n=>n+1)}
    setReload(n=>n+1)
  }
  function acknowledgeWrite(kind:FormKind){
    const ledger=checkScope(kind)
    if(!ledger||!canWrite||pendingKind||writeInFlight.current||activeScope.current!==scope)return
    if(!window.confirm('已在 GitHub 核查当前操作结果，确认允许再次提交？'))return
    try{clearWriteCheck(ledger)}catch{setStorageError(WRITE_CHECK_ERROR);return}
    const saved=transactions.current.get(scope)
    if(saved)transactions.current.set(scope,{unknown:saved.unknown.filter(k=>k!==kind),notices:{...saved.notices,[kind]:undefined}})
    setUnknownKinds(previous=>previous.filter(k=>k!==kind));setNotices(previous=>({...previous,[kind]:null}))
    retryRead()
  }
  const actions: IssueDetailViewActions = {
    onConfirmUnknown:acknowledgeWrite,
    onRetry: retryRead,
    onRefresh: retryRead,
    onLoadMore: () => { void loadMore() },
    onCommentChange: value => setDraft(value),
    onQuoteComment: id => {
      if (!canWrite || !issue || !owner || !repo) return
      const item = summary.discussion.find(comment => comment.id === id)
      if (!item) return
      const selected = createQuoteReply(item, owner, repo, numberValue)
      if (selected) setQuote(selected)
    },
    onCancelQuote: () => setQuote(null),
    onLabourChange: (field: LabourField, value: string) => {
      setLabour(previous=>({...previous,[field]:value}))
    },
    onSubmitComment: () => { if (draft.trim()) void submit(commentBody, 'comment') },
    onSubmitLabour: submitLabour,
  }
  const accessNotice=accessReason&&owner&&repo?<RepoAccessNotice owner={owner} repo={repo}
    reason={accessReason} onRetry={retryRead} retryDisabled={Boolean(pendingKind)||state.refreshing}/>:
    owner&&repo&&(readOnly||readUncertain)&&issue?<RepositoryReadNotice owner={owner} repo={repo} access={readOnly?'unconfirmed':'unknown'} onRetry={retryRead} retryDisabled={Boolean(pendingKind)||state.refreshing} compact={completePages&&!model.form.draft&&!model.form.quote&&!model.form.labour.work&&!model.form.labour.outcome&&!model.form.labour.commits&&!model.form.labour.start&&!model.form.labour.end&&model.form.labour.hours==='0.5'}/>:null
  if(!gateReady)return null
  const homePath=resourcePath(owner||'',repo||'')
  if(initialRead&&!wasReady.current&&state.key===routeKey&&state.error?.status===409&&state.error.state==='project_unavailable'&&homePath)return <Navigate to={homePath} replace/>
  return <IssueDetailView key={routeKey} model={model} actions={actions} accessNotice={accessNotice}
    accessBlocked={Boolean(accessReason)} paginationBlocked={Boolean(accessReason||state.error)}/>
}
