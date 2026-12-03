import {RefreshIcon} from '../../shared/src/Presentation'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import RepoAccessNotice from '../../github-access/src/RepoAccessNotice'
import {requestState} from '../../shared/src/browser-http'
import {loginHref} from '../../github-access/src/access'
import {parseVentureConfig,serializeVentureConfig,ventureImages,readVentureImageDraft,updateVentureImageDraft} from '../../repo-home/src/venture-domain.mjs'
import {useVentureWrites} from '../../shared/src/useVentureWrites'
import type {VentureWriteKind,WriteCheck} from '../../shared/src/write-check'
import {definitiveVentureRejection,ventureContext,type ConfigActionResult,type ConfigSnapshot,type RepoConfigApi} from './service'
import styles from './ConfigPage.module.css'
import VentureImageFields from './VentureImageFields'
const kinds=['venture-init','venture-config','venture-channel-sync'] as const
const locked=(r:WriteCheck|null|undefined)=>!!r&&r.state!=='confirmed'
const message=(e:unknown)=>e instanceof Error?e.message:'Venture 请求失败'
export default function ConfigPage({api,owner,repo,helpHref,fixture=false}:{api:RepoConfigApi;owner:string;repo:string;helpHref?:string;fixture?:boolean}){
  const base='/'+owner+'/'+repo,github='https://github.com/'+owner+'/'+repo
  const [channelName,setChannelName]=useState('')
  const [snapshot,setSnapshot]=useState<ConfigSnapshot|null>(null),[draft,setDraft]=useState(''),[loading,setLoading]=useState(true)
  const [recovery,setRecovery]=useState(false)
  const [error,setError]=useState(''),[result,setResult]=useState<ConfigActionResult|null>(null),[revision,setRevision]=useState(0)
  const [checked,setChecked]=useState<{operation:string;actor:number;branch:string;head:string}|null>(null)
  const [confirmed,setConfirmed]=useState(false),[issue,setIssue]=useState(''),[imported,setImported]=useState<ConfigSnapshot|null>(null),[importLoading,setImportLoading]=useState(false)
  const readAbort=useRef<AbortController|null>(null),importAbort=useRef<AbortController|null>(null),dirty=useRef(false),discardOnSuccess=useRef(false),draftBase=useRef<{head?:string;file?:string|null;branch?:string}|null>(null)
  const live=useRef({draft,snapshot});live.current={draft,snapshot}
  const savedDraft=useRef<{actor:number;text:string;head?:string;file?:string|null}|null>(null)
  const writes=useVentureWrites(api.getAppSession,owner,repo,kinds,fixture,actor=>{
    if(actor&&dirty.current)savedDraft.current={actor,text:live.current.draft,head:draftBase.current?.head,file:draftBase.current?.file}
    setChannelName('');setChecked(null);dirty.current=false;discardOnSuccess.current=false;readAbort.current?.abort();importAbort.current?.abort();setSnapshot(null);setDraft('');setImported(null);setImportLoading(false);setResult(null);setError('');setIssue('');setConfirmed(false)
  })
  useEffect(()=>{
    const abort=new AbortController();readAbort.current=abort
    setRecovery(false);setChecked(null);setLoading(true);setSnapshot(null);setImported(null);setConfirmed(false)
    if(writes.checking)return()=>abort.abort()
    if(!writes.canUseApp){setLoading(false);setError(writes.sessionMessage);return()=>abort.abort()}
    void api.get(owner,repo,abort.signal,undefined,writes.actor??undefined).then(value=>{
      if(abort.signal.aborted)return
      if(value.repositoryAccess!=='installed')throw Error('当前账号未确认管理权限')
      setSnapshot(value)
      const previous=savedDraft.current
      if(writes.checking){if(!dirty.current&&!previous)setDraft(value.configText??'');return}
      if(previous&&previous.actor===writes.actor){setDraft(previous.text);dirty.current=true;draftBase.current={head:previous.head,file:previous.file,branch:draftBase.current?.branch}}
      savedDraft.current=null
      if(discardOnSuccess.current||!dirty.current){setDraft(value.configText??'');dirty.current=false;discardOnSuccess.current=false;draftBase.current={head:value.headSha,file:value.fileSha,branch:value.branch}}
      else if(draftBase.current?.head!==value.headSha||draftBase.current?.file!==value.fileSha||draftBase.current?.branch!==value.branch){setError('GitHub 配置版本已变化。请复制草稿后重新读取，不可覆盖新版本。');setSnapshot({...value,capability:undefined})}
    }).catch(e=>{if(!abort.signal.aborted){setError(message(e));setRecovery(requestState(e)==='repo_access_required')}}).finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return ()=>abort.abort()
  },[api,owner,repo,writes.actor,writes.checking,writes.canUseApp,writes.sessionMessage,writes.revision,revision])
  useEffect(()=>()=>importAbort.current?.abort(),[])
  const context=snapshot&&writes.actor?ventureContext(snapshot,writes.actor):null
  const cap=context&&snapshot?.repositoryAccess==='installed'?snapshot.capability:undefined
  const blocked=loading||writes.pending||!writes.ready||!context||!cap
  const init=writes.records['venture-init']
  const anyLock=kinds.some(k=>locked(writes.records[k]))
  const effective=parseVentureConfig(snapshot?.configText??null,owner,repo)
  const validation=parseVentureConfig(draft,owner,repo)
  const changed=draft!==(snapshot?.configText??'')
  const downgrade=effective.state==='ready'&&effective.config.version===2&&validation.state==='ready'&&validation.config.version===1
  const imageDraft=readVentureImageDraft(draft,owner,repo)
  const imageEditable=effective.state==='ready'&&snapshot?.state!=='invalid_config'&&!blocked&&!anyLock&&cap?.canSaveConfig===true&&!downgrade
  function changeImage(field?:'banner'|'cover',value?:string){
    if(!imageEditable||!imageDraft)return
    try{const next=updateVentureImageDraft(draft,owner,repo,field,value);dirty.current=true;setDraft(next)}
    catch(e){setError(message(e))}
  }
  const plan=snapshot?.plan
  const canSave=snapshot?.state!=='invalid_config'&&effective.state==='ready'&&!blocked&&!anyLock&&cap?.canSaveConfig===true&&changed&&!downgrade&&validation.state==='ready'&&snapshot?.configText!=null
  const canSync=snapshot?.state!=='invalid_config'&&effective.state==='ready'&&!blocked&&!anyLock&&!changed&&!!snapshot?.snapshotId&&!!plan?.hasChanges&&(!plan.createLabels.length||cap?.canCreateLabels===true)&&(!plan.removeIssueLabels.length||cap?.canRemoveLabels===true)&&(!plan.requiresConfirmation||confirmed)
  function reload(discard=false){
    if(writes.pending||loading)return
    if(!writes.canUseApp){writes.refresh();return}
    if(discard&&dirty.current&&!window.confirm('重新读取将放弃当前草稿，继续？'))return
    if(discard)discardOnSuccess.current=true
    setError('');setRevision(n=>n+1)
  }
  async function previewImport(){
    if(blocked||cap?.canInitialize!==true||importLoading||snapshot?.state!=='config_missing')return
    const abort=new AbortController();importAbort.current?.abort();importAbort.current=abort;setImportLoading(true);setChecked(null);setError('')
    try{
      const next=await api.get(owner,repo,abort.signal,'import',writes.actor??undefined)
      if(abort.signal.aborted)return
      if(!next.importPreview||next.headSha!==snapshot.headSha||next.fileSha!==snapshot.fileSha||next.branch!==snapshot.branch||next.capability?.user?.id!==writes.actor)throw Error('迁移预览或身份已变化，请重新读取')
      setImported(next)
    }catch(e){if(!abort.signal.aborted)setError(message(e))}
    finally{if(!abort.signal.aborted)setImportLoading(false)}
  }
  const originalBranch=init?.defaultBranch
  const canCheck=!blocked&&snapshot?.state==='config_missing'&&cap?.canInitialize===true&&init?.state==='pending'&&!!init.operation&&!init.issueNumber&&originalBranch===context?.branch&&!!imported?.importPreview&&!locked(writes.records['venture-config'])&&!locked(writes.records['venture-channel-sync'])
  const canRelease=canCheck&&checked?.operation===init?.operation&&checked?.actor===writes.actor&&checked?.branch===context?.branch&&checked?.head===context?.expectedHeadSha
  async function checkOriginal(){
    if(!canCheck||!init?.operation||!context||!imported?.importPreview)return
    setChecked(null);setResult(null);setError('')
    const job=writes.begin('venture-init',init,true);if(!job)return
    try{
      const next=await api.checkInitialization(owner,repo,init.operation,imported.importPreview.importId,job.controller.signal,context)
      if(!writes.isCurrent(job))return
      if(next.state==='operation_found'&&next.issueNumber&&next.issueUrl){
        writes.persist(job,{...init,issueNumber:next.issueNumber,source:next.issueUrl})
      }else if(next.state==='operation_not_found')setChecked({operation:init.operation,actor:context.actorId,branch:context.branch,head:context.expectedHeadSha})
      else throw Error('原操作核查结果无效')
      setResult(next)
    }catch(e){if(writes.isCurrent(job)){setError(message(e));setSnapshot(s=>s?{...s,capability:undefined}:s)}}
    finally{writes.finish(job)}
  }
  async function checkStoredInitialization(){
    if(writes.canUseApp||writes.checking||writes.pending||writes.error||!writes.authenticated||!writes.actor||!api.checkOriginalInitialization||init?.state!=='pending'||!init.operation||!init.defaultBranch||init.issueNumber)return
    const job=writes.beginInitializationCheck(init);if(!job)return
    setResult(null);setError('')
    try{
      const next=await api.checkOriginalInitialization(owner,repo,init.operation,init.defaultBranch,job.scope.actor,job.controller.signal)
      if(!writes.isCurrent(job))return
      if(next.state==='operation_found'&&next.issueNumber&&next.issueUrl)writes.persist(job,{...init,issueNumber:next.issueNumber,source:next.issueUrl})
      else if(next.state!=='operation_not_found')throw Error('原操作核查结果无效')
      // An absent result remains pending; only the installed flow may explicitly unlock.
      setResult(next)
    }catch(e){if(writes.isCurrent(job)){setError(message(e));if(requestState(e)==='actor_changed')writes.refresh()}}
    finally{writes.finish(job)}
  }
  function releaseMissing(){
    if(!canRelease||!window.confirm('已在 GitHub 人工核查原操作，仍存在迟到创建 Issue 的风险。确认仅解除本次核查锁？此操作不会创建 Issue。'))return
    if(writes.clear('venture-init')){setChecked(null);setResult(null);reload()}
  }
  const canCreateOnly=(name:string)=>!blocked&&!anyLock&&!changed&&!!snapshot?.snapshotId&&cap?.canCreateLabels===true&&!!plan?.createLabels.some(label=>label.name===name)
  function stageChannel(){
    const name=channelName.trim().toLowerCase()
    if(blocked||anyLock||changed||effective.state!=='ready'||cap?.canSaveConfig!==true||! /^[a-z0-9][a-z0-9._-]{0,91}$/.test(name))return
    const existing=effective.namespaces.channel??[]
    if(existing.includes('channel:'+name))return
    try{const next=serializeVentureConfig({...effective.config,namespaces:{...effective.config.namespaces,channel:[...existing.map(label=>label.slice(8)),name]}},owner,repo);dirty.current=true;setDraft(next);setChannelName('')}catch(e){setError(e instanceof Error?e.message:'频道名称无效')}
  }
  async function execute(kind:VentureWriteKind,resume=false,createOnlyChannel?:string){
    if(blocked||!snapshot||!context)return
    if(kind==='venture-config'&&!canSave||kind==='venture-channel-sync'&&!(createOnlyChannel?canCreateOnly(createOnlyChannel):canSync))return
    let operation:string|undefined,issueNumber:number|undefined
    if(kind==='venture-init'){
      if(!imported?.importPreview||cap?.canInitialize!==true||snapshot.state!=='config_missing'||locked(writes.records['venture-config'])||locked(writes.records['venture-channel-sync']))return
      if(resume){
        if(init?.state!=='pending'||!init.operation||originalBranch!==context.branch)return
        operation=init.operation;issueNumber=init.issueNumber??(issue.trim()?Number(issue):undefined)
        if(issueNumber===undefined||!Number.isSafeInteger(issueNumber)||issueNumber<1){setError('请输入有效 Issue 编号');return}
      }else{if(anyLock)return;operation=crypto.randomUUID()}
    }
    if(!window.confirm(kind==='venture-init'?'确认执行 Venture 初始化或恢复？系统将核验运营 Issue，锁定后提交配置。':kind==='venture-config'?'确认提交 Venture 配置？':createOnlyChannel?'确认仅创建 '+createOnlyChannel+' 标签？不会移除任何关联。':'确认执行频道标签同步？'))return
    setChecked(null)
    const initial:WriteCheck={state:'pending',...(operation?{operation,defaultBranch:context.branch}:{}),...(resume&&init?.issueNumber?{issueNumber:init.issueNumber}:{}),...(resume&&init?.source?{source:init.source}:{})}
    const job=writes.begin(kind,initial,resume);if(!job)return
    setError('');setResult(null)
    try{
      const next=kind==='venture-init'?await api.initialize(owner,repo,operation!,imported!.importPreview!.importId,issueNumber,job.controller.signal,context):
        kind==='venture-config'?await api.save(owner,repo,draft,context.expectedHeadSha,context.expectedFileSha,job.controller.signal,context):
        await api.sync(owner,repo,snapshot.snapshotId!,createOnlyChannel?false:confirmed,job.controller.signal,context,createOnlyChannel)
      if(!writes.isCurrent(job))return
      const record:WriteCheck={state:next.state==='partial_failure'?'pending':next.state==='awaiting_pr_merge'?'pending_pr':'confirmed',
        source:next.prUrl??next.branchUrl??(next.commitSha?github+'/commit/'+next.commitSha:next.issueUrl??initial.source),
        ...(operation?{operation,defaultBranch:context.branch}:{}),...((next.issueNumber??initial.issueNumber)?{issueNumber:next.issueNumber??initial.issueNumber}:{})}
      writes.persist(job,record);setResult(next)
      if(next.state==='partial_failure'){setSnapshot(s=>s?{...s,capability:undefined}:s)}
      else if(next.state!=='awaiting_pr_merge'){dirty.current=false;setRevision(n=>n+1)}
    }catch(e){
      if(writes.isCurrent(job)){
        if(definitiveVentureRejection(e)&&!resume)writes.clear(kind,job)
        setError(message(e));setSnapshot(s=>s?{...s,capability:undefined}:s)
      }
    }finally{writes.finish(job)}
  }
  return <main className={styles.page}>
    <nav className={styles.breadcrumb} aria-label="面包屑"><RepositoryLink to={base}>项目主页</RepositoryLink><span aria-hidden="true">/</span><RepositoryLink to={base+'/config'}>项目设置</RepositoryLink><span aria-hidden="true">/</span><span aria-current="page">项目互动</span></nav>
    <header className={styles.header}><p className={styles.eyebrow}>{owner}/{repo}</p><h1>项目互动设置</h1><p>实际默认分支上的 venture.config.yaml 生效。运营 Issue、团队、Channel 由此配置管理。</p>{helpHref&&<a href={helpHref}>配置操作手册</a>}</header>
    <section className={styles.panel} aria-labelledby="venture-current-heading"><div className={styles.panelHead}><h2 id="venture-current-heading">{snapshot?.state==='config_missing'?'开通项目互动':'当前设置'}</h2><button type="button" className={styles.iconAction} aria-label="重新读取当前设置" title="重新读取当前设置" disabled={loading||writes.pending} onClick={()=>reload(true)}><RefreshIcon/></button></div>
    {loading?<p role="status">正在读取…</p>:<p>{snapshot?.state??'读取失败'} {snapshot?.branch&&' · '+snapshot.branch}</p>}
    {snapshot?.repositoryAccess!=='installed'&&snapshot&&<p>仓库安装授权未确认，仅供读取。</p>}
    {!writes.authenticated&&!writes.checking&&<a href={loginHref(base+'/config/venture')}>登录 GitHub</a>}
    {recovery&&<><RepoAccessNotice owner={owner} repo={repo} reason="repo_access_required" onRetry={()=>reload()}/></>}
    {snapshot?.capability?.error&&<p role="status">{snapshot.capability.error}{snapshot.capability.retryAfter&&' 请至少等待 '+snapshot.capability.retryAfter+' 秒后重试。'}</p>}
    {error&&<p role="alert">{error}</p>}{writes.error&&<p role="alert">{writes.error}</p>}
    {kinds.map(kind=>{const record=writes.records[kind];return record&&<div key={kind}><p>{kind}：{record.state==='pending'?'写入结果未知，等待核查':record.state==='pending_pr'?'等待 GitHub 审核与合并':'已确认'} {record.source&&<a href={record.source} target="_blank" rel="noreferrer">GitHub 来源</a>}</p>
    {record.operation&&<p>初始化操作标识：<code>{record.operation}</code>{record.issueNumber&&<> · <a href={github+'/issues/'+record.issueNumber} target="_blank" rel="noreferrer">原运营 Issue #{record.issueNumber}</a></>}</p>}
    {kind==='venture-init'&&record.state==='pending'&&!writes.canUseApp&&<p>原默认分支：{record.defaultBranch} · <a href={github+'/issues?q='+encodeURIComponent('is:issue '+record.operation)} target="_blank" rel="noreferrer">在 GitHub 人工核查原操作</a>{!record.issueNumber&&api.checkOriginalInitialization&&<button type="button" disabled={writes.checking||writes.pending||!!writes.error} onClick={()=>void checkStoredInitialization()}>核查原初始化</button>}。核查不会创建 Issue 或解除原操作锁；恢复初始化仍需安装 APP。</p>}
    {locked(record)&&!(kind==='venture-init'&&record.state==='pending')&&<button disabled={writes.pending||!writes.ready} onClick={()=>{if(window.confirm('已在 GitHub 核查实际结果及 PR 状态，确认解除锁定？')&&writes.clear(kind))reload()}}>已核查，解除锁定并重新读取</button>}</div>})}
    {result&&<p role="status">{result.state==='operation_found'?'已找到原运营 Issue，请确认继续原初始化':result.state==='operation_not_found'?'本次完整核查未找到原操作，不能确认从未创建':result.state==='awaiting_pr_merge'?'修改已提交，等待合并后生效':result.state==='partial_failure'?'设置尚未确认生效':result.state==='sync_pending'?'设置已提交，请核对频道同步':result.state}{result.error?'：'+result.error:''}{result.prUrl&&<a href={result.prUrl} target="_blank" rel="noreferrer"> 查看 PR</a>}{result.issueUrl&&<a href={result.issueUrl} target="_blank" rel="noreferrer"> 查看运营 Issue</a>}</p>}
    {snapshot?.state==='sync_branch_missing'&&<p role="alert">实际默认分支 {snapshot.branch} 不存在。请 <a href={github+'/settings'} target="_blank" rel="noreferrer">在 GitHub 核实并修正默认分支</a>，然后重新读取。分支修正前不能开通项目互动。</p>}
    {snapshot&&['source_invalid','source_unlocked','error'].includes(snapshot.state)&&<p role="alert">项目互动暂未开通：{snapshot.error||'当前来源无法核验'}。请 <a href={github} target="_blank" rel="noreferrer">在 GitHub 检查设置与运营记录</a>，修复后重新读取。</p>}
    {snapshot?.state==='label_conflict'&&<p role="alert">{snapshot.error} <a href={github+'/labels'} target="_blank" rel="noreferrer">在 GitHub 核查标签</a></p>}
    {snapshot?.state==='invalid_config'&&<div className={styles.warningPanel}><p role="alert">{snapshot.error||'Venture 配置无效。'} 请由有权限的维护者在 GitHub 按分支保护规则修复后重新读取。{snapshot.headSha&&/^[a-f\d]{40}$/i.test(snapshot.headSha)&&<a href={github+'/blob/'+snapshot.headSha+'/venture.config.yaml'} target="_blank" rel="noreferrer">查看实际默认分支的配置文件</a>}</p></div>}
    {effective.state==='ready'&&<><dl className={styles.overview}><div><dt>项目简介</dt><dd>{effective.config.description||'未设置'}</dd></div><div><dt>项目横幅（Banner）</dt><dd>{ventureImages(effective.config).banner?'已设置':'未设置'}</dd></div><div><dt>项目封面（Cover，可选）</dt><dd>{ventureImages(effective.config).cover?'已设置':'未设置'}</dd></div><div><dt>团队成员</dt><dd>{effective.config.team.length} 人 · <Link to={base+'/members'}>查看团队</Link></dd></div><div><dt>讨论频道</dt><dd>{effective.namespaces.channel===undefined?'未管理':effective.namespaces.channel.length?effective.namespaces.channel.length+' 个 · '+effective.namespaces.channel.join('、'):'明确设为空（0 个）'}</dd></div></dl><details className={styles.secondaryDetails}><summary>查看技术详情</summary><p>venture.config.yaml · 默认分支 {snapshot?.branch} · 配置引用 Issue #{effective.config.updates}（锁定状态需另行核验）</p></details></>}
    {snapshot?.state==='config_missing'&&<>{init?.state==='pending'&&<p role="status">{init.issueNumber?'动态发布位置 #'+init.issueNumber+' 已创建，设置尚未生效；仍需核验锁定。':'创建结果尚未确认，请核查原操作，不要重复创建。'}</p>}<ol className={styles.initSteps}>
      <li><strong>1. 读取迁移预览</strong><span>显式读取 main 的旧团队与 Channel 配置；不迁移 status 或覆盖 LabourChain 配置。</span></li>
      <li><strong>2. 建立运营 Issue</strong><span>建立或核查原运营 Issue，并核验锁定。</span></li>
      <li><strong>3. 提交配置</strong><span>运营 Issue 锁定后才能提交配置；以实际回执确认结果。</span></li>
    </ol>
      <button disabled={blocked||importLoading||cap?.canInitialize!==true} onClick={()=>void previewImport()}>读取迁移预览</button>
      {imported?.importPreview&&<><p>已读取迁移预览。来源：{imported.importPreview.source}；成员 {imported.importPreview.data.team.length} 人；频道 {imported.importPreview.data.namespaces?.channel?.join('、')||'无或未管理'}。</p><details className={styles.secondaryDetails}><summary>查看迁移详情</summary><pre className={styles.raw}>{JSON.stringify(imported.importPreview.data,null,2)}</pre></details>
      {init?.state==='pending'?<><label>已核查的运营 Issue 编号（留空时核查原操作）<input value={issue} disabled={!!init.issueNumber||writes.pending} onChange={e=>{setIssue(e.target.value);setChecked(null)}} placeholder={init.issueNumber?.toString()}/></label>{!init.issueNumber&&!issue.trim()?<button disabled={!canCheck} onClick={()=>void checkOriginal()}>核查原初始化</button>:<button disabled={blocked||originalBranch!==context?.branch} onClick={()=>void execute('venture-init',true)}>恢复原初始化</button>}{canRelease&&<p><a href={github+'/issues'} target="_blank" rel="noreferrer">在 GitHub 人工核查原操作</a><button onClick={releaseMissing}>人工核查后解除原操作锁</button></p>}{originalBranch!==context?.branch&&<p>原操作默认分支无法核验；保留核查锁，请在 GitHub 人工核查。</p>}</>:<button disabled={blocked||anyLock} onClick={()=>void execute('venture-init')}>确认开通项目互动</button>}</>}
    </>}
    </section>
    <div className={styles.configGrid}>
    {(snapshot?.configText!=null||draft)&&<section className={styles.panel}><h2>编辑项目设置</h2>
      {imageEditable&&(imageDraft?<VentureImageFields images={imageDraft} owner={owner} repo={repo} onChange={changeImage}/>:<p role="status">请先修正设置文件，再编辑项目图片。</p>)}
      <label className={styles.editorLabel} htmlFor="repo-config-source">设置文件（高级 YAML）</label><textarea id="repo-config-source" className={styles.editor} value={draft} readOnly={snapshot?.state==='invalid_config'||effective.state!=='ready'||blocked||anyLock||cap?.canSaveConfig!==true} onChange={e=>{dirty.current=true;setDraft(e.target.value)}}/>
      {validation.state==='invalid_config'&&<p role="alert">{validation.error}</p>}
      {downgrade&&<p role="alert">不允许将已生效的 Venture v2 降级为 v1。</p>}
      <p>离开或重新登录前，请复制尚未提交的草稿。</p>{snapshot?.state!=='invalid_config'&&<div className={styles.actions}><button type="button" disabled={!canSave} onClick={()=>void execute('venture-config')}>提交设置</button></div>}
    </section>}
    {snapshot&&snapshot.state!=='config_missing'&&snapshot.state!=='invalid_config'&&snapshot.state!=='sync_branch_missing'&&<section className={styles.panel}><h2>讨论频道</h2>
      {effective.state==='ready'&&cap?.canSaveConfig===true&&<><label>新频道名称<input value={channelName} onChange={e=>setChannelName(e.target.value)} disabled={blocked||anyLock||changed}/></label><button disabled={blocked||anyLock||changed||! /^[a-z0-9][a-z0-9._-]{0,91}$/.test(channelName.trim().toLowerCase())||(effective.namespaces.channel??[]).includes('channel:'+channelName.trim().toLowerCase())} onClick={stageChannel}>添加到设置草稿</button><p>先提交设置并等待生效，再单独创建对应标签。</p></>}
      {!plan?<p>没有可执行的 Channel 同步计划。</p>:<><dl className={styles.syncMetrics}><div><dt>创建标签</dt><dd>{plan.impact.definitions}</dd></div><div><dt>移除 Issue 关联</dt><dd>{plan.impact.removals}</dd></div></dl><p>保留标签定义及其他命名空间。</p><details className={styles.secondaryDetails} open={plan.requiresConfirmation||undefined}><summary>查看影响范围</summary><ul>{plan.createLabels.map(x=><li key={x.name}>创建 {x.name}</li>)}{plan.removeIssueLabels.map(x=><li key={x.number}>#{x.number}：移除 {x.labels.join('、')}</li>)}</ul></details>
      {plan.requiresConfirmation&&<label className={styles.confirm}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认移除上述关联</label>}
      {plan.createLabels.map(label=><button key={label.name} disabled={!canCreateOnly(label.name)} onClick={()=>void execute('venture-channel-sync',false,label.name)}>仅创建 {label.name} 标签</button>)}
      <button disabled={!canSync} onClick={()=>void execute('venture-channel-sync')}>确认并执行 Label 同步</button></>}
    </section>}
    </div>
  </main>
}
