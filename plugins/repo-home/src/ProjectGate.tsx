import {useEffect,useState,type ReactNode} from 'react'
import {Navigate} from 'react-router'
import {resourcePath} from '../../repo-issues/src/target.mjs'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import {repoHomeApi,type RepoHomeApi} from './service'

/** Keep interactive routes unmounted until current product state is verified.
 * Never use the route guard as a substitute for server-side authorization. */
export default function ProjectGate({owner,repo,api=repoHomeApi,children}:{
  owner:string;repo:string;api?:Pick<RepoHomeApi,'getHome'>;children:ReactNode
}){
  const [revision,setRevision]=useState(0)
  const scope=JSON.stringify([owner,repo,revision])
  const [result,setResult]=useState<{scope:string;state:'ready'|'unavailable'|'error';installed:boolean}|null>(null)
  const current=result?.scope===scope?result:null
  useEffect(()=>{
    const abort=new AbortController()
    void api.getHome(owner,repo,'',abort.signal).then(value=>{
      if(abort.signal.aborted)return
      if(value.repository.full_name.toLowerCase()!==(owner+'/'+repo).toLowerCase())throw Error('项目身份未确认')
      setResult({scope,state:value.venture?.state==='ready'?'ready':'unavailable',installed:value.repositoryAccess==='installed'})
    }).catch(()=>{if(!abort.signal.aborted)setResult({scope,state:'error',installed:false})})
    return()=>abort.abort()
  },[api,owner,repo,scope])
  const base=resourcePath(owner,repo,'repository')
  if(current?.state==='unavailable'&&base)return <Navigate to={base} replace/>
  if(!current)return <p role="status">正在核验项目…</p>
  if(current.state!=='ready')return <section><p role="status">暂时无法打开此项目。</p>{base&&<RepositoryLink to={base}>返回项目</RepositoryLink>} <button type="button" onClick={()=>setRevision(n=>n+1)}>重试</button></section>
  return <>{children}</>
}
