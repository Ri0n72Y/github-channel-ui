import {useEffect,useState} from 'react'
import {Link} from 'react-router'
import type {ModuleSummary,RepoConfigApi} from './service'
import styles from './ConfigPage.module.css'
import DisplayBranchPreference from './DisplayBranchPreference'
const names={venture:'Venture',labourchain:'LabourChain',topic:'Topic'}
const states:Record<string,string>={ready:'配置有效',config_missing:'未初始化',invalid_config:'配置无效',error:'读取失败'}
export default function ModuleConfigPage({api,owner,repo,labourchain=false}:{api:RepoConfigApi;owner:string;repo:string;labourchain?:boolean}){
 const base='/'+owner+'/'+repo
 const [summary,setSummary]=useState<ModuleSummary|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0)
 useEffect(()=>{const abort=new AbortController();setSummary(null);setError('');void api.getSummary(owner,repo,abort.signal).then(s=>{if(!abort.signal.aborted)setSummary(s)}).catch(e=>{if(!abort.signal.aborted)setError(e instanceof Error?e.message:'读取失败')});return()=>abort.abort()},[api,owner,repo,revision])
 return <main className={styles.page}><nav className={styles.breadcrumb}><Link to={base}>项目</Link>{labourchain&&<Link to={base+'/config'}>Config</Link>}</nav><header className={styles.header}><h1>{labourchain?'LabourChain 配置':'项目配置'}</h1><p>{owner}/{repo}{summary?' · 默认分支 '+summary.branch:''}</p></header>
 <button onClick={()=>setRevision(n=>n+1)}>重新读取</button>{error&&<p role="alert">{error}</p>}{!summary&&!error&&<p role="status">正在读取模块状态…</p>}
 {labourchain?<section className={styles.panel}><h2>LabourChain 尚未实现</h2><p>现有配置：{summary?states[summary.modules.labourchain.state]??summary.modules.labourchain.state:'未确认'}。保留现有文件与 status 数据；此页面不提供初始化、编辑或标签同步。</p></section>:<>{(Object.keys(names) as Array<keyof typeof names>).map(k=><section className={styles.panel} key={k}><h2><Link to={base+'/config/'+k}>{names[k]}</Link></h2><p>{k==='labourchain'?'尚未实现 · ':''}{summary?states[summary.modules[k].state]??summary.modules[k].state:'未确认'}</p>{summary?.modules[k].error&&<p>{summary.modules[k].error}</p>}</section>)}
 <DisplayBranchPreference owner={owner} repo={repo} base={base}/></>}</main>
}
