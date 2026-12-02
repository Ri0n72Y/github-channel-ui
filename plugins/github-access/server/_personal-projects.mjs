import { oauthConfig, oauthHeaders, readSession } from './_oauth.mjs'
import { readPersonalActor, ProbeError, isGitHubRateLimited, rateLimitHeaders } from './_installation-probe.mjs'
import { personalRepositoryEvidence, personalRepositoryPage, personalPublicProject } from './_personal-repositories.mjs'

function reply(body,status=200,extra={}){
  const headers=oauthHeaders()
  for(const [k,v] of Object.entries(extra))headers.set(k,v)
  return Response.json(body,{status,headers})
}
function reject(message,status,state='rejected',headers={}){
  throw Object.assign(new ProbeError(message,status,state),{rateLimitHeaders:headers})
}
export function createPersonalProjectsHandler({fetcher=(...args)=>fetch(...args)}={}){
  async function get(path,token){
    const response=await fetcher('https://api.github.com'+path,{redirect:'manual',signal:AbortSignal.timeout(10000),
      headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'LabourChain-PersonalProjects',Authorization:'Bearer '+token}})
    if(await isGitHubRateLimited(response))reject('GitHub 请求受限，请稍后重试',429,'rate_limited',rateLimitHeaders(response))
    if(response.status!==200){
      if([401,403,404].includes(response.status))reject('个人项目授权已无法确认，请重新核验',response.status,'account_installation_unknown')
      reject('暂时无法读取个人项目',502,'read_failed')
    }
    let data;try{data=await response.json()}catch{reject('项目列表响应无效',502,'read_failed')}
    return {data}
  }
  return Object.freeze({async fetch(request){
    try{
      const url=new URL(request.url),p=url.searchParams
      if(request.method!=='GET')reject('Method not allowed',405)
      if(p.get('view')!=='personal_projects'||[...new Set(p.keys())].some(k=>!['view','actorId','page'].includes(k)||p.getAll(k).length!==1)||
        !/^[1-9]\d*$/.test(p.get('actorId')||'')||!Number.isSafeInteger(Number(p.get('actorId')))||!(/^[1-5]$/.test(p.get('page')||'')))
        reject('个人项目请求参数无效',400)
      let config;try{config=oauthConfig(request)}catch{reject('GitHub 登录尚未配置',503,'read_failed')}
      const origin=request.headers.get('origin'),referer=request.headers.get('referer')
      let refOrigin;try{if(referer!==null)refOrigin=new URL(referer).origin}catch{reject('请求来源无效',403)}
      if(url.origin!==config.origin||request.headers.get('sec-fetch-site')==='cross-site'||origin!==null&&origin!==config.origin||
        referer!==null&&refOrigin!==config.origin)reject('请求来源无效',403)
      const session=readSession(request)
      if(!session?.token)reject('请先登录 GitHub',401,'unauthenticated')
      const actor=await readPersonalActor(session.token,fetcher)
      if(actor.id!==Number(p.get('actorId')))reject('当前 GitHub 账号已变化，请重新核验',403,'actor_changed')
      const {installation}=await personalRepositoryEvidence(actor,fetcher)
      const page=Number(p.get('page')),data=await personalRepositoryPage(get,installation.id,session.token,page)
      const items=[...new Map(data.repositories.map(item=>personalPublicProject(item,actor)).filter(Boolean).map(item=>[item.id,item])).values()]
      return reply({state:'personal_projects',actorId:actor.id,items,page,hasNext:page<5&&page*100<data.total_count,windowExhausted:page===5&&page*100<data.total_count})
    }catch(error){
      const status=error instanceof ProbeError&&Number.isInteger(error.status)?error.status:502
      return reply({state:error instanceof ProbeError?error.state||'read_failed':'read_failed',error:error instanceof ProbeError?error.message:'暂时无法读取个人项目'},status,error.rateLimitHeaders||{})
    }
  }})
}
