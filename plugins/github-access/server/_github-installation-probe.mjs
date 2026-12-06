import { oauthConfig, oauthHeaders, readSession, validOrigin } from './_oauth.mjs'
import { inspectInstallation, ProbeError } from './_installation-probe.mjs'

function json(data, status = 200, hints = {}) {
  return Response.json(data, { status, headers: {...Object.fromEntries(new Headers(oauthHeaders())),...hints} })
}

/** Experimental read-only endpoint; does not install an App or change its repository scope. */
export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    let config
    try { config = oauthConfig(request) }
    catch { return json({ error: 'GitHub OAuth is not configured' }, 503) }
    if (!validOrigin(request, config.origin)) return json({ error: 'Invalid request origin' }, 400)
    const session = readSession(request)
    if (!session) return json({ error: 'GitHub login required', relogin: true }, 401)
    const params = new URL(request.url).searchParams
    try {
      const result = await inspectInstallation({ owner: params.get('owner'), repo: params.get('repo'), metadataToken: session.token })
      return json(result)
    } catch (error) {
      if (error instanceof ProbeError) return json({ error: error.message, ...(error.state ? {state:error.state} : {}) }, error.status,error.status===429?error.rateLimitHeaders:{})
      return json({ error: 'Installation verification unavailable' }, 502)
    }
  },
}
