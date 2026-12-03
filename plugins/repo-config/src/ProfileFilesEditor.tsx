import {useEffect,useRef,useState} from 'react'
import {parseVentureDocument,prepareVentureProfilePatch,validVentureDescriptionChange,ventureImages,type VentureProfileFields} from '../../repo-home/src/venture-domain.mjs'
import type {useVentureWrites} from '../../shared/src/useVentureWrites'
import type {FileWriteEvidence,VentureWriteKind} from '../../shared/src/write-check'
import type {ProfileApi,ProfileAction,ProfileFileState,ProfilePath,ProfileSnapshot,ProfileResult,ProfileCheck} from './profile-service'
import VentureImageFields from './VentureImageFields'
import VentureDescriptionField from './VentureDescriptionField'
import {SafeMarkdown} from '../../shared/src/SafeMarkdown'
import styles from './ConfigPage.module.css'

type Writes=ReturnType<typeof useVentureWrites>
type DraftBase={repositoryId:number;branch:string;headSha?:string;fileSha:string|null|undefined}
type Editor={revision?:number;snapshot:ProfileSnapshot;profile:VentureProfileFields|null;readme:string|null;description:string|null;descriptionConflict?:boolean;stale:boolean;profileConflict?:DraftBase;readmeConflict?:DraftBase}
type Picked={file:File;slot:'cover'|'banner';format:'jpg'|'webp';url:string;decoded:boolean;base:DraftBase}
type Recovery={key:string;check:ProfileCheck}
const kinds=['venture-config','venture-readme','venture-cover','venture-banner'] as const
const lock=(writes:Writes,kind:VentureWriteKind)=>{const record=writes.records[kind];return !!record&&record.state!=='confirmed'}
const pathFor=(action:ProfileAction):ProfilePath=>action.action==='save_profile'?'venture.config.yaml':action.action==='save_readme'?'README.md':(action.slot+'.'+action.format) as ProfilePath
const kindFor=(action:ProfileAction):VentureWriteKind=>action.action==='save_profile'?'venture-config':action.action==='save_readme'?'venture-readme':action.slot==='cover'?'venture-cover':'venture-banner'
const errorText=(e:unknown)=>e instanceof Error?e.message:'资料文件请求失败'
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
 const [receipts,setReceipts]=useState<Partial<Record<VentureWriteKind,{actor:number;result:ProfileResult}>>>({}),[picked,setPicked]=useState<Picked|null>(null),[preparing,setPreparing]=useState(false),[recovery,setRecovery]=useState<Recovery|null>(null)
 const read=useRef<AbortController|null>(null),check=useRef<AbortController|null>(null),prepare=useRef(false)
 const active=enabled&&writes.canUseApp&&writes.actor!==null&&(!readmeOnly||writes.actor===expectedActor&&editor?.snapshot.repositoryId===expectedRepositoryId)&&editor?.snapshot.actorId===writes.actor?editor:null
 const live=useRef<Editor|null>(active);live.current=active
 const actorRef=useRef(writes.actor);actorRef.current=writes.actor
 const baseline=active?seed(active.snapshot,owner,repo):null
 const profileDirty=!!active&&!!baseline&&(!!active.profileConflict||!same(active.profile,baseline.profile))
 const readmeDirty=!!active&&!!baseline&&(!!active.readmeConflict||active.readme!==baseline.readme)
 const descriptionDirty=!!active&&!!baseline&&(!!active.descriptionConflict||active.description!==baseline.description)
 useEffect(()=>{onDirty(profileDirty||readmeDirty||descriptionDirty)},[onDirty,profileDirty,readmeDirty,descriptionDirty])
 useEffect(()=>()=>{read.current?.abort();check.current?.abort()},[])
 useEffect(()=>()=>{if(picked?.url)URL.revokeObjectURL(picked.url)},[picked?.url])
 const load=async(actor:number,mode:'session'|'discard'|'after'|'after_description',result?:ProfileResult,previous?:Editor)=>{
  if(!api.getProfileFiles)return
  read.current?.abort();const controller=new AbortController();read.current=controller;setLoading(true);setError('')
  try{
   const snapshot=await api.getProfileFiles(owner,repo,actor,controller.signal,readmeOnly)
   if(controller.signal.aborted||actorRef.current!==actor)return
   if(readmeOnly&&snapshot.repositoryId!==expectedRepositoryId)throw Error('活动来源仓库身份已变化，请重新核验')
   const fresh={...seed(snapshot,owner,repo),revision:writes.revision}
   setEditor(old=>{
    const prior=previous??old
    if(mode==='discard'||!prior||prior.snapshot.actorId!==actor)return fresh
    const priorBase=seed(prior.snapshot,owner,repo),keepProfile=!same(prior.profile,priorBase.profile),keepReadme=prior.readme!==priorBase.readme
    if(prior.snapshot.repositoryId!==snapshot.repositoryId)return {...prior,revision:writes.revision,stale:true}
    const targetOK=mode==='after'&&result&&(result.state==='file_committed'||result.state==='file_unchanged')&&
      snapshot.branch===prior.snapshot.branch&&!!snapshot.headSha&&snapshot.headSha===result.headSha&&shaFor(snapshot,result.path)===result.fileSha
    const savedProfile=!!targetOK&&result?.path==='venture.config.yaml'
    const savedReadme=!!targetOK&&result?.path==='README.md'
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
    return {...fresh,description:keepDescription?prior.description:fresh.description,descriptionConflict:keepDescription&&(!!prior.descriptionConflict||fresh.description!==priorBase.description),profile:retainProfile?prior.profile:fresh.profile,readme:retainReadme?prior.readme:fresh.readme,
      profileConflict:conflict('venture.config.yaml',retainProfile,prior.profileConflict),
      readmeConflict:conflict('README.md',retainReadme,prior.readmeConflict)}
   })
  }catch(e){if(!controller.signal.aborted&&actorRef.current===actor){setError(errorText(e));setEditor(old=>old?.snapshot.actorId===actor?{...old,stale:true}:null)}}
  finally{if(read.current===controller){read.current=null;setLoading(false)}}
 }
 useEffect(()=>{
  read.current?.abort();check.current?.abort();setLoading(false);setError('');setRecovery(null);setDescriptionCheck(null);setDescriptionReceipt(null);setPicked(null);setReadmePreview(false);setImageError(null)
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
 const configLocked=['venture-init','venture-config','venture-member','venture-channel-sync'].some(kind=>lock(writes,kind as VentureWriteKind))
 const editProfile=!!active?.profile&&active.snapshot.canSaveProfile&&!active.profileConflict&&!blocked&&!configLocked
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
   }catch(e){if(writes.isCurrent(job)){if(e instanceof Error&&'outcomeUnknown' in e&&e.outcomeUnknown===false)writes.clear('venture-description',job);setError(errorText(e));setEditor(old=>old?{...old,stale:true}:old)}}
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
 async function submit(action:ProfileAction,bytes:Uint8Array){
  const prior=live.current,actor=writes.actor,kind=kindFor(action),path=pathFor(action)
  if(!prior||actor===null||!api.writeProfileFile||blocked||prepare.current||lock(writes,kind)||!prior.snapshot.headSha||prior.snapshot.branch!=='main')return
  const fileSha=shaFor(prior.snapshot,path)
  if(fileSha===undefined||action.action==='save_profile'&&(!prior.snapshot.canSaveProfile||configLocked||prior.profileConflict)||action.action==='save_readme'&&prior.readmeConflict||action.action!=='save_profile'&&!prior.snapshot.canSaveFiles)return
  if(!window.confirm(action.action==='upload_profile_image'?(fileSha?'确认替换 '+path+' 并提交到项目？':'确认上传 '+path+' 并提交到项目？'):action.action==='save_profile'?'确认保存项目资料？':'确认保存详细介绍？'))return
  prepare.current=true;setPreparing(true);setError('')
  try{
   const expectedDigest=await digest(bytes)
   if(live.current!==prior||actorRef.current!==actor)return
   const evidence:FileWriteEvidence={repositoryId:prior.snapshot.repositoryId,branch:'main',path,expectedHeadSha:prior.snapshot.headSha,expectedFileSha:fileSha,digest:expectedDigest}
   const job=writes.begin(kind,{state:'pending',fileEvidence:evidence},false,actor)
   if(!job)return
   try{
    const result=await api.writeProfileFile(owner,repo,actor,evidence,action,job.controller.signal)
    if(!writes.isCurrent(job))return
    const source=result.prUrl??result.branchUrl??(result.commitSha?'https://github.com/'+owner+'/'+repo+'/commit/'+result.commitSha:undefined)
    const unknown=result.state==='file_unknown'||result.state==='partial_failure'
    if(result.state==='file_unchanged'){if(!writes.clear(kind,job))return}
    else if(!writes.persist(job,{state:unknown?'pending':result.state==='awaiting_pr_merge'?'pending_pr':'confirmed',...(source?{source}:{}),fileEvidence:evidence}))return
    setReceipts(old=>({...old,[kind]:{actor,result}}))
    if(unknown||result.state==='awaiting_pr_merge'){if(unknown)await load(actor,'session');return}
    let next=prior
    if(action.action==='upload_profile_image'&&result.url&&prior.profile){
     next={...prior,profile:{...prior.profile,[action.slot]:result.url}};setEditor(next);setPicked(null)
    }
    await load(actor,'after',result,next)
    if(result.state==='file_committed'&&writes.isCurrent(job))onSaved()
   }catch(e){
    if(writes.isCurrent(job)){
     if(e instanceof Error&&'outcomeUnknown' in e&&e.outcomeUnknown===false)writes.clear(kind,job)
     setError(errorText(e));setEditor(old=>old?{...old,stale:true}:old)
    }
   }finally{writes.finish(job)}
  }catch(e){if(actorRef.current===actor)setError(errorText(e))}
  finally{prepare.current=false;setPreparing(false)}
 }
 function changeField(key:keyof VentureProfileFields,value:string){
  if(!editProfile)return
  setEditor(old=>{if(!old?.profile)return old;const profile={...old.profile};if((key==='cover'||key==='banner')&&!value)delete profile[key];else profile[key]=value;return {...old,profile}})
 }
 function choose(slot:'cover'|'banner',file?:File){
  setPicked(null);setError('');setImageError(null)
  if(!file)return
  const format=/\.jpe?g$/i.test(file.name)?'jpg':/\.webp$/i.test(file.name)?'webp':null
  if(!format||file.size<1||file.size>1048576||file.type&&file.type!==(format==='jpg'?'image/jpeg':'image/webp')){setImageError({slot,message:'仅支持不超过1MiB的 JPG 或静态有损 WebP 图片'});return}
  if(!active||blocked)return
  try{setPicked({file,slot,format,url:URL.createObjectURL(file),decoded:false,base:draftBase(active.snapshot,slot+'.'+format)})}catch{setImageError({slot,message:'无法预览所选图片'})}
 }
 async function upload(){
  if(!picked?.decoded||!pickedCurrent||blocked||!active||!active.snapshot.canSaveFiles||prepare.current)return
  const selected=picked
  try{
   const bytes=new Uint8Array(await selected.file.arrayBuffer())
   if(live.current!==active||actorRef.current!==writes.actor)return
   const path=selected.slot+'.'+selected.format
   const expected=shaFor(active.snapshot,path)
   if(expected===undefined)return
   await submit({action:'upload_profile_image',slot:selected.slot,format:selected.format,content:base64(bytes),replace:expected!==null},bytes)
  }catch(e){setError(errorText(e))}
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
 const visibleReceipts=kinds.flatMap(kind=>{const receipt=receipts[kind];return receipt?.actor===writes.actor&&!writes.checking?[receipt.result]:[]})
 const github='https://github.com/'+owner+'/'+repo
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
   {canAdopt&&<button type="button" disabled={disabled} onClick={()=>resolve(true)}>核对并采用{label}新版本</button>}
   <button type="button" disabled={disabled} onClick={()=>resolve(false)}>使用当前{label}</button>
  </div>
 }

 const fileLabel=(path:string)=>path==='README.md'?'详细介绍':path==='venture.config.yaml'?'项目资料':path.startsWith('banner.')?'横幅':'封面'
 function recoveryFor(selected:VentureWriteKind){
    return kinds.filter(kind=>kind===selected&&(!readmeOnly||kind==='venture-readme')).map(kind=>{
   const record=writes.records[kind],e=record?.fileEvidence
   if(!e||record.state==='confirmed'||writes.checking||readmeOnly&&(writes.actor!==expectedActor||e.repositoryId!==expectedRepositoryId))return null
   const key=JSON.stringify([kind,e,record.source]),checked=recovery?.key===key?recovery.check:null
   return <div key={kind} role="status" className={styles.profileReceipt}><p>{fileLabel(e.path)}：{record.state==='pending_pr'?'修改已提交，等待合并后生效':'写入结果待核查，不能重复提交'}</p>
    <a href={record.source??github+'/blob/'+e.expectedHeadSha+'/'+e.path} target="_blank" rel="noreferrer">查看原文件或提交</a>{' '}
    <a href={github+'/blob/main/'+e.path} target="_blank" rel="noreferrer">查看当前文件</a>
    <button type="button" disabled={!writes.ready||writes.pending} onClick={()=>void checkOriginal(kind)}>核查文件结果</button>
    {checked&&<p>{checked.currentMatches?'当前文件与原提交内容一致':'当前文件与原提交内容不同或不存在'}。{checked.commitMatches!==undefined?(checked.commitMatches?'原提交文件内容一致。':'原提交文件内容不同。'):''}此核查不证明原请求的因果结果。</p>}
    <button type="button" disabled={!writes.ready||writes.pending} onClick={()=>{if(window.confirm('确认已在 GitHub 核查原文件、提交及审核状态，只解除核查锁？')&&writes.clear(kind)){setRecovery(null);if(writes.actor!==null)void load(writes.actor,'session')}}}>人工核查后解除文件锁</button></div>
  })
 }
 function receiptFor(path:string){
    return visibleReceipts.filter(r=>r.path===path||(path==='cover'&&r.path.startsWith('cover.'))||(path==='banner'&&r.path.startsWith('banner.'))).map(visibleReceipt=><div key={visibleReceipt.path} role="status" className={styles.profileReceipt}><p>{fileLabel(visibleReceipt.path)}：{visibleReceipt.state==='file_committed'?(visibleReceipt.url?'图片已上传，保存项目资料后生效':'文件已保存'):visibleReceipt.state==='file_unchanged'?'文件内容未变化':visibleReceipt.state==='awaiting_pr_merge'?'修改已提交，等待合并后生效':'修改结果尚未确认，请先核查'}</p>
   {visibleReceipt.commitSha&&<a href={github+'/commit/'+visibleReceipt.commitSha} target="_blank" rel="noreferrer">查看文件提交</a>}
   {visibleReceipt.prUrl&&<a href={visibleReceipt.prUrl} target="_blank" rel="noreferrer">查看修改申请</a>}
   {visibleReceipt.url&&<label className={styles.formField}>图片文件链接<input readOnly value={visibleReceipt.url} onFocus={e=>e.currentTarget.select()}/></label>}
   {visibleReceipt.error&&<p>{visibleReceipt.error}</p>}
  </div>)
 }
 function imageUpload(slot:'cover'|'banner'){
  const kind=slot==='cover'?'venture-cover':'venture-banner'
      return <div className={styles.imageUpload}><label>{slot==='cover'?'选择项目封面':'选择项目横幅'}<input type="file" accept=".jpg,.jpeg,.webp,image/jpeg,image/webp" disabled={blocked||!active?.snapshot.canSaveFiles||lock(writes,slot==='cover'?'venture-cover':'venture-banner')} onChange={e=>choose(slot,e.target.files?.[0])}/></label>
    {picked?.slot===slot&&<><p>{picked.file.name}（{picked.file.size} 字节）</p><img className={styles.imagePreview} src={picked.url} alt="本地图片预览" onLoad={e=>{const {naturalWidth:w,naturalHeight:h}=e.currentTarget;if(!w||!h||w>4096||h>4096||w*h>16000000){setPicked(null);setImageError({slot,message:'图片尺寸超出限制'});return}setPicked(old=>old?.url===picked.url?{...old,decoded:true}:old)}} onError={()=>{setPicked(null);setImageError({slot,message:'图片无法解码'})}}/>
    {!pickedCurrent&&<p role="status">图片目标版本已变化，请重新选择图片后核对替换目标。</p>}
    <button type="button" disabled={blocked||!active?.snapshot.canSaveFiles||!pickedCurrent||!picked.decoded||shaFor(active!.snapshot,slot+'.'+picked.format)===undefined||lock(writes,slot==='cover'?'venture-cover':'venture-banner')} onClick={()=>void upload()}>上传并提交{slot==='cover'?'封面':'横幅'}</button><button type="button" onClick={()=>setPicked(null)}>取消选择</button></>}
    {imageError?.slot===slot&&<p role="alert">{imageError.message}</p>}
    <p className={styles.fieldHint}>JPG 或静态有损 WebP，最多1MiB。上传后保存项目资料才会引用图片。</p>{recoveryFor(kind)}{receiptFor(slot)}</div>
 }
 if(!enabled)return null
 return <section className={styles.panel+' '+styles.profileFiles} aria-label={readmeOnly?'活动详细介绍':'项目资料与详细介绍'}>
  <h2>{readmeOnly?'活动详细介绍':'项目资料与详细介绍'}</h2>
  {(!active||active.snapshot.branch!=='main')&&kinds.flatMap(kind=>recoveryFor(kind))}
  {!open&&<button type="button" disabled={!writes.ready||interactionDirty||interactionLoading||writes.pending} onClick={()=>setOpen(true)} >{readmeOnly?'编辑活动详细介绍':'编辑项目资料与详细介绍'}</button>}
  {interactionDirty&&<p role="status">请先保存或放弃当前设置草稿。</p>}
  {open&&loading&&<p role="status">正在核验资料文件…</p>}
  {error&&<p role="alert">{error}</p>}
  {open&&writes.ready&&!loading&&!active&&<button type="button" onClick={()=>writes.actor!==null&&void load(writes.actor,'discard')}>重新读取资料文件</button>}
  {!readmeOnly&&writes.actor!==null&&lock(writes,'venture-description')&&<section role="status"><p>仓库简介写入结果未知，核查前不能再次保存。</p><a href={'https://github.com/'+owner+'/'+repo}>查看 GitHub 仓库</a><button type="button" disabled={!writes.ready||writes.pending||loading} onClick={()=>void checkDescription()}>核查原仓库简介</button>{descriptionCheck?.actor===writes.actor&&descriptionCheck.repositoryId===writes.records['venture-description']?.descriptionEvidence?.repositoryId&&descriptionCheck.digest===writes.records['venture-description']?.descriptionEvidence?.digest&&<p>{descriptionCheck.matches?'当前仓库简介与原提交内容一致。':'当前仓库简介与原提交内容不一致。'} </p>}<button type="button" disabled={!writes.ready||writes.pending||loading} onClick={()=>{if(window.confirm('确认已在 GitHub 核查原仓库及简介，只解除核查锁？')&&writes.clear('venture-description')){setDescriptionCheck(null);if(writes.actor!==null)void load(writes.actor,'session')}}}>人工核查后解除简介锁</button></section>}
  {active&&active.snapshot.branch!=='main'&&<p role="status">当前项目使用其他默认分支，暂不能在这里保存资料。请在 GitHub 核实项目设置。</p>}
  {active&&active.snapshot.branch==='main'&&<>
   {active.stale&&<p role="alert">文件版本或权限已变化。当前草稿已保留，请核对后重新读取。</p>}
   {active.profileConflict&&<p role="alert">项目资料草稿的原版本已变化，请核对后处理。</p>}
   {active.readmeConflict&&<p role="alert">详细介绍草稿的原版本已变化，请核对后处理。</p>}
   <button type="button" className={styles.compactAction} disabled={loading||writes.pending||preparing} onClick={()=>{if((profileDirty||readmeDirty||descriptionDirty)&&!window.confirm('重新读取将放弃未保存的资料或详细介绍草稿，继续？'))return;if(writes.actor!==null)void load(writes.actor,'discard')}}>重新读取资料文件</button>
   {readmeOnly&&active.snapshot.headSha!==interactionHead&&<p role="status">活动来源版本已变化，请重新读取活动配置并核验管理权限。</p>}
   {active.snapshot.protectedBranch&&<p role="status">当前分支需要审核，详细介绍{!readmeOnly&&'与图片'}暂不能在这里直接提交。{!readmeOnly&&!active.snapshot.canSaveProfile&&' 当前资料也不满足维护申请条件。'}</p>}
   {!active.snapshot.protectedBranch&&!active.snapshot.canSaveFiles&&<p role="status">当前 GitHub App 未授予 Contents 写入权限，资料文件仅供读取。</p>}

   {!readmeOnly&&(active.profile?<>
    <label className={styles.formField}>项目名称（必填）<input id="profile-display-name" disabled={!editProfile} value={active.profile['display-name']} onChange={e=>changeField('display-name',e.target.value)}/></label>
    <p className={styles.fieldHint}>项目名称只改变站内显示，不改变 GitHub 仓库地址。</p>
   </>:<p role="status">当前项目资料无法安全编辑。详细介绍和图片可独立维护。</p>)}
   {!readmeOnly&&<section aria-label="GitHub 仓库简介">
    <VentureDescriptionField id="profile-description" value={active.description??''} original={baseline?.description??''} disabled={!editDescription} onChange={value=>{if(editDescription)setEditor(old=>old?{...old,description:value}:old)}}/>
    {active.description===null?<p role="status">仓库简介无法核验。</p>:!active.snapshot.canSaveDescription?<p role="status">当前 GitHub App 未获仓库管理写入权限，可前往 GitHub 修改简介。</p>:null}
    {active.descriptionConflict&&<p role="alert">仓库简介已变化，请重新读取后再修改。</p>}
    <button type="button" disabled={!editDescription||!descriptionDirty||!validVentureDescriptionChange(active.description??'')} onClick={()=>void submitDescription()}>保存项目介绍</button>
    {descriptionReceipt?.actor===writes.actor&&descriptionReceipt.repositoryId===active.snapshot.repositoryId&&descriptionReceipt.value===active.snapshot.repositoryDescription&&<p role="status">项目介绍已保存至 GitHub 仓库。</p>}
   </section>}
   <section aria-label={readmeOnly?'活动详细介绍内容':'项目详细介绍'}>{!readmeOnly&&<h3>项目详细介绍</h3>}
    {active.readme===null?<p role="status">根 README.md 无法安全读取或超过64KiB，请在 GitHub 核实。</p>:<>
      {active.snapshot.readme?.state==='missing'&&<p>暂无详细介绍，保存后将创建介绍。</p>}
      <label className={styles.formField}>详细介绍内容<textarea id="profile-readme" rows={12} value={active.readme} disabled={!editReadme} onChange={e=>{const value=e.target.value;setEditor(old=>old&&old.readme!==null?{...old,readme:readmeEdit(old.readme,value)}:old)}}/></label>
      <button type="button" disabled={!editReadme||(!readmeDirty&&active.snapshot.readme?.state!=='missing')||new TextEncoder().encode(active.readme).length>65536} onClick={()=>{if(active.readme!==null)void submit({action:'save_readme',content:active.readme},new TextEncoder().encode(active.readme))}}>保存详细介绍</button>
      <button type="button" onClick={()=>setReadmePreview(v=>!v)} aria-expanded={readmePreview}>{readmePreview?'关闭预览':'预览详细介绍'}</button>
      {readmePreview&&<div className={styles.readmePreview}><SafeMarkdown body={active.readme} article/></div>}
      {readmeDirty&&<p role="status">详细介绍有未保存的修改。</p>}
      {active.readmeConflict&&conflictActions('README.md',active.readmeConflict,'详细介绍')}
    </>}
    {recoveryFor('venture-readme')}{receiptFor('README.md')}
   </section>
   {!readmeOnly&&<><VentureImageFields images={{version:2,banner:active.profile?.banner,cover:active.profile?.cover}} owner={owner} repo={repo} disabled={!editProfile} onChange={changeField} extra={imageUpload}
    bannerNotice={imageError?.slot==='banner'||picked?.slot==='banner'||active.profile?.banner!==baseline?.profile?.banner||lock(writes,'venture-banner')||visibleReceipts.some(r=>r.path.startsWith('banner.'))}/>
   {active.profile&&<>
    {!prepared&&!active.profileConflict&&<p role="alert">请核对项目名称、简介及图片链接。</p>}
    <button type="button" disabled={!editProfile||!prepared||(!profileDirty&&active.snapshot.config?.state!=='missing')} onClick={()=>{if(prepared&&active.profile)void submit({action:'save_profile',profile:active.profile},new TextEncoder().encode(prepared.text))}}>保存项目资料</button>
    {profileDirty&&<p role="status">项目资料有未保存的修改。</p>}
    {active.profileConflict&&conflictActions('venture.config.yaml',active.profileConflict,'项目资料')}
   </>}
   {recoveryFor('venture-config')}{receiptFor('venture.config.yaml')}</>}
  </>}
 </section>
}
