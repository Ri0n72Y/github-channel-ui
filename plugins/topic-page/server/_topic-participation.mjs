import { createHash } from 'node:crypto'
import { oauthConfig, readSession, seal, unseal, oauthHeaders } from '../../github-access/server/_oauth.mjs'
import { writeRequestBody } from '../../github-access/server/_issue-interaction.mjs'
import { inspectInstallation, readPersonalActor, resolveInstalledRepository, ProbeError, isGitHubRateLimited, rateLimitHeaders } from '../../github-access/server/_installation-probe.mjs'
import { personalRepositoryEvidence, personalRepositoryPage, personalPublicProject } from '../../github-access/server/_personal-repositories.mjs'
import { readParticipationSource } from './_topic-source.mjs'
import { TopicFetchError,checkTopicQuota,recordTopicLimit } from './_topic.mjs'
import { validTopicRepository } from '../src/domain.mjs'
import { creationPath,validCreationActor,validDescription,parseCreationReceipt } from '../../repository-create/src/domain.mjs'
import { topicCreationPath, resourcePath } from '../../repo-issues/src/target.mjs'
import { createVerifiedPersonalRepository } from '../../github-access/server/_repository-create.mjs'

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
// Only known domain errors cross the wire. Never expose arbitrary upstream text.
function safeRejection(error){
  const known=error instanceof Denied||error instanceof ProbeError||error instanceof TopicFetchError
  const status=known&&Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:502
  let state='rejected',message='活动核验请求未完成，请稍后重试。'
  if(error instanceof Denied){
    state=error.state||'rejected';message=error.message
  }else if(error instanceof TopicFetchError){
    const part=({config:'活动配置',whitelist:'活动登记名单',repository:'活动仓库',readme:'活动说明'})[error.stage]||'活动来源'
    if(status===429){
      state='rate_limited'
      message=(error.message.startsWith('Raw CDN')?'Raw CDN':'GitHub API')+' 已限流，暂时无法读取'+part+'。'
    }else if(status===422)message=part+'无效或无法完整核验，请联系活动管理者检查。'
    else if(status===404||status===403)message='无法读取'+part+'，请联系活动管理者检查公开状态及配置。'
    else if(status===409)message=part+'已变化，请重新读取活动后确认。'
    else message=part+'读取失败，暂时无法核验。'
  }else if(error instanceof ProbeError){
    state=error.state||'rejected'
    if(status===429)message='GitHub 账号或安装核验已限流。'
    else if(status===401)message='GitHub 登录已失效，请重新登录。'
    else if(state==='account_installation_required')message='请先在个人 GitHub 账号安装 APP。'
    else if(state==='account_installation_suspended'||state==='installation_suspended')message='GitHub APP 安装已暂停。'
    else if(state==='actor_changed')message='当前 GitHub 账号已变化，请重新核验。'
    else if(state==='repo_access_required')message='当前项目尚未授权访问，请检查 APP 的仓库授权。'
    else if(state==='repository_unavailable')message='项目不存在或已不公开。'
    else if(status===403)message='GitHub 拒绝权限核验，请检查账号和 APP 授权。'
    else if(status===409)message='项目路径已变化，请核实当前 GitHub 地址。'
    else message='GitHub 账号、安装或项目权限暂时无法核验。'
  }
  const headers={}
  if(status===429&&known){
    const source=error.headers||error.rateLimitHeaders||{}
    for(const name of ['Retry-After','X-RateLimit-Reset']){
      const value=source[name]
      if(typeof value==='string'&&/^\d{1,12}$/.test(value))headers[name]=value
    }
  }
  return {status,body:{state,error:message,outcomeUnknown:false,
    ...(error instanceof Denied&&error.actionUrl?{actionUrl:error.actionUrl}:{})},headers}
}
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
const creationActions=['preview_create_topic','create_topic_repository','join_created_repository']
const creationFields=['expectedTopic','sourceId','sourceHead','expectedLogin','name','description']
export function createTopicParticipationEndpoint({fetcher=fetch,store,clock=Date.now}={}){
  const displayActors=new Map()
  async function displayActor(token){
    const key=fingerprint(token),active=displayActors.get(key)
    if(active)return active
    if(displayActors.size>=16)deny('暂时无法读取参与信息',503)
    const read=readPersonalActor(token,fetcher).finally(()=>displayActors.delete(key))
    displayActors.set(key,read)
    return read
  }
  async function gh(path,token,init={}){
    return fetcher('https://api.github.com'+path,{...init,redirect:'manual',signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000),
      headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'LabourChain-TopicParticipation',
        ...(token?{Authorization:'Bearer '+token}:{}),...init.headers}})
  }
  async function failure(response){
    if(await isGitHubRateLimited(response))return new Denied('GitHub 请求受限，请稍后重试',429,'rate_limited',rateLimitHeaders(response))
    return new Denied('无法确认 GitHub 仓库权限或主题', [401,403,404,422].includes(response.status)?response.status:502)
  }
  async function get(path,token,signal){
    checkTopicQuota(fetcher,token,'core','participation')
    const response=await gh(path,token,signal?{signal}:{})
    if(response.status!==200){
      if(await isGitHubRateLimited(response))throw new Denied('GitHub 请求受限，请稍后重试',429,'rate_limited',recordTopicLimit(response,{fetcher,token,resource:'core',stage:'participation'}))
      throw await failure(response)
    }
    let data;try{data=await response.json()}catch{deny('GitHub 响应无效',502)}
    return {data,response}
  }
  async function personal(actor,requireInteraction=false){
    const result=await personalRepositoryEvidence(actor,fetcher)
    const installation=result.installation
    // Verify actual installation grant, never infer it from user repository permissions.
    let details=installation
    if(!details.permissions){
      details=(await get('/app/installations/'+installation.id,result.jwt)).data
      if(details.id!==installation.id||details.account?.id!==actor.id||details.account?.type!=='User'||
        details.account?.login?.toLowerCase()!==actor.login.toLowerCase()||details.suspended_at!==null)
        deny('安装身份无法确认',502)
    }
    if(details.permissions?.administration!=='write')deny('当前暂不支持为项目添加主题，请联系平台管理者',403,'administration_required')
    if(requireInteraction){const missing=['issues','contents'].filter(key=>details.permissions?.[key]!=='write');if(missing.length)deny('开通项目互动需要现有 '+missing.map(key=>key==='issues'?'Issues:write':'Contents:write').join('、')+' 权限',403,'initialization_grant_required')}
    return installation.id
  }
  function pageList(installation,token,page){return personalRepositoryPage(get,installation,token,page)}
  // One complete, bounded personal Installation window supplies both the display
  // match and the write preflight. Never infer absence from a partial page or Search.
  async function scanBindings(actor,token,installation,s,signal){
    const source=s.repository,ids=new Set(),names=new Set(),matches=[],items=[]
    const unknown=()=>({match:'unconfirmed',items})
    let total
    for(let page=1;page<=5;page++){
      signal?.throwIfAborted()
      const list=await personalRepositoryPage((path,credential)=>get(path,credential,signal),installation,token,page)
      signal?.throwIfAborted()
      if(total===undefined)total=list.total_count
      if(total!==list.total_count||total>500)return unknown()
      for(const item of list.repositories){
        if(!validId(item?.id)||ids.has(item.id)||typeof item.private!=='boolean')return unknown()
        ids.add(item.id)
        if(item.private===true)continue
        if(!validId(item.owner?.id)||!['User','Organization'].includes(item.owner?.type)||
          typeof item.owner?.login!=='string'||!item.owner.login)return unknown()
        const sameLogin=item.owner.login.toLowerCase()===actor.login.toLowerCase()
        if(item.owner.id!==actor.id){if(sameLogin)return unknown();continue}
        if(item.owner.type!=='User'||!sameLogin||typeof item.disabled!=='boolean')return unknown()
        if(item.disabled)continue
        const target=personalPublicProject(item,actor)
        if(!target||item.html_url!==target.html_url)return unknown()
        const name=target.full_name.toLowerCase()
        if(names.has(name))return unknown()
        names.add(name)
        const sourceIdMatches=target.id===source.id,sourceNameMatches=name===source.full_name.toLowerCase()
        if(sourceIdMatches!==sourceNameMatches)return unknown()
        if(sourceIdMatches)continue
        items.push(item)
        if(!Array.isArray(item.topics)||item.topics.length>20||!item.topics.every(topicName)||
          new Set(item.topics).size!==item.topics.length)return unknown()
        if(item.topics.includes(s.config.topic)){
          if(!resourcePath(target.owner,target.repo))return unknown()
          matches.push({target:project(item),createdAt:item.created_at})
        }
      }
      if(page*100>=total){
        if(ids.size!==total)return unknown()
        // Legacy duplicate bindings remain untouched. Select the newest visible
        // repository by its GitHub creation time, with a stable ID tie-break.
        if(matches.length>1){
          if(matches.some(m=>typeof m.createdAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(m.createdAt)||!Number.isFinite(Date.parse(m.createdAt))))return unknown()
          matches.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.target.id-a.target.id)
        }
        return {match:matches.length?'unique':'none',target:matches[0]?.target,items}
      }
    }
    return unknown()
  }
  function requireUnbound(scan){
    if(scan.match==='none')return
    if(scan.match==='unique')deny('你已拥有参加此活动的项目，请打开我的项目。',409,'already_participating')
    deny('无法确认完整参赛项目，暂不能新增参与。',409,'participation_unconfirmed')
  }
  async function myProject(actor,token,p,signal){
    const snapshot=await store.snapshot(p.owner,p.repo,false,token),source=snapshot.repository
    if(snapshot.configState!=='ready'||!topicName(snapshot.config?.topic)||
      source.id!==Number(p.sourceId)||snapshot.headSha!==p.sourceHead||
      snapshot.config.topic!==p.expectedTopic||!store.isCurrent(p.owner,p.repo,snapshot))
      deny('活动信息已变化，请重新读取',409,'source_changed')
    signal.throwIfAborted()
    const {installation}=await personalRepositoryEvidence(actor,fetcher)
    const scan=await scanBindings(actor,token,installation.id,snapshot,signal)
    const current=store.isCurrent(p.owner,p.repo,snapshot)
    return reply({state:'my_project',actorId:actor.id,sourceId:source.id,sourceHead:snapshot.headSha,topic:snapshot.config.topic,
      match:current?scan.match:'unconfirmed',...(current&&scan.match==='unique'?{target:scan.target}:{})})
  }
  async function target(actor,token,installation,p,source){
    const path=repoPath(p.targetOwner,p.targetRepo)
    const {data}=await get(path,token)
    if(!identity(data,actor,p.targetOwner,p.targetRepo,p.targetId)||data.name?.toLowerCase()!==p.targetRepo.toLowerCase()||
      data.id===source.repository.id||data.full_name.toLowerCase()===source.repository.full_name.toLowerCase())
      deny('请选择你拥有且可管理的公开项目',403,'target_ineligible')
    let resolved
    try{resolved=await resolveInstalledRepository({owner:p.targetOwner,repo:p.targetRepo,fetcher,metadataToken:token})}
    catch(error){
      if(error instanceof ProbeError&&error.state==='repo_access_required'){
        const access=await inspectInstallation({owner:p.targetOwner,repo:p.targetRepo,fetcher,metadataToken:token})
        const expected='https://github.com/settings/installations/'+installation
        if(access.state==='needs_repository_authorization'&&(access.action_url===expected||access.action_url===expected+'/'))
          deny('当前项目尚未授权访问',403,'target_authorization_required',{},expected)
      }
      throw error
    }
    if(resolved.repositoryId!==data.id||resolved.installationId!==installation)
      deny('项目授权已变化',403,'target_ineligible')
    const scan=await scanBindings(actor,token,installation,source)
    if(!scan.items.some(item=>identity(item,actor,p.targetOwner,p.targetRepo,p.targetId)))deny('无法确认此项目在当前授权范围内',403,'target_ineligible')
    return {chosen:project(data),scan}
  }
  async function readTopics(path,token){const {data,response}=await get(path+'/topics?per_page=100&page=1',token);return parseTopics(data,response)}
  async function fresh(p,token){
    const s=await readParticipationSource(p.owner,p.repo,fetcher,token)
    if(!s.config||!topicName(s.config.topic)||!validId(s.repository.id))deny('活动参与条件无法确认',409,'source_changed')
    return s
  }
  async function associate(s,chosen,actor,token,proof,onIssue,onReject,observed,scan){
    const path=repoPath(chosen.owner,chosen.repo),names=observed??await readTopics(path,token)
    if(names.includes(s.config.topic))return reply(receipt(s,chosen,'already_associated',names))
    if(!registered(s,chosen))deny('此活动仅收录已登记项目，请联系活动管理者',403,'not_registered')
    if(names.length>=20)deny('项目已有20个主题，无法添加',409,'topic_limit')
    if(proof.topics!==hash(ordered(names)))deny('项目主题已变化，请重新核实并确认',409,'topics_changed')
    requireUnbound(scan)
      const expected=[...names,s.config.topic]
      onIssue()
      const response=await gh(path+'/topics',token,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({names:expected})})
      if(response.status!==200){
        if([401,403,404,422,429].includes(response.status)){onReject();throw await failure(response)}
        deny('参与结果待确认，请先核查原项目',502,'unknown')
      }
      const result=parseTopics(await response.json(),response)
      if(!expected.every(n=>result.includes(n)))deny('GitHub 返回的主题不完整，请核查',502,'unknown')
      const verified=(await get(path,token)).data
      if(!identity(verified,actor,chosen.owner,chosen.repo,chosen.id))deny('项目身份已变化，请核查',502,'unknown')
      const after=await readTopics(path,token)
      if(!expected.every(n=>after.includes(n)))deny('项目主题回读不一致，请核查',502,'unknown')
      store.invalidate(s.repository.owner,s.repository.name)
      return reply(receipt(s,chosen,'associated',after))
  }
  return Object.freeze({async fetch(request){
    let issued=false
    try{
      const url=new URL(request.url),params=url.searchParams
      let config;try{config=oauthConfig(request)}catch{deny('GitHub 登录尚未配置',503)}
      if(params.has('__lc_route')&&params.get('__lc_route')!=='topic-projects')deny('参与请求路由无效',400)
      if(url.origin!==config.origin||request.headers.get('sec-fetch-site')==='cross-site')deny('来源校验失败',403)
      let p,view
      if(request.method==='GET'){
        view=params.get('view')
        if(!['participation_candidates','participation_preview','participation_check','participation_my_project'].includes(view))deny('参与请求参数无效',400)
        strictQuery(params,['view','__lc_route',...sourceFields,...(view==='participation_candidates'?['page']:view==='participation_my_project'?['sourceId','sourceHead','expectedTopic']:targetFields),...(view==='participation_check'?['sourceId','expectedTopic']:[])])
        p=Object.fromEntries(params)
        if(!/^[1-9]\d*$/.test(p.actorId||'')||!['participation_candidates','participation_my_project'].includes(view)&&!/^[1-9]\d*$/.test(p.targetId||''))deny('参与身份参数无效',400)
        p.actorId=Number(p.actorId);p.targetId=Number(p.targetId)
        if(view==='participation_my_project'&&(!/^[1-9]\d*$/.test(p.sourceId||'')||!validId(Number(p.sourceId))||!topicName(p.expectedTopic)||!(/^[a-f0-9]{40}$/i.test(p.sourceHead||''))))deny('活动来源参数无效',400)
      }else if(request.method==='POST'){
        strictQuery(params,['__lc_route'])
        const copy=request.clone()
        const parsed=await writeRequestBody(request)
        if(parsed.error){void copy.body?.cancel();const detail=await parsed.error.json();return reply({...detail,state:'rejected',outcomeUnknown:false},parsed.error.status)}
        // JSON.parse alone silently accepts duplicate object keys.
        const tokens=(await copy.text()).match(/"(?:[^"\\]|\\.)*"|[{}:,]/gs)||[]
        const keys=tokens.flatMap((v,i)=>v.startsWith('"')&&tokens[i+1]===':'?[JSON.parse(v)]:[])
        if(new Set(keys).size!==keys.length)deny('参与请求字段重复',400)
        p=parsed.body;view=creationActions.includes(p?.action)?p.action:'join_topic'
        if(creationActions.includes(view)){
          const keys=['action',...sourceFields,...creationFields,...(p?.initializeInteraction===true?['initializeInteraction']:[]),...(view==='preview_create_topic'?[]:['proof','confirmed']),...(view==='join_created_repository'?['targetId']:[])]
          if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).length!==keys.length||Object.keys(p).some(k=>!keys.includes(k))||
            !validCreationActor({id:p.actorId,login:p.expectedLogin})||!creationPath(p.expectedLogin,p.name)||!validDescription(p.description)||
            !topicName(p.expectedTopic)||!validId(p.sourceId)||typeof p.sourceHead!=='string'||!(/^[a-f0-9]{40}$/i.test(p.sourceHead))||
            view!=='preview_create_topic'&&(p.confirmed!==true||typeof p.proof!=='string'||!p.proof||p.proof.length>10000)||
            view==='join_created_repository'&&!validId(p.targetId))deny('活动创建请求无效',400)
        }else if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['action',...sourceFields,...targetFields,'proof','confirmed'].includes(k))||
          p.action!=='join_topic'||p.confirmed!==true||typeof p.proof!=='string'||p.proof.length>10000)deny('请明确确认参与',400)
      }else return reply({error:'Method not allowed',outcomeUnknown:false},405)
      if(!validTopicRepository(p.owner,p.repo)||!validId(p.actorId)||
        !creationActions.includes(view)&&!['participation_candidates','participation_my_project'].includes(view)&&(!validTopicRepository(p.targetOwner,p.targetRepo)||!validId(p.targetId)))deny('参与请求参数无效',400)
      const referer=request.headers.get('referer')
      if(creationActions.includes(view)){
        const expected=topicCreationPath(p.expectedTopic,p.owner,p.repo)
        if(!expected||referer!==config.origin+expected)deny('活动创建页面已变化',403)
      }else if(referer){
        const ref=new URL(referer)
        const creationEntry=view==='participation_my_project'&&topicCreationPath(p.expectedTopic,p.owner,p.repo)
        if(ref.origin!==config.origin||ref.pathname.replace(/\/$/,'').toLowerCase()!==('/topic/'+p.owner+'/'+p.repo).toLowerCase()&&(!creationEntry||referer!==config.origin+creationEntry))deny('活动页面已变化',403)
      }
      const session=readSession(request)
      if(!session?.token)deny('请先登录 GitHub',401,'unauthenticated')
      const token=session.token
      checkTopicQuota(fetcher,token,'core','participation')
      const actor=await (view==='participation_my_project'||view==='participation_candidates'?displayActor(token):readPersonalActor(token,fetcher))
      if(actor.id!==p.actorId||creationActions.includes(view)&&actor.login.toLowerCase()!==p.expectedLogin.toLowerCase())deny('当前 GitHub 账号已变化，请重新核验',403,'actor_changed')
      if(view==='participation_my_project')return await myProject(actor,token,p,request.signal)
      if(view==='participation_check'){
        const s=await fresh(p,token)
        if(Number(p.sourceId)!==s.repository.id||p.expectedTopic!==s.config.topic)deny('原活动主题已变化，请在 GitHub 核查',409,'source_changed')
        const path=repoPath(p.targetOwner,p.targetRepo)
        // Current UAT proves the actor; public-only evidence survives installation removal.
        const {data}=await get(path)
        if(!ownedPublic(data,actor,p.targetOwner,p.targetRepo,p.targetId)||data.id===s.repository.id||
          data.name?.toLowerCase()!==p.targetRepo.toLowerCase())deny('无法确认原项目身份',403,'target_ineligible')
        const names=await readTopics(path)
        return reply(receipt(s,project(data),names.includes(s.config.topic)?'already_associated':'not_found',names))
      }
      const installation=await personal(actor,p.initializeInteraction===true&&['preview_create_topic','create_topic_repository'].includes(view))
      if(creationActions.includes(view)){
        const s=await fresh(p,token),stamp=sourceStamp(s),targetName=full(actor.login,p.name)
        if(s.repository.id!==p.sourceId||s.headSha!==p.sourceHead||s.config.topic!==p.expectedTopic||targetName===stamp.name)
          deny('活动信息已更新，请重新确认',409,'source_changed')
        if(!registered(s,{full_name:targetName}))deny('此活动仅收录已登记项目，请联系活动管理者',403,'not_registered')
        const binding={actor:actor.id,session:fingerprint(token),source:stamp,targetName,description:hash(p.description),...(p.initializeInteraction===true?{initializeInteraction:true}:{})}
        if(view==='preview_create_topic'){
          requireUnbound(await scanBindings(actor,token,installation,s,request.signal))
          return reply({state:'create_ready',sourceId:s.repository.id,sourceHead:s.headSha,topic:s.config.topic,targetName,
            proof:seal({...binding,exp:clock()+TTL},'topic-create',config.key)})
        }
        const proof=unseal(p.proof,view==='create_topic_repository'?'topic-create':'topic-create-join',config.key)
        if(!proof||proof.initializeInteraction!==p.initializeInteraction||!Number.isSafeInteger(proof.exp)||proof.exp<=clock()||!Object.entries(binding).every(([key,value])=>same(proof[key],value)))
          deny('确认已过期或不匹配，请重新选择',403,'invalid_proof')
        if(view==='create_topic_repository'){
          requireUnbound(await scanBindings(actor,token,installation,s,request.signal))
          // After the real 201, keep the creation receipt even if the independent association preflight fails.
          issued=true
          const response=await createVerifiedPersonalRepository(actor,token,p,gh)
          if(response.status!==201)return response
          const result=await response.json(),repository=parseCreationReceipt(result?.repository,actor,p.name)
          if(result?.state!=='created'||!repository||repository.id===s.repository.id)return reply({state:'unknown',error:'创建结果待确认',outcomeUnknown:true},502)
          const created={state:'created',repository}
          try{
            const current=await fresh(p,token)
            if(!same(stamp,sourceStamp(current)))deny('活动信息已更新，请重新确认',409,'source_changed')
            if(clock()>=proof.exp)deny('确认已过期，请重新选择项目',403,'invalid_proof')
            const currentActor=await readPersonalActor(token,fetcher)
            if(currentActor.id!==actor.id||currentActor.login.toLowerCase()!==actor.login.toLowerCase())deny('当前 GitHub 账号已变化，请重新核验',403,'actor_changed')
            const grant=await personal(currentActor)
            const {chosen,scan}=await target(currentActor,token,grant,{targetOwner:repository.owner.login,targetRepo:repository.name,targetId:repository.id},current)
            const names=await readTopics(repoPath(chosen.owner,chosen.repo),token)
            if(!names.includes(s.config.topic)){requireUnbound(scan);if(names.length>=20)deny('项目已有20个主题，无法添加',409,'topic_limit')}
            return reply({...created,association:{state:'ready',sourceId:s.repository.id,topic:s.config.topic,names,
              proof:seal({...binding,targetId:repository.id,topics:hash(ordered(names)),exp:proof.exp},'topic-create-join',config.key)}},201)
          }catch(error){
            const failure=safeRejection(error)
            return reply({...created,association:{state:'not_ready',reason:{...failure.body,status:failure.status,
              ...(failure.headers['Retry-After']?{retryAfter:failure.headers['Retry-After']}:{ }),
              ...(failure.headers['X-RateLimit-Reset']?{rateLimitReset:failure.headers['X-RateLimit-Reset']}:{ })}}},201,failure.headers)
          }
        }
        if(proof.targetId!==p.targetId)deny('新建项目身份不匹配',403,'invalid_proof')
        const {chosen,scan}=await target(actor,token,installation,{targetOwner:actor.login,targetRepo:p.name,targetId:p.targetId},s)
        return await associate(s,chosen,actor,token,proof,()=>{issued=true},()=>{issued=false},undefined,scan)
      }
      if(view==='participation_candidates'){
        if(p.page!==undefined&&!/^[1-5]$/.test(p.page))deny('项目分页超出范围',400)
        const page=Number(p.page||1)
        if(!Number.isInteger(page)||page<1||page>5)deny('项目分页超出范围',400)
        // Cached public source is display evidence only; preview and POST use fresh source.
        const s=await store.snapshot(p.owner,p.repo,false,token)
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
      const s=await fresh(p,token),stamp=sourceStamp(s)
      if(proof&&!same(proof.source,stamp))deny('活动信息已更新，请重新确认',409,'source_changed')
      const {chosen,scan}=await target(actor,token,installation,p,s),path=repoPath(chosen.owner,chosen.repo)
      const names=await readTopics(path,token)
      if(names.includes(s.config.topic))return reply(receipt(s,chosen,'already_associated',names))
      if(!registered(s,chosen))deny('此活动仅收录已登记项目，请联系活动管理者',403,'not_registered')
      if(names.length>=20)deny('项目已有20个主题，无法添加',409,'topic_limit')
      if(view==='participation_preview'){
        requireUnbound(scan)
        return reply({...receipt(s,chosen,'ready',names),sourceHead:s.headSha,proof:seal({actor:actor.id,session:fingerprint(token),source:stamp,
          target:{id:chosen.id,name:chosen.full_name.toLowerCase()},topics:hash(ordered(names)),exp:clock()+TTL},'topic-participation',config.key)})
      }
      if(proof.topics!==hash(ordered(names)))deny('项目主题已变化，请重新核实并确认',409,'topics_changed')
      return await associate(s,chosen,actor,token,proof,()=>{issued=true},()=>{issued=false},names,scan)
    }catch(error){
      if(issued)return reply({state:'unknown',error:'参与结果待确认。请先核查项目主题，避免重复提交。',outcomeUnknown:true},502)
      const failure=safeRejection(error)
      return reply(failure.body,failure.status,failure.headers)
    }
  }})
}
