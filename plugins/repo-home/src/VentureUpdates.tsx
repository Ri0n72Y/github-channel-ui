import {safeGitHubAvatarUrl} from '../../shared/src/image-url.mjs'
import {ProblemNotice,problemDetails,readProblem,writeProblem,type Problem,type ProblemDetails} from '../../shared/src/RequestProblem'
import {useEffect,useId,useRef,useState} from 'react'
import {Link} from 'react-router'
import {anonymousVentureActor,useVentureWrites} from '../../shared/src/useVentureWrites'
import {LocalTime,RefreshIcon,MoreIcon,SettingsActionIcon,CheckIcon} from '../../shared/src/Presentation'
import {ventureContext,definitiveVentureRejection,type RepoConfigApi,type ConfigSnapshot} from '../../repo-config/src/service'
import {SafeMarkdown} from './SafeMarkdown'
import {mediaProblem} from '../../shared/src/floor-media.mjs'
import VentureComposerMedia from './VentureComposerMedia'
import type {RepoFeedPage,VentureUpdate} from './service'
import {beginWriteCheck,readWriteCheck,putWriteCheck,clearWriteCheck,ventureDeletionRecords,stableActor,writeCheckKey,WRITE_CHECK_ERROR,type WriteCheck,type WriteCheckScope} from '../../shared/src/write-check'
import {requestStatus,requestState} from '../../shared/src/browser-http'
import {recheckSessionAfterRejection} from '../../shared/src/session-change'
import styles from './RepoHome.module.css'
const kinds=['venture-update'] as const
type EditDraft={actor:number;owner:string;repo:string;issue:number;original:VentureUpdate;body:string}
type EditLedger={key:string;records:Record<number,WriteCheck|null>;error:string}
type Receipt={actor:number;url:string;stored:boolean}
type DeletionRecord=ReturnType<typeof ventureDeletionRecords>[number]
const sameDeletion=(a:DeletionRecord,b:DeletionRecord)=>a.record.repositoryId===b.record.repositoryId&&writeCheckKey(a.scope)===writeCheckKey(b.scope)
// A notice has its own lifetime; the verified receipt and write ledger do not.
function useSuccessNotice(){
 const [notice,setNotice]=useState<Receipt|null>(null)
 useEffect(()=>{
  if(!notice)return
  const timer=window.setTimeout(()=>setNotice(current=>current===notice?null:current),5000)
  return()=>window.clearTimeout(timer)
 },[notice])
 return [notice,setNotice] as const
}
const states:Record<string,string>={config_missing:'尚未开通项目互动。',invalid_config:'项目互动设置有误。',source_invalid:'动态发布位置无法确认。',source_unlocked:'暂时无法发布动态，请检查项目设置。',snapshot_incomplete:'无法完整读取运营动态，本次不展示评论或开放发布，请查看 GitHub 原文。',sync_branch_missing:'默认分支不可用。',closed:'动态发布已关闭，仍可查看历史动态。'}
function TimelineAvatar({name,url}:{name:string|null;url?:string}){
 const href=safeGitHubAvatarUrl(url),[failed,setFailed]=useState<string|null>(null)
 return <span className={styles.timelineAvatar} aria-hidden="true">{href&&failed!==href?<img key={href} src={href} alt="" referrerPolicy="no-referrer" loading="lazy" onError={()=>setFailed(href)}/>:Array.from(name??'')[0]?.toUpperCase()||'?'}</span>
}
function EditMenu({disabled,onEdit,onDelete}:{disabled:boolean;onEdit?:()=>void;onDelete?:()=>void}){
 const id=useId(),[open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),action=useRef<HTMLButtonElement>(null)
 useEffect(()=>{
   if(!open)return
   action.current?.focus()
   const outside=(e:Event)=>{if(e.target instanceof Node&&!root.current?.contains(e.target))setOpen(false)}
   const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();setOpen(false);trigger.current?.focus()}}
   document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);document.addEventListener('keydown',escape)
   return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape)}
 },[open])
 useEffect(()=>{if(disabled)setOpen(false)},[disabled])
 return <div className={styles.editMenu} ref={root}>
   <button type="button" ref={trigger} className={styles.iconAction} aria-label="动态操作" aria-expanded={open} aria-controls={id} disabled={disabled} onClick={()=>setOpen(v=>!v)}><MoreIcon/></button>
   <div id={id} hidden={!open} className={styles.editMenuPanel}>{open&&<>{onEdit&&<button type="button" ref={action} disabled={disabled} onClick={()=>{setOpen(false);trigger.current?.focus();onEdit()}}>编辑动态</button>}{onDelete&&<button type="button" ref={onEdit?undefined:action} disabled={disabled} onClick={()=>{setOpen(false);trigger.current?.focus();onDelete()}}>删除动态</button>}</>}</div>
 </div>
}
export default function VentureUpdates({owner,repo,repositoryId,recoveryActor,api,fixture,admin=false,visible=true,feed,accessBlocked,loading,error,errorDetails,onReload}:{owner:string;repo:string;repositoryId?:number;recoveryActor?:number;api:RepoConfigApi;fixture:boolean;admin?:boolean;visible?:boolean;feed:RepoFeedPage|null;accessBlocked:boolean;loading:boolean;error:string;errorDetails?:ProblemDetails;onReload:()=>void;}){
 const [draft,setDraft]=useState(''),[cap,setCap]=useState<ConfigSnapshot|null>(null),[problem,setProblem]=useState<Problem|null>(null),[receipt,setReceipt]=useState<Receipt|null>(null)
 const [publishNotice,setPublishNotice]=useSuccessNotice(),[editNotice,setEditNotice]=useSuccessNotice()
 const [deleteNotice,setDeleteNotice]=useSuccessNotice()
 const [deleteReceipt,setDeleteReceipt]=useState<(Receipt&{readback:boolean;repositoryId:number})|null>(null),[deleteProblem,setDeleteProblem]=useState<Problem|null>(null)
 // Keep acknowledged but unsaved deletions separately from the latest five-second notice.
 // This is mounted-page evidence only; the durable pending record remains the fallback after unmount.
 const [unstoredDeletes,setUnstoredDeletes]=useState<DeletionRecord[]>([])
 const [deletions,setDeletions]=useState<ReturnType<typeof ventureDeletionRecords>>([]),[deleteLedgerError,setDeleteLedgerError]=useState(false),[deleteRevision,setDeleteRevision]=useState(0)
 const feedHeading=useRef<HTMLHeadingElement>(null)
 const capAbort=useRef<AbortController|null>(null)
 const [edit,setEdit]=useState<EditDraft|null>(null),[editProblem,setEditProblem]=useState<Problem|null>(null)
 const [editReceipt,setEditReceipt]=useState<Receipt|null>(null),[editPending,setEditPending]=useState(false)
 const [editLedger,setEditLedger]=useState<EditLedger>({key:'',records:{},error:''}),[editRevision,setEditRevision]=useState(0)
 const editFlight=useRef<AbortController|null>(null),mutation=useRef<AbortController|null>(null)
 const editArea=useRef<HTMLTextAreaElement>(null),focusReturn=useRef<{actor:number;id:number}|null>(null),authorNodes=useRef(new Map<number,HTMLElement>())
 const hadAdmin=useRef(false);if(admin)hadAdmin.current=true
 const writes=useVentureWrites(hadAdmin.current?api.getAppSession:anonymousVentureActor,owner,repo,kinds,fixture,()=>{
   capAbort.current?.abort();setCap(null);setDraft('');setProblem(null);focusReturn.current=null;setPublishNotice(null);setEditNotice(null);setDeleteNotice(null);setDeleteProblem(null);setDeletions([]);setDeleteLedgerError(false)
   editFlight.current?.abort();editFlight.current=null;mutation.current=null;setEditPending(false);setEditProblem(null);setEditLedger({key:'',records:{},error:''})
 })
 useEffect(()=>()=>{editFlight.current?.abort();mutation.current=null},[])
 useEffect(()=>{if(!visible){setPublishNotice(null);setEditNotice(null);setDeleteNotice(null)}},[visible])
 const ready=visible&&admin&&!accessBlocked&&!loading&&!error&&feed?.state==='ready'&&feed.repositoryAccess==='installed'&&feed.issue?.locked===true
 // A confirmed write receipt is separate from the editable text and only visible to its verified actor.
 const currentReceipt=receipt?.actor===writes.actor&&!writes.checking?receipt:null
 const readbackProblem=!!error||feed?.state==='snapshot_incomplete'
 useEffect(()=>{
   if(!writes.checking&&writes.actor!==null){setReceipt(value=>value&&value.actor!==writes.actor?null:value);setEdit(value=>value&&value.actor!==writes.actor?null:value);setEditReceipt(value=>value&&value.actor!==writes.actor?null:value);setDeleteReceipt(value=>value&&value.actor!==writes.actor?null:value)}
 },[writes.actor,writes.checking])
 useEffect(()=>{
   setCap(null)
   if(!ready||!writes.canUseApp)return
   const abort=new AbortController();capAbort.current=abort
   void api.get(owner,repo,abort.signal,'capability',writes.actor??undefined).then(next=>{if(!abort.signal.aborted)setCap(next)})
    .catch(e=>{if(!abort.signal.aborted)setProblem(readProblem('确认动态发布权限',problemDetails(e)))})
   return()=>abort.abort()
 },[api,owner,repo,ready,feed?.headSha,feed?.fileSha,feed?.issue?.number,writes.actor,writes.checking,writes.canUseApp,writes.revision])
 const ctx=cap&&writes.actor?ventureContext(cap,writes.actor):null
 const record=writes.records['venture-update'],locked=record?.state==='pending'
 const allowed=ready&&writes.ready&&cap?.repositoryAccess==='installed'&&cap.capability?.canPublish===true&&ctx&&ctx.branch===feed?.branch&&ctx.expectedHeadSha===feed?.headSha&&ctx.expectedFileSha===feed?.fileSha
 const editKey=!writes.checking&&writes.actor&&feed?.issue?JSON.stringify([writes.actor,owner,repo,feed.issue.number,fixture]):''
 const editKeyRef=useRef(editKey);editKeyRef.current=editKey
 const editScope=(actor:number,issue:number,commentId:number):WriteCheckScope=>({actor,owner,repo,kind:'venture-update-edit',issue,commentId,fixture})
 const editReady=!!editKey&&editLedger.key===editKey&&!editLedger.error
 const activeEdit=edit&&edit.actor===writes.actor&&!writes.checking&&edit.owner===owner&&edit.repo===repo?edit:null
 const visibleEdit=activeEdit&&activeEdit.issue===feed?.issue?.number?activeEdit:null
 const visibleEditReceipt=editReceipt&&editReceipt.actor===writes.actor&&!writes.checking?editReceipt:null
 useEffect(()=>{
   if(!editKey||!writes.actor||!feed?.issue){setEditLedger({key:'',records:{},error:''});return}
   const records:Record<number,WriteCheck|null>={}
   try{
     for(const item of feed.items)if(item.authorId===writes.actor)records[item.id]=readWriteCheck(editScope(writes.actor,feed.issue.number,item.id))
     setEditLedger({key:editKey,records,error:''})
   }catch{setEditLedger({key:editKey,records:{},error:WRITE_CHECK_ERROR})}
 },[editKey,feed?.items,editRevision])
 function updateEditLedger(id:number,value:WriteCheck|null){setEditLedger(old=>old.key===editKey?{...old,records:{...old.records,[id]:value}}:old)}
 const editAllowed=!!allowed&&editReady&&!!api.editUpdate
 const operationPending=writes.pending||editPending
 const deletionIdentity=stableActor(repositoryId)?repositoryId:undefined
 const deletionScope=(actor:number,issue:number,commentId:number):WriteCheckScope=>({actor,owner,repo,kind:'venture-update-delete',issue,commentId,fixture})
 const deleteAllowed=!!allowed&&editReady&&!!api.deleteUpdate&&!!deletionIdentity&&cap?.repositoryId===deletionIdentity&&!deleteLedgerError
 const verifiedDeletionActor=visible?(admin&&!writes.checking?writes.actor:null):recoveryActor??null
 const visibleDeleteReceipt=verifiedDeletionActor!==null&&deleteReceipt?.actor===verifiedDeletionActor&&deleteReceipt.repositoryId===deletionIdentity?deleteReceipt:null
 const visibleUnstored=unstoredDeletes.filter(d=>d.scope.actor===verifiedDeletionActor&&d.scope.owner.toLowerCase()===owner.toLowerCase()&&d.scope.repo.toLowerCase()===repo.toLowerCase()&&!!d.scope.fixture===fixture&&d.record.repositoryId===deletionIdentity)
 const deletionFor=(id:number)=>[...deletions,...visibleUnstored].some(d=>d.scope.actor===verifiedDeletionActor&&d.scope.issue===feed?.issue?.number&&d.scope.commentId===id&&d.record.repositoryId===deletionIdentity)||!!visibleDeleteReceipt&&feed?.items.some(item=>item.id===id&&item.url===visibleDeleteReceipt.url)
 useEffect(()=>{
   setDeletions([]);setDeleteLedgerError(false)
   if(!verifiedDeletionActor||!deletionIdentity)return
   try{setDeletions(ventureDeletionRecords(owner,repo,verifiedDeletionActor,fixture).filter(d=>d.record.repositoryId===deletionIdentity))}catch{setDeleteLedgerError(true)}
 },[owner,repo,fixture,verifiedDeletionActor,deletionIdentity,deleteRevision,feed?.items])
 useEffect(()=>{if(visibleEdit)editArea.current?.focus()},[visibleEdit?.actor,visibleEdit?.original.id])
 useEffect(()=>{
   const pending=focusReturn.current
   if(!pending||activeEdit||writes.checking||writes.actor!==pending.actor)return
   const node=authorNodes.current.get(pending.id)
   if(node){focusReturn.current=null;node.focus()}
 },[activeEdit,writes.actor,writes.checking,feed?.items])
 function openEdit(item:VentureUpdate){
   if(!editAllowed||!writes.actor||!feed?.issue||item.authorId!==writes.actor||item.body.length>20000||mutation.current||deletionFor(item.id)||deleteLedgerError)return
   if(activeEdit&&activeEdit.body!==activeEdit.original.body&&!window.confirm('放弃当前未保存的动态编辑草稿？'))return
   try{
     const scope=editScope(writes.actor,feed.issue.number,item.id),record=readWriteCheck(scope)
     updateEditLedger(item.id,record)
     if(record?.state==='pending'||(deletionIdentity&&readWriteCheck(deletionScope(writes.actor,feed.issue.number,item.id))))return
     setEdit({actor:writes.actor,owner,repo,issue:feed.issue.number,original:item,body:item.body});setEditProblem(null);setEditReceipt(null);setEditNotice(null)
   }catch{setEditLedger(old=>({...old,error:WRITE_CHECK_ERROR}))}
 }
 function unlockEdit(item:VentureUpdate){
   if(!editAllowed||!writes.actor||!feed?.issue||item.authorId!==writes.actor||mutation.current)return
   const scope=editScope(writes.actor,feed.issue.number,item.id)
   if(!window.confirm('确认已在 GitHub 核查这条动态，解除原编辑锁？不会自动再次提交。'))return
   try{if(readWriteCheck(scope)?.state!=='pending')return;clearWriteCheck(scope);updateEditLedger(item.id,null);setEditProblem(null);setEditRevision(n=>n+1);onReload()}
   catch{setEditLedger(old=>({...old,error:WRITE_CHECK_ERROR}))}
 }
 async function saveEdit(){
   if(!editAllowed||!api.editUpdate||!ctx||!visibleEdit||!feed?.issue||mutation.current||writes.pending)return
   const original=visibleEdit.original,content=visibleEdit.body
   const item=feed.items.find(x=>x.id===original.id)
   if(!item||item.authorId!==ctx.actorId||editLedger.records[original.id]?.state==='pending'||deletionFor(original.id)||deleteLedgerError||!content.trim()||
      content===original.body||mediaProblem(content,'venture-update'))return
   if(item.body!==original.body||item.updatedAt!==original.updatedAt){setEditProblem({summary:'动态版本已变化，草稿已保留。请重新读取并确认当前版本。'});return}
   if(!window.confirm('确认公开更新这条本人发布的动态？'))return
   const scope=editScope(ctx.actorId,visibleEdit.issue,original.id),record:WriteCheck={state:'pending',source:original.url}
   try{if(deletionIdentity&&readWriteCheck(deletionScope(ctx.actorId,visibleEdit.issue,original.id)))return;beginWriteCheck(scope,record);updateEditLedger(original.id,record)}
   catch{setEditLedger(old=>({...old,error:WRITE_CHECK_ERROR}));return}
   const abort=new AbortController();editFlight.current=abort;mutation.current=abort;setEditPending(true);setEditProblem(null);setEditReceipt(null);setEditNotice(null)
   const current=()=>editFlight.current===abort&&!abort.signal.aborted&&editKeyRef.current===editKey
   try{
     const result=await api.editUpdate(owner,repo,visibleEdit.issue,original.id,original.body,original.updatedAt,content,abort.signal,ctx)
     if(!current())return
     if(result.state!=='edited'||result.comment?.id!==original.id||result.comment.authorId!==ctx.actorId||
       result.comment.body!==content||result.comment.url!==original.url||result.comment.createdAt!==original.createdAt){
       setEditProblem({summary:'动态编辑结果未知，请在 GitHub 核查原评论，避免重复提交。',diagnostic:result.error});return
     }
     let stored=true
     try{const confirmed:WriteCheck={state:'confirmed',source:original.url};putWriteCheck(scope,confirmed);updateEditLedger(original.id,confirmed)}
     catch{stored=false}
     const confirmed={actor:ctx.actorId,url:original.url,stored}
     focusReturn.current={actor:ctx.actorId,id:original.id};setEditReceipt(confirmed);setEditNotice(stored?confirmed:null);setEdit(null);setCap(null);onReload()
   }catch(e){
     if(!current())return
     const definitive=definitiveVentureRejection(e)
     if(definitive)try{clearWriteCheck(scope);updateEditLedger(original.id,null)}catch{setEditLedger(old=>({...old,error:WRITE_CHECK_ERROR}))}
     setEditProblem(writeProblem('编辑动态',problemDetails(e),!definitive))
     if(definitive&&([401,403].includes(requestStatus(e))||requestState(e).startsWith('account_installation_')))recheckSessionAfterRejection(e)
   }finally{if(editFlight.current===abort){editFlight.current=null;setEditPending(false)}if(mutation.current===abort)mutation.current=null}
 }
 async function removeUpdate(item:VentureUpdate){
   if(!deleteAllowed||!ctx||!deletionIdentity||!api.deleteUpdate||!feed?.issue||mutation.current||operationPending||deletionFor(item.id)||activeEdit?.original.id===item.id)return
   const issue=feed.issue.number,scope=deletionScope(ctx.actorId,issue,item.id)
   try{
     if(readWriteCheck(editScope(ctx.actorId,issue,item.id))?.state==='pending'||readWriteCheck(scope))return
     if(!window.confirm('永久删除 '+(item.author??'未知作者')+' 的这条动态？此操作不可恢复，仅删除该条动态。\n'+item.body.slice(0,160)))return
     beginWriteCheck(scope,{state:'pending',source:item.url,repositoryId:deletionIdentity});setDeleteRevision(n=>n+1)
   }catch{setDeleteLedgerError(true);return}
   const abort=new AbortController();editFlight.current=abort;mutation.current=abort;setEditPending(true);setDeleteProblem(null);setDeleteReceipt(null);setDeleteNotice(null)
   const current=()=>editFlight.current===abort&&!abort.signal.aborted&&editKeyRef.current===editKey
   try{
     const result=await api.deleteUpdate(owner,repo,issue,item.id,item.body,item.updatedAt,abort.signal,{...ctx,expectedRepoId:deletionIdentity})
     if(!current())return
     const d=result.deletion
     if(result.state!=='deleted'||!d||d.actorId!==ctx.actorId||d.repositoryId!==deletionIdentity||d.issueNumber!==issue||d.commentId!==item.id||d.url!==item.url){setDeleteProblem({summary:'动态删除结果未知，请核查原动态，不要重复提交。',diagnostic:result.error});return}
     let stored=true
     const confirmedRecord:WriteCheck={state:'confirmed',source:item.url,repositoryId:deletionIdentity,...(!d.readback?{deletionReadbackPending:true as const}:{})}
     try{putWriteCheck(scope,confirmedRecord)}catch{
       stored=false
       const entry={scope,record:confirmedRecord}
       setUnstoredDeletes(old=>[...old.filter(other=>!sameDeletion(other,entry)),entry])
     }
     const confirmed={actor:ctx.actorId,url:item.url,stored,readback:d.readback,repositoryId:deletionIdentity}
     setDeleteReceipt(confirmed);if(stored&&d.readback)setDeleteNotice(confirmed)
     setDeleteRevision(n=>n+1);setCap(null);feedHeading.current?.focus();onReload()
   }catch(e){
     if(!current())return
     const definitive=definitiveVentureRejection(e)
     if(definitive)try{clearWriteCheck(scope)}catch{setDeleteLedgerError(true)}
     setDeleteProblem(writeProblem('删除动态',problemDetails(e),!definitive))
     if(definitive&&([401,403].includes(requestStatus(e))||requestState(e).startsWith('account_installation_')))recheckSessionAfterRejection(e)
   }finally{
     if(editFlight.current===abort){editFlight.current=null;setEditPending(false);setDeleteRevision(n=>n+1)}
     if(mutation.current===abort)mutation.current=null
   }
 }
 function reconcileUnstoredDeletion(entry:DeletionRecord){
   if(!admin||!writes.ready||writes.checking||writes.actor!==entry.scope.actor||entry.record.repositoryId!==deletionIdentity||operationPending||mutation.current||!visibleUnstored.some(other=>sameDeletion(other,entry)))return
   if(!window.confirm('确认已在 GitHub 核查已删除的动态？保留删除记录，不会再次删除。'))return
   try{
     const original=readWriteCheck(entry.scope)
     if(original&&(original.repositoryId!==entry.record.repositoryId||original.source!==entry.record.source))throw Error(WRITE_CHECK_ERROR)
     putWriteCheck(entry.scope,{state:'confirmed',source:entry.record.source,repositoryId:entry.record.repositoryId})
     setUnstoredDeletes(old=>old.filter(other=>!sameDeletion(other,entry)))
     setDeleteReceipt(old=>old&&old.url===entry.record.source&&old.actor===entry.scope.actor&&old.repositoryId===deletionIdentity?{...old,stored:true,readback:true}:old)
     setDeleteProblem(null);setDeleteRevision(n=>n+1);onReload()
   }catch{setDeleteLedgerError(true)}
 }
 function unlockDeletion(entry:DeletionRecord){
   if(!admin||!writes.ready||writes.checking||writes.actor!==entry.scope.actor||entry.record.repositoryId!==deletionIdentity||operationPending||mutation.current)return
   const acknowledged=visibleUnstored.find(other=>sameDeletion(other,entry))
   if(acknowledged){reconcileUnstoredDeletion(acknowledged);return}
   const known=entry.record.state==='confirmed'
   if(!window.confirm(known?'确认已在 GitHub 核查已删除的动态？保留删除记录，不会再次删除。':'确认已在 GitHub 人工核查这条动态，解除删除核查锁？不会自动再次删除。'))return
   try{
     const record=readWriteCheck(entry.scope)
     if(!record||record.repositoryId!==deletionIdentity||record.source!==entry.record.source||record.state!=='pending'&&!record.deletionReadbackPending)return
     if(record.state==='confirmed'||known){
       putWriteCheck(entry.scope,{state:'confirmed',source:record.source,repositoryId:deletionIdentity})
       setDeleteReceipt(old=>old&&old.url===record.source&&old.actor===entry.scope.actor&&old.repositoryId===deletionIdentity?{...old,stored:true,readback:true}:old)
     }else clearWriteCheck(entry.scope)
     setDeleteProblem(null);setDeleteRevision(n=>n+1);onReload()
   }catch{setDeleteLedgerError(true)}
 }
 function cancelEdit(){
   if(mutation.current)return
   if(activeEdit&&activeEdit.body!==activeEdit.original.body&&!window.confirm('确认放弃未保存的编辑草稿？'))return
   if(activeEdit)focusReturn.current={actor:activeEdit.actor,id:activeEdit.original.id}
   setEdit(null);setEditProblem(null)
 }
 function editItem(item:VentureUpdate){
   if(!visibleEdit||visibleEdit.original.id!==item.id)return null
   const changed=item.body!==visibleEdit.original.body||item.updatedAt!==visibleEdit.original.updatedAt
   const lockedEdit=editLedger.records[item.id]?.state==='pending'
   const mediaError=mediaProblem(visibleEdit.body,'venture-update')
   const disabled=!editAllowed||operationPending||lockedEdit||!!deletionFor(item.id)||deleteLedgerError||item.authorId!==writes.actor
   return <form className={styles.ventureComposer} aria-label={'编辑动态 '+item.id} onSubmit={e=>{e.preventDefault();void saveEdit()}}>
     {mediaError&&<p role="alert">{mediaError}</p>}
     {changed&&<p role="status">原动态已变化，编辑草稿已保留。 <button type="button" disabled={!!disabled} onClick={()=>{if(window.confirm('以已读取的最新版本作为编辑基线，保留当前草稿？'))setEdit(old=>old&&({...old,original:item}))}}>采用当前版本</button></p>}
     <VentureComposerMedia key={editKey+':'+item.id} label="编辑动态正文" areaRef={editArea} body={visibleEdit.body} bodyDisabled={operationPending} readOnly={!editAllowed||!!lockedEdit} onChange={next=>setEdit(old=>old&&({...old,body:next}))} disabled={!!disabled}>
      <button type="button" disabled={operationPending} onClick={cancelEdit}>取消</button>
      <button type="submit" disabled={!!disabled||changed||!!mediaError||!visibleEdit.body.trim()||visibleEdit.body===visibleEdit.original.body}><CheckIcon/>保存修改</button>
     </VentureComposerMedia>
   </form>
 }
 async function publish(){
   if(!allowed||!ctx||!feed?.issue||locked||!draft.trim()||draft.length>20000||mediaProblem(draft,'venture-update')||writes.pending||mutation.current)return
   if(!window.confirm('发布这条项目动态？内容将公开。'))return
   const number=feed.issue.number,source='https://github.com/'+owner+'/'+repo+'/issues/'+number
   const job=writes.begin('venture-update',{state:'pending',issueNumber:number,source});if(!job)return
   mutation.current=job.controller;setProblem(null);setReceipt(null);setPublishNotice(null)
   try{
     const result=await api.publish(owner,repo,feed.issue.number,draft,job.controller.signal,ctx)
     if(!writes.isCurrent(job))return
     if(result.state!=='published'||!result.comment||result.comment.body!==draft){setProblem({summary:'暂时无法确认动态发布结果，请核查原操作，避免重复提交。',diagnostic:result.error,retryAfter:result.retryAfter??undefined});setCap(null);return}
     const stored=writes.persist(job,{state:'confirmed',issueNumber:number,source:result.comment.url})
     const confirmed={actor:ctx.actorId,url:result.comment.url,stored}
     setReceipt(confirmed);setPublishNotice(stored?confirmed:null)
     setDraft('');setCap(null);onReload()
   }catch(e){if(writes.isCurrent(job)){if(definitiveVentureRejection(e))writes.clear('venture-update',job);setProblem(writeProblem('发布动态',problemDetails(e),!definitiveVentureRejection(e)));setCap(null)}}
   finally{writes.finish(job);if(mutation.current===job.controller)mutation.current=null}
 }
 const deletionReadProblem=!visible||readbackProblem||!!feed&&!['ready','closed'].includes(feed.state)
 const staleDeleted=(id:number)=>!!feed?.items.some(item=>item.id===id)
 const recoveryEntries=deletions.filter(d=>d.scope.actor===verifiedDeletionActor&&d.record.repositoryId===deletionIdentity&&!visibleUnstored.some(other=>sameDeletion(other,d))&&
   (d.record.state==='pending'||d.record.deletionReadbackPending||d.record.state==='confirmed'&&(deletionReadProblem||staleDeleted(d.scope.commentId!))))
 const deletionRecovery=verifiedDeletionActor!==null&&deletionIdentity&&<>
   {deleteLedgerError&&<p role="alert">{WRITE_CHECK_ERROR}</p>}
   {visibleUnstored.map(d=><div key={writeCheckKey(d.scope)+':'+d.record.repositoryId} role="alert"><p>动态已删除，但核查记录保存失败。请核查原动态并保留删除记录。</p><a href={d.record.source} target="_blank" rel="noopener noreferrer">核查原动态</a>{visible&&<button type="button" disabled={!writes.ready||operationPending} onClick={()=>reconcileUnstoredDeletion(d)}>已核查，保留删除记录</button>}</div>)}
   {visibleDeleteReceipt&&visibleDeleteReceipt.stored&&(!visibleDeleteReceipt.readback||deletionReadProblem||deleteNotice===visibleDeleteReceipt)&&<p role="status">{!visibleDeleteReceipt.readback?'动态已删除，后续读取尚未确认，请核查。':'动态已删除'}{(!visibleDeleteReceipt.readback||deletionReadProblem)&&<> · <a href={visibleDeleteReceipt.url} target="_blank" rel="noopener noreferrer">核查原动态</a></>}</p>}
   {recoveryEntries.map(d=><div key={d.record.source} role="alert"><p>{d.record.state==='confirmed'?'原动态删除已确认，后续读取尚未确认，请核查。':'原动态删除结果仍需核查，禁止重复删除。'}</p><a href={d.record.source} target="_blank" rel="noopener noreferrer">核查原动态</a>{visible&&(d.record.state==='pending'||d.record.deletionReadbackPending)&&<button type="button" disabled={!writes.ready||operationPending} onClick={()=>unlockDeletion(d)}>{d.record.state==='confirmed'?'已核查，保留删除记录':'已核查，解除该条删除锁'}</button>}</div>)}
 </>
 if(!visible)return verifiedDeletionActor!==null&&deletionIdentity&&(recoveryEntries.length||visibleUnstored.length||visibleDeleteReceipt||deleteLedgerError)?<section className={styles.section} aria-label="动态删除核查">{deletionRecovery}</section>:null
 return <section className={[styles.section,styles.feedSection].join(' ')} aria-labelledby="feed-heading">
  {loading&&<p role="status">正在加载动态…</p>}
  {error&&<ProblemNotice problem={readProblem('读取动态',{...errorDetails,error})}/>}
  {feed&&states[feed.state]&&<p role="status">{states[feed.state]}{feed.state==='snapshot_incomplete'&&feed.url&&<> <a href={feed.url} target="_blank" rel="noopener noreferrer">查看 GitHub 原文</a></>}</p>}
  {admin&&feed&&['config_missing','invalid_config','source_invalid','source_unlocked'].includes(feed.state)&&<p><Link to={'/'+owner+'/'+repo+'/config/venture'}>查看项目设置</Link></p>}
  
  {admin&&problem&&<ProblemNotice problem={problem}/>}{admin&&!problem&&cap?.capability?.error&&<ProblemNotice problem={readProblem('确认动态发布权限',cap.capability)}/>}{admin&&writes.error&&<ProblemNotice problem={{summary:'暂时无法确认账号或核查记录，不能发布。',diagnostic:writes.error}}/>}{currentReceipt&&(!currentReceipt.stored||readbackProblem||publishNotice===currentReceipt)&&<p role="status">{currentReceipt.stored?'动态已发布':'动态已发布，但核查记录保存失败。请在 GitHub 核查。'}</p>}
  {currentReceipt&&(!currentReceipt.stored||readbackProblem)&&<p><a href={currentReceipt.url} target="_blank" rel="noopener noreferrer">核查已发布动态</a></p>}
  {record?.source&&(locked||!!error)&&<p><a href={record.source} target="_blank" rel="noopener noreferrer">核查原发布位置</a></p>}
  {locked&&<div role="alert"><p>{currentReceipt?'发布已确认，本地核查记录保存失败。':'上次发布结果未知，请核查原 Issue，禁止重复提交。'}</p><button disabled={!admin||operationPending||!writes.ready} onClick={()=>{if(window.confirm('已在 GitHub 核查，确认允许手动再次提交？')&&writes.clear('venture-update'))writes.refresh()}}>已核查，解除锁定</button></div>}
  {allowed&&!locked&&<form className={styles.ventureComposer} onSubmit={e=>{e.preventDefault();void publish()}}><div className={styles.composerHeading}><TimelineAvatar name={cap?.capability?.user?.id===writes.actor?cap.capability.user.login:null} url={writes.actorAvatarUrl}/><label htmlFor="venture-update-content">发布动态</label></div>{mediaProblem(draft,'venture-update')&&<p role="alert">{mediaProblem(draft,'venture-update')}</p>}<VentureComposerMedia key={JSON.stringify([writes.actor,owner,repo,feed?.issue?.number])} id="venture-update-content" placeholder="分享项目进展、想法或成果…" body={draft} onChange={setDraft} disabled={operationPending}><button type="submit" disabled={operationPending||!draft.trim()||!!mediaProblem(draft,'venture-update')}><SettingsActionIcon name="send"/>发布动态</button></VentureComposerMedia></form>}
  <div className={styles.sectionHead}><h2 id="feed-heading" ref={feedHeading} tabIndex={-1}>项目动态</h2><div className={styles.timelineActions}><button className={styles.iconAction} type="button" disabled={loading||operationPending} onClick={onReload} aria-label="重新读取动态" title="重新读取动态"><RefreshIcon/></button></div></div>
  {admin&&deleteProblem&&<ProblemNotice problem={deleteProblem}/>}
  {deletionRecovery}
  {editProblem&&activeEdit&&<><ProblemNotice problem={editProblem}/><p><a href={activeEdit.original.url} target="_blank" rel="noopener noreferrer">核查原动态</a></p></>}
  {editKey&&editLedger.key===editKey&&editLedger.error&&<p role="alert">{editLedger.error}</p>}
  {visibleEditReceipt&&(!visibleEditReceipt.stored||readbackProblem||editNotice===visibleEditReceipt)&&<p role="status">{visibleEditReceipt.stored?'动态已编辑':'动态已编辑，但核查记录保存失败。请在 GitHub 核查。'}{(!visibleEditReceipt.stored||readbackProblem)&&<> · <a href={visibleEditReceipt.url} target="_blank" rel="noopener noreferrer">核查已编辑动态</a></>}</p>}
  {activeEdit&&(!visibleEdit||!feed?.items.some(item=>item.id===activeEdit.original.id))&&<section aria-label="保留的动态编辑草稿"><p>当前动态不可读取，编辑草稿已保留。</p><pre>{activeEdit.body}</pre><button type="button" disabled={operationPending} onClick={cancelEdit}>取消编辑</button></section>}
  <div className={styles.feed}>{feed?.items.map(item=><article className={styles.ventureEvent} key={item.id}><TimelineAvatar name={item.author} url={item.authorId?item.authorAvatarUrl:undefined}/><div className={styles.timelineBody}>
    <div className={styles.timelineHeading}><div className={styles.cardMeta}><strong tabIndex={-1} ref={node=>{if(node)authorNodes.current.set(item.id,node);else authorNodes.current.delete(item.id)}}>{item.author||'未知作者'}</strong><span>发布于 <LocalTime value={item.createdAt}/></span>{item.createdAt!==item.updatedAt&&<span>编辑于 <LocalTime value={item.updatedAt}/></span>}</div>
    {!deletionFor(item.id)&&!deleteLedgerError&&editLedger.records[item.id]?.state!=='pending'&&visibleEdit?.original.id!==item.id&&(deleteAllowed||editAllowed&&item.authorId===writes.actor&&item.body.length<=20000)&&<EditMenu key={editKey+':'+item.id} disabled={operationPending} onEdit={editAllowed&&item.authorId===writes.actor&&item.body.length<=20000?()=>openEdit(item):undefined} onDelete={deleteAllowed?()=>void removeUpdate(item):undefined}/>}</div>
    {editReady&&item.authorId===writes.actor&&editLedger.records[item.id]?.state==='pending'&&<div role="alert"><p>这条动态编辑结果尚未核查，禁止重复编辑。</p>{editLedger.records[item.id]?.source&&<a href={editLedger.records[item.id]?.source} target="_blank" rel="noopener noreferrer">核查原动态</a>}<button type="button" disabled={!editAllowed||operationPending} onClick={()=>unlockEdit(item)}>已核查，解除该条编辑锁</button></div>}
    {editItem(item)}
    <SafeMarkdown body={item.body} article mediaContext="venture-update"/></div>
  </article>)}</div>
  {feed&&['ready','closed'].includes(feed.state)&&!feed.items.length&&!loading&&!error&&<p>暂无项目动态。</p>}
 </section>
}
