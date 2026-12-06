import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import { publicIssueReadAccess, issueGitHubGet, issueQuery, issueResponse, issueError, IssueAccessError } from '../../github-access/server/_issue-access.mjs'

/** @summary Return the repository's original labourchain.config.yaml GitHub contents object. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405 })
    try {
      const { owner, repo } = issueQuery(request)
      const access = await publicIssueReadAccess({ owner, repo, permissions: ['issues','contents'], request })
      await requireProjectReady(access,owner,repo)
      const path = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
        '/contents/labourchain.config.yaml'
      let data
      try { ({ data } = await issueGitHubGet(access, path)) }
      catch (error) {
        if (error instanceof IssueAccessError && error.status === 404) {
          throw new IssueAccessError('Repository configuration file is missing', 422)
        }
        throw error
      }
      if (!data || Array.isArray(data) || data.type !== 'file' || data.encoding !== 'base64' ||
          typeof data.content !== 'string') {
        return Response.json({ error: 'Repository configuration is invalid' }, { status: 422 })
      }
      return issueResponse(data, '', access)
    } catch (error) { return issueError(error) }
  },
}
