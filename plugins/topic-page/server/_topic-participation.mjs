import { createHash } from 'node:crypto'
import { oauthConfig, readSession, seal, unseal, oauthHeaders } from '../../github-access/server/_oauth.mjs'
import { writeRequestBody } from '../../github-access/server/_issue-interaction.mjs'
import { inspectPersonalInstallation, inspectInstallation, readPersonalActor, resolveInstalledRepository, ProbeError, isGitHubRateLimited, rateLimitHeaders } from '../../github-access/server/_installation-probe.mjs'
import { readParticipationSource } from './_topic-source.mjs'
import { validTopicRepository } from '../src/domain.mjs'

const TTL=10*60*1000
const validId=n=>Number.isSafeInteger(n)&&n>0
const topicName=n=>typeof n==='string'&&/^[a-z0-9-]{1,50}$/.test(n)
const full=(owner,repo)=>(owner+'/'+repo).toLowerCase()
const repoPath=(owner,repo)=>'/repos/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo)
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fingerprint=token=>hash(['topic-participation',token])
const same=(a,b)=>hash(a)===hash(b)
const ordered=names=>[...names].sort()
function reply(body,status=200,extra={}){
  const headers=oauthHeaders();for(const [key,value] of Object.entries(extra))headers.set(key,value)
  return Response.json(body,{status,headers})
}
class Denied extends Error{
  constructor(message,status=403,state='rejected',headers={},actionUrl){super(message);this.status=status;this.state=state;this.headers=headers;this.actionUrl=actionUrl}
}
const deny=(...args)=>{throw new Denied(...args)}
function parseTopics(value,response){
  const names=value?.names
  if(!Array.isArray(names)||names.length>20||names.some(n=>!topicName(n))||
    new Set(names).size!==names.length||/rel="next"/i.test(response.headers.get('link')||''))
    deny('无法确认完整项目主题，请重新核查',502,'topics_unverified')
  return names
}
function ownedPublic(item,actor,owner,repo,id){
  return validId(item?.id)&&(!id||item.id===id)&&item.private===false&&
    item.owner?.type==='User'&&item.owner.id===actor.id&&item.owner.login?.toLowerCase()===actor.login.toLowerCase()&&
    validTopicRepository(owner,repo)&&owner.toLowerCase()===actor.login.toLowerCase()&&
    item.full_name?.toLowerCase()===full(owner,repo)
}
function identity(item,actor,owner,repo,id){
  return ownedPublic(item,actor,owner,repo,id)&&item.archived===false&&item.disabled!==true&&item.permissions?.admin===true
}
function project(item){
  return {id:item.id,owner:item.owner.login,repo:item.name,full_name:item.full_name,html_url:'https://github.com/'+item.full_name}
}
function sourceStamp(s){
  return {id:s.repository.id,name:s.repository.full_name.toLowerCase(),branch:s.defaultBranch,head:s.headSha,
    config:s.configSha,topic:s.config.topic,whitelist:s.config.whitelist,allowed:hash(ordered(s.allowedRepositories))}
}
function registered(s,target){return !s.config.whitelist||s.allowedRepositories.includes(target.full_name.toLowerCase())}
function receipt(s,target,state,names){
  return {state,sourceId:s.repository.id,topic:s.config.topic,target,registered:registered(s,target),names}
}
function strictQuery(params,keys){
  for(const k of new Set(params.keys()))if(!keys.includes(k)||params.getAll(k).length!==1)deny('参与请求参数无效',400)
}
const sourceFields=['owner','repo','actorId']
const targetFields=['targetOwner','targetRepo','targetId']
export function createTopicParticipationEndpoint({fetcher=fetch,store,clock=Date.now}={}){
  async function gh(path,token,init={}){
    return fetcher('https://api.github.com'+path,{...init,redirect:'manual',signal:AbortSignal.timeout(10000),
      headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'LabourChain-TopicParticipation',
        ...(token?{Authorization:'Bearer '+token}:{}),...init.headers}})
  }
  async function failure(response){
    if(await isGitHubRateLimited(response))return new Denied('GitHub 请求受限，请稍后重试',429,'rate_limited',rateLimitHeaders(response))
    return new Denied('无法确认 GitHub 仓库权限或主题', [401,403,404,422].includes(response.status)?response.status:502)
  }
  async function get(path,token){
    const response=await gh(path,token)
    if(response.status!==200)throw await failure(response)
    let data;try{data=await response.json()}catch{deny('GitHub 响应无效',502)}
    return {data,response}
  }
  async function personal(actor){
    const result=await inspectPersonalInstallation({actor,fetcher,includeEvidence:true})
    if(result.state!=='installed'){
      const state=result.state==='not_installed'?'account_installation_required':result.state==='suspended'?'account_installation_suspended':'account_installation_unknown'
      deny('请重新核验个人 APP 安装状态',result.status||403,state,result.retryAfter?{'Retry-After':result.retryAfter}:{})
    }
    const installation=result.installation
    // Verify actual installation grant, never infer it from user repository permissions.
    if(!validId(installation?.id))deny('安装身份无法确认',502)
    let details=installation
    if(!details.permissions){
      details=(await get('/app/installations/'+installation.id,result.jwt)).data
      if(details.id!==installation.id||details.account?.id!==actor.id||details.account?.type!=='User'||
        details.account?.login?.toLowerCase()!==actor.login.toLowerCase()||details.suspended_at!==null)
        deny('安装身份无法确认',502)
    }
    if(details.permissions?.administration!=='write')deny('当前暂不支持为项目添加主题，请联系平台管理者',403,'administration_required')
    return installation.id
  }
  async function pageList(installation,token,page){
    const {data}=await get('/user/installations/'+installation+'/repositories?per_page=100&page='+page,token)
    if(!Number.isSafeInteger(data?.total_count)||data.total_count<0||!Array.isArray(data.repositories)||
      data.repositories.length>100||data.repositories.length>data.total_count||
      (data.repositories.length<100&&page*100<data.total_count))
      deny('项目列表响应不完整',502)
    return data
  }
  async function target(actor,token,installation,p,source){
    const path=repoPath(p.targetOwner,p.targetRepo)
    const {data}=await get(path,token)
    if(!identity(data,actor,p.targetOwner,p.targetRepo,p.targetId)||data.name?.toLowerCase()!==p.targetRepo.toLowerCase()||
      data.id===source.repository.id||data.full_name.toLowerCase()===source.repository.full_name.toLowerCase())
      deny('请选择你拥有且可管理的公开项目',403,'target_ineligible')
    let resolved
    try{resolved=await resolveInstalledRepository({owner:p.targetOwner,repo:p.targetRepo,fetcher})}
    catch(error){
      if(error instanceof ProbeError&&error.state==='repo_access_required'){
        const access=await inspectInstallation({owner:p.targetOwner,repo:p.targetRepo,fetcher})
        const expected='https://github.com/settings/installations/'+installation
        if(access.state==='needs_repository_authorization'&&(access.action_url===expected||access.action_url===expected+'/'))
          deny('当前项目尚未授权访问',403,'target_authorization_required',{},expected)
      }
      throw error
    }
    if(resolved.repositoryId!==data.id||resolved.installationId!==installation)
      deny('项目授权已变化',403,'target_ineligible')
    let visible=false
    for(let page=1;page<=5;page++){
      const list=await pageList(installation,token,page)
      if(list.repositories.some(item=>identity(item,actor,p.targetOwner,p.targetRepo,p.targetId))){visible=true;break}
      if(page*100>=list.total_count)break
    }
    if(!visible)deny('无法确认此项目在当前授权范围内',403,'target_ineligible')
    return project(data)
  }
  async function readTopics(path,token){const {data,response}=await get(path+'/topics?per_page=100&page=1',token);return parseTopics(data,response)}
  async function fresh(p){
    const s=await readParticipationSource(p.owner,p.repo,fetcher)
    if(!s.config||!topicName(s.config.topic)||!validId(s.repository.id))deny('活动参与条件无法确认',409,'source_changed')
    return s
  }
  return Object.freeze({async fetch(request){
    let issued=false
    try{
      const url=new URL(request.url),params=url.searchParams
      let config;try{config=oauthConfig()}catch{deny('GitHub 登录尚未配置',503)}
      if(params.has('__lc_route')&&params.get('__lc_route')!=='topic-projects')deny('参与请求路由无效',400)
      if(url.origin!==config.origin||request.headers.get('sec-fetch-site')==='cross-site')deny('来源校验失败',403)
      let p,view
      if(request.method==='GET'){
        view=params.get('view')
        if(!['participation_candidates','participation_preview','participation_check'].includes(view))deny('参与请求参数无效',400)
        strictQuery(params,['view','__lc_route',...sourceFields,...(view==='participation_candidates'?['page']:targetFields),...(view==='participation_check'?['sourceId','expectedTopic']:[])])
        p=Object.fromEntries(params)
        if(!/^[1-9]\d*$/.test(p.actorId||'')||view!=='participation_candidates'&&!/^[1-9]\d*$/.test(p.targetId||''))deny('参与身份参数无效',400)
        p.actorId=Number(p.actorId);p.targetId=Number(p.targetId)
      }else if(request.method==='POST'){
        strictQuery(params,['__lc_route'])
        const copy=request.clone()
        const parsed=await writeRequestBody(request)
        if(parsed.error){void copy.body?.cancel();const detail=await parsed.error.json();return reply({...detail,state:'rejected',outcomeUnknown:false},parsed.error.status)}
        // JSON.parse alone silently accepts duplicate object keys.
        const tokens=(await copy.text()).match(/"(?:[^"\\]|\\.)*"|[{}:,]/gs)||[]
        const keys=tokens.flatMap((v,i)=>v.startsWith('"')&&tokens[i+1]===':'?[JSON.parse(v)]:[])
        if(new Set(keys).size!==keys.length)deny('参与请求字段重复',400)
        p=parsed.body;view='join_topic'
        if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['action',...sourceFields,...targetFields,'proof','confirmed'].includes(k))||
          p.action!=='join_topic'||p.confirmed!==true||typeof p.proof!=='string'||p.proof.length>10000)deny('请明确确认参与',400)
      }else return reply({error:'Method not allowed',outcomeUnknown:false},405)
      if(!validTopicRepository(p.owner,p.repo)||!validId(p.actorId)||
        view!=='participation_candidates'&&(!validTopicRepository(p.targetOwner,p.targetRepo)||!validId(p.targetId)))deny('参与请求参数无效',400)
      const referer=request.headers.get('referer')
      if(referer){
        const ref=new URL(referer)
        if(ref.origin!==config.origin||ref.pathname.replace(/\/$/,'').toLowerCase()!==('/topic/'+p.owner+'/'+p.repo).toLowerCase())deny('活动页面已变化',403)
      }
      const session=readSession(request)
      if(!session?.token)deny('请先登录 GitHub',401,'unauthenticated')
      const token=session.token
      const actor=await readPersonalActor(token,fetcher)
      if(actor.id!==p.actorId)deny('当前 GitHub 账号已变化，请重新核验',403,'actor_changed')
      if(view==='participation_check'){
        const s=await fresh(p)
        if(Number(p.sourceId)!==s.repository.id||p.expectedTopic!==s.config.topic)deny('原活动主题已变化，请在 GitHub 核查',409,'source_changed')
        const path=repoPath(p.targetOwner,p.targetRepo)
        // Current UAT proves the actor; public-only evidence survives installation removal.
        const {data}=await get(path)
        if(!ownedPublic(data,actor,p.targetOwner,p.targetRepo,p.targetId)||data.id===s.repository.id||
          data.name?.toLowerCase()!==p.targetRepo.toLowerCase())deny('无法确认原项目身份',403,'target_ineligible')
        const names=await readTopics(path)
        return reply(receipt(s,project(data),names.includes(s.config.topic)?'already_associated':'not_found',names))
      }
      const installation=await personal(actor)
      if(view==='participation_candidates'){
        if(p.page!==undefined&&!/^[1-5]$/.test(p.page))deny('项目分页超出范围',400)
        const page=Number(p.page||1)
        if(!Number.isInteger(page)||page<1||page>5)deny('项目分页超出范围',400)
        // Cached public source is display evidence only; preview and POST use fresh source.
        const s=await store.snapshot(p.owner,p.repo)
        if(!s.config||!validId(s.repository.id)||!store.isCurrent(p.owner,p.repo,s))deny('活动参与条件无法确认',409,'source_changed')
        const list=await pageList(installation,token,page)
        const items=[...new Map(list.repositories.filter(item=>identity(item,actor,item?.owner?.login,item?.name)&&
          item.id!==s.repository.id&&item.full_name.toLowerCase()!==s.repository.full_name.toLowerCase()).map(item=>[item.id,project(item)])).values()]
        return reply({state:'candidates',items,page,hasNext:page<5&&page*100<list.total_count,windowExhausted:page===5&&page*100<list.total_count})
      }
      let proof
      if(view==='join_topic'){
        proof=unseal(p.proof,'topic-participation',config.key)
        if(!proof||proof.exp<=clock()||proof.actor!==actor.id||proof.session!==fingerprint(token)||
          proof.source?.name!==full(p.owner,p.repo)||proof.target?.id!==p.targetId||proof.target?.name!==full(p.targetOwner,p.targetRepo))
          deny('确认已过期或不匹配，请重新选择',403,'invalid_proof')
      }
      const s=await fresh(p),stamp=sourceStamp(s)
      if(proof&&!same(proof.source,stamp))deny('活动信息已更新，请重新确认',409,'source_changed')
      const chosen=await target(actor,token,installation,p,s),path=repoPath(chosen.owner,chosen.repo)
      const names=await readTopics(path,token)
      if(names.includes(s.config.topic))return reply(receipt(s,chosen,'already_associated',names))
      if(!registered(s,chosen))deny('此活动仅收录已登记项目，请联系活动管理者',403,'not_registered')
      if(names.length>=20)deny('项目已有20个主题，无法添加',409,'topic_limit')
      if(view==='participation_preview'){
        return reply({...receipt(s,chosen,'ready',names),sourceHead:s.headSha,proof:seal({actor:actor.id,session:fingerprint(token),source:stamp,
          target:{id:chosen.id,name:chosen.full_name.toLowerCase()},topics:hash(ordered(names)),exp:clock()+TTL},'topic-participation',config.key)})
      }
      if(proof.topics!==hash(ordered(names)))deny('项目主题已变化，请重新核实并确认',409,'topics_changed')
      const expected=[...names,s.config.topic]
      issued=true
      const response=await gh(path+'/topics',token,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({names:expected})})
      if(response.status!==200){
        if([401,403,404,422,429].includes(response.status)){issued=false;throw await failure(response)}
        deny('参与结果待确认，请先核查原项目',502,'unknown')
      }
      const result=parseTopics(await response.json(),response)
      if(!expected.every(n=>result.includes(n)))deny('GitHub 返回的主题不完整，请核查',502,'unknown')
      const verified=(await get(path,token)).data
      if(!identity(verified,actor,chosen.owner,chosen.repo,chosen.id))deny('项目身份已变化，请核查',502,'unknown')
      const after=await readTopics(path,token)
      if(!expected.every(n=>after.includes(n)))deny('项目主题回读不一致，请核查',502,'unknown')
      store.invalidate(p.owner,p.repo)
      return reply(receipt(s,chosen,'associated',after))
    }catch(error){
      if(issued)return reply({state:'unknown',error:'参与结果待确认。请先核查项目主题，避免重复提交。',outcomeUnknown:true},502)
      const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:502
      return reply({state:error instanceof Denied||error instanceof ProbeError?error.state||'rejected':'rejected',
        error:error instanceof Denied?error.message:'暂时无法核实参与条件，请重试',outcomeUnknown:false,...(error instanceof Denied&&error.actionUrl?{actionUrl:error.actionUrl}:{})},status,error.headers||error.rateLimitHeaders||{})
    }
  }})
}
