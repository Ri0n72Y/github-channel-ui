import {useEffect,useRef,useState} from 'react'
import {subscribeSessionChanged,emitSessionChanged} from './session-change'
import {readWriteCheck,putWriteCheck,clearWriteCheck,stableActor,WRITE_CHECK_ERROR,type WriteCheck,type WriteCheckScope,type VentureWriteKind} from './write-check'
import {appSessionMessage,type AppSession} from '../../github-access/src/access'
const anonymous:AppSession={authenticated:false,actor:null,installation:'unknown'}
type Records=Partial<Record<VentureWriteKind,WriteCheck|null>>
type Job={scope:WriteCheckScope;controller:AbortController}
export const anonymousVentureActor=async(_signal:AbortSignal)=>anonymous
/** A tab-local reconciliation lock, not permission evidence. No draft or credential is persisted. */
export function useVentureWrites(getActor:(signal:AbortSignal)=>Promise<AppSession>,owner:string,repo:string,kinds:readonly VentureWriteKind[],fixture=false,onInvalidate?:(actor:number|null)=>void){
  const [actor,setActor]=useState<number|null>(null),[checking,setChecking]=useState(true),[revision,setRevision]=useState(0)
  const [app,setApp]=useState<AppSession>(anonymous)
  const installed=useRef(false)
  const [records,setRecords]=useState<Records>({}),[error,setError]=useState(''),[pending,setPending]=useState(false)
  const identity=useRef<number|null>(null),available=useRef(false),flight=useRef<Job|null>(null),sessionAbort=useRef<AbortController|null>(null)
  const invalidate=useRef(onInvalidate);invalidate.current=onInvalidate
  function invalidateSession(){
    installed.current=false;setApp(anonymous)
    const old=identity.current;identity.current=null;available.current=false
    sessionAbort.current?.abort();flight.current?.controller.abort();flight.current=null
    invalidate.current?.(old)
    setActor(null);setRecords({});setError('');setChecking(true);setPending(false);setRevision(n=>n+1)
  }
  useEffect(()=>subscribeSessionChanged(invalidateSession),[])
  useEffect(()=>{
    const abort=new AbortController();sessionAbort.current=abort
    identity.current=null;available.current=false;installed.current=false;setApp(anonymous)
    setActor(null);setRecords({});setError('');setChecking(true)
    void getActor(abort.signal).then(session=>{
      if(abort.signal.aborted)return
      setApp(session)
      const value=session.actor
      installed.current=session.authenticated&&session.installation==='installed'&&stableActor(value)
      if(value===null){setChecking(false);return}
      if(!stableActor(value))throw Error('GitHub 身份未确认')
      identity.current=value;setActor(value)
      const next:Records={}
      for(const kind of kinds)next[kind]=readWriteCheck({actor:value,owner,repo,kind,fixture})
      available.current=true;setRecords(next);setChecking(false)
    }).catch(failure=>{
      if(abort.signal.aborted)return
      available.current=false;setChecking(false);setError(failure instanceof Error?failure.message:WRITE_CHECK_ERROR)
    })
    return ()=>{abort.abort();identity.current=null;available.current=false;installed.current=false;flight.current?.controller.abort();flight.current=null}
  },[getActor,owner,repo,fixture,revision])
  function begin(kind:VentureWriteKind,initial:WriteCheck={state:'pending'},resume=false,expectedActor?:number):Job|null{
    if(!stableActor(identity.current)||expectedActor!==undefined&&identity.current!==expectedActor||!available.current||!installed.current||flight.current||!kinds.includes(kind))return null
    const scope:WriteCheckScope={actor:identity.current,owner,repo,kind,fixture}
    try{
      const current=readWriteCheck(scope)
      if(['venture-init','venture-config','venture-member'].includes(kind)){
        for(const related of ['venture-init','venture-config','venture-member'] as const){
          if(related===kind)continue
          const other=readWriteCheck({...scope,kind:related})
          if(other&&other.state!=='confirmed')throw Error('同一项目配置仍有待核查的提交，请先处理原操作')
        }
      }
      if(resume){
        if(current?.state!=='pending'||kind!=='venture-init'||current.operation!==initial.operation||current.defaultBranch!==initial.defaultBranch||current.issueNumber!==initial.issueNumber)throw Error('原初始化核查记录不可用')
      }else if(current&&current.state!=='confirmed')throw Error('上次提交仍需在 GitHub 核查')
      putWriteCheck(scope,initial)
      setRecords(old=>({...old,[kind]:initial}))
    }catch(failure){available.current=false;setError(failure instanceof Error?failure.message:WRITE_CHECK_ERROR);return null}
    const job={scope,controller:new AbortController()}
    flight.current=job;setPending(true);return job
  }
  /** Read-only reconciliation of an existing initialization record; never creates or clears a lock. */
  function beginInitializationCheck(initial:WriteCheck):Job|null{
    if(!stableActor(identity.current)||!available.current||flight.current||!kinds.includes('venture-init'))return null
    const scope:WriteCheckScope={actor:identity.current,owner,repo,kind:'venture-init',fixture}
    try{
      const current=readWriteCheck(scope)
      if(current?.state!=='pending'||!current.operation||!current.defaultBranch||current.issueNumber!==undefined||current.operation!==initial.operation||current.defaultBranch!==initial.defaultBranch)return null
    }catch(failure){available.current=false;setError(failure instanceof Error?failure.message:WRITE_CHECK_ERROR);return null}
    const job={scope,controller:new AbortController()}
    flight.current=job;setPending(true);return job
  }
  function isCurrent(job:Job){return flight.current===job&&!job.controller.signal.aborted&&identity.current===job.scope.actor}
  function persist(job:Job,value:WriteCheck){
    if(!isCurrent(job))return false
    try{putWriteCheck(job.scope,value);setRecords(old=>({...old,[job.scope.kind]:value}));return true}
    catch{available.current=false;setError(WRITE_CHECK_ERROR);return false}
  }
  function clear(kind:VentureWriteKind,job?:Job){
    if(!stableActor(identity.current)||!available.current||job&&!isCurrent(job)||!job&&flight.current)return false
    try{clearWriteCheck({actor:identity.current,owner,repo,kind,fixture});setRecords(old=>({...old,[kind]:null}));return true}
    catch{available.current=false;setError(WRITE_CHECK_ERROR);return false}
  }
  function finish(job:Job){if(flight.current===job){flight.current=null;setPending(false)}}
  const canUseApp=app.authenticated&&app.installation==='installed'&&actor!==null&&!checking
  return {actor,actorAvatarUrl:!checking&&actor!==null&&app.actor===actor?app.avatarUrl:undefined,authenticated:app.authenticated,canUseApp,sessionMessage:appSessionMessage(app),checking,revision,records,error,pending,ready:canUseApp&&!error,refresh:emitSessionChanged,begin,beginInitializationCheck,isCurrent,persist,clear,finish}
}
