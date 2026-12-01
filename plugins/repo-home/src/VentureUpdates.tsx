import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router'
import {anonymousVentureActor,useVentureWrites} from '../../shared/src/useVentureWrites'
import {LocalTime} from '../../shared/src/Presentation'
import {ventureContext,definitiveVentureRejection,type RepoConfigApi,type ConfigSnapshot} from '../../repo-config/src/service'
import {SafeMarkdown} from './SafeMarkdown'
import type {RepoFeedPage} from './service'
import styles from './RepoHome.module.css'
const kinds=['venture-update'] as const
const states:Record<string,string>={config_missing:'Venture 尚未初始化。',invalid_config:'Venture 配置无效。',source_invalid:'运营 Issue 不存在或来源无效。',source_unlocked:'运营 Issue 未锁定，暂不可发布。',snapshot_incomplete:'无法完整读取运营动态，本次不展示评论或开放发布，请查看 GitHub 原文。',sync_branch_missing:'默认分支不可用。',closed:'运营 Issue 已关闭，保留历史动态。'}
export default function VentureUpdates({owner,repo,api,fixture,admin=false,visible=true,feed,accessBlocked,loading,error,onReload}:{owner:string;repo:string;api:RepoConfigApi;fixture:boolean;admin?:boolean;visible?:boolean;feed:RepoFeedPage|null;accessBlocked:boolean;loading:boolean;error:string;onReload:()=>void}){
 const [draft,setDraft]=useState(''),[cap,setCap]=useState<ConfigSnapshot|null>(null),[problem,setProblem]=useState(''),[notice,setNotice]=useState(''),[receipt,setReceipt]=useState<{actor:number;url:string}|null>(null)
 const capAbort=useRef<AbortController|null>(null),saved=useRef<{actor:number;text:string;receipt:{actor:number;url:string}|null;notice:string}|null>(null),live=useRef({draft,receipt,notice});live.current={draft,receipt,notice}
 const hadAdmin=useRef(false);if(admin)hadAdmin.current=true
 const writes=useVentureWrites(hadAdmin.current?api.getSessionActor:anonymousVentureActor,owner,repo,kinds,fixture,actor=>{
   if(actor)saved.current={actor,text:live.current.draft,receipt:live.current.receipt,notice:live.current.notice}
   capAbort.current?.abort();setCap(null);setDraft('');setProblem('');setNotice('');setReceipt(null)
 })
 const ready=visible&&admin&&!accessBlocked&&!loading&&!error&&feed?.state==='ready'&&feed.repositoryAccess==='installed'&&feed.issue?.locked===true
 useEffect(()=>{
   if(writes.checking||writes.actor===null)return
   if(saved.current?.actor===writes.actor){setDraft(saved.current.text);setReceipt(saved.current.receipt);setNotice(saved.current.notice)}
   saved.current=null
 },[writes.actor,writes.checking])
 useEffect(()=>{
   setCap(null)
   if(!ready||!writes.actor||writes.checking)return
   const abort=new AbortController();capAbort.current=abort
   void api.get(owner,repo,abort.signal,'capability').then(next=>{if(!abort.signal.aborted)setCap(next)})
    .catch(e=>{if(!abort.signal.aborted)setProblem(e instanceof Error?e.message:'运营权限无法确认')})
   return()=>abort.abort()
 },[api,owner,repo,ready,feed?.headSha,feed?.fileSha,feed?.issue?.number,writes.actor,writes.checking,writes.revision])
 const ctx=cap&&writes.actor?ventureContext(cap,writes.actor):null
 const record=writes.records['venture-update'],locked=record?.state==='pending'
 const allowed=ready&&writes.ready&&cap?.repositoryAccess==='installed'&&cap.capability?.canPublish===true&&ctx&&ctx.branch===feed?.branch&&ctx.expectedHeadSha===feed?.headSha&&ctx.expectedFileSha===feed?.fileSha
 async function publish(){
   if(!allowed||!ctx||!feed?.issue||locked||!draft.trim()||draft.length>20000||writes.pending)return
   if(!window.confirm('确认发布到当前已锁定的运营 Issue？内容将公开。'))return
   const number=feed.issue.number,source='https://github.com/'+owner+'/'+repo+'/issues/'+number
   const job=writes.begin('venture-update',{state:'pending',issueNumber:number,source});if(!job)return
   setProblem('');setNotice('');setReceipt(null)
   try{
     const result=await api.publish(owner,repo,feed.issue.number,draft,job.controller.signal,ctx)
     if(!writes.isCurrent(job))return
     if(result.state!=='published'||!result.comment||result.comment.body!==draft){setProblem(result.error||'发布结果需核查 GitHub');setCap(null);return}
     setReceipt({actor:ctx.actorId,url:result.comment.url})
     const stored=writes.persist(job,{state:'confirmed',issueNumber:number,source:result.comment.url})
     setNotice(stored?'运营动态已发布':'运营动态已发布，但核查记录保存失败。请在 GitHub 核查。')
     setDraft('');setCap(null);onReload()
   }catch(e){if(writes.isCurrent(job)){if(definitiveVentureRejection(e))writes.clear('venture-update',job);setProblem(e instanceof Error?e.message:'发布结果未知');setCap(null)}}
   finally{writes.finish(job)}
 }
 if(!visible)return null
 return <section className={[styles.section,styles.feedSection].join(' ')} aria-labelledby="feed-heading">
  <div className={styles.sectionHead}><h2 id="feed-heading">项目动态</h2><div className={styles.timelineActions}>{feed?.url&&<a className={styles.iconAction} href={feed.url} target="_blank" rel="noopener noreferrer" aria-label="运营 Issue 原文（GitHub）" title="查看 GitHub 原记录">↗</a>}<button className={styles.iconAction} type="button" disabled={loading||writes.pending} onClick={onReload} aria-label="重新读取动态" title="重新读取动态">↻</button></div></div>
  {loading&&<p role="status">正在加载动态…</p>}
  {error&&<p role="alert">动态读取失败：{error}</p>}
  {feed&&states[feed.state]&&<p role="status">{states[feed.state]}</p>}
  {admin&&feed&&['config_missing','invalid_config','source_invalid','source_unlocked'].includes(feed.state)&&<p><Link to={'/'+owner+'/'+repo+'/config/venture'}>查看项目设置</Link></p>}
  
  {admin&&problem&&<p role="alert">{problem}</p>}{admin&&writes.error&&<p role="alert">{writes.error}</p>}{admin&&notice&&<p role="status">{notice}</p>}
  {admin&&receipt?.actor===writes.actor&&<p><a href={receipt.url} target="_blank" rel="noopener noreferrer">已确认发布的评论原文</a></p>}
  {admin&&record?.source&&<p><a href={record.source} target="_blank" rel="noopener noreferrer">上次发布来源</a></p>}
  {admin&&locked&&<div role="alert"><p>{receipt?.actor===writes.actor?'发布已确认，本地核查记录保存失败。':'上次发布结果未知，请核查原 Issue，禁止重复提交。'}</p><button disabled={writes.pending||!writes.ready} onClick={()=>{if(window.confirm('已在 GitHub 核查，确认允许手动再次提交？')&&writes.clear('venture-update'))writes.refresh()}}>已核查，解除锁定</button></div>}
  {allowed&&!locked&&<form className={styles.ventureComposer} onSubmit={e=>{e.preventDefault();void publish()}}><label htmlFor="venture-update-content">发布动态（支持文字格式）</label><textarea id="venture-update-content" value={draft} maxLength={20000} disabled={writes.pending} onChange={e=>setDraft(e.target.value)}/><small>离开或重新登录前请复制草稿。</small><details className={styles.secondaryDetails}><summary>谁可以发布动态？</summary><p>锁定遵循 GitHub 原生权限；其他经 GitHub 许可的评论也会成为动态。团队展示不决定权限。</p></details><button type="submit" disabled={writes.pending||!draft.trim()}>发布运营动态</button></form>}
  {admin&&(!allowed||locked)&&draft&&<section aria-label="保留的运营草稿"><p>当前不能提交，草稿已保留，可复制。</p><pre>{draft}</pre></section>}
  <div className={styles.feed}>{feed?.items.map(item=><article className={[styles.card,styles.ventureEvent].join(' ')} key={item.id}><span className={styles.timelineAvatar} aria-hidden="true">{item.author?.charAt(0).toUpperCase()||'?'}</span><div className={styles.timelineBody}>
    <div className={styles.cardMeta}><strong>{item.author||'未知作者'}</strong><span>发布于 <LocalTime value={item.createdAt}/></span>{item.createdAt!==item.updatedAt&&<span>编辑于 <LocalTime value={item.updatedAt}/></span>}</div>
    <SafeMarkdown body={item.body} article/><a className={styles.feedSource} href={item.url} target="_blank" rel="noopener noreferrer">GitHub 评论原文 ↗</a></div>
  </article>)}</div>
  {feed&&['ready','closed'].includes(feed.state)&&!feed.items.length&&!loading&&<p>暂无项目运营动态。</p>}
 </section>
}
