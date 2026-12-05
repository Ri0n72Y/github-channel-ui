import {readRateLimitCopy} from '../../shared/src/rate-limit-copy'
import {ArrowRightIcon,RefreshIcon} from '../../shared/src/Presentation'
import { useEffect,useId,useRef,useState } from 'react'
import { appSessionMessage,officialActionUrl,type AppSession } from './access'
import { subscribeSessionChanged,emitSessionRefresh,recheckSessionAfterRejection } from '../../shared/src/session-change'
import { requestState,requestStatus } from '../../shared/src/browser-http'
import { resourcePath } from '../../repo-issues/src/target.mjs'
import { RepositoryLink } from '../../repo-issues/src/RepositoryLink'
import { personalProjectsApi,type PersonalProjectsApi,type PersonalProject,type PersonalProjectsFailure } from './personal-projects'
import styles from './MyProjectsList.module.css'

/** A mounted, visible consumer owns one ephemeral list; never use it as write evidence.
 * isProjectPathAllowed may only restrict already-valid Public repository paths.
 */
export default function MyProjectsList({api=personalProjectsApi,fixture=false,isProjectPathAllowed}:{
  api?:PersonalProjectsApi;fixture?:boolean;isProjectPathAllowed?:(path:string)=>boolean
}={}){
  const heading=useId()
  const [session,setSession]=useState<AppSession|null>(null),[items,setItems]=useState<PersonalProject[]>([])
  const [page,setPage]=useState(0),[more,setMore]=useState(false),[exhausted,setExhausted]=useState(false)
  const [search,setSearch]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [blocked,setBlocked]=useState(false),[revision,setRevision]=useState(0)
  const active=useRef<AbortController|null>(null),verified=useRef<AppSession|null>(null)
  const installIntent=useRef<number|null>(null),suppressList=useRef<{actor:number|null;message:string}|null>(null)
  function clearList(){setItems([]);setPage(0);setMore(false);setExhausted(false);setSearch('')}
  function invalidate(){
    active.current?.abort();active.current=null;verified.current=null
    setSession(null);clearList();setBusy(false);setError('');setBlocked(false)
    setRevision(n=>n+1)
  }
  useEffect(()=>subscribeSessionChanged(invalidate),[api])
  const current=(c:AbortController)=>active.current===c&&!c.signal.aborted
  function failure(e:unknown,c:AbortController,listRequest:boolean){
    if(!current(c))return
    const state=requestState(e),status=requestStatus(e),v=e as PersonalProjectsFailure
    const message=e instanceof Error?e.message:'暂时无法读取个人项目'
    const detail=status===429?readRateLimitCopy(v):message
    setError(detail)
    if(listRequest&&([401,403,404].includes(status)||state.startsWith('account_installation_')||state==='actor_changed'||state==='identity_unverified')){
      const actor=verified.current?.actor??null
      clearList();setBlocked(true);verified.current=null
      // Revalidate shared Header state, but never loop the failed list request.
      suppressList.current={actor,message:detail}
      recheckSessionAfterRejection(e)
    }
  }
  async function readPage(c:AbortController,actor:number,next:number){
    const value=await api.page(actor,next,c.signal)
    if(!current(c)||verified.current?.actor!==actor)return
    if(value.actorId!==actor||value.page!==next)throw Object.assign(Error('项目列表身份无法确认'),{state:'identity_unverified',status:502})
    setItems(old=>[...new Map([...(next===1?[]:old),...value.items].map(p=>[p.id,p])).values()])
    setPage(next);setMore(value.hasNext);setExhausted(value.windowExhausted)
  }
  useEffect(()=>{
    const c=new AbortController();active.current=c;setBusy(true);setSession(null);clearList();setBlocked(false);setError('')
    let listRequest=false
    void (async()=>{
      try{
        const value=await api.session(c.signal)
        if(!current(c))return
        verified.current=value;setSession(value)
        const intent=installIntent.current;installIntent.current=null
        if(intent!==null&&value.actor===intent&&value.installation==='not_installed'){
          const url=officialActionUrl(value.actionUrl)
          if(url&&/^https:\/\/github\.com\/apps\/[a-z\d-]{1,100}\/installations\/new$/i.test(url)&&!fixture)window.location.assign(url)
          else setError(fixture?'Fixture：未执行官方安装导航':'暂时无法打开安装页面，请重试')
          return
        }
        const denied=suppressList.current;suppressList.current=null
        if(denied&&denied.actor===value.actor){setBlocked(true);setError(denied.message+'；请重读');return}
        if(value.authenticated&&value.actor!==null&&value.installation==='installed'){listRequest=true;await readPage(c,value.actor,1)}
      }catch(e){failure(e,c,listRequest)}finally{if(current(c)){active.current=null;setBusy(false)}}
    })()
    return ()=>{active.current?.abort();active.current=null;verified.current=null}
  },[api,revision])
  async function loadMore(){
    const value=verified.current
    if(active.current||!value?.authenticated||value.actor===null||value.installation!=='installed'||!more||page>=5)return
    const c=new AbortController();active.current=c;setBusy(true);setError('')
    try{await readPage(c,value.actor,page+1)}catch(e){failure(e,c,true)}finally{if(current(c)){active.current=null;setBusy(false)}}
  }
  if(!session?.authenticated)return null
  const installed=session.actor!==null&&session.installation==='installed'
  const visible=items.filter(p=>p.full_name.toLowerCase().includes(search.trim().toLowerCase()))
  return <section className={styles.panel} aria-labelledby={heading}>
    <header className={styles.heading}><h2 id={heading}>我的项目</h2>
      {installed&&!blocked&&<span>{items.length} 个已加载项目</span>}
      <button type="button" aria-label="刷新我的项目" title="刷新我的项目" onClick={()=>{suppressList.current=null;emitSessionRefresh()}}><RefreshIcon/></button>
    </header>
    {busy&&<p role="status">正在核验并读取项目…</p>}
    {error&&<p role="alert">{error}{items.length>0?'；已加载列表可能不完整。':''}</p>}
    {!installed?<><p>{appSessionMessage(session)}</p>{session.installation==='not_installed'&&session.actor!==null&&
      <button type="button" disabled={busy} onClick={()=>{installIntent.current=session.actor;emitSessionRefresh()}}>核验并安装 APP</button>}</>:
      !blocked&&<>
        <label className={styles.search}>在已加载项目中查找<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <ul className={styles.list}>{visible.map(p=>{
          let path=resourcePath(p.owner,p.repo)
          if(path&&isProjectPathAllowed!==undefined){
            try{if(isProjectPathAllowed(path)!==true)path=null}catch{path=null}
          }
          const content=<><span className={styles.name}><strong>{p.repo}</strong><small>{p.full_name}</small>{p.archived&&<small>已归档</small>}</span><span>{path?<ArrowRightIcon/>:'在 GitHub 查看'}</span></>
          return <li key={p.id}>{path?<RepositoryLink className={styles.row} to={path}>{content}</RepositoryLink>:
            <a className={styles.row} href={p.html_url} target="_blank" rel="noopener noreferrer">{content}</a>}</li>
        })}</ul>
        {!busy&&!error&&!visible.length&&<p>{search.trim()?'当前已加载项目中没有匹配项':more||exhausted?'当前已加载范围内暂无公开项目':page>0?'当前授权范围内暂无公开项目':'暂未读取项目'}</p>}
        {more&&<button type="button" disabled={busy} onClick={()=>void loadMore()}>加载更多项目</button>}
        {exhausted&&<p>已达到本次读取范围，可能还有项目未显示。</p>}
      </>}
  </section>
}
