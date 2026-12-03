import {useEffect,useRef,useState,useMemo} from 'react'
import {projectCoverKey,type TopicPageApi,type TopicRepository,type TopicPageError} from './service'

type Batch={attempted:Set<string>;stopped:boolean;refresh:TopicRepository[]}
/** Progressive, sequential cover reads for already displayed projects; rate limit stops this batch. */
export function useTopicCovers(api:TopicPageApi,projects:TopicRepository[],ready:boolean,authenticated:boolean){
  const batch=useRef<Batch>({attempted:new Set(),stopped:false,refresh:[]})
  const [revision,setRevision]=useState(0),[values,setValues]=useState<Map<string,string|null>>(()=>new Map())
  const [limited,setLimited]=useState(false)
  function refresh(){
    batch.current={attempted:new Set(),stopped:false,refresh:[...projects]}
    setLimited(false);setRevision(n=>n+1)
  }
  useEffect(()=>{
    if(!ready||!api.getProjectCover)return
    const current=batch.current,abort=new AbortController(),get=api.getProjectCover
    const refreshKeys=new Set(current.refresh.map(projectCoverKey))
    const active=()=>!abort.signal.aborted&&batch.current===current
    void (async()=>{
      for(const project of [...current.refresh,...projects]){
        if(!active()||current.stopped)return
        const key=projectCoverKey(project)
        if(!key||current.attempted.has(key))continue
        try{
          const cover=await get(project,abort.signal,refreshKeys.has(key),authenticated)
          if(!active())return
          current.attempted.add(key)
          setValues(old=>{const next=new Map(old);next.set(key,cover);return next})
        }catch(error){
          if(!active())return
          current.attempted.add(key)
          if((error as TopicPageError)?.status===429){current.stopped=true;setLimited(true);return}
          // Failure is not confirmed absence; keep any earlier successful cover.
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
