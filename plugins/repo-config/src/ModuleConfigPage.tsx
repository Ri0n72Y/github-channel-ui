import {RATE_LIMIT_READ,retryHint} from '../../shared/src/rate-limit-copy'
import RepoAccessNotice from '../../github-access/src/RepoAccessNotice'
import {requestState,requestStatus,requestFailure} from '../../shared/src/browser-http'
import {loginHref,appSessionMessage} from '../../github-access/src/access'
import {useEffect,useState} from 'react'
import {subscribeSessionChanged,emitSessionRefresh} from '../../shared/src/session-change'
import {Link} from 'react-router'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import type {ModuleSummary,RepoConfigApi} from './service'
import styles from './ConfigPage.module.css'
import DisplayBranchPreference from './DisplayBranchPreference'
const modules=[{key:'venture',name:'项目互动',module:'Venture',description:'介绍、团队、频道与运营动态'},{key:'topic',name:'活动设置',module:'Topic',description:'活动与项目来源'}] as const
const moduleIcons={venture:'M3 17l6-6 4 4 8-10M15 5h6v6',topic:'M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4'} as const
const states:Record<string,string>={ready:'已配置',config_missing:'尚未开通',profile_only:'已配置资料，尚未开通互动',invalid_config:'设置有误',error:'读取失败',sync_branch_missing:'默认分支不存在'}
export default function ModuleConfigPage({api,owner,repo,labourchain=false}:{api:RepoConfigApi;owner:string;repo:string;labourchain?:boolean}){
 const base='/'+owner+'/'+repo
 const [summary,setSummary]=useState<ModuleSummary|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0),[recovery,setRecovery]=useState(''),[errorStatus,setErrorStatus]=useState(0)
 useEffect(()=>subscribeSessionChanged(()=>{setSummary(null);setRevision(n=>n+1)}),[])
 useEffect(()=>{const abort=new AbortController();setSummary(null);setError('');setRecovery('');setErrorStatus(0);void api.getAppSession(abort.signal).then(app=>{if(abort.signal.aborted)throw new DOMException('Aborted','AbortError');if(!app.authenticated)throw requestFailure(appSessionMessage(app),401);if(app.installation!=='installed'||app.actor===null)throw requestFailure(appSessionMessage(app),403,{state:'account_installation_required'});return api.getSummary(owner,repo,abort.signal,app.actor)}).then(s=>{if(!abort.signal.aborted){if(s.repositoryAccess!=='installed')throw Error('未确认管理权限');setSummary(s)}}).catch(e=>{if(!abort.signal.aborted){setError(e instanceof Error?e.message:'读取失败');setErrorStatus(requestStatus(e));setRecovery(requestStatus(e)===401?'login':requestState(e)==='repo_access_required'?'access':requestState(e).startsWith('account_installation_')?'read':requestStatus(e)===403?'external':'read')}});return()=>abort.abort()},[api,owner,repo,revision])
 return <section className={styles.page} aria-label="项目设置">
  <nav className={styles.breadcrumb} aria-label="面包屑">
    <RepositoryLink to={base}>项目主页</RepositoryLink><span aria-hidden="true">/</span>
    {labourchain?<><RepositoryLink to={base+'/config'}>项目设置</RepositoryLink><span aria-hidden="true">/</span><span aria-current="page">劳动协作</span></>:<span aria-current="page">项目设置</span>}
  </nav>
  <header className={styles.header}><p className={styles.eyebrow}>{owner}/{repo}</p><h1>{labourchain?'劳动协作设置':'项目设置'}</h1></header>
  <section className={styles.panel} aria-labelledby="module-status-heading">
    <div className={styles.panelHead}><h2 id="module-status-heading">{labourchain?'功能暂未开放':'项目功能'}</h2><button type="button" className={styles.iconAction} aria-label={labourchain?'重新读取劳动协作状态':'重新读取模块状态'} title={labourchain?'重新读取劳动协作状态':'重新读取模块状态'} disabled={!summary&&!error} onClick={emitSessionRefresh}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg></button></div>
    {error&&<><p role="alert">{errorStatus===429?RATE_LIMIT_READ:recovery==='login'?'请登录 GitHub 查看设置。':errorStatus===403?'暂时无法确认管理权限。':errorStatus===404?'项目不存在或无法访问。':'暂时无法读取项目设置。'}</p><details className={styles.secondaryDetails}><summary>查看错误详情</summary><p>{error}</p></details>{recovery==='login'?<a href={loginHref(base+'/config'+(labourchain?'/labourchain':''))}>登录 GitHub 后重新核验</a>:recovery==='access'?<RepoAccessNotice owner={owner} repo={repo} reason="repo_access_required" onRetry={()=>setRevision(n=>n+1)}/>:recovery==='external'?<a href={'https://github.com/'+owner+'/'+repo} target="_blank" rel="noreferrer">在 GitHub 检查仓库授权</a>:null}</>}{!summary&&!error&&<p role="status">正在读取模块状态…</p>}
    {summary&&summary.repositoryAccess!=='installed'&&<p role="status">尚未确认仓库访问授权，模块状态仅供参考。</p>}
    {summary?.modules.venture.state==='sync_branch_missing'&&<p role="alert">实际默认分支 {summary.branch} 不存在。请 <a href={'https://github.com/'+owner+'/'+repo+'/settings'} target="_blank" rel="noreferrer">在 GitHub 核实并修正默认分支</a>，然后重新读取。</p>}
    {summary&&(labourchain?<p>现有配置：{summary?states[summary.modules.labourchain.state]??summary.modules.labourchain.state:'未确认'}。劳动协作设置暂未开放。</p>:
      <div className={styles.moduleList}>{modules.map(m=><div className={styles.moduleRow} key={m.key}>
        <span className={styles.moduleIcon} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path d={moduleIcons[m.key]}/></svg></span>
        <div className={styles.moduleText}><h3>{m.name}</h3><small>{m.description}</small>{summary?.modules[m.key].error&&<details><summary>查看读取问题</summary><p>{summary.modules[m.key].error}{retryHint(summary.modules[m.key])?' '+retryHint(summary.modules[m.key]):''}</p></details>}</div>
        <p className={styles.moduleState}>{summary?states[summary.modules[m.key].state]??summary.modules[m.key].state:'未确认'}</p>
        <Link className={styles.iconAction} to={base+'/config/'+m.key} aria-label={'查看'+m.name} title={'查看'+m.name}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14m-7-7 7 7-7 7"/></svg></Link>
      </div>)}</div>)}
  </section>
  {summary&&!labourchain&&<details className={styles.secondaryDetails}><summary>项目阅读设置</summary><DisplayBranchPreference owner={owner} repo={repo} base={base}/></details>}
 </section>
}
