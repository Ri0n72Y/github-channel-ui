import {projectReadView,projectReadEvidence} from '../../repo-home/server/_project-read-evidence.mjs'
import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import {readRepo} from '../../github-access/server/_repository-access.mjs'
import { publicIssueReadAccess, issueGitHubGet, issueResponse, issueError, IssueAccessError } from '../../github-access/server/_issue-access.mjs'
import { validRepository } from '../../github-access/server/_installation-probe.mjs'
import { json } from '../../github-access/server/_github.mjs'

function exactIssue(item, owner, repo) {
  if (!Number.isSafeInteger(item?.number) || item.number < 1 ||
      typeof item?.title !== 'string' ||
      !Number.isSafeInteger(item?.comments) || item.comments < 0 ||
      typeof item?.html_url !== 'string') {
    throw new IssueAccessError('Invalid GitHub Issue response', 502)
  }
  try {
    const url = new URL(item.html_url)
    if (url.origin !== 'https://github.com' || url.username || url.password ||
        url.search || url.hash ||
        url.pathname.toLowerCase() !== ('/' + owner + '/' + repo + '/issues/' +
          item.number).toLowerCase()) throw Error('URL mismatch')
  } catch {
    throw new IssueAccessError('Invalid GitHub Issue URL', 502)
  }
  return { number: item.number, title: item.title,
    html_url: item.html_url, comments: item.comments }
}
const HAS_NEXT = /<[^>]+>;\s*rel="next"/i

/** @summary Read one explicitly selected installed public repo, with no fixed installation ID. */
export function createIssuesHandler({ readAccess = publicIssueReadAccess,
  githubGet = issueGitHubGet, projectRead = readRepo } = {}) {
  return {
    async fetch(request) {
      if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
      const p = new URL(request.url).searchParams
      const owner = p.get('owner'), repo = p.get('repo')
      if (!validRepository(owner, repo)) {
        return json({ error: 'Provide an exact GitHub repository owner and name' }, 400)
      }
      try {
        const view=projectReadView(request,'issues',['ready'],['owner','repo'])
        const access = await readAccess({ owner, repo, permissions: ['issues','contents'], request })
        const project=await requireProjectReady(access,owner,repo,{read:projectRead})
        const readiness=view?projectReadEvidence(access,owner,repo,project):null
        const issues = []
        const seen = new Set()
        for (let page = 1; page <= 5; page++) {
          const path = '/repos/' + encodeURIComponent(owner) + '/' +
            encodeURIComponent(repo) + '/issues?state=open&per_page=100&page=' + page
          const result = await githubGet(access, path)
          if (!Array.isArray(result?.data) || typeof result.link !== 'string') {
            throw new IssueAccessError('Invalid GitHub Issues page', 502)
          }
          for (const row of result.data) {
            if (row?.pull_request != null || row?.number===project.config.updates) continue
            const issue = exactIssue(row, owner, repo)
            if (seen.has(issue.number)) continue
            seen.add(issue.number)
            issues.push(issue)
          }
          if (!HAS_NEXT.test(result.link)) return issueResponse(readiness?{issues,readiness}:{issues}, '', access)
        }
        throw new IssueAccessError('GitHub Issues exceed the verified 500-item read window', 409)
      } catch (error) {
        return issueError(error)
      }
    },
  }
}
export default createIssuesHandler()
