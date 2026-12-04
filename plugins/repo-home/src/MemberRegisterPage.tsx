import {useProjectReady,useProjectInstalled} from './ProjectGate'
import { loginHref } from '../../github-access/src/access'
import { RepositoryLink as Link } from '../../repo-issues/src/RepositoryLink'
import RepoAccessNotice from '../../github-access/src/RepoAccessNotice'
import { useRepoAccess } from '../../github-access/src/useRepoAccess'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { safeHttps, validLogin, validateMemberInput } from './domain.mjs'
import {safeConfiguredImageUrl} from '../../shared/src/image-url.mjs'
import {ExternalIcon,PlusIcon,SettingsActionIcon} from '../../shared/src/Presentation'
import { repoHomeStatus, type MemberCapability, type MemberSubmitResult,
  type RepoHomeApi } from './service'
import styles from './RepoHome.module.css'
import {ProblemNotice,problemDetails,readProblem,writeProblem,type Problem} from '../../shared/src/RequestProblem'
import {writePermissionDenied,requestStatus} from '../../shared/src/browser-http'
import {useVentureWrites} from '../../shared/src/useVentureWrites'
import {definitiveVentureRejection,type RepoConfigApi} from '../../repo-config/src/service'
const memberKinds=['venture-member','venture-config','venture-init'] as const
type Fields = { name: string; githubUsername: string; role: string; bio: string; avatarUrl: string;
  links: Array<{ label: string; url: string }> }
const initial = (): Fields => ({ name: '', githubUsername: '', role: '', bio: '', avatarUrl: '',
  links: [] })
type FieldKey = keyof Omit<Fields, 'links'> | `links.${number}.label` | `links.${number}.url`
type FieldErrors = Partial<Record<FieldKey, string>>

/** Trust only the current repository's GitHub PR/Commit link before presenting the primary CTA. */
export function trustedMemberResultUrl(
  result: MemberSubmitResult, owner: string, repo: string,
): string | null {
  try {
    const url = new URL(result.url)
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' ||
        url.username || url.password || url.search || url.hash || url.port) return null
    const parts = url.pathname.split('/')
    if (parts.length !== 5 || parts[0] !== '' ||
        parts[1].toLowerCase() !== owner.toLowerCase() ||
        parts[2].toLowerCase() !== repo.toLowerCase()) return null
    if(!/^[a-f\d]{40}$/i.test(result.sha))return null
    if (result.status === 'pending_pr') {
      if (parts[3] !== 'pull' || !/^[1-9]\d*$/.test(parts[4])) return null
    } else if (parts[3] !== 'commit' || parts[4].toLowerCase()!==result.sha.toLowerCase()) return null
    return url.toString()
  } catch { return null }
}



/** @summary Map existing domain field constraints to actionable form errors without weakening API validation. */
export function validateVisibleFields(fields: Fields): FieldErrors {
  const errors: FieldErrors = {}
  const name = fields.name.trim()
  if (!name || name.length > 60) errors.name = '请输入 1–60 字符的姓名。'
  if (fields.githubUsername.trim() && !validLogin(fields.githubUsername.trim())) {
    errors.githubUsername = 'GitHub 用户名不符合 1–39 字符格式。'
  }
  if (fields.role.trim().length > 40) errors.role = '项目角色不能超过 40 字符。'
  if (fields.bio.trim().length > 280) errors.bio = '个人介绍不能超过 280 字符。'
  if (fields.avatarUrl.trim() && !safeHttps(fields.avatarUrl.trim())) {
    errors.avatarUrl = '头像需要有效的 HTTPS URL。'
  }
  for (const [index, link] of fields.links.entries()) {
    const label = link.label.trim(), url = link.url.trim()
    if (!label && !url) continue
    if (!label || label.length > 24) {
      errors[`links.${index}.label`] = '链接名称需填写 1–24 字符。'
    }
    if (!safeHttps(url)) errors[`links.${index}.url`] = '请输入有效的 HTTPS URL。'
  }
  return errors
}
/** @summary Preserve a member draft while verifying the OAuth operator and Bot delivery mode. */
export default function MemberRegisterPage({ api,configApi,fixture=false }: { api: RepoHomeApi;configApi:RepoConfigApi;fixture?:boolean }) {
  const projectReady=useProjectReady(),projectInstalled=useProjectInstalled()
  const { owner = '', repo = '' } = useParams<'owner' | 'repo'>()
  const base = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const login = loginHref(base + '/members/register')
  const [fields, setFields] = useState<Fields>(initial)
  const [previewUrl,setPreviewUrl]=useState<string|null>(null),[failedPreview,setFailedPreview]=useState<string|null>(null)
  const addLinkButton=useRef<HTMLButtonElement>(null),newLinkFocus=useRef<number|null>(null),returnLinkFocus=useRef(false)
  const [capability, setCapability] = useState<MemberCapability | null>(null)
  const [authStatus, setAuthStatus] = useState<number | null>(null)
  const [error, setErrorText] = useState(''),[problem,setProblem]=useState<Problem|null>(null)
  function setError(value:string){setErrorText(value);setProblem(null)}
  const [submitAttempted, setSubmitAttempted] = useState(false)
  // After the first submit, diagnostics follow current field values.
  const fieldErrors: FieldErrors = submitAttempted ? validateVisibleFields(fields) : {}
  const fieldRefs = useRef<Partial<Record<FieldKey, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  useEffect(()=>{if(returnLinkFocus.current){returnLinkFocus.current=false;addLinkButton.current?.focus()}else if(newLinkFocus.current!==null){fieldRefs.current[`links.${newLinkFocus.current}.label`]?.focus();newLinkFocus.current=null}},[fields.links.length])
  const [result, setResult] = useState<MemberSubmitResult | null>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const [revision, setRevision] = useState(0)
  const {reason:accessReason,report}=useRepoAccess(owner+'/'+repo+'/'+revision)
  useEffect(() => { if (result) resultHeading.current?.focus() }, [result])
  const liveFields=useRef(fields);liveFields.current=fields
  const savedFields=useRef<{actor:number;fields:Fields}|null>(null)
  const capAbort=useRef<AbortController|null>(null)
  const writes=useVentureWrites(configApi.getAppSession,owner,repo,memberKinds,fixture,actor=>{
    if(actor)savedFields.current={actor,fields:liveFields.current}
    capAbort.current?.abort();setFields(initial());setPreviewUrl(null);setFailedPreview(null);newLinkFocus.current=null;returnLinkFocus.current=false;setSubmitAttempted(false);setResult(null);setCapability(null);setError('')
  })
  const record=writes.records['venture-member'],pending=writes.pending
  const writeOutcomeUnknown=record?.state==='pending'||record?.state==='pending_pr'
  const relatedLocked=(['venture-config','venture-init'] as const).some(kind=>!!writes.records[kind]&&writes.records[kind]?.state!=='confirmed')
  const branch=capability?.branch??''
  useEffect(()=>{
    if(writes.checking)return
    if(writes.canUseApp&&savedFields.current?.actor===writes.actor)setFields(savedFields.current.fields)
    savedFields.current=null
    const controller=new AbortController();capAbort.current=controller
    setCapability(null);setAuthStatus(null)
    if(!projectReady)return()=>controller.abort()
    if(!writes.canUseApp){setAuthStatus(writes.authenticated?403:401);if(writes.authenticated)setError(writes.sessionMessage);return()=>controller.abort()}
    if(!projectInstalled){setAuthStatus(403);setError('目标仓库尚未确认授权，请联系项目管理者或重新读取。');return()=>controller.abort()}
    void api.getCapability(owner,repo,'',controller.signal,writes.actor??undefined).then(value=>{
      if(controller.signal.aborted)return
      if(value.user.id!==writes.actor||!value.branch){setAuthStatus(403);setError('成员写入身份或默认分支无法核验，已拒绝提交');return}
      setCapability(value)
    }).catch(e=>{if(!controller.signal.aborted){setAuthStatus(repoHomeStatus(e));if(!report(e)){setErrorText(e instanceof Error?e.message:'权限验证失败');setProblem(readProblem('确认成员登记权限',problemDetails(e)))}}})
    return()=>controller.abort()
  },[api,owner,repo,revision,report,writes.actor,writes.checking,writes.canUseApp,writes.sessionMessage,writes.revision,projectReady,projectInstalled])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!projectReady || !projectInstalled || !capability || !writes.ready || capability.user.id!==writes.actor || pending || result?.status === 'pending_pr' || writeOutcomeUnknown||relatedLocked) return
    setSubmitAttempted(true)
    const first = Object.keys(validateVisibleFields(fields))[0] as FieldKey | undefined
    if (first) {
      setError('')
      const field = fieldRefs.current[first]
      field?.focus()
      return
    }
    setSubmitAttempted(false)
    let member
    try { member = validateMemberInput(fields) }
    catch (e) { setError(e instanceof Error ? e.message : '资料无效'); return }
    if(!window.confirm('确认提交成员资料？资料将公开展示。'))return
    const job=writes.begin('venture-member');if(!job)return
    setError('');setResult(null)
    try{
      const saved=await api.register(owner,repo,branch,member,job.controller.signal,capability.user.id,capability.user.login)
      if(!writes.isCurrent(job))return
      const url=trustedMemberResultUrl(saved,owner,repo)
      if(!url||saved.requestedBy.toLowerCase()!==capability.user.login.toLowerCase())throw Error('成员提交结果来源或操作者未知，请核查 GitHub')
      writes.persist(job,{state:saved.status==='pending_pr'?'pending_pr':'confirmed',source:url})
      setResult(saved)
    }catch(e){
      if(writes.isCurrent(job)){
        if(definitiveVentureRejection(e))writes.clear('venture-member',job)
        setErrorText(e instanceof Error?e.message:'提交结果未知，请核查 GitHub');setProblem(writeProblem('提交成员资料',problemDetails(e),!definitiveVentureRejection(e)))
        setCapability(null)
        setAuthStatus(requestStatus(e))
        if(writePermissionDenied(e))report(e)
      }
    }finally{writes.finish(job)}
  }
  function unlockUnknownWrite(){
    if(pending||!writeOutcomeUnknown||!window.confirm('确认已核查 GitHub 的 Venture 文件及维护 PR，允许手动再次提交？'))return
    if(writes.clear('venture-member')){setResult(null);setError('');writes.refresh()}
  }
  function change(key: keyof Omit<Fields, 'links'>, value: string) {
    setFields(previous => ({ ...previous, [key]: value }))
  }
  function changeLink(index: number, key: 'label' | 'url', value: string) {
    setFields(previous => ({ ...previous, links: previous.links.map((entry, i) =>
      i === index ? { ...entry, [key]: value } : entry) }))
  }
  const avatarCandidate=fields.avatarUrl.trim()
  const previewCandidate=safeHttps(avatarCandidate)?safeConfiguredImageUrl(avatarCandidate):null
  const displayedAvatar=previewUrl===previewCandidate&&failedPreview!==previewUrl?previewUrl:null
  function addLink(){
    if(fields.links.length>=3)return
    newLinkFocus.current=fields.links.length
    setFields(previous=>previous.links.length>=3?previous:{...previous,links:[...previous.links,{label:'',url:''}]})
  }
  function removeLink(index:number){
    returnLinkFocus.current=true
    setFields(previous=>({...previous,links:previous.links.filter((_,i)=>i!==index)}))
  }
  const resultUrl = result ? trustedMemberResultUrl(result, owner, repo) : null
  if(!projectReady)return null
  return <section className={[styles.page, styles.registerPage].join(' ')}>
    <nav className={styles.registerBreadcrumb} aria-label="成员登记导航">
      <Link to={base}>项目</Link><span aria-hidden="true">/</span><Link to={base + '/members'}>团队成员</Link>
    </nav>
    <header className={styles.registerHeader}>
      <h1>添加成员</h1>
      <p>填写成员的公开资料，姓名为必填项。</p>
      
    </header>
    {result && <section className={styles.submitResult} role="status" aria-live="polite">
      <h2 ref={resultHeading} tabIndex={-1}>
        {result.status === 'pending_pr' ? '等待管理员审核' : '成员资料已提交'}
      </h2>
      <p>{result.status === 'pending_pr'
        ? '管理员审核并合并后，成员资料生效。'
        : '返回成员列表查看已提交的资料。'}</p>
      <div className={styles.resultActions}>
        {result.status!=='pending_pr'&&<Link className={styles.resultPrimary} to={base + '/members'}>查看成员列表</Link>}
        {resultUrl ? <a className={result.status==='pending_pr'?styles.resultPrimary:undefined} href={resultUrl}
          target="_blank" rel="noopener noreferrer">
          查看修改记录
        </a> : <p role="alert">提交已返回结果，但 GitHub 来源链接未通过校验。请自行核查仓库中的记录，勿重复提交。</p>}
        {result.status==='pending_pr'&&<Link to={base + '/members'}>查看成员列表</Link>}
      </div>
    </section>}
    {authStatus === null && !capability && <p role="status">正在验证操作者和仓库写权限…</p>}
    {accessReason&&<RepoAccessNotice owner={owner} repo={repo} reason={accessReason} onRetry={()=>setRevision(n=>n+1)}/>}
    {error && !accessReason && (problem?<ProblemNotice problem={problem}/>:<p role="alert">{error}</p>)}
    {writes.error&&<ProblemNotice problem={{summary:'暂时无法确认账号或核查记录，不能提交。',diagnostic:writes.error}}/>}
    {record?.source&&<p><a href={record.source} target="_blank" rel="noopener noreferrer">上次成员提交来源</a></p>}
    {relatedLocked&&<p role="status">同一配置文件还有待核查的提交。请先到项目设置核查原操作。</p>}
    {writeOutcomeUnknown && <div role="alert">
      <p>{record?.state==='pending_pr'?'维护 PR 已确认，等待合并后生效。请核查原 PR，禁止重复提交。':'提交结果未知，GitHub 可能已经接收请求。请先核查成员文件和维护 PR，禁止直接重复提交。'}</p>
      <button type="button" onClick={unlockUnknownWrite} disabled={pending}>
        我已核查 GitHub，解除提交锁定并重验权限
      </button>
    </div>}
    {submitAttempted && Object.keys(fieldErrors).length > 0 &&
      <p role="alert">请修正标记的字段后重新提交。</p>}
    {authStatus === 401 && <a href={login}>登录 GitHub 后返回此表单</a>}
    {authStatus !== null && authStatus !== 401 && !accessReason && <button type="button"
      onClick={()=>writes.refresh()}>重新检查权限</button>}
    {!capability&&Object.entries(fields).some(([key,value])=>key==='links'?fields.links.some(link=>link.label||link.url):Boolean(value))&&<section aria-label="保留的成员草稿"><p>当前不能提交，成员草稿已保留。</p><dl><dt>姓名</dt><dd>{fields.name}</dd><dt>GitHub 用户名</dt><dd>{fields.githubUsername}</dd><dt>项目角色</dt><dd>{fields.role}</dd><dt>个人介绍</dt><dd>{fields.bio}</dd><dt>头像链接</dt><dd>{fields.avatarUrl}</dd>{fields.links.map((link,index)=><div key={index}><dt>链接 {index+1} 名称</dt><dd>{link.label}</dd><dt>链接地址</dt><dd>{link.url}</dd></div>)}</dl></section>}
    {capability && <><p className={styles.registerOperator}>当前账号：<strong>@{capability.user.login}</strong>{capability.mode === 'pr' ? ' · 管理员审核合并后生效。' : ''}</p>
      <form className={styles.memberForm} onSubmit={submit} noValidate>
        <section className={styles.registerGroup} aria-labelledby="member-avatar-heading">
          <h2 id="member-avatar-heading">成员头像（选填）</h2>
          <div className={styles.registerAvatarRow}>
            <span className={styles.registerAvatar} aria-label="成员头像预览">{displayedAvatar?<img src={displayedAvatar} alt="" referrerPolicy="no-referrer" onError={()=>setFailedPreview(displayedAvatar)}/>:Array.from(fields.name.trim())[0]?.toUpperCase()||'?'}</span>
            <div>
              <a href="https://mini-tools.uk/upload?lang=zh-CN" target="_blank" rel="noopener noreferrer">推荐图床 Mini Tools <ExternalIcon/></a>
              <p>建议 1:1 图片；上传后复制图片直链并粘贴。</p>
            </div>
          </div>

          <label>头像链接（选填）<input type="url" placeholder="https://…" value={fields.avatarUrl}
            ref={node => { fieldRefs.current.avatarUrl = node }}
            aria-invalid={Boolean(fieldErrors.avatarUrl)}
            aria-describedby={fieldErrors.avatarUrl ? 'member-error-avatar' : undefined}
            onChange={e => {setPreviewUrl(null);setFailedPreview(null);change('avatarUrl', e.target.value)}} />
            {fieldErrors.avatarUrl && <small id="member-error-avatar" className={styles.fieldError}>{fieldErrors.avatarUrl}</small>}
          </label>
          {previewCandidate&&<button type="button" onClick={()=>{setFailedPreview(null);setPreviewUrl(previewCandidate)}}>预览头像</button>}
          {failedPreview&&failedPreview===previewUrl&&<small role="status">头像预览加载失败，仍可修改链接。</small>}
        </section>
        <section className={styles.registerGroup} aria-label="成员资料">
          <label>姓名（必填）<input required value={fields.name} maxLength={60} placeholder="输入成员姓名"
            ref={node => { fieldRefs.current.name = node }}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? 'member-error-name' : undefined}
            onChange={e => change('name', e.target.value)} />
            {fieldErrors.name && <small id="member-error-name" className={styles.fieldError}>{fieldErrors.name}</small>}
          </label>
          <label>GitHub 用户名（选填）<input value={fields.githubUsername} maxLength={39} placeholder="输入 GitHub 用户名"
            ref={node => { fieldRefs.current.githubUsername = node }}
            aria-invalid={Boolean(fieldErrors.githubUsername)}
            aria-describedby={fieldErrors.githubUsername ? 'member-error-github' : undefined}
            onChange={e => change('githubUsername', e.target.value)} />
            {fieldErrors.githubUsername && <small id="member-error-github" className={styles.fieldError}>{fieldErrors.githubUsername}</small>}
          </label>
          <label>项目角色（选填）<input value={fields.role} maxLength={40} placeholder="例如：产品设计"
            ref={node => { fieldRefs.current.role = node }}
            aria-invalid={Boolean(fieldErrors.role)}
            aria-describedby={fieldErrors.role ? 'member-error-role' : undefined}
            onChange={e => change('role', e.target.value)} />
            {fieldErrors.role && <small id="member-error-role" className={styles.fieldError}>{fieldErrors.role}</small>}
          </label>
          <label>个人介绍（纯文本，选填）<textarea value={fields.bio} maxLength={280} placeholder="简单介绍成员…"
            ref={node => { fieldRefs.current.bio = node }}
            aria-invalid={Boolean(fieldErrors.bio)}
            aria-describedby={fieldErrors.bio ? 'member-error-bio' : undefined}
            onChange={e => change('bio', e.target.value)} rows={4} />
            {fieldErrors.bio && <small id="member-error-bio" className={styles.fieldError}>{fieldErrors.bio}</small>}
          </label>
        </section>
        <fieldset className={styles.registerLinks}><legend>个人链接（选填）</legend>
          <p>展示个人主页、作品集或社交媒体账号。</p>
          {fields.links.map((link, index) => {
            const labelKey = `links.${index}.label` as const
            const urlKey = `links.${index}.url` as const
            return <div className={styles.linkFields} key={index}>
              <label>链接 {index + 1} 名称<input value={link.label} maxLength={24} placeholder="例如：个人主页"
                ref={node => { fieldRefs.current[labelKey] = node }}
                aria-invalid={Boolean(fieldErrors[labelKey])}
                aria-describedby={fieldErrors[labelKey] ? `member-error-link-${index}-label` : undefined}
                onChange={e => changeLink(index, 'label', e.target.value)} />
                {fieldErrors[labelKey] && <small className={styles.fieldError} id={`member-error-link-${index}-label`}>
                  {fieldErrors[labelKey]}</small>}
              </label>
              <label>链接地址<input type="url" value={link.url} placeholder="https://…"
                ref={node => { fieldRefs.current[urlKey] = node }}
                aria-invalid={Boolean(fieldErrors[urlKey])}
                aria-describedby={fieldErrors[urlKey] ? `member-error-link-${index}-url` : undefined}
                onChange={e => changeLink(index, 'url', e.target.value)} />
                {fieldErrors[urlKey] && <small className={styles.fieldError} id={`member-error-link-${index}-url`}>
                  {fieldErrors[urlKey]}</small>}
              </label>
              <button type="button" aria-label={'移除个人链接 '+(index+1)} onClick={()=>removeLink(index)}><SettingsActionIcon name="trash"/></button>
            </div>
          })}
          <button ref={addLinkButton} type="button" disabled={fields.links.length>=3} onClick={addLink}><PlusIcon/> 添加个人链接</button>
          <small>已添加 {fields.links.length}/3 条链接</small>
        </fieldset>
        <p>姓名、照片和外部链接将公开展示，请在提交前取得相关成员的同意。</p>
        <div className={[styles.actions, styles.registerActions].join(' ')}><Link to={base + '/members'}>取消</Link><button type="submit" disabled={!writes.ready||pending || writeOutcomeUnknown || relatedLocked || result?.status === 'pending_pr'}>
          {pending ? '正在提交…' : '添加成员'}</button></div>
      </form></>}

  </section>
}
