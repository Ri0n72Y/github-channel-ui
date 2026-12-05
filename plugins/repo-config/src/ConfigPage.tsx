import {retryHint} from '../../shared/src/rate-limit-copy'
import {CheckIcon,PlusIcon,RefreshIcon,SettingsActionIcon} from '../../shared/src/Presentation'
import {useEffect,useRef,useState} from 'react'
import {useLocation} from 'react-router'
import ProfileFilesEditor from './ProfileFilesEditor'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import RepoAccessNotice from '../../github-access/src/RepoAccessNotice'
import {ProblemNotice,ProblemDiagnostic,problemDetails,readProblem,writeProblem,type Problem} from '../../shared/src/RequestProblem'
import {requestState,requestFailure} from '../../shared/src/browser-http'
import {loginHref} from '../../github-access/src/access'
import {parseVentureConfig,validVentureDescriptionChange,type VentureConfig} from '../../repo-home/src/venture-domain.mjs'
import {readSettingsDraft,prepareSettingsDraft,draftChannels,draftImages,changedSettings,type VentureSettingsDraft} from './venture-settings-draft'
import {useVentureWrites} from '../../shared/src/useVentureWrites'
import {recheckSessionAfterRejection} from '../../shared/src/session-change'
import type {VentureWriteKind,WriteCheck} from '../../shared/src/write-check'
import {definitiveVentureRejection,ventureContext,type ConfigActionResult,type ConfigSnapshot,type RepoConfigApi} from './service'
import styles from './ConfigPage.module.css'
import projectStyles from '../../shared/src/ProjectFields.module.css'
import VentureSettingsFields from './VentureSettingsFields'
const configKinds=['venture-init','venture-config','venture-channel-sync','venture-member'] as const
const kinds=[...configKinds,'venture-readme','venture-cover','venture-banner','venture-description'] as const
const locked=(r:WriteCheck|null|undefined)=>!!r&&r.state!=='confirmed'
const message=(e:unknown)=>e instanceof Error?e.message:'Venture 请求失败'
type SaveReadback={key:string;config:VentureConfig;fileSha?:string}
export default function ConfigPage({api,owner,repo,helpHref,fixture=false}:{api:RepoConfigApi;owner:string;repo:string;helpHref?:string;fixture?:boolean}){
  const base='/'+owner+'/'+repo,github='https://github.com/'+owner+'/'+repo
  const location=useLocation(),profileMode=!!api.getProfileFiles&&!!api.writeProfileFile&&!!api.checkProfileFile
  const [profileDirty,setProfileDirty]=useState(false)
  const [channelName,setChannelName]=useState('')
  const [snapshot,setSnapshot]=useState<ConfigSnapshot|null>(null),[draft,setDraft]=useState<VentureSettingsDraft|null>(null),[loading,setLoading]=useState(true)
  const [recovery,setRecovery]=useState(false)
  const [error,setErrorText]=useState(''),[problem,setProblem]=useState<Problem|null>(null),[result,setResult]=useState<ConfigActionResult|null>(null),[revision,setRevision]=useState(0)
  function setError(value:string){setErrorText(value);setProblem(null)}
  function showReadFailure(e:unknown,subject='读取项目设置'){setErrorText(message(e));setProblem(readProblem(subject,problemDetails(e)))}
  const [checked,setChecked]=useState<{operation:string;actor:number;branch:string;head:string;ready?:true}|null>(null)
  const [confirmed,setConfirmed]=useState(false),[issue,setIssue]=useState(''),[imported,setImported]=useState<ConfigSnapshot|null>(null),[importLoading,setImportLoading]=useState(false)
  const readAbort=useRef<AbortController|null>(null),importAbort=useRef<AbortController|null>(null),dirty=useRef(false),discardOnSuccess=useRef(false),draftBase=useRef<{head?:string;file?:string|null;branch?:string}|null>(null)
  const live=useRef(draft);live.current=draft
  // Unmatched save evidence belongs to this mounted page, not to the draft or success message.
  const pendingReadbacks=useRef(new Map<string,SaveReadback>())
  const lastSave=useRef<SaveReadback|null>(null)
  const readbackKey=(actor:number,branch:string)=>JSON.stringify([owner.toLowerCase(),repo.toLowerCase(),actor,branch])
  const savedDraft=useRef<{actor:number;draft:VentureSettingsDraft;head?:string;file?:string|null;branch?:string}|null>(null)
  const writes=useVentureWrites(api.getAppSession,owner,repo,kinds,fixture,actor=>{
    if(actor&&dirty.current&&live.current)savedDraft.current={actor,draft:live.current,head:draftBase.current?.head,file:draftBase.current?.file,branch:draftBase.current?.branch}
    lastSave.current=null;setChannelName('');setChecked(null);dirty.current=false;discardOnSuccess.current=false;readAbort.current?.abort();importAbort.current?.abort();setSnapshot(null);setDraft(null);setImported(null);setImportLoading(false);setResult(null);setError('');setIssue('');setConfirmed(false)
  })
  useEffect(()=>{
    const abort=new AbortController();readAbort.current=abort
    setRecovery(false);setChecked(null);setLoading(true);setSnapshot(null);setImported(null);setConfirmed(false)
    if(writes.checking)return()=>abort.abort()
    if(!writes.canUseApp){setLoading(false);setError(writes.sessionMessage);return()=>abort.abort()}
    void api.get(owner,repo,abort.signal,undefined,writes.actor??undefined).then(value=>{
      if(abort.signal.aborted)return
      if(value.repositoryAccess!=='installed')throw requestFailure('当前账号未确认管理权限',403)
      const readContext=writes.actor?ventureContext(value,writes.actor):null
      if(readContext?.expectedFileSha){
        const key=readbackKey(readContext.actorId,readContext.branch),pending=pendingReadbacks.current.get(key)
        const actual=parseVentureConfig(value.configText??null,owner,repo)
        if(pending&&actual.state==='ready'&&(!pending.fileSha||pending.fileSha===readContext.expectedFileSha)&&changedSettings(pending.config,actual.config).length===0){
          pendingReadbacks.current.delete(key);lastSave.current=pending
        }
      }
      setSnapshot(value)
      const previous=savedDraft.current
      const incoming=readSettingsDraft(value.configText??null,owner,repo)
      if(writes.checking){if(!dirty.current&&!previous)setDraft(incoming);return}
      if(previous&&previous.actor===writes.actor){setDraft(previous.draft);dirty.current=true;draftBase.current={head:previous.head,file:previous.file,branch:previous.branch}}
      savedDraft.current=null
      if(discardOnSuccess.current||!dirty.current){setDraft(incoming);setChannelName('');dirty.current=false;discardOnSuccess.current=false;draftBase.current={head:value.headSha,file:value.fileSha,branch:value.branch}}
      else if(draftBase.current?.head!==value.headSha||draftBase.current?.file!==value.fileSha||draftBase.current?.branch!==value.branch){setError('GitHub 配置版本已变化。未保存的修改已保留，请重新读取后再编辑。');setSnapshot({...value,capability:undefined})}
    }).catch(e=>{if(!abort.signal.aborted){showReadFailure(e);setRecovery(requestState(e)==='repo_access_required')}}).finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return ()=>abort.abort()
  },[api,owner,repo,writes.actor,writes.checking,writes.canUseApp,writes.sessionMessage,writes.revision,revision])
  useEffect(()=>()=>importAbort.current?.abort(),[])
  const context=snapshot&&writes.actor?ventureContext(snapshot,writes.actor):null
  const cap=context&&snapshot?.repositoryAccess==='installed'?snapshot.capability:undefined
  const blocked=loading||writes.pending||!writes.ready||!context||!cap||profileDirty
  const init=writes.records['venture-init']
  const initIdentityMismatch=init?.state!=='confirmed'&&init?.repositoryId!==undefined&&snapshot?.repositoryId!==init.repositoryId
  const canStart=snapshot?.state==='config_missing'||snapshot?.state==='profile_only'
  const anyLock=configKinds.some(k=>locked(writes.records[k]))
  const effective=parseVentureConfig(snapshot?.configText??null,owner,repo)
  let prepared:ReturnType<typeof prepareSettingsDraft>|null=null,validationError=''
  if(draft)try{const next=prepareSettingsDraft(draft,owner,repo);if(!validVentureDescriptionChange(next.config.description,effective.state==='ready'?effective.config.description:undefined))throw Error('请用一句话介绍你的项目，最多350字，不能换行');prepared=next}catch(e){validationError=message(e)}
  const changedGroups=effective.state==='ready'&&prepared?changedSettings(effective.config,prepared.config):[]
  const changed=!!draft&&(effective.state!=='ready'||!prepared||changedGroups.length>0)
  const currentReadbackKey=context?readbackKey(context.actorId,context.branch):null
  const saved=!!lastSave.current&&lastSave.current.key===currentReadbackKey&&effective.state==='ready'&&!loading&&!!context?.expectedFileSha&&(!lastSave.current.fileSha||lastSave.current.fileSha===context.expectedFileSha)&&changedSettings(lastSave.current.config,effective.config).length===0
  const downgrade=effective.state==='ready'&&effective.config.version===2&&draft?.version===1
  const formAllowed=effective.state==='ready'&&snapshot?.state!=='invalid_config'&&cap?.canSaveConfig===true&&!!context?.expectedFileSha&&!!draft&&(!profileMode||context.branch==='main')
  const formDisabled=blocked||anyLock||!formAllowed||downgrade
  function changeDraft(next:VentureSettingsDraft){
    if(formDisabled)return
    lastSave.current=null;dirty.current=true;setDraft(next);setConfirmed(false)
  }
  const channels=draft?draftChannels(draft):undefined
  const plan=snapshot?.plan
  const canSave=formAllowed&&!formDisabled&&changed&&!!prepared&&snapshot?.configText!=null&&(!profileMode||!changedGroups.includes('项目资料'))
  const channelReadbackReady=!!context?.expectedFileSha&&!!currentReadbackKey&&!pendingReadbacks.current.has(currentReadbackKey)
  const canSync=channelReadbackReady&&snapshot?.state!=='invalid_config'&&effective.state==='ready'&&!blocked&&!anyLock&&!changed&&!!snapshot?.snapshotId&&!!plan?.hasChanges&&(!plan.createLabels.length||cap?.canCreateLabels===true)&&(!plan.removeIssueLabels.length||cap?.canRemoveLabels===true)&&(!plan.requiresConfirmation||confirmed)
  function reload(discard=false){
    if(writes.pending||loading)return
    if(!writes.canUseApp){writes.refresh();return}
    if(discard&&dirty.current&&!window.confirm('重新读取将放弃当前草稿，继续？'))return
    if(discard)discardOnSuccess.current=true
    setError('');setRevision(n=>n+1)
  }
  async function previewImport(){
    if(blocked||cap?.canInitialize!==true||importLoading||!canStart||initIdentityMismatch)return
    const abort=new AbortController();importAbort.current?.abort();importAbort.current=abort;setImportLoading(true);setChecked(null);setError('')
    try{
      const next=await api.get(owner,repo,abort.signal,'import',writes.actor??undefined)
      if(abort.signal.aborted)return
      if(!next.importPreview||next.headSha!==snapshot.headSha||next.fileSha!==snapshot.fileSha||next.branch!==snapshot.branch||next.capability?.user?.id!==writes.actor||init?.repositoryId!==undefined&&next.repositoryId!==init.repositoryId)throw Error('迁移预览或身份已变化，请重新读取')
      setImported(next)
    }catch(e){if(!abort.signal.aborted)showReadFailure(e,'读取开通资料')}
    finally{if(!abort.signal.aborted)setImportLoading(false)}
  }
  const originalBranch=init?.defaultBranch
  const canCheck=!blocked&&!initIdentityMismatch&&canStart&&cap?.canInitialize===true&&init?.state==='pending'&&!!init.operation&&!init.issueNumber&&originalBranch===context?.branch&&!!imported?.importPreview&&!locked(writes.records['venture-config'])&&!locked(writes.records['venture-channel-sync'])
  const canRelease=canCheck&&checked?.operation===init?.operation&&checked?.actor===writes.actor&&checked?.branch===context?.branch&&checked?.head===context?.expectedHeadSha
  async function checkOriginal(){
    if(!canCheck||!init?.operation||!context||!imported?.importPreview)return
    setChecked(null);setResult(null);setError('')
    const job=writes.begin('venture-init',init,true);if(!job)return
    try{
      const next=await api.checkInitialization(owner,repo,init.operation,imported.importPreview.importId,job.controller.signal,{...context,...(init.repositoryId===undefined?{}:{expectedRepoId:init.repositoryId})})
      if(!writes.isCurrent(job))return
      if(next.state==='operation_found'&&next.issueNumber&&next.issueUrl){
        writes.persist(job,{...init,issueNumber:next.issueNumber,source:next.issueUrl})
      }else if(next.state==='operation_not_found')setChecked({operation:init.operation,actor:context.actorId,branch:context.branch,head:context.expectedHeadSha})
      else throw Error('原操作核查结果无效')
      setResult(next)
    }catch(e){if(writes.isCurrent(job)){showReadFailure(e,'核查原操作');setSnapshot(s=>s?{...s,capability:undefined}:s)}}
    finally{writes.finish(job)}
  }
  async function checkStoredInitialization(){
    if(writes.canUseApp||writes.checking||writes.pending||writes.error||!writes.authenticated||!writes.actor||!api.checkOriginalInitialization||init?.state!=='pending'||!init.operation||!init.defaultBranch||init.issueNumber&&!init.repositoryId)return
    const job=writes.beginInitializationCheck(init);if(!job)return
    setResult(null);setError('')
    try{
      const next=await api.checkOriginalInitialization(owner,repo,init.operation,init.defaultBranch,job.scope.actor,job.controller.signal,init.repositoryId)
      if(!writes.isCurrent(job))return
      if((next.state==='operation_found'||next.state==='operation_ready')&&next.issueNumber&&next.issueUrl&&(!init.issueNumber||init.issueNumber===next.issueNumber))writes.persist(job,{...init,issueNumber:next.issueNumber,source:next.issueUrl})
      else if(next.state!=='operation_not_found')throw Error('原操作核查结果无效')
      // An absent result remains pending; only the installed flow may explicitly unlock.
      setResult(next)
    }catch(e){if(writes.isCurrent(job)){showReadFailure(e,'核查原操作');if(requestState(e)==='actor_changed')recheckSessionAfterRejection(e)}}
    finally{writes.finish(job)}
  }
  const canCheckReady=!!api.checkOriginalInitialization&&!blocked&&!initIdentityMismatch&&!!snapshot&&['ready','sync_pending'].includes(snapshot.state)&&init?.state==='pending'&&!!init.repositoryId&&!!init.operation&&originalBranch===context?.branch
  const canReleaseReady=canCheckReady&&checked?.ready===true&&checked.operation===init?.operation&&checked.actor===writes.actor&&checked.branch===context?.branch&&checked.head===context?.expectedHeadSha
  async function checkReadyOriginal(){
    if(!canCheckReady||!context||!init?.operation||!init.defaultBranch||!api.checkOriginalInitialization)return
    setChecked(null);setResult(null);setError('')
    const job=writes.beginInitializationCheck(init);if(!job)return
    try{
      const next=await api.checkOriginalInitialization(owner,repo,init.operation,init.defaultBranch,job.scope.actor,job.controller.signal,init.repositoryId)
      if(!writes.isCurrent(job))return
      if(next.state!=='operation_ready'||!next.issueNumber||!next.issueUrl||init.issueNumber&&init.issueNumber!==next.issueNumber)throw Error('当前开通事实与原操作不匹配')
      if(writes.persist(job,{...init,issueNumber:next.issueNumber,source:next.issueUrl})){
        setResult(next);setChecked({operation:init.operation,actor:context.actorId,branch:context.branch,head:context.expectedHeadSha,ready:true})
      }
    }catch(e){if(writes.isCurrent(job))showReadFailure(e,'核查原操作')}
    finally{writes.finish(job)}
  }
  function releaseReady(){
    if(!canReleaseReady||!window.confirm('已在 GitHub 核查当前配置和原运营讨论，确认仅解除原操作锁？此操作不会重新开通。'))return
    if(writes.clear('venture-init')){setChecked(null);setResult(null);reload()}
  }
  function releaseMissing(){
    if(!canRelease||!window.confirm('已在 GitHub 人工核查原操作，仍存在迟到创建 Issue 的风险。确认仅解除本次核查锁？此操作不会创建 Issue。'))return
    if(writes.clear('venture-init')){setChecked(null);setResult(null);reload()}
  }
  const canCreateOnly=(name:string)=>channelReadbackReady&&!blocked&&!anyLock&&!changed&&!!snapshot?.snapshotId&&cap?.canCreateLabels===true&&!!plan?.createLabels.some(label=>label.name===name)
  function stageChannel(){
    const name=channelName.trim().toLowerCase()
    if(formDisabled||!draft||! /^[a-z0-9][a-z0-9._-]{0,91}$/.test(name)||(channels??[]).includes(name))return
    changeDraft({...draft,namespaces:{...draft.namespaces,channel:[...(draft.namespaces?.channel??[]),name]}});setChannelName('')
  }
  async function execute(kind:VentureWriteKind,resume=false,createOnlyChannel?:string){
    if(blocked||!snapshot||!context)return
    if(kind==='venture-config'&&!canSave||kind==='venture-channel-sync'&&!(createOnlyChannel?canCreateOnly(createOnlyChannel):canSync))return
    let operation:string|undefined,issueNumber:number|undefined
    if(kind==='venture-init'){
      if(!imported?.importPreview||cap?.canInitialize!==true||!canStart||initIdentityMismatch||locked(writes.records['venture-config'])||locked(writes.records['venture-channel-sync']))return
      if(resume){
        if(init?.state!=='pending'||!init.operation||originalBranch!==context.branch)return
        operation=init.operation;issueNumber=init.issueNumber??(issue.trim()?Number(issue):undefined)
        if(issueNumber===undefined||!Number.isSafeInteger(issueNumber)||issueNumber<1){setError('请输入有效 Issue 编号');return}
      }else{if(anyLock)return;operation=crypto.randomUUID()}
    }
    if(!window.confirm(kind==='venture-init'?(resume?'确认继续原开通操作？':'确认开通项目互动？')+' 首次开通将公开本人的 GitHub 用户名及项目管理者角色，已有同账号成员资料会保留。':
      kind==='venture-config'?'确认保存：'+changedGroups.join('、')+'？保存会整理配置格式，原注释可能移除。':
      createOnlyChannel?'确认启用 '+createOnlyChannel.slice(8)+' 频道？不会移除关联。':
      '确认应用频道变更？'+(plan?.requiresConfirmation?'将从 '+plan.impact.issues+' 条讨论中移除 '+plan.impact.removals+' 项频道关联，讨论内容及其他频道不会删除。':'')))return
    setChecked(null)
    const initial:WriteCheck={state:'pending',...(operation?{operation,defaultBranch:context.branch}:{}),...(resume&&init?.repositoryId!==undefined?{repositoryId:init.repositoryId}:{}),...(resume&&init?.issueNumber?{issueNumber:init.issueNumber}:{}),...(resume&&init?.source?{source:init.source}:{})}
    const job=writes.begin(kind,initial,resume);if(!job)return
    setError('');setResult(null)
    try{
      const next=kind==='venture-init'?await api.initialize(owner,repo,operation!,imported!.importPreview!.importId,issueNumber,job.controller.signal,{...context,confirmInitialMemberPublic:true,...(initial.repositoryId===undefined?{}:{expectedRepoId:initial.repositoryId})}):
        kind==='venture-config'?await api.save(owner,repo,prepared!.text,context.expectedHeadSha,context.expectedFileSha,job.controller.signal,context):
        await api.sync(owner,repo,snapshot.snapshotId!,createOnlyChannel?false:confirmed,job.controller.signal,context,createOnlyChannel)
      if(!writes.isCurrent(job))return
      const record:WriteCheck={state:next.state==='partial_failure'?'pending':next.state==='awaiting_pr_merge'?'pending_pr':'confirmed',
        source:next.prUrl??next.branchUrl??(next.commitSha?github+'/commit/'+next.commitSha:next.issueUrl??initial.source),
        ...(operation?{operation,defaultBranch:context.branch}:{}),...(initial.repositoryId===undefined?{}:{repositoryId:initial.repositoryId}),...((next.issueNumber??initial.issueNumber)?{issueNumber:next.issueNumber??initial.issueNumber}:{})}
      if(!writes.persist(job,record)){setSnapshot(s=>s?{...s,capability:undefined}:s);return}
      setResult(next)
      if(kind==='venture-config'&&record.state==='confirmed'&&prepared){
        const key=readbackKey(context.actorId,context.branch)
        pendingReadbacks.current.set(key,{key,config:prepared.config,fileSha:next.fileSha});lastSave.current=null
      }
      if(kind==='venture-channel-sync')lastSave.current=null
      if(next.state==='partial_failure'){setSnapshot(s=>s?{...s,capability:undefined}:s)}
      else if(next.state!=='awaiting_pr_merge'){dirty.current=false;setRevision(n=>n+1)}
    }catch(e){
      if(writes.isCurrent(job)){
        if(definitiveVentureRejection(e)&&!resume)writes.clear(kind,job)
        setErrorText(message(e));setProblem(writeProblem(kind==='venture-init'?'开通项目互动':kind==='venture-config'?'保存设置':'应用频道变更',problemDetails(e),!definitiveVentureRejection(e)||resume));setSnapshot(s=>s?{...s,capability:undefined}:s)
      }
    }finally{writes.finish(job)}
  }
  const normalReady=!loading&&!!snapshot&&['ready','sync_pending'].includes(snapshot.state)&&snapshot.repositoryAccess==='installed'&&writes.canUseApp&&!!cap&&formAllowed&&!anyLock&&!error&&!writes.error&&!snapshot.error&&!snapshot.capability?.error&&!recovery&&!result&&!saved&&!imported
  const refreshButton=<button type="button" className={styles.iconAction} aria-label="重新读取当前设置" title="重新读取当前设置" disabled={loading||writes.pending} onClick={()=>reload(true)}><RefreshIcon/></button>
  return <section className={styles.page+' '+styles.venturePage+' '+projectStyles.layout} aria-label="项目互动设置">
    <nav className={styles.breadcrumb} aria-label="面包屑"><RepositoryLink to={base}>项目主页</RepositoryLink><span aria-hidden="true">/</span><RepositoryLink to={base+'/config'}>项目设置</RepositoryLink><span aria-hidden="true">/</span><span aria-current="page">项目互动</span></nav>
    <header className={styles.header}><p className={styles.eyebrow}>{owner}/{repo}</p><h1>项目互动设置</h1>{helpHref&&<a href={helpHref}>配置操作手册</a>}{normalReady&&refreshButton}</header>
    {profileMode&&<ProfileFilesEditor api={api} owner={owner} repo={repo} writes={writes} interactionDirty={changed} interactionLoading={loading} interactionHead={snapshot?.headSha} onDirty={setProfileDirty} onSaved={()=>{setImported(null);setChecked(null);setRevision(n=>n+1)}} autoOpen={new URLSearchParams(location.search).get('profile')==='1'}/>}
    {!normalReady&&<section className={styles.panel} aria-labelledby="venture-current-heading"><div className={styles.panelHead}><h2 id="venture-current-heading">项目互动状态</h2>{refreshButton}</div>
    {loading?<p role="status">正在读取…</p>:<p role="status">{snapshot?.state==='profile_only'?'已配置资料，尚未开通项目互动':snapshot?.state==='config_missing'?'尚未开通项目互动':snapshot?.state==='ready'||snapshot?.state==='sync_pending'?'已开通':'暂时无法确认状态'}</p>}
    {snapshot?.repositoryAccess!=='installed'&&snapshot&&<p>仓库安装授权未确认，仅供读取。</p>}
    {!writes.authenticated&&!writes.checking&&<a href={loginHref(base+'/config/venture')}>登录 GitHub</a>}
    {recovery&&<><RepoAccessNotice owner={owner} repo={repo} reason="repo_access_required" onRetry={()=>reload()}/></>}
    {snapshot?.capability?.error&&<ProblemNotice role="status" problem={readProblem('确认管理权限',snapshot.capability)}/>}
    {error&&(problem?<ProblemNotice problem={problem}/>:<p role="alert">{error}</p>)}{writes.error&&<ProblemNotice problem={{summary:'暂时无法确认账号或核查记录，不能提交。',diagnostic:writes.error}}/>}
    {initIdentityMismatch&&<p role="alert">原开通记录的项目身份无法核验，请在 GitHub 人工核查；不能继续或解除原操作锁。</p>}
    {canCheckReady&&<p><button disabled={writes.pending} onClick={()=>void checkReadyOriginal()}><RefreshIcon/>核查已开通项目的原操作</button>{canReleaseReady&&<button disabled={writes.pending} onClick={releaseReady}><CheckIcon/>人工核查后解除原操作锁</button>}</p>}
    {configKinds.map(kind=>{const record=writes.records[kind];return record&&!record.fileEvidence&&record.state!=='confirmed'&&<div key={kind}><p>{kind==='venture-init'?'开通项目互动':kind==='venture-config'?'保存设置':kind==='venture-member'?'成员资料':'应用频道变更'}：{record.state==='pending'?'写入结果未知，请先核查':kind==='venture-init'?'开通申请已提交，合并后生效':'修改已提交，等待合并后生效'} {record.source&&<a href={record.source} target="_blank" rel="noreferrer">查看上次修改</a>}</p>
    {record.operation&&record.issueNumber&&<p><a href={github+'/issues/'+record.issueNumber} target="_blank" rel="noreferrer">查看原动态发布位置</a></p>}
    {kind==='venture-init'&&record.state==='pending'&&writes.canUseApp&&record.operation&&!record.issueNumber&&<p><a href={github+'/issues?q='+encodeURIComponent('is:issue '+record.operation)} target="_blank" rel="noreferrer">在 GitHub 人工核查原操作</a></p>}
    {kind==='venture-init'&&record.state==='pending'&&!writes.canUseApp&&<p>原默认分支：{record.defaultBranch} · <a href={github+'/issues?q='+encodeURIComponent('is:issue '+record.operation)} target="_blank" rel="noreferrer">在 GitHub 人工核查原操作</a>{(!record.issueNumber||record.repositoryId!==undefined)&&api.checkOriginalInitialization&&<button type="button" disabled={writes.checking||writes.pending||!!writes.error} onClick={()=>void checkStoredInitialization()}><RefreshIcon/>核查原初始化</button>}。核查不会创建 Issue 或解除原操作锁；恢复初始化仍需安装 APP。</p>}
    {locked(record)&&!(kind==='venture-init'&&record.state==='pending')&&<button disabled={writes.pending||!writes.ready||kind==='venture-init'&&initIdentityMismatch} onClick={()=>{if(window.confirm('已在 GitHub 核查实际结果及 PR 状态，确认解除锁定？')&&writes.clear(kind))reload()}}><CheckIcon/>已核查，解除锁定并重新读取</button>}</div>})}
    {saved&&!result&&<p role="status">设置已保存</p>}
    {result&&<div role="status"><p>{saved?'设置已保存':result.state==='operation_ready'?'已核实当前配置与原运营讨论，原操作仍需人工确认':result.state==='operation_found'?'已找到原动态发布位置，请确认继续开通':result.state==='operation_not_found'?'本次完整核查未找到原操作，不能确认从未创建':result.state==='awaiting_pr_merge'?'修改已提交，等待合并后生效':result.state==='partial_failure'?(result.issueNumber?'项目动态发布位置已建立，开通尚未完成':'操作尚未全部完成，请核查'):result.state==='sync_pending'?'设置已提交，请核对频道变更':result.state==='ready'?'操作已确认，请核对重新读取的设置':'操作已提交，请重新读取确认'}{result.prUrl&&<a href={result.prUrl} target="_blank" rel="noreferrer"> 查看修改</a>}{result.issueUrl&&<a href={result.issueUrl} target="_blank" rel="noreferrer"> 查看动态发布位置</a>}</p>{(result.error||result.retryAfter)&&<ProblemNotice role="status" problem={{summary:result.outcomeUnknown?'结果仍需核查，避免重复提交。':'请核对操作结果。',diagnostic:result.error,retryAfter:result.retryAfter??undefined}}/>}{result.failed?.map((failure,index)=><div key={index}><p>{failure.name?.replace(/^channel:/,'')??failure.label?.replace(/^channel:/,'')??(failure.number?'讨论 #'+failure.number:'操作失败')}：尚未完成。{retryHint(failure)?' '+retryHint(failure):''}</p><ProblemDiagnostic diagnostic={failure.error}/></div>)}</div>}
    {profileMode&&snapshot?.branch&&snapshot.branch!=='main'&&snapshot.state!=='sync_branch_missing'&&<p role="status">当前项目使用其他默认分支，暂不能在这里保存项目设置。</p>}
    {snapshot?.state==='sync_branch_missing'&&<p role="alert">项目默认分支不存在。请 <a href={github+'/settings'} target="_blank" rel="noreferrer">在 GitHub 核实并修正默认分支</a>，然后重新读取。分支修正前不能开通项目互动。</p>}
    {snapshot?.state==='error'&&<ProblemNotice problem={readProblem('读取项目设置',snapshot)}/>}
    {snapshot&&['source_invalid','source_unlocked'].includes(snapshot.state)&&<div role="alert"><p>{snapshot.state==='source_invalid'?'动态发布位置无法确认。':'动态发布位置尚未满足发布条件。'}请 <a href={github} target="_blank" rel="noreferrer">在 GitHub 检查设置与运营记录</a>，修复后重新读取。</p><ProblemDiagnostic diagnostic={snapshot.error}/></div>}
    {snapshot?.state==='label_conflict'&&<div role="alert"><p>频道设置存在冲突。 <a href={github+'/labels'} target="_blank" rel="noreferrer">在 GitHub 核查频道</a></p><ProblemDiagnostic diagnostic={snapshot.error}/></div>}
    {snapshot?.state==='invalid_config'&&<div className={styles.warningPanel}><p role="alert">项目设置格式有误。请由有权限的维护者在 GitHub 按分支保护规则修复后重新读取。{snapshot.headSha&&/^[a-f\d]{40}$/i.test(snapshot.headSha)&&<a href={github+'/blob/'+snapshot.headSha+'/venture.config.yaml'} target="_blank" rel="noreferrer">查看实际默认分支的配置文件</a>}</p><ProblemDiagnostic diagnostic={snapshot.error}/></div>}
    {canStart&&<>
      <p>开通后可以管理团队、发布项目动态和设置讨论频道。</p>
      {init?.state==='pending'&&<p role="status">{init.issueNumber?'项目动态发布位置已建立，开通尚未完成。':'创建结果尚未确认，请核查原操作。'}</p>}
      {!imported&&cap?.canInitialize===true&&(!anyLock||init?.state==='pending')&&<button disabled={blocked||importLoading||initIdentityMismatch} onClick={()=>void previewImport()}><PlusIcon/>{importLoading?'正在读取…':init?.state==='pending'?'读取开通核查资料':'开通项目互动'}</button>}
      {imported?.importPreview&&<><p>将保留 {imported.importPreview.data.team.length} 位成员，{imported.importPreview.data.namespaces?.channel===undefined?'未设置讨论频道':imported.importPreview.data.namespaces.channel.length?'频道：'+imported.importPreview.data.namespaces.channel.map(x=>x.replace(/^channel:/i,'')).join('、'):'无频道'}。</p><p>{imported.importPreview.data.team.some(member=>member.githubUsername?.toLowerCase()===imported.capability?.user?.login.toLowerCase())?'团队已有本人资料，将原样保留。':'首次开通将把本人（@'+imported.capability?.user?.login+'）作为项目管理者加入团队，用户名和角色公开展示。'}</p><button type="button" disabled={writes.pending} onClick={()=>{setImported(null);setChecked(null)}}><SettingsActionIcon name="close"/>取消</button>
      {init?.state==='pending'?<><label>已核查的原动态讨论编号（留空时核查原操作）<input value={issue} disabled={!!init.issueNumber||writes.pending} onChange={e=>{setIssue(e.target.value);setChecked(null)}} placeholder={init.issueNumber?.toString()}/></label>{!init.issueNumber&&!issue.trim()?<button disabled={!canCheck} onClick={()=>void checkOriginal()}><RefreshIcon/>核查原初始化</button>:<button disabled={blocked||initIdentityMismatch||originalBranch!==context?.branch} onClick={()=>void execute('venture-init',true)}><CheckIcon/>继续开通项目互动</button>}{canRelease&&<p><button onClick={releaseMissing}><CheckIcon/>人工核查后解除原操作锁</button></p>}{originalBranch!==context?.branch&&<p>原操作默认分支无法核验；保留核查锁，请在 GitHub 人工核查。</p>}</>:<button disabled={blocked||anyLock} onClick={()=>void execute('venture-init')}><CheckIcon/>确认开通</button>}</>}
    </>}
    </section>}
    <div className={styles.ventureSettingsGrid}>
    {formAllowed&&effective.state==='ready'&&draft&&<VentureSettingsFields hideProfile={profileMode} draft={draft} source={effective.config} owner={owner} repo={repo} disabled={formDisabled} changed={changed} onChange={changeDraft}/>}
    {!formAllowed&&draft&&dirty.current&&!writes.checking&&writes.actor!==null&&<section className={styles.panel+' '+styles.settingsFull} aria-label="保留的项目设置草稿"><p>未保存的修改已保留，重新核验权限后可继续编辑。</p><dl><dt>项目名称</dt><dd>{draft['display-name']??repo}</dd><dt>项目简介</dt><dd>{draft.description??''}</dd><dt>项目横幅</dt><dd>{draftImages(draft).banner??''}</dd><dt>项目封面</dt><dd>{draftImages(draft).cover??''}</dd><dt>动态发布位置</dt><dd>{draft.updates}</dd><dt>团队成员</dt><dd>{draft.team.map(member=><div key={member.id}><p>{member.name} {member.role}</p><p>{member.bio}</p><p>{member.githubUsername} {member.avatarUrl}</p>{member.links?.map((link,index)=><p key={index}>{link.label}：{link.url}</p>)}</div>)}</dd><dt>讨论频道</dt><dd>{channels===undefined?'尚未设置':channels.join('、')||'暂无频道'}</dd></dl></section>}
    {effective.state==='ready'&&snapshot&&snapshot.state!=='invalid_config'&&snapshot.state!=='sync_branch_missing'&&(formAllowed||plan?.hasChanges&&cap&&(cap.canCreateLabels||cap.canRemoveLabels))&&<section className={styles.panel+' '+styles.settingsChannels} aria-labelledby="venture-channels-heading"><h2 id="venture-channels-heading">讨论频道</h2>
      {formAllowed&&draft&&<>
        {channels===undefined?<><p>尚未设置讨论频道</p><button disabled={formDisabled} onClick={()=>changeDraft({...draft,namespaces:{...draft.namespaces,channel:[]}})}><PlusIcon/>设置频道</button></>:channels.length===0?<p>暂无频道</p>:<ul className={styles.channelRows}>{channels.map(name=><li key={name}><span>{name}</span><button type="button" aria-label={'移除频道 '+name} disabled={formDisabled} onClick={()=>{if(channels.length===1&&!window.confirm('移除最后一个频道？保存后频道列表将为空。'))return;changeDraft({...draft,namespaces:{...draft.namespaces,channel:draft.namespaces!.channel!.filter(x=>x.replace(/^channel:/i,'').toLowerCase()!==name)}})}}><SettingsActionIcon name="trash"/>移除</button></li>)}</ul>}
        <div className={styles.channelAdd}><label className={styles.formField}>新频道名称<input value={channelName} onChange={e=>setChannelName(e.target.value)} disabled={formDisabled}/></label><button disabled={formDisabled||! /^[a-z0-9][a-z0-9._-]{0,91}$/.test(channelName.trim().toLowerCase())||(channels??[]).includes(channelName.trim().toLowerCase())} onClick={stageChannel}><PlusIcon/>添加频道</button></div>
        <p className={styles.fieldHint}>添加或移除频道先修改设置，保存生效后再应用频道变更。</p>
      </>}
      {!plan?<p role="status">暂时无法确认频道变更，请重新读取。</p>:plan.hasChanges&&<div className={styles.planGroup}>
        <p>{changed?'保存并生效后，再应用频道变更。':!channelReadbackReady?'请先确认设置实际生效，再应用频道变更。':'部分频道变更尚未应用。'}</p>
        {plan.createLabels.map(label=>cap?.canCreateLabels===true&&<button key={label.name} disabled={!canCreateOnly(label.name)} onClick={()=>void execute('venture-channel-sync',false,label.name)}><CheckIcon/>启用频道 {label.name.slice(8)}</button>)}
        {plan.requiresConfirmation&&cap?.canRemoveLabels===true&&<><details className={styles.secondaryDetails}><summary>查看受影响的讨论</summary><p>将从 {plan.impact.issues} 条讨论中移除 {plan.impact.removals} 项频道关联，讨论内容及其他频道不会删除。</p><ul>{plan.removeIssueLabels.map(x=><li key={x.number}><a href={github+'/issues/'+x.number} target="_blank" rel="noreferrer">讨论 #{x.number}</a>：{x.labels.map(label=>label.replace(/^channel:/,'')).join('、')}</li>)}</ul></details><label className={styles.confirm}><input type="checkbox" checked={confirmed} disabled={blocked||anyLock||changed||!channelReadbackReady} onChange={e=>setConfirmed(e.target.checked)}/>确认移除上述频道关联</label></>}
        {(!plan.createLabels.length||cap?.canCreateLabels===true)&&(!plan.removeIssueLabels.length||cap?.canRemoveLabels===true)&&<button disabled={!canSync} onClick={()=>void execute('venture-channel-sync')}><CheckIcon/>应用频道变更</button>}
      </div>}
    </section>}
    {formAllowed&&<section className={styles.settingsSave} aria-label="保存项目设置">
      <div className={styles.saveSummary}>
      <p>{profileMode?'此处保存团队与频道设置。':'此处保存项目资料、团队与频道设置。'}</p>
      {validationError&&<p role="alert">{validationError}</p>}{downgrade&&<p role="alert">当前设置版本不能降级。</p>}
      {writes.pending?<p role="status">正在处理…</p>:changed&&<p role="status">有未保存的修改{changedGroups.length?'：'+changedGroups.join('、'):''}</p>}</div>
      <div className={styles.actions}><button type="button" disabled={!canSave} onClick={()=>void execute('venture-config')}><CheckIcon/>保存设置</button>{changed&&<button type="button" disabled={writes.pending||loading} onClick={()=>reload(true)}><SettingsActionIcon name="close"/>放弃修改</button>}</div>
    </section>}
    </div>
  </section>
}
