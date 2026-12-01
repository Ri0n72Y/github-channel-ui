import {useEffect,useRef,useState,type FormEvent} from 'react'
import {Link,useNavigate} from 'react-router'
import {loginHref} from '../../github-access/src/access'
import {beginWriteCheck,clearWriteCheck,putWriteCheck,readWriteCheck,repositoryCreationScopes,WRITE_CHECK_ERROR,type WriteCheckScope,type WriteCheck} from '../../shared/src/write-check'
import {requestState,requestStatus} from '../../shared/src/browser-http'
import {creationPath,validCreationName,validDescription,DESCRIPTION_LIMIT,parseCreationReceipt} from './domain.mjs'
import {definitiveCreationRejection,type CreationUser,type RepositoryCreateApi} from './service'
import type {CreationReceipt} from './domain.mjs'
import {useCreationSession} from './useCreationSession'
import {displayBranchKey} from '../../repo-home/src/service'
import {ExternalIcon} from '../../shared/src/Presentation'
import styles from './repository-create.module.css'
type Item={scope:WriteCheckScope;record:WriteCheck}
export default function RepositoryCreatePage({api,fixture=false}:{api:RepositoryCreateApi;fixture?:boolean}){
  const navigate=useNavigate()
  const [name,setName]=useState(''),[description,setDescription]=useState('')
  const [error,setError]=useState(''),[nameError,setNameError]=useState(''),[pending,setPending]=useState(false)
  const [records,setRecords]=useState<Item[]>([]),[storageError,setStorageError]=useState('')
  const [unsavedReceipt,setUnsavedReceipt]=useState<CreationReceipt|null>(null)
  const [diagnostic,setDiagnostic]=useState<{key:string;text:string;connected:boolean}|null>(null)
  const [checking,setChecking]=useState(false),[avatarFailed,setAvatarFailed]=useState(false)
  const [permissionBlocked,setPermissionBlocked]=useState(false)
  const flight=useRef<AbortController|null>(null),checkFlight=useRef<AbortController|null>(null)
  const nameRef=useRef<HTMLInputElement>(null)
  const saved=useRef<{actor:number;login:string;name:string;description:string}|null>(null)
  const draft=useRef({name,description});draft.current={name,description}
  const lastActor=useRef<CreationUser|null>(null)
  const session=useCreationSession(api,true,()=>{
    if(lastActor.current)saved.current={actor:lastActor.current.id,login:lastActor.current.login,...draft.current}
    lastActor.current=null
    flight.current?.abort();flight.current=null;checkFlight.current?.abort();checkFlight.current=null
    setPending(false);setChecking(false);setName('');setDescription('');setNameError('');setError('')
    setPermissionBlocked(false);setRecords([]);setStorageError('');setDiagnostic(null)
  })
  function scopeFor(user:CreationUser,repo:string):WriteCheckScope{
    return {actor:user.id,owner:user.login,repo,kind:'repository-create',fixture}
  }
  function loadRecords(user:CreationUser){
    try{
      const values:Item[]=[]
      for(const scope of repositoryCreationScopes(user.login,user.id,fixture)){
        const record=readWriteCheck(scope)
        if(record)values.push({scope,record})
      }
      setRecords(values);setStorageError('')
    }catch{setStorageError(WRITE_CHECK_ERROR)}
  }
  useEffect(()=>{
    const user=session.user
    if(!user)return
    lastActor.current=user;setAvatarFailed(false)
    if(saved.current?.actor===user.id&&saved.current.login.toLowerCase()===user.login.toLowerCase()){
      setName(saved.current.name);setDescription(saved.current.description)
    }else{setError('');setPermissionBlocked(false)}
    if(unsavedReceipt&&(unsavedReceipt.owner.id!==user.id||unsavedReceipt.owner.login.toLowerCase()!==user.login.toLowerCase()))setUnsavedReceipt(null)
    saved.current=null;loadRecords(user)
  },[session.user,fixture])
  useEffect(()=>()=>{flight.current?.abort();checkFlight.current?.abort()},[])
  const dirty=Boolean(name||description)
  const user=session.user,target=user&&creationPath(user.login,name)
  const canUseApp=user?.installation==='installed'
  const Panel=canUseApp?'form':'div'
  const matching=records.find(item=>item.scope.repo.toLowerCase()===name.toLowerCase())
  const targetLabel=user?user.login+'/'+name:''
  const confirmedHere=unsavedReceipt&&user?.id===unsavedReceipt.owner.id&&user.login.toLowerCase()===unsavedReceipt.owner.login.toLowerCase()?unsavedReceipt:null
  const locked=Boolean(matching||confirmedHere)
  function cancel(){
    if(flight.current)return
    if(dirty&&!window.confirm('尚未提交的草稿将丢失。确认返回？'))return
    navigate('/')
  }
  async function submit(event:FormEvent){
    event.preventDefault()
    if(!user||!canUseApp||session.current.current!==user||flight.current||storageError||locked||permissionBlocked)return
    setError('');setNameError('')
    if(!validCreationName(name)||!target){setNameError('请输入有效的 1–100 位仓库名称（字母、数字、点、下划线、连字符）。');nameRef.current?.focus();return}
    if(!validDescription(description)){setError('简介格式无效或超过 350 字符。');return}
    if(!window.confirm('确认在当前 GitHub 个人账号创建公开仓库 '+targetLabel+'？仓库将公开，初始化 README 并启用 Issues。'))return
    if(!canUseApp||session.current.current!==user||flight.current||checkFlight.current)return
    const scope=scopeFor(user,name)
    try{
      if(readWriteCheck(scope)){loadRecords(user);return}
      beginWriteCheck(scope)
    }catch{setStorageError(WRITE_CHECK_ERROR);return}
    const abort=new AbortController();flight.current=abort;setPending(true)
    try{
      const outcome=await api.create(user,name,description,abort.signal)
      if(abort.signal.aborted||session.current.current!==user)return
      const receipt=parseCreationReceipt(outcome,user,name)
      if(!receipt)throw Error('仓库创建结果尚未确认，请先在 GitHub 核查。')
      try{putWriteCheck(scope,{state:'confirmed',source:receipt.html_url,defaultBranch:receipt.default_branch})}
      catch{
        // GitHub has confirmed creation; local persistence failure must not undo that evidence.
        setUnsavedReceipt(receipt);return
      }
      loadRecords(user)
      // Reuse the existing display preference for this newly created repository.
      if(!fixture){try{localStorage.setItem(displayBranchKey(user.login,name),receipt.default_branch)}catch{}}
      try{await navigate(receipt.path,{state:{creationHandoff:true}})}catch{setError('仓库已创建，请通过已确认的仓库入口打开。')}
    }catch(failure){
      if(abort.signal.aborted||session.current.current!==user)return
      const status=requestStatus(failure),state=requestState(failure)
      const definitive=definitiveCreationRejection(failure)
      if(definitive){
        try{clearWriteCheck(scope);loadRecords(user)}catch{setStorageError(WRITE_CHECK_ERROR)}
      }else loadRecords(user)
      const message=failure instanceof Error?failure.message:'创建结果尚未确认'
      if(state==='name_conflict'){setNameError(message);nameRef.current?.focus()}
      else{
        if(definitive&&state.startsWith('account_installation_'))session.refresh()
        else if(definitive&&(status===401||status===403)){session.refresh();setPermissionBlocked(true)}
        setError(definitive?message:'创建结果尚未确认，请先在 GitHub 核查目标仓库。')
      }
    }finally{
      if(flight.current===abort){flight.current=null;setPending(false)}
    }
  }
  function owns(scope:WriteCheckScope){
    return !!user&&session.current.current===user&&scope.actor===user.id&&scope.owner.toLowerCase()===user.login.toLowerCase()
  }
  async function check(scope:WriteCheckScope){
    if(!owns(scope)||checkFlight.current||flight.current)return
    const abort=new AbortController();checkFlight.current=abort;setChecking(true);setDiagnostic(null)
    const key=scope.repo
    try{
      const connected=await api.check(scope.owner,scope.repo,abort.signal)
      if(!abort.signal.aborted)setDiagnostic({key,connected,text:connected?'已找到当前授权范围中的同名仓库，创建来源仍未确认。':'当前核查未能确认仓库是否存在；请在 GitHub 检查。'})
    }catch{
      if(!abort.signal.aborted)setDiagnostic({key,connected:false,text:'核查失败，提交锁仍保留。'})
    }finally{if(checkFlight.current===abort){checkFlight.current=null;setChecking(false)}}
  }
  function acknowledge(scope:WriteCheckScope){
    if(!owns(scope)||!user||flight.current||checkFlight.current||confirmedHere?.name.toLowerCase()===scope.repo.toLowerCase())return
    if(!window.confirm('确认已在 GitHub 核查 '+scope.owner+'/'+scope.repo+'，了解原请求可能已成功，并允许再次手动提交？'))return
    if(!owns(scope))return
    try{if(readWriteCheck(scope)?.state!=='pending')return;clearWriteCheck(scope);loadRecords(user);setDiagnostic(null);setError('')}
    catch{setStorageError(WRITE_CHECK_ERROR)}
  }
  return <main className={styles.page}>
    <nav className={styles.breadcrumb} aria-label="面包屑">
      {pending?<span>打开项目</span>:<button type="button" onClick={cancel}>打开项目</button>}
      <span aria-hidden="true">/</span><span aria-current="page">创建项目</span>
    </nav>
    <header className={styles.heading}><h1>创建项目</h1></header>
    <section className={styles.panelShell}>
    {session.checking?<p role="status" className={styles.panel}>正在核验 GitHub 账号…</p>:
      !user?<div className={styles.panel}>
        {(session.error||error)&&<p role="alert" className={styles.error}>{session.error||error}</p>}
        <div className={styles.login}>
          {session.error?<><p>暂时无法核验项目所属账号。</p><button type="button" onClick={session.refresh}>重新核验账号</button></>:
            <><p>登录 GitHub 后，在你的个人账号下创建项目。</p><a className={styles.textAction} href={loginHref('/repository-create')}>登录 GitHub</a></>}
        </div>
      </div>:
      <Panel className={styles.panel} {...(canUseApp?{onSubmit:(event:FormEvent)=>void submit(event),noValidate:true}:{})}>
        <div className={styles.account}>
          <div className={styles.identity}>
            {user.avatarUrl&&!avatarFailed?<img className={styles.avatar} src={user.avatarUrl} alt="" onError={()=>setAvatarFailed(true)}/>:
              <span className={styles.avatar} aria-hidden="true">{user.login.slice(0,1).toUpperCase()}</span>}
            <div className={styles.accountText}><small>项目所属账号</small><strong>@{user.login}</strong></div>
          </div>
          <span className={styles.tag}><span aria-hidden="true">◎</span> 公开项目</span>
        </div>
        {(error||storageError)&&<p role="alert" className={styles.error}>{storageError||error}</p>}
        {permissionBlocked&&<div className={styles.row}><button type="button" onClick={session.refresh}>重新核验账号</button></div>}
        {confirmedHere&&<section role="status" className={styles.notice+' '+styles.confirmed}>
          <strong>仓库已创建：{confirmedHere.full_name}</strong>
          <p>核查记录保存失败，当前页面已确认创建成功。离开后可能需要重新核查，禁止重复提交。</p>
          <p>默认分支：{confirmedHere.default_branch}</p>
          <div className={styles.row}><Link to={confirmedHere.path} state={{creationHandoff:true}}>打开已创建仓库</Link><a href={confirmedHere.html_url} target="_blank" rel="noopener noreferrer">在 GitHub 查看 <ExternalIcon/></a></div>
        </section>}
        {records.filter(item=>item.record.state==='pending'&&item.scope.repo.toLowerCase()!==confirmedHere?.name.toLowerCase()).map(({scope})=><section key={scope.repo} className={styles.notice} role="status">
          <strong>暂时无法确认项目是否创建成功</strong><p>{scope.owner}/{scope.repo}</p>
          <small>请先在 GitHub 核查目标项目，避免重复创建。</small>
          <div className={styles.row}>
            <a href={'https://github.com/'+scope.owner+'/'+scope.repo} target="_blank" rel="noopener noreferrer">在 GitHub 核查 <ExternalIcon/></a>
            <button className={styles.icon+' '+styles.ghost} type="button" aria-label={'重新检查项目 '+scope.owner+'/'+scope.repo} title="重新检查项目" disabled={checking||pending} onClick={()=>void check(scope)}><span aria-hidden="true">↻</span></button>
            <button type="button" disabled={checking||pending} onClick={()=>acknowledge(scope)}>我已核查，允许再次提交</button>
          </div>
          {diagnostic?.key===scope.repo&&<p>{diagnostic.text} {diagnostic.connected&&<Link to={'/'+scope.owner+'/'+scope.repo}>打开现有仓库（创建来源未确认）</Link>}</p>}
        </section>)}
        {matching?.record.state==='confirmed'&&<section role="status" className={styles.notice+' '+styles.confirmed}><strong>此目标已创建。</strong><div className={styles.row}><Link to={'/'+matching.scope.owner+'/'+matching.scope.repo} state={{creationHandoff:true}}>打开已创建仓库</Link><a href={matching.record.source} target="_blank" rel="noopener noreferrer">在 GitHub 查看 <ExternalIcon/></a></div></section>}
        {!canUseApp?<p role="status">{user.installation==='not_installed'?'个人 GitHub 账号尚未安装 APP。':user.installation==='suspended'?'个人 APP 安装已暂停。':'个人 APP 安装状态待确认。'} <button type="button" onClick={session.refresh}>重新核验账号</button></p>:<>
        <div className={styles.divider}/>
        <div className={styles.fieldGrid}>
          <div className={styles.field}><label htmlFor="repository-name">项目名称 <small>（必填）</small></label>
            <input ref={nameRef} id="repository-name" value={name} maxLength={100} required disabled={pending}
              aria-invalid={Boolean(nameError)} aria-describedby={'repository-preview repository-name-help'+(nameError?' repository-name-error':'')}
              onChange={e=>{setName(e.target.value);setNameError('')}}/>
            <small id="repository-preview" className={styles.wrap}>github.com/{user.login}/{name}</small>
            <small id="repository-name-help">1–100 个英文字母、数字、点、下划线或连字符</small>
            {nameError&&<p id="repository-name-error" className={styles.error} role="alert">{nameError}</p>}
          </div>
          <div className={styles.field}><div className={styles.labelLine}><label htmlFor="repository-description">项目简介 <small>（选填）</small></label><small>{Array.from(description).length} / {DESCRIPTION_LIMIT}</small></div>
            <textarea id="repository-description" value={description} rows={2} placeholder="你想做什么项目？" disabled={pending}
              onChange={e=>setDescription(Array.from(e.target.value).slice(0,DESCRIPTION_LIMIT).join(''))}/>
          </div>
        </div>
        <div className={styles.divider}/>
        <div className={styles.options} role="group" aria-label="固定初始化选项"><span><span className={styles.success} aria-hidden="true">✓</span> 项目介绍</span><span><span className={styles.success} aria-hidden="true">✓</span> 项目讨论</span></div>
        <div className={styles.footer}>
          <small>项目保存在 GitHub，任何人均可阅读。默认不设置作品使用许可。<br/>离开或重新登录前，请复制尚未提交的内容。</small>
          <div className={styles.actions}>
            {!pending&&<button className={styles.ghost} type="button" onClick={cancel}>取消</button>}
            <button type="submit" className={styles.primary} disabled={pending||checking||locked||permissionBlocked||Boolean(storageError)}>{pending?'正在创建…':<><span aria-hidden="true">＋</span> 创建项目</>}</button>
          </div>
        </div>
        </>}
      </Panel>}
    </section>
  </main>
}
