import {paramsFor,publicAccessFor,pathFor,readRepo,readText,teamFromVenture,reply,issueError} from './_repo-home-access.mjs'
import {readProjectState,validVentureBranch} from './_venture-source.mjs'
/** Public project identity/README are independent of Venture initialization. */
export default {async fetch(request){
  if(request.method!=='GET')return reply({error:'Method not allowed'},405)
  try{
    const {owner,repo,branch:requested}=paramsFor(request)
    const access=await publicAccessFor(owner,repo,['contents','issues']),base=pathFor(owner,repo)
    const {data:info}=await readRepo(access,base)
    if(info?.private!==false||info.full_name?.toLowerCase()!==(owner+'/'+repo).toLowerCase()||!validVentureBranch(info.default_branch))
      return reply({error:'公开仓库元数据无法核验'},404)
    const branch=new URL(request.url).searchParams.has('branch')?requested:info.default_branch
    const readmePromise=(async()=>{
      try{
        const selected=await readRepo(access,base+'/branches/'+encodeURIComponent(branch))
        if(selected.data?.name!==branch)throw Error('展示分支无法核验')
        const item=await readText(access,base+'/readme?ref='+encodeURIComponent(branch),{completeUtf8:true})
        return item?{state:'ready',content:item.text,path:item.path}:{state:'missing'}
      }catch(error){return {state:'error',error:error.message}}
    })()
    const sourcePromise=readProjectState(access,owner,repo,{metadata:info}).catch(error=>({state:'error',branch:info.default_branch,error:error.message}))
    const [readme,source]=await Promise.all([readmePromise,sourcePromise])
    const venture={state:source.state,branch:source.branch,headSha:source.headSha,fileSha:source.fileSha,
      ...(source.state==='ready'?{cover:source.config.cover,description:source.config.description,updates:source.config.updates}:{}),error:source.error}
    return reply({repository:{full_name:info.full_name,name:info.name,description:source.state==='ready'?info.description:null,html_url:info.html_url,default_branch:info.default_branch},
      branch,readme,venture,team:teamFromVenture(source)},200,access)
  }catch(error){return issueError(error)}
}}
