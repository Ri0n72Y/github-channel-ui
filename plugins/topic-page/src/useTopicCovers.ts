import {useEffect,useRef,useState,useMemo} from 'react'
import {projectCoverKey,type TopicPageApi,type TopicRepository,type TopicPageError} from './service'

type Batch={attempted:Set<string>;requests:Map<string,Promise<string|null>>;stopped:boolean;refresh:TopicRepository[];controller:AbortController}
const newBatch=(refresh:TopicRepository[]=[]):Batch=>({attempted:new Set(),requests:new Map(),stopped:false,refresh,controller:new AbortController()})
/** Progressive, sequential cover reads for already displayed projects; rate limit stops this batch. */
export function useTopicCovers(api:TopicPageApi,projects:TopicRepository[],ready:boolean,authenticated:boolean){
  const batch=useRef<Batch>(newBatch())
  const [revision,setRevision]=useState(0),[values,setValues]=useState<Map<string,string|null>>(()=>new Map())
  const [limited,setLimited]=useState(false)
  const stoppedMode=useRef(authenticated)
  const refreshMode=useRef<boolean|null>(null)
  function refresh(){
    const old=batch.current
    const resume=old.stopped&&stoppedMode.current===authenticated
    const changedMode=refreshMode.current!==null&&refreshMode.current!==authenticated
    refreshMode.current=authenticated
    // Normal list refresh reuses still-valid per-project projections. A
    // changed login mode may explicitly recheck the previous display.
    old.controller.abort();batch.current=newBatch(changedMode?[...projects]:[])
    if(resume){for(const key of old.attempted)if(values.has(key))batch.current.attempted.add(key)}
    setLimited(false);setRevision(n=>n+1)
  }
  useEffect(()=>()=>batch.current.controller.abort(),[])
  useEffect(()=>{
    if(!ready||!api.getProjectCover)return
    if(refreshMode.current===null)refreshMode.current=authenticated
    if(batch.current.controller.signal.aborted)batch.current=newBatch(batch.current.refresh)
    const current=batch.current,abort=new AbortController(),get=api.getProjectCover
    const refreshKeys=new Set(current.refresh.map(projectCoverKey))
    const active=()=>!abort.signal.aborted&&batch.current===current
    void (async()=>{
      for(const project of [...current.refresh,...projects]){
        if(!active()||current.stopped)return
        const key=projectCoverKey(project)
        if(!key||current.attempted.has(key))continue
        try{
          // A page append or session update may replace the effect while this request
          // is settling. Reuse the same per-batch promise even after it has settled.
          let pending=current.requests.get(key)
          if(!pending){pending=get(project,current.controller.signal,refreshKeys.has(key),authenticated);current.requests.set(key,pending)}
          const cover=await pending
          if(!active())return
          current.attempted.add(key)
          setValues(old=>{const next=new Map(old);next.set(key,cover);return next})
        }catch(error){
          if(!active())return
          current.attempted.add(key)
          if((error as TopicPageError)?.status===429){current.stopped=true;stoppedMode.current=authenticated;setLimited(true);return}
          if([404,409].includes((error as TopicPageError)?.status??0))setValues(old=>{const next=new Map(old);next.delete(key);return next})
          // Other failures are not confirmed absence; keep prior public display.
        }
      }
    })()
    return ()=>abort.abort()
  },[api,projects,ready,authenticated,revision])
  const display=useMemo(()=>projects.map(project=>{
    const key=projectCoverKey(project),cover=key?values.get(key):undefined
    return cover?{...project,cover_url:cover,fallback_cover_url:project.cover_url}:project
  }),[projects,values])
  return {projects:display,limited,refresh}
}
