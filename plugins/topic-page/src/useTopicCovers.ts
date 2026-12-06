import {useEffect,useRef,useState,useMemo} from 'react'
import {projectCoverKey,type TopicPageApi,type TopicRepository,type TopicPageError} from './service'

type Batch={scope:string;attempted:Set<string>;requests:Map<string,Promise<string|null>>;stopped:boolean;controller:AbortController}
type Projection={version:string;scope:string;cover:string|null}
const newBatch=(scope=''):Batch=>({scope,attempted:new Set(),requests:new Map(),stopped:false,controller:new AbortController()})
const versionKey=(identity:string,project:TopicRepository)=>JSON.stringify([identity,project.pushedAt??''])
/** Progressive cover reads: attempts and promises belong to a resolved session and observed list version. */
export function useTopicCovers(api:TopicPageApi,projects:TopicRepository[],ready:boolean,authenticated:boolean,scope:string){
  const batch=useRef<Batch>(newBatch())
  const [revision,setRevision]=useState(0),[values,setValues]=useState<Map<string,Projection>>(()=>new Map())
  const [limited,setLimited]=useState(false)
  function refresh(){
    const old=batch.current
    old.controller.abort();batch.current=newBatch(scope)
    // Resume only successful projections of this resolved session and observed version.
    if(old.stopped&&old.scope===scope)for(const project of projects){
      const identity=projectCoverKey(project),value=identity?values.get(identity):undefined
      if(identity&&value?.scope===scope&&value.version===(project.pushedAt??'')&&old.attempted.has(versionKey(identity,project)))
        batch.current.attempted.add(versionKey(identity,project))
    }
    setLimited(false);setRevision(n=>n+1)
  }
  useEffect(()=>()=>batch.current.controller.abort(),[])
  useEffect(()=>{
    if(!ready||!api.getProjectCover)return
    if(batch.current.scope!==scope||batch.current.controller.signal.aborted){
      batch.current.controller.abort();batch.current=newBatch(scope);setLimited(false)
    }
    const current=batch.current,abort=new AbortController(),get=api.getProjectCover
    const active=()=>!abort.signal.aborted&&batch.current===current
    void (async()=>{
      for(const project of projects){
        if(!active()||current.stopped)return
        const identity=projectCoverKey(project)
        if(!identity)continue
        const version=project.pushedAt??'',key=versionKey(identity,project)
        if(current.attempted.has(key))continue
        try{
          let pending=current.requests.get(key)
          if(!pending){pending=get(project,current.controller.signal,false,authenticated,scope);current.requests.set(key,pending)}
          const cover=await pending
          if(!active())return
          current.attempted.add(key)
          setValues(old=>{const next=new Map(old);next.set(identity,{version,scope,cover});return next})
        }catch(error){
          if(!active())return
          current.attempted.add(key)
          if((error as TopicPageError)?.status===429){current.stopped=true;setLimited(true);return}
          if([404,409].includes((error as TopicPageError)?.status??0))setValues(old=>{const next=new Map(old);next.delete(identity);return next})
          // Other failures are not confirmed absence; keep the same-version public display only.
        }
      }
    })()
    return ()=>abort.abort()
  },[api,projects,ready,authenticated,scope,revision])
  const display=useMemo(()=>projects.map(project=>{
    const key=projectCoverKey(project),value=key?values.get(key):undefined
    const cover=value&&value.version===(project.pushedAt??'')?value.cover:undefined
    return cover?{...project,cover_url:cover,fallback_cover_url:project.cover_url}:project
  }),[projects,values])
  return {projects:display,limited,refresh}
}
