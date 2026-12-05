import {requestState,requestStatus} from './browser-http'

const CHANGE = 'labourchain:session-change'
const REFRESH = 'refresh'

/** Notify mounted pages of actual session invalidation (including confirmed logout). */
export function emitSessionChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE))
}
/** Ordinary revalidation notifies the same consumers without starting a new session epoch. */
export function emitSessionRefresh():void{
  if(typeof window!=='undefined')window.dispatchEvent(new window.CustomEvent(CHANGE,{detail:REFRESH}))
}
/** Existing rejection-driven rechecks advance the epoch only on an actual identity rejection. */
export function recheckSessionAfterRejection(error:unknown):void{
  const status=requestStatus(error)
  if(status===401||status===403&&requestState(error)==='actor_changed')emitSessionChanged()
  else emitSessionRefresh()
}
export function subscribeSessionChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  // A frozen document cannot receive another document's session-change event.
  // Revalidate every existing subscriber on BFCache restore, without rebuilding the host.
  const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) listener() }
  window.addEventListener(CHANGE, listener)
  window.addEventListener('pageshow', onPageShow)
  return () => {
    window.removeEventListener(CHANGE, listener)
    window.removeEventListener('pageshow', onPageShow)
  }
}

/** One document-local epoch, shared by session consumers. No identity or authorization is cached here. */
let generationSequence=0
const generations=new WeakMap<Window,{id:number}>()
export function currentSessionGeneration():number{
  if(typeof window==='undefined')return 0
  let entry=generations.get(window)
  if(!entry){
    const current={id:++generationSequence}
    const advance=()=>{current.id=++generationSequence}
    // Advance before ordinary subscribers re-read, including on BFCache restoration.
    window.addEventListener(CHANGE,event=>{if((event as CustomEvent).detail!==REFRESH)advance()},true)
    window.addEventListener('pageshow',event=>{if(event.persisted)advance()},true)
    generations.set(window,current);entry=current
  }
  return entry.id
}
