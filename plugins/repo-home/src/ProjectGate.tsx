import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react'
import {subscribeSessionChanged} from '../../shared/src/session-change'
import {Navigate} from 'react-router'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import {requestState,requestStatus} from '../../shared/src/browser-http'
import {repoHomeApi,type RepoHomeApi} from './service'

const Readiness=createContext(true)
export const useProjectReady=()=>useContext(Readiness)
const InstalledReadiness=createContext(true)
export const useProjectInstalled=()=>useContext(InstalledReadiness)
/** Keep interactive routes unavailable until current product state is verified.
 * Never use the route guard as a substitute for server-side authorization. */
export default function ProjectGate({owner,repo,api=repoHomeApi,keepMounted=false,children}:{
  owner:string;repo:string;api?:Pick<RepoHomeApi,'getHome'|'getReadiness'>;children:ReactNode;keepMounted?:boolean
}){
  const [revision,setRevision]=useState(0)
  const scope=JSON.stringify([owner,repo,revision])
  const [result,setResult]=useState<{scope:string;state:'ready'|'unavailable'|'error';installed:boolean}|null>(null)
  const current=result?.scope===scope?result:null
  const active=useRef<AbortController|null>(null),wasReady=useRef(false)
  useEffect(()=>subscribeSessionChanged(()=>{active.current?.abort();setRevision(n=>n+1)}),[])
  useEffect(()=>{
    const abort=new AbortController();active.current=abort
    if(api.getReadiness){
      void api.getReadiness(owner,repo,abort.signal).then(value=>{
        if(!abort.signal.aborted)setResult({scope,state:'ready',installed:value.repositoryAccess==='installed'})
      }).catch(error=>{
        if(!abort.signal.aborted)setResult({scope,state:requestStatus(error)===409&&requestState(error)==='project_unavailable'?'unavailable':'error',installed:false})
      })
      return()=>abort.abort()
    }
    void api.getHome(owner,repo,'',abort.signal).then(value=>{
      if(abort.signal.aborted)return
      if(value.repository.full_name.toLowerCase()!==(owner+'/'+repo).toLowerCase())throw Error('项目身份未确认')
      setResult({scope,state:value.venture?.state==='ready'?'ready':value.venture?.state==='error'?'error':'unavailable',installed:value.repositoryAccess==='installed'})
    }).catch(()=>{if(!abort.signal.aborted)setResult({scope,state:'error',installed:false})})
    return()=>abort.abort()
  },[api,owner,repo,scope])
  const base=resourcePath(owner,repo,'repository')
  const ready=current?.state==='ready'
  if(ready)wasReady.current=true
  if(current?.state==='unavailable'&&base&&!(keepMounted&&wasReady.current))return <Navigate to={base} replace/>
  return <>
    {!current&&<p role="status">正在核验项目…</p>}
    {current&&!ready&&<section><p role="status">暂时无法打开此项目。</p>{base&&<RepositoryLink to={base}>返回项目</RepositoryLink>} <button type="button" onClick={()=>setRevision(n=>n+1)}>重试</button></section>}
    {(ready||keepMounted&&wasReady.current)&&<Readiness.Provider value={ready}><InstalledReadiness.Provider value={ready&&(!api.getReadiness||current?.installed===true)}>{children}</InstalledReadiness.Provider></Readiness.Provider>}
  </>
}
