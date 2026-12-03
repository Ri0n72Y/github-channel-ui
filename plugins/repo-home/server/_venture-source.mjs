import {safeGitHubAvatarUrl} from '../../shared/src/image-url.mjs'
import {IssueAccessError} from '../../github-access/server/_issue-access.mjs'
import {readRepo,pathFor} from '../../github-access/server/_repository-access.mjs'
import {decodeConfigFile} from '../../repo-config/server/_repo-config-preview.mjs'
import {parseVentureDocument,VENTURE_FILE,VENTURE_LIMIT} from '../src/venture-domain.mjs'

const SHA=/^[a-f\d]{40}$/i
const NEXT=/<[^>]+>;\s*rel="next"/
const positive=n=>Number.isSafeInteger(n)&&n>0
const same=(actual,expected)=>typeof actual==='string'&&actual.toLowerCase()===expected.toLowerCase()
export function validVentureBranch(branch){
  return typeof branch==='string'&&branch.length<=180&&/^[a-z\d][a-z\d._/-]*$/i.exec(branch)?.[0]===branch&&
    !branch.includes('..')&&!branch.includes('//')&&branch.split('/').every(p=>p&&!p.startsWith('.')&&!p.endsWith('.')&&!p.endsWith('.lock'))
}
const invalid=message=>{throw new IssueAccessError(message,502)}
/** Read only the actual default branch. Pin configuration to the observed branch HEAD. */
export async function readBranchHead(access,base,branch,read=readRepo){
  let selected
  try{selected=(await read(access,base+'/branches/'+encodeURIComponent(branch))).data}
  catch(error){if(error?.status===404)return null;throw error}
  if(selected?.name!==branch||typeof selected.commit?.sha!=='string'||!SHA.test(selected.commit.sha))invalid('默认或展示分支无法核验')
  return selected.commit.sha
}
export async function readVentureSource(access,owner,repo,{read=readRepo,metadata}={}){
  const base=pathFor(owner,repo)
  const target=metadata??(await read(access,base)).data
  if(target?.private!==false||!same(target.full_name,owner+'/'+repo)||!validVentureBranch(target.default_branch))invalid('Venture 仓库元数据无效')
  const branch=target.default_branch
  const headSha=await readBranchHead(access,base,branch,read)
  if(headSha===null)return {branch,headSha:null,fileSha:null,state:'sync_branch_missing',configText:null}
  const result=await read(access,base+'/contents/'+VENTURE_FILE+'?ref='+headSha,true)
  const identity={branch,headSha,fileSha:null}
  if(!result)return {...identity,state:'config_missing',configText:null}
  const data=result.data
  const text=data?.path===VENTURE_FILE&&data.size<=VENTURE_LIMIT&&!data.target&&!data.submodule_git_url?decodeConfigFile(data):null
  if(text===null)return {...identity,state:'invalid_config',error:'Venture 配置文件格式、路径或编码无效',configText:null}
  return {...identity,fileSha:data.sha,configText:text,...parseVentureDocument(text,owner,repo)}
}
export function sourceIssue(value,owner,repo,number){
  const html='https://github.com/'+owner+'/'+repo+'/issues/'+number
  const api='https://api.github.com/repos/'+owner+'/'+repo
  if(!positive(number)||!value||!positive(value.id)||value.number!==number||value.pull_request!=null||
    !same(value.repository_url,api)||!same(value.html_url,html)||
    !['open','closed'].includes(value.state)||typeof value.locked!=='boolean'||
    !Number.isSafeInteger(value.comments)||value.comments<0||
    typeof value.updated_at!=='string'||!Number.isFinite(Date.parse(value.updated_at)))return null
  return {id:value.id,number,state:value.state,locked:value.locked,comments:value.comments,updatedAt:value.updated_at,url:value.html_url}
}
export function readComment(value,owner,repo,number){
  if(!value||!positive(value.id)||typeof value.body!=='string'||typeof value.created_at!=='string'||
    !Number.isFinite(Date.parse(value.created_at))||typeof value.updated_at!=='string'||!Number.isFinite(Date.parse(value.updated_at))||
    Date.parse(value.updated_at)<Date.parse(value.created_at)||
    !same(value.issue_url,'https://api.github.com/repos/'+owner+'/'+repo+'/issues/'+number)||
    !same(value.html_url,'https://github.com/'+owner+'/'+repo+'/issues/'+number+'#issuecomment-'+value.id))
    invalid('运营评论身份或内容无效')
  const user=value.user
  if(user!==null&&(!user||typeof user.login!=='string'||!user.login||user.login.length>100))invalid('运营评论作者无效')
  const authorAvatarUrl=positive(user?.id)?safeGitHubAvatarUrl(user.avatar_url):null
  return {id:value.id,body:value.body,createdAt:value.created_at,updatedAt:value.updated_at,
    author:user?.login??null,...(positive(user?.id)?{authorId:user.id}:{}),...(authorAvatarUrl?{authorAvatarUrl}:{}),url:value.html_url}
}
/** Read bounded full comment snapshot, never fall back to repository-wide issues. */
export async function readVentureUpdates(access,owner,repo,source,{read=readRepo,maxPages=10,reuseVerifiedIssue=false}={}){
  if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>10)throw Error('Invalid Venture pagination bound')
  if(source?.state!=='ready')return {state:source?.state??'invalid_config',items:[]}
  const number=source.config.updates
  if(!positive(number))invalid('Venture 运营 Issue 引用无效')
  const base=pathFor(owner,repo)+'/issues/'+number
  const url='https://github.com/'+owner+'/'+repo+'/issues/'+number
  async function inspect(){
    const result=await read(access,base,true)
    return result?sourceIssue(result.data,owner,repo,number):null
  }
  // Only callers that just ran requireProjectReady within this GET may reuse its first observation.
  const issue=reuseVerifiedIssue&&source.sourceIssue?.number===number?source.sourceIssue:await inspect()
  if(!issue)return {state:'source_invalid',items:[],url}
  if(!issue.locked)return {state:'source_unlocked',items:[],issue,url}
  const items=[],seen=new Set()
  for(let page=1;page<=maxPages;page++){
    const result=await read(access,base+'/comments?per_page=100&page='+page)
    if(!Array.isArray(result?.data)||result.data.length>100)invalid('运营评论分页无效')
    for(const value of result.data){
      const comment=readComment(value,owner,repo,number)
      if(seen.has(comment.id))invalid('运营评论分页重复')
      seen.add(comment.id);items.push(comment)
    }
    if(!NEXT.test(result.link||'')){
      const latest=await inspect()
      if(!latest||JSON.stringify(latest)!==JSON.stringify(issue)||items.length!==issue.comments)
        return {state:'snapshot_incomplete',items:[],issue,url}
      items.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.id-a.id)
      return {state:issue.state==='closed'?'closed':'ready',items,issue,url}
    }
    if(!result.data.length)invalid('运营评论分页指向空页')
  }
  return {state:'snapshot_incomplete',items:[],issue,url}
}

/** Product-level gate, deliberately separate from raw source parsing and Topic reads. */
export async function readProjectState(access,owner,repo,{read=readRepo,metadata,onSource}={}){
  const source=await readVentureSource(access,owner,repo,{read,metadata})
  onSource?.(source)
  if(source.state!=='ready')return source
  const raw=await read(access,pathFor(owner,repo)+'/issues/'+source.config.updates,true)
  const issue=raw?sourceIssue(raw.data,owner,repo,source.config.updates):null
  if(!issue||!issue.locked)return {...source,state:issue?'source_unlocked':'source_invalid',error:'项目运营讨论无法确认或未锁定'}
  return {...source,sourceIssue:issue,sourceChannelConflict:!Array.isArray(raw.data.labels)||raw.data.labels.some(label=>typeof label?.name!=='string'||label.name.toLowerCase().startsWith('channel:'))}
}
export async function requireProjectReady(access,owner,repo,options={}){
  try{
    const project=await readProjectState(access,owner,repo,options)
    if(project.state!=='ready')throw new IssueAccessError('项目互动尚未开通或暂不可用',409,'project_unavailable')
    return project
  }catch(error){
    if(error instanceof IssueAccessError)error.repositoryAccess=access?.repositoryAccess
    throw error
  }
}
