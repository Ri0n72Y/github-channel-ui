import {useEffect,useState} from 'react'
import {Link} from 'react-router'
import type {ModuleSummary,RepoConfigApi} from './service'
import styles from './ConfigPage.module.css'
import DisplayBranchPreference from './DisplayBranchPreference'
const modules=[{key:'venture',name:'项目运营',module:'Venture',description:'介绍、团队、频道与运营动态'},{key:'labourchain',name:'劳动协作',module:'LabourChain',description:'保留已有配置和劳动协作数据'},{key:'topic',name:'活动设置',module:'Topic',description:'活动与项目来源'}] as const
const states:Record<string,string>={ready:'已配置',config_missing:'尚未开通',invalid_config:'设置有误',error:'读取失败'}
export default function ModuleConfigPage({api,owner,repo,labourchain=false}:{api:RepoConfigApi;owner:string;repo:string;labourchain?:boolean}){
 const base='/'+owner+'/'+repo
 const [summary,setSummary]=useState<ModuleSummary|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0)
 useEffect(()=>{const abort=new AbortController();setSummary(null);setError('');void api.getSummary(owner,repo,abort.signal).then(s=>{if(!abort.signal.aborted)setSummary(s)}).catch(e=>{if(!abort.signal.aborted)setError(e instanceof Error?e.message:'读取失败')});return()=>abort.abort()},[api,owner,repo,revision])
 return <main className={styles.page}>
  <div className={styles.settingsHeading}><Link className={styles.iconAction} to={labourchain?base+'/config':base} aria-label="返回" title="返回">←</Link><header className={styles.header}><p>{owner}/{repo}{summary?' · 默认分支 '+summary.branch:''}</p><h1>{labourchain?'劳动协作设置':'项目设置'}</h1></header><button className={styles.iconAction} aria-label="重新读取" title="重新读取" disabled={!summary&&!error} onClick={()=>setRevision(n=>n+1)}>↻</button></div>
  {error&&<p role="alert">{error}</p>}{!summary&&!error&&<p role="status">正在读取模块状态…</p>}
  {summary&&summary.repositoryAccess!=='installed'&&<p role="status">尚未确认仓库访问授权，模块状态仅供参考。</p>}
  {labourchain?<section className={styles.panel}><h2>功能暂未开放</h2><p>现有配置：{summary?states[summary.modules.labourchain.state]??summary.modules.labourchain.state:'未确认'}。保留现有文件与 status 数据；此页面不提供初始化、编辑或标签同步。</p></section>:<>
   <section className={styles.panel} aria-label="项目模块">{modules.map(m=><div className={styles.moduleRow} key={m.key}><div className={styles.moduleText}><h2>{m.name}</h2><small>{m.module} · {m.description}</small>{summary?.modules[m.key].error&&<p>{summary.modules[m.key].error}</p>}</div><p className={styles.moduleState}>{m.key==='labourchain'?'功能暂未开放 · ':''}{summary?states[summary.modules[m.key].state]??summary.modules[m.key].state:'未确认'}</p><Link className={styles.iconAction} to={base+'/config/'+m.key} aria-label={'查看'+m.name} title={'查看'+m.name}>→</Link></div>)}</section>
   <details className={styles.secondaryDetails}><summary>本机阅读设置</summary><DisplayBranchPreference owner={owner} repo={repo} base={base}/></details>
  </>}
 </main>
}
