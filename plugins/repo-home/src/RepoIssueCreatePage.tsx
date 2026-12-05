import {readFailureText,writeFailureText} from '../../shared/src/rate-limit-copy'
import {useProjectReady,useProjectInstalled} from './ProjectGate'
import {channelApi,type ChannelApi} from '../../channel/src/service'
import { verifiedParticipation } from '../../github-access/src/useRepositoryParticipation'
import { loginHref,appSessionMessage } from '../../github-access/src/access'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import RepoAccessNotice from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {mediaProblem} from '../../shared/src/floor-media.mjs'
import {FloorMediaInput} from '../../shared/src/FloorMediaInput'
import { repoIssuesApi, trustedCreatedIssueUrl, type Repo, type RepoIssuesApi,type ChannelCreateContext } from '../../repo-issues/src/api'
import { parseGitHubRepositoryUrl, channelCreateSearch, resourcePath } from '../../repo-issues/src/target.mjs'
import { useLocation, useNavigate } from 'react-router'
import { publicationChannelMessage, type PublicationReceipt } from '../../repo-issues/src/publication-receipt'
import { requestStatus,requestState } from '../../shared/src/browser-http'
import { subscribeSessionChanged,emitSessionRefresh,recheckSessionAfterRejection } from '../../shared/src/session-change'
import {beginWriteCheck,clearWriteCheck,putWriteCheck,readWriteCheck,type WriteCheck,type WriteCheckScope} from '../../shared/src/write-check'
import { useWriteGate } from '../../shared/src/useWriteGate'
import styles from './RepoIssueCreatePage.module.css'

type ScopedIssueApi = Pick<RepoIssuesApi, 'getAppSession' | 'verify' | 'createIssue'>
type Status = 'checking' | 'anonymous' | 'ready' | 'error'

export { trustedCreatedIssueUrl } from '../../repo-issues/src/api'

/** Repo ownership is fixed by the route; no global Issue creator or Installation enumeration. */
export default function RepoIssueCreatePage({ owner, repo, api = repoIssuesApi,fixture=false,channelsApi=channelApi }: {
  owner: string; repo: string; api?: ScopedIssueApi; fixture?:boolean;channelsApi?:ChannelApi
}) {
  const target = useMemo(() => parseGitHubRepositoryUrl(
    'https://github.com/' + owner + '/' + repo), [owner, repo])
  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const {search}=useLocation()
  const navigate=useNavigate()
  const channel=channelCreateSearch(search)
  const projectReady=useProjectReady(),projectInstalled=useProjectInstalled()
  const legacyKey='labourchain:issue-create:v1:'+owner.toLowerCase()+'/'+repo.toLowerCase()+(channel?':'+channel:'')
  const storageKey=(actor:number)=>'labourchain:issue-create:v2:'+JSON.stringify([fixture?'fixture':'live',actor,owner.toLowerCase(),repo.toLowerCase(),channel||null])
  const login = loginHref(base + '/issues/new' + (channel?search:''))
  const [revision, setRevision] = useState(0)
  const {reason:accessReason,report}=useRepoAccess(owner+'/'+repo+'/'+revision)
  const [status, setStatus] = useState<Status>('checking')
  const [channelContext,setChannelContext]=useState<ChannelCreateContext|null>(null)
  const [activeIssue,setActiveIssue]=useState<number|null>(null)
  const [verified, setVerified] = useState<Repo | null>(null)
  const [message, setMessage] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const draftRef=useRef({title:'',description:''})
  const [storageWarning, setStorageWarning] = useState('')
  const [unsavedDraft, setUnsavedDraft] = useState(false)
  const unsavedDraftRef=useRef(false)
  const draftClearFailedRef=useRef(false)
  const actorKey=useRef<string|null>(null)
  const memory=useRef(new Map<string,{title:string;description:string;warning:string;unsaved:boolean;clearFailed:boolean;receipt:PublicationReceipt|null}>())
  const [legacyExists,setLegacyExists]=useState(false)
  useEffect(()=>{try{setLegacyExists(window.localStorage.getItem(legacyKey)!==null)}catch{}},[legacyKey])
  function discardLegacy(){
    if(!window.confirm('确认删除此目标的旧无归属本机草稿？此操作不可恢复。'))return
    try{window.localStorage.removeItem(legacyKey);setLegacyExists(false)}catch{setStorageWarning('无法删除旧本机草稿。')}
  }
  function restoreDraft(actor:number){
    const key=storageKey(actor);actorKey.current=key
    const cached=memory.current.get(key)
    let value={title:'',description:''},warning='',unsaved=false,clearFailed=false
    if(cached){value={title:cached.title,description:cached.description};warning=cached.warning;unsaved=cached.unsaved;clearFailed=cached.clearFailed;setCreated(cached.receipt)}
    else try{
      const raw=window.localStorage.getItem(key)
      if(raw){const saved=JSON.parse(raw);value={title:typeof saved?.title==='string'?saved.title.slice(0,256):'',description:typeof saved?.description==='string'?saved.description.slice(0,20000):''}}
    }catch{warning='无法读取本机草稿。'}
    draftRef.current=value;setTitle(value.title);setDescription(value.description);setStorageWarning(warning)
    unsavedDraftRef.current=unsaved;setUnsavedDraft(unsaved);draftClearFailedRef.current=clearFailed
  }
  function updateDraft(nextTitle:string,nextDescription:string){
    const key=actorKey.current
    if(!key)return
    const value={title:nextTitle,description:nextDescription}
    draftRef.current=value
    setTitle(nextTitle);setDescription(nextDescription)
    try{
      if(nextTitle||nextDescription)window.localStorage.setItem(key,JSON.stringify(value))
      else window.localStorage.removeItem(key)
      setStorageWarning('')
      setUnsavedDraft(false);unsavedDraftRef.current=false
      draftClearFailedRef.current=false
    }catch{
      if(!nextTitle&&!nextDescription)draftClearFailedRef.current=true
      setUnsavedDraft(Boolean(nextTitle||nextDescription));unsavedDraftRef.current=Boolean(nextTitle||nextDescription)
      setStorageWarning(nextTitle||nextDescription ? '无法保存本机草稿，请在离开前复制内容。' : '无法清除本机草稿，旧内容可能仍会恢复。')
    }
  }
  const { gate, pending, unknown } = useWriteGate()
  const [unknownMessage, setUnknownMessage] = useState('')
  const [created, setCreated] = useState<PublicationReceipt | null>(null)
  const ledgerScope=useRef<WriteCheckScope|null>(null)
  const [ledger,setLedger]=useState<WriteCheck|null>(null)
  const live=useRef({storageWarning,created});live.current={storageWarning,created}
  function hideActor(){
    const key=actorKey.current
    if(key)memory.current.set(key,{...draftRef.current,warning:live.current.storageWarning,unsaved:unsavedDraftRef.current,clearFailed:draftClearFailedRef.current,receipt:live.current.created})
    actorKey.current=null;draftRef.current={title:'',description:''};setTitle('');setDescription('');setStorageWarning('');setUnsavedDraft(false);unsavedDraftRef.current=false;draftClearFailedRef.current=false;setUnknownMessage('');setCreated(null);setLedger(null)
  }
  const authorizationReady = useRef<string|null>(null)
  const permissionScope=JSON.stringify([owner,repo,channel,revision])
  const currentPermissionScope=useRef(permissionScope)
  currentPermissionScope.current=permissionScope
  const [verifiedScope,setVerifiedScope]=useState<string|null>(null)
  const permissionRead = useRef<AbortController | null>(null)
  useEffect(() => subscribeSessionChanged(() => {
    hideActor()
    authorizationReady.current = null
    ledgerScope.current=null;setLedger(null);setCreated(null);setChannelContext(null);setActiveIssue(null)
    permissionRead.current?.abort()
    gate.invalidate()
    setVerified(null); setStatus('checking')
    setRevision(n => n + 1)
  }), [gate])
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const failureRef=useRef<HTMLParagraphElement>(null)
  useEffect(()=>{if(status==='ready'&&message&&!unknown&&!created)failureRef.current?.focus()},[status,message,unknown,created])

  useEffect(() => {
    const controller = new AbortController()
    permissionRead.current = controller
    hideActor();gate.invalidate()
    authorizationReady.current = null
    ledgerScope.current=null;setLedger(null);setCreated(null);setChannelContext(null);setActiveIssue(null)
    setVerified(null); setStatus('checking'); setMessage('')
    if(!projectReady)return()=>controller.abort()
    if (!target) {
      setStatus('error'); setMessage('仓库地址无效')
      return () => controller.abort()
    }
    void (async()=>{
      const app=await api.getAppSession(controller.signal)
      if(controller.signal.aborted)return
      if(!app.authenticated){setStatus('anonymous');return}
      if(app.installation!=='installed'||app.actor===null||!projectInstalled){
        setStatus('error');setMessage(app.installation!=='installed'||app.actor===null?appSessionMessage(app):'目标仓库尚未确认授权，请联系项目管理者或重新读取。')
        if(app.actor!==null&&channel!==null){const scope:WriteCheckScope={actor:app.actor,owner,repo,kind:channel?'channel-create':'issue-create',...(channel?{channel}:{}),fixture};ledgerScope.current=scope;setLedger(readWriteCheck(scope))}
        return
      }
      if(channel===null)throw Error('频道参数无效')
      const evidence=await api.verify(target.owner,target.name,controller.signal,app.actor)
      if(controller.signal.aborted||currentPermissionScope.current!==permissionScope)return
      if(evidence.user.id!==app.actor||!verifiedParticipation(evidence,target.owner,target.name,Boolean(channel)))throw Error(channel?'仅项目管理员可以创建频道。':'当前账号未取得此仓库互动权限。')
      const scope:WriteCheckScope={actor:evidence.user.id,owner,repo,kind:channel?'channel-create':'issue-create',...(channel?{channel}:{}),fixture}
      restoreDraft(evidence.user.id)
      const existing=readWriteCheck(scope)
      ledgerScope.current=scope;setLedger(existing)
      if(existing?.state!=='pending'){gate.unlock();setUnknownMessage('')}
      if(channel&&existing?.state!=='pending'){
        const snapshot=await channelsApi.getChannels(owner,repo,controller.signal)
        if(controller.signal.aborted||currentPermissionScope.current!==permissionScope)return
        if(snapshot.state!=='ready'||snapshot.repositoryAccess!=='installed'||!snapshot.headSha||!snapshot.fileSha||! /^[a-f0-9]{40}$/i.test(snapshot.headSha)||! /^[a-f0-9]{40}$/i.test(snapshot.fileSha))throw Error('频道设置尚未确认')
        const selected=snapshot.channels.find(item=>item.label===channel)
        if(!selected||selected.labelReady!==true)throw Error('请先完成频道设置')
        if(selected.issue){setActiveIssue(selected.issue.number);setStatus('ready');setVerifiedScope(permissionScope);return}
        setChannelContext({actorId:evidence.user.id,branch:snapshot.branch,expectedHeadSha:snapshot.headSha,expectedFileSha:snapshot.fileSha})
      }
      authorizationReady.current=permissionScope
      setVerifiedScope(permissionScope)
      setVerified(target);setStatus('ready')
    })().catch(error => {
      if (!controller.signal.aborted) {
        setStatus('error')
        if(!report(error))setMessage(readFailureText(error,'仓库或权限核验失败'))
      }
    })
    return () => controller.abort()
  }, [api, target, revision, report, channel, permissionScope,fixture,owner,repo,channelsApi,gate,projectReady,projectInstalled])

  useEffect(() => {
    if (created || unknown) resultHeading.current?.focus()
  }, [created, unknown])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submittedTitle = title
    const name = channel?channel.slice(8):submittedTitle.trim()
    const body = description
    if (!projectReady || !projectInstalled || !verified || status !== 'ready' || authorizationReady.current!==permissionScope || currentPermissionScope.current!==permissionScope || verifiedScope!==permissionScope || pending ||
        created || unknown || activeIssue || (channel&&!channelContext) || ledger?.state==='pending' || !ledgerScope.current || channel===null || (channel&&!body.trim()) || !name || name.length > 256 || description.length > 20000 || mediaProblem(body,'issue-floor') ||
        !window.confirm('确认以你的 GitHub 身份在 ' + verified.full_name + ' 公开发起这条讨论'+(channel?'并关联 '+channel:'')+'？')) return
    const controller = gate.begin()
    if (!controller) return
    const scope=ledgerScope.current
    if(!scope){gate.finish(controller);return}
    setMessage('')
    try {beginWriteCheck(scope);setLedger({state:'pending'})}catch(e){gate.finish(controller);setMessage(e instanceof Error?e.message:'无法保存核查记录');return}
    try {
      const result = await api.createIssue(verified, name, body, controller.signal, channel||undefined,channelContext??{actorId:scope.actor})
      if (!gate.isCurrent(controller)) return
      const url = trustedCreatedIssueUrl(result.html_url, result.number, verified)
      if (!url) {
        gate.markUnknown(controller)
        setUnknownMessage('GitHub 返回的发布链接无法确认；请先在目标仓库核实 Issue，禁止直接重试。')
        return
      }
      const confirmed=!channel||result.channelState==='associated'
      const next:WriteCheck={state:confirmed?'confirmed':'pending',source:url,issueNumber:result.number}
      let recorded=true
      try{putWriteCheck(scope,next);setLedger(next)}catch{recorded=false;gate.markUnknown(controller);setUnknownMessage('已返回创建结果，但未能保存核查记录。请先在 GitHub 核查。')}
      if(confirmed&&recorded&&draftRef.current.title===submittedTitle&&draftRef.current.description===body){
        try{window.localStorage.removeItem(storageKey(scope.actor));draftClearFailedRef.current=false;setStorageWarning('')}
        catch{draftClearFailedRef.current=true;setStorageWarning('已发布，但无法清除本机草稿，旧内容可能仍会恢复。')}
        draftRef.current={title:'',description:''}
        setUnsavedDraft(false);unsavedDraftRef.current=false
        setTitle('');setDescription('')
      }
      const receipt:PublicationReceipt={number:result.number,url,draftClearFailed:draftClearFailedRef.current,
        ...(channel?{channel,channelState:result.channelState??'unconfirmed'}:{})}
      setCreated(receipt)
      // Do not discard newer in-memory input when browser storage is unavailable.
      // In that exceptional case the existing copyable draft and result link remain.
      const destination=resourcePath(verified.owner,verified.name,'issue',result.number)
      if(confirmed&&recorded&&destination&&!unsavedDraftRef.current&&!draftClearFailedRef.current){
        try{void navigate(destination,{replace:true,state:{publicationReceipt:receipt}})}
        catch{/* the confirmed result and its safe link remain available */}
      }
    } catch (error) {
      if (gate.isCurrent(controller)) {
        const detail = writeFailureText(error,'发起讨论',!(error instanceof Error&&'outcomeUnknown' in error&&error.outcomeUnknown===false),'发起讨论失败')
        if (!(error instanceof Error&&'outcomeUnknown' in error&&error.outcomeUnknown===false)) {
          gate.markUnknown(controller)
          setUnknownMessage(detail)
        } else {
          try{clearWriteCheck(scope);setLedger(null)}catch{gate.markUnknown(controller);setUnknownMessage('无法清除核查记录，请先在 GitHub 核查。')}
          setMessage(detail)
          if(channel&&error instanceof Error&&'activeIssue' in error&&typeof error.activeIssue==='number'&&Number.isSafeInteger(error.activeIssue)&&error.activeIssue>0)setActiveIssue(error.activeIssue)
          if(channel){setChannelContext(null);authorizationReady.current=null}
          if(requestState(error).startsWith('account_installation_')){recheckSessionAfterRejection(error)}
          else if([401,403].includes(requestStatus(error))){
            hideActor();ledgerScope.current=null
            authorizationReady.current=null;setVerified(null);setVerifiedScope(null)
            setStatus(requestStatus(error)===401?'anonymous':'error');report(error)
          }
        }
      }
    } finally { gate.finish(controller) }
  }

  function release(){
    if(pending||!ledgerScope.current||authorizationReady.current!==permissionScope||!window.confirm('已在 GitHub 核查实际结果，确认仅解除本地核查锁？'))return
    try{clearWriteCheck(ledgerScope.current);gate.unlock();setLedger(null);setCreated(null);setUnknownMessage('');setMessage('');setRevision(n=>n+1)}catch(e){setUnknownMessage(e instanceof Error?e.message:'核查锁无法解除')}
  }
  const actorVisible=Boolean(actorKey.current||ledgerScope.current)&&projectReady
  const canEdit = projectInstalled&&Boolean(actorKey.current)&&actorVisible && status === 'ready' && verifiedScope===permissionScope && verified && !created && !unknown && !activeIssue && (!channel||channelContext!==null) && (ledger?.state!=='pending'||pending) && channel!==null

  if(!projectReady)return null
  return <section className={styles.page}>
    <nav aria-label="面包屑"><Link to={base}>项目主页</Link> / 发起讨论</nav>
    <h1>{channel?'新建频道':'发起讨论'}</h1>
    <p>发布到 <strong>{owner}/{repo}</strong>。</p>
    {channel && <p>关联频道：<strong>{channel.slice(8)}</strong>。请填写频道说明，确认后创建首条讨论。</p>}
    {channel===null && <p role="alert">频道参数无效，请返回<Link to={base+'/channels'}>项目频道</Link>重新选择。</p>}
    {activeIssue&&<p role="status">此频道已有当前讨论。 <Link to={base+'/issues/'+activeIssue}>打开原频道</Link></p>}
    {channel&&status==='ready'&&!channelContext&&!activeIssue&&ledger?.state!=='pending'&&!unknown&&<section>{message&&<p role="alert">{message}</p>}<button onClick={()=>setRevision(n=>n+1)}>重新核验频道</button></section>}
    {legacyExists&&<details><summary>旧本机草稿数据</summary><p>旧草稿没有账号归属，无法恢复或显示正文。原数据仍保留。</p><button type="button" onClick={discardLegacy}>删除旧本机草稿</button></details>}
    {storageWarning && <p role="status">{storageWarning}</p>}
    {status === 'checking' && <p role="status">正在检查发布权限…</p>}
    {accessReason&&<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={()=>setRevision(n=>n+1)}/>}
    {status === 'error' && !accessReason && <p role="alert">{message}
      <button type="button" onClick={emitSessionRefresh}>重新核验</button></p>}
    {status === 'anonymous' && <p>{message&&<span role="alert">{message}。 </span>}登录 GitHub 后发起讨论。
      <a href={login}>登录 GitHub</a></p>}
    {actorVisible&&(unknown||ledger?.state==='pending'&&!pending) && <section className={styles.warning} role="alert">
      <h2 ref={resultHeading} tabIndex={-1}>发布结果尚未确认</h2>
      <p>{unknownMessage || '会话已变化，GitHub 可能已接收发布请求。请先核查，禁止直接重复提交。'}</p>
      {target && <a href={target.url + '/issues'} target="_blank" rel="noopener noreferrer">
        查看发布记录</a>}
      {ledger?.source&&<a href={ledger.source} target="_blank" rel="noreferrer">查看已确认创建的讨论</a>}
      {status==='ready'&&verifiedScope===permissionScope&&<button type="button" disabled={pending} onClick={release}>已检查，允许再次发布</button>}
    </section>}
    {actorVisible&&!created&&ledger?.state==='confirmed'&&ledger.source&&<p role="status"><a href={ledger.source} target="_blank" rel="noreferrer">查看已确认创建的讨论</a></p>}
    {actorVisible&&created && <section className={styles.success} role="status" aria-live="polite">
      <h2 ref={resultHeading} tabIndex={-1}>讨论已发布 · #{created.number}</h2>

      {created.channel && <p>{publicationChannelMessage(created)}</p>}
      <div className={styles.actions}>
        <Link className={styles.primaryResult} to={base + '/issues/' + created.number} replace state={{publicationReceipt:created}}>查看讨论</Link>
        <a href={created.url} target="_blank" rel="noopener noreferrer">在 GitHub 查看（新标签）</a>
      </div>
    </section>}
    {actorVisible&&!canEdit && (unsavedDraft||ledger?.state==='pending'||unknown||(!created&&(status==='error'||status==='anonymous'))) && (title || description) &&
      <section className={styles.form} aria-labelledby="unsaved-issue-heading">
        <h2 id="unsaved-issue-heading">{unsavedDraft?'未保存的本机草稿':'保留的本机草稿'}</h2>
        <p>当前无法编辑或提交，请在离开页面前选择并复制需要保留的内容。</p>
        <label htmlFor="unsaved-issue-title">标题
          <input id="unsaved-issue-title" readOnly value={title} />
        </label>
        <label htmlFor="unsaved-issue-body">正文
          <textarea id="unsaved-issue-body" rows={8} readOnly value={description} />
        </label>
      </section>}
    {canEdit &&
      <form className={styles.form} onSubmit={event => { void submit(event) }}>
        {message&&<p ref={failureRef} tabIndex={-1} role="alert">发布失败：{message}。内容已保留，请检查后重试。</p>}
        <label htmlFor="create-issue-title">标题
          <input id="create-issue-title" required maxLength={256} readOnly={Boolean(channel)} value={channel?channel.slice(8):title}
            onChange={event => updateDraft(event.target.value,description)} />
        </label>
        <label htmlFor="create-issue-body">正文
          <textarea id="create-issue-body" rows={8} maxLength={20000} required={Boolean(channel)} value={description}
            onChange={event => updateDraft(title,event.target.value)} />
        </label>
        <FloorMediaInput body={description} onChange={next=>updateDraft(title,next)} context="issue-floor" imageHelp={!!channel} disabled={pending}/>
        {mediaProblem(description,'issue-floor')&&<p role="alert">{mediaProblem(description,'issue-floor')}</p>}
        <div className={styles.actions}>
          <button type="submit" disabled={pending || !!mediaProblem(description,'issue-floor') || (channel?!description.trim():!title.trim())}>
            {pending ? '正在发布…' : '确认发布'}
          </button>
          <Link to={base}>返回项目</Link>
        </div>
    
      </form>}
  </section>
}
