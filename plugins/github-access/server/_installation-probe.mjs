import {readCredentialScope,appReadScope,readQuotaWait,noteReadQuota} from './_read-quota.mjs'
import { sign } from 'node:crypto'

const GH = 'https://api.github.com'
const HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'LabourChain-installation-probe',
}

export class ProbeError extends Error {
  constructor(message, status = 502, state) {
    super(message)
    this.status = status
    if (state) this.state = state
  }
}

export function validRepository(owner, repo) {
  return typeof owner === 'string' && /^[a-z\d-]{1,39}$/i.test(owner) &&
    !owner.startsWith('-') && !owner.endsWith('-') &&
    typeof repo === 'string' && /^[a-z\d._-]{1,100}$/i.test(repo) &&
    repo !== '.' && repo !== '..'
}

export function appJwt(env = process.env, timestamp = Date.now()) {
  const id = env.GITHUB_APP_ID || env.GITHUB_APP_CLIENT_ID
  const pem = env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, '\n')
  if (!id || !pem || !/^(?:\d+|Iv\d+\.[a-z\d]+)$/i.test(id)) {
    throw new ProbeError('GitHub App credentials are not configured', 503)
  }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(timestamp / 1000)
  const input = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
    encode({ iss: id, iat: now - 60, exp: now + 540 })
  try {
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), pem).toString('base64url')
  } catch {
    throw new ProbeError('GitHub App private key is invalid', 503)
  }
}

/** @summary Distinguish GitHub primary/secondary API throttling from permission errors. */
export async function isGitHubRateLimited(response) {
  if (response.status === 429) return true
  if (response.status !== 403) return false
  if (response.headers.get('x-ratelimit-remaining') === '0' ||
      response.headers.has('retry-after')) return true
  try {
    const body = await response.clone().json()
    return typeof body?.message === 'string' &&
      /secondary rate limit|rate limit exceeded|abuse detection mechanism/i.test(body.message)
  } catch {
    return false
  }
}

/** Only numeric, bounded upstream throttling hints cross the application boundary. */
export function rateLimitHeaders(response) {
  const headers = {}
  for (const name of ['Retry-After', 'X-RateLimit-Reset']) {
    // A known positive primary quota does not establish a secondary-limit reset deadline.
    // Preserve legacy reset-only responses when GitHub omits remaining quota.
    if(name==='X-RateLimit-Reset'&&/^[1-9]\d*$/.test(response.headers.get('x-ratelimit-remaining')||''))continue
    const value = response.headers.get(name)
    if (typeof value === 'string' && /^\d{1,12}$/.test(value) &&
        Number.isSafeInteger(Number(value))) headers[name] = value
  }
  return headers
}

async function query(path, { token, fetcher, scope=readCredentialScope(token), authentication=token?'session':'anonymous',stage='repository' }) {
  const waiting=readQuotaWait(fetcher,scope)
  if(waiting)throw Object.assign(new ProbeError('GitHub API rate limit reached',429),{rateLimitHeaders:waiting})
  let response
  try {
    response = await fetcher(GH + path, {
      headers: { ...HEADERS, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new ProbeError('GitHub verification is temporarily unavailable', 502)
  }
  if (response.status === 200) {
    try { return { status: 200, data: await response.json() } }
    catch { throw new ProbeError('Invalid GitHub response', 502) }
  }
  if (response.status === 404) return { status: 404 }
  if (response.status === 301 || response.status === 302 || response.status === 307 || response.status === 308) {
    throw new ProbeError('Repository path has changed; use its current GitHub URL', 409)
  }
  if (await isGitHubRateLimited(response)) {
    throw Object.assign(new ProbeError('GitHub API rate limit reached', 429), { rateLimitHeaders: noteReadQuota(response,{fetcher,scope,stage,authentication,hints:rateLimitHeaders(response)}) })
  }
  if (response.status === 403) throw new ProbeError('GitHub verification denied', 403)
  if (response.status >= 500) {
    throw new ProbeError('GitHub verification is temporarily unavailable', 503)
  }
  throw new ProbeError('GitHub verification failed', 502)
}

function managementUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.origin !== 'https://github.com' || url.username || url.password ||
        url.search || url.hash ||
        !/^\/(?:settings|organizations\/[a-z\d-]{1,39}\/settings)\/installations\/\d+\/?$/i.test(url.pathname)) return null
    return url.href
  } catch { return null }
}

function installUrl(slug) {
  return typeof slug === 'string' && /^[a-z\d-]{1,100}$/i.test(slug) ?
    'https://github.com/apps/' + slug + '/installations/new' : null
}

function checkedInstallation(installation, account) {
  if (!Number.isSafeInteger(installation?.id) || installation.id <= 0 ||
      installation.account?.login?.toLowerCase() !== account.toLowerCase()) {
    throw new ProbeError('Invalid GitHub installation response')
  }
  return installation
}

/** Read-only experiment: decide which GitHub-owned installation action is needed. */
export async function inspectInstallation({ owner, repo, env = process.env, fetcher = fetch, metadataToken }) {
  if (!validRepository(owner, repo)) throw new ProbeError('Invalid repository', 400)
  const path = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  // MVP only supports public repositories; never use App credentials to expose private metadata.
  const metadata = await query(path, { fetcher, token: metadataToken })
  if (metadata.status === 404) return { state: 'repository_unavailable' }
  const repository = metadata.data
  if (repository.private === true || repository.visibility !== undefined && repository.visibility !== 'public') return { state: 'repository_unavailable' }
  if (repository.private !== false || typeof repository.full_name !== 'string' ||
      repository.full_name.toLowerCase() !== (owner + '/' + repo).toLowerCase() ||
      !Number.isSafeInteger(repository.id) ||
      repository.owner?.login?.toLowerCase() !== owner.toLowerCase() ||
      !['User', 'Organization'].includes(repository.owner?.type)) {
    throw new ProbeError('Repository metadata is invalid or not public', 502)
  }
  const fullName = repository.full_name
  const account = repository.owner.login
  const prefix = { repository: fullName, account, account_type: repository.owner.type }
  const jwt = appJwt(env)
  const repoInstallation = await query(path + '/installation', { token: jwt, fetcher, scope:appReadScope(env),authentication:'app',stage:'installation' })
  if (repoInstallation.status === 200) {
    const installation = checkedInstallation(repoInstallation.data, account)
    if (installation.suspended_at) return { ...prefix, state: 'installation_suspended' }
    return { ...prefix, state: 'connected' }
  }

  // A repository-level 404 does not prove that the account has no installation.
  const accountPath = repository.owner.type === 'Organization' ?
    '/orgs/' + encodeURIComponent(account) + '/installation' :
    '/users/' + encodeURIComponent(account) + '/installation'
  const accountInstallation = await query(accountPath, { token: jwt, fetcher, scope:appReadScope(env),authentication:'app',stage:'installation' })
  if (accountInstallation.status === 200) {
    const installation = checkedInstallation(accountInstallation.data, account)
    if (installation.suspended_at) return { ...prefix, state: 'installation_suspended' }
    return {
      ...prefix, state: 'needs_repository_authorization',
      action_url: managementUrl(installation.html_url),
    }
  }
  // Prefer a configured slug. If missing, obtain it from the authenticated App API.
  let slug = env.GITHUB_APP_SLUG
  if (!installUrl(slug)) {
    const app = await query('/app', { token: jwt, fetcher, scope:appReadScope(env),authentication:'app',stage:'installation' })
    if (app.status !== 200) throw new ProbeError('GitHub App information unavailable')
    slug = app.data?.slug
  }
  const actionUrl = installUrl(slug)
  if (!actionUrl) throw new ProbeError('GitHub App install URL unavailable', 503)
  return { ...prefix, state: 'needs_installation', action_url: actionUrl }
}


/** @summary Resolve a public repository's current App installation without exposing its ID to callers. */
async function resolvePublicRepository({ owner, repo, env = process.env, fetcher = fetch, metadataToken }, allowUnconfirmed) {
  if (!validRepository(owner, repo)) throw new ProbeError('Invalid repository', 400)
  const path = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const metadata = await query(path, { fetcher, token: metadataToken })
  if (metadata.status === 404) throw new ProbeError('Public repository not found', 404, 'repository_unavailable')
  const target = metadata.data
  if (target?.private !== false || target.visibility !== undefined && target.visibility !== 'public' || !Number.isSafeInteger(target.id) || target.id <= 0 ||
      typeof target.owner?.login !== 'string' || target.owner.login.toLowerCase() !== owner.toLowerCase() ||
      typeof target.full_name !== 'string' || target.full_name.toLowerCase() !== (owner + '/' + repo).toLowerCase() ||
      !['User', 'Organization'].includes(target.owner?.type)) {
    if (target?.private === true || target?.visibility !== undefined && target.visibility !== 'public') throw new ProbeError('Public repository not found', 404, 'repository_unavailable')
    throw new ProbeError('Invalid public repository metadata', 502)
  }
  const jwt = appJwt(env)
  const result = await query(path + '/installation', { token: jwt, fetcher, scope:appReadScope(env),authentication:'app',stage:'installation' })
  if (result.status === 404) {
    if (allowUnconfirmed) return { repositoryAccess: 'unconfirmed', repository: target }
    throw new ProbeError('Repository is not authorized for this App', 403, 'repo_access_required')
  }
  const installation = checkedInstallation(result.data, target.owner.login)
  if (installation.suspended_at) throw new ProbeError('Repository App installation is suspended', 403, 'installation_suspended')
  return { installationId: installation.id, repositoryId: target.id, jwt, ...(allowUnconfirmed?{repository:target}:{}) }
}

/** Resolve for a strict operation; never treat an absent installation as authorization. */
export function resolveInstalledRepository(options) {
  return resolvePublicRepository(options, false)
}

/** Resolve only for public business GETs; a target Installation 404 grants no write capability. */
export function resolvePublicReadRepository(options) {
  return resolvePublicRepository(options, true)
}


/** Personal installation evidence must originate from the current OAuth /user response. */
export function validPersonalActor(actor) {
  return actor?.type==='User'&&Number.isSafeInteger(actor.id)&&actor.id>0&&
    typeof actor.login==='string'&&/^[a-z\d-]{1,39}$/i.test(actor.login)&&
    !actor.login.startsWith('-')&&!actor.login.endsWith('-')
}
function personalUnknown(error){
  const status=[403,429,502,503].includes(error?.status)?error.status:502
  return {state:'unknown',status,reason:status===429?'rate_limited':'verification_failed',
    ...(error?.rateLimitHeaders?.['Retry-After']?{retryAfter:error.rateLimitHeaders['Retry-After']}:{}),
    ...(error?.rateLimitHeaders?.['X-RateLimit-Reset']?{rateLimitReset:error.rateLimitHeaders['X-RateLimit-Reset']}: {})}
}
export async function inspectPersonalInstallation({actor,env=process.env,fetcher=fetch,includeAction=false,includeEvidence=false}){
  if(!validPersonalActor(actor))return {state:'unknown',status:502,reason:'identity_unverified'}
  let jwt,result
  try{
    jwt=appJwt(env)
    result=await query('/users/'+encodeURIComponent(actor.login)+'/installation',{token:jwt,fetcher,scope:appReadScope(env),authentication:'app',stage:'installation'})
    if(result.status===200){
      const item=checkedInstallation(result.data,actor.login)
      if(item.account.id!==actor.id||item.account.type!=='User'||
        (item.target_id!==undefined&&item.target_id!==actor.id)||
        (item.target_type!==undefined&&item.target_type!=='User')||
        (env.GITHUB_APP_ID&&/^\d+$/.test(env.GITHUB_APP_ID)&&item.app_id!==undefined&&String(item.app_id)!==env.GITHUB_APP_ID)||
        !(item.suspended_at===null||(typeof item.suspended_at==='string'&&
          /^\d{4}-\d{2}-\d{2}T/.test(item.suspended_at)&&Number.isFinite(Date.parse(item.suspended_at)))))
        throw new ProbeError('Invalid personal installation evidence',502)
      return item.suspended_at===null?{state:'installed',...(includeEvidence?{installation:item,jwt}:{})}:{state:'suspended'}
    }
  }catch(error){return personalUnknown(error)}
  if(!includeAction)return {state:'not_installed'}
  try{
    let actionUrl=installUrl(env.GITHUB_APP_SLUG)
    if(!actionUrl){
      const app=await query('/app',{token:jwt,fetcher,scope:appReadScope(env),authentication:'app',stage:'installation'})
      if(app.status!==200||env.GITHUB_APP_ID&&/^\d+$/.test(env.GITHUB_APP_ID)&&app.data?.id!==undefined&&String(app.data.id)!==env.GITHUB_APP_ID)
        throw new ProbeError('App information unavailable',502)
      actionUrl=installUrl(app.data?.slug)
    }
    return actionUrl?{state:'not_installed',actionUrl}:{state:'not_installed',reason:'action_unavailable'}
  }catch(error){
    const {retryAfter,rateLimitReset}=personalUnknown(error)
    return {state:'not_installed',reason:'action_unavailable',...(retryAfter?{retryAfter}:{}),...(rateLimitReset?{rateLimitReset}:{})}
  }
}
export async function readPersonalActor(token,fetcher=fetch){
  const scope=readCredentialScope(token),waiting=readQuotaWait(fetcher,scope)
  if(waiting)throw Object.assign(new ProbeError('GitHub 请求受限，请稍后重试',429,'account_installation_unknown'),{rateLimitHeaders:waiting})
  let response
  try{response=await fetcher(GH+'/user',{headers:{...HEADERS,Authorization:'Bearer '+token},redirect:'manual',signal:AbortSignal.timeout(10000)})}
  catch{throw new ProbeError('GitHub 账号核验暂不可用',502,'account_installation_unknown')}
  if(await isGitHubRateLimited(response))throw Object.assign(new ProbeError('GitHub 请求受限，请稍后重试',429,'account_installation_unknown'),{rateLimitHeaders:noteReadQuota(response,{fetcher,scope,stage:'actor',authentication:'session',hints:rateLimitHeaders(response)})})
  if(response.status===401)throw new ProbeError('GitHub 登录已失效',401,'account_installation_unknown')
  if(response.status!==200)throw new ProbeError('GitHub 账号核验失败',response.status===403?403:502,'account_installation_unknown')
  let actor
  try{actor=await response.json()}catch{}
  if(!validPersonalActor(actor))throw new ProbeError('当前个人 GitHub 账号无法核验',502,'account_installation_unknown')
  return actor
}
export function assertSamePersonalActor(actor,expected){
  if(!validPersonalActor(actor)||actor.id!==expected?.id||actor.login.toLowerCase()!==expected.login?.toLowerCase())
    throw new ProbeError('当前 GitHub 账号已变化，请重新核验',403,'actor_changed')
}
export async function requirePersonalInstallation({token,actor,fetcher=fetch,env=process.env}){
  const verified=actor??await readPersonalActor(token,fetcher)
  const result=await inspectPersonalInstallation({actor:verified,fetcher,env})
  if(result.state==='installed')return {id:verified.id,login:verified.login,type:'User'}
  const state=result.state==='not_installed'?'account_installation_required':result.state==='suspended'?'account_installation_suspended':'account_installation_unknown'
  const message=result.state==='not_installed'?'请先在个人 GitHub 账号安装 APP':result.state==='suspended'?'个人 APP 安装已暂停':result.status===429?'GitHub 请求受限，请稍后重试':'暂时无法确认个人 APP 安装状态'
  throw Object.assign(new ProbeError(message,result.state==='unknown'?result.status:403,state),{
    rateLimitHeaders:{...(result.retryAfter?{'Retry-After':result.retryAfter}:{}),...(result.rateLimitReset?{'X-RateLimit-Reset':result.rateLimitReset}:{})}
  })
}
export function personalInstallationRejection(error){
  const status=[401,403,429,502,503].includes(error?.status)?error.status:502
  const state=['account_installation_required','account_installation_suspended','account_installation_unknown','actor_changed'].includes(error?.state)?error.state:'account_installation_unknown'
  return Response.json({state,error:error instanceof ProbeError?error.message:'个人 APP 安装核验失败',outcomeUnknown:false},
    {status,headers:{'Cache-Control':'no-store',...(status===429?error.rateLimitHeaders:{})}})
}
