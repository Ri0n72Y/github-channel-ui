import {writeRequestBody,github,json} from './_issue-interaction.mjs'
import {readSession} from './_oauth.mjs'
import {requirePersonalInstallation,personalInstallationRejection,isGitHubRateLimited,rateLimitHeaders} from './_installation-probe.mjs'
import {creationPath,validCreationActor,validDescription,parseCreationReceipt} from '../../repository-create/src/domain.mjs'
function rejected(error,status,state='rejected',hints={}){const response=json({error,state,outcomeUnknown:false},status);for(const [key,value] of Object.entries(hints))response.headers.set(key,value);return response}
function unknown(){return json({error:'仓库创建结果尚未确认，请先在 GitHub 核查目标仓库。',state:'unknown',outcomeUnknown:true},502)}
/** Only a user OAuth token, for the authenticated personal account. */
export async function createPersonalRepository(request){
  const parsed=await writeRequestBody(request)
  if(parsed.error){
    const body=await parsed.error.json()
    return rejected(body.error,parsed.error.status,parsed.error.status===503?'preflight_failed':'rejected')
  }
  const {body}=parsed
  if(new URL(request.url).search||!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).some(key=>!['actorId','expectedLogin','name','description','confirmed'].includes(key))||
      !validCreationActor({id:body.actorId,login:body.expectedLogin})||
      !creationPath(body.expectedLogin,body.name)||!validDescription(body.description)||body.confirmed!==true)
    return rejected('仓库创建参数无效',400)
  let session
  try{session=readSession(request)}catch{return rejected('GitHub 登录尚未配置',503,'preflight_failed')}
  if(!session)return rejected('请先登录 GitHub',401)
  let user
  try{
    const response=await github('/user',session.token,{redirect:'manual'})
    if(response.status===401)return rejected('GitHub 授权已失效，请重新登录',401)
    if(await isGitHubRateLimited(response))return rejected('GitHub API 已限流',429,'rate_limited',rateLimitHeaders(response))
    if(response.status===403)return rejected('GitHub 拒绝账号核验',403)
    if(!response.ok)return rejected('GitHub 账号核验失败',502,'preflight_failed')
    user=await response.json()
  }catch{return rejected('GitHub 账号核验失败',502,'preflight_failed')}
  if(!validCreationActor(user)||user.type!=='User'||user.id!==body.actorId||
    user.login.toLowerCase()!==body.expectedLogin.toLowerCase())
    return rejected('当前 GitHub 账号已变化或无法确认，请重新核验',403,'actor_changed')
  try{await requirePersonalInstallation({token:session.token,actor:user})}
  catch(error){return personalInstallationRejection(error)}
  return createVerifiedPersonalRepository(user,session.token,body)
}
/** Server-only primitive; caller must first verify current actor and installation. */
export async function createVerifiedPersonalRepository(user,token,body,request=github){
  try{
    const response=await request('/user/repos',token,{method:'POST',redirect:'manual',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:body.name,description:body.description,private:false,auto_init:true,has_issues:true})})
    if(response.status===401)return rejected('GitHub 授权已失效，请重新登录',401)
    if(await isGitHubRateLimited(response))return rejected('GitHub API 已限流',429,'rate_limited',rateLimitHeaders(response))
    if(response.status===403)return rejected('当前账号暂不能创建仓库，请检查 GitHub App 授权或账号创建限制。',403)
    if(response.status===422){
      let detail=null
      try{detail=await response.json()}catch{}
      const duplicate=Array.isArray(detail?.errors)&&detail.errors.some(item=>item?.field==='name'&&
        (item.code==='already_exists'||item.message==='name already exists on this account'))
      return rejected(duplicate?'该名称已被使用':'GitHub 拒绝了仓库名称、简介或创建策略，请检查后再试',422,duplicate?'name_conflict':'validation')
    }
    if(response.status!==201)return unknown()
    const receipt=parseCreationReceipt(await response.json(),user,body.name)
    if(!receipt)return unknown()
    return json({state:'created',repository:receipt},201)
  }catch{return unknown()}
}
