/** Same-tab mutation reconciliation metadata, never session authority or draft content. */
export type WriteCheckScope = {
  actor:number; owner:string; repo:string; kind:'comment'|'labour'|'topic-report'|'topic-config';
  issue?:number; branch?:string
}
export type WriteCheck = {
  state:'pending'|'confirmed'|'pending_pr'; source?:string;
  headSha?:string; fileSha?:string|null
}
export const WRITE_CHECK_ERROR='无法可靠保存提交核查记录。请检查当前标签页的会话存储；核查 GitHub 中的实际结果后再操作。'
const PREFIX='labourchain:write-check:v1:'
const SHA=/^[a-f0-9]{40}$/i
export function stableActor(value:unknown):value is number{
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>0
}
export function writeCheckKey(scope:WriteCheckScope):string{
  const {actor,owner,repo,kind,issue,branch}=scope
  if(!stableActor(actor)||!/^[a-z\d-]{1,39}$/i.test(owner)||!/^[a-z\d._-]{1,100}$/i.test(repo)||repo==='.'||repo==='..'||
      !['comment','labour','topic-report','topic-config'].includes(kind)||
      (kind==='comment'||kind==='labour'? !stableActor(issue)||branch!==undefined:issue!==undefined)||
      (kind==='topic-config'?typeof branch!=='string'||!branch||branch.length>255||/[\x00-\x20\x7f\\]/.test(branch):branch!==undefined))
    throw Error(WRITE_CHECK_ERROR)
  return PREFIX+JSON.stringify([actor,owner.toLowerCase(),repo.toLowerCase(),kind,issue??null,branch??null])
}
function validSource(scope:WriteCheckScope,source:unknown):source is string{
  if(typeof source!=='string'||source.length>1200||/[\s\\%]/u.test(source))return false
  const base='https://github.com/'+scope.owner.toLowerCase()+'/'+scope.repo.toLowerCase()
  if(source.slice(0,base.length).toLowerCase()!==base)return false
  const suffix=source.slice(base.length)
  if(scope.kind==='comment'||scope.kind==='labour'){
    const match=/^\/issues\/([1-9]\d*)#issuecomment-([1-9]\d*)$/.exec(suffix)
    return !!match&&match[1]===String(scope.issue)&&stableActor(Number(match[2]))
  }
  if(scope.kind==='topic-report'){
    const match=/^\/issues\/([1-9]\d*)$/.exec(suffix)
    return !!match&&stableActor(Number(match[1]))
  }
  return /^\/pull\/[1-9]\d*$/.test(suffix)||/^\/commit\/[a-f\d]{40}$/i.test(suffix)||
    /^\/tree\/[a-z\d._/-]+$/i.test(suffix)&&suffix.split('/').slice(2).every(part=>part&&part!=='.'&&part!=='..')
}
export function validateWriteCheck(scope:WriteCheckScope,value:unknown):WriteCheck{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error(WRITE_CHECK_ERROR)
  const record=value as Record<string,unknown>
  if(Object.keys(record).some(key=>!['state','source','headSha','fileSha'].includes(key))||
      typeof record.state!=='string'||!['pending','confirmed','pending_pr'].includes(record.state)||
      (record.source!==undefined&&!validSource(scope,record.source)))throw Error(WRITE_CHECK_ERROR)
  if(record.state==='pending_pr'){
    if(scope.kind!=='topic-config'||typeof record.source!=='string'||!/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/[1-9]\d*$/i.test(record.source)||
        typeof record.headSha!=='string'||!SHA.test(record.headSha)||
        !(record.fileSha===null||typeof record.fileSha==='string'&&SHA.test(record.fileSha)))throw Error(WRITE_CHECK_ERROR)
  }else if(record.headSha!==undefined||record.fileSha!==undefined||
      (record.state==='confirmed'&&scope.kind!=='topic-config'&&record.source===undefined))throw Error(WRITE_CHECK_ERROR)
  return record as WriteCheck
}
export function readWriteCheck(scope:WriteCheckScope):WriteCheck|null{
  try{
    const raw=window.sessionStorage.getItem(writeCheckKey(scope))
    return raw===null?null:validateWriteCheck(scope,JSON.parse(raw))
  }catch{throw Error(WRITE_CHECK_ERROR)}
}
export function putWriteCheck(scope:WriteCheckScope,record:WriteCheck):void{
  try{
    const key=writeCheckKey(scope),raw=JSON.stringify(validateWriteCheck(scope,record))
    window.sessionStorage.setItem(key,raw)
    if(window.sessionStorage.getItem(key)!==raw)throw Error(WRITE_CHECK_ERROR)
  }catch{throw Error(WRITE_CHECK_ERROR)}
}
export function beginWriteCheck(scope:WriteCheckScope):void{
  const existing=readWriteCheck(scope)
  if(existing&&existing.state!=='confirmed')throw Error('上次提交仍需在 GitHub 核查，禁止重复提交。')
  putWriteCheck(scope,{state:'pending'})
}
export function clearWriteCheck(scope:WriteCheckScope):void{
  // Never silently discard malformed records.
  readWriteCheck(scope)
  try{
    const key=writeCheckKey(scope)
    window.sessionStorage.removeItem(key)
    if(window.sessionStorage.getItem(key)!==null)throw Error(WRITE_CHECK_ERROR)
  }catch{throw Error(WRITE_CHECK_ERROR)}
}
