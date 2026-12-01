import { json, github, githubError, repoPath, writeContext } from './_issue-interaction.mjs'
import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import {repoFetch} from './_repository-access.mjs'
import {inspectActor} from '../../repo-config/server/_venture-config.mjs'
import {selectChannelIssues} from '../../channel/src/domain.mjs'
const same=(a,b)=>typeof a==='string'&&a.toLowerCase()===b.toLowerCase()
const next=/<[^>]+>;\s*rel="next"/
const positive=n=>Number.isSafeInteger(n)&&n>0
const safeIssue=(issue,owner,repo)=>positive(issue?.id)&&positive(issue.number)&&!issue.pull_request&&same(issue.html_url,'https://github.com/'+owner+'/'+repo+'/issues/'+issue.number)
const labelsOf=issue=>Array.isArray(issue?.labels)&&issue.labels.every(item=>typeof item?.name==='string')?issue.labels.map(item=>item.name.toLowerCase()).filter(name=>name.startsWith('channel:')):null
async function currentChannel(read,base,project,channel){
  if(project.sourceChannelConflict)throw Object.assign(Error('运营讨论存在频道标签冲突'),{status:409})
  const issues=[]
  for(let page=1;page<=10;page++){
    const result=await read({},base+'/issues?state=open&sort=created&direction=desc&per_page=100&page='+page)
    if(!Array.isArray(result?.data)||result.data.length>100)throw Error('讨论快照无效')
    if(result.data.some(issue=>issue?.number===project.config.updates&&labelsOf(issue)?.length))throw Object.assign(Error('运营讨论存在频道标签冲突'),{status:409})
    const candidates=result.data.filter(issue=>issue?.number!==project.config.updates)
    if(candidates.some(issue=>issue?.pull_request==null&&(typeof issue?.html_url!=='string'||issue.html_url.toLowerCase()!==('https://github.com'+base.replace(/^\/repos/,'')+'/issues/'+issue.number).toLowerCase())))throw Error('讨论来源无效')
    issues.push(...candidates)
    if(!next.test(result.link||''))return selectChannelIssues(project,issues).find(item=>item.label===channel)?.issue??null
    if(!result.data.length)throw Error('讨论快照不完整')
  }
  throw Object.assign(Error('讨论快照不完整'),{status:409})
}
const sameSource=(a,b)=>a.branch===b.branch&&a.headSha===b.headSha&&a.fileSha===b.fileSha&&a.sourceIssue.id===b.sourceIssue.id
/** Create as the OAuth user; channel creation is admin-only and verified after the single POST. */
export default {async fetch(request){
  const context=await writeContext(request,{dynamicInstallation:true})
  if(context.error)return context.error
  const {body,token,repository}=context,{owner,repo,channel}=body
  if(typeof body.title!=='string'||!body.title.trim()||body.title.length>256||typeof body.body!=='string'||body.body.length>20000)
    return json({error:'标题须为 1–256 字，正文不超过 20000 字'},400)
  if(channel!==undefined&&(typeof channel!=='string'||!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(channel)||body.title.trim()!==channel.slice(8)||!body.body.trim()))
    return json({error:'频道名称或说明无效，尚未创建讨论'},400)
  const base=repoPath(owner,repo),read=(_access,path,missing=false)=>repoFetch(fetch,token,path,{},missing)
  let project
  try{
    if(channel&&repository?.permissions?.admin!==true)return json({error:'仅管理员可新建频道'},403)
    const args={owner,repo,token,fetcher:fetch}
    const actor=channel?await inspectActor(args):null
    if(actor&&(!actor.userPermissions.admin||actor.appPermissions.issues!=='write'||actor.repositoryId!==repository.id))
      return json({error:'管理员或 App 写入权限未确认'},403)
    const metadata=(await read({},base)).data
    if(metadata?.id!==repository.id)return json({error:'项目身份已变化'},409)
    project=await requireProjectReady({},owner,repo,{read,metadata})
    if(channel){
      if(body.actorId!==actor.user.id||body.branch!==project.branch||body.expectedHeadSha!==project.headSha||body.expectedFileSha!==project.fileSha)return json({error:'账号或频道设置已变化，请重新读取',state:'stale_preview',outcomeUnknown:false},409)
      if(!project.namespaces.channel?.includes(channel))return json({error:'频道未在生效设置中'},422)
      const label=await read({},base+'/labels/'+encodeURIComponent(channel),true)
      if(!label||label.data?.name!==channel)return json({error:'频道标签尚未确认，请先同步设置'},409)
      const active=await currentChannel(read,base,project,channel)
      if(active)return json({error:'此频道已有进行中的讨论，请打开原频道',state:'channel_already_active',path:'/'+owner+'/'+repo+'/issues/'+active.number},409)
      const verified=await inspectActor(args)
      if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||!verified.userPermissions.admin||verified.appPermissions.issues!=='write')
        return json({error:'频道创建权限已变化'},403)
      const latest=await requireProjectReady({},owner,repo,{read})
      if(!sameSource(project,latest))return json({error:'频道设置已变化，请重新读取'},409)
      const exact=await read({},base+'/labels/'+encodeURIComponent(channel),true)
      if(exact?.data?.name!==channel)return json({error:'频道标签已变化'},409)
      const winner=await currentChannel(read,base,latest,channel)
      if(winner)return json({error:'此频道已有进行中的讨论，请打开原频道',state:'channel_already_active',path:'/'+owner+'/'+repo+'/issues/'+winner.number},409)
      const finalActor=await inspectActor(args)
      if(finalActor.user.id!==actor.user.id||finalActor.repositoryId!==actor.repositoryId||finalActor.installationId!==actor.installationId||finalActor.userPermissions.admin!==true||finalActor.appPermissions.issues!=='write')return json({error:'频道创建权限已变化'},403)
    }
  }catch(error){return json({error:error.message||'项目状态核验失败',state:error.state||'preflight_failed',outcomeUnknown:false},[400,401,403,404,409,422,429,502,503].includes(error.status)?error.status:502)}
  try{
    const response=await github(base+'/issues',token,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:body.title.trim(),body:body.body,...(channel?{labels:[channel]}:{})})})
    if(response.status!==201)return githubError(response)
    const issue=await response.json()
    if(!safeIssue(issue,owner,repo)||typeof issue.title!=='string')throw Error('创建回执无效')
    let classification
    if(channel){
      classification={label:channel,state:'unconfirmed'}
      const tags=labelsOf(issue)
      if(tags&&!(tags.length===1&&tags[0]===channel))classification.state='not_associated'
      else if(tags)try{
        const latest=await requireProjectReady({},owner,repo,{read})
        const returned=await read({},base+'/issues/'+issue.number)
        const row=returned.data,actual=labelsOf(row)
        if(safeIssue(row,owner,repo)&&row.id===issue.id&&row.number===issue.number&&actual?.length===1&&actual[0]===channel&&sameSource(project,latest)){
          const active=await currentChannel(read,base,latest,channel)
          if(active?.number===issue.number)classification.state='associated'
        }
      }catch{/* Preserve the confirmed Issue receipt even when channel readback fails. */}
    }
    return json({issue:{number:issue.number,title:issue.title,html_url:issue.html_url},...(classification?{channel:classification}:{})},201)
  }catch{return json({error:'创建讨论结果尚未确认，请先核查目标项目，避免重复提交'},502)}
}}
