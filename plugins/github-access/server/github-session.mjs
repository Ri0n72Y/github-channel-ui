import {readCredentialScope,readQuotaWait,noteReadQuota,pendingRead} from './_read-quota.mjs'
import { oauthHeaders, readSession,topicReadEpochForSession } from './_oauth.mjs'
import { github } from './_issue-interaction.mjs'
import {inspectPersonalInstallation,isGitHubRateLimited,rateLimitHeaders} from './_installation-probe.mjs'
import { createGithubLogoutHandler } from './_github-logout.mjs'
const LOGIN = /^[a-z\d-]{1,39}$/i

/** @summary Validate only public GitHub identity fields; never forward OAuth credentials. */
export function publicGitHubProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.login !== 'string' || !LOGIN.test(value.login)) return null
  let avatarUrl = null
  if (typeof value.avatar_url === 'string') {
    try {
      const url = new URL(value.avatar_url)
      if (url.protocol === 'https:' && url.hostname === 'avatars.githubusercontent.com' &&
          !url.username && !url.password) avatarUrl = url.href
    } catch { /* Absent or unsafe avatars get a text fallback. */ }
  }
  return { login: value.login, avatarUrl,
    ...(Number.isSafeInteger(value.id)&&value.id>0?{id:value.id}:{}) }
}

/** @summary Report server-verified GitHub session identity without exposing a token. */
export function createGithubSessionHandler({ read = readSession, getUser = github, fetcher = (...args)=>fetch(...args), env = process.env } = {}) {
  return Object.freeze({
    async fetch(request) {
      const headers = oauthHeaders()
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers })
      let session
      try { session = read(request) }
      catch { return Response.json({ error: 'Session check unavailable' }, { status: 503, headers }) }
      if (!session) return Response.json({ authenticated: false }, { headers })
      const marker=topicReadEpochForSession(request,session)
      if(marker)headers.append('Set-Cookie',marker)
      try {
        const quotaFetcher=getUser===github?fetch:fetcher,scope=readCredentialScope(session.token)
        const wait=readQuotaWait(quotaFetcher,scope)
        if(wait)return Response.json({error:'GitHub Session service unavailable'},{status:429,headers:{...Object.fromEntries(headers),...wait}})
        // Coalesce this display-only check, without keeping settled identity or grants.
        const result=await pendingRead(quotaFetcher,'session-display|'+scope+'|'+String(env.GITHUB_APP_ID??''),async()=>{
          const response=await getUser('/user',session.token,{redirect:'manual'})
          if(response.status===401)return {body:{authenticated:false},status:200}
          if(await isGitHubRateLimited(response))return {body:{error:'GitHub Session service unavailable'},status:429,hints:noteReadQuota(response,{fetcher:quotaFetcher,scope,stage:'session',authentication:'session',hints:rateLimitHeaders(response)})}
          if(response.status!==200)return {body:{error:'GitHub Session service unavailable'},status:503}
          const actor=await response.json(),user=publicGitHubProfile(actor)
          if(!user)return {body:{error:'Invalid GitHub user profile'},status:502}
          const {status:_status,...accountInstallation}=await inspectPersonalInstallation({actor,fetcher:quotaFetcher,env,includeAction:true})
          return {body:{authenticated:true,user,accountInstallation},status:200}
        },()=>new Error('Session read busy'))
        if(result.hints)for(const [key,value] of Object.entries(result.hints))headers.set(key,value)
        return Response.json(result.body,{status:result.status,headers})

      } catch {
        return Response.json({ error: 'GitHub Session service unavailable' },
          { status: 503, headers })
      }
    },
  })
}
const sessionHandler = createGithubSessionHandler()
const logoutHandler = createGithubLogoutHandler()
/** @summary Share one Vercel function slot for OAuth session GET and isolated logout POST. */
export default Object.freeze({
  fetch(request) {
    const route = new URL(request.url).searchParams.get('__lc_route')
    return route === 'logout' ? logoutHandler.fetch(request) : sessionHandler.fetch(request)
  },
})
