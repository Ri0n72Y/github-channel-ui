import { oauthConfig, readSession, oauthHeaders } from './_oauth.mjs'
import { resolveInstalledRepository, ProbeError, requirePersonalInstallation, personalInstallationRejection, isGitHubRateLimited, rateLimitHeaders } from './_installation-probe.mjs'

export function json(body, status = 200, rateHints = {}) {
  const headers=oauthHeaders()
  if(status===429)for(const name of ['Retry-After','X-RateLimit-Reset']){
    const value=rateHints[name]
    if(typeof value==='string'&&/^\d{1,12}$/.test(value))headers.set(name,value)
  }
  return Response.json(body, { status, headers })
}

export function validRepo(owner, repo) {
  return typeof owner === 'string' && /^[a-z\d-]{1,39}$/i.test(owner) &&
    typeof repo === 'string' && /^[a-z\d._-]{1,100}$/i.test(repo)
}

export function validNumber(number) {
  return Number.isSafeInteger(number) && number > 0
}

export async function github(path, token, init = {}) {
  return fetch('https://api.github.com' + path, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'LabourChain-PoC',
      Authorization: 'Bearer ' + token,
      ...init.headers,
    },
    signal: AbortSignal.timeout(10000),
  })
}

export async function githubError(response) {
  if (response.status === 401) return json({ error: 'GitHub 授权已失效，请重新登录', relogin: true }, 401)
  if(await isGitHubRateLimited(response))return json({error:'GitHub API 请求受限，请稍后重试'},429,rateLimitHeaders(response))
  if(response.status===403)return json({error:'GitHub 拒绝了此操作，请确认用户及 App 权限'},403)
  if (response.status === 404) return json({ error: '仓库或 Issue 不存在，或当前用户无权访问' }, 404)
  if (response.status === 410) return json({ error: '仓库 Issue 功能已关闭' }, 410)
  if (response.status === 422) return json({ error: 'GitHub 拒绝了提交内容，请检查格式或稍后再试' }, 422)
  return json({ error: 'GitHub 请求失败，HTTP ' + response.status }, 502)
}

export function repoPath(owner, repo) {
  return '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
}

/** User-to-server writes: require an explicit same-origin JSON request and installation membership. */
const MAX_WRITE_BYTES = 128 * 1024

export async function writeRequestBody(request,{profileImageUpload=false}={}) {
  if (request.method !== 'POST') return { error: json({ error: 'Method not allowed' }, 405) }
  let config
  try { config = oauthConfig(request) } catch { return { error: json({ error: 'GitHub 登录尚未配置' }, 503) } }
  if (new URL(request.url).origin !== config.origin ||
      request.headers.get('origin') !== config.origin ||
      request.headers.get('x-labourchain-write') !== '1' ||
      request.headers.get('sec-fetch-site') === 'cross-site') {
    return { error: json({ error: '写入请求来源校验失败' }, 403) }
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    return { error: json({ error: 'Only application/json is accepted' }, 415) }
  }
  const limit=profileImageUpload?1572864:MAX_WRITE_BYTES
  if(profileImageUpload&&!readSession(request)?.token)return {error:json({error:'请先登录 GitHub'},401)}
  const declared=request.headers.get('content-length')
  const length = Number(declared || '0')
  if(profileImageUpload&&declared!==null&&!/^\d+$/.test(declared))return {error:json({error:'请求长度无效'},400)}
  if (length > limit) return { error: json({ error: '请求内容过长' }, 413) }

  let body
  try {
    let raw
    if(profileImageUpload){
      if(!request.body)return {error:json({error:'JSON 格式错误'},400)}
      const reader=request.body.getReader(),chunks=[];let size=0
      try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();return {error:json({error:'请求内容过长'},413)}}chunks.push(value)}}finally{reader.releaseLock()}
      raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size))
    }else raw=await request.text()
    if (Buffer.byteLength(raw, 'utf8') > limit) return { error: json({ error: '请求内容过长' }, 413) }
    body = JSON.parse(raw)
    if(profileImageUpload&&body?.action!=='upload_profile_image')return {error:json({error:'无效图片上传操作'},400)}
  } catch {
    return { error: json({ error: 'JSON 格式错误' }, 400) }
  }
  return { body }
}

export async function writeContext(request, { dynamicInstallation = false, allowInitializationCheck = false, bindActor = false,profileImageUpload=false } = {}) {
  const parsed = await writeRequestBody(request,{profileImageUpload})
  if (parsed.error) return parsed
  const { body } = parsed
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      !validRepo(body.owner, body.repo)) return { error: json({ error: '仓库参数无效' }, 400) }

  const session = readSession(request)
  if (!session) return { error: json({ error: '请先登录 GitHub', relogin: true }, 401) }
  // Only the explicitly dispatched read-only initialization reconciliation is exempt.
  const readOnlyCheck=allowInitializationCheck&&body.action==='check_initialize'
  let personalActor
  if(!readOnlyCheck){
    try{personalActor=await requirePersonalInstallation({token:session.token})}
    catch(error){return {error:personalInstallationRejection(error)}}
  }
  if(bindActor){
    if(!Number.isSafeInteger(body.actorId)||body.actorId<=0)return {error:json({state:'invalid_actor',error:'请重新核验当前 GitHub 账号',outcomeUnknown:false},400)}
    if(personalActor?.id!==body.actorId)return {error:json({state:'actor_changed',error:'当前 GitHub 账号已变化，请重新核验',outcomeUnknown:false},403)}
  }
  let installation = process.env.GITHUB_INSTALLATION_ID, repositoryId
  if (dynamicInstallation) {
    try {
      const resolved = await resolveInstalledRepository({ owner: body.owner, repo: body.repo, metadataToken: session.token })
      installation = String(resolved.installationId)
      repositoryId=resolved.repositoryId
    } catch (error) {
      if (error instanceof ProbeError) return { error: json({ error: error.message }, error.status, error.rateLimitHeaders) }
      return { error: json({ error: 'Installation verification unavailable' }, 502) }
    }
  }
  if (!/^\d+$/.test(installation || '')) return { error: json({ error: 'App 安装配置不可用' }, 503) }

  const expected = (body.owner + '/' + body.repo).toLowerCase()
  try {
    for (let page = 1; page <= 5; page++) {
      const response = await github('/user/installations/' + installation +
        '/repositories?per_page=100&page=' + page, session.token)
      if (!response.ok) {
        if (response.status === 404) return { error: json({ error: '当前用户无权访问此 App 安装' }, 403) }
        return { error: await githubError(response) }
      }
      const data = await response.json()
      if (!Array.isArray(data.repositories)) return { error: json({ error: 'GitHub 安装仓库响应异常' }, 502) }
      const repository=data.repositories.find(item => item.full_name?.toLowerCase() === expected && item.private===false && (!dynamicInstallation||item.id===repositoryId))
      if (repository) return { body, token: session.token, repository, personalActor }
      if (data.repositories.length < 100) break
      if (page === 5) return { error: json({ error: '仓库列表超出验证上限' }, 409) }
    }
    return { error: json({ error: '此仓库不在用户授权的 App 安装范围内' }, 403) }
  } catch {
    return { error: json({ error: 'GitHub 权限检查暂不可用' }, 502) }
  }
}
