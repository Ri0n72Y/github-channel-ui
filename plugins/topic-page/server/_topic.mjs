import {createHash} from 'node:crypto'
import {readSession} from '../../github-access/server/_oauth.mjs'
import { validTopicRepository, parseTopicYaml } from '../src/domain.mjs'
import {isGitHubRateLimited,rateLimitHeaders} from '../../github-access/server/_installation-probe.mjs'
import { TopicReadCacheBusyError } from '../src/topic-read-cache.mjs'

const GH = 'https://api.github.com'
// Only the server interprets the signed, origin-bound session cookie.
export function topicSessionToken(request){try{return readSession(request)?.token}catch{return undefined}}
export const topicCredentialScope=token=>token?'session:'+createHash('sha256').update(token).digest('hex'):'anonymous'
const waits=new WeakMap()
const numeric=value=>typeof value==='string'&&/^\d{1,12}$/.test(value)
const quotaKey=(token,resource)=>resource+'|'+(resource==='raw'?'anonymous':topicCredentialScope(token))
const quotaHeaders=(token,resource)=>({'X-LC-Topic-Quota-Mode':token?'session':'anonymous','X-LC-Topic-Quota-Resource':resource})
export function checkTopicQuota(fetcher,token,resource,stage,now=Date.now){
  const key=quotaKey(token,resource),map=waits.get(fetcher)
  const wait=map?.get(key)??map?.get('saturated')
  if(!wait)return
  const remaining=wait.until-now()
  if(remaining<=0){if(map.get(key)===wait)map.delete(key);else map.delete('saturated');return}
  throw Object.assign(new TopicFetchError((resource==='raw'?'Raw CDN':'GitHub API')+' 限流，请稍后重试',429,stage),{rateLimitHeaders:{...quotaHeaders(token,resource),'Retry-After':String(Math.ceil(remaining/1000)),...(wait.reset?{'X-RateLimit-Reset':wait.reset}:{})}})
}
export function recordTopicLimit(response,{fetcher,token,resource,stage,logger=console,now=Date.now}){
  const hints=rateLimitHeaders(response),time=now(),retry=hints['Retry-After'],reset=hints['X-RateLimit-Reset']
  let until=Math.max(numeric(retry)?time+Number(retry)*1000:0,numeric(reset)?Number(reset)*1000:0)
  if(until<=time)until=time+60000
  let map=waits.get(fetcher);if(!map){map=new Map();waits.set(fetcher,map)}
  for(const [key,value] of map)if(value.until<=time)map.delete(key)
  const key=quotaKey(token,resource),previous=map.get(key)
  if(!previous||previous.until<until){
    if(!previous&&map.size>=256){map.set('saturated',{until:Math.max(until,map.get('saturated')?.until??0)})}
    else map.set(key,{until,reset})
  }
  const diagnostic={event:'topic_upstream_rate_limit',status:response.status,stage,authentication:token?'session':'anonymous',resource}
  for(const [header,field] of [['x-ratelimit-limit','limit'],['x-ratelimit-remaining','remaining'],['x-ratelimit-reset','reset'],['retry-after','retryAfter']]){
    const value=response.headers.get(header);if(numeric(value))diagnostic[field]=value
  }
  const actualResource=response.headers.get('x-ratelimit-resource'),requestId=response.headers.get('x-github-request-id')
  if(actualResource&&/^[a-z_]{1,32}$/.test(actualResource))diagnostic.apiResource=actualResource
  if(requestId&&/^[a-zA-Z0-9:-]{1,100}$/.test(requestId))diagnostic.requestId=requestId
  logger.warn?.(diagnostic)
  return {...hints,...quotaHeaders(token,resource)}
}
export class TopicFetchError extends Error {
  constructor(message, status = 502, stage = 'source') {
    super(message); this.status = status; this.stage = stage
  }
}
const reply = (body, status = 200, hints = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store',...hints } })
export { reply }
export function requireTopicTarget(request, page = false) {
  const search = new URL(request.url).searchParams
  const owner = search.get('owner'), repo = search.get('repo')
  if (!validTopicRepository(owner, repo)) throw new TopicFetchError(
    'TopicPage 路由的仓库参数无效', 400, 'route')
  if (!page) return { owner, repo }
  const raw = search.get('page') || '1'
  if (!/^[1-9]\d*$/.test(raw) || +raw > 10) throw new TopicFetchError(
    'GitHub Topic Search 仅支持 1000 条可访问结果', 400, 'topic-search')
  return { owner, repo, page: Number(raw) }
}
export function repoPath(owner, repo, suffix = '') {
  return '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + suffix
}
/** @summary Fetch public GitHub resources with bounded timeouts and explicit rate-limit errors. */
export async function github(path, { fetcher = fetch, stage = 'source', token, logger=console, now=Date.now } = {}) {
  const resource=path.startsWith('/search/')?'search':'core'
  checkTopicQuota(fetcher,token,resource,stage,now)
  let response
  try {
    response = await fetcher(GH + path, { redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'LabourChain-TopicPage', ...(token?{Authorization:'Bearer '+token}:{}) } })
  } catch { throw new TopicFetchError('GitHub 网络请求未完成', 502, stage) }
  const limited = await isGitHubRateLimited(response)
  if (!response.ok) throw Object.assign(new TopicFetchError(
    limited ? 'GitHub API 限流，请稍后重试' : 'GitHub API HTTP ' + response.status,
    limited ? 429 : [400, 401, 403, 404, 422].includes(response.status) ?
      response.status : 502, stage),{rateLimitHeaders:limited?recordTopicLimit(response,{fetcher,token,resource,stage,logger,now}):{}})
  try { return await response.json() }
  catch { throw new TopicFetchError('GitHub 返回无效 JSON', 502, stage) }
}
export function encodedContent(value, stage) {
  if (!value || Array.isArray(value) || value.type !== 'file' ||
      value.encoding !== 'base64' || typeof value.content !== 'string' ||
      !Number.isInteger(value.size) || value.size > 1024 * 1024) {
    throw new TopicFetchError('仓库文件内容格式无效', 422, stage)
  }
  return Buffer.from(value.content.replace(/\s/g, ''), 'base64').toString('utf8')
}
export async function content(owner, repo, file, args = {}) {
  const pieces = file.split('/').map(encodeURIComponent).join('/')
  return encodedContent(await github(repoPath(owner, repo, '/contents/' + pieces),
    { ...args, stage: args.stage || 'source' }), args.stage || 'source')
}
export async function topicConfig(owner, repo, args) {
  const text = await content(owner, repo, 'topics.config.yaml', { ...args, stage: 'config' })
  try { return parseTopicYaml(text) }
  catch { throw new TopicFetchError('topics.config.yaml 格式或字段无效', 422, 'config') }
}
export async function publicRepository(owner, repo, args) {
  const repository = await github(repoPath(owner, repo),
    { ...args, stage: 'repository' })
  if (repository?.private !== false || repository.visibility!==undefined&&repository.visibility!=='public' || typeof repository.full_name !== 'string' ||
      repository.full_name.toLowerCase() !== (owner + '/' + repo).toLowerCase()) {
    throw new TopicFetchError('仅支持公开 GitHub 仓库', 404, 'repository')
  }
  return repository
}
export function topicError(error) {
  if (error instanceof TopicReadCacheBusyError)
    return reply({error:error.message,stage:error.stage,retryable:true},503)
  return reply({
    error: error instanceof TopicFetchError ? error.message : 'TopicPage 服务不可用',
    stage: error instanceof TopicFetchError ? error.stage : 'source',
    retryable: !(error instanceof TopicFetchError && [400, 404, 422].includes(error.status)),
  }, error instanceof TopicFetchError ? error.status : 502,error instanceof TopicFetchError&&error.status===429?error.rateLimitHeaders:{})
}
