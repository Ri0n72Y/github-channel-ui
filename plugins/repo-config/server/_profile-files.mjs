import {createHash} from 'node:crypto'
import {VENTURE_FILE,VENTURE_LIMIT,parseVentureDocument,validateVentureProfile,prepareVentureProfilePatch} from '../../repo-home/src/venture-domain.mjs'
import {IssueAccessError} from '../../github-access/server/_issue-access.mjs'
import {pathFor} from '../../github-access/server/_repository-access.mjs'
import {profileImageBytes,IMAGE_LIMIT} from './_profile-image.mjs'

const SHA=/^[a-f0-9]{40}$/
const paths=[VENTURE_FILE,'README.md','cover.jpg','cover.webp','banner.jpg','banner.webp']
const fail=(message,status=409,state='stale_preview')=>{throw Object.assign(new IssueAccessError(message,status),{state})}
const hash=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
const limit=path=>path===VENTURE_FILE||path==='README.md'?VENTURE_LIMIT:IMAGE_LIMIT
const validEntry=(e,path)=>e?.path===path&&e.type==='blob'&&['100644','100755'].includes(e.mode)&&SHA.test(e.sha||'')&&Number.isSafeInteger(e.size)&&e.size>=0&&e.size<=limit(path)
const textDecoder=()=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
function exactBytes(data,path,entry){
  if(!data||data.type!=='file'||data.path!==path||data.encoding!=='base64'||data.target||data.submodule_git_url||
    data.sha!==entry.sha||data.size!==entry.size||typeof data.content!=='string'||data.content.length>Math.ceil(limit(path)*4/3)+Math.ceil(limit(path)/40)+32)
    fail('文件身份或编码无法核验',502,'preflight_failed')
  const raw=data.content.replace(/[\r\n]/g,''),bytes=Buffer.from(raw,'base64')
  if(bytes.length!==entry.size||bytes.toString('base64')!==raw||hash(bytes)!==entry.sha)fail('文件字节或 SHA 不一致',502,'preflight_failed')
  return bytes
}
export async function readProfileRoot(args,actor,{get,target,branch='main',expectedHead}){
  const repo=await target({...args,actor})
  if(repo.default_branch!==branch)fail('实际默认分支不是 '+branch+'，暂不能在这里保存资料',409,'invalid_target')
  const base=pathFor(args.owner,args.repo)
  const observed=await get(args.fetcher,args.token,base+'/branches/'+encodeURIComponent(branch),{},true)
  if(!observed)fail('目标分支不存在，请在 GitHub 核实',409,'invalid_target')
  const selected=observed.data,head=selected?.commit?.sha,treeSha=selected?.commit?.commit?.tree?.sha
  if(selected?.name!==branch||!SHA.test(head||'')||!SHA.test(treeSha||'')||typeof selected.protected!=='boolean')
    fail('分支 HEAD 或根目录无法核验',409,'protection_unknown')
  if(expectedHead!==undefined&&head!==expectedHead)fail('文件版本已变化，请重新读取')
  const tree=(await get(args.fetcher,args.token,base+'/git/trees/'+treeSha)).data
  if(tree?.sha!==treeSha||tree.truncated!==false||!Array.isArray(tree.tree))fail('根目录不完整',502,'preflight_failed')
  const entries=new Map(),names=new Set()
  for(const entry of tree.tree){
    if(typeof entry?.path!=='string'||!entry.path||entry.path.includes('/')||names.has(entry.path))fail('根目录身份异常',502,'preflight_failed')
    names.add(entry.path)
    const fixed=paths.find(p=>p.toLowerCase()===entry.path.toLowerCase())
    if(fixed){
      if(entries.has(fixed)||entry.path!==fixed)entries.set(fixed,{state:'blocked'})
      else entries.set(fixed,validEntry(entry,fixed)?{state:'ready',entry}:{state:'blocked'})
    }
  }
  return {base,branch,head,selected,entries,repositoryId:actor.repositoryId,fullName:repo.full_name}
}
function fileState(root,path){
  const value=root.entries.get(path)
  if(!value)return {state:'missing',sha:null}
  return value.state==='ready'?{state:'ready',sha:value.entry.sha}:{state:'blocked'}
}
export async function readProfileFile(args,root,path,get,{text=false}={}){
  if(!paths.includes(path))fail('无效文件路径',400,'rejected')
  const state=fileState(root,path)
  if(state.state==='missing')return {...state,bytes:null,...(text?{text:null}:{})}
  if(state.state!=='ready')fail('目标文件格式、大小或路径不可安全编辑',409,'invalid_target')
  const entry=root.entries.get(path).entry
  const result=await get(args.fetcher,args.token,root.base+'/contents/'+path+'?ref='+root.head)
  const bytes=exactBytes(result.data,path,entry)
  if(text){
    let value
    try{value=textDecoder().decode(bytes)}catch{fail('文件不是完整 UTF-8',422,'invalid_config')}
    return {...state,bytes,text:value}
  }
  return {...state,bytes}
}
async function projectText(args,root,path,get){
  try{const value=await readProfileFile(args,root,path,get,{text:true});return {state:value.state,sha:value.sha,text:value.text}}
  catch(error){return {state:'blocked',error:error.message}}
}
export async function profileView(args,actor,{get,target,rules,readmeOnly=false,recoverCover}){
  if(actor.userPermissions.admin!==true)fail('缺少项目管理权限',403,'permission_denied')
  const base={state:readmeOnly?'readme_file':'profile_files',actorId:actor.user.id,repositoryId:actor.repositoryId}
  const repo=await target({...args,actor})
  if(repo.default_branch!=='main')return {...base,branch:repo.default_branch,reason:'non_default_main',canSaveProfile:false,canSaveFiles:false}
  const root=await readProfileRoot(args,actor,{get,target:async()=>repo})
  const effectiveRules=await rules({...args,branch:'main'})
  const protectedBranch=root.selected.protected||effectiveRules.length>0
  const readme=await projectText(args,root,'README.md',get)
  if(readmeOnly)return {...base,branch:'main',headSha:root.head,protectedBranch,canSaveProfile:false,canSaveFiles:actor.appPermissions.contents==='write'&&!protectedBranch,readme}
  const config=await projectText(args,root,VENTURE_FILE,get)
  const doc=config.state==='blocked'?{state:'invalid_config'}:parseVentureDocument(config.text,args.owner,args.repo)
  const contents=actor.appPermissions.contents==='write',writable=contents&&!protectedBranch
  const images=Object.fromEntries(paths.slice(2).map(path=>[path,fileState(root,path)]))
  // No extra image GET on an ordinary settings read. Explicit selection
  // validates one regular file at the already verified root, using the same
  // bytes/format gate as upload; upstream errors are not swallowed.
  if(recoverCover&&writable&&doc.state!=='invalid_config'&&config.state!=='blocked'&&images[recoverCover]?.state==='ready'){
    const candidate=await readProfileFile(args,root,recoverCover,get)
    try{
      profileImageBytes(candidate.bytes.toString('base64'),recoverCover.slice(6))
      images[recoverCover]={...images[recoverCover],recoverable:true}
    }catch{/* Invalid bytes are never a verified candidate. */}
  }
  return {...base,branch:'main',headSha:root.head,protectedBranch,
    canSaveProfile:doc.state!=='invalid_config'&&contents&&(!protectedBranch||doc.state==='ready'&&actor.appPermissions.pull_requests==='write'),
    canSaveFiles:writable,...(repo.description===null||typeof repo.description==='string'?{repositoryDescription:repo.description??'',canSaveDescription:actor.appPermissions.administration==='write'}:{}),config:{...config,documentState:doc.state},readme,
    images}
}
function profileFields(body,owner,repo){
  const data=body.profile
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!['display-name','description','banner','cover'].includes(k)))fail('资料字段无效',422,'invalid_config')
  try{validateVentureProfile({version:2,kind:'profile',...data},owner,repo)}catch(error){fail(error.message,422,'invalid_config')}
  return data
}

const common=['action','owner','repo','actorId','confirmed','branch','expectedRepoId','expectedHeadSha','expectedFileSha','expectedDigest']
export async function writeProfileFile(args,actor,body,{get,target,rules,inspect,saveProtected,invalidate}){
  if(actor.userPermissions.admin!==true||actor.appPermissions.contents!=='write')fail('缺少资料维护权限',403,'permission_denied')
  const action=body.action
  const keys=action==='save_profile'?['profile']:action==='save_readme'?['content']:action==='upload_profile_image'?['slot','format','content','replace']:[]
  if(!keys.length||Object.keys(body).some(k=>![...common,...keys].includes(k))||body.branch!=='main'||
    body.expectedRepoId!==actor.repositoryId||!SHA.test(body.expectedHeadSha||'')||typeof body.expectedDigest!=='string'||!/^[a-f0-9]{64}$/.test(body.expectedDigest)||
    !(body.expectedFileSha===null||typeof body.expectedFileSha==='string'&&SHA.test(body.expectedFileSha)))
    fail('文件操作或版本参数无效',400,'rejected')
  let path,bytes,fields
  if(action==='save_profile'){path=VENTURE_FILE;fields=profileFields(body,args.owner,args.repo)}
  else if(action==='save_readme'){
    path='README.md'
    if(typeof body.content!=='string'||Buffer.byteLength(body.content,'utf8')>VENTURE_LIMIT||Buffer.from(body.content,'utf8').toString('utf8')!==body.content)fail('README 必须为完整 UTF-8 且不超过64KiB',422,'invalid_config')
    bytes=Buffer.from(body.content,'utf8')
  }else{
    if(!['cover','banner'].includes(body.slot)||!['jpg','webp'].includes(body.format)||typeof body.replace!=='boolean'||body.replace!==(body.expectedFileSha!==null))fail('图片目标或替换确认无效',400,'rejected')
    path=body.slot+'.'+body.format
    try{bytes=profileImageBytes(body.content,body.format)}catch(error){fail(error.message,422,'invalid_config')}
  }
  const root=await readProfileRoot(args,actor,{get,target,expectedHead:body.expectedHeadSha})
  const current=await readProfileFile(args,root,path,get,{text:action!=='upload_profile_image'})
  if(current.sha!==body.expectedFileSha)fail('目标文件已变化，请重新读取')
  let patched
  if(action==='save_profile'){
    const legacy=parseVentureDocument(current.text,args.owner,args.repo)
    if(fields.description!==legacy.config?.description)fail('项目介绍只允许修改 GitHub 仓库简介',422,'invalid_config')
    try{patched=prepareVentureProfilePatch(current.text,fields,args.owner,args.repo)}catch(error){fail(error.message,422,'invalid_config')}
    bytes=Buffer.from(patched.text,'utf8')
  }
  if(createHash('sha256').update(bytes).digest('hex')!==body.expectedDigest)fail('文件内容摘要不匹配',409,'stale_preview')
  const effectiveRules=await rules({...args,branch:'main'})
  const protectedBranch=root.selected.protected||effectiveRules.length>0
  if(protectedBranch&&!(action==='save_profile'&&patched.document.state==='ready'&&actor.appPermissions.pull_requests==='write'))
    fail('当前分支需要审核，本文件暂不能在这里提交',403,'permission_denied')
  if(current.bytes?.equals(bytes)||patched?.unchanged)return {state:'file_unchanged',path,branch:'main',headSha:root.head,fileSha:current.sha,...(action==='upload_profile_image'?{url:'https://raw.githubusercontent.com/'+root.fullName+'/'+root.head+'/'+path}:{})}
  if(protectedBranch){
    const result=await saveProtected({...root,configText:current.text,config:patched.document.config,state:'ready',fileSha:current.sha,headSha:root.head},patched.text)
    if(result.state==='awaiting_pr_merge'){
      try{
        const expected=hash(bytes)
        if(result.fileSha!==expected||!SHA.test(result.commitSha||''))throw Error('维护提交摘要不匹配')
        const observed=(await get(args.fetcher,args.token,root.base+'/contents/'+path+'?ref='+result.commitSha)).data
        if(!exactBytes(observed,path,{sha:expected,size:bytes.length}).equals(bytes))throw Error('维护提交回读不一致')
      }catch(error){return {state:'partial_failure',path,branchUrl:result.branchUrl,prUrl:result.prUrl,prNumber:result.prNumber,error:error.message,outcomeUnknown:true,...(result.fileSha===hash(bytes)&&SHA.test(result.commitSha||'')?{fileSha:result.fileSha,commitSha:result.commitSha}:{})}}
    }
    return {...result,path}
  }
  const fresh=await inspect(args)
  if(fresh.user.id!==actor.user.id||fresh.repositoryId!==actor.repositoryId||fresh.installationId!==actor.installationId||fresh.userPermissions.admin!==true||fresh.appPermissions.contents!=='write')
    fail('操作者或权限已变化',403,'actor_changed')
  const latestRules=await rules({...args,branch:'main'})
  const targetNow=await target({...args,actor:fresh})
  const latest=(await get(args.fetcher,args.token,root.base+'/branches/main')).data
  if(targetNow.default_branch!=='main'||latest?.name!=='main'||latest.commit?.sha!==root.head||latest.protected!==false||latestRules.length)
    fail('分支版本或保护规则已变化')
  const fileSha=hash(bytes)
  let receipt={},verifiedUrl
  try{
    const result=await get(args.fetcher,args.token,root.base+'/contents/'+path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      branch:'main',message:'chore(profile): maintain '+path+' (Requested by @'+fresh.user.login+')',content:bytes.toString('base64'),...(current.sha?{sha:current.sha}:{})})})
    if(result.status!==(current.sha?200:201)||!SHA.test(result.data?.commit?.sha||'')||result.data?.content?.sha!==fileSha||result.data?.content?.path!==path)
      throw Error('文件提交回执无法确认')
    const commitSha=result.data.commit.sha
    receipt={commitSha,fileSha}
    const written=(await get(args.fetcher,args.token,root.base+'/contents/'+path+'?ref='+commitSha)).data
    if(!exactBytes(written,path,{sha:fileSha,size:bytes.length}).equals(bytes))throw Error('提交文件回读不一致')
    if(action==='upload_profile_image')verifiedUrl='https://raw.githubusercontent.com/'+root.fullName+'/'+commitSha+'/'+path
    const repoAfter=await target({...args,actor:fresh})
    const after=(await get(args.fetcher,args.token,root.base+'/branches/main')).data
    if(repoAfter.default_branch!=='main'||after?.name!=='main'||after.commit?.sha!==commitSha)throw Error('已提交，但实际生效版本无法确认')
    invalidate(args.owner,args.repo)
    return {state:'file_committed',path,branch:'main',headSha:commitSha,...receipt,...(verifiedUrl?{url:verifiedUrl}:{})}
  }catch(error){
    if(!receipt.commitSha&&[400,401,403,404,409,422].includes(error?.status)&&!error.unknownResult){error.state='rejected';throw error}
    invalidate(args.owner,args.repo)
    return {state:'file_unknown',path,branch:'main',...receipt,...(verifiedUrl?{url:verifiedUrl}:{}),error:error.message||'文件写入结果待核查',outcomeUnknown:true}
  }
}

export async function checkProfileFile(args,actor,query,{get,target}){
  const path=query.get('path'),digest=query.get('digest'),commit=query.get('commitSha')
  if(!paths.includes(path)||query.get('repositoryId')!==String(actor.repositoryId)||!/^[a-f0-9]{64}$/.test(digest||'')||
     (commit!==null&&!SHA.test(commit)))fail('原操作核查身份或文件参数无效',400,'rejected')
  const root=await readProfileRoot(args,actor,{get,target})
  const current=await readProfileFile(args,root,path,get)
  const currentMatches=current.bytes!==null&&createHash('sha256').update(current.bytes).digest('hex')===digest
  let commitMatches
  if(commit!==null){
    const observed=await get(args.fetcher,args.token,root.base+'/contents/'+path+'?ref='+commit)
    const data=observed.data
    if(!SHA.test(data?.sha||'')||!Number.isSafeInteger(data.size)||data.size<0||data.size>limit(path))fail('原提交文件无法核验',502,'preflight_failed')
    commitMatches=createHash('sha256').update(exactBytes(data,path,{sha:data.sha,size:data.size})).digest('hex')===digest
  }
  return {state:'file_check',actorId:actor.user.id,repositoryId:actor.repositoryId,path,headSha:root.head,currentMatches,...(commit!==null?{commitSha:commit,commitMatches}:{})}
}
