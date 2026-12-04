export type VentureWriteKind='venture-init'|'venture-config'|'venture-channel-sync'|'venture-update'|'venture-member'|'venture-readme'|'venture-cover'|'venture-banner'|'venture-description'
import {creationPath,validCreationBranch} from '../../repository-create/src/domain.mjs'

/** Same-tab mutation reconciliation metadata, never session authority or draft content. */
export type WriteCheckScope = {
  actor:number; owner:string; repo:string; kind:'comment'|'labour'|'topic-report'|'topic-config'|'repository-create'|'issue-create'|'channel-create'|'topic-participation'|'venture-update-edit'|'venture-update-delete'|VentureWriteKind;
  issue?:number; commentId?:number; branch?:string; fixture?:boolean; channel?:string;
  sourceId?:number; targetId?:number; topic?:string; targetOwner?:string; targetRepo?:string
}
export type WriteCheck = {
  state:'pending'|'confirmed'|'pending_pr'; source?:string;deletionReadbackPending?:true;
  headSha?:string; fileSha?:string|null; defaultBranch?:string; repositoryId?:number; operation?:string; issueNumber?:number; priorTopics?:string[];fileEvidence?:FileWriteEvidence;descriptionEvidence?:{repositoryId:number;digest:string};participationRetry?:{sourceHead:string;at:number}
}
export type FileWriteEvidence={repositoryId:number;branch:'main';path:string;expectedHeadSha:string;expectedFileSha:string|null;digest:string}
export const WRITE_CHECK_ERROR='无法可靠保存提交核查记录。请检查当前标签页的会话存储；核查 GitHub 中的实际结果后再操作。'
const PREFIX='labourchain:write-check:v1:'
const SHA=/^[a-f0-9]{40}$/i
const OP=/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i
const TOPIC_NAME=/^[a-z0-9-]{1,50}$/
const REPO_NAME=/^[a-z\d._-]{1,100}$/i
const OWNER_NAME=/^[a-z\d-]{1,39}$/i
const VENTURE_KINDS=['venture-init','venture-config','venture-channel-sync','venture-update','venture-member','venture-readme','venture-cover','venture-banner','venture-description']
export function stableActor(value:unknown):value is number{
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>0
}
export function writeCheckKey(scope:WriteCheckScope):string{
  const {actor,owner,repo,kind,issue,commentId,branch,fixture,channel,sourceId,targetId,topic,targetOwner,targetRepo}=scope
  if(!stableActor(actor)||!/^[a-z\d-]{1,39}$/i.test(owner)||!/^[a-z\d._-]{1,100}$/i.test(repo)||repo==='.'||repo==='..'||
      !['comment','labour','topic-report','topic-config','repository-create','issue-create','channel-create','topic-participation','venture-update-edit','venture-update-delete',...VENTURE_KINDS].includes(kind)||
      (fixture!==undefined&&((!['repository-create','issue-create','channel-create','topic-participation','venture-update-edit','venture-update-delete'].includes(kind)&&!VENTURE_KINDS.includes(kind))||typeof fixture!=='boolean'))||
      (kind==='repository-create'&&!creationPath(owner,repo))||
      (kind==='channel-create'?(typeof channel!=='string'||!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(channel)):channel!==undefined)||
      (kind==='topic-participation'?(!stableActor(sourceId)||!stableActor(targetId)||sourceId===targetId||typeof topic!=='string'||!TOPIC_NAME.test(topic)||typeof targetOwner!=='string'||!OWNER_NAME.test(targetOwner)||typeof targetRepo!=='string'||!REPO_NAME.test(targetRepo)||targetRepo==='.'||targetRepo==='..'||(targetOwner+'/'+targetRepo).toLowerCase()===(owner+'/'+repo).toLowerCase()):[sourceId,targetId,topic,targetOwner,targetRepo].some(x=>x!==undefined))||
      (['comment','labour','venture-update-edit','venture-update-delete'].includes(kind)? !stableActor(issue)||branch!==undefined:issue!==undefined)||
      (['venture-update-edit','venture-update-delete'].includes(kind)?!stableActor(commentId):commentId!==undefined)||
      (kind==='topic-config'?typeof branch!=='string'||!branch||branch.length>255||/[\x00-\x20\x7f\\]/.test(branch):branch!==undefined))
    throw Error(WRITE_CHECK_ERROR)
  return PREFIX+(fixture?'fixture:':'')+JSON.stringify([actor,owner.toLowerCase(),repo.toLowerCase(),kind,issue??null,branch??null,...(kind==='channel-create'?[channel]:kind==='topic-participation'?[sourceId,targetId,topic,targetOwner!.toLowerCase(),targetRepo!.toLowerCase()]:['venture-update-edit','venture-update-delete'].includes(kind)?[commentId]:[])])
}
function validSource(scope:WriteCheckScope,source:unknown):source is string{
  if(typeof source!=='string'||source.length>1200||/[\s\\%]/u.test(source))return false
  const base='https://github.com/'+(scope.kind==='topic-participation'?scope.targetOwner!.toLowerCase()+'/'+scope.targetRepo!.toLowerCase():scope.owner.toLowerCase()+'/'+scope.repo.toLowerCase())
  if(source.slice(0,base.length).toLowerCase()!==base)return false
  const suffix=source.slice(base.length)
  if(scope.kind==='repository-create'||scope.kind==='topic-participation'||scope.kind==='venture-description')return suffix===''
  if(['venture-update-edit','venture-update-delete'].includes(scope.kind))return suffix==='/issues/'+scope.issue+'#issuecomment-'+scope.commentId
  if(scope.kind==='venture-update')return /^\/issues\/[1-9]\d*(?:#issuecomment-[1-9]\d*)?$/.test(suffix)
  if(scope.kind==='venture-init'&&/^\/issues\/[1-9]\d*$/.test(suffix))return true
  if(scope.kind==='comment'||scope.kind==='labour'){
    const match=/^\/issues\/([1-9]\d*)#issuecomment-([1-9]\d*)$/.exec(suffix)
    return !!match&&match[1]===String(scope.issue)&&stableActor(Number(match[2]))
  }
  if(['topic-report','issue-create','channel-create'].includes(scope.kind)){
    const match=/^\/issues\/([1-9]\d*)$/.exec(suffix)
    return !!match&&stableActor(Number(match[1]))
  }
  return /^\/pull\/[1-9]\d*$/.test(suffix)||/^\/commit\/[a-f\d]{40}$/i.test(suffix)||
    /^\/tree\/[a-z\d._/-]+$/i.test(suffix)&&suffix.split('/').slice(2).every(part=>part&&part!=='.'&&part!=='..')
}
export function validateWriteCheck(scope:WriteCheckScope,value:unknown):WriteCheck{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error(WRITE_CHECK_ERROR)
  const record=value as Record<string,unknown>
  if(Object.keys(record).some(key=>!['state','source','headSha','fileSha','defaultBranch','repositoryId','operation','issueNumber','priorTopics','fileEvidence','descriptionEvidence','participationRetry','deletionReadbackPending'].includes(key))||
      typeof record.state!=='string'||!['pending','confirmed','pending_pr'].includes(record.state)||
      (record.source!==undefined&&!validSource(scope,record.source)))throw Error(WRITE_CHECK_ERROR)
  if(scope.kind==='venture-description'){
    const e=record.descriptionEvidence as Record<string,unknown>
    if(!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).sort().join(',')!=='digest,repositoryId'||!stableActor(e.repositoryId)||typeof e.digest!=='string'||!/^[a-f0-9]{64}$/.test(e.digest)||record.state==='pending_pr'||Object.keys(record).some(k=>!['state','source','descriptionEvidence'].includes(k))||record.state==='pending'&&record.source!==undefined)throw Error(WRITE_CHECK_ERROR)
  }else if(record.descriptionEvidence!==undefined)throw Error(WRITE_CHECK_ERROR)
  const filePaths:Partial<Record<string,readonly string[]>>={'venture-config':['venture.config.yaml'],'venture-readme':['README.md'],'venture-cover':['cover.jpg','cover.webp'],'venture-banner':['banner.jpg','banner.webp']}
  const filePathsForKind=filePaths[scope.kind]
  if(record.fileEvidence!==undefined){
    const e=record.fileEvidence as Record<string,unknown>
    if(!filePathsForKind||!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).some(k=>!['repositoryId','branch','path','expectedHeadSha','expectedFileSha','digest'].includes(k))||
      !stableActor(e.repositoryId)||e.branch!=='main'||typeof e.path!=='string'||!filePathsForKind.includes(e.path)||
      typeof e.expectedHeadSha!=='string'||!SHA.test(e.expectedHeadSha)||
      !(e.expectedFileSha===null||typeof e.expectedFileSha==='string'&&SHA.test(e.expectedFileSha))||typeof e.digest!=='string'||!/^[a-f0-9]{64}$/.test(e.digest)||
      (scope.kind!=='venture-config'&&(record.state==='pending_pr'||record.source!==undefined&&!/\/commit\/[a-f0-9]{40}$/i.test(String(record.source)))))throw Error(WRITE_CHECK_ERROR)
  }else if(['venture-readme','venture-cover','venture-banner'].includes(scope.kind))throw Error(WRITE_CHECK_ERROR)
  if(record.participationRetry!==undefined){
    const retry=record.participationRetry as Record<string,unknown>
    if(scope.kind!=='topic-participation'||record.state!=='pending'||!retry||typeof retry!=='object'||Array.isArray(retry)||
      Object.keys(retry).sort().join(',')!=='at,sourceHead'||typeof retry.sourceHead!=='string'||!SHA.test(retry.sourceHead)||
      typeof retry.at!=='number'||!Number.isSafeInteger(retry.at)||retry.at<=0)throw Error(WRITE_CHECK_ERROR)
  }
  if(scope.kind==='topic-participation'){
    if(record.state==='pending_pr'||!Array.isArray(record.priorTopics)||record.priorTopics.length>20||record.priorTopics.some(n=>typeof n!=='string'||!TOPIC_NAME.test(n))||new Set(record.priorTopics).size!==record.priorTopics.length||typeof record.source!=='string')throw Error(WRITE_CHECK_ERROR)
  }else if(record.priorTopics!==undefined)throw Error(WRITE_CHECK_ERROR)
  if(scope.kind==='venture-update-edit'&&(record.state==='pending_pr'||typeof record.source!=='string'))throw Error(WRITE_CHECK_ERROR)
  if(scope.kind==='venture-update-delete'&&(record.state==='pending_pr'||typeof record.source!=='string'||!stableActor(record.repositoryId)||Object.keys(record).some(k=>!['state','source','repositoryId','deletionReadbackPending'].includes(k))))throw Error(WRITE_CHECK_ERROR)
  if(record.deletionReadbackPending!==undefined&&(scope.kind!=='venture-update-delete'||record.state!=='confirmed'||record.deletionReadbackPending!==true))throw Error(WRITE_CHECK_ERROR)
  if(scope.kind==='repository-create'){
    if(record.state==='pending_pr'||record.headSha!==undefined||record.fileSha!==undefined||
      (record.state==='confirmed'?typeof record.source!=='string'||!validCreationBranch(record.defaultBranch):record.source!==undefined||record.defaultBranch!==undefined))throw Error(WRITE_CHECK_ERROR)
  }else if(scope.kind==='venture-init'){
    if(record.defaultBranch!==undefined&&!validCreationBranch(record.defaultBranch))throw Error(WRITE_CHECK_ERROR)
  }else if(record.defaultBranch!==undefined)throw Error(WRITE_CHECK_ERROR)
  if(record.repositoryId!==undefined&&scope.kind!=='venture-update-delete'&&(scope.kind!=='venture-init'||!stableActor(record.repositoryId)||!validCreationBranch(record.defaultBranch)))throw Error(WRITE_CHECK_ERROR)
  if(scope.kind==='venture-init'){
    if(typeof record.operation!=='string'||OP.exec(record.operation)?.[0]!==record.operation||
      (record.issueNumber!==undefined&&!stableActor(record.issueNumber))||
      (typeof record.source==='string'&&/\/issues\/[1-9]\d*$/.test(record.source)&&!record.source.endsWith('/issues/'+record.issueNumber)))throw Error(WRITE_CHECK_ERROR)
  }else if(scope.kind==='venture-update'){
    if(record.operation!==undefined||record.issueNumber!==undefined&&!stableActor(record.issueNumber))throw Error(WRITE_CHECK_ERROR)
    if(record.issueNumber!==undefined){
      const match=typeof record.source==='string'?/\/issues\/([1-9]\d*)(?:#issuecomment-([1-9]\d*))?$/.exec(record.source):null
      if(!match||match[1]!==String(record.issueNumber)||record.state==='confirmed'&&!stableActor(Number(match[2])))throw Error(WRITE_CHECK_ERROR)
    }else if(record.source!==undefined&&(record.state==='pending'||typeof record.source==='string'&&!/#issuecomment-[1-9]\d*$/.test(record.source)))throw Error(WRITE_CHECK_ERROR)
  }else if(scope.kind==='issue-create'||scope.kind==='channel-create'){
    if(record.operation!==undefined||record.state==='pending_pr'||(record.issueNumber!==undefined?!stableActor(record.issueNumber)||typeof record.source!=='string'||!record.source.endsWith('/issues/'+record.issueNumber):record.source!==undefined)||record.state==='confirmed'&&record.issueNumber===undefined)throw Error(WRITE_CHECK_ERROR)
  }else if(record.operation!==undefined||record.issueNumber!==undefined)throw Error(WRITE_CHECK_ERROR)
  if(record.state==='pending_pr'){
    if(!['topic-config','venture-config','venture-init','venture-member'].includes(scope.kind)||typeof record.source!=='string'||!/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/[1-9]\d*$/i.test(record.source)||
        (scope.kind==='topic-config'&&(typeof record.headSha!=='string'||!SHA.test(record.headSha)||
        !(record.fileSha===null||typeof record.fileSha==='string'&&SHA.test(record.fileSha))))||
        (scope.kind!=='topic-config'&&(record.headSha!==undefined||record.fileSha!==undefined)))throw Error(WRITE_CHECK_ERROR)
  }else if(record.headSha!==undefined||record.fileSha!==undefined||
      (record.state==='confirmed'&&scope.kind!=='topic-config'&&!['venture-config','venture-channel-sync','venture-init'].includes(scope.kind)&&record.source===undefined))throw Error(WRITE_CHECK_ERROR)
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
/** All initialization/config/member entries share this file-mutation exclusion. */
export function assertVentureFileConflicts(scope:WriteCheckScope):void{
  if(!['venture-init','venture-config','venture-member'].includes(scope.kind))return
  for(const kind of ['venture-init','venture-config','venture-member'] as const){
    if(kind===scope.kind)continue
    const other=readWriteCheck({...scope,kind})
    if(other&&other.state!=='confirmed')throw Error('同一项目配置仍有待核查的提交，请先处理原操作')
  }
}
export function beginWriteCheck(scope:WriteCheckScope,record:WriteCheck={state:'pending'}):void{
  const existing=readWriteCheck(scope)
  if(existing&&existing.state!=='confirmed')throw Error('上次提交仍需在 GitHub 核查，禁止重复提交。')
  if(record.state!=='pending')throw Error(WRITE_CHECK_ERROR)
  putWriteCheck(scope,record)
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

/** Recover only validated creation scopes; callers verify identity before reading their contents. */
export function repositoryCreationScopes(owner:string,actor:number|undefined,fixture=false):WriteCheckScope[]{
  try{
    const prefix=PREFIX+(fixture?'fixture:':'')
    const result:WriteCheckScope[]=[]
    for(let i=0;i<window.sessionStorage.length;i++){
      const key=window.sessionStorage.key(i)
      if(!key?.startsWith(prefix)||!key.slice(prefix.length).startsWith('['))continue
      let parts:unknown
      try{parts=JSON.parse(key.slice(prefix.length))}catch{continue}
      if(!Array.isArray(parts)||parts[3]!=='repository-create'||parts[1]!==owner.toLowerCase()||
        (actor!==undefined&&parts[0]!==actor))continue
      const scope:WriteCheckScope={actor:parts[0],owner:parts[1],repo:parts[2],kind:'repository-create',fixture}
      if(writeCheckKey(scope)!==key)throw Error(WRITE_CHECK_ERROR)
      result.push(scope)
    }
    return result
  }catch{throw Error(WRITE_CHECK_ERROR)}
}

/** Read only this actor's original participation records, including a changed source Topic. */
export function topicParticipationScopes(owner:string,repo:string,actor:number,fixture=false,sourceId?:number):WriteCheckScope[]{
  try{
    const prefix=PREFIX+(fixture?'fixture:':'')
    const result:WriteCheckScope[]=[]
    for(let i=0;i<window.sessionStorage.length;i++){
      const key=window.sessionStorage.key(i)
      if(!key?.startsWith(prefix)||!key.slice(prefix.length).startsWith('['))continue
      let parts:unknown
      try{parts=JSON.parse(key.slice(prefix.length))}catch{continue}
      if(!Array.isArray(parts)||parts[3]!=='topic-participation'||parts[0]!==actor||
        !((parts[1]===owner.toLowerCase()&&parts[2]===repo.toLowerCase())||(stableActor(sourceId)&&parts[6]===sourceId)))continue
      const scope:WriteCheckScope={actor,owner:parts[1],repo:parts[2],kind:'topic-participation',fixture,
        sourceId:parts[6],targetId:parts[7],topic:parts[8],targetOwner:parts[9],targetRepo:parts[10]}
      if(writeCheckKey(scope)!==key)throw Error(WRITE_CHECK_ERROR)
      result.push(scope)
    }
    return result
  }catch{throw Error(WRITE_CHECK_ERROR)}
}

/** Enumerate only validated same-tab deletion records for this exact actor and repository. */
export function ventureDeletionRecords(owner:string,repo:string,actor:number,fixture:boolean):{scope:WriteCheckScope;record:WriteCheck}[]{
 try{
  const prefix=PREFIX+(fixture?'fixture:':'');const result:{scope:WriteCheckScope;record:WriteCheck}[]=[]
  // Exact canonical key prefix: ignore corruption in unrelated features, actors or repositories.
  const target=prefix+JSON.stringify([actor,owner.toLowerCase(),repo.toLowerCase(),'venture-update-delete']).slice(0,-1)
  for(let i=0;i<window.sessionStorage.length;i++){
   const key=window.sessionStorage.key(i);if(!key?.startsWith(target))continue
   const p=JSON.parse(key.slice(prefix.length));if(!Array.isArray(p)||p[0]!==actor||p[1]!==owner.toLowerCase()||p[2]!==repo.toLowerCase()||p[3]!=='venture-update-delete')throw Error(WRITE_CHECK_ERROR)
   const scope:WriteCheckScope={actor,owner,repo,kind:'venture-update-delete',issue:p[4],commentId:p[6],fixture}
   if(writeCheckKey(scope)!==key)throw Error(WRITE_CHECK_ERROR)
   const record=readWriteCheck(scope);if(record)result.push({scope,record})
  }
  return result
 }catch{throw Error(WRITE_CHECK_ERROR)}
}
