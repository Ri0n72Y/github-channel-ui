import {readFailureText,writeFailureText} from '../../shared/src/rate-limit-copy'
import {useEffect,useRef,useState} from 'react'
import {parseVentureDocument,prepareVentureProfilePatch,validVentureDescriptionChange,ventureImages,type VentureProfileFields} from '../../repo-home/src/venture-domain.mjs'
import type {useVentureWrites} from '../../shared/src/useVentureWrites'
import type {FileWriteEvidence,VentureWriteKind} from '../../shared/src/write-check'
import type {ProfileApi,ProfileAction,ProfileFileState,ProfilePath,ProfileSnapshot,ProfileResult,ProfileCheck} from './profile-service'
import VentureImageFields from './VentureImageFields'
import VentureDescriptionField from './VentureDescriptionField'
import {ProjectTextField} from '../../shared/src/ProjectFields'
import {CheckIcon,RefreshIcon,SettingsActionIcon} from '../../shared/src/Presentation'
import {SafeMarkdown} from '../../shared/src/SafeMarkdown'
import styles from './ConfigPage.module.css'

type Writes=ReturnType<typeof useVentureWrites>
type DraftBase={repositoryId:number;branch:string;headSha?:string;fileSha:string|null|undefined}
type Editor={revision?:number;snapshot:ProfileSnapshot;profile:VentureProfileFields|null;readme:string|null;description:string|null;descriptionConflict?:boolean;stale:boolean;profileConflict?:DraftBase;readmeConflict?:DraftBase}
type Picked={file:File;slot:'cover'|'banner';format:'jpg'|'webp';url:string;decoded:boolean;base:DraftBase}
type Recovery={key:string;check:ProfileCheck}
type Receipt={actor:number;result:ProfileResult;evidence:FileWriteEvidence;submittedText?:string;coverUrl?:string}
type CoverAttempt={actor:number;url:string;evidence:FileWriteEvidence;state:'unknown'|'rejected'|'pending_pr'|'committed'|'unchanged'}
type CoverCandidate={key:string;path:'cover.jpg'|'cover.webp';url:string;fileSha:string;verified:boolean}
const sameEvidence=(a:FileWriteEvidence,b:FileWriteEvidence)=>a.repositoryId===b.repositoryId&&a.branch===b.branch&&a.path===b.path&&a.expectedHeadSha===b.expectedHeadSha&&a.expectedFileSha===b.expectedFileSha&&a.digest===b.digest
const confirmedFile=(result:ProfileResult)=>result.state==='file_committed'||result.state==='file_unchanged'
const kinds=['venture-config','venture-readme','venture-cover','venture-banner'] as const
const lock=(writes:Writes,kind:VentureWriteKind)=>{const record=writes.records[kind];return !!record&&record.state!=='confirmed'}
const pathFor=(action:ProfileAction):ProfilePath=>action.action==='save_profile'?'venture.config.yaml':action.action==='save_readme'?'README.md':(action.slot+'.'+action.format) as ProfilePath
const kindFor=(action:ProfileAction):VentureWriteKind=>action.action==='save_profile'?'venture-config':action.action==='save_readme'?'venture-readme':action.slot==='cover'?'venture-cover':'venture-banner'
const errorText=(e:unknown)=>readFailureText(e,'资料文件请求失败')
const sourceFor=(snapshot:ProfileSnapshot,path:string):ProfileFileState|undefined=>path==='venture.config.yaml'?snapshot.config:path==='README.md'?snapshot.readme:snapshot.images?.[path]
const shaFor=(snapshot:ProfileSnapshot,path:string)=>{const source=sourceFor(snapshot,path);return source&&source.state!=='blocked'?source.sha:undefined}
const draftBase=(snapshot:ProfileSnapshot,path:string):DraftBase=>({repositoryId:snapshot.repositoryId,branch:snapshot.branch,headSha:snapshot.headSha,fileSha:shaFor(snapshot,path)})
const sameFile=(base:DraftBase,snapshot:ProfileSnapshot,path:string)=>base.repositoryId===snapshot.repositoryId&&base.branch===snapshot.branch&&base.fileSha!==undefined&&base.fileSha===shaFor(snapshot,path)
const same=(a:VentureProfileFields|null,b:VentureProfileFields|null)=>a===null||b===null?a===b:['display-name','description','banner','cover'].every(key=>a[key as keyof VentureProfileFields]===b[key as keyof VentureProfileFields])
function seed(snapshot:ProfileSnapshot,owner:string,repo:string):Editor{
 const source=snapshot.config
 let profile:VentureProfileFields|null=null
 if(source&&source.state!=='blocked'){
  const doc=parseVentureDocument(source.text??null,owner,repo)
  if(doc.state==='config_missing')profile={'display-name':repo}
  else if(doc.state==='ready'||doc.state==='profile_only')profile={'display-name':doc.config['display-name']??repo,...(doc.config.description!==undefined?{description:doc.config.description}:{}),...ventureImages(doc.config)}
 }
 const readme=snapshot.readme
 return {snapshot,profile,description:snapshot.repositoryDescription??null,readme:readme&&readme.state!=='blocked'?(readme.text??''):null,stale:false}
}
function hex(bytes:ArrayBuffer){return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('')}
async function digest(bytes:Uint8Array){return hex(await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>))}
function base64(bytes:Uint8Array){let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s)}
// One deadline covers file preparation, the one POST and its readback. A timeout after
// starting the POST must keep the existing reconciliation lock.
function waitUpload<T>(promise:Promise<T>,deadline:number|undefined,message:string):Promise<T>{
 if(deadline===undefined)return promise
 let timer:number|undefined
 const timeout=new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error(message)),Math.max(0,deadline-Date.now()))})
 return Promise.race([promise,timeout]).finally(()=>window.clearTimeout(timer))
}
// Retain existing separators on unchanged lines, including mixed LF/CRLF files.
function readmeEdit(previous:string,value:string){
 const lines=previous.split(/\r\n|\r|\n/),seps=previous.match(/\r\n|\r|\n/g)??[],next=value.split('\n')
 let prefix=0,suffix=0
 while(prefix<lines.length&&prefix<next.length&&lines[prefix]===next[prefix])prefix++
 while(suffix<lines.length-prefix&&suffix<next.length-prefix&&lines[lines.length-1-suffix]===next[next.length-1-suffix])suffix++
 const fallback=seps.find(x=>x==='\r\n')??'\n'
 return next.map((line,i)=>i===next.length-1?line:line+(i<prefix?seps[i]??fallback:i>=next.length-suffix-1&&suffix?seps[lines.length-(next.length-i)]??fallback:fallback)).join('')
}
export default function ProfileFilesEditor({api,owner,repo,writes,interactionDirty,interactionLoading,interactionHead,onDirty,onSaved,autoOpen,readmeOnly=false,enabled=true,expectedActor,expectedRepositoryId}:{api:Partial<ProfileApi>;owner:string;repo:string;writes:Writes;interactionDirty:boolean;interactionLoading:boolean;interactionHead?:string;onDirty:(dirty:boolean)=>void;onSaved:()=>void;autoOpen:boolean;readmeOnly?:boolean;enabled?:boolean;expectedActor?:number;expectedRepositoryId?:number}){
 const [readmePreview,setReadmePreview]=useState(false)
 const [descriptionReceipt,setDescriptionReceipt]=useState<{actor:number;repositoryId:number;value:string}|null>(null),[descriptionCheck,setDescriptionCheck]=useState<{actor:number;repositoryId:number;digest:string;matches:boolean}|null>(null)
 const [imageError,setImageError]=useState<{slot:'cover'|'banner';message:string}|null>(null)
 const [open,setOpen]=useState(autoOpen),[editor,setEditor]=useState<Editor|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('')
 const [uploadStage,setUploadStage]=useState<'upload'|'cover-save'>('upload')
 const [receipts,setReceipts]=useState<Partial<Record<VentureWriteKind,Receipt>>>({}),[picked,setPicked]=useState<Picked|null>(null),[preparing,setPreparing]=useState(false),[recovery,setRecovery]=useState<Recovery|null>(null)
 // In-memory association only: durable reconciliation remains the original
 // venture-config record. Never infer the result of a reference from a file receipt.
 const [coverAttempt,setCoverAttempt]=useState<CoverAttempt|null>(null)
 const [coverSelection,setCoverSelection]=useState<{key:string;decoded:boolean}|null>(null)
 const read=useRef<AbortController|null>(null),check=useRef<AbortController|null>(null),prepare=useRef(false)
 const revisionRef=useRef(writes.revision);revisionRef.current=writes.revision
 const uploadDialog=useRef<HTMLDialogElement|null>(null),uploadRelease=useRef<(()=>void)|null>(null)
 const uploadFocus=useRef<{actor:number;repositoryId:number;owner:string;repo:string;slot:'cover'|'banner';previous:HTMLElement|null;head?:string}|null>(null)
 const active=enabled&&writes.canUseApp&&writes.actor!==null&&(!readmeOnly||writes.actor===expectedActor&&editor?.snapshot.repositoryId===expectedRepositoryId)&&editor?.snapshot.actorId===writes.actor?editor:null
 const live=useRef<Editor|null>(active);live.current=active
 const actorRef=useRef(writes.actor);actorRef.current=writes.actor
 const baseline=active?seed(active.snapshot,owner,repo):null
 const profileDirty=!!active&&!!baseline&&(!!active.profileConflict||!same(active.profile,baseline.profile))
 const readmeDirty=!!active&&!!baseline&&(!!active.readmeConflict||active.readme!==baseline.readme)
 const descriptionDirty=!!active&&!!baseline&&(!!active.descriptionConflict||active.description!==baseline.description)
 useEffect(()=>{onDirty(profileDirty||readmeDirty||descriptionDirty)},[onDirty,profileDirty,readmeDirty,descriptionDirty])
 useEffect(()=>()=>{read.current?.abort();check.current?.abort();uploadRelease.current?.()},[])
 useEffect(()=>()=>{if(picked?.url)URL.revokeObjectURL(picked.url)},[picked?.url])
 const load=async(actor:number,mode:'session'|'discard'|'after'|'after_description',result?:ProfileResult,previous?:Editor,upload?:{slot:'cover'|'banner';deadline:number},coverOnly=false):Promise<Editor|undefined>=>{
  if(!api.getProfileFiles)return
  read.current?.abort();const controller=new AbortController();read.current=controller;setLoading(true);setError('')
  try{
   const snapshot=await waitUpload(api.getProfileFiles(owner,repo,actor,controller.signal,readmeOnly),upload?.deadline,'图片结果回读超时，请重新读取资料核对。')
   if(controller.signal.aborted||actorRef.current!==actor)return
   if(readmeOnly&&snapshot.repositoryId!==expectedRepositoryId)throw Error('活动来源仓库身份已变化，请重新核验')
   const fresh={...seed(snapshot,owner,repo),revision:writes.revision}
   const merge=(prior:Editor|null):Editor=>{
    if(mode==='discard'||!prior||prior.snapshot.actorId!==actor)return fresh
    const priorBase=seed(prior.snapshot,owner,repo),keepProfile=!same(prior.profile,priorBase.profile),keepReadme=prior.readme!==priorBase.readme
    if(prior.snapshot.repositoryId!==snapshot.repositoryId)return {...prior,revision:writes.revision,stale:true}
    const targetOK=mode==='after'&&result&&(result.state==='file_committed'||result.state==='file_unchanged')&&
      snapshot.branch===prior.snapshot.branch&&!!snapshot.headSha&&snapshot.headSha===result.headSha&&shaFor(snapshot,result.path)===result.fileSha
    const savedProfile=!!targetOK&&result?.path==='venture.config.yaml'
    const savedReadme=!!targetOK&&result?.path==='README.md'
    const retainedCoverDraft=savedProfile&&coverOnly&&prior.profile&&fresh.profile?{...prior.profile,cover:fresh.profile.cover}:null
    const retainProfile=!savedProfile&&(keepProfile||!!prior.profileConflict)
    const retainReadme=!savedReadme&&(keepReadme||!!prior.readmeConflict)
    const headTrusted=!!targetOK||snapshot.branch===prior.snapshot.branch&&snapshot.headSha===prior.snapshot.headSha
    const conflict=(path:string,retain:boolean,existing?:DraftBase)=>{
     if(!retain)return undefined
     if(existing)return existing // Do not lose original evidence on another refresh or independent save.
     const base=draftBase(prior.snapshot,path)
     return headTrusted&&sameFile(base,snapshot,path)?undefined:base
    }
    const keepDescription=(prior.description!==priorBase.description||!!prior.descriptionConflict)&&!(mode==='after_description'&&fresh.description===prior.description)
    return {...fresh,description:keepDescription?prior.description:fresh.description,descriptionConflict:keepDescription&&(!!prior.descriptionConflict||fresh.description!==priorBase.description),profile:retainedCoverDraft??(retainProfile?prior.profile:fresh.profile),readme:retainReadme?prior.readme:fresh.readme,
      profileConflict:conflict('venture.config.yaml',retainProfile,prior.profileConflict),
      readmeConflict:conflict('README.md',retainReadme,prior.readmeConflict)}
   }
   if(previous){const merged=merge(previous);setEditor(merged);return merged}
   setEditor(merge);return fresh
  }catch(e){if(!controller.signal.aborted&&actorRef.current===actor){if(upload)setImageError({slot:upload.slot,message:errorText(e)});else setError(errorText(e));setEditor(old=>old?.snapshot.actorId===actor?{...old,stale:true}:null)}}
  finally{if(upload)controller.abort();if(read.current===controller){read.current=null;setLoading(false)}}
 }
 useEffect(()=>{
  read.current?.abort();check.current?.abort();setLoading(false);setError('');setRecovery(null);setDescriptionCheck(null);setDescriptionReceipt(null);setPicked(null);setCoverSelection(null);setReadmePreview(false);setImageError(null)
  if(!enabled||!open||!writes.canUseApp||writes.actor===null||readmeOnly&&writes.actor!==expectedActor)return
  void load(writes.actor,'session')
  return ()=>{read.current?.abort();check.current?.abort()}
 },[open,writes.actor,writes.revision,writes.canUseApp,api,owner,repo,enabled,readmeOnly,expectedActor,expectedRepositoryId])
 const seenInteractionHead=useRef<string|undefined>(undefined)
 useEffect(()=>{
  if(!enabled||!open||!writes.canUseApp||writes.actor===null||readmeOnly&&writes.actor!==expectedActor||interactionLoading||!interactionHead||writes.pending)return
  const previous=seenInteractionHead.current;seenInteractionHead.current=interactionHead
  if(previous&&previous!==interactionHead&&live.current?.snapshot.headSha!==interactionHead&&!read.current)void load(writes.actor,'session')
 },[open,writes.canUseApp,writes.actor,interactionHead,interactionLoading,writes.pending,enabled,expectedActor,readmeOnly])
 const pickedCurrent=!!picked&&!!active&&sameFile(picked.base,active.snapshot,picked.slot+'.'+picked.format)&&picked.base.headSha===active.snapshot.headSha
 const blocked=!active||loading||preparing||writes.pending||!writes.ready||active.revision!==writes.revision||active.stale||interactionDirty||interactionLoading||readmeOnly&&active.snapshot.headSha!==interactionHead
 // Restore after both readbacks, rather than racing the parent's revision.
 useEffect(()=>{
  const ticket=uploadFocus.current,dialog=uploadDialog.current
  if(!ticket)return
  if(ticket.actor!==writes.actor||ticket.owner!==owner||ticket.repo!==repo||active&&active.snapshot.repositoryId!==ticket.repositoryId){uploadFocus.current=null;return}
  if(!active||!dialog?.isConnected||preparing||loading||interactionLoading||writes.pending||dialog.open)return
  if(ticket.head&&!active.stale&&interactionHead&&interactionHead!==active.snapshot.headSha)return
  const picker=document.getElementById('profile-image-pick-'+ticket.slot),heading=document.getElementById('venture-image-'+ticket.slot+'-heading'),focused=document.activeElement
  if(focused&&focused!==document.body&&focused!==document.documentElement&&!dialog.contains(focused)&&focused!==ticket.previous&&focused!==picker&&focused!==heading){uploadFocus.current=null;return}
  const target=[ticket.previous,picker,heading].find(node=>node instanceof HTMLElement&&node.isConnected&&!node.matches(':disabled')&&!node.closest('[hidden],details:not([open])'))
  uploadFocus.current=null
  if(target instanceof HTMLElement)target.focus()
 },[active,preparing,loading,interactionLoading,interactionHead,writes.actor,writes.pending,owner,repo])
 const configLocked=['venture-init','venture-config','venture-member','venture-channel-sync'].some(kind=>lock(writes,kind as VentureWriteKind))
 const editProfile=!!active?.profile&&active.snapshot.canSaveProfile&&!active.profileConflict&&!blocked&&!configLocked
 const canSaveCover=editProfile&&active?.snapshot.canSaveFiles===true&&!lock(writes,'venture-cover')
 const editReadme=active?.readme!==null&&active?.snapshot.canSaveFiles===true&&!active.readmeConflict&&!blocked&&!lock(writes,'venture-readme')
 const editDescription=!!active&&active.description!==null&&active.snapshot.canSaveDescription===true&&!!api.saveRepositoryDescription&&!active.descriptionConflict&&!blocked&&!lock(writes,'venture-description')
 async function submitDescription(){
  const prior=live.current,actor=writes.actor
  if(!prior||actor===null||!api.saveRepositoryDescription||!editDescription||prepare.current||!descriptionDirty||prior.description===null||prior.snapshot.repositoryDescription===undefined||!validVentureDescriptionChange(prior.description)||!window.confirm('确认保存 GitHub 仓库简介？'))return
  const value=prior.description
  prepare.current=true;setPreparing(true);setError('');setDescriptionReceipt(null);setDescriptionCheck(null)
  try{
   const evidence={repositoryId:prior.snapshot.repositoryId,digest:await digest(new TextEncoder().encode(value))}
   if(live.current!==prior||actorRef.current!==actor)return
   const job=writes.begin('venture-description',{state:'pending',descriptionEvidence:evidence},false,actor);if(!job)return
   try{
    await api.saveRepositoryDescription(owner,repo,actor,evidence.repositoryId,prior.snapshot.repositoryDescription,value,job.controller.signal)
    if(!writes.isCurrent(job))return
    if(!writes.persist(job,{state:'confirmed',source:'https://github.com/'+owner+'/'+repo,descriptionEvidence:evidence}))return
    setDescriptionReceipt({actor,repositoryId:evidence.repositoryId,value});await load(actor,'after_description',undefined,prior)
    if(writes.isCurrent(job))onSaved()
   }catch(e){if(writes.isCurrent(job)){if(e instanceof Error&&'outcomeUnknown' in e&&e.outcomeUnknown===false)writes.clear('venture-description',job);setError(writeFailureText(e,'保存项目介绍',!(e instanceof Error&&'outcomeUnknown' in e&&e.outcomeUnknown===false),'资料文件请求失败'));setEditor(old=>old?{...old,stale:true}:old)}}
   finally{writes.finish(job)}
  }catch(e){if(actorRef.current===actor)setError(errorText(e))}
  finally{prepare.current=false;setPreparing(false)}
 }
 async function checkDescription(){
  const actor=writes.actor,evidence=writes.records['venture-description']?.descriptionEvidence
  if(actor===null||!evidence||!api.getProfileFiles||!writes.ready||writes.pending||prepare.current)return
  read.current?.abort();const controller=new AbortController();read.current=controller;setLoading(true);setError('');setDescriptionCheck(null)
  try{const snapshot=await api.getProfileFiles(owner,repo,actor,controller.signal);if(snapshot.repositoryId!==evidence.repositoryId||snapshot.repositoryDescription===undefined)throw Error('原仓库简介身份无法核验');const matches=await digest(new TextEncoder().encode(snapshot.repositoryDescription))===evidence.digest;if(!controller.signal.aborted&&actorRef.current===actor)setDescriptionCheck({actor,repositoryId:evidence.repositoryId,digest:evidence.digest,matches})}
  catch(e){if(!controller.signal.aborted&&actorRef.current===actor)setError(errorText(e))}
  finally{if(read.current===controller){read.current=null;setLoading(false)}}
 }
 const prepareProfile=()=>{
  if(!active?.profile||active.profileConflict||!active.snapshot.config||active.snapshot.config.state==='blocked')return null
  try{return prepareVentureProfilePatch(active.snapshot.config.text??null,active.profile,owner,repo)}catch{return null}
 }
 const prepared=prepareProfile()
 // The native modal blocks the entire document, including host navigation and theme/session controls.
 function beginUpload(slot:'cover'|'banner'){
  const candidate=uploadDialog.current
  if(!candidate||candidate.open||typeof candidate.showModal!=='function')throw Error('当前浏览器无法安全阻断上传期间的操作，请使用支持的浏览器。')
  const dialog:HTMLDialogElement=candidate
  const previous=document.activeElement instanceof HTMLElement&&dialog.parentElement?.contains(document.activeElement)?document.activeElement:null
  const source=live.current
  uploadFocus.current=null
  dialog.showModal()
  dialog.querySelector<HTMLElement>('[role="status"]')?.focus()
  const leave=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  const outside=(event:Event)=>{if(!(event.target instanceof Node)||!dialog.contains(event.target)){event.preventDefault();event.stopImmediatePropagation()}}
  const keys=(event:KeyboardEvent)=>{event.stopImmediatePropagation();event.preventDefault()}
  const events=['click','auxclick','pointerdown','submit','input','change','contextmenu'] as const
  for(const type of events)window.addEventListener(type,outside,true)
  window.addEventListener('keydown',keys,true)
  window.addEventListener('keyup',keys,true)
  window.addEventListener('beforeunload',leave)
  function release(head?:string){
   if(uploadRelease.current!==release)return
   uploadRelease.current=null
   for(const type of events)window.removeEventListener(type,outside,true)
   window.removeEventListener('keydown',keys,true)
   window.removeEventListener('keyup',keys,true)
   window.removeEventListener('beforeunload',leave)
   if(dialog.open)dialog.close()
   if(source&&dialog.isConnected)uploadFocus.current={actor:source.snapshot.actorId,repositoryId:source.snapshot.repositoryId,owner,repo,slot,previous,head}
  }
  uploadRelease.current=release
  return release
 }
 // A cover reference is built from the verified snapshot, never the editable profile draft.
 function coverPatch(snapshot:ProfileSnapshot,url:string){
  const fields=seed(snapshot,owner,repo).profile
  if(!fields||!snapshot.canSaveProfile||!snapshot.canSaveFiles||snapshot.protectedBranch||snapshot.branch!=='main'||!snapshot.headSha||!snapshot.config||snapshot.config.state==='blocked')return null
  const profile={...fields,cover:url}
  try{return {profile,text:prepareVentureProfilePatch(snapshot.config.text??null,profile,owner,repo).text}}catch{return null}
 }
 const sourceOf=(result:ProfileResult)=>result.prUrl??result.branchUrl??(result.commitSha?'https://github.com/'+owner+'/'+repo+'/commit/'+result.commitSha:undefined)
 async function submit(action:ProfileAction,sourceBytes:Uint8Array|(()=>Promise<Uint8Array>),coverReference=false){
  const prior=live.current,actor=writes.actor,kind=kindFor(action),path=pathFor(action)
  if(!prior||actor===null||!api.writeProfileFile||blocked||prepare.current||lock(writes,kind)||!prior.snapshot.headSha||prior.snapshot.branch!=='main')return
  const fileSha=shaFor(prior.snapshot,path)
  if(fileSha===undefined||action.action==='save_profile'&&(!prior.snapshot.canSaveProfile||configLocked||prior.profileConflict)||action.action==='save_readme'&&prior.readmeConflict||action.action!=='save_profile'&&!prior.snapshot.canSaveFiles)return
  const coverUpload=action.action==='upload_profile_image'&&action.slot==='cover'
  if((coverUpload||coverReference)&&!canSaveCover)return
  const confirmation=coverUpload?(fileSha?'确认替换图片并保存为项目封面？':'确认上传图片并保存为项目封面？'):coverReference?'确认将已核验的图片保存为项目封面？':action.action==='upload_profile_image'?(fileSha?'确认替换 '+path+' 并提交到项目？':'确认上传 '+path+' 并提交到项目？'):action.action==='save_profile'?'确认保存项目资料？':'确认保存详细介绍？'
  if(!window.confirm(confirmation))return
  prepare.current=true;setPreparing(true);setError('')
  const imageSlot=coverReference?'cover':action.action==='upload_profile_image'?action.slot:null
  const revision=writes.revision
  const upload=imageSlot?{slot:imageSlot,deadline:Date.now()+90000}:undefined
  const report=(message:string)=>imageSlot?setImageError({slot:imageSlot,message}):setError(message)
  const referenceState=(url:string,evidence:FileWriteEvidence,state:CoverAttempt['state'])=>setCoverAttempt({actor,url,evidence,state})
  const referenceResult=(url:string,evidence:FileWriteEvidence,result:ProfileResult)=>{
   const state=result.state==='file_committed'?'committed':result.state==='file_unchanged'?'unchanged':result.state==='awaiting_pr_merge'?'pending_pr':'unknown'
   referenceState(url,evidence,state)
  }
  const reportReference=(state:'unknown'|'rejected'|'pending_pr',detail='')=>report(
   (state==='unknown'?'封面引用写入结果未知，请先核查，不要重复提交。':state==='pending_pr'?'封面引用已提交，等待审核合并。':'本次封面尚未保存。')+(detail?' '+detail:''))

  let release:((head?:string)=>void)|undefined,focusHead:string|undefined
  try{
   if(imageSlot){setImageError(null);setUploadStage(coverReference?'cover-save':'upload');release=beginUpload(imageSlot)}
   const bytes=typeof sourceBytes==='function'?await waitUpload(sourceBytes(),upload?.deadline,'读取图片超时，未提交文件。'):sourceBytes
   if(live.current!==prior||actorRef.current!==actor||release&&uploadRelease.current!==release)return
   if(action.action==='upload_profile_image')action={...action,content:base64(bytes)}
   const expectedDigest=await waitUpload(digest(bytes),upload?.deadline,'准备图片超时，未提交文件。')
   if(live.current!==prior||actorRef.current!==actor||release&&uploadRelease.current!==release)return
   if(upload&&Date.now()>=upload.deadline)throw Error('准备图片超时，未提交文件。')
   const evidence:FileWriteEvidence={repositoryId:prior.snapshot.repositoryId,branch:'main',path,expectedHeadSha:prior.snapshot.headSha,expectedFileSha:fileSha,digest:expectedDigest}
   const job=writes.begin(kind,{state:'pending',fileEvidence:evidence},false,actor)
   if(!job)return
   const referenceUrl=coverReference&&action.action==='save_profile'?action.profile.cover:undefined
   if(referenceUrl)referenceState(referenceUrl,evidence,'unknown')
   try{
    const result=await waitUpload(api.writeProfileFile(owner,repo,actor,evidence,action,job.controller.signal),upload?.deadline,referenceUrl?'保存封面超时，写入结果未知，请先核查。':'图片上传超时，写入结果未知，请先核查。')
    if(!writes.isCurrent(job))return
    const source=sourceOf(result)
    const unknown=result.state==='file_unknown'||result.state==='partial_failure'
    if(result.state==='file_unchanged'){if(!writes.clear(kind,job))return}
    else if(!writes.persist(job,{state:unknown?'pending':result.state==='awaiting_pr_merge'?'pending_pr':'confirmed',...(source?{source}:{}),fileEvidence:evidence}))return
    const submittedText=action.action==='upload_profile_image'?undefined:new TextDecoder().decode(bytes)
    setReceipts(old=>({...old,[kind]:{actor,result,evidence,submittedText,...(coverReference&&action.action==='save_profile'?{coverUrl:action.profile.cover}:{})}}))
    if(referenceUrl)referenceResult(referenceUrl,evidence,result)
    if(unknown||result.state==='awaiting_pr_merge'){
     if(referenceUrl)reportReference(unknown?'unknown':'pending_pr')
     if(unknown)await load(actor,'session',undefined,undefined,upload)
     return
    }
    let next=prior
    if(action.action==='upload_profile_image'&&result.url&&prior.profile){
     if(coverUpload)setCoverAttempt(old=>old?.actor===actor&&old.evidence.repositoryId===evidence.repositoryId?null:old)
     next={...prior,profile:{...prior.profile,[action.slot]:result.url}};setEditor(next);setPicked(null)
    }else if(coverReference&&action.action==='save_profile'&&prior.profile){
     next={...prior,profile:{...prior.profile,cover:action.profile.cover}}
    }
    const observed=await load(actor,'after',result,next,upload,coverReference)
    if(!writes.isCurrent(job))return
    if(coverUpload&&result.url&&upload){
     const url=result.url
     const failCover=(message:string)=>report('图片已上传，本次封面引用尚未提交。'+message)
     // A confirmed upload is not permission to write a changed or unverified config.
     if(!observed||observed.stale||observed.profileConflict||observed.snapshot.repositoryId!==evidence.repositoryId||
       observed.snapshot.actorId!==actor||observed.snapshot.headSha!==result.headSha||shaFor(observed.snapshot,path)!==result.fileSha||
       !sameFile(draftBase(prior.snapshot,'venture.config.yaml'),observed.snapshot,'venture.config.yaml')){
      failCover('请重新读取并核验后，只保存封面引用。')
      if(result.state==='file_committed'){focusHead=result.headSha;onSaved()}return
     }
     const patch=coverPatch(observed.snapshot,url),configSha=shaFor(observed.snapshot,'venture.config.yaml')
     if(!patch||configSha===undefined){failCover('请核对项目资料的权限及版本。');if(result.state==='file_committed'){focusHead=result.headSha;onSaved()}return}
     let configDigest:string
     try{configDigest=await waitUpload(digest(new TextEncoder().encode(patch.text)),upload.deadline,'保存封面准备超时，请继续保存封面。')}
     catch(e){failCover(errorText(e));if(writes.isCurrent(job)&&result.state==='file_committed'){focusHead=result.headSha;onSaved()}return}
     if(!writes.isCurrent(job)||actorRef.current!==actor||revisionRef.current!==revision||uploadRelease.current!==release||Date.now()>=upload.deadline){if(writes.isCurrent(job)){failCover('请重新核验后继续保存封面。');if(result.state==='file_committed'){focusHead=result.headSha;onSaved()}}return}
     setUploadStage('cover-save')
     const configEvidence:FileWriteEvidence={repositoryId:evidence.repositoryId,branch:'main',path:'venture.config.yaml',expectedHeadSha:result.headSha!,expectedFileSha:configSha,digest:configDigest}
     // Release only the in-memory flight of the confirmed file; its durable receipt remains.
     // The modal and prepare gate span both phases, and begin rechecks actor and file locks.
     writes.finish(job)
     const configJob=writes.begin('venture-config',{state:'pending',fileEvidence:configEvidence},false,actor)
     if(!configJob){failCover('请核查原项目资料操作后继续保存。');if(result.state==='file_committed'){focusHead=result.headSha;onSaved()}return}
     referenceState(url,configEvidence,'unknown')
     try{
      const saved=await waitUpload(api.writeProfileFile(owner,repo,actor,configEvidence,{action:'save_profile',profile:patch.profile},configJob.controller.signal),upload.deadline,'保存封面超时，写入结果未知，请先核查。')
      if(!writes.isCurrent(configJob))return
      const source=sourceOf(saved),unknown=saved.state==='file_unknown'||saved.state==='partial_failure'
      if(saved.state==='file_unchanged'){if(!writes.clear('venture-config',configJob))return}
      else if(!writes.persist(configJob,{state:unknown?'pending':saved.state==='awaiting_pr_merge'?'pending_pr':'confirmed',...(source?{source}:{}),fileEvidence:configEvidence}))return
      setReceipts(old=>({...old,'venture-config':{actor,result:saved,evidence:configEvidence,submittedText:patch.text,coverUrl:url}}))
      referenceResult(url,configEvidence,saved)
      if(!confirmedFile(saved)){
       reportReference(unknown?'unknown':'pending_pr')
       if(unknown)await load(actor,'session',undefined,undefined,upload)
       return
      }
      const checked=await load(actor,'after',saved,observed,upload,true)
      if(!writes.isCurrent(configJob))return
      if(!checked||checked.stale||checked.snapshot.repositoryId!==evidence.repositoryId||checked.snapshot.headSha!==saved.headSha||shaFor(checked.snapshot,'venture.config.yaml')!==saved.fileSha||
        seed(checked.snapshot,owner,repo).profile?.cover!==url)report('封面引用已提交，当前生效状态尚未确认，请重新读取资料。')
      else{setImageError(null);focusHead=saved.headSha}
      if(result.state==='file_committed'||saved.state==='file_committed')onSaved()
     }catch(e){
      if(writes.isCurrent(configJob)){
       const rejected=e instanceof Error&&'outcomeUnknown' in e&&e.outcomeUnknown===false
       const cleared=rejected&&writes.clear('venture-config',configJob)
       if(cleared)referenceState(url,configEvidence,'rejected')
       reportReference(cleared?'rejected':'unknown',writeFailureText(e,'保存封面',!cleared,'资料文件请求失败'))
       setEditor(old=>old?{...old,stale:true}:old)
       if(result.state==='file_committed'){focusHead=result.headSha;onSaved()}
      }
     }finally{writes.finish(configJob);configJob.controller.abort()}
     return
    }
    if(coverReference&&action.action==='save_profile'&&confirmedFile(result)){
     if(observed&&!observed.stale&&observed.snapshot.headSha===result.headSha&&shaFor(observed.snapshot,'venture.config.yaml')===result.fileSha&&seed(observed.snapshot,owner,repo).profile?.cover===action.profile.cover)setCoverSelection(null)
     else report('封面引用已提交，当前生效状态尚未确认，请重新读取资料。')
    }
    if(result.state==='file_committed'&&writes.isCurrent(job)){focusHead=result.headSha;onSaved()}
   }catch(e){
    if(writes.isCurrent(job)){
     const rejected=e instanceof Error&&'outcomeUnknown' in e&&e.outcomeUnknown===false
     const cleared=rejected&&writes.clear(kind,job)
     if(referenceUrl){
      if(cleared)referenceState(referenceUrl,evidence,'rejected')
      reportReference(cleared?'rejected':'unknown',writeFailureText(e,'保存封面',!cleared,'资料文件请求失败'))
     }else report(writeFailureText(e,imageSlot?'上传图片':'保存',!rejected,'资料文件请求失败'))
     setEditor(old=>old?{...old,stale:true}:old)
    }
   }finally{writes.finish(job);if(upload)job.controller.abort()}
  }catch(e){if(actorRef.current===actor)report(errorText(e))}
  finally{prepare.current=false;release?.(focusHead);setPreparing(false)}
 }
 function changeField(key:keyof VentureProfileFields,value:string){
  if(!editProfile||prepare.current)return
  setEditor(old=>{if(!old?.profile)return old;const profile={...old.profile};if((key==='cover'||key==='banner')&&!value)delete profile[key];else profile[key]=value;return {...old,profile}})
 }
 function discardSelection(slot:'cover'|'banner'){
  if(prepare.current||blocked)return false
  if(picked?.slot!==slot)return true
  if(!window.confirm('放弃当前待上传的图片，继续？'))return false
  setPicked(null);setImageError(null);return true
 }
 function choose(slot:'cover'|'banner',file?:File){
  if(!file||!active||blocked||prepare.current||!active.snapshot.canSaveFiles||lock(writes,slot==='cover'?'venture-cover':'venture-banner'))return
  const format=/\.jpe?g$/i.test(file.name)?'jpg':/\.webp$/i.test(file.name)?'webp':null
  if(!format||file.size<1||file.size>1048576||file.type&&file.type!==(format==='jpg'?'image/jpeg':'image/webp')){setImageError({slot,message:'仅支持 JPG 或静态有损 WebP，图片大小不超过 1 MB'});return}
  if(picked&&picked.slot!==slot&&!window.confirm('放弃另一组待上传的图片，继续选择？'))return
  try{const url=URL.createObjectURL(file);setError('');setImageError(null);setPicked({file,slot,format,url,decoded:false,base:draftBase(active.snapshot,slot+'.'+format)})}catch{setImageError({slot,message:'无法预览所选图片'})}
 }
 async function upload(){
  if(!picked?.decoded||!pickedCurrent||blocked||!active||!active.snapshot.canSaveFiles||prepare.current||picked.slot==='cover'&&!canSaveCover)return
  const selected=picked,expected=shaFor(active.snapshot,selected.slot+'.'+selected.format)
  if(expected===undefined)return
  // Confirmation and the synchronous prepare gate in submit precede even the file read.
  await submit({action:'upload_profile_image',slot:selected.slot,format:selected.format,content:'',replace:expected!==null},async()=>new Uint8Array(await selected.file.arrayBuffer()))
 }
 async function checkOriginal(kind:VentureWriteKind){
  const record=writes.records[kind],actor=writes.actor,e=record?.fileEvidence
  if(!enabled||!e||actor===null||readmeOnly&&(actor!==expectedActor||e.repositoryId!==expectedRepositoryId)||!writes.ready||writes.pending||!api.checkProfileFile||check.current)return
  const controller=new AbortController();check.current=controller;setError('');setRecovery(null)
  const commit=/\/commit\/([a-f0-9]{40})$/.exec(record.source??'')?.[1]
  try{
   const result=await api.checkProfileFile(owner,repo,actor,e,commit,controller.signal)
   if(!controller.signal.aborted&&actorRef.current===actor)setRecovery({key:JSON.stringify([kind,e,record.source]),check:result})
  }catch(e){if(!controller.signal.aborted)setError(errorText(e))}
  finally{if(check.current===controller)check.current=null}
 }
 const visibleReceiptEntries=kinds.flatMap(kind=>{const receipt=receipts[kind];return receipt&&receipt.actor===writes.actor&&!writes.checking&&(!active||active.snapshot.repositoryId===receipt.evidence.repositoryId)?[{kind,receipt}]:[]})
 const visibleReceipts=visibleReceiptEntries.map(({receipt})=>receipt.result)
 const github='https://github.com/'+owner+'/'+repo
 const coverCandidates:CoverCandidate[]=active?.snapshot.headSha&&active.snapshot.canSaveFiles&&baseline?.profile?(['cover.jpg','cover.webp'] as const).flatMap(path=>{
  const file=active.snapshot.images?.[path]
  if(file?.state!=='ready'||!file.sha)return []
  const url='https://raw.githubusercontent.com/'+owner+'/'+repo+'/'+active.snapshot.headSha+'/'+path
  const previous=receipts['venture-cover']
  const verified=previous&&previous.actor===writes.actor&&previous.evidence.repositoryId===active.snapshot.repositoryId&&confirmedFile(previous.result)&&previous.result.headSha===active.snapshot.headSha&&previous.result.fileSha===file.sha&&previous.result.path===path&&previous.result.url===url
  if(baseline.profile?.cover===url||previous&&previous.actor===writes.actor&&previous.evidence.repositoryId===active.snapshot.repositoryId&&confirmedFile(previous.result)&&previous.result.url===baseline.profile?.cover&&previous.result.path===path&&previous.result.fileSha===file.sha)return []
  return [{key:JSON.stringify([writes.actor,active.snapshot.repositoryId,active.snapshot.headSha,path,file.sha]),path,url,fileSha:file.sha,verified:!!(file.recoverable||verified)}]
 }):[]
 const selectedCover=coverCandidates.find(c=>c.key===coverSelection?.key)
 // Ordinary settings reads only enumerate pinned tree metadata. An explicit
 // candidate choice checks its bytes at the same root, before offering save.
 async function selectCoverCandidate(candidate:CoverCandidate){
  const prior=live.current,actor=writes.actor,revision=writes.revision
  if(!prior||actor===null||!canSaveCover||picked||prepare.current||read.current||!api.getProfileFiles)return
  setCoverSelection(null);setImageError(null)
  if(candidate.verified){setCoverSelection({key:candidate.key,decoded:false});return}
  const controller=new AbortController();read.current=controller;setLoading(true)
  try{
   const snapshot=await api.getProfileFiles(owner,repo,actor,controller.signal,false,candidate.path)
   if(controller.signal.aborted||actorRef.current!==actor||revisionRef.current!==revision||live.current!==prior)return
   const image=snapshot.images?.[candidate.path]
   if(snapshot.actorId!==actor||snapshot.repositoryId!==prior.snapshot.repositoryId||snapshot.branch!=='main'||snapshot.headSha!==prior.snapshot.headSha||
     !snapshot.canSaveProfile||!snapshot.canSaveFiles||snapshot.protectedBranch||!sameFile(draftBase(prior.snapshot,'venture.config.yaml'),snapshot,'venture.config.yaml')||
     image?.state!=='ready'||image.sha!==candidate.fileSha||image.recoverable!==true){
    setImageError({slot:'cover',message:'图片或项目资料版本无法核验，请重新读取后选择。'});return
   }
   setCoverSelection({key:candidate.key,decoded:false})
  }catch(e){if(!controller.signal.aborted&&actorRef.current===actor)setImageError({slot:'cover',message:errorText(e)})}
  finally{if(read.current===controller){read.current=null;setLoading(false)}}
 }
 function recoverCover(){
  if(!active||!canSaveCover||picked||!selectedCover||!coverSelection?.decoded||prepare.current)return
  const patch=coverPatch(active.snapshot,selectedCover.url)
  if(patch)void submit({action:'save_profile',profile:patch.profile},new TextEncoder().encode(patch.text),true)
 }
 function matchingReceipt(kind:VentureWriteKind){
  const record=writes.records[kind],receipt=receipts[kind],e=record?.fileEvidence
  return record&&e&&receipt&&receipt.actor===writes.actor&&sameEvidence(receipt.evidence,e)&&sourceOf(receipt.result)===record.source&&
   (record.state==='pending_pr'&&receipt.result.state==='awaiting_pr_merge'||record.state==='pending'&&(receipt.result.state==='file_unknown'||receipt.result.state==='partial_failure'))?receipt:null
 }
 const pendingProfile=writes.records['venture-config']?.state==='pending_pr'&&writes.records['venture-config']?.fileEvidence?.repositoryId===active?.snapshot.repositoryId
 const profileMatchesPending=!!pendingProfile&&!!active&&!active.stale&&!loading&&active.revision===writes.revision&&!!prepared&&matchingReceipt('venture-config')?.submittedText===prepared.text
 function conflictActions(path:'venture.config.yaml'|'README.md',original:DraftBase,label:string){
  if(!active)return null
  const current=active.snapshot,canAdopt=sameFile(original,current,path)&&!!current.headSha
  const disabled=loading||preparing||writes.pending||!writes.ready||active.stale||active.revision!==writes.revision
  function resolve(adopt:boolean){
   if(disabled||adopt&&!canAdopt||!window.confirm(adopt?'确认已核对原版本与当前版本，保留草稿并采用当前版本？':'放弃此文件的原草稿，使用当前文件内容？'))return
   setEditor(old=>{
    if(!old||old!==active)return old
    const fresh=seed(old.snapshot,owner,repo)
    return path==='venture.config.yaml'?{...old,profile:adopt?old.profile:fresh.profile,profileConflict:undefined}:{...old,readme:adopt?old.readme:fresh.readme,readmeConflict:undefined}
   })
  }
  return <div className={styles.profileReceipt}>
   {original.headSha&&<a href={github+'/blob/'+original.headSha+'/'+path} target="_blank" rel="noreferrer">原版本 {original.headSha.slice(0,7)}</a>}{' '}
   {current.headSha&&<a href={github+'/blob/'+current.headSha+'/'+path} target="_blank" rel="noreferrer">当前版本 {current.headSha.slice(0,7)}</a>}
   {canAdopt&&<button type="button" disabled={disabled} onClick={()=>resolve(true)}><CheckIcon/>核对并采用{label}新版本</button>}
   <button type="button" disabled={disabled} onClick={()=>resolve(false)}><RefreshIcon/>使用当前{label}</button>
  </div>
 }

 const fileLabel=(path:string)=>path==='README.md'?'详细介绍':path==='venture.config.yaml'?'项目资料':path.startsWith('banner.')?'横幅':'封面'
 function recoveryFor(selected:VentureWriteKind){
    return kinds.filter(kind=>kind===selected&&(!readmeOnly||kind==='venture-readme')).map(kind=>{
   const record=writes.records[kind],e=record?.fileEvidence
   if(!e||record.state==='confirmed'||writes.checking||readmeOnly&&(writes.actor!==expectedActor||e.repositoryId!==expectedRepositoryId))return null
   const key=JSON.stringify([kind,e,record.source]),checked=recovery?.key===key?recovery.check:null
   const pendingPr=record.state==='pending_pr',prUrl=pendingPr&&record.source&&record.source.toLowerCase().startsWith(github.toLowerCase()+'/pull/')&&/^\d+$/.test(record.source.slice(github.length+6))?record.source:null
   const disabled=!writes.ready||writes.pending||preparing||!!active&&active.snapshot.repositoryId!==e.repositoryId
   const receipt=matchingReceipt(kind)
   return <div key={kind} role="status" className={styles.profileReceipt+' '+styles.receiptNotice}>
    <strong>{fileLabel(e.path)}：{pendingPr?'修改已提交，等待审核合并':'写入结果待核查，不能重复提交'}</strong>
    <p>{pendingPr?'在 GitHub 审核并合并后，修改将生效。':'暂时无法确认修改结果，请先核查。'}</p>
    {active&&active.snapshot.repositoryId!==e.repositoryId&&<p>原操作的项目身份已变化，请在 GitHub 核查原项目。</p>}
    <div className={styles.receiptActions}>
     {prUrl?<a className={styles.receiptPrimary} href={prUrl} target="_blank" rel="noreferrer">查看修改申请</a>:pendingPr&&<a href={github+'/blob/'+e.expectedHeadSha+'/'+e.path} target="_blank" rel="noreferrer">查看原文件</a>}
     <button className={pendingPr?undefined:styles.primaryAction} type="button" disabled={disabled} onClick={()=>void checkOriginal(kind)}><RefreshIcon/>{pendingPr?'核查修改结果':'核查文件结果'}</button>
     {!pendingPr&&record.source&&<a href={record.source} target="_blank" rel="noreferrer">查看原提交</a>}
    </div>
    {checked&&<p>{checked.currentMatches?'当前文件与原提交内容一致':'当前文件与原提交内容不同或不存在，尚未确认生效'}。{checked.commitMatches!==undefined?(checked.commitMatches?'原提交文件内容一致。':'原提交文件内容不同。'):''}此核查不证明原请求的因果结果。{pendingPr&&!checked.currentMatches&&'请查看修改申请。'}</p>}
    <details className={styles.secondaryDetails}><summary>核查与恢复</summary>
     <div className={styles.receiptActions}><a href={github+'/blob/'+e.expectedHeadSha+'/'+e.path} target="_blank" rel="noreferrer">查看原文件</a>
      <a href={github+'/blob/main/'+e.path} target="_blank" rel="noreferrer">查看当前文件</a>
      {receipt?.result.commitSha&&<a href={github+'/commit/'+receipt.result.commitSha} target="_blank" rel="noreferrer">查看文件提交</a>}
      {receipt?.result.error&&<p>{receipt.result.error}</p>}
      <button type="button" disabled={disabled} onClick={()=>{if(window.confirm('确认已在 GitHub 核查原文件、提交及审核状态，只解除核查锁？')&&writes.clear(kind)){if(receipt)setReceipts(old=>old[kind]===receipt?{...old,[kind]:undefined}:old);setRecovery(null);if(writes.actor!==null)void load(writes.actor,'session')}}}><CheckIcon/>人工核查后解除文件锁</button>
     </div>
    </details></div>
  })
 }
 function imageReceiptMessage(result:ProfileResult){
  const slot=result.path.startsWith('cover.')?'cover':result.path.startsWith('banner.')?'banner':null
  if(!slot||!result.url)return '文件已保存'
  const current=active&&!active.stale&&!loading&&active.revision===writes.revision&&baseline?.profile?.[slot]===result.url
  if(slot==='cover'){
   const image=receipts['venture-cover'],record=writes.records['venture-config']
   const attempt=coverAttempt&&image&&coverAttempt.actor===writes.actor&&coverAttempt.actor===image.actor&&coverAttempt.evidence.repositoryId===image.evidence.repositoryId&&coverAttempt.url===result.url?coverAttempt:null
   const bound=!!attempt&&!!record?.fileEvidence&&sameEvidence(record.fileEvidence,attempt.evidence)
   // A current matching reference does not settle the causal outcome of an
   // unresolved request. A different configuration lock must not be attributed
   // to this image either.
   if(attempt?.state==='unknown'&&(!record||bound))return '图片已上传，封面引用写入结果未知，请先核查'
   if(attempt?.state==='pending_pr'&&bound&&record?.state==='pending_pr')return '图片已上传，封面引用待审核合并'
   if(record&&record.state!=='confirmed')return '图片已上传，封面引用尚待核验'
   if(current)return '封面已保存'
   if(attempt?.state==='committed'||attempt?.state==='unchanged'||attempt?.state==='pending_pr')return attempt.state==='unchanged'?'封面引用内容未变化，当前生效状态尚待核验':'封面引用已提交，当前生效状态尚待核验'
   if(attempt?.state==='unknown')return '图片已上传，原封面引用写入结果未确认'
   if(attempt?.state==='rejected')return '图片已上传，本次封面尚未保存'
   return '图片已上传，本次封面引用尚未提交'
  }
  if(current)return '图片已上传，项目资料已引用'
  if(active&&!active.stale&&active.profile?.[slot]===result.url)return '图片已上传，保存项目资料后生效'
  return '图片文件已上传'
 }
 function receiptFor(path:string){
    return visibleReceiptEntries.filter(({kind,receipt})=>matchingReceipt(kind)!==receipt).map(({receipt})=>receipt.result).filter(r=>r.path===path||(path==='cover'&&r.path.startsWith('cover.'))||(path==='banner'&&r.path.startsWith('banner.'))).map(visibleReceipt=><div key={visibleReceipt.path} role="status" className={styles.profileReceipt}><p>{fileLabel(visibleReceipt.path)}：{visibleReceipt.state==='file_committed'?(imageReceiptMessage(visibleReceipt)):visibleReceipt.state==='file_unchanged'?(visibleReceipt.path.startsWith('cover.')?imageReceiptMessage(visibleReceipt):'文件内容未变化'):visibleReceipt.state==='awaiting_pr_merge'?'修改已提交，等待合并后生效':'修改结果尚未确认，请先核查'}</p>
   {visibleReceipt.commitSha&&<a href={github+'/commit/'+visibleReceipt.commitSha} target="_blank" rel="noreferrer">查看文件提交</a>}
   {visibleReceipt.prUrl&&<a href={visibleReceipt.prUrl} target="_blank" rel="noreferrer">查看修改申请</a>}
   {visibleReceipt.url&&<label className={styles.formField}>图片文件链接<input readOnly value={visibleReceipt.url} onFocus={e=>e.currentTarget.select()}/></label>}
   {visibleReceipt.error&&<p>{visibleReceipt.error}</p>}
  </div>)
 }
 function selectedPreview(slot:'cover'|'banner'){
  if(picked?.slot!==slot)return null
  const selected=picked
  return {media:<img key={selected.url} className={styles.imagePreview} src={selected.url} alt="本地待上传图片预览" onLoad={event=>{
   const {naturalWidth:w,naturalHeight:h}=event.currentTarget
   if(prepare.current)return
   if(!w||!h||w>4096||h>4096||w*h>16000000){setPicked(old=>old?.url===selected.url?null:old);setImageError({slot,message:'图片尺寸超出限制'});return}
   setPicked(old=>old?.url===selected.url?{...old,decoded:true}:old)
  }} onError={()=>{if(!prepare.current){setPicked(old=>old?.url===selected.url?null:old);setImageError({slot,message:'图片无法解码'})}}}/>,caption:<p role="status">待上传 · {selected.file.name}（{selected.file.size} 字节）</p>}
 }
 function imageUpload(slot:'cover'|'banner'){
  const kind=slot==='cover'?'venture-cover':'venture-banner',label=slot==='cover'?'封面':'横幅'
  const selected=picked?.slot===slot,canFiles=active?.snapshot.canSaveFiles===true,disabled=blocked||!canFiles||lock(writes,kind)
  const inputId='profile-image-file-'+slot
  return <div className={styles.imageUpload}>
   {canFiles&&<>
    <input hidden id={inputId} aria-label={'选择项目'+label} type="file" accept=".jpg,.jpeg,.webp,image/jpeg,image/webp" disabled={disabled} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';choose(slot,file)}}/>
    <button type="button" id={'profile-image-pick-'+slot} aria-label={(selected?'重新选择':active?.profile?.[slot]?'替换':'选择')+'项目'+label} className={selected?undefined:styles.primaryAction} disabled={disabled} onClick={()=>{if(!prepare.current)(document.getElementById(inputId) as HTMLInputElement|null)?.click()}}><SettingsActionIcon name="image"/>{selected?'重新选择':active?.profile?.[slot]?'替换图片':'选择文件'}</button>
    <p className={styles.fieldHint}>图片大小不超过 1 MB</p>
    {selected&&picked&&<>
     {!pickedCurrent&&<p role="status">图片目标版本已变化，请重新选择图片后核对替换目标。</p>}
     <div className={styles.fieldActions}>
      <button type="button" className={styles.primaryAction} disabled={disabled||!pickedCurrent||!picked.decoded||!active||shaFor(active.snapshot,slot+'.'+picked.format)===undefined||slot==='cover'&&!canSaveCover} onClick={()=>void upload()}><SettingsActionIcon name="upload"/>{slot==='cover'?'上传并保存封面':'上传横幅'}</button>
      <button type="button" disabled={blocked} onClick={()=>{if(!prepare.current){setPicked(null);setImageError(null)}}}><SettingsActionIcon name="close"/>取消选择</button>
     </div>
    </>}
    <p className={styles.fieldHint}>JPG 或静态有损 WebP。{slot==='cover'?'上传并保存仅修改封面，不提交其他资料草稿。':'上传后保存项目资料才会引用图片。'}</p>
    {slot==='cover'&&!canSaveCover&&<p role="status">请先核对项目资料的版本、权限和待核查操作，才能上传并保存封面。</p>}
    {slot==='cover'&&coverCandidates.length>0&&<details className={styles.secondaryDetails}><summary>已有封面文件</summary>
     <p>可核验并预览当前版本的图片，只保存封面引用，无需重新上传。</p>
     <div className={styles.receiptActions}>{coverCandidates.map(candidate=><button key={candidate.key} type="button" disabled={!canSaveCover||!!picked} aria-pressed={selectedCover?.key===candidate.key} onClick={()=>void selectCoverCandidate(candidate)}>预览 {candidate.path}</button>)}</div>
     {selectedCover&&<><img key={selectedCover.key} className={styles.imagePreview} src={selectedCover.url} referrerPolicy="no-referrer" alt="已上传封面文件预览" onLoad={event=>{
      const {naturalWidth:w,naturalHeight:h}=event.currentTarget
      if(w>0&&h>0&&w<=4096&&h<=4096&&w*h<=16000000)setCoverSelection(old=>old?.key===selectedCover.key?{...old,decoded:true}:old)
      else{setCoverSelection(null);setImageError({slot:'cover',message:'已上传图片的尺寸无法核验'})}
     }} onError={()=>{setCoverSelection(null);setImageError({slot:'cover',message:'已上传图片无法预览，请重新核验。'})}}/>
     <button type="button" className={styles.primaryAction} disabled={!canSaveCover||!!picked||!coverSelection?.decoded} onClick={recoverCover}>继续保存封面</button></>}
    </details>}
   </>}
   {imageError?.slot===slot&&<p role="alert">{imageError.message}</p>}
   {slot==='cover'&&active&&!active.stale&&!loading&&visibleReceiptEntries.some(({kind,receipt})=>kind==='venture-config'&&!!receipt.coverUrl&&confirmedFile(receipt.result)&&receipt.coverUrl===baseline?.profile?.cover)&&!visibleReceipts.some(r=>r.path.startsWith('cover.')&&r.url===baseline?.profile?.cover)&&<p role="status">封面已保存</p>}
   {recoveryFor(kind)}{receiptFor(slot)}
  </div>
 }
 if(!enabled)return null
 return <section className={styles.panel+' '+styles.profileFiles+(readmeOnly?'':' '+styles.profileSettings)} aria-label={readmeOnly?'活动详细介绍':'项目资料与详细介绍'}>
  <dialog ref={uploadDialog} className={styles.uploadDialog} aria-modal="true" aria-busy="true" aria-labelledby="profile-upload-status" onCancel={event=>event.preventDefault()}>
   <p id="profile-upload-status" role="status" tabIndex={-1}><SettingsActionIcon name="upload"/>{uploadStage==='cover-save'?'正在保存封面，请勿离开页面':'正在上传图片，请勿离开页面'}</p>
  </dialog>
  <h2>{readmeOnly?'活动详细介绍':'项目资料与详细介绍'}</h2>
  {(!active||active.snapshot.branch!=='main')&&kinds.flatMap(kind=>recoveryFor(kind))}
  {!open&&<button type="button" disabled={!writes.ready||interactionDirty||interactionLoading||writes.pending} onClick={()=>setOpen(true)} ><SettingsActionIcon name="edit"/>{readmeOnly?'编辑活动详细介绍':'编辑项目资料与详细介绍'}</button>}
  {interactionDirty&&<p role="status">请先保存或放弃当前设置草稿。</p>}
  {open&&loading&&<p role="status">正在核验资料文件…</p>}
  {error&&<p role="alert">{error}</p>}
  {open&&writes.ready&&!loading&&!active&&<button type="button" onClick={()=>writes.actor!==null&&void load(writes.actor,'discard')}><RefreshIcon/>重新读取资料文件</button>}
  {!readmeOnly&&writes.actor!==null&&lock(writes,'venture-description')&&<section role="status"><p>仓库简介写入结果未知，核查前不能再次保存。</p><a href={'https://github.com/'+owner+'/'+repo}>查看 GitHub 仓库</a><button type="button" disabled={!writes.ready||writes.pending||loading} onClick={()=>void checkDescription()}><RefreshIcon/>核查原仓库简介</button>{descriptionCheck?.actor===writes.actor&&descriptionCheck.repositoryId===writes.records['venture-description']?.descriptionEvidence?.repositoryId&&descriptionCheck.digest===writes.records['venture-description']?.descriptionEvidence?.digest&&<p>{descriptionCheck.matches?'当前仓库简介与原提交内容一致。':'当前仓库简介与原提交内容不一致。'} </p>}<button type="button" disabled={!writes.ready||writes.pending||loading} onClick={()=>{if(window.confirm('确认已在 GitHub 核查原仓库及简介，只解除核查锁？')&&writes.clear('venture-description')){setDescriptionCheck(null);if(writes.actor!==null)void load(writes.actor,'session')}}}><CheckIcon/>人工核查后解除简介锁</button></section>}
  {active&&active.snapshot.branch!=='main'&&<p role="status">当前项目使用其他默认分支，暂不能在这里保存资料。请在 GitHub 核实项目设置。</p>}
  {active&&active.snapshot.branch==='main'&&<>
   {active.stale&&<p role="alert">文件版本或权限已变化。当前草稿已保留，请核对后重新读取。</p>}
   {active.profileConflict&&<p role="alert">项目资料草稿的原版本已变化，请核对后处理。</p>}
   {active.readmeConflict&&<p role="alert">详细介绍草稿的原版本已变化，请核对后处理。</p>}
   <button type="button" className={styles.compactAction} disabled={loading||writes.pending||preparing} onClick={()=>{if((profileDirty||readmeDirty||descriptionDirty)&&!window.confirm('重新读取将放弃未保存的资料或详细介绍草稿，继续？'))return;if(writes.actor!==null)void load(writes.actor,'discard')}}><RefreshIcon/>重新读取资料文件</button>
   {readmeOnly&&active.snapshot.headSha!==interactionHead&&<p role="status">活动来源版本已变化，请重新读取活动配置并核验管理权限。</p>}
   {active.snapshot.protectedBranch&&<p role="status" className={styles.protectedNotice}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5m0 3v1"/></svg><span>当前分支需要审核，暂不支持{readmeOnly?'直接修改详细介绍':'直接上传图片或修改详细介绍'}。{!readmeOnly&&!active.snapshot.canSaveProfile&&' 当前资料也不满足维护申请条件。'}</span></p>}
   {!active.snapshot.protectedBranch&&!active.snapshot.canSaveFiles&&<p role="status">当前 GitHub App 未授予 Contents 写入权限，资料文件仅供读取。</p>}

   {!readmeOnly&&(active.profile?<div className={styles.profileFieldGroup}>
    <ProjectTextField id="profile-display-name" label="项目名称（必填）" className={styles.formField}><input id="profile-display-name" disabled={!editProfile} value={active.profile['display-name']} onChange={e=>changeField('display-name',e.target.value)}/></ProjectTextField>
    <p className={styles.fieldHint}>项目名称只改变站内显示，不改变 GitHub 仓库地址。</p>
   </div>:<p role="status">当前项目资料无法安全编辑。详细介绍和图片可独立维护。</p>)}
   {!readmeOnly&&<section className={styles.profileFieldGroup} aria-label="GitHub 仓库简介">
    <VentureDescriptionField id="profile-description" value={active.description??''} original={baseline?.description??''} disabled={!editDescription} onChange={value=>{if(editDescription)setEditor(old=>old?{...old,description:value}:old)}}/>
    {active.description===null?<p role="status">仓库简介无法核验。</p>:!active.snapshot.canSaveDescription?<p role="status">当前 GitHub App 未获仓库管理写入权限，可前往 GitHub 修改简介。</p>:null}
    {active.descriptionConflict&&<p role="alert">仓库简介已变化，请重新读取后再修改。</p>}
    <div className={styles.fieldActions}><button type="button" className={styles.primaryAction} disabled={!editDescription||!descriptionDirty||!validVentureDescriptionChange(active.description??'')} onClick={()=>void submitDescription()}><CheckIcon/>保存项目介绍</button></div>
    {descriptionReceipt?.actor===writes.actor&&descriptionReceipt.repositoryId===active.snapshot.repositoryId&&descriptionReceipt.value===active.snapshot.repositoryDescription&&<p role="status">项目介绍已保存至 GitHub 仓库。</p>}
   </section>}
   {!readmeOnly&&<><VentureImageFields images={{version:2,banner:active.profile?.banner,cover:active.profile?.cover}} owner={owner} repo={repo} disabled={!editProfile} onChange={changeField} extra={imageUpload} uploadAvailable={active.snapshot.canSaveFiles} localPreview={selectedPreview} discardSelection={discardSelection}
    currentImages={{version:2,cover:visibleReceipts.find(r=>r.url&&r.path.startsWith('cover.')&&r.url===active.profile?.cover)?.url??baseline?.profile?.cover,banner:visibleReceipts.find(r=>r.url&&r.path.startsWith('banner.')&&r.url===active.profile?.banner)?.url??baseline?.profile?.banner}}
    bannerNotice={imageError?.slot==='banner'||picked?.slot==='banner'||active.profile?.banner!==baseline?.profile?.banner||lock(writes,'venture-banner')||visibleReceipts.some(r=>r.path.startsWith('banner.')&&(r.state==='awaiting_pr_merge'||r.state==='file_unknown'||r.state==='partial_failure'))}/>
   {active.profile&&<div className={styles.profileFieldGroup}>
    {!prepared&&!active.profileConflict&&<p role="alert">请核对项目名称、简介及图片链接。</p>}
    <div className={styles.fieldActions}><button type="button" className={styles.primaryAction} disabled={!editProfile||!prepared||(!profileDirty&&active.snapshot.config?.state!=='missing')} onClick={()=>{if(prepared&&active.profile)void submit({action:'save_profile',profile:active.profile},new TextEncoder().encode(prepared.text))}}><CheckIcon/>保存项目资料</button></div>
    {pendingProfile?<p role="status">{profileMatchesPending?'已提交，待合并生效':profileDirty?'当前修改待审核，合并后请重新读取；当前草稿仍有未确认的修改。':'当前修改待审核，合并后请重新读取。'}</p>:profileDirty&&<p role="status">项目资料有未保存的修改。</p>}
    {active.profileConflict&&conflictActions('venture.config.yaml',active.profileConflict,'项目资料')}
   </div>}
   {recoveryFor('venture-config')}{receiptFor('venture.config.yaml')}</>}
   <section className={readmeOnly?undefined:styles.profileFieldGroup} aria-label={readmeOnly?'活动详细介绍内容':'项目详细介绍'}>{!readmeOnly&&<h3>项目详细介绍</h3>}
    {active.readme===null?<p role="status">根 README.md 无法安全读取或超过64KiB，请在 GitHub 核实。</p>:<>
      {active.snapshot.readme?.state==='missing'&&<p>暂无详细介绍，保存后将创建介绍。</p>}
      <label className={styles.formField}>详细介绍内容<textarea id="profile-readme" rows={12} value={active.readme} disabled={!editReadme} onChange={e=>{const value=e.target.value;setEditor(old=>old&&old.readme!==null?{...old,readme:readmeEdit(old.readme,value)}:old)}}/></label>
      <div className={styles.fieldActions}><button type="button" className={styles.primaryAction} disabled={!editReadme||(!readmeDirty&&active.snapshot.readme?.state!=='missing')||new TextEncoder().encode(active.readme).length>65536} onClick={()=>{if(active.readme!==null)void submit({action:'save_readme',content:active.readme},new TextEncoder().encode(active.readme))}}><CheckIcon/>保存详细介绍</button>
      <button type="button" disabled={preparing} onClick={()=>setReadmePreview(v=>!v)} aria-expanded={readmePreview}><SettingsActionIcon name="eye"/>{readmePreview?'关闭预览':'预览详细介绍'}</button></div>
      {readmePreview&&<div className={styles.readmePreview}><SafeMarkdown body={active.readme} article/></div>}
      {readmeDirty&&<p role="status">详细介绍有未保存的修改。</p>}
      {active.readmeConflict&&conflictActions('README.md',active.readmeConflict,'详细介绍')}
    </>}
    {recoveryFor('venture-readme')}{receiptFor('README.md')}
   </section>
  </>}
 </section>
}
