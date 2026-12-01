import { IssueAccessError } from '../../github-access/server/_issue-access.mjs'
import { paramsFor, publicAccessFor, pathFor, readRepo, reply, issueError } from '../../github-access/server/_repository-access.mjs'
import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import { selectChannelIssues } from '../src/domain.mjs'

const NEXT = /<[^>]+>;\s*rel="next"/
const MAX_ISSUE_PAGES = 10

/** @summary Read effective Venture Channel configuration and complete Open Issue pages without writes. */
export function createRepoChannelsHandler({
  accessFactory = publicAccessFor, read = readRepo, maxPages = MAX_ISSUE_PAGES,
} = {}) {
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 50) {
    throw new Error('Invalid Channel pagination limit')
  }
  return {
    async fetch(request) {
      if (request.method !== 'GET') return reply({ error: 'Method not allowed' }, 405)
      try {
        const {owner,repo}=paramsFor(request)
        if(new URL(request.url).searchParams.has('branch'))throw new IssueAccessError('Channel 只使用仓库实际默认分支',400)
        const base=pathFor(owner,repo),access=await accessFactory(owner,repo)
        const config=await requireProjectReady(access,owner,repo,{read})
        const {branch,headSha}=config
        if(config.sourceChannelConflict)throw new IssueAccessError('运营讨论存在频道标签冲突，请管理员核查',409,'source_invalid')
        if (!Array.isArray(config.namespaces.channel) ||
            config.namespaces.channel.length === 0) return reply({
          state: 'no_channels', channels: [], branch, headSha,
        }, 200, access)

        const issues = []
        for (let page = 1; page <= maxPages; page++) {
          const result = await read(access, base +
            '/issues?state=open&sort=created&direction=desc&per_page=100&page=' + page)
          if (!Array.isArray(result?.data)) {
            throw new IssueAccessError('GitHub Open Issues 分页格式无效', 502)
          }
          issues.push(...result.data)
          const hasNext = NEXT.test(result.link || '')
          if (!hasNext) {
            let channels
            try { channels = selectChannelIssues(config, issues.filter(issue=>issue?.number!==config.config.updates)) }
            catch { throw new IssueAccessError('GitHub Channel Issue 数据无效或重复', 502) }
            return reply({ state: 'ready', branch, headSha,
              channels, scannedIssues: issues.length, pages: page }, 200, access)
          }
          if (result.data.length === 0) throw new IssueAccessError(
            'GitHub 分页标识指向空页', 502)
        }
        // Never publish a potentially incorrect "newest" Channel from partial pages.
        return reply({ state: 'snapshot_incomplete', channels: [], branch,
          headSha, scannedIssues: issues.length, pages: maxPages,
          error: 'Open Issues 分页超过有界读取上限，无法确定最新频道 Issue' }, 200, access)
      } catch (error) { return issueError(error) }
    },
  }
}

export default createRepoChannelsHandler()
