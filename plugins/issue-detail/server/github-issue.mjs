import {publicIssueReadAccess,issueGitHubGet,issueResponse,issueError} from '../../github-access/server/_issue-access.mjs'
import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import { json, repoPath, validRepo, validNumber } from '../../github-access/server/_issue-interaction.mjs'

/** Read an Issue and the first 100 comments on explicit user request. No write token is used. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    const p = new URL(request.url).searchParams
    const owner = p.get('owner'), repo = p.get('repo'), issueNumber = Number(p.get('number'))
    if (!validRepo(owner, repo) || !validNumber(issueNumber)) {
      return json({ error: 'Issue 参数无效' }, 400)
    }
    try {
      const access=await publicIssueReadAccess({owner,repo,permissions:['issues','contents'],request})
      await requireProjectReady(access,owner,repo)
      const path = repoPath(owner, repo) + '/issues/' + issueNumber
      const {data:issue}=await issueGitHubGet(access,path)
      if (issue?.number!==issueNumber||issue.pull_request) return json({ error: '当前页面不支持 Pull Request' }, 404)
      const {data:comments}=await issueGitHubGet(access,path+'/comments?per_page=100&page=1')
      if (!Array.isArray(comments)) return json({ error: '评论数据异常' }, 502)
      return issueResponse({
        issue: {
          number: issue.number, title: issue.title, body: issue.body || '',
          state: issue.state, html_url: issue.html_url,
          user: { login: issue.user?.login || 'unknown' },
          comments: issue.comments,
        },
        comments: comments.map(item => ({
          id: item.id, body: item.body || '', html_url: item.html_url,
          created_at: item.created_at, user: { login: item.user?.login || 'unknown' },
        })),
      },'',access)
    } catch(error) {
      return issueError(error)
    }
  },
}
