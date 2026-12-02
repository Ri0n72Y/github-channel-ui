import {useEffect,useState} from 'react'
import {type RepoIssuesApi,type Verification} from '../../repo-issues/src/api'

export type SessionApi=Pick<RepoIssuesApi,'getAppSession'>
export type ParticipationApi=Pick<RepoIssuesApi,'getAppSession'|'verify'>
type SessionState='checking'|'anonymous'|'authenticated'|'blocked'|'error'
type ParticipationState='checking'|'anonymous'|'allowed'|'denied'|'error'
/** The caller owns the route/read generation. No capability is retained across it. */
function useSessionEvidence(api:SessionApi,scope:string,enabled:boolean) {
  const [result,setResult]=useState<{scope:string;api:SessionApi;state:SessionState;actor:number|null}|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    setResult(null)
    if(enabled)void api.getAppSession(controller.signal).then(value=>{
      if(!controller.signal.aborted)setResult({scope,api,actor:value.actor,state:!value.authenticated?'anonymous':value.installation==='installed'&&value.actor!==null?'authenticated':'blocked'})
    }).catch(()=>{
      if(!controller.signal.aborted)setResult({scope,api,actor:null,state:'error'})
    })
    return ()=>controller.abort()
  },[api,scope,enabled])
  return enabled&&result?.scope===scope&&result.api===api?result:null
}
export function useSessionStatus(api:SessionApi,scope:string,enabled:boolean):SessionState{return useSessionEvidence(api,scope,enabled)?.state??'checking'}
export function verifiedParticipation(value:Verification,owner:string,repo:string,channel=false):boolean {
  return value.repository.accessible===true && Number.isSafeInteger(value.user.id)&&value.user.id>0 &&
    value.repository.full_name.toLowerCase()===(owner+'/'+repo).toLowerCase() &&
    (!channel||value.repository.permissions?.admin===true)
}
export function useRepositoryParticipation(api:ParticipationApi,owner:string,repo:string,scope:string,enabled:boolean,channel=false){
  const evidence=useSessionEvidence(api,scope,enabled)
  const session=evidence?.state??'checking',actor=evidence?.actor??null
  const [result,setResult]=useState<{scope:string;api:ParticipationApi;state:ParticipationState;admin:boolean;error:string}|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    setResult(null)
    if(enabled&&session==='authenticated'&&actor!==null)void api.verify(owner,repo,controller.signal,actor).then(value=>{
      if(!controller.signal.aborted)setResult({scope,api,state:value.user.id===actor&&verifiedParticipation(value,owner,repo,channel)?'allowed':'denied',admin:value.user.id===actor&&verifiedParticipation(value,owner,repo,true),error:''})
    }).catch(error=>{
      if(!controller.signal.aborted)setResult({scope,api,state:'error',admin:false,error:error instanceof Error?error.message:'权限检查失败'})
    })
    return ()=>controller.abort()
  },[api,owner,repo,scope,enabled,session,actor,channel])
  const current=enabled&&session==='authenticated'&&result?.scope===scope&&result.api===api?result:null
  return {session,actor:current?actor:null,state:session==='anonymous'?'anonymous':session==='error'?'error':session==='blocked'?'denied':current?.state??'checking',admin:current?.admin===true,error:current?.error??''} as const
}
