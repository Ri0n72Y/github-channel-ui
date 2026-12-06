import { validLoginReturnPath } from '../../repo-issues/src/target.mjs'
export { validLoginReturnPath }
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const FLOW_COOKIE = '__Host-lc-oauth'
export const SESSION_COOKIE = '__Host-lc-session'
export const TOPIC_READ_EPOCH_COOKIE='__Host-lc-topic-read-epoch'
export const FLOW_TTL_SECONDS = 600
const SESSION_TTL_SECONDS = 8 * 60 * 60

const CALLBACK_PATH = '/api/github-callback'

/** Credentials are independent of the host's domain configuration. */
export function oauthCredentials() {
  const clientId = process.env.GITHUB_APP_CLIENT_ID
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET
  const secret = process.env.GITHUB_OAUTH_COOKIE_KEY
  if (!clientId || !clientSecret || !secret) throw new Error('GitHub OAuth environment incomplete')
  const key = Buffer.from(secret, 'base64url')
  if (key.length !== 32 || key.toString('base64url') !== secret) throw new Error('Invalid GitHub OAuth cookie key')
  return { clientId, clientSecret, key }
}

function validHttpsOrigin(origin) {
  if (typeof origin !== 'string') return false
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' && url.origin === origin &&
      !url.username && !url.password
  } catch { return false }
}

// The Vercel ingress sets X-Forwarded-Host to the routed Host and prevents
// end-user injection of that header. Do not trust these headers on other hosts.
// https://vercel.com/docs/headers/request-headers
// https://vercel.com/changelog/protection-against-react-router-vulnerability-cve-2025-31137
function routedProductionOrigin(request) {
  if (!request) return null
  const host = request.headers.get('host'), routed = request.headers.get('x-forwarded-host')
  if (!host || !routed || host.toLowerCase() !== routed.toLowerCase() ||
      request.headers.get('x-forwarded-proto') !== 'https') return null
  // Only canonical DNS names served over normal HTTPS; no port, IP, credentials,
  // path, forwarded list or parser-normalized alternative host spelling.
  if (routed.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(routed)) return null
  const origin = 'https://' + routed.toLowerCase()
  try {
    const url = new URL(request.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.origin !== origin) return null
    return origin
  } catch { return null }
}

/** Only a Vercel production request with matching routed evidence is allowed.
 * Never infer the host from Origin, Referer, Forwarded, or an arbitrary request URL.
 */
export function oauthConfig(request) {
  const credentials = oauthCredentials()
  if (process.env.VERCEL !== '1' || process.env.VERCEL_ENV !== 'production')
    throw new Error('Trusted production OAuth origin unavailable')
  const origin = routedProductionOrigin(request)
  return {...credentials, origin, callbackUrl:origin ? origin + CALLBACK_PATH : null}
}

/** Seal short-lived OAuth state and session values; authenticate their purpose with AES-GCM. */
export function seal(value, purpose, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from('labourchain:' + purpose))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), encrypted.toString('base64url'),
    cipher.getAuthTag().toString('base64url')].join('.')
}

export function unseal(value, purpose, key) {
  try {
    const parts = value?.split('.')
    if (parts?.length !== 4 || parts[0] !== 'v1') return null
    const iv = Buffer.from(parts[1], 'base64url')
    const tag = Buffer.from(parts[3], 'base64url')
    if (iv.length !== 12 || tag.length !== 16) return null
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from('labourchain:' + purpose))
    decipher.setAuthTag(tag)
    const json = Buffer.concat([decipher.update(Buffer.from(parts[2], 'base64url')),
      decipher.final()]).toString('utf8')
    return JSON.parse(json)
  } catch {
    return null
  }
}

export function cookieValue(request, name) {
  const cookies = request.headers.get('cookie') || ''
  const part = cookies.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))
  return part?.slice(name.length + 1) || ''
}

export function cookieHeader(name, value, maxAge) {
  return name + '=' + value + '; Path=/; Max-Age=' + maxAge +
    '; HttpOnly; Secure; SameSite=Lax'
}

// This readable, opaque, per-session marker is ONLY a client-side wait
// namespace. It cannot authenticate, authorize, decrypt or identify a user.
export function topicReadEpochCookie(sealedCookie,key,seconds){
  const epoch=sealedCookie?createHmac('sha256',key).update('topic-read-epoch\0'+sealedCookie).digest('base64url'):''
  return TOPIC_READ_EPOCH_COOKIE+'='+epoch+'; Path=/; Max-Age='+seconds+'; Secure; SameSite=Lax'
}
export function topicReadEpochForSession(request,session){
  try{
    const sealed=cookieValue(request,SESSION_COOKIE),{key}=oauthConfig(request)
    if(!sealed||!Number.isFinite(session?.exp))return null
    const seconds=Math.max(0,Math.floor((session.exp-Date.now())/1000))
    if(!seconds)return null
    const marker=topicReadEpochCookie(sealed,key,seconds)
    return cookieValue(request,TOPIC_READ_EPOCH_COOKIE)===marker.split(';')[0].split('=')[1]?null:marker
  }catch{return null}
}
export function oauthHeaders() {
  return new Headers({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  })
}

export function validOrigin(request, origin) {
  return typeof origin === 'string' && new URL(request.url).origin === origin
}

export function newFlow(key, returnPath = '/', origin) {
  if(!validHttpsOrigin(origin))throw new Error('Invalid OAuth flow origin')
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const cookie = seal({ state, verifier, origin, redirectUri:origin+CALLBACK_PATH, returnPath: validLoginReturnPath(returnPath),
    exp: Date.now() + FLOW_TTL_SECONDS * 1000 },
    'oauth', key)
  return { state, challenge, cookie }
}

export function readFlow(request, key, state, origin) {
  const flow = unseal(cookieValue(request, FLOW_COOKIE), 'oauth', key)
  if (!validOrigin(request,origin) || !flow || flow.origin!==origin || flow.redirectUri!==origin+CALLBACK_PATH || typeof flow.exp !== 'number' || flow.exp <= Date.now() ||
      typeof flow.state !== 'string' || typeof state !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(flow.verifier || '')) return null
  const got = Buffer.from(state)
  const expected = Buffer.from(flow.state)
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null
  return flow
}

/** Store only an encrypted, expiry-bounded user access token; no refresh tokens in cookies. */
export function sessionCookie(token, expiresIn, key, origin) {
  const lifetime = Math.min(SESSION_TTL_SECONDS, Number(expiresIn ?? SESSION_TTL_SECONDS))
  if (!Number.isFinite(lifetime) || lifetime <= 0 || !token ||
      typeof token !== 'string') throw new Error('Invalid GitHub user token')
  const seconds = Math.floor(lifetime)
  if(!validHttpsOrigin(origin))throw new Error('Invalid session origin')
  const value = seal({ token, origin, exp: Date.now() + seconds * 1000 }, 'session', key)
  if (value.length > 3800) throw new Error('GitHub user session too large')
  return cookieHeader(SESSION_COOKIE, value, seconds)
}

export function readSession(request) {
  const { key,origin } = oauthConfig(request)
  if(!validOrigin(request,origin))return null
  const session = unseal(cookieValue(request, SESSION_COOKIE), 'session', key)
  if (!session || session.origin!==origin || typeof session.token !== 'string' ||
      typeof session.exp !== 'number' || session.exp <= Date.now()) return null
  return session
}
