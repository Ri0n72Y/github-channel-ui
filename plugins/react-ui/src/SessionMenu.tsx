import {RATE_LIMIT_READ,readFailureText} from '../../shared/src/rate-limit-copy'
import {ChevronDownIcon} from '../../shared/src/Presentation'
import { loginHref, readSessionPayload,parseAppSession,retainSessionSnapshot,sessionReadLimit,appSessionMessage,type AppSession } from '../../github-access/src/access'
import { validLoginReturnPath } from '../../repo-issues/src/target.mjs'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { browserRequest, record, requestStatus, type RequestFn } from '../../shared/src/browser-http'
import { emitSessionChanged, emitSessionRefresh, subscribeSessionChanged } from '../../shared/src/session-change'
import styles from './SessionMenu.module.css'

interface PublicUser { readonly login: string; readonly avatarUrl: string | null }
type SessionState = { readonly state: 'loading' | 'anonymous' | 'authenticated' | 'error';
  readonly user: PublicUser | null;readonly app?:AppSession;readonly message?:string }
const INITIAL:SessionState={state:'loading',user:null}

function validPublicUser(value:unknown):PublicUser|null {
  const user=record(value)
  if(!user||typeof user.login!=='string'||!/^[a-z\d-]{1,39}$/i.test(user.login))return null
  if(user.avatarUrl!==null){
    if(typeof user.avatarUrl!=='string')return null
    try{const url=new URL(user.avatarUrl)
      if(url.protocol!=='https:'||url.hostname!=='avatars.githubusercontent.com'||
         url.username||url.password)return null
    }catch{return null}
  }
  return {login:user.login,avatarUrl:user.avatarUrl}
}
function decodeSession(body:unknown):SessionState{
  const value=record(body),app=parseAppSession(body)
  if(!app.authenticated)return {state:'anonymous',user:null}
  const user=validPublicUser(value?.user)
  if(!user)throw Error('GitHub 用户资料无效')
  return {state:'authenticated',user,app}
}
/** @summary Keep the one mounted Header Session control independent of route state. */
export default function SessionMenu({request=browserRequest,navigateToInstallation=(url:string)=>window.location.assign(url)}:{request?:RequestFn;navigateToInstallation?:(url:string)=>void}) {
  const { pathname,search } = useLocation()
  const [session,setSession]=useState<SessionState>(INITIAL)
  const [revision,setRevision]=useState(0)
  const [open,setOpen]=useState(false)
  const [pending,setPending]=useState(false)
  const [avatarFailed,setAvatarFailed]=useState(false)
  const [actionError,setActionError]=useState('')
  const wrapper=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const ownLogout=useRef(false),ownRetry=useRef(false)
  const activeRead=useRef<AbortController|null>(null),retryRead=useRef<AbortController|null>(null)
  const installTrigger=useRef<HTMLButtonElement>(null),restoreFocus=useRef(false)
  const [retrying,setRetrying]=useState(false)
  useEffect(()=>retainSessionSnapshot(request),[request])
  useEffect(()=>subscribeSessionChanged(()=>{
    if(ownLogout.current||ownRetry.current)return
    retryRead.current?.abort();retryRead.current=null;activeRead.current?.abort()
    setRetrying(false);setActionError('');setSession(INITIAL);setOpen(false);setRevision(n=>n+1)
  }),[])
  useEffect(()=>()=>retryRead.current?.abort(),[request])
  useEffect(()=>{
    const abort=new AbortController();activeRead.current=abort
    setSession(INITIAL)
    void readSessionPayload(abort.signal,request).then(decodeSession).then(next=>{
      if(!abort.signal.aborted){setSession(next);setAvatarFailed(false)}
    }).catch(error=>{
      if(!abort.signal.aborted)setSession({state:'error',user:null,message:requestStatus(error)===429?readFailureText(error,RATE_LIMIT_READ):undefined})
    })
    return ()=>abort.abort()
  },[revision,request])
  useEffect(()=>{
    if(!open)return
    function outside(event:PointerEvent){
      if(event.target instanceof Node&&!wrapper.current?.contains(event.target)){
        setOpen(false)
      }
    }
    function keydown(event:KeyboardEvent){
      if(event.key==='Escape'){
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',keydown)
    return ()=>{
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('keydown',keydown)
    }
  },[open])
  useEffect(()=>{if(session.app?.installation==='installed'&&restoreFocus.current){restoreFocus.current=false;trigger.current?.focus()}},[session])
  function retrySession(){
    const limited=sessionReadLimit(request)
    if(limited){setSession(old=>({...old,message:readFailureText(limited,RATE_LIMIT_READ)}));return}
    emitSessionRefresh()
  }
  async function retryInstallation(){
    if(session.state!=='authenticated'||!session.app||!session.user||retryRead.current||pending)return
    const limited=sessionReadLimit(request)
    if(limited){setActionError(readFailureText(limited,RATE_LIMIT_READ));return}
    const previous=session.app,login=session.user.login
    const abort=new AbortController();retryRead.current=abort;activeRead.current?.abort()
    setRetrying(true);setActionError('')
    ownRetry.current=true
    try{emitSessionRefresh()}finally{ownRetry.current=false}
    try{
      const next=decodeSession(await readSessionPayload(abort.signal,request))
      if(abort.signal.aborted||retryRead.current!==abort)return
      restoreFocus.current=next.app?.installation==='installed'&&document.activeElement===installTrigger.current
      setSession(next);setAvatarFailed(false)
      if(next.state!=='authenticated'||!next.app||!next.user)return
      const sameActor=previous.actor!==null&&previous.actor===next.app.actor&&login.toLowerCase()===next.user.login.toLowerCase()
      if(previous.installation==='not_installed'&&sameActor&&next.app.installation==='not_installed'){
        if(next.app.actionUrl)navigateToInstallation(next.app.actionUrl)
        else setActionError('暂时无法打开安装页面，请重试。')
      }else if(next.app.installation==='unknown'||next.app.installation==='suspended')setActionError(appSessionMessage(next.app))
    }catch(error){if(!abort.signal.aborted){setSession({state:'error',user:null,...(requestStatus(error)===429?{message:readFailureText(error,RATE_LIMIT_READ)}:{})});setActionError(requestStatus(error)===429?'':'暂时无法确认当前账号，请重试。')}}
    finally{if(retryRead.current===abort){retryRead.current=null;setRetrying(false)}}
  }
  const login=loginHref(validLoginReturnPath(pathname+search)==='/'?pathname:pathname+search)
  async function logout(){
    if(pending)return
    retryRead.current?.abort();retryRead.current=null;setRetrying(false)
    setPending(true);setActionError('')
    try{
      const response=await request('/api/github-logout',{
        method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'X-LabourChain-Write':'1'},
      })
      const payload:unknown=await response.json()
      if(!response.ok||record(payload)?.authenticated!==false){
        throw new Error('退出登录失败，请重试')
      }
      setSession({state:'anonymous',user:null});setOpen(false);setAvatarFailed(false)
      ownLogout.current=true
      try{emitSessionChanged()}finally{ownLogout.current=false}
    }catch{
      setActionError('退出登录失败，请重试')
    }finally{setPending(false)}
  }
  return <div className={styles.account} ref={wrapper}
    onBlur={event=>{
      if(!(event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)))setOpen(false)
    }}>
    {session.state==='loading'&&<span className={styles.status} role="status">
      <span className={styles.statusText} title="正在检查 GitHub 登录…">正在检查 GitHub 登录…</span>
    </span>}
    {session.state==='error'&&<span className={styles.status} role="alert">
      <span className={styles.statusText} title={session.message??'登录状态加载失败'}>{session.message??'登录状态加载失败'}</span>
      <button type="button" className={styles.retry} aria-label="重试登录状态检查"
        onClick={retrySession}>重试</button>
    </span>}
    {session.state==='anonymous'&&<a className={styles.login} href={login}>
      使用 GitHub 登录
    </a>}
    {session.state==='authenticated'&&session.user&&<>
      {session.app?.installation!=='installed'&&<button ref={installTrigger} type="button" className={styles.installationStatus}
        aria-label={(retrying?'检查中':session.app?.installation==='not_installed'?'未安装APP':session.app?.installation==='suspended'?'安装已暂停':'状态待确认')+(session.app?.installation==='not_installed'?'，授权 Jike Hackathon 访问你的 GitHub 项目':'')+'，重试安装状态检查'}
        title={session.app?.installation==='not_installed'?'授权 Jike Hackathon 访问你的 GitHub 项目':'重新确认授权状态'}
        aria-busy={retrying} aria-disabled={retrying||pending} onClick={()=>void retryInstallation()}>
        <span className={styles.installationLabel}>{retrying?'检查中…':session.app?.installation==='not_installed'?'未安装APP':session.app?.installation==='suspended'?'安装已暂停':'状态待确认'}</span>
        {!retrying&&<span className={styles.installationRetry}>{session.app?.installation==='not_installed'?'安装 APP':'重新确认'}</span>}
      </button>}
      <button type="button" ref={trigger} className={styles.trigger}
        aria-label={session.user.login} aria-expanded={open} aria-controls="lc-account-menu"
        onClick={()=>setOpen(previous=>!previous)}>
        {session.user.avatarUrl&&!avatarFailed?
          <img className={styles.avatar} alt=""
            src={session.user.avatarUrl} onError={()=>setAvatarFailed(true)}/>:
          <span className={styles.fallback} aria-hidden="true">
            {session.user.login.slice(0,1).toUpperCase()}
          </span>}
        <span className={styles.username}>{session.user.login}</span>
        <ChevronDownIcon/>
      </button>
      {open&&<div className={styles.menu} id="lc-account-menu" role="group"
        aria-label="GitHub 账户操作">
        <span className={styles.menuUser}>@{session.user.login}</span>
        <button type="button" disabled={pending}
          onClick={()=>void logout()}>{pending?'正在退出…':'退出登录'}</button>
      </div>}
    </>}
    {actionError&&<p role="alert" className={styles.error}>{actionError}</p>}
  </div>
}
