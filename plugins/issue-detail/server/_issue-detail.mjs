import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import { publicIssueReadAccess, issueGitHubGet, issueQuery, issueResponse, issueError } from '../../github-access/server/_issue-access.mjs'

/** @summary Return an unmodified GitHub Issue for the URL-selected public repository. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405 })
    try {
      const { owner, repo, number } = issueQuery(request, { number: true })
      const access = await publicIssueReadAccess({ owner, repo, permissions: ['issues','contents'] })
      const project=await requireProjectReady(access,owner,repo)
      const path = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
        '/issues/' + number
      const { data } = await issueGitHubGet(access, path)
      if (!data || data.pull_request || data.number !== number) {
        return Response.json({ error: 'Issue not found' }, { status: 404 })
      }
      const response=issueResponse(data, '', access)
      if(project.config.updates===number)response.headers.set('X-LabourChain-Operations-Source','1')
      return response
    } catch (error) { return issueError(error) }
  },
}
