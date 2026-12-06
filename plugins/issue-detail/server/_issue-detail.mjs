import {validIssueForPage} from '../src/domain.mjs'
import {projectReadView,projectReadEvidence} from '../../repo-home/server/_project-read-evidence.mjs'
import {requireProjectReady} from '../../repo-home/server/_venture-source.mjs'
import { publicIssueReadAccess, issueGitHubGet, issueQuery, issueResponse, issueError, IssueAccessError } from '../../github-access/server/_issue-access.mjs'

/** @summary Return an unmodified GitHub Issue for the URL-selected public repository. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405 })
    try {
      const { owner, repo, number } = issueQuery(request, { number: true })
      const view=projectReadView(request,'issue-detail',['initial'],['owner','repo','number'])
      const access = await publicIssueReadAccess({ owner, repo, permissions: ['issues','contents'], request })
      const project=await requireProjectReady(access,owner,repo)
      const path = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
        '/issues/' + number
      const { data } = await issueGitHubGet(access, path)
      if (!data || data.pull_request || data.number !== number) {
        return Response.json({ error: 'Issue not found' }, { status: 404 })
      }
      if(view==='initial'){
        if(!validIssueForPage(data)||typeof data.html_url!=='string'||data.html_url.toLowerCase()!==('https://github.com/'+owner+'/'+repo+'/issues/'+number).toLowerCase()||data.pull_request!=null)
          throw new IssueAccessError('Issue 身份或状态无法确认',502)
        const readiness=projectReadEvidence(access,owner,repo,project)
        const first=await issueGitHubGet(access,path+'/comments?per_page=100&page=1')
        if(!Array.isArray(first.data)||first.data.length>100)throw new IssueAccessError('Invalid comments response',502)
        return issueResponse({readiness,issue:data,operationsSource:project.config.updates===number,
          firstComments:{items:first.data,page:1,hasMore:/<[^>]+>;\s*rel="next"/i.test(first.link)}},'',access)
      }
      const response=issueResponse(data, '', access)
      if(project.config.updates===number)response.headers.set('X-LabourChain-Operations-Source','1')
      return response
    } catch (error) { return issueError(error) }
  },
}
