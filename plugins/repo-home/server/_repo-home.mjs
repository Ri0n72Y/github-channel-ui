import {paramsFor,publicAccessFor,pathFor,readRepo,readText,teamFromVenture,reply,issueError,readFailureDetails} from './_repo-home-access.mjs'
import {projectReadView,projectReadEvidence} from './_project-read-evidence.mjs'
import {readProjectState,requireProjectReady,validVentureBranch,readBranchHead} from './_venture-source.mjs'
import {ventureImages,VENTURE_FILE} from '../src/venture-domain.mjs'
import {readHomeActivity,homeBanner,checkedBlob} from './_home-activity.mjs'
/** Public project identity/README are independent of Venture initialization. */
export default {async fetch(request){
  if(request.method!=='GET')return reply({error:'Method not allowed'},405)
  try{
    const {owner,repo,branch:requested}=paramsFor(request)
    const view=projectReadView(request,'repo-home',['readiness','members'],['owner','repo'])
    const access=await publicAccessFor(owner,repo,['contents','issues'],request),base=pathFor(owner,repo)
    const {data:info}=await readRepo(access,base)
    if(info?.private!==false||info.full_name?.toLowerCase()!==(owner+'/'+repo).toLowerCase()||!validVentureBranch(info.default_branch))
      return reply({error:'公开仓库元数据无法核验'},404)
    if(view){
      const source=await requireProjectReady(access,owner,repo,{metadata:info})
      const readiness=projectReadEvidence(access,owner,repo,source)
      return reply(view==='members'?{readiness,team:teamFromVenture(source)}:{readiness},200,access)
    }
    const branch=new URL(request.url).searchParams.has('branch')?requested:info.default_branch
    // Reuse the actual default-branch response within this request only.
    const defaultPath=base+'/branches/'+encodeURIComponent(info.default_branch)
    let defaultRead,limited,ventureData
    const read=(currentAccess,path,missing=false)=>{
      // Both public branches use this request's same read credential. Stop only not-yet-started reads.
      if(limited)return Promise.reject(limited)
      const pending=path===defaultPath&&!missing?(defaultRead??=readRepo(currentAccess,path)):readRepo(currentAccess,path,missing)
      return pending.then(result=>{
        if(path.startsWith(base+'/contents/'+VENTURE_FILE+'?ref='))ventureData=result?.data
        return result
      }).catch(error=>{if(error?.status===429)limited??=error;throw error})
    }
    let defaultReadmeData,configuration
    const readmePromise=(async()=>{
      try{
        const head=await readBranchHead(access,base,branch,read)
        if(head===null)return {state:'branch_missing',status:404}
        const item=await readText(access,base+'/readme?ref='+encodeURIComponent(branch===info.default_branch?head:branch),{completeUtf8:true,read:async(...args)=>{
          const value=await read(...args)
          if(branch===info.default_branch)defaultReadmeData=value?.data
          return value
        }})
        return item?{state:'ready',content:item.text,path:item.path}:{state:'missing'}
      }catch(error){return {state:'error',...readFailureDetails(error)}}
    })()
    const sourcePromise=readProjectState(access,owner,repo,{metadata:info,read,onSource:value=>{configuration=value}}).catch(error=>({state:'error',branch:info.default_branch,headSha:configuration?.headSha,fileSha:configuration?.fileSha,...readFailureDetails(error)}))
    const [readme,source]=await Promise.all([readmePromise,sourcePromise])
    const branchData=await defaultRead?.then(value=>value.data,()=>null)
    const projection=await readHomeActivity({access,base,info,branchData,defaultReadmeData,read,limited})
    const effectiveBanner=homeBanner(configuration,projection,ventureData)
    const venture={state:source.state,branch:source.branch,headSha:source.headSha===undefined?projection.identity?.headSha:source.headSha,fileSha:source.fileSha,
      ...(source.state==='ready'?{version:source.config.version,...ventureImages(source.config),displayName:source.config['display-name'],description:source.config.description,updates:source.config.updates}:{}),error:source.error,status:source.status,retryAfter:source.retryAfter,rateLimitReset:source.rateLimitReset}
    const identity=projection.identity
    const profile=identity&&configuration&&['ready','profile_only'].includes(configuration.state)&&configuration.branch===identity.branch&&configuration.headSha===identity.headSha&&configuration.fileSha===source.fileSha&&projection.ventureEntry&&['100644','100755'].includes(projection.ventureEntry.mode)&&checkedBlob(ventureData,projection.ventureEntry,VENTURE_FILE)===configuration.configText?
      {...identity,fileSha:configuration.fileSha,version:configuration.config.version,displayName:configuration.config['display-name'],description:configuration.config.description,...ventureImages(configuration.config)}:undefined
    return reply({...(profile?{profile}:{}),repository:{id:info.id,full_name:info.full_name,name:info.name,description:typeof info.description==='string'?info.description:null,html_url:info.html_url,default_branch:info.default_branch},
      branch,readme,venture,team:teamFromVenture(source),activity:projection.activity,effectiveBanner},200,access)
  }catch(error){return issueError(error)}
}}
