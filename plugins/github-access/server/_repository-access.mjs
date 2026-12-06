import { issueReadAccess, publicIssueReadAccess, repositoryAccessHeaders, IssueAccessError, issueError, readAuthorizationHeaders,checkSharedReadQuota,sharedReadLimit } from './_issue-access.mjs'
import { validRepository, isGitHubRateLimited, rateLimitHeaders } from './_installation-probe.mjs'
export { issueError }
export const pathFor = (owner, repo) => '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
export function paramsFor(request, pagination = false) {
  const p = new URL(request.url).searchParams, owner = p.get('owner'), repo = p.get('repo')
  const branch = p.get('branch') || 'main'
  if (!validRepository(owner, repo) || branch.length > 180 ||
    !/^[a-z\d][a-z\d._/-]*$/i.test(branch) || branch.includes('..') ||
    branch.includes('//') || branch.endsWith('/') || branch.endsWith('.lock')) {
    throw new IssueAccessError('仓库或展示分支参数无效', 400)
  }
  const raw = p.get('page') || '1'
  if (pagination && (!/^[1-9]\d*$/.test(raw) || Number(raw) > 100000)) throw new IssueAccessError('分页参数无效', 400)
  return { owner, repo, branch, page: pagination ? Number(raw) : 1 }
}
export const accessFor = (owner, repo, permissions) => issueReadAccess({ owner, repo, permissions })
export const publicAccessFor = (owner, repo, permissions, request) => publicIssueReadAccess({ owner, repo, permissions, request })
export async function repoFetch(fetcher, token, path, init = {}, missing = false,quota) {
  if(quota)checkSharedReadQuota(fetcher,quota.scope)
  let response
  try {
    response = await fetcher('https://api.github.com' + path, {
      ...init, redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'LabourChain-RepoHome',
        ...(token ? { Authorization: 'Bearer ' + token } : {}), ...init.headers },
    })
  } catch { throw new IssueAccessError('GitHub 网络请求失败', 502) }
  if (response.status === 404 && missing) return null
  if (!response.ok) {
    const limited = await isGitHubRateLimited(response)
    const status = limited ? 429 : response.status === 404 ? 404 : response.status === 401 ? 401 :
      response.status === 403 ? 403 : response.status === 409 ? 409 : response.status === 422 ? 422 : 502
    let explanation = ''
    if ([403, 409, 422].includes(status)) {
      try {
        const details = await response.clone().json()
        if (typeof details?.message === 'string') explanation = details.message.trim().slice(0, 180)
      } catch { /* Upstream may not return a JSON error body. */ }
    }
    const title = status === 422 ? 'GitHub 校验失败（422）' :
      status === 409 ? ((init.method||'GET').toUpperCase()==='GET'?'GitHub 读取冲突（409）':'GitHub 写入冲突（409）') :
      status === 403 ? 'GitHub 权限或分支规则拒绝请求（403）' :
      'GitHub 仓库 API 拒绝请求（' + status + '）'
    throw Object.assign(new IssueAccessError(limited ? 'GitHub API 已限流' :
      title + (explanation ? '：' + explanation : ''), status),
      { rateLimitHeaders: limited ? quota?sharedReadLimit(response,fetcher,quota.scope,'repository-read',quota.mode):rateLimitHeaders(response) : {} })
  }
  try { return { data: await response.json(), link: response.headers.get('link') || '' } }
  catch { throw new IssueAccessError('GitHub 返回了无效 JSON', 502) }
}
export async function readRepo(access, path, missing = false) {
  const headers = readAuthorizationHeaders(access, path)
  if (access.repository && typeof access.owner==='string' && typeof access.repo==='string' &&
      (access.repositoryAccess==='installed'||access.repositoryAccess==='unconfirmed') && path===pathFor(access.owner,access.repo) &&
      access.repository.private===false && Number.isSafeInteger(access.repository.id) && access.repository.id>0 &&
      access.repository.full_name?.toLowerCase()===(access.owner+'/'+access.repo).toLowerCase()) {
    return { data: access.repository, link: '' }
  }
  return repoFetch(access.fetcher, access.token, path, { headers }, missing,access.quotaScope?{scope:access.quotaScope,mode:access.quotaMode}:undefined)
}
export async function readText(access, path, {completeUtf8=false,read=readRepo}={}) {
  const result = await read(access, path, true)
  if (!result) return null
  const d = result.data
  if (d.type !== 'file' || d.encoding !== 'base64' || typeof d.content !== 'string' ||
    !Number.isFinite(d.size) || d.size > 1024 * 1024) throw new IssueAccessError('GitHub 文件格式或大小无效', 422)
  const raw=d.content.replace(/\s/g,'')
  const bytes=Buffer.from(raw,'base64')
  if (completeUtf8) {
    if (!Number.isSafeInteger(d.size) || d.size<0 || bytes.length!==d.size ||
        bytes.toString('base64')!==raw || typeof d.path!=='string' ||
        !d.path.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/[\\\u0000-\u001f\u007f]/.test(part)))
      throw new IssueAccessError('README 内容不完整或路径无效，请查看 GitHub 原文',422)
    try { return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),path:d.path,sha:d.sha} }
    catch { throw new IssueAccessError('README 编码无效，请查看 GitHub 原文',422) }
  }
  return { text: bytes.toString('utf8'), path: d.path, sha: d.sha }
}
export function reply(data, status = 200, access) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...repositoryAccessHeaders(access) } })
}

/** Retain bounded read-failure information when a composite GET has partial data. */
export function readFailureDetails(error) {
  const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:502
  const headers=status===429?error.rateLimitHeaders??{}:{}
  const numeric=value=>typeof value==='string'&&/^\d{1,12}$/.test(value)
  return {status,error:error instanceof Error?error.message:'GitHub 读取失败',
    ...(numeric(headers['Retry-After'])?{retryAfter:headers['Retry-After']}:{}),
    ...(numeric(headers['X-RateLimit-Reset'])?{rateLimitReset:headers['X-RateLimit-Reset']}:{})}
}
