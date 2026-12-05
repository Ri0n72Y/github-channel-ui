import {useEffect,useRef,useState,type FormEvent} from 'react'
import {Link,useNavigate,useLocation} from 'react-router'
import {loginHref,officialActionUrl} from '../../github-access/src/access'
import {beginWriteCheck,assertVentureFileConflicts,clearWriteCheck,putWriteCheck,readWriteCheck,repositoryCreationScopes,WRITE_CHECK_ERROR,type WriteCheckScope,type WriteCheck} from '../../shared/src/write-check'
import {requestState,requestStatus} from '../../shared/src/browser-http'
import {definitiveVentureRejection,ventureContext} from '../../repo-config/src/service'
import {creationPath,validCreationName,validDescription,DESCRIPTION_LIMIT,parseCreationReceipt} from './domain.mjs'
import {definitiveCreationRejection,type CreationUser,type RepositoryCreateApi} from './service'
import type {CreationReceipt} from './domain.mjs'
import {useCreationSession} from './useCreationSession'
import {recheckSessionAfterRejection} from '../../shared/src/session-change'
import {displayBranchKey} from '../../repo-home/src/service'
import {parseTopicCreationPath,resourcePath} from '../../repo-issues/src/target.mjs'
import {readmeFields} from '../../topic-page/src/domain.mjs'
import type {TopicSnapshot} from '../../topic-page/src/service'
import type {ParticipationMatch} from '../../topic-page/src/participation-service'
import {activitySessionInvalidated,creationFailureText,type ActivityIntent} from './activity-creation-service'
import {topicParticipationScopes} from '../../shared/src/write-check'
import {ExternalIcon,PublicIcon,RefreshIcon,CheckIcon,PlusIcon} from '../../shared/src/Presentation'
import {ProjectTextField,ProjectDescriptionMeta} from '../../shared/src/ProjectFields'
import projectStyles from '../../shared/src/ProjectFields.module.css'
import styles from './repository-create.module.css'
type Item={scope:WriteCheckScope;record:WriteCheck}
type Props={api:RepositoryCreateApi;fixture?:boolean}
export default function RepositoryCreatePage(props:Props){
  const location=useLocation()
  // A different entry must never inherit a successful or in-flight creation.
  return <CreationEntry key={location.pathname+location.search+location.hash} {...props}/>
}
function CreationEntry({api,fixture=false}:Props){
  const navigate=useNavigate(),location=useLocation()
  const activityPath=location.pathname+location.search
  const activityRoute=location.hash?null:parseTopicCreationPath(activityPath)
  const invalidActivity=!!(location.search||location.hash)&&!activityRoute
  const activityKey=activityRoute?activityPath:''
  const [source,setSource]=useState<TopicSnapshot|null>(null),[sourceError,setSourceError]=useState(''),[sourceRevision,setSourceRevision]=useState(0)
  const [binding,setBinding]=useState<{actor:number;source:TopicSnapshot;value:ParticipationMatch}|null>(null)
  const [activityResult,setActivityResult]=useState<{receipt:CreationReceipt;message:string;associated?:boolean}|null>(null)
  const [completed,setCompleted]=useState<{receipt:CreationReceipt;entry:string;associated:boolean;activated?:boolean}|null>(null)
  const [phase,setPhase]=useState('')
  const sourceCurrent=useRef<TopicSnapshot|null>(null)
  const activePath=useRef(activityPath);activePath.current=activityPath
  const installIntent=useRef<number|null>(null)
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
    setPermissionBlocked(false);setRecords([]);setStorageError('');setDiagnostic(null);setActivityResult(null);setCompleted(null);setPhase('');setBinding(null)
  })
  useEffect(()=>{
    if(!activityKey||!activityRoute)return
    const c=new AbortController();sourceCurrent.current=null;setSource(null);setSourceError('')
    void api.activity.snapshot(activityRoute,c.signal).then(value=>{
      if(c.signal.aborted)return
      if(value.configState!=='ready'||value.config?.topic!==activityRoute.topic||!value.repository.id||!Number.isSafeInteger(value.repository.id))throw Error('活动信息已变化，请返回活动重新进入')
      sourceCurrent.current=value;setSource(value)
    }).catch(e=>{if(!c.signal.aborted)setSourceError(creationFailureText(e,null))})
    return ()=>{c.abort();sourceCurrent.current=null}
  },[api,activityKey,sourceRevision])
  useEffect(()=>{
    // The exact activity URL is the return intent; never persist a proof or resume a write.
    const intent=installIntent.current,user=session.user
    if(intent===null||session.checking)return
    installIntent.current=null
    if(activityRoute&&user?.id===intent&&user.installation==='not_installed'){
      const url=officialActionUrl(user.actionUrl)
      if(url&&/^https:\/\/github\.com\/apps\/[a-z0-9-]+\/installations\/new$/i.test(url)&&!fixture)window.location.assign(url)
      else setError(fixture?'Fixture：安装导航未执行':'暂时无法打开安装页面，请重新核验')
    }
  },[session.user,session.checking,activityKey])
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
  useEffect(()=>{
    if(!activityRoute||!source?.config||!source.repository.id||!user||!canUseApp)return
    const controller=new AbortController();setBinding(null)
    void api.activity.binding(activityRoute,user.id,{sourceId:source.repository.id,sourceHead:source.headSha,topic:source.config.topic},controller.signal).then(value=>{if(!controller.signal.aborted&&session.current.current===user&&sourceCurrent.current===source)setBinding({actor:user.id,source,value})}).catch(()=>{if(!controller.signal.aborted&&session.current.current===user&&sourceCurrent.current===source)setBinding({actor:user.id,source,value:{match:'unconfirmed'}})})
    return()=>controller.abort()
  },[api,activityKey,source,user,canUseApp])
  const participation=user&&binding?.actor===user.id&&binding.source===source?binding.value:null
  const Panel=canUseApp?'form':'div'
  let pendingInit:WriteCheck|null=null
  if(user&&participation?.match==='unique')try{const record=readWriteCheck({actor:user.id,owner:participation.target.owner,repo:participation.target.repo,kind:'venture-init',fixture});if(record&&record.state!=='confirmed')pendingInit=record}catch{/* navigation effect reports storage failure */}
  const matching=records.find(item=>item.scope.repo.toLowerCase()===name.toLowerCase())
  const targetLabel=user?user.login+'/'+name:''
  const confirmedHere=unsavedReceipt&&user?.id===unsavedReceipt.owner.id&&user.login.toLowerCase()===unsavedReceipt.owner.login.toLowerCase()?unsavedReceipt:null
  const complete=completed&&completed.entry===activityPath&&user?.id===completed.receipt.owner.id&&user.login.toLowerCase()===completed.receipt.owner.login.toLowerCase()&&session.current.current===user?completed:null
  const completeTitle=useRef<HTMLElement>(null)
  useEffect(()=>{if(complete)completeTitle.current?.focus()},[complete?.receipt.id,complete?.entry])
  const locked=Boolean(matching||confirmedHere||activityResult||complete)
  const activityReady=!!activityRoute&&!!source&&source.config?.topic===activityRoute.topic&&participation?.match==='none'
  const verifiedActivityPath=source?.config?.topic===activityRoute?.topic&&activityRoute?resourcePath(activityRoute.owner,activityRoute.repo,'topic'):null
  const returnPath=verifiedActivityPath||'/'
  const returnLabel=activityRoute?(verifiedActivityPath?'返回活动':'返回首页'):'打开项目'
  useEffect(()=>{
    if(!activityRoute||!source?.config||!source.repository.id||!user||!canUseApp||
      participation?.match!=='unique'||session.current.current!==user||sourceCurrent.current!==source||
      activePath.current!==activityPath||flight.current||checkFlight.current||pending||checking||
      complete||activityResult||confirmedHere||storageError)return
    const path=resourcePath(participation.target.owner,participation.target.repo)
    if(!path)return
    try{
      // Never navigate away from an unresolved creation/association receipt.
      if(repositoryCreationScopes(user.login,user.id,fixture).some(s=>readWriteCheck(s)?.state==='pending')||
        topicParticipationScopes(activityRoute.owner,activityRoute.repo,user.id,fixture,source.repository.id).some(s=>s.topic===activityRoute.topic&&readWriteCheck(s)?.state==='pending'))return
      const init=readWriteCheck({actor:user.id,owner:participation.target.owner,repo:participation.target.repo,kind:'venture-init',fixture})
      if(init&&init.state!=='confirmed')return
    }catch{setStorageError(WRITE_CHECK_ERROR);return}
    navigate(path,{replace:true})
  },[activityKey,source,user,canUseApp,participation,pending,checking,complete,activityResult,confirmedHere,storageError,records,navigate,fixture])
  function cancel(){
    if(flight.current)return
    if(dirty&&!window.confirm('尚未提交的草稿将丢失。确认返回？'))return
    navigate(returnPath)
  }
  async function submit(event:FormEvent){
    event.preventDefault()
    if(!user||!canUseApp||session.current.current!==user||flight.current||storageError||locked||permissionBlocked||invalidActivity||activityRoute&&!activityReady)return
    setError('');setNameError('')
    if(!validCreationName(name)||!target){setNameError('请输入有效的 1–100 位仓库名称（字母、数字、点、下划线、连字符）。');nameRef.current?.focus();return}
    if(!validDescription(description)){setError('简介格式无效或超过 350 字符。');return}
    if(activityRoute){await submitActivity(user);return}
    if(!window.confirm('确认在当前 GitHub 个人账号创建公开项目 '+targetLabel+'？'))return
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
      setCompleted({receipt,entry:activityPath,associated:false})
    }catch(failure){
      if(abort.signal.aborted||session.current.current!==user)return
      const status=requestStatus(failure),state=requestState(failure)
      const definitive=definitiveCreationRejection(failure)
      if(definitive){
        try{clearWriteCheck(scope);loadRecords(user)}catch{setStorageError(WRITE_CHECK_ERROR)}
      }else loadRecords(user)
      const message=creationFailureText(failure)
      if(state==='name_conflict'){setNameError(message);nameRef.current?.focus()}
      else{
        if(definitive&&status!==429&&state.startsWith('account_installation_')&&[401,403].includes(status))recheckSessionAfterRejection(failure)
        else if(definitive&&(status===401||status===403)){recheckSessionAfterRejection(failure);setPermissionBlocked(true)}
        setError(definitive?message:'创建结果尚未确认，请先在 GitHub 核查目标仓库。')
      }
    }finally{
      if(flight.current===abort){flight.current=null;setPending(false)}
    }
  }
  async function submitActivity(user:CreationUser){
    const route=activityRoute,snapshot=sourceCurrent.current
    if(!activityReady||!route||!snapshot?.config||!snapshot.repository.id||snapshot.config.topic!==route.topic||checkFlight.current||flight.current)return
    const intent:ActivityIntent={owner:route.owner,repo:route.repo,expectedTopic:route.topic,sourceId:snapshot.repository.id,sourceHead:snapshot.headSha,actorId:user.id,expectedLogin:user.login,name,description,initializeInteraction:true}
    const scope=scopeFor(user,name),abort=new AbortController()
    flight.current=abort;setPending(true);setPhase('核验活动参与条件')
    const current=()=>flight.current===abort&&!abort.signal.aborted&&session.current.current===user&&activePath.current===activityPath&&sourceCurrent.current===snapshot
    let started=false,receipt:CreationReceipt|null=null
    try{
      if(readWriteCheck(scope)){loadRecords(user);return}
      if(topicParticipationScopes(route.owner,route.repo,user.id,fixture,intent.sourceId).some(s=>s.topic===route.topic&&readWriteCheck(s)?.state==='pending')){setError('上次参与结果尚未确认，请返回活动核查原操作。');return}
      const proof=await api.activity.preview(intent,abort.signal)
      if(!current())return
      if(!window.confirm('确认在 @'+user.login+' 创建公开项目 '+user.login+'/'+name+'，并参与活动「'+readmeFields(snapshot.readme).title+'」，并开通项目互动与主页动态（创建运营讨论、锁定并提交项目配置）？ 首次开通会将本人作为项目管理者加入团队，GitHub 用户名和角色公开展示。'))return
      if(!current())return
      beginWriteCheck(scope);started=true;setPhase('创建公开项目')
      const created=await api.activity.create(intent,proof,abort.signal)
      if(!current())return
      receipt=parseCreationReceipt(created.repository,user,name)
      if(!receipt||receipt.id===intent.sourceId)throw Error('创建结果待确认')
      try{putWriteCheck(scope,{state:'confirmed',source:receipt.html_url,defaultBranch:receipt.default_branch})}
      catch{
        setUnsavedReceipt(receipt)
        setActivityResult({receipt,message:'项目已创建；核查记录保存失败，尚未发送参与请求。'})
        if(created.association.state==='not_ready'&&activitySessionInvalidated(created.association.failure))recheckSessionAfterRejection(created.association.failure)
        return
      }
      loadRecords(user)
      if(!fixture){try{localStorage.setItem(displayBranchKey(user.login,name),receipt.default_branch)}catch{}}
      setActivityResult({receipt,message:'项目已创建，暂未加入活动。请打开已创建项目或联系活动管理者核查。'})
      if(created.association.state!=='ready'){
        if(activitySessionInvalidated(created.association.failure)){recheckSessionAfterRejection(created.association.failure);return}
        if(created.association.failure)setActivityResult({receipt,message:'项目已创建，暂未加入活动。'+creationFailureText(created.association.failure,'参与活动')+' 请打开已创建项目或联系活动管理者核查。'})
        return
      }
      if(!current())return
      const topicScope:WriteCheckScope={actor:user.id,owner:route.owner,repo:route.repo,kind:'topic-participation',fixture,sourceId:intent.sourceId,targetId:receipt.id,topic:route.topic,targetOwner:receipt.owner.login,targetRepo:receipt.name}
      const original={state:'pending' as const,source:receipt.html_url,priorTopics:created.association.names}
      try{
        const pending=topicParticipationScopes(route.owner,route.repo,user.id,fixture,intent.sourceId).some(s=>s.sourceId===intent.sourceId&&s.topic===route.topic&&readWriteCheck(s)?.state==='pending')
        if(pending){setActivityResult({receipt,message:'项目已创建；暂时无法确认是否已加入活动，请返回活动核查。'});return}
        beginWriteCheck(topicScope,original)
      }catch{setActivityResult({receipt,message:'项目已创建；无法保存核查记录，尚未发送参与请求。'});return}
      setPhase('关联活动主题')
      try{
        const joined=await api.activity.join(intent,{...created,repository:receipt},abort.signal)
        if(!current())return
        if(!['associated','already_associated'].includes(joined.state)||joined.sourceId!==intent.sourceId||joined.topic!==route.topic||joined.target.id!==receipt.id||joined.target.full_name.toLowerCase()!==receipt.full_name.toLowerCase()||!joined.names.includes(route.topic)||!original.priorTopics.every(n=>joined.names.includes(n)))throw Error('关联结果待确认')
        putWriteCheck(topicScope,{...original,state:'confirmed'})
        await initializeActivity(user,receipt,abort.signal,current)
      }catch(e){
        if(!current())return
        if(definitiveCreationRejection(e)){
          try{clearWriteCheck(topicScope)}catch{setStorageError(WRITE_CHECK_ERROR)}
          if(activitySessionInvalidated(e)){
            // The server has definitively rejected this association. Invalidate
            // all shared session consumers; the proven creation and other locks survive.
            recheckSessionAfterRejection(e);return
          }
          setActivityResult({receipt,message:'项目已创建，暂未加入活动。' +creationFailureText(e,'参与活动')+' 请打开已创建项目或联系活动管理者核查。'})
        }else setActivityResult({receipt,message:'项目已创建，暂时无法确认是否已加入活动，请返回活动核查原操作。'})
      }
    }catch(e){
      if(!current())return
      if(receipt){setActivityResult({receipt,message:'项目已创建，暂时无法确认是否已加入活动，请返回活动核查。'});return}
      if(started){
        if(definitiveCreationRejection(e)){try{clearWriteCheck(scope)}catch{setStorageError(WRITE_CHECK_ERROR)}}
        loadRecords(user)
      }
      const state=requestState(e),definitive=!started||definitiveCreationRejection(e)
      if(definitive&&state==='name_conflict'){setNameError(creationFailureText(e));nameRef.current?.focus()}
      else setError(definitive?creationFailureText(e):'创建结果尚未确认，请先核查目标仓库。')
      if(activitySessionInvalidated(e))recheckSessionAfterRejection(e)
    }finally{if(flight.current===abort){flight.current=null;setPending(false);setPhase('')}}
  }
  async function initializeActivity(user:CreationUser,receipt:CreationReceipt,signal:AbortSignal,current:()=>boolean){
    if(!current())return
    const scope:WriteCheckScope={actor:user.id,owner:receipt.owner.login,repo:receipt.name,kind:'venture-init',fixture}
    const message=(text:string)=>setActivityResult({receipt,associated:true,message:'项目已创建并成功关联主题；'+text})
    message('尚未确认开通项目互动。')
    setPhase('核验项目互动开通条件')
    let initial:WriteCheck|undefined
    try{
      // A newly created name must not reuse an older initialization record.
      if(readWriteCheck(scope)){message('存在原开通记录，请在项目设置中核查。');return}
      assertVentureFileConflicts(scope)
      const preview=await api.interaction.get(scope.owner,scope.repo,signal,'import',user.id,receipt.id)
      if(!current())return
      const context=ventureContext(preview,user.id),imported=preview.importPreview
      if(preview.repositoryAccess!=='installed'||preview.repositoryId!==receipt.id||!context||context.branch!==receipt.default_branch)
        throw Error('目标项目身份、实际分支或授权未确认')
      if(preview.state==='ready'){message('项目当前已有互动配置，请在项目设置中核查。');return}
      if(preview.state!=='config_missing'||context.expectedFileSha!==null||preview.capability?.canInitialize!==true||!imported||
        !Array.isArray(imported.data.team)||imported.data.team.length||Object.entries(imported.data.namespaces??{}).some(([key,value])=>key!=='channel'||!Array.isArray(value)||value.length))
        throw Error('项目开通条件未确认，请在设置中手动核查')
      assertVentureFileConflicts(scope)
      if(readWriteCheck(scope))throw Error('已存在开通核查记录')
      const operation=crypto.randomUUID()
      const record:WriteCheck={state:'pending',operation,defaultBranch:context.branch,repositoryId:receipt.id}
      beginWriteCheck(scope,record);initial=record
      if(!current())return
      setPhase('开通项目互动与主页动态')
      const next=await api.interaction.initialize(scope.owner,scope.repo,operation,imported.importId,undefined,signal,{...context,expectedRepoId:receipt.id,autoFresh:true,confirmInitialMemberPublic:true})
      if(!current())return
      const verified=next.state==='sync_pending'&&!!next.activation
      const recordNext:WriteCheck={...record,state:verified?'confirmed':next.state==='awaiting_pr_merge'?'pending_pr':'pending',
        ...(next.issueNumber?{issueNumber:next.issueNumber}:{}),
        ...(next.prUrl||next.commitSha||next.issueUrl||next.branchUrl?{source:next.prUrl??(next.commitSha?receipt.html_url+'/commit/'+next.commitSha:next.issueUrl??next.branchUrl)}:{})}
      try{putWriteCheck(scope,recordNext)}catch{message(verified?'互动已开通，但核查记录保存失败，请核查原操作。':'开通回执保存失败，请核查原操作。');return}
      if(verified){
        setActivityResult(null);setCompleted({receipt,entry:activityPath,associated:true,activated:true})
      }else message(next.state==='awaiting_pr_merge'?'互动开通申请已提交，待维护 PR 合并生效。':next.issueNumber?'运营讨论已建立，开通尚未全部完成，请核查原操作。':'开通结果待核查，请勿重复提交。')
    }catch(error){
      if(!current())return
      if(initial&&definitiveVentureRejection(error)){
        try{clearWriteCheck(scope)}catch{message('开通核查记录无法更新，请核查原操作。');return}
      }
      message(initial&&!definitiveVentureRejection(error)?'开通结果待核查，请勿重复提交。':'互动尚未开通。'+creationFailureText(error,'开通项目互动')+' 请在项目设置中核查。')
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
  if(invalidActivity)return <section className={styles.page+' '+projectStyles.layout} aria-label="创建项目"><p role="alert">活动创建地址无效，请从活动页面重新进入，或使用普通创建入口。</p><Link to="/repository-create">普通创建项目</Link></section>
  return <section className={styles.page+' '+projectStyles.layout} aria-label="创建项目">
    <nav className={styles.breadcrumb} aria-label="面包屑">
      {pending||complete?<span>{returnLabel}</span>:<button type="button" onClick={cancel}>{returnLabel}</button>}
      <span aria-hidden="true">/</span><span aria-current="page">创建项目</span>
    </nav>
    <header className={styles.heading}><h1>创建项目</h1>{activityRoute&&<><p>{source?readmeFields(source.readme).title:'活动信息待核验'}</p>{sourceError?<p role="alert">{sourceError} <button type="button" onClick={()=>setSourceRevision(n=>n+1)}>重新读取活动</button></p>:!source&&<p role="status">正在读取活动…</p>}</>}</header>
    <section className={styles.panelShell}>
    {session.checking?<p role="status" className={styles.panel}>正在核验 GitHub 账号…</p>:
      !user?<div className={styles.panel}>
        {(session.error||error)&&<p role="alert" className={styles.error}>{session.error||error}</p>}
        <div className={styles.login}>
          {session.error?<><p>暂时无法核验项目所属账号。</p><button type="button" onClick={session.refresh}>重新核验账号</button></>:
            <><p>登录 GitHub 后，在你的个人账号下创建项目。</p><a className={styles.textAction} href={loginHref(activityRoute?activityPath:'/repository-create')}>登录 GitHub</a></>}
        </div>
      </div>:
      <Panel className={styles.panel} {...(canUseApp?{onSubmit:(event:FormEvent)=>void submit(event),noValidate:true}:{})}>
        <div className={styles.account}>
          <div className={styles.identity}>
            {user.avatarUrl&&!avatarFailed?<img className={styles.avatar} src={user.avatarUrl} alt="" onError={()=>setAvatarFailed(true)}/>:
              <span className={styles.avatar} aria-hidden="true">{user.login.slice(0,1).toUpperCase()}</span>}
            <div className={styles.accountText}><small>项目所属账号</small><strong>@{user.login}</strong></div>
          </div>
          <span className={styles.tag}><PublicIcon/> 公开项目</span>
        </div>
        {(error||storageError)&&<p role="alert" className={styles.error}>{storageError||error}</p>}
        {phase&&<p role="status">{phase}…</p>}
        {activityRoute&&source&&canUseApp&&!complete&&!activityResult&&<>{!participation&&<p role="status">正在核验参赛项目…</p>}
          {participation?.match==='unique'&&<p role="status">你已拥有参赛项目。 <Link to={resourcePath(participation.target.owner,participation.target.repo)!}>打开我的项目</Link>{pendingInit&&<> · 开通结果待核查。 <Link to={resourcePath(participation.target.owner,participation.target.repo)!+'/config/venture'}>核查互动开通</Link></>}</p>}
          {participation?.match==='unconfirmed'&&<p role="alert">暂时无法核验参赛项目。 <button type="button" onClick={()=>setSourceRevision(n=>n+1)}>重新核验</button></p>}
        </>}
        {complete&&<section role="status" aria-label="创建成功" className={styles.notice+' '+styles.confirmed}>
          <strong ref={completeTitle} tabIndex={-1}><CheckIcon/> {complete.associated?'项目已创建并成功关联主题':'项目已创建'}</strong><p>{complete.receipt.full_name}</p>{complete.activated&&<p>项目互动与主页动态已开通。</p>}
          <div className={styles.row+' '+styles.successActions}><Link className={styles.primary} to={complete.receipt.path} state={{creationHandoff:true,creationReceiptShown:true}}>打开项目</Link><a href={complete.receipt.html_url} target="_blank" rel="noopener noreferrer">在 GitHub 查看 <ExternalIcon/></a></div>
        </section>}
        {!complete&&activityResult&&<section role="status" className={styles.notice+' '+styles.confirmed}><strong>{activityResult.receipt.full_name}</strong><p>{activityResult.message}</p>{!pending&&<div className={styles.row}><Link to={activityResult.receipt.path} state={{creationHandoff:true}}>打开项目</Link>{activityResult.associated&&<Link to={activityResult.receipt.path+'/config/venture'}>核查互动开通</Link>}<Link to={returnPath}>{returnLabel}</Link>{!activityRoute&&<button type="button" onClick={()=>{setActivityResult(null);setName('');setDescription('');setError('');setNameError('')}}>创建其他项目</button>}</div>}</section>}
        {permissionBlocked&&<div className={styles.row}><button type="button" onClick={session.refresh}>重新核验账号</button></div>}
        {confirmedHere&&<section role="status" className={styles.notice+' '+styles.confirmed}>
          <strong>项目已创建：{confirmedHere.full_name}</strong>
          <p>核查记录保存失败，当前页面已确认创建成功。离开后可能需要重新核查，禁止重复提交。</p>
    
          <div className={styles.row}><Link to={confirmedHere.path} state={{creationHandoff:true}}>打开项目</Link><a href={confirmedHere.html_url} target="_blank" rel="noopener noreferrer">在 GitHub 查看 <ExternalIcon/></a></div>
        </section>}
        {records.filter(item=>item.record.state==='pending'&&item.scope.repo.toLowerCase()!==confirmedHere?.name.toLowerCase()).map(({scope})=><section key={scope.repo} className={styles.notice} role="status">
          <strong>暂时无法确认项目是否创建成功</strong><p>{scope.owner}/{scope.repo}</p>
          <small>请先在 GitHub 核查目标项目，避免重复创建。</small>
          <div className={styles.row}>
            <a href={'https://github.com/'+scope.owner+'/'+scope.repo} target="_blank" rel="noopener noreferrer">在 GitHub 核查 <ExternalIcon/></a>
            <button className={styles.icon+' '+styles.ghost} type="button" aria-label={'重新检查项目 '+scope.owner+'/'+scope.repo} title="重新检查项目" disabled={checking||pending} onClick={()=>void check(scope)}><RefreshIcon/></button>
            <button type="button" disabled={checking||pending} onClick={()=>acknowledge(scope)}>我已核查，允许再次提交</button>
          </div>
          {diagnostic?.key===scope.repo&&<p>{diagnostic.text} {diagnostic.connected&&<Link to={'/'+scope.owner+'/'+scope.repo}>打开现有项目（本次创建尚未确认）</Link>}</p>}
        </section>)}
        {!complete&&matching?.record.state==='confirmed'&&<section role="status" className={styles.notice+' '+styles.confirmed}><strong>此目标已创建。</strong><div className={styles.row}><Link to={'/'+matching.scope.owner+'/'+matching.scope.repo} state={{creationHandoff:true}}>打开项目</Link><a href={matching.record.source} target="_blank" rel="noopener noreferrer">在 GitHub 查看 <ExternalIcon/></a></div></section>}
        {complete?null:!canUseApp?<p role="status">{user.installation==='not_installed'?'请通过页面顶部的“未安装APP”授权 Jike Hackathon 访问你的 GitHub 项目。':user.installation==='suspended'?'个人 APP 安装已暂停。':'个人 APP 安装状态待确认。'} <button type="button" onClick={session.refresh}>重新核验账号</button>{activityRoute&&user.installation==='not_installed'&&<button type="button" onClick={()=>{installIntent.current=user.id;session.refresh()}}>核验并安装 APP</button>}</p>:<>
        <div className={styles.divider}/>
        <section className={styles.fieldGrid} aria-labelledby="creation-profile-heading">
          <h2 id="creation-profile-heading">项目资料</h2>
          <div className={styles.field}>
            <ProjectTextField id="repository-name" label="项目名称（必填）">
              <input ref={nameRef} id="repository-name" value={name} maxLength={100} required disabled={pending}
                aria-invalid={Boolean(nameError)} aria-describedby={'repository-preview repository-name-help'+(nameError?' repository-name-error':'')}
                onChange={e=>{setName(e.target.value);setNameError('')}}/>
            </ProjectTextField>
            <small id="repository-preview" className={styles.wrap}>github.com/{user.login}/{name}</small>
            <small id="repository-name-help">1–100 个英文字母、数字、点、下划线或连字符</small>
            {nameError&&<p id="repository-name-error" className={styles.error} role="alert">{nameError}</p>}
          </div>
          <div className={styles.descriptionField}>
            <ProjectTextField id="repository-description" label="项目介绍（选填）">
              <textarea id="repository-description" value={description} rows={2} disabled={pending} aria-describedby="repository-description-meta"
                onChange={e=>setDescription(Array.from(e.target.value).slice(0,DESCRIPTION_LIMIT).join(''))}/>
            </ProjectTextField>
            <ProjectDescriptionMeta id="repository-description-meta" value={description} limit={DESCRIPTION_LIMIT}/>
          </div>
        </section>
        <div className={styles.divider}/>
        <div className={styles.options} role="group" aria-label="固定初始化选项"><span><span className={styles.success}><CheckIcon/></span> 项目介绍</span><span><span className={styles.success}><CheckIcon/></span> 项目讨论</span>{activityRoute&&<span><span className={styles.success}><CheckIcon/></span> 项目互动与主页动态</span>}</div>
        <div className={styles.footer}>
          <div className={styles.actions}>
            {!pending&&<button type="button" onClick={cancel}>取消</button>}
            <button type="submit" className={styles.primary} disabled={pending||checking||locked||permissionBlocked||Boolean(storageError)||!!activityRoute&&!activityReady}>{pending?'正在创建…':<><PlusIcon/> {activityRoute?'创建项目并参与活动':'创建项目'}</>}</button>
          </div>
        </div>
        </>}
      </Panel>}
    </section>
  </section>
}
