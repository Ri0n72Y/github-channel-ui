import {randomUUID} from 'node:crypto'
import {readSession} from '../../github-access/server/_oauth.mjs'
import {IssueAccessError} from '../../github-access/server/_issue-access.mjs'
import {pathFor} from './_repo-home-access.mjs'
import {validateMemberInput} from '../src/domain.mjs'
import {appendVentureMember} from '../src/venture-domain.mjs'
import {inspectActor,currentSource,capability,requireSourceIssue,githubRequest,saveVenture} from '../../repo-config/server/_venture-config.mjs'

const deny=(message,status=403)=>{throw new IssueAccessError(message,status)}
/** Reuse Venture's verified actor/installation/default source and rule checks before issuing a Bot token. */
export async function memberWriteCapability({owner,repo,branch,userToken,personalActor}){
  const args={owner,repo,token:userToken,fetcher:fetch,personalActor}
  const actor=await inspectActor(args)
  args.personalActor=actor.user
  if(!actor.userPermissions.admin)deny('当前用户没有成员维护权限')
  if(actor.appPermissions.contents!=='write')deny('缺少 Contents:write 权限')
  const source=await currentSource({...args,actor})
  if(source.state!=='ready')deny('请先初始化或修复 Venture 配置',409)
  if(branch&&branch!==source.branch)deny('成员写入仅使用实际默认分支',409)
  await requireSourceIssue(args,source.config.updates)
  const cap=await capability(args,actor,source)
  if(!cap.canSaveConfig)deny('缺少 Pull requests:write 或 Venture 成员维护权限')
  const confirmed=await inspectActor(args)
  if(confirmed.user.id!==actor.user.id||confirmed.repositoryId!==actor.repositoryId||confirmed.installationId!==actor.installationId||!confirmed.userPermissions.admin||confirmed.appPermissions.contents!=='write'||cap.protectedBranch&&confirmed.appPermissions.pull_requests!=='write')deny('成员维护授权已变化')
  return {...actor,...cap,base:pathFor(owner,repo),branch:source.branch,branchHead:source.headSha,
    fileSha:source.fileSha,source,args,actor,cap}
}
export async function capabilityFromRequest(request,owner,repo,branch){
  const session=readSession(request)
  if(!session)deny('请先登录 GitHub',401)
  return memberWriteCapability({owner,repo,branch,userToken:session.token})
}
async function botToken(verified){
  const permissions={contents:'write'}
  if(verified.protectedBranch)permissions.pull_requests='write'
  const {data}=await githubRequest(fetch,verified.jwt,'/app/installations/'+verified.installationId+'/access_tokens',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({repository_ids:[verified.repositoryId],permissions})})
  if(typeof data?.token!=='string'||!data.token)deny('Bot 写入令牌获取失败',502)
  return data.token
}
export async function registerMember(verified,branch,rawInput){
  let input
  try{input=validateMemberInput(rawInput)}catch(error){deny(error.message,422)}
  if(branch!==verified.branch)deny('默认分支已变化',409)
  if(input.githubUsername){
    const found=await githubRequest(fetch,verified.args.token,'/users/'+encodeURIComponent(input.githubUsername),{},true)
    if(!found||found.data?.login?.toLowerCase()!==input.githubUsername.toLowerCase())deny('填写的 GitHub 用户名不存在或无法核验',422)
  }
  const id=randomUUID(),expectedActor=verified.user.id
  for(let attempt=0;attempt<3;attempt++){
    const current=await memberWriteCapability({owner:verified.args.owner,repo:verified.args.repo,branch,userToken:verified.args.token,personalActor:verified.args.personalActor})
    if(current.user.id!==expectedActor||current.repositoryId!==verified.repositoryId||current.branch!==branch||
      current.protectedBranch!==verified.protectedBranch)deny('操作者、仓库或分支保护状态已变化',409)
    let text
    try{text=appendVentureMember(current.source.configText,input,id,current.args.owner,current.args.repo)}catch(error){deny(error.message,422)}
    const token=await botToken(current)
    let result
    try{result=await saveVenture(current.args,current.actor,current.cap,current.source,text,{
      writeToken:token,message:'chore(team): register member (Requested by @'+current.user.login+')'})}
    catch(error){
      // Only a verified, explicit direct Contents SHA conflict may re-read and append the same ID.
      if(!current.protectedBranch&&error.status===409&&error.definiteConflict===true&&attempt<2)continue
      throw error
    }
    if(result.state==='sync_pending')return {status:'committed',sha:result.commitSha,url:'https://github.com/'+current.args.owner+'/'+current.args.repo+'/commit/'+result.commitSha}
    if(result.state==='awaiting_pr_merge')return {status:'pending_pr',sha:result.commitSha,url:result.prUrl}
    deny((result.error||'成员写入结果未知')+(result.branchUrl?'；核查 '+result.branchUrl:''),502)
  }
  deny('并发 SHA 冲突，请检查仓库后重试',409)
}
