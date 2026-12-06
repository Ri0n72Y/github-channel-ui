import {topicSourceStore} from '../../topic-page/server/_topic-source.mjs'
import { randomBytes, createHash } from 'node:crypto'
import { readSession, oauthCredentials, seal, unseal } from '../../github-access/server/_oauth.mjs'
import { resolveInstalledRepository, isGitHubRateLimited, rateLimitHeaders, ProbeError, requirePersonalInstallation, assertSamePersonalActor } from '../../github-access/server/_installation-probe.mjs'
import { writeContext } from '../../github-access/server/_issue-interaction.mjs'
import { IssueAccessError, publicIssueReadAccess, readAuthorizationHeaders } from '../../github-access/server/_issue-access.mjs'
import { paramsFor, pathFor, reply, readFailureDetails } from '../../github-access/server/_repository-access.mjs'
import { decodeConfigFile, readPages, snapshotId } from './_repo-config-preview.mjs'
import { parseConfigNamespaces, planLabelChanges } from '../src/domain.mjs'
import { parseVentureConfig, parseVentureDocument, serializeVentureConfig, previewVentureImport, validVentureDescriptionChange, VENTURE_LIMIT, VENTURE_FILE } from '../../repo-home/src/venture-domain.mjs'
import { readVentureSource, readProjectState, readBranchHead, validVentureBranch, sourceIssue, readComment } from '../../repo-home/server/_venture-source.mjs'
import { validLogin, validateMemberInput } from '../../repo-home/src/domain.mjs'
import { parseTopicYaml } from '../../topic-page/src/domain.mjs'
import {profileView,writeProfileFile,readProfileRoot,readProfileFile,checkProfileFile} from './_profile-files.mjs'
import {mediaProblem} from '../../shared/src/floor-media.mjs'

const GH = 'https://api.github.com'
const HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'LabourChain-RepoConfig',
}
const SHA = /^[a-f0-9]{40}$/i
const CONFIG_PATH = '/contents/'+VENTURE_FILE
const NEXT = /<[^>]+>;\s*rel="next"/

function deny(message, status = 400, state = 'error') {
  const error = new IssueAccessError(message, status)
  error.state = state
  throw error
}

/** @summary Send a bounded GitHub request and retain rate-limit and uncertain-write metadata. */
export async function githubRequest(fetcher, token, path, init = {}, missing = false) {
  const method = (init.method || 'GET').toUpperCase()
  if (!token && method !== 'GET') {
    throw new IssueAccessError('GitHub write requires authenticated OAuth credentials', 401)
  }
  let response
  try {
    response = await fetcher(GH + path, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: { ...HEADERS, ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...init.headers },
    })
  } catch {
    const error = new IssueAccessError(method==='GET'?'GitHub 读取请求中断':'GitHub 网络请求中断；写入结果需要重新读取确认', 502)
    error.unknownResult = method !== 'GET'
    throw error
  }
  if (response.status === 404 && missing) return null
  if (!response.ok) {
    const limited = await isGitHubRateLimited(response)
    const status = limited ? 429 :
      [400, 401, 403, 404, 409, 410, 422].includes(response.status) ? response.status :
        response.status >= 500 ? 503 : 502
    let detail = ''
    if ([403, 409, 422].includes(status)) {
      try {
        const data = await response.clone().json()
        if (typeof data?.message === 'string') detail = data.message.trim().slice(0, 180)
      } catch { /* GitHub may return an empty error body. */ }
    }
    const message = status === 401 ? 'GitHub OAuth 授权已失效，请重新登录' :
      status === 403 ? 'GitHub 拒绝此操作，请检查用户角色和 App Installation 权限' :
        status === 404 ? 'GitHub 仓库、分支或资源不存在' :
          status === 409 ? (method==='GET'?'GitHub 读取冲突，请重新读取':'GitHub 写入冲突，请重新读取后重试') :
            status === 422 ? 'GitHub 校验失败' :
              status === 429 ? 'GitHub API 已限流，请稍后重新读取' :
                'GitHub 请求失败（HTTP ' + status + ')'
    const error = new IssueAccessError(message + (detail ? '：' + detail : ''), status)
    error.rateLimitHeaders = limited ? rateLimitHeaders(response) : {}
    error.retryAfter = error.rateLimitHeaders['Retry-After'] ||
      error.rateLimitHeaders['X-RateLimit-Reset'] || null
    error.unknownResult = method !== 'GET' && (status === 502 || status === 503)
    throw error
  }
  let data = null
  if (response.status !== 204) {
    try { data = await response.json() }
    catch { throw Object.assign(new IssueAccessError('GitHub 返回了无效 JSON', 502),{unknownResult:method!=='GET'}) }
  }
  return { data, status:response.status, link: response.headers.get('link') || '', headers: response.headers }
}

/** @summary Resolve the OAuth actor, target repository role and actual App Installation permissions. */
export async function inspectActor({ owner, repo, token, fetcher, resolve = resolveInstalledRepository, personalActor, readOnlyCheck=false }) {
  const user = (await githubRequest(fetcher, token, '/user')).data
  if (!Number.isSafeInteger(user?.id) || user.id<=0 || !/^[a-z\d-]{1,39}$/i.test(user.login || '')) {
    deny('OAuth 用户身份验证失败', 401, 'unauthenticated')
  }
  if(!readOnlyCheck){
    if(personalActor)assertSamePersonalActor(user,personalActor)
    else await requirePersonalInstallation({token,actor:user,fetcher})
  }

  const installed = await resolve({ owner, repo, fetcher, metadataToken: token })
  const expected = (owner + '/' + repo).toLowerCase()
  let target = null
  for (let page = 1; page <= 5; page++) {
    const result = await githubRequest(fetcher, token,
      '/user/installations/' + installed.installationId +
      '/repositories?per_page=100&page=' + page)
    if (!Array.isArray(result.data?.repositories)) {
      deny('GitHub 用户 Installation 仓库权限响应无效', 502, 'permission_check_failed')
    }
    target = result.data.repositories.find(item =>
      item.full_name?.toLowerCase() === expected && item.private === false && item.id===installed.repositoryId) || null
    if (target) break
    if (result.data.repositories.length < 100) break
    if (page === 5) deny('用户 Installation 仓库列表超出验证上限', 409, 'permission_check_failed')
  }
  if (!target) {
    deny('当前 OAuth 用户没有此 Installation 仓库的访问授权', 403, 'user_permission_missing')
  }

  const app = (await githubRequest(fetcher, installed.jwt,
    '/app/installations/' + installed.installationId)).data
  if (app?.id !== installed.installationId || app.suspended_at || app.account?.login?.toLowerCase()!==owner.toLowerCase() ||
      !app.permissions || typeof app.permissions !== 'object') {
    deny('无法核实 GitHub App Installation 实际授予的权限', 502, 'permission_check_failed')
  }
  const p = target.permissions || {}
  const userPermissions = {
    pull: p.pull === true,
    triage: p.triage === true,
    push: p.push === true,
    maintain: p.maintain === true,
    admin: p.admin === true,
  }
  const canPush = userPermissions.push || userPermissions.maintain || userPermissions.admin
  const canTriage = userPermissions.triage || canPush
  return {
    ...installed,
    user: { login: user.login, id: user.id },
    userPermissions,
    canPush,
    canTriage,
    appPermissions: app.permissions,
  }
}

/** @summary Read all effective rules for a branch; incomplete results never authorize direct writes. */
async function readBranchRules({ owner, repo, branch, token, fetcher }) {
  const base = pathFor(owner, repo)
  const rules = []
  for (let page = 1; page <= 5; page++) {
    const result = await githubRequest(fetcher, token,
      base + '/rules/branches/' + encodeURIComponent(branch) +
      '?per_page=100&page=' + page)
    if (!Array.isArray(result.data) ||
        result.data.some(rule => !rule || typeof rule.type !== 'string')) {
      deny('无法完整验证目标分支的有效 Rulesets', 502, 'protection_unknown')
    }
    rules.push(...result.data)
    if (!NEXT.test(result.link)) return rules
    if (result.data.length === 0) deny('GitHub Rulesets 分页响应不完整', 502, 'protection_unknown')
  }
  deny('目标分支 Rulesets 超出核查上限', 409, 'protection_unknown')
}


const same=(a,b)=>typeof a==='string'&&a.toLowerCase()===b.toLowerCase()
const positive=n=>Number.isSafeInteger(n)&&n>0
const OP=/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i
const jsonInit=(method,payload)=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const marker=operation=>'<!-- labourchain-venture-init:'+operation+' -->'
const branchMarker=branch=>'<!-- labourchain-venture-branch:'+encodeURIComponent(branch)+' -->'
function scope(body,actor){
  if(!positive(body.actorId)||body.actorId!==actor.user.id||body.confirmed!==true)
    deny('当前操作账号变化或未明确确认',403,'actor_changed')
}
async function targetState({owner,repo,token,fetcher,actor}){
  const base=pathFor(owner,repo)
  const target=(await githubRequest(fetcher,token,base)).data
  if(target?.private!==false||!same(target.full_name,owner+'/'+repo)||
    (actor&&target.id!==actor.repositoryId)||!validVentureBranch(target.default_branch))
    deny('仓库或实际默认分支无法核验',409,'invalid_target')
  return target
}
async function saveRepositoryDescription(args,actor,body,invalidate){
  if(actor.appPermissions.administration!=='write')deny('当前 GitHub App 未获仓库管理写入权限',403,'permission_denied')
  if(Object.keys(body).some(k=>!['action','owner','repo','actorId','confirmed','expectedRepoId','expectedDescription','description'].includes(k))||body.expectedRepoId!==actor.repositoryId||typeof body.expectedDescription!=='string'||typeof body.description!=='string'||!validVentureDescriptionChange(body.description)||Buffer.from(body.description,'utf8').toString('utf8')!==body.description)deny('项目介绍参数无效',422,'invalid_config')
  const fresh=await inspectActor(args)
  if(fresh.user.id!==actor.user.id||fresh.repositoryId!==actor.repositoryId||fresh.installationId!==actor.installationId||!fresh.userPermissions.admin||fresh.appPermissions.administration!=='write')deny('项目管理权限已变化',403,'permission_denied')
  const current=await targetState({...args,actor:fresh})
  const description=repo=>repo.description===null?'':repo.description
  if(current.default_branch!=='main')deny('当前默认分支不是 main',409,'invalid_target')
  if(description(current)!==body.expectedDescription)deny('仓库简介已变化，请重新读取',409,'stale_preview')
  const receipt={actorId:actor.user.id,repositoryId:actor.repositoryId,description:body.description}
  if(description(current)===body.description)return {state:'description_unchanged',...receipt}
  const matches=repo=>repo?.id===actor.repositoryId&&repo.private===false&&same(repo.full_name,args.owner+'/'+args.repo)&&description(repo)===body.description
  let written
  try{written=await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo),jsonInit('PATCH',{description:body.description}))}
  catch(error){if(error.unknownResult)invalidate(args.owner,args.repo);throw error}
  invalidate(args.owner,args.repo)
  try{
    if(!matches(written.data)||!matches(await targetState({...args,actor:fresh})))throw Error('仓库简介回执或回读不一致')
  }catch(error){throw Object.assign(new IssueAccessError('仓库简介写入结果需要核查：'+error.message,502),{unknownResult:true})}
  return {state:'description_saved',...receipt}
}
const userRead=(fetcher,token)=>(_access,path,missing=false)=>githubRequest(fetcher,token,path,{},missing)
export async function currentSource(args){
  const target=await targetState(args)
  return readVentureSource({},args.owner,args.repo,{metadata:target,read:userRead(args.fetcher,args.token)})
}
function assertBase(body,current){
  if(body.branch!==current.branch||!SHA.test(body.expectedHeadSha||'')||
    body.expectedHeadSha!==current.headSha||body.expectedFileSha!==current.fileSha)
    deny('默认分支或 Venture 配置已变化，请重新读取',409,'stale_preview')
}
export async function capability(args,actor,current){
  const selected=(await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo)+'/branches/'+encodeURIComponent(current.branch))).data
  if(selected?.name!==current.branch||selected.commit?.sha!==current.headSha||typeof selected.protected!=='boolean')
    deny('默认分支保护状态或 HEAD 无法核验',409,'protection_unknown')
  const rules=await readBranchRules({...args,branch:current.branch})
  const protectedBranch=selected.protected||rules.length>0
  // Profile reading precedes its explicitly authorized write and initialization paths.
  const profileOnly=current.state==='profile_only'
  return {state:'ready',user:actor.user,branch:current.branch,branchHead:current.headSha,
    protectedBranch,canSaveConfig:!profileOnly&&actor.userPermissions.admin&&actor.appPermissions.contents==='write'&&(!protectedBranch||actor.appPermissions.pull_requests==='write'),
    canInitialize:actor.userPermissions.admin&&actor.appPermissions.issues==='write'&&actor.appPermissions.contents==='write'&&(!protectedBranch||actor.appPermissions.pull_requests==='write'),
    canPublish:!profileOnly&&actor.userPermissions.admin&&actor.appPermissions.issues==='write',
    canCreateLabels:!profileOnly&&actor.userPermissions.admin&&actor.appPermissions.issues==='write',
    canRemoveLabels:!profileOnly&&actor.userPermissions.admin&&actor.appPermissions.issues==='write',
    userPermissions:actor.userPermissions,appPermissions:actor.appPermissions}
}
async function inspectIssue(args,number){
  const raw=await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo)+'/issues/'+number,{},true)
  return raw?{raw:raw.data,issue:sourceIssue(raw.data,args.owner,args.repo,number)}:null
}
export async function requireSourceIssue(args,number,{open=false}={}){
  const found=await inspectIssue(args,number)
  if(!found?.issue?.locked||open&&found.issue.state!=='open')
    deny('运营 Issue 不存在、未锁定或不可发布',409,'source_invalid')
  return found.issue
}
const canStart=source=>['config_missing','profile_only'].includes(source.state)
function freshImport(current,imported){
  if(current.state!=='config_missing'||current.fileSha!==null||!Array.isArray(imported.data.team)||imported.data.team.length||
    Object.entries(imported.data.namespaces??{}).some(([key,value])=>key!=='channel'||!Array.isArray(value)||value.length))
    deny('项目已有配置或历史资料，请在项目设置中核查后手动开通',409,'stale_preview')
}
function boundRepository(body,actor){
  if(body.expectedRepoId!==undefined&&(!positive(body.expectedRepoId)||body.expectedRepoId!==actor.repositoryId))
    deny('原项目身份已变化，请在 GitHub 人工核查',409,'invalid_target')
}
function checkedInitIssue(found,args,actor,operation){
  const issue=validateInitIssue(found,args,actor,operation)
  if(!issue.locked||!Array.isArray(found.raw.labels)||found.raw.labels.some(label=>typeof label?.name!=='string'||label.name.toLowerCase().startsWith('channel:')))
    deny('原运营 Issue 未满足开通条件',409,'source_invalid')
  return issue
}
const inheritedProfile=source=>{if(source?.state!=='profile_only')return {};const {version,kind,...fields}=source.config;return fields}
async function readLegacy(args,current){
  const base=pathFor(args.owner,args.repo)
  const branch=await githubRequest(args.fetcher,args.token,base+'/branches/main',{},true)
  if(!branch){
    const source=await currentSource(args)
    if(source.branch==='main')deny('main 无法读取，禁止静默忽略历史配置',409)
    return {data:{team:[]},importId:digest(current?.state==='profile_only'?['main_missing',current.headSha,current.fileSha,current.config]:['main_missing']),source:'main_missing'}
  }
  const head=branch.data?.commit?.sha
  if(branch.data?.name!=='main'||!SHA.test(head||''))deny('旧 main 无法核验',409)
  const values=await Promise.all(['team-member.json','labourchain.config.yaml'].map(async name=>{
    const file=await githubRequest(args.fetcher,args.token,base+'/contents/'+name+'?ref='+head,{},true)
    if(!file)return {sha:null,text:null}
    const text=file.data?.path===name&&!file.data.target&&!file.data.submodule_git_url?decodeConfigFile(file.data):null
    if(text===null)deny('历史配置无法安全读取：'+name,422,'invalid_import')
    return {sha:file.data.sha,text}
  }))
  let data
  try{data=previewVentureImport(values[0].text,values[1].text)}catch(error){deny(error.message,422,'invalid_import')}
  // Preflight the entire merged document before creating any Issue.
  try{serializeVentureConfig({version:2,updates:Number.MAX_SAFE_INTEGER,...data,...inheritedProfile(current)},args.owner,args.repo)}catch(error){deny(error.message,422,'invalid_import')}
  return {data,importId:digest(current?.state==='profile_only'?[values.map(x=>x.sha),current.headSha,current.fileSha,current.config]:values.map(x=>x.sha)),source:'main',headSha:head}
}
async function readWorkFile(args,branch){
  const base=pathFor(args.owner,args.repo)
  const selected=(await githubRequest(args.fetcher,args.token,base+'/branches/'+encodeURIComponent(branch))).data
  if(selected?.name!==branch||!SHA.test(selected.commit?.sha||''))deny('维护分支无法核验',409)
  const file=await githubRequest(args.fetcher,args.token,base+CONFIG_PATH+'?ref='+selected.commit.sha,{},true)
  if(!file)return {headSha:selected.commit.sha,fileSha:null,text:null}
  const text=file.data?.path===VENTURE_FILE?decodeConfigFile(file.data):null
  if(text===null||!['ready','profile_only'].includes(parseVentureDocument(text,args.owner,args.repo).state))deny('维护配置无法核验',409)
  return {headSha:selected.commit.sha,fileSha:file.data.sha,text}
}
async function putVenture(args,branch,current,text,{writeToken=args.token,message='chore(venture): maintain venture.config.yaml (Requested by @'+args.requestedBy+')'}={}){
  let result
  try{result=await githubRequest(args.fetcher,writeToken,pathFor(args.owner,args.repo)+CONFIG_PATH,
    jsonInit('PUT',{message,branch,content:Buffer.from(text,'utf8').toString('base64'),...(current.fileSha?{sha:current.fileSha}:{})}))}
  catch(error){if(error.status===409)error.definiteConflict=true;if([400,401,403,404,409,422,429].includes(error.status)&&!error.unknownResult)error.definiteRejection=true;throw error}
  if(!SHA.test(result.data?.commit?.sha||'')||!SHA.test(result.data?.content?.sha||''))
    throw Error('Venture Commit 来源无法核验')
  const evidence={commitSha:result.data.commit.sha,fileSha:result.data.content.sha}
  try{
    const written=await readWorkFile(args,branch)
    if(written.fileSha!==evidence.fileSha||written.text!==text||written.headSha!==evidence.commitSha)throw Error('Venture 文件回读不一致')
    return evidence
  }catch(error){throw Object.assign(error,{evidence})}
}
const safePR=(pr,args,branch,work)=>positive(pr?.number)&&pr.state==='open'&&
  same(pr.html_url,'https://github.com/'+args.owner+'/'+args.repo+'/pull/'+pr.number)&&
  pr.head?.ref===work&&pr.base?.ref===branch&&same(pr.head?.repo?.full_name,args.owner+'/'+args.repo)&&
  same(pr.base?.repo?.full_name,args.owner+'/'+args.repo)
async function existingPR(args,branch,work){
  const q=new URLSearchParams({state:'open',head:args.owner+':'+work,base:branch,per_page:'100',page:'1'})
  const result=await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo)+'/pulls?'+q)
  if(!Array.isArray(result.data)||result.data.length>1||NEXT.test(result.link)||
    result.data.length&&!safePR(result.data[0],args,branch,work))deny('已有维护 PR 无法核验',409)
  return result.data[0]||null
}
export async function saveVenture(args,actor,cap,current,text,{writeToken=args.token,message,initializing=false,profilePatch=false}={}){
  if(!(initializing?cap.canInitialize:cap.canSaveConfig))deny('缺少 Venture 配置维护权限',403,'permission_denied')
  const freshActor=await inspectActor(args)
  if(freshActor.user.id!==actor.user.id||freshActor.repositoryId!==actor.repositoryId||freshActor.installationId!==actor.installationId||initializing&&freshActor.user.login.toLowerCase()!==actor.user.login.toLowerCase())deny('操作者或安装授权已变化',403,'actor_changed')
  actor=freshActor
  const parsed=parseVentureConfig(text,args.owner,args.repo)
  if(parsed.state!=='ready')deny('Venture 配置无效：'+parsed.error,422,'invalid_config')
  if(!profilePatch)await requireSourceIssue(args,parsed.config.updates)
  const latest=await currentSource({...args,actor})
  if(latest.branch!==current.branch||latest.headSha!==current.headSha||latest.fileSha!==current.fileSha)
    deny('Venture 配置已变化',409,'stale_preview')
  if(!initializing&&parsed.config.description!==latest.config?.description)deny('项目介绍只允许修改 GitHub 仓库简介',422,'invalid_config')
  if(latest.config?.version===2&&parsed.config.version!==2)deny('不允许将已生效的 Venture v2 降级为 v1',422,'invalid_config')
  const checked=await capability(args,actor,latest)
  if(checked.protectedBranch!==cap.protectedBranch)deny('默认分支保护状态已变化',409,'stale_preview')
  if(!(initializing?checked.canInitialize:checked.canSaveConfig))deny('Venture 配置维护权限已变化',403,'permission_denied')
  if(current.configText===text)return {state:'ready',noChanges:true,branch:current.branch,headSha:current.headSha,fileSha:current.fileSha}
  const base=pathFor(args.owner,args.repo)
  args={...args,requestedBy:actor.user.login}
  if(!checked.protectedBranch){
    let saved
    try{
      saved=await putVenture(args,current.branch,current,text,{writeToken,message})
      const verified=await currentSource({...args,actor})
      if(verified.branch!==current.branch||verified.fileSha!==saved.fileSha||verified.configText!==text)throw Error('默认分支回读不一致')
      return {state:'sync_pending',...saved,branch:current.branch,headSha:verified.headSha,requestedBy:actor.user.login}
    }catch(error){if(error.definiteConflict){error.state='stale_preview';throw error}if(error.definiteRejection){error.state='rejected';throw error}return {state:'partial_failure',error:error.message,...saved,...error.evidence,requiresRefresh:true,outcomeUnknown:true}}
  }
  const work='labourchain/venture-'+digest([args.owner.toLowerCase(),args.repo.toLowerCase(),current.branch,current.headSha,current.fileSha,text]).slice(0,24)
  const branchUrl='https://github.com/'+args.owner+'/'+args.repo+'/tree/'+work
  let saved
  try{
    let pr=await existingPR(args,current.branch,work)
    if(pr){
      const file=await readWorkFile(args,work)
      if(file.text!==text)deny('现有维护 PR 内容与草稿不同',409)
      return {state:'awaiting_pr_merge',prUrl:pr.html_url,prNumber:pr.number,branch:work,branchUrl,fileSha:file.fileSha,commitSha:file.headSha,reused:true}
    }
    let ref=await githubRequest(args.fetcher,args.token,base+'/git/ref/heads/'+encodeURIComponent(work),{},true)
    if(!ref){
      await githubRequest(args.fetcher,writeToken,base+'/git/refs',jsonInit('POST',{ref:'refs/heads/'+work,sha:current.headSha}))
      ref=await githubRequest(args.fetcher,args.token,base+'/git/ref/heads/'+encodeURIComponent(work))
    }
    if(ref.data?.ref!=='refs/heads/'+work||!SHA.test(ref.data?.object?.sha||''))deny('维护分支来源未知',409)
    const workState=await readWorkFile(args,work)
    if(workState.headSha!==ref.data.object.sha)deny('维护分支已变化',409)
    if(workState.text===text&&workState.fileSha){
      // Resume only an unchanged deterministic maintenance ref with a single commit atop the reviewed HEAD.
      const commit=(await githubRequest(args.fetcher,args.token,base+'/commits/'+workState.headSha)).data
      if(commit.sha!==workState.headSha||!Array.isArray(commit.parents)||commit.parents.length!==1||commit.parents[0].sha!==current.headSha||
        !Array.isArray(commit.files)||commit.files.length!==1||commit.files[0].filename!==VENTURE_FILE)deny('维护提交与预期不一致',409)
      saved={commitSha:workState.headSha,fileSha:workState.fileSha}
    }else{
      if(workState.headSha!==current.headSha||workState.fileSha!==current.fileSha)deny('维护分支已被修改',409)
      const rules=await readBranchRules({...args,branch:work})
      const branchData=(await githubRequest(args.fetcher,args.token,base+'/branches/'+encodeURIComponent(work))).data
      if(rules.length||branchData.protected!==false||branchData.commit?.sha!==current.headSha)deny('维护分支规则或 HEAD 不允许写入',409)
      const now=await currentSource({...args,actor})
      if(now.branch!==current.branch||now.headSha!==current.headSha||now.fileSha!==current.fileSha)deny('默认分支已经变化',409)
      saved=await putVenture(args,work,current,text,{writeToken,message})
    }
    const now=await currentSource({...args,actor})
    if(now.branch!==current.branch||now.headSha!==current.headSha||now.fileSha!==current.fileSha)deny('默认分支已变化，禁止创建 PR',409)
    const result=await githubRequest(args.fetcher,writeToken,base+'/pulls',jsonInit('POST',{
      title:'chore(venture): maintain configuration',head:work,base:current.branch,
      draft:false,body:'Requested by @'+actor.user.login+'. Review venture.config.yaml before merging. Channel Label synchronization is separate.'}))
    pr=result.data
    if(!safePR(pr,args,current.branch,work))throw Error('维护 PR 来源无法核验')
    return {state:'awaiting_pr_merge',prUrl:pr.html_url,prNumber:pr.number,branch:work,branchUrl,...saved}
  }catch(error){return {state:'partial_failure',error:error.message,branchUrl,...saved,...error.evidence,requiresRefresh:true,outcomeUnknown:true}}
}
function receiptFor(args,actor,issue,operation){
  return seal({repositoryId:actor.repositoryId,actorId:actor.user.id,owner:args.owner.toLowerCase(),repo:args.repo.toLowerCase(),
    issueId:issue.id,number:issue.number,operation,branch:args.branch,exp:Date.now()+3600000},'venture-init',oauthCredentials().key)
}
function validateInitIssue(found,args,actor,operation){
  if(!found?.issue||found.raw.user?.id!==actor.user.id||typeof found.raw.body!=='string'||
    found.raw.body.split(/\r?\n/).filter(line=>line===marker(operation)).length!==1||found.raw.body.split(/\r?\n/).filter(line=>line===branchMarker(args.branch)).length!==1)deny('无法确认此 Issue 属于当前账号的初始化操作',409,'source_invalid')
  if(found.issue.state!=='open')deny('运营 Issue 已关闭，不自动重新开启',409,'source_invalid')
  return found.issue
}
async function findOperation(args,actor,operation){
  const base=pathFor(args.owner,args.repo)
  const read=userRead(args.fetcher,args.token),seen=new Set()
  const pages=await readPages({},base+'/issues','?state=all',async(...params)=>{
    const page=await read(...params)
    if(!Array.isArray(page.data)||page.data.length>100||page.data.some(item=>!positive(item?.id)||!positive(item?.number)||item.body!==null&&typeof item.body!=='string'||seen.has(item.id)||!seen.add(item.id)))deny('初始化核查列表不完整或异常',409,'snapshot_incomplete')
    return page
  },10)
  if(!pages.complete)deny('初始化核查超过上限，请人工检查已有 Issue',409,'snapshot_incomplete')
  const found=pages.items.filter(item=>typeof item?.body==='string'&&item.body.split(/\r?\n/).includes(marker(operation)))
  if(found.length>1)deny('发现多个相同初始化标识，需人工核查',409)
  if(!found.length)return null
  return validateInitIssue({raw:found[0],issue:sourceIssue(found[0],args.owner,args.repo,found[0].number)},args,actor,operation)
}
// The initial member is derived exclusively from the already verified OAuth actor.
function initialTeam(team,actor){
  const login=actor.user.login
  if(!validLogin(login))deny('当前 GitHub 用户名无法作为成员资料',422,'invalid_config')
  if(team.some(member=>member.githubUsername?.toLowerCase()===login.toLowerCase()))return team
  const id='github-'+actor.user.id
  if(team.some(member=>member.id===id))deny('初始成员 ID 与历史资料冲突，请先核查历史成员',409,'invalid_config')
  return [...team,{id,...validateMemberInput({name:login,githubUsername:login,role:'项目管理者'})}]
}
async function initialize(args,body,actor,cap,current,resume,checkOnly=false){
  if(!canStart(current)||!cap.canInitialize)deny('Venture 已存在或缺少初始化权限',403,'permission_denied')
  if(typeof body.operation!=='string'||OP.exec(body.operation)?.[0]!==body.operation)deny('初始化标识无效')
  if(current.state==='profile_only'){
    const root=await readProfileRoot(args,actor,{get:githubRequest,target:targetState,branch:current.branch,expectedHead:current.headSha})
    const file=await readProfileFile(args,root,VENTURE_FILE,githubRequest,{text:true})
    if(file.sha!==current.fileSha||file.text!==current.configText)deny('资料来源已变化',409,'stale_preview')
  }
  const imported=await readLegacy({...args,actor},current)
  if(body.autoFresh===true)freshImport(current,imported)
  if(!(checkOnly&&body.reconcileOnly===true)&&body.importId!==imported.importId)deny('历史数据已变化，请重新核对迁移预览',409,'stale_preview')
  const operation=body.operation
  args={...args,branch:current.branch}
  let issue
  if(checkOnly){
    if(body.issueNumber!==undefined)deny('原操作核查不接受指定编号',400)
    const found=await findOperation(args,actor,operation)
    const verified=await inspectActor(args)
    const latest=await currentSource({...args,actor:verified});assertBase(body,latest)
    const fresh=await capability(args,verified,latest)
    if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||!canStart(latest)||!fresh.canInitialize)deny('核查期间授权或来源已变化',409,'stale_preview')
    if(!found)return {state:'operation_not_found',operation,outcomeUnknown:true}
    const exact=validateInitIssue(await inspectIssue(args,found.number),args,actor,operation)
    if(exact.id!==found.id)deny('原运营 Issue 已变化',409,'source_invalid')
    return {state:'operation_found',operation,issueNumber:exact.number,issueUrl:exact.url,outcomeUnknown:true}
  }
  const team=initialTeam(imported.data.team,actor)
  if(team!==imported.data.team&&body.confirmInitialMemberPublic!==true)
    deny('请重新读取并确认公开本人 GitHub 用户名和项目管理者角色后继续开通',400,'confirmation_required')
  // Validate the complete candidate, including the initial member, before any business write.
  try{serializeVentureConfig({version:2,updates:Number.MAX_SAFE_INTEGER,...imported.data,team,...inheritedProfile(current)},args.owner,args.repo)}catch(error){deny(error.message,422,'invalid_import')}
  if(resume){
    if(!positive(body.issueNumber))deny('请提供已核查的运营 Issue 编号',409,'source_invalid')
    issue=validateInitIssue(await inspectIssue(args,body.issueNumber),args,actor,operation)
    if(body.receipt!==undefined){
      const value=unseal(body.receipt,'venture-init',oauthCredentials().key)
      if(!value||value.exp<=Date.now()||value.repositoryId!==actor.repositoryId||value.actorId!==actor.user.id||
        value.owner!==args.owner.toLowerCase()||value.repo!==args.repo.toLowerCase()||value.operation!==operation||
        value.issueId!==issue.id||value.number!==issue.number||value.branch!==current.branch)deny('初始化凭证已失效或不匹配，请重新核查',409)
    }
  }else{
    const existing=await findOperation(args,actor,operation)
    if(existing)return {state:'partial_failure',issueNumber:existing.number,issueUrl:existing.url,operation,error:'已找到此操作的 Issue，请继续原初始化',outcomeUnknown:false}
    const now=await currentSource({...args,actor});assertBase(body,now)
    const fresh=await capability(args,actor,now)
    const verified=await inspectActor(args)
    if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||verified.user.login.toLowerCase()!==actor.user.login.toLowerCase()||!fresh.canInitialize||!verified.userPermissions.admin||verified.appPermissions.issues!=='write'||verified.appPermissions.contents!=='write')deny('初始化权限已变化',403,'permission_denied')
    let result
    try{
      result=await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo)+'/issues',jsonInit('POST',{
        title:'项目运营动态 / Venture Updates',body:'本 Issue 用于项目运营动态，每条评论是一条更新。普通讨论请前往 Issues 或 Channel。\n\n'+marker(operation)+'\n'+branchMarker(current.branch)}))
    }catch(error){
      if([400,401,403,404,409,422].includes(error?.status)&&!error.unknownResult){error.state='rejected';throw error}
      return {state:'partial_failure',error:'运营 Issue 创建结果未知，请在 GitHub 按初始化标识核查',operation,outcomeUnknown:true}
    }
    try{
      if(result.status!==201)throw Error('运营 Issue 创建状态未确认')
      issue=validateInitIssue({raw:result.data,issue:sourceIssue(result.data,args.owner,args.repo,result.data?.number)},args,actor,operation)
    }catch(error){return {state:'partial_failure',error:'运营 Issue 创建结果未知，请在 GitHub 按初始化标识核查',operation,outcomeUnknown:true}}
  }
  const confirmed={issueNumber:issue.number,issueUrl:issue.url,operation}
  try{
    confirmed.receipt=receiptFor(args,actor,issue,operation)
    const verified=await inspectActor(args)
    if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||verified.user.login.toLowerCase()!==actor.user.login.toLowerCase()||!verified.userPermissions.admin||verified.appPermissions.issues!=='write')deny('锁定权限已变化',403,'permission_denied')
    if(!issue.locked)await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo)+'/issues/'+issue.number+'/lock',jsonInit('PUT',{}))
    const locked=validateInitIssue(await inspectIssue(args,issue.number),args,actor,operation)
    if(!locked.locked)throw Error('运营 Issue 锁定尚未确认')
    const now=await currentSource({...args,actor});assertBase(body,now)
    if(!canStart(now)||now.state!==current.state)throw Error('已有 Venture 配置或资料变化，禁止覆盖')
    const importedNow=await readLegacy({...args,actor},now)
    if(body.autoFresh===true)freshImport(now,importedNow)
    if(importedNow.importId!==imported.importId)throw Error('历史数据已变化，请重新预览')
    const text=serializeVentureConfig({version:2,updates:issue.number,...importedNow.data,team,...inheritedProfile(now)},args.owner,args.repo)
    const saved=await saveVenture(args,actor,cap,now,text,{initializing:true})
    if(body.autoFresh===true&&saved.state==='sync_pending'){
      try{
        const exact=checkedInitIssue(await inspectIssue(args,issue.number),args,actor,operation)
        if(exact.id!==issue.id||saved.branch!==current.branch||!SHA.test(saved.headSha||'')||!SHA.test(saved.fileSha||''))throw Error('开通回执来源不一致')
        return {...saved,...confirmed,activation:{repositoryId:actor.repositoryId,actorId:actor.user.id,operation,branch:saved.branch,headSha:saved.headSha,fileSha:saved.fileSha,issueId:exact.id,issueNumber:exact.number}}
      }catch(error){return {...saved,...confirmed,state:'partial_failure',error:error.message,outcomeUnknown:true,requiresRefresh:true}}
    }
    return {...saved,...confirmed}
  }catch(error){return {state:'partial_failure',error:error.message,...confirmed,outcomeUnknown:true}}
}
// Read-only recovery of a bound operation; never re-enter initialization.
async function checkReadyInitialization(args,body,actor,current){
  if(body.reconcileOnly!==true||!positive(body.expectedRepoId)||current.state!=='ready'||typeof body.operation!=='string'||OP.exec(body.operation)?.[0]!==body.operation)
    deny('原操作核查参数无效',409,'source_invalid')
  const operation=body.operation
  args={...args,branch:current.branch}
  const found=await findOperation(args,actor,operation)
  if(!found||found.number!==current.config.updates)deny('当前配置与原操作不匹配，请人工核查',409,'source_invalid')
  const verified=await inspectActor(args)
  boundRepository(body,verified)
  if(verified.user.id!==actor.user.id||verified.installationId!==actor.installationId||!verified.userPermissions.admin)
    deny('核查期间身份或权限已变化',403,'actor_changed')
  const latest=await currentSource({...args,actor:verified});assertBase(body,latest)
  if(latest.state!=='ready'||latest.config.updates!==found.number)deny('当前配置已变化',409,'stale_preview')
  const exact=checkedInitIssue(await inspectIssue(args,found.number),args,verified,operation)
  if(exact.id!==found.id)deny('原运营 Issue 已变化',409,'source_invalid')
  return {state:'operation_ready',operation,issueNumber:exact.number,issueUrl:exact.url,outcomeUnknown:true}
}
async function publish(args,body,actor,cap,current){
  if(!cap.canPublish||current.state!=='ready'||body.issueNumber!==current.config.updates)deny('运营发布权限或配置来源未确认',403,'permission_denied')
  if(typeof body.content!=='string'||!body.content.trim()||body.content.length>20000)deny('动态正文须为1–20000字')
  const mediaError=mediaProblem(body.content,'venture-update');if(mediaError)deny(mediaError,400,'rejected')
  const issue=await requireSourceIssue(args,current.config.updates,{open:true})
  const latest=await currentSource({...args,actor});assertBase(body,latest)
  await requireSourceIssue(args,issue.number,{open:true})
  const verified=await inspectActor(args)
  if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||!verified.userPermissions.admin||verified.appPermissions.issues!=='write')deny('运营发布权限已变化',403,'permission_denied')
  let response
  try{
    response=await githubRequest(args.fetcher,args.token,pathFor(args.owner,args.repo)+'/issues/'+issue.number+'/comments',
      jsonInit('POST',{body:body.content}))
  }catch(error){if([400,401,403,404,409,422].includes(error?.status)&&!error.unknownResult){error.state='rejected';throw error}return {state:'partial_failure',error:'运营动态发布结果需人工核查',issueUrl:issue.url,outcomeUnknown:true}}
  try{
    if(response.status!==201)throw Error('运营评论创建状态未确认')
    const comment=readComment(response.data,args.owner,args.repo,issue.number)
    if(response.data.user?.id!==actor.user.id||comment.body!==body.content)throw Error('运营评论来源无法核验')
    return {state:'published',comment}
  }catch(error){return {state:'partial_failure',error:'运营动态发布结果需人工核查',issueUrl:issue.url,outcomeUnknown:true}}
}
/** Edit only the current actor's own Venture comment, through the same publication grant. */
async function editUpdate(args,body,actor,cap,current){
  if(!cap.canPublish||current.state!=='ready'||body.issueNumber!==current.config.updates)
    deny('运营编辑权限或配置来源未确认',403,'permission_denied')
  if(Object.keys(body).some(k=>!['action','owner','repo','actorId','branch','expectedHeadSha','expectedFileSha','confirmed','issueNumber','commentId','expectedBody','expectedUpdatedAt','content'].includes(k))||
    !positive(body.commentId)||typeof body.expectedBody!=='string'||body.expectedBody.length>20000||
    typeof body.expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(body.expectedUpdatedAt))||
    typeof body.content!=='string'||!body.content.trim()||body.content.length>20000||body.content===body.expectedBody)
    deny('动态编辑参数或正文无效',400,'rejected')
  const mediaError=mediaProblem(body.content,'venture-update');if(mediaError)deny(mediaError,400,'rejected')
  const source=await requireSourceIssue(args,current.config.updates,{open:true})
  const latest=await currentSource({...args,actor});assertBase(body,latest)
  if(latest.state!=='ready'||latest.config.updates!==source.number)deny('运营动态来源已变化',409,'source_invalid')
  const fresh=await requireSourceIssue(args,source.number,{open:true})
  if(fresh.id!==source.id)deny('运营动态来源已变化',409,'source_invalid')
  const verified=await inspectActor(args)
  if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||
    !verified.userPermissions.admin||verified.appPermissions.issues!=='write')deny('运营编辑权限已变化',403,'permission_denied')
  const path=pathFor(args.owner,args.repo)+'/issues/comments/'+body.commentId
  const original=(await githubRequest(args.fetcher,args.token,path)).data
  let before
  try{before=readComment(original,args.owner,args.repo,source.number)}catch{deny('评论不属于当前运营 Issue',403,'permission_denied')}
  if(before.id!==body.commentId||original.user?.id!==actor.user.id)deny('只能编辑本人在当前运营 Issue 发布的动态',403,'permission_denied')
  if(before.body!==body.expectedBody||before.updatedAt!==body.expectedUpdatedAt)deny('动态内容或版本已变化，请重新读取后确认编辑',409,'stale_preview')
  const unknown=()=>({state:'partial_failure',error:'动态编辑结果需人工核查，请勿重复提交',issueUrl:source.url,outcomeUnknown:true})
  let result
  try{result=await githubRequest(args.fetcher,args.token,path,jsonInit('PATCH',{body:body.content}))}
  catch(e){if([400,401,403,404,409,422,429].includes(e?.status)&&!e.unknownResult){e.state='rejected';throw e}return unknown()}
  const exact=raw=>{
    const comment=readComment(raw,args.owner,args.repo,source.number)
    if(comment.id!==before.id||raw.user?.id!==actor.user.id||comment.createdAt!==before.createdAt||
      comment.body!==body.content||Date.parse(comment.updatedAt)<Date.parse(before.updatedAt))throw Error('动态编辑回执无法核验')
    return comment
  }
  try{
    if(result.status!==200)throw Error('动态编辑状态无法核验')
    const receipt=exact(result.data)
    const readback=exact((await githubRequest(args.fetcher,args.token,path)).data)
    if(readback.updatedAt!==receipt.updatedAt)throw Error('动态版本回读不一致')
    return {state:'edited',comment:readback}
  }catch{return unknown()}
}
/** Delete exactly one current operations comment after independent authorization and target checks. */
async function deleteUpdate(args,body,actor,cap,current){
  if(!cap.canPublish||current.state!=='ready'||body.issueNumber!==current.config.updates)deny('运营删除权限或配置来源未确认',403,'permission_denied')
  if(Object.keys(body).some(k=>!['action','owner','repo','actorId','branch','expectedHeadSha','expectedFileSha','expectedRepoId','confirmed','issueNumber','commentId','expectedBody','expectedUpdatedAt'].includes(k))||
    !positive(body.expectedRepoId)||!positive(body.commentId)||typeof body.expectedBody!=='string'||body.expectedBody.length>100000||
    typeof body.expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(body.expectedUpdatedAt)))deny('动态删除参数无效',400,'rejected')
  boundRepository(body,actor)
  const source=await requireSourceIssue(args,current.config.updates,{open:true})
  const latest=await currentSource({...args,actor});assertBase(body,latest)
  if(latest.state!=='ready'||latest.config.updates!==source.number)deny('运营动态来源已变化',409,'source_invalid')
  const fresh=await requireSourceIssue(args,source.number,{open:true})
  if(fresh.id!==source.id)deny('运营动态来源已变化',409,'source_invalid')
  const verified=await inspectActor(args)
  if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||!verified.userPermissions.admin||verified.appPermissions.issues!=='write')deny('运营删除权限已变化',403,'permission_denied')
  const path=pathFor(args.owner,args.repo)+'/issues/comments/'+body.commentId
  const original=(await githubRequest(args.fetcher,args.token,path)).data
  let before
  try{before=readComment(original,args.owner,args.repo,source.number)}catch{deny('评论不属于当前运营 Issue',403,'permission_denied')}
  if(before.id!==body.commentId)deny('动态目标不匹配',403,'permission_denied')
  if(before.body!==body.expectedBody||before.updatedAt!==body.expectedUpdatedAt)deny('动态内容或版本已变化，请重新读取后确认删除',409,'stale_preview')
  const unknown=()=>({state:'partial_failure',error:'动态删除结果需人工核查，请勿重复提交',issueUrl:source.url,outcomeUnknown:true})
  let result
  try{result=await githubRequest(args.fetcher,args.token,path,{method:'DELETE'})}
  catch(e){if([400,401,403,409,422,429].includes(e?.status)&&!e.unknownResult){e.state='rejected';throw e}return unknown()}
  if(result.status!==204)return unknown()
  let readback=false
  try{readback=(await githubRequest(args.fetcher,args.token,path,{},true))===null}catch{}
  return {state:'deleted',deletion:{actorId:actor.user.id,repositoryId:actor.repositoryId,issueNumber:source.number,commentId:before.id,url:before.url,readback}}
}
/** Channel-only plan. Unmanaged channel does not scan or authorize any operation. */
async function venturePreview(args,access,read){
  const source=await readProjectState(access,args.owner,args.repo,{read})
  const {configText,headSha,fileSha,branch}=source
  if(source.state!=='ready')return {...source,plan:null,canApply:false}
  if(source.sourceChannelConflict)return {...source,state:'source_invalid',error:'运营记录带有频道标签，请先在 GitHub 核查',plan:null,canApply:false}
  const config={state:'ready',namespaces:source.namespaces}
  if(!Object.hasOwn(config.namespaces,'channel'))return {state:'ready',configText,headSha,fileSha,branch,config,plan:null,canApply:false}
  const base=pathFor(args.owner,args.repo)
  const labels=await readPages(access,base+'/labels','',read,10)
  const issues=labels.complete?await readPages(access,base+'/issues','?state=all',read,10):{complete:false}
  if(!issues.complete)return {state:'snapshot_incomplete',configText,headSha,fileSha,branch,config,plan:null,canApply:false}
  const exactNames=new Set(labels.items.map(label=>label.name))
  const conflicts=config.namespaces.channel.filter(name=>!exactNames.has(name)&&labels.items.some(label=>typeof label.name==='string'&&label.name.toLowerCase()===name))
  if(conflicts.length)return {state:'label_conflict',error:'频道标签大小写冲突：'+conflicts.join('、')+'。请管理员在 GitHub 核查并修复后重新读取。',configText,headSha,fileSha,branch,config,plan:null,canApply:false}
  const plan=planLabelChanges(config,labels.items,issues.items,{complete:true})
  return {state:plan.hasChanges?'sync_pending':'ready',branch,headSha,fileSha,configText,config,plan,canApply:false,
    snapshotId:snapshotId(headSha,fileSha,labels.items,issues.items),counts:{labels:labels.items.length,issueObjects:issues.items.length}}
}
async function syncChannel(args,body,actor,cap,current){
  if(current.state!=='ready'||!Object.hasOwn(current.namespaces,'channel'))deny('当前 Venture 不管理 Channel',409)
  if(actor.userPermissions.admin!==true||actor.appPermissions.issues!=='write')deny('缺少管理员或 Issues:write 权限',403)
  await requireSourceIssue(args,current.config.updates)
  const preview=await venturePreview(args,{},userRead(args.fetcher,args.token))
  assertBase(body,preview)
  if(!preview.plan||!preview.snapshotId||preview.snapshotId!==body.previewId)deny('Channel 快照已变化',409,'stale_preview')
  if(body.createOnly!==undefined&&body.createOnly!==true)deny('无效标签同步模式',400)
  if(body.createOnly===true&&(typeof body.channel!=='string'||!current.namespaces.channel.includes(body.channel)||!preview.plan.createLabels.some(label=>label.name===body.channel)))deny('仅可创建当前设置中确认缺少的频道标签',409,'stale_preview')
  const plan=body.createOnly===true?{...preview.plan,createLabels:preview.plan.createLabels.filter(label=>label.name===body.channel),removeIssueLabels:[],requiresConfirmation:false}:preview.plan
  if(plan.createLabels.length&&!cap.canCreateLabels||plan.removeIssueLabels.length&&!cap.canRemoveLabels)deny('Channel Label 权限不足',403)
  if(plan.requiresConfirmation&&body.confirmRemovals!==true)deny('清理关联需要明确确认',400,'confirmation_required')
  const base=pathFor(args.owner,args.repo),createdLabels=[],removedAssociations=[]
  const verify=async()=>{
    const verified=await inspectActor(args)
    if(verified.user.id!==actor.user.id||verified.repositoryId!==actor.repositoryId||verified.installationId!==actor.installationId||verified.appPermissions.issues!=='write'||plan.createLabels.length&&!verified.userPermissions.admin||plan.removeIssueLabels.length&&!verified.userPermissions.admin)deny('Channel 同步权限已变化',403)
    const now=await currentSource({...args,actor});assertBase(body,now)
    if(now.state!=='ready'||!Object.hasOwn(now.namespaces,'channel'))deny('Channel 配置已变化',409)
    const checked=await readProjectState({},args.owner,args.repo,{read:userRead(args.fetcher,args.token)})
    assertBase(body,checked)
    if(checked.state!=='ready'||checked.sourceChannelConflict)deny('项目互动状态已变化',409,'source_invalid')
  }
  try{
    for(const label of plan.createLabels){
      if(!/^channel:[a-z0-9][a-z0-9._-]{0,91}$/.test(label.name))throw Error('非法 Channel 计划')
      await verify()
      const existing=await githubRequest(args.fetcher,args.token,base+'/labels/'+encodeURIComponent(label.name),{},true)
      if(existing){if(existing.data?.name!==label.name)throw Error('Label 核查不一致');continue}
      await githubRequest(args.fetcher,args.token,base+'/labels',jsonInit('POST',{name:label.name,color:randomBytes(3).toString('hex')}))
      const confirmed=await githubRequest(args.fetcher,args.token,base+'/labels/'+encodeURIComponent(label.name))
      if(confirmed.data?.name!==label.name)throw Error('Label 创建结果未知')
      createdLabels.push(label.name)
    }
    for(const group of plan.removeIssueLabels)for(const name of group.labels){
      if(!name.toLowerCase().startsWith('channel:'))throw Error('非法 Channel 清理计划')
      await verify()
      const found=await githubRequest(args.fetcher,args.token,base+'/issues/'+group.number,{},true)
      if(!found)continue
      if(found.data?.number!==group.number||found.data.pull_request!=null||!Array.isArray(found.data.labels))throw Error('Issue 关联无法核验')
      if(!found.data.labels.some(label=>same(label.name,name)))continue
      await githubRequest(args.fetcher,args.token,base+'/issues/'+group.number+'/labels/'+encodeURIComponent(name),{method:'DELETE'})
      const after=await githubRequest(args.fetcher,args.token,base+'/issues/'+group.number)
      if(after.data?.number!==group.number||!Array.isArray(after.data.labels)||after.data.labels.some(label=>same(label.name,name)))throw Error('Label 关联清理结果未知')
      removedAssociations.push({number:group.number,label:name})
    }
    const after=await venturePreview(args,{},userRead(args.fetcher,args.token));assertBase(body,after)
    if(body.createOnly===true){
      const exact=await githubRequest(args.fetcher,args.token,base+'/labels/'+encodeURIComponent(body.channel),{},true)
      if(exact?.data?.name!==body.channel||!after.plan||after.plan.createLabels.some(label=>label.name===body.channel))throw Error('频道标签精确回读无法确认')
    }else if(after.state!=='ready'||after.plan?.hasChanges)throw Error('Channel 同步回读仍存在差异')
    return {state:'ready',createdLabels,removedAssociations,plan:after.plan}
  }catch(error){return {state:'partial_failure',error:error.message,createdLabels,removedAssociations,failed:[{kind:'verify_channel',error:error.message,...(error.retryAfter?{retryAfter:error.retryAfter}:{})}],requiresRefresh:true,outcomeUnknown:true}}
}
async function summary(args,access,read){
  const base=pathFor(args.owner,args.repo),target=(await read(access,base)).data
  if(target?.private!==false||!same(target.full_name,args.owner+'/'+args.repo)||!validVentureBranch(target.default_branch))deny('仓库元数据无效',502)
  const branch=target.default_branch
  const headSha=await readBranchHead(access,base,branch,read)
  if(headSha===null)return {state:'sync_branch_missing',branch,modules:{
    venture:{implemented:true,state:'sync_branch_missing'},
    labourchain:{implemented:false,state:'sync_branch_missing'},
    topic:{implemented:true,state:'sync_branch_missing'}}}
  async function module(name,parse,implemented){
    try{
      const file=await read(access,base+'/contents/'+name+'?ref='+headSha,true)
      if(!file)return {implemented,state:'config_missing'}
      const text=file.data?.path===name&&!file.data.target&&!file.data.submodule_git_url?decodeConfigFile(file.data):null
      if(text===null)return {implemented,state:'invalid_config'}
      let result
      try{result=parse(text)}catch{return {implemented,state:'invalid_config'}}
      return {implemented,state:result?.state==='invalid_config'?'invalid_config':result?.state==='profile_only'?'profile_only':'ready'}
    }catch(error){return {implemented,state:'error',...readFailureDetails(error)}}
  }
  const [venture,labourchain,topic]=await Promise.all([
    module(VENTURE_FILE,text=>parseVentureDocument(text,args.owner,args.repo),true),
    module('labourchain.config.yaml',parseConfigNamespaces,false),
    module('topics.config.yaml',parseTopicYaml,true)
  ])
  if(venture.state==='ready'){
    // The three module reads already started. Do not start a second source read after any known throttle.
    const limited=[labourchain,topic].filter(item=>item.status===429)
    if(limited.length){
      // Keep independently observed modules, but do not claim Venture readiness without its source.
      venture.state='error';venture.status=429;venture.error='GitHub API 已限流，项目互动来源尚未核验'
      // This is a skipped dependent read, not a second upstream 429. Carry the observed hints.
      for(const key of ['retryAfter','rateLimitReset']){
        const values=limited.map(item=>item[key]).filter(value=>typeof value==='string'&&/^\d{1,12}$/.test(value))
        if(values.length)venture[key]=String(Math.max(...values.map(Number)))
      }
    }else{
      try{
        const project=await readProjectState(access,args.owner,args.repo,{read})
        if(project.state!=='ready'){venture.state='invalid_config';venture.error='项目互动来源未核验通过'}
      }catch(error){if(error?.status!==429)throw error;Object.assign(venture,{state:'error',...readFailureDetails(error)})}
    }
  }
  return {state:'ready',branch,modules:{venture,labourchain,topic}}
}
function failure(error){
  const status=Number.isSafeInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:502
  const uncertain=error.unknownResult===true
  const state=uncertain?'unknown':error.state&&error.state!=='error'?error.state:status>=500?'preflight_failed':'rejected'
  return Response.json({state,error:error.message||'Venture 请求失败',outcomeUnknown:uncertain},
    {status,headers:{'Cache-Control':'no-store',...(status===429?error.rateLimitHeaders:{})}})
}
export function createVentureConfigHandler(deps={}){
  const fetcher=deps.fetcher||((...args)=>fetch(...args)),resolve=deps.resolveInstalledRepository||resolveInstalledRepository
  const sessionFn=deps.readSession||readSession,contextFn=deps.writeContext||writeContext
  const accessFactory=deps.previewAccessFactory||(args=>publicIssueReadAccess({...args,fetcher}))
  const read=deps.previewRead||(async(access,path,missing=false)=>{
    const headers=readAuthorizationHeaders(access,path)
    if(access.repositoryAccess==='unconfirmed'&&path===pathFor(access.owner,access.repo))return {data:access.repository,link:''}
    return githubRequest(fetcher,access.token,path,{headers},missing)
  })
  const invalidateSource=deps.invalidateTopicSource??topicSourceStore.invalidate
  const configResult=(args,result)=>{
    if(result.state==='sync_pending'||result.state==='partial_failure'&&result.outcomeUnknown===true)invalidateSource(args.owner,args.repo)
    return reply(result)
  }
  return {async fetch(request){
    try{
      if(request.method==='GET'){
        const query=new URL(request.url).searchParams
        if(query.has('branch'))deny('配置只使用实际默认分支',400,'invalid_target')
        const {owner,repo}=paramsFor(request),view=query.get('view')||'summary'
        const args={owner,repo,fetcher,resolve}
        if(!['summary','venture','import','capability','profile','readme','profile_check'].includes(view))deny('未知配置入口')
        let session
        try{session=sessionFn(request)}catch{}
        if(!session?.token)deny('请先登录后管理项目设置',401,'unauthenticated')
        const privateArgs={...args,token:session.token}
        const actor=await inspectActor(privateArgs)
        if(actor.userPermissions.admin!==true)deny('当前账号无法管理项目设置',403,'permission_denied')
        if(view==='profile'||view==='readme'||view==='profile_check'){
          const allowed=['owner','repo','view','actorId','__lc_route',...(view==='profile_check'?['repositoryId','path','digest','commitSha']:view==='profile'?['recoverCover']:[])]
          if(deps.publication||query.getAll('actorId').length!==1||query.get('actorId')!==String(actor.user.id)||[...query.keys()].some(k=>!allowed.includes(k)||query.getAll(k).length!==1))deny('资料请求身份无效',403,'actor_changed')
          const recoverCover=query.get('recoverCover')
          if(recoverCover!==null&&!['cover.jpg','cover.webp'].includes(recoverCover))deny('无效封面核验路径',400,'rejected')
          const result=view!=='profile_check'?await profileView(privateArgs,actor,{get:githubRequest,target:targetState,rules:readBranchRules,readmeOnly:view==='readme',recoverCover}):await checkProfileFile(privateArgs,actor,query,{get:githubRequest,target:targetState})
          return reply(result,200,{repositoryAccess:'installed'})
        }
        if(query.has('expectedRepoId')){
          const id=Number(query.get('expectedRepoId'))
          if(deps.publication||view!=='import'||!positive(id)||String(id)!==query.get('expectedRepoId')||query.get('actorId')!==String(actor.user.id)||
            [...query.keys()].some(k=>!['owner','repo','view','actorId','expectedRepoId','__lc_route'].includes(k)||query.getAll(k).length!==1))
            deny('活动开通预检身份无效',403,'actor_changed')
          boundRepository({expectedRepoId:id},actor)
          const current=await currentSource({...privateArgs,actor})
          const cap=await capability(privateArgs,actor,current)
          let imported
          if(current.state==='config_missing'&&cap.canInitialize){
            imported=await readLegacy({...privateArgs,actor},current)
            freshImport(current,imported)
          }
          return reply({...current,repositoryId:actor.repositoryId,capability:cap,...(imported?{importPreview:imported}:{})},200,{repositoryAccess:'installed'})
        }
        const access=await accessFactory({owner,repo,permissions:['contents','issues'],metadataToken:session.token})
        if(access.repositoryAccess!=='installed')deny('请重新核验项目授权',403,'repo_access_required')
        if(view==='summary')return reply(await summary(args,access,read),200,access)
        const snapshot=view==='venture'?await venturePreview(args,access,read):await readVentureSource(access,owner,repo,{read})
        if(snapshot.state==='sync_branch_missing')return reply({...snapshot,repositoryId:actor.repositoryId,capability:{state:'error',canSaveConfig:false,canInitialize:false,canPublish:false,canCreateLabels:false,canRemoveLabels:false}},200,access)
        let cap,imported
        try{
          const current=await currentSource({...privateArgs,actor})
          if(current.branch!==snapshot.branch||current.headSha!==snapshot.headSha||current.fileSha!==snapshot.fileSha)deny('配置版本已变化，请刷新',409)
          cap=await capability(privateArgs,actor,current)
          if(view==='import'&&canStart(current)&&cap.canInitialize)imported=await readLegacy({...privateArgs,actor},current)
          if(current.branch!=='main')cap.canSaveConfig=false
        }catch(error){cap={state:error.state||'error',...readFailureDetails(error),canSaveConfig:false,canInitialize:false,canPublish:false,canCreateLabels:false,canRemoveLabels:false}}
        return reply({...snapshot,repositoryId:actor.repositoryId,capability:cap,...(imported?{importPreview:imported}:{})},200,access)
      }
      if(request.method!=='POST')return reply({error:'Method not allowed'},405)
      const query=new URL(request.url).searchParams
      const upload=query.has('upload')
      if(upload&&(deps.publication||query.getAll('upload').length!==1||query.get('upload')!=='profile_image'||[...query.keys()].some(k=>!['upload','__lc_route'].includes(k)||query.getAll(k).length!==1)))deny('无效图片上传入口',400,'rejected')
      const context=await contextFn(request,{dynamicInstallation:true,allowInitializationCheck:!deps.publication,profileImageUpload:upload})
      if(context.error){const data=await context.error.clone().json();if(typeof data.state==='string'&&data.state.startsWith('account_installation_'))return context.error;const failure=reply({state:context.error.status>=500?'preflight_failed':'rejected',error:typeof data.error==='string'?data.error:'写入权限未确认',outcomeUnknown:false},context.error.status);if(failure.status===429)for(const [name,value] of Object.entries(rateLimitHeaders(context.error)))failure.headers.set(name,value);return failure}
      let {body}=context
      const {token}=context
      const actions=deps.publication?['publish_update','edit_update','delete_update']:['save_config','sync_labels','initialize','resume_initialize','check_initialize','save_profile','save_readme','upload_profile_image','save_description']
      if(!actions.includes(body.action)||upload!==(body.action==='upload_profile_image'))deny('未知 Venture 操作')
      const args={owner:body.owner,repo:body.repo,token,fetcher,resolve,personalActor:context.personalActor,readOnlyCheck:body.action==='check_initialize'&&!deps.publication}
      const actor=await inspectActor(args);scope(body,actor)
      if(body.autoFresh!==undefined&&(body.action!=='initialize'||body.autoFresh!==true||!positive(body.expectedRepoId)))deny('无效活动开通参数',400,'invalid_target')
      if(['initialize','resume_initialize','check_initialize'].includes(body.action)){
        boundRepository(body,actor)
        if(body.expectedRepoId!==undefined&&context.repository&&context.repository.id!==body.expectedRepoId)deny('写入目标已变化',409,'invalid_target')
      }
      if(actor.userPermissions.admin!==true)deny('当前账号无法管理项目设置',403,'permission_denied')
      if(body.action==='save_description')return reply(await saveRepositoryDescription(args,actor,body,invalidateSource))
      if(['save_profile','save_readme','upload_profile_image'].includes(body.action)){
        const result=await writeProfileFile(args,actor,body,{get:githubRequest,target:targetState,rules:readBranchRules,inspect:inspectActor,invalidate:invalidateSource,
          saveProtected:async(current,text)=>saveVenture(args,actor,{canSaveConfig:true,protectedBranch:true},current,text,{profilePatch:true})})
        return configResult(args,result)
      }
      const current=await currentSource({...args,actor})
      if(body.reconcileOnly!==undefined){
        // A read-only check may start from the original actor/branch/operation record.
        // It does not issue a write capability or authorize initialization/resume.
        if(!args.readOnlyCheck||body.reconcileOnly!==true||Object.keys(body).some(key=>!['action','owner','repo','actorId','branch','confirmed','operation','reconcileOnly','expectedRepoId'].includes(key)))deny('无效原操作核查请求',400)
        if(body.branch!==current.branch)deny('原操作默认分支已变化，请在 GitHub 人工核查',409,'stale_preview')
        body={...body,expectedHeadSha:current.headSha,expectedFileSha:current.fileSha}
      }
      assertBase(body,current)
      if(body.action==='check_initialize'&&body.reconcileOnly===true&&body.expectedRepoId!==undefined&&current.state==='ready')
        return reply({...await checkReadyInitialization(args,body,actor,current),repositoryId:actor.repositoryId})
      const cap=await capability(args,actor,current)
      if(['initialize','resume_initialize','check_initialize'].includes(body.action)){
        const result=await initialize(args,body,actor,cap,current,body.action==='resume_initialize',body.action==='check_initialize')
        return body.action==='check_initialize'?reply({...result,...(body.expectedRepoId===undefined?{}:{repositoryId:actor.repositoryId})}):configResult(args,result)
      }
      if(body.action==='publish_update')return reply(await publish(args,body,actor,cap,current))
      if(body.action==='edit_update')return reply(await editUpdate(args,body,actor,cap,current))
       if(body.action==='delete_update')return reply(await deleteUpdate(args,body,actor,cap,current))
      if(body.action==='sync_labels')return reply(await syncChannel(args,body,actor,cap,current))
      if(current.branch!=='main')deny('当前默认分支不是 main，暂不能保存设置',409,'invalid_target')
      if(current.state!=='ready'||typeof body.content!=='string'||Buffer.byteLength(body.content,'utf8')>VENTURE_LIMIT)deny('当前 Venture 不可编辑',422,'invalid_config')
      return configResult(args,await saveVenture(args,actor,cap,current,body.content))
    }catch(error){return failure(error)}
  }}
}
export default createVentureConfigHandler()
