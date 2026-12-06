import { IssueAccessError } from '../../github-access/server/_issue-access.mjs'
import { paramsFor, publicAccessFor, pathFor, readRepo, reply, issueError } from '../../github-access/server/_repository-access.mjs'
import {projectReadView,projectReadEvidence} from '../../repo-home/server/_project-read-evidence.mjs'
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
        const view=projectReadView(request,'repo-channels',['ready'],['owner','repo'])
        if(new URL(request.url).searchParams.has('branch'))throw new IssueAccessError('Channel 只使用仓库实际默认分支',400)
        const base=pathFor(owner,repo),access=await accessFactory(owner,repo,undefined,request)
        const config=await requireProjectReady(access,owner,repo,{read})
        const {branch,headSha,fileSha}=config
        const evidence=view?{readiness:projectReadEvidence(access,owner,repo,config)}:{}
        if(config.sourceChannelConflict)throw new IssueAccessError('运营讨论存在频道标签冲突，请管理员核查',409,'source_invalid')
        if (!Array.isArray(config.namespaces.channel) ||
            config.namespaces.channel.length === 0) return reply({
          state: 'no_channels', channels: [], branch, headSha,fileSha,...evidence,
        }, 200, access)

        const labels=new Set(),exactLabels=new Set()
        for(let page=1;page<=10;page++){
          const result=await read(access,base+'/labels?per_page=100&page='+page)
          if(!Array.isArray(result?.data)||result.data.length>100||result.data.some(row=>typeof row?.name!=='string'||!row.name||labels.has(row.name.toLowerCase())))throw new IssueAccessError('频道标签无法完整核验',502)
          for(const row of result.data){if(labels.has(row.name.toLowerCase()))throw new IssueAccessError('频道标签重复',502);labels.add(row.name.toLowerCase());exactLabels.add(row.name)}
          if(!NEXT.test(result.link||''))break
          if(page===10||!result.data.length)throw new IssueAccessError('频道标签读取不完整',409)
        }
        const issues = []
        for (let page = 1; page <= maxPages; page++) {
          const result = await read(access, base +
            '/issues?state=open&sort=created&direction=desc&per_page=100&page=' + page)
          if (!Array.isArray(result?.data)||result.data.length>100) {
            throw new IssueAccessError('GitHub Open Issues 分页格式无效', 502)
          }
          issues.push(...result.data)
          const hasNext = NEXT.test(result.link || '')
          if (!hasNext) {
            let channels
            try {
              if(issues.some(issue=>issue?.number===config.config.updates&&issue.labels?.some(label=>typeof label?.name==='string'&&label.name.toLowerCase().startsWith('channel:'))))throw Error('运营讨论标签冲突')
              const candidates=issues.filter(issue=>issue?.number!==config.config.updates)
              if(candidates.some(issue=>issue?.pull_request==null&&(typeof issue?.html_url!=='string'||issue.html_url.toLowerCase()!==('https://github.com/'+owner+'/'+repo+'/issues/'+issue.number).toLowerCase())))throw Error('讨论来源无效')
              channels = selectChannelIssues(config,candidates).map(item=>({...item,labelReady:exactLabels.has(item.label)}))
            }
            catch { throw new IssueAccessError('GitHub Channel Issue 数据无效或重复', 502) }
            return reply({ state: 'ready', branch, headSha,fileSha,...evidence,
              channels, scannedIssues: issues.length, pages: page }, 200, access)
          }
          if (result.data.length === 0) throw new IssueAccessError(
            'GitHub 分页标识指向空页', 502)
        }
        // Never publish a potentially incorrect "newest" Channel from partial pages.
        return reply({ state: 'snapshot_incomplete', channels: [], branch,...evidence,
          headSha, scannedIssues: issues.length, pages: maxPages,
          error: 'Open Issues 分页超过有界读取上限，无法确定最新频道 Issue' }, 200, access)
      } catch (error) { return issueError(error) }
    },
  }
}

export default createRepoChannelsHandler()
