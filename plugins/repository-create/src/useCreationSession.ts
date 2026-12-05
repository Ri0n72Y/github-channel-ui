import {readFailureText} from '../../shared/src/rate-limit-copy'
import {useEffect,useRef,useState} from 'react'
import {subscribeSessionChanged,emitSessionChanged} from '../../shared/src/session-change'
import type {CreationUser,RepositoryCreateApi} from './service'
export function useCreationSession(api:RepositoryCreateApi,enabled=true,onInvalidate?:()=>void){
  const [state,setState]=useState<{checking:boolean;user:CreationUser|null;error:string}>({checking:enabled,user:null,error:''})
  const [revision,setRevision]=useState(0)
  const current=useRef<CreationUser|null>(null),controller=useRef<AbortController|null>(null)
  const callback=useRef(onInvalidate);callback.current=onInvalidate
  function invalidate(){
    callback.current?.()
    current.current=null;controller.current?.abort()
    setState({checking:enabled,user:null,error:''});setRevision(n=>n+1)
  }
  useEffect(()=>enabled?subscribeSessionChanged(invalidate):undefined,[api,enabled])
  useEffect(()=>{
    if(!enabled)return
    const abort=new AbortController();controller.current=abort
    setState({checking:true,user:null,error:''})
    void api.getSession(abort.signal).then(user=>{
      if(!abort.signal.aborted){current.current=user;setState({checking:false,user,error:''})}
    }).catch(error=>{
      if(!abort.signal.aborted){current.current=null;setState({checking:false,user:null,error:readFailureText(error,'登录状态检查失败')})}
    })
    return ()=>{abort.abort();current.current=null}
  },[api,enabled,revision])
  return {...state,current,refresh:emitSessionChanged}
}
