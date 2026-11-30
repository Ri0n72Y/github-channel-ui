import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router'
import {loginHref} from '../../github-access/src/access'
import {parseVentureConfig} from '../../repo-home/src/venture-domain.mjs'
import {useVentureWrites} from '../../shared/src/useVentureWrites'
import type {VentureWriteKind,WriteCheck} from '../../shared/src/write-check'
import {definitiveVentureRejection,ventureContext,type ConfigActionResult,type ConfigSnapshot,type RepoConfigApi} from './service'
import styles from './ConfigPage.module.css'
const kinds=['venture-init','venture-config','venture-channel-sync'] as const
const locked=(r:WriteCheck|null|undefined)=>!!r&&r.state!=='confirmed'
const message=(e:unknown)=>e instanceof Error?e.message:'Venture 请求失败'
export default function ConfigPage({api,owner,repo,helpHref,fixture=false}:{api:RepoConfigApi;owner:string;repo:string;helpHref?:string;fixture?:boolean}){
  const base='/'+owner+'/'+repo,github='https://github.com/'+owner+'/'+repo
  const [snapshot,setSnapshot]=useState<ConfigSnapshot|null>(null),[draft,setDraft]=useState(''),[loading,setLoading]=useState(true)
  const [error,setError]=useState(''),[result,setResult]=useState<ConfigActionResult|null>(null),[revision,setRevision]=useState(0)
  const [confirmed,setConfirmed]=useState(false),[issue,setIssue]=useState(''),[imported,setImported]=useState<ConfigSnapshot|null>(null),[importLoading,setImportLoading]=useState(false)
  const readAbort=useRef<AbortController|null>(null),importAbort=useRef<AbortController|null>(null),dirty=useRef(false),discardOnSuccess=useRef(false),draftBase=useRef<{head?:string;file?:string|null;branch?:string}|null>(null)
  const live=useRef({draft,snapshot});live.current={draft,snapshot}
  const savedDraft=useRef<{actor:number;text:string;head?:string;file?:string|null}|null>(null)
  const writes=useVentureWrites(api.getSessionActor,owner,repo,kinds,fixture,actor=>{
    if(actor&&dirty.current)savedDraft.current={actor,text:live.current.draft,head:draftBase.current?.head,file:draftBase.current?.file}
    dirty.current=false;discardOnSuccess.current=false;readAbort.current?.abort();importAbort.current?.abort();setSnapshot(null);setDraft('');setImported(null);setImportLoading(false);setResult(null);setError('');setIssue('');setConfirmed(false)
  })
  useEffect(()=>{
    const abort=new AbortController();readAbort.current=abort
    setLoading(true);setSnapshot(null);setImported(null);setConfirmed(false)
    void api.get(owner,repo,abort.signal).then(value=>{
      if(abort.signal.aborted)return
      setSnapshot(value)
      const previous=savedDraft.current
      if(writes.checking){if(!dirty.current&&!previous)setDraft(value.configText??'');return}
      if(previous&&previous.actor===writes.actor){setDraft(previous.text);dirty.current=true;draftBase.current={head:previous.head,file:previous.file,branch:draftBase.current?.branch}}
      savedDraft.current=null
      if(discardOnSuccess.current||!dirty.current){setDraft(value.configText??'');dirty.current=false;discardOnSuccess.current=false;draftBase.current={head:value.headSha,file:value.fileSha,branch:value.branch}}
      else if(draftBase.current?.head!==value.headSha||draftBase.current?.file!==value.fileSha||draftBase.current?.branch!==value.branch){setError('GitHub 配置版本已变化。请复制草稿后重新读取，不可覆盖新版本。');setSnapshot({...value,capability:undefined})}
    }).catch(e=>{if(!abort.signal.aborted)setError(message(e))}).finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return ()=>abort.abort()
  },[api,owner,repo,writes.actor,writes.checking,writes.revision,revision])
  useEffect(()=>()=>importAbort.current?.abort(),[])
  const context=snapshot&&writes.actor?ventureContext(snapshot,writes.actor):null
  const cap=context&&snapshot?.repositoryAccess==='installed'?snapshot.capability:undefined
  const blocked=loading||writes.pending||!writes.ready||!context||!cap
  const init=writes.records['venture-init']
  const anyLock=kinds.some(k=>locked(writes.records[k]))
  const effective=parseVentureConfig(snapshot?.configText??null,owner,repo)
  const validation=parseVentureConfig(draft,owner,repo)
  const changed=draft!==(snapshot?.configText??'')
  const plan=snapshot?.plan
  const canSave=!blocked&&!anyLock&&cap?.canSaveConfig===true&&changed&&validation.state==='ready'&&snapshot?.configText!=null
  const canSync=!blocked&&!anyLock&&!changed&&!!snapshot?.snapshotId&&!!plan?.hasChanges&&(!plan.createLabels.length||cap?.canCreateLabels===true)&&(!plan.removeIssueLabels.length||cap?.canRemoveLabels===true)&&(!plan.requiresConfirmation||confirmed)
  function reload(discard=false){
    if(writes.pending||loading)return
    if(discard&&dirty.current&&!window.confirm('重新读取将放弃当前草稿，继续？'))return
    if(discard)discardOnSuccess.current=true
    setError('');setRevision(n=>n+1)
  }
  async function previewImport(){
    if(blocked||cap?.canInitialize!==true||importLoading||snapshot?.state!=='config_missing')return
    const abort=new AbortController();importAbort.current?.abort();importAbort.current=abort;setImportLoading(true);setError('')
    try{
      const next=await api.get(owner,repo,abort.signal,'import')
      if(abort.signal.aborted)return
      if(!next.importPreview||next.headSha!==snapshot.headSha||next.fileSha!==snapshot.fileSha||next.branch!==snapshot.branch||next.capability?.user?.id!==writes.actor)throw Error('迁移预览或身份已变化，请重新读取')
      setImported(next)
    }catch(e){if(!abort.signal.aborted)setError(message(e))}
    finally{if(!abort.signal.aborted)setImportLoading(false)}
  }
  async function execute(kind:VentureWriteKind,resume=false){
    if(blocked||!snapshot||!context)return
    if(kind==='venture-config'&&!canSave||kind==='venture-channel-sync'&&!canSync)return
    let operation:string|undefined,issueNumber:number|undefined
    if(kind==='venture-init'){
      if(!imported?.importPreview||cap?.canInitialize!==true||snapshot.state!=='config_missing'||locked(writes.records['venture-config'])||locked(writes.records['venture-channel-sync']))return
      if(resume){
        if(init?.state!=='pending'||!init.operation)return
        operation=init.operation;issueNumber=init.issueNumber??(issue.trim()?Number(issue):undefined)
        if(issueNumber===undefined||!Number.isSafeInteger(issueNumber)||issueNumber<1){setError('请输入有效 Issue 编号');return}
      }else{if(anyLock)return;operation=crypto.randomUUID()}
    }
    if(!window.confirm(kind==='venture-init'?'确认执行 Venture 初始化或恢复？系统将核验运营 Issue，锁定后提交配置。':kind==='venture-config'?'确认提交 Venture 配置？':'确认执行 Channel Label 同步？'))return
    const initial:WriteCheck={state:'pending',...(operation?{operation}:{}),...(issueNumber?{issueNumber}:{}),...(resume&&init?.source?{source:init.source}:{})}
    const job=writes.begin(kind,initial,resume);if(!job)return
    setError('');setResult(null)
    try{
      const next=kind==='venture-init'?await api.initialize(owner,repo,operation!,imported!.importPreview!.importId,issueNumber,job.controller.signal,context):
        kind==='venture-config'?await api.save(owner,repo,draft,context.expectedHeadSha,context.expectedFileSha,job.controller.signal,context):
        await api.sync(owner,repo,snapshot.snapshotId!,confirmed,job.controller.signal,context)
      if(!writes.isCurrent(job))return
      const record:WriteCheck={state:next.state==='partial_failure'?'pending':next.state==='awaiting_pr_merge'?'pending_pr':'confirmed',
        source:next.prUrl??next.branchUrl??(next.commitSha?github+'/commit/'+next.commitSha:next.issueUrl??initial.source),
        ...(operation?{operation}:{}),...((next.issueNumber??issueNumber)?{issueNumber:next.issueNumber??issueNumber}:{})}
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
    <nav className={styles.breadcrumb}><Link to={base}>项目</Link><Link to={base+'/config'}>Config</Link><span>Venture</span></nav>
    <header className={styles.header}><p className={styles.eyebrow}>{owner}/{repo}</p><h1>项目运营设置</h1><p>实际默认分支上的 venture.config.yaml 生效。运营 Issue、团队、Channel 由此配置管理。</p>{helpHref&&<a href={helpHref}>配置操作手册</a>}</header>
    <section className={styles.panel}><div className={styles.panelHead}><h2>配置状态</h2><button disabled={loading||writes.pending} onClick={()=>reload(true)}>重新读取</button></div>
    {loading?<p role="status">正在读取…</p>:<p>{snapshot?.state??'读取失败'} {snapshot?.branch&&' · '+snapshot.branch}</p>}
    {snapshot?.repositoryAccess!=='installed'&&snapshot&&<p>仓库安装授权未确认，仅供读取。</p>}
    {writes.actor===null&&!writes.checking&&<a href={loginHref(base+'/config/venture')}>登录 GitHub</a>}
    {snapshot?.capability?.error&&<p role="status">{snapshot.capability.error}</p>}
    {error&&<p role="alert">{error}</p>}{writes.error&&<p role="alert">{writes.error}</p>}
    {kinds.map(kind=>{const record=writes.records[kind];return record&&<div key={kind}><p>{kind}：{record.state==='pending'?'写入结果未知，等待核查':record.state==='pending_pr'?'等待 GitHub 审核与合并':'已确认'} {record.source&&<a href={record.source} target="_blank" rel="noreferrer">GitHub 来源</a>}</p>
    {record.operation&&<p>初始化操作标识：<code>{record.operation}</code>{record.issueNumber&&' · Issue #'+record.issueNumber}</p>}
    {locked(record)&&!(kind==='venture-init'&&record.state==='pending'&&snapshot?.state==='config_missing')&&<button disabled={writes.pending||!writes.ready} onClick={()=>{if(window.confirm('已在 GitHub 核查实际结果及 PR 状态，确认解除锁定？')&&writes.clear(kind))reload()}}>已核查，解除锁定并重新读取</button>}</div>})}
    {result&&<p role="status">{result.state==='awaiting_pr_merge'?'修改已提交，等待合并后生效':result.state==='partial_failure'?'设置尚未确认生效':result.state==='sync_pending'?'设置已提交，请核对频道同步':result.state}{result.error?'：'+result.error:''}{result.prUrl&&<a href={result.prUrl} target="_blank" rel="noreferrer"> 查看 PR</a>}{result.issueUrl&&<a href={result.issueUrl} target="_blank" rel="noreferrer"> 查看运营 Issue</a>}</p>}
    </section>
    {effective.state==='ready'&&<section className={styles.panel}><h2>当前生效设置</h2><dl className={styles.metadata}><div><dt>项目简介</dt><dd>{effective.config.description||'未设置'}</dd></div><div><dt>封面</dt><dd>{effective.config.cover?'已设置安全封面':'未设置'}</dd></div><div><dt>团队成员</dt><dd>{effective.config.team.length} 人 · <Link to={base+'/members'}>查看团队</Link></dd></div><div><dt>讨论频道</dt><dd>{effective.namespaces.channel===undefined?'未管理':effective.namespaces.channel.length?effective.namespaces.channel.length+' 个 · '+effective.namespaces.channel.join('、'):'明确设为空（0 个）'}</dd></div></dl><details className={styles.secondaryDetails}><summary>查看技术详情</summary><p>venture.config.yaml · 默认分支 {snapshot?.branch} · 配置引用 Issue #{effective.config.updates}（锁定状态需另行核验）</p></details></section>}
    {snapshot?.state==='config_missing'&&<section className={styles.panel}><h2>开通项目运营</h2>{init?.state==='pending'&&<p role="status">{init.issueNumber?'动态发布位置 #'+init.issueNumber+' 已创建，设置尚未生效；仍需核验锁定。':'创建结果尚未确认，请核查原操作，不要重复创建。'}</p>}<p>初始化将显式读取 main 的旧团队与 Channel 配置；不会迁移 status 或覆盖 LabourChain 配置。运营 Issue 必须锁定后才能提交配置。</p>
      <button disabled={blocked||importLoading||cap?.canInitialize!==true} onClick={()=>void previewImport()}>读取迁移预览</button>
      {imported?.importPreview&&<><p>已读取迁移预览。来源：{imported.importPreview.source}；成员 {imported.importPreview.data.team.length} 人；频道 {imported.importPreview.data.namespaces?.channel?.join('、')||'无或未管理'}。</p><details className={styles.secondaryDetails}><summary>查看迁移详情</summary><pre className={styles.raw}>{JSON.stringify(imported.importPreview.data,null,2)}</pre></details>
      {init?.state==='pending'?<><label>已核查的运营 Issue 编号（必须填写；不会重新创建）<input value={issue} disabled={!!init.issueNumber||writes.pending} onChange={e=>setIssue(e.target.value)} placeholder={init.issueNumber?.toString()}/></label><button disabled={blocked} onClick={()=>void execute('venture-init',true)}>恢复原初始化</button></>:<button disabled={blocked||anyLock} onClick={()=>void execute('venture-init')}>确认初始化 Venture</button>}</>}
    </section>}
    <div className={styles.configGrid}>
    {(snapshot?.configText!=null||draft)&&<section className={styles.panel}><h2>编辑项目设置</h2>
      <label className={styles.editorLabel} htmlFor="repo-config-source">设置文件（高级 YAML）</label><textarea id="repo-config-source" className={styles.editor} value={draft} readOnly={blocked||anyLock||cap?.canSaveConfig!==true} onChange={e=>{dirty.current=true;setDraft(e.target.value)}}/>
      {validation.state==='invalid_config'&&<p role="alert">{validation.error}</p>}
      <p>离开或重新登录前，请复制尚未提交的草稿。</p><div className={styles.actions}><button type="button" disabled={!canSave} onClick={()=>void execute('venture-config')}>提交 Config 变更</button></div>
    </section>}
    {snapshot&&snapshot.state!=='config_missing'&&<section className={styles.panel}><h2>同步讨论频道</h2>
      {!plan?<p>没有可执行的 Channel 同步计划。</p>:<><p>创建 {plan.impact.definitions} 个标签；移除 {plan.impact.removals} 个 Issue 关联。保留标签定义及其他命名空间。</p><details className={styles.secondaryDetails} open={plan.requiresConfirmation||undefined}><summary>查看影响范围</summary><ul>{plan.createLabels.map(x=><li key={x.name}>创建 {x.name}</li>)}{plan.removeIssueLabels.map(x=><li key={x.number}>#{x.number}：移除 {x.labels.join('、')}</li>)}</ul></details>
      {plan.requiresConfirmation&&<label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认移除上述关联</label>}
      <button disabled={!canSync} onClick={()=>void execute('venture-channel-sync')}>确认并执行 Label 同步</button></>}
    </section>}
    </div>
  </main>
}
