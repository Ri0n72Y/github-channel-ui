import {paramsFor,publicAccessFor,reply,issueError} from './_repo-home-access.mjs'
import {requireProjectReady,readVentureUpdates} from './_venture-source.mjs'
import {createVentureConfigHandler} from '../../repo-config/server/_venture-config.mjs'
const publisher=createVentureConfigHandler({publication:true})
/** Only the configured, locked Issue comments are Venture updates. */
export default {async fetch(request){
  if(request.method==='POST')return publisher.fetch(request)
  if(request.method!=='GET')return reply({error:'Method not allowed'},405)
  try{
    const {owner,repo,page}=paramsFor(request,true),query=new URL(request.url).searchParams
    if(page!==1||query.has('labels')||query.has('branch'))return reply({error:'运营动态不接受任意 Issue/Label/分支或分页目标'},400)
    const access=await publicAccessFor(owner,repo,['contents','issues'],request)
    const source=await requireProjectReady(access,owner,repo)
    const updates=await readVentureUpdates(access,owner,repo,source,{reuseVerifiedIssue:true})
    return reply({...updates,branch:source.branch,headSha:source.headSha,fileSha:source.fileSha,page:1,hasMore:false},200,access)
  }catch(error){return issueError(error)}
}}
