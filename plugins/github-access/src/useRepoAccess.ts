import {useCallback,useRef,useState} from 'react'
import {repoAccessReason,type RepoAccessReason} from './access'
import {mergeRepositoryAccess,type RepositoryAccess} from './repository-access'
/** Scope observations to the current generation; unconfirmed and unknown cannot be overwritten by installed. */
export function useRepoAccess(scope:string){
  const activeScope=useRef(scope)
  activeScope.current=scope
  const [failure,setFailure]=useState<{scope:string;reason:RepoAccessReason}|null>(null)
  const [evidence,setEvidence]=useState<{scope:string;values:Record<string,RepositoryAccess>}|null>(null)
  const observe=useCallback((source:string,value:RepositoryAccess|undefined)=>{
    if(activeScope.current!==scope)return
    setEvidence(old=>{
      if(activeScope.current!==scope)return old
      const values:Record<string,RepositoryAccess>=old?.scope===scope?old.values:{}
      const next=source in values?mergeRepositoryAccess(values[source],value):mergeRepositoryAccess(value)
      return {scope,values:{...values,[source]:next}}
    })
  },[scope])
  const report=useCallback((error:unknown)=>{
    if(activeScope.current!==scope)return false
    const reason=repoAccessReason(error)
    if(!reason)return false
    setFailure(old=>old?.scope===scope?old:{scope,reason})
    return true
  },[scope])
  const values:Partial<Record<string,RepositoryAccess>>=evidence?.scope===scope?evidence.values:{}
  const reason=failure?.scope===scope?failure.reason:null
  return {reason,report,observe,values,readOnly:Object.values(values).includes('unconfirmed')}
}
