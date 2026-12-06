import { readSession, oauthHeaders } from './_oauth.mjs'
import { resolveInstalledRepository, ProbeError, validRepository, requirePersonalInstallation, personalInstallationRejection, isGitHubRateLimited, rateLimitHeaders } from './_installation-probe.mjs'
import { github, githubError, repoPath } from './_issue-interaction.mjs'

function json(body, status = 200, hints = {}) {
  return Response.json(body, { status, headers: {...Object.fromEntries(new Headers(oauthHeaders())),...hints} })
}

/** @summary Confirm the OAuth user's identity and membership in this repository's current App installation. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    const params = new URL(request.url).searchParams
    const owner = params.get('owner'), repo = params.get('repo')
    if (!validRepository(owner, repo)) return json({ error: 'Invalid repository' }, 400)
    let session
    try { session = readSession(request) }
    catch { return json({ error: 'GitHub login configuration unavailable' }, 503) }
    if (!session) return json({ error: '请先完成 GitHub OAuth 登录', relogin: true }, 401)

    try {
      let actor
      try{actor=await requirePersonalInstallation({token:session.token})}
      catch(error){return personalInstallationRejection(error)}
      const {id,login}=actor
      const resolved = await resolveInstalledRepository({ owner, repo, metadataToken: session.token })
      const fullName = (owner + '/' + repo).toLowerCase()
      let found
      for (let page = 1; page <= 5; page++) {
        const response = await github('/user/installations/' + resolved.installationId +
          '/repositories?per_page=100&page=' + page, session.token)
        if (response.status === 404) break
        if (!response.ok) {
          if(await isGitHubRateLimited(response))return json({error:'GitHub API 请求受限，请稍后重试',state:'rate_limited'},429,rateLimitHeaders(response))
          return githubError(response)
        }
        const data = await response.json()
        if (!Array.isArray(data.repositories)) return json({ error: 'GitHub repository response invalid' }, 502)
        found = data.repositories.find(item => item.full_name?.toLowerCase() === fullName &&
          item.private === false && item.id===resolved.repositoryId)
        if (found || data.repositories.length < 100) break
        if (page === 5) return json({ error: 'Repository verification exceeded 500 items' }, 409)
      }
      const p = found?.permissions
      const permissions = p ? {
        admin: p.admin === true, maintain: p.maintain === true, push: p.push === true,
        triage: p.triage === true, pull: p.pull === true,
      } : null
      return json({ user: { id, login },
        repository: { full_name: owner + '/' + repo, accessible: Boolean(found), permissions } })
    } catch (error) {
      if (error instanceof ProbeError) return json({ error: error.message, ...(error.state?{state:error.state}:{}) }, error.status,error.status===429?error.rateLimitHeaders:{})
      return json({ error: 'GitHub verification service unavailable' }, 502)
    }
  },
}
