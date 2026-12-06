import {browserRequest,record,responseObject,readScopedResponse,readRateLimitDetails,requestFailure,type RequestFn} from '../../shared/src/browser-http'
import {repositoryAccess} from '../../github-access/src/repository-access'
import {parseVentureDocument,type VentureProfileFields} from '../../repo-home/src/venture-domain.mjs'
import {stableActor,type FileWriteEvidence} from '../../shared/src/write-check'
export type ProfilePath='venture.config.yaml'|'README.md'|'cover.jpg'|'cover.webp'|'banner.jpg'|'banner.webp'
export type ProfileFileState={state:'ready'|'missing';sha:string|null;text?:string|null;recoverable?:true}|{state:'blocked';error?:string}
export type ProfileSnapshot={actorId:number;repositoryId:number;branch:string;headSha?:string;protectedBranch?:boolean;reason?:string;canSaveProfile:boolean;canSaveFiles:boolean;repositoryDescription?:string;canSaveDescription?:boolean;
  config?:ProfileFileState&{documentState:string};readme?:ProfileFileState;images?:Record<string,ProfileFileState>}
export type ProfileAction={action:'save_profile';profile:VentureProfileFields}|{action:'save_readme';content:string}|{action:'upload_profile_image';slot:'cover'|'banner';format:'jpg'|'webp';content:string;replace:boolean}
export type ProfileResult={state:'file_committed'|'file_unchanged'|'file_unknown'|'awaiting_pr_merge'|'partial_failure';path:ProfilePath;branch?:string;headSha?:string;fileSha?:string|null;commitSha?:string;prUrl?:string;branchUrl?:string;url?:string;error?:string;outcomeUnknown?:boolean}
export type ProfileCheck={currentMatches:boolean;commitMatches?:boolean;headSha:string}
export interface ProfileApi{
 saveRepositoryDescription?(owner:string,repo:string,actor:number,repositoryId:number,expectedDescription:string,description:string,signal:AbortSignal):Promise<'description_saved'|'description_unchanged'>
 getProfileFiles(owner:string,repo:string,actor:number,signal:AbortSignal,readmeOnly?:boolean,recoverCover?:'cover.jpg'|'cover.webp'):Promise<ProfileSnapshot>
 writeProfileFile(owner:string,repo:string,actor:number,evidence:FileWriteEvidence,action:ProfileAction,signal:AbortSignal):Promise<ProfileResult>
 checkProfileFile(owner:string,repo:string,actor:number,evidence:FileWriteEvidence,commitSha:string|undefined,signal:AbortSignal):Promise<ProfileCheck>
}
const SHA=/^[a-f0-9]{40}$/
const validSha=(v:unknown):v is string=>typeof v==='string'&&SHA.test(v)
const paths=['cover.jpg','cover.webp','banner.jpg','banner.webp']
const bad=()=>{throw Error('资料文件响应无法确认')}
function file(raw:unknown,text:boolean):ProfileFileState{
 const p=responseObject(raw)
 if(p.state==='blocked')return {state:'blocked',...(typeof p.error==='string'?{error:p.error}:{})}
 if(p.state==='missing'&&p.sha===null&&(!text||p.text===null))return {state:'missing',sha:null,...(text?{text:null}:{})}
 if(p.state==='ready'&&validSha(p.sha)&&(!text||typeof p.text==='string'&&new TextEncoder().encode(p.text).length<=65536))
   return {state:'ready',sha:p.sha,...(text?{text:p.text as string}:{})}
 return bad()
}
function parseSnapshot(raw:unknown,owner:string,repo:string,actor:number,readmeOnly=false):ProfileSnapshot{
 const p=responseObject(raw)
 if(p.state!==(readmeOnly?'readme_file':'profile_files')||p.actorId!==actor||!stableActor(p.repositoryId)||typeof p.branch!=='string'||typeof p.canSaveProfile!=='boolean'||typeof p.canSaveFiles!=='boolean')return bad()
 const base={actorId:actor,repositoryId:p.repositoryId,branch:p.branch,canSaveProfile:p.canSaveProfile,canSaveFiles:p.canSaveFiles}
 if(p.branch!=='main'){
   if(p.reason!=='non_default_main'||p.canSaveProfile||p.canSaveFiles||p.headSha!==undefined||p.config!==undefined||p.readme!==undefined||p.images!==undefined)return bad()
   return {...base,reason:p.reason}
 }
 if(!validSha(p.headSha)||typeof p.protectedBranch!=='boolean'||p.protectedBranch&&p.canSaveFiles)return bad()
 if(readmeOnly){if(p.canSaveProfile||p.config!==undefined||p.images!==undefined)return bad();return {...base,headSha:p.headSha,protectedBranch:p.protectedBranch,readme:file(p.readme,true)}}
 const configWire=responseObject(p.config),config=file(configWire,true),readme=file(p.readme,true),imagesWire=responseObject(p.images),images:Record<string,ProfileFileState>={}
 const state=config.state==='blocked'?'invalid_config':parseVentureDocument(config.text??null,owner,repo).state
 if(configWire.documentState!==state||p.canSaveProfile&&(state==='invalid_config'||p.protectedBranch&&state!=='ready')||Object.keys(imagesWire).length!==4)return bad()
 for(const path of paths){
   const image=file(imagesWire[path],false),raw=responseObject(imagesWire[path])
   if(raw.recoverable!==undefined){
     if(raw.recoverable!==true||image.state!=='ready'||!path.startsWith('cover.'))return bad()
     images[path]={...image,recoverable:true}
   }else images[path]=image
 }
 if((p.repositoryDescription!==undefined||p.canSaveDescription!==undefined)&&(typeof p.repositoryDescription!=='string'||typeof p.canSaveDescription!=='boolean'))return bad()
 return {...base,headSha:p.headSha,protectedBranch:p.protectedBranch,...(typeof p.repositoryDescription==='string'?{repositoryDescription:p.repositoryDescription,canSaveDescription:p.canSaveDescription===true}:{}),config:{...config,documentState:state},readme,images}
}
const resultPath=(action:ProfileAction):ProfilePath=>action.action==='save_profile'?'venture.config.yaml':action.action==='save_readme'?'README.md':action.slot+'.'+action.format as ProfilePath
function safeUrl(value:unknown,expected:string):value is string{return typeof value==='string'&&value.toLowerCase()===expected.toLowerCase()}
function parseResult(raw:unknown,owner:string,repo:string,action:ProfileAction,e:FileWriteEvidence):ProfileResult{
 const p=responseObject(raw),path=resultPath(action)
 if(p.path!==path||path!==e.path||typeof p.state!=='string'||Object.keys(p).some(k=>!['state','path','branch','headSha','fileSha','commitSha','prUrl','prNumber','branchUrl','url','error','outcomeUnknown','requiresRefresh','reused'].includes(k)))return bad()
 const base='https://github.com/'+owner+'/'+repo
 const pair=validSha(p.commitSha)&&validSha(p.fileSha)
 const receipt:ProfileResult={state:p.state as ProfileResult['state'],path}
 if(p.state==='file_committed'||p.state==='file_unchanged'||p.state==='file_unknown'){
   if(p.branch!=='main'||p.prUrl!==undefined||p.branchUrl!==undefined)return bad()
   if(p.state==='file_committed'&&(!pair||p.headSha!==p.commitSha||p.outcomeUnknown!==undefined))return bad()
   if(p.state==='file_unchanged'&&(!validSha(p.headSha)||p.headSha!==e.expectedHeadSha||p.fileSha!==e.expectedFileSha||p.commitSha!==undefined||p.outcomeUnknown!==undefined))return bad()
   if(p.state==='file_unknown'&&(p.outcomeUnknown!==true||typeof p.error!=='string'||!p.error||p.headSha!==undefined||((p.commitSha!==undefined||p.fileSha!==undefined)&&!pair)))return bad()
   if(p.url!==undefined){
     const sha=p.state==='file_unchanged'?p.headSha:p.commitSha
     if(action.action!=='upload_profile_image'||!validSha(sha)||!safeUrl(p.url,'https://raw.githubusercontent.com/'+owner+'/'+repo+'/'+sha+'/'+path))return bad()
     receipt.url=p.url
   }else if(action.action==='upload_profile_image'&&p.state!=='file_unknown')return bad()
 }else if(p.state==='awaiting_pr_merge'||p.state==='partial_failure'){
   if(action.action!=='save_profile'||p.url!==undefined||p.headSha!==undefined)return bad()
   if(p.state==='awaiting_pr_merge'&&(!pair||typeof p.prNumber!=='number'||!stableActor(p.prNumber)||!safeUrl(p.prUrl,base+'/pull/'+p.prNumber)||typeof p.branch!=='string'||!/^labourchain\/venture-[a-f0-9]{24}$/.test(p.branch)||!safeUrl(p.branchUrl,base+'/tree/'+p.branch)))return bad()
   if(p.state==='partial_failure'&&(p.outcomeUnknown!==true||typeof p.error!=='string'||((p.commitSha!==undefined||p.fileSha!==undefined)&&!pair)))return bad()
   if(p.branchUrl!==undefined&&!(typeof p.branchUrl==='string'&&p.branchUrl.slice(0,base.length).toLowerCase()===base.toLowerCase()&&/^\/tree\/labourchain\/venture-[a-f0-9]{24}$/.test(p.branchUrl.slice(base.length))))return bad()
   if(p.prUrl!==undefined){if(!stableActor(p.prNumber)||!safeUrl(p.prUrl,base+'/pull/'+p.prNumber))return bad();receipt.prUrl=p.prUrl}
   if(typeof p.branchUrl==='string')receipt.branchUrl=p.branchUrl
 }else return bad()
 return {...receipt,...(typeof p.branch==='string'?{branch:p.branch}:{}),...(validSha(p.headSha)?{headSha:p.headSha}:{}),...(validSha(p.commitSha)?{commitSha:p.commitSha}:{}),
   ...(validSha(p.fileSha)||p.fileSha===null?{fileSha:p.fileSha}:{}),...(typeof p.error==='string'?{error:p.error}:{}),...(p.outcomeUnknown===true?{outcomeUnknown:true}:{})}
}
export function createProfileApi(request:RequestFn=browserRequest,invalidate?:(owner:string,repo:string)=>void):ProfileApi{
 const scope=(owner:string,repo:string,actor:number)=>'profile-files:'+owner.toLowerCase()+'/'+repo.toLowerCase()+':'+actor
 return Object.freeze<ProfileApi>({
  async getProfileFiles(owner,repo,actor,signal,readmeOnly=false,recoverCover){
   const {body,response}=await readScopedResponse(request,scope(owner,repo,actor),'/api/repo-config?'+new URLSearchParams({owner,repo,actorId:String(actor),view:readmeOnly?'readme':'profile',...(recoverCover&&!readmeOnly?{recoverCover}:{})}),signal)
   if(repositoryAccess(response)!=='installed')return bad()
   return parseSnapshot(body,owner,repo,actor,readmeOnly)
  },
  async saveRepositoryDescription(owner,repo,actor,repositoryId,expectedDescription,description,signal){
   let response:Response,value:unknown
   try{response=await request('/api/repo-config',{method:'POST',signal,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},body:JSON.stringify({action:'save_description',owner,repo,actorId:actor,confirmed:true,expectedRepoId:repositoryId,expectedDescription,description})});value=await response.json()}
   catch{invalidate?.(owner,repo);throw requestFailure('仓库简介写入结果未知，请先核查',502,{outcomeUnknown:true})}
   const p=record(value)
   if(!response.ok){
     const allowed:Record<string,number[]>={rejected:[400,401,403,404,409,410,413,415,422,429],invalid_config:[422],invalid_target:[400,409],stale_preview:[409],permission_denied:[403],actor_changed:[403],preflight_failed:[502,503],account_installation_required:[403],account_installation_suspended:[403],account_installation_unknown:[401,403,429,502,503],unauthenticated:[401],user_permission_missing:[403],permission_check_failed:[409,502]}
     const definite=p?.outcomeUnknown===false&&typeof p.state==='string'&&allowed[p.state]?.includes(response.status)&&typeof p.error==='string'&&!!p.error.trim()&&Object.keys(p).every(k=>['state','outcomeUnknown','error'].includes(k))
     if(!definite)invalidate?.(owner,repo)
     throw requestFailure(definite?String(p?.error):'仓库简介写入结果未知，请先核查',response.status,{outcomeUnknown:!definite,state:definite?String(p?.state):'unknown',...readRateLimitDetails(response)})
   }
   if(!p||p.actorId!==actor||p.repositoryId!==repositoryId||p.description!==description||!(p.state==='description_saved'||p.state==='description_unchanged')||Object.keys(p).some(k=>!['actorId','repositoryId','description','state'].includes(k))){invalidate?.(owner,repo);throw requestFailure('仓库简介回执无法确认，请先核查',502,{outcomeUnknown:true})}
   if(p.state==='description_saved')invalidate?.(owner,repo)
   return p.state
  },
  async writeProfileFile(owner,repo,actor,e,action,signal){
   if(!stableActor(actor)||!stableActor(e.repositoryId)||e.branch!=='main'||resultPath(action)!==e.path)throw requestFailure('文件写入身份无法确认',409,{outcomeUnknown:false})
   const endpoint='/api/repo-config'+(action.action==='upload_profile_image'?'?upload=profile_image':'')
   let response:Response,value:unknown
   const invalidateSource=()=>invalidate?.(owner,repo)
   try{response=await request(endpoint,{method:'POST',signal,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-LabourChain-Write':'1'},
     body:JSON.stringify({owner,repo,actorId:actor,confirmed:true,branch:'main',expectedRepoId:e.repositoryId,expectedHeadSha:e.expectedHeadSha,expectedFileSha:e.expectedFileSha,expectedDigest:e.digest,...action})})
     value=await response.json()
   }catch{invalidateSource();throw requestFailure('文件写入结果未知，请先核查',502,{outcomeUnknown:true})}
   if(!response.ok){
     const p=record(value)
     const allowed:Record<string,number[]>={rejected:[400,401,403,404,409,410,413,415,422,429],invalid_config:[422],invalid_target:[400,409],stale_preview:[409],permission_denied:[403],actor_changed:[403],preflight_failed:[502,503],protection_unknown:[409,502],account_installation_required:[403],account_installation_suspended:[403],account_installation_unknown:[401,403,429,502,503],unauthenticated:[401],user_permission_missing:[403],permission_check_failed:[409,502]}
     const definite=p?.outcomeUnknown===false&&typeof p.state==='string'&&allowed[p.state]?.includes(response.status)&&typeof p.error==='string'&&!!p.error.trim()&&Object.keys(p).every(k=>['state','outcomeUnknown','error'].includes(k))
     if(!definite)invalidateSource()
     throw requestFailure(definite?String(p?.error):'文件写入结果未知，请先核查',response.status,{outcomeUnknown:!definite,state:definite?String(p?.state):'unknown',...readRateLimitDetails(response)})
   }
   try{const result=parseResult(value,owner,repo,action,e);if(result.state==='file_committed'||result.outcomeUnknown)invalidateSource();return result}
   catch{invalidateSource();throw requestFailure('文件回执无法确认，请先核查',502,{outcomeUnknown:true})}
  },
  async checkProfileFile(owner,repo,actor,e,commitSha,signal){
   const params=new URLSearchParams({owner,repo,actorId:String(actor),view:'profile_check',repositoryId:String(e.repositoryId),path:e.path,digest:e.digest,...(commitSha?{commitSha}:{})})
   const {body,response}=await readScopedResponse(request,scope(owner,repo,actor),'/api/repo-config?'+params,signal)
   const p=responseObject(body)
   if(repositoryAccess(response)!=='installed'||p.state!=='file_check'||p.actorId!==actor||p.repositoryId!==e.repositoryId||p.path!==e.path||!validSha(p.headSha)||typeof p.currentMatches!=='boolean'||
     (commitSha?(p.commitSha!==commitSha||typeof p.commitMatches!=='boolean'):(p.commitSha!==undefined||p.commitMatches!==undefined)))return bad()
   return {headSha:p.headSha,currentMatches:p.currentMatches,...(typeof p.commitMatches==='boolean'?{commitMatches:p.commitMatches}:{})}
  }
 })
}
