const STORAGE='labourchain:public-cover-projections:v1'
const TTL=30000, LIMIT=128
type Entry={version:string;value:string|null;expires:number}
type Store={scope:string;entries:Record<string,Entry>}
function namespace(epoch:string,authenticated:boolean){return authenticated?(epoch?'session:'+epoch:null):epoch?null:'anonymous'}
function safeValue(identity:string,value:unknown):value is string|null{
  if(value===null)return true
  if(typeof value!=='string')return false
  try{
    const url=new URL(value),parts=url.pathname.split('/')
    return url.origin==='https://raw.githubusercontent.com'&&!url.username&&!url.password&&!url.search&&!url.hash&&parts.length===5&&
      (parts[1]+'/'+parts[2]).toLowerCase()===identity.slice(identity.indexOf(':')+1)&&
      /^[a-f0-9]{40}$/i.test(parts[3])&&/^cover\.(?:jpg|webp)$/.test(parts[4])
  }catch{return false}
}
function load(scope:string):Store{
  try{
    const raw=JSON.parse(window.sessionStorage.getItem(STORAGE)??'null')
    if(raw?.scope===scope&&raw.entries&&typeof raw.entries==='object'&&!Array.isArray(raw.entries))return raw
  }catch{}
  return {scope,entries:Object.create(null)}
}
function save(store:Store){try{window.sessionStorage.setItem(STORAGE,JSON.stringify(store))}catch{}}
export function readCoverProjection(identity:string,version:string,epoch:string,authenticated:boolean){
  const scope=namespace(epoch,authenticated)
  if(!scope||!version||typeof window==='undefined')return undefined
  const entries=load(scope).entries,entry=entries[identity]
  if(!Object.hasOwn(entries,identity)||!entry||!safeValue(identity,entry.value)||!Number.isSafeInteger(entry.expires)||entry.expires>Date.now()+TTL||typeof entry.version!=='string')return undefined
  return {valid:entry.version===version&&entry.expires>Date.now(),value:entry.value}
}
export function dropCoverProjection(identity:string,epoch:string,authenticated:boolean){
  const scope=namespace(epoch,authenticated)
  if(!scope||typeof window==='undefined')return
  const store=load(scope);delete store.entries[identity];save(store)
}
export function writeCoverProjection(identity:string,version:string,epoch:string,authenticated:boolean,value:string|null){
  const scope=namespace(epoch,authenticated)
  if(!scope||typeof window==='undefined')return
  const store=load(scope)
  delete store.entries[identity]
  // No unversioned projection or arbitrary/signed external URL is persisted.
  if(version&&safeValue(identity,value)){
    const now=Date.now()
    for(const key of Object.keys(store.entries))if(!store.entries[key]||store.entries[key].expires<=now)delete store.entries[key]
    const keys=Object.keys(store.entries)
    while(keys.length>=LIMIT)delete store.entries[keys.shift()!]
    store.entries[identity]={version,value,expires:now+TTL}
  }
  save(store)
}
