import { open, seal } from './crypto'
import { type Def, hostsOf, held } from './connections'
import { allowedHost, fill } from './fill'
import { b64url, type Env, now, token } from './util'

// Signing in to a service for the owner: OAuth 2.1 with PKCE, the vault's own
// address as the redirect. For an MCP server the vault finds the sign-in itself
// (RFC 9728 protected resource metadata, then RFC 8414 authorisation server
// metadata) and registers itself (RFC 7591) when the service allows it; else it
// asks the owner for a client id and secret. The same steps mine takes
// (desktop/src/main/connections/oauth.ts), with the vault in mine's place.

export type OAuthClient = { id: string; secret?: string }
export type AuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic'
export type Tokens = { access: string; refresh?: string; expires?: number; scope?: string; tokenUrl: string; client: OAuthClient; method: AuthMethod; resource?: string }

type AsMeta = {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint?: string
  code_challenge_methods_supported?: string[]
  token_endpoint_auth_methods_supported?: string[]
  scopes_supported?: string[]
  authorization_response_iss_parameter_supported?: boolean
}

/** The service needs the owner to register the vault with it and paste the client id here. */
export class NeedsClient extends Error {
  constructor(message: string, public signIn: string, public redirect: string) {
    super(message)
  }
}

const TIMEOUT = 20_000
const STATE_MS = 10 * 60_000
export const OAUTH_COOKIE = '__Host-vault-oauth'

async function getJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
    return r.ok ? await r.json() : null
  } catch {
    return null
  }
}

async function asMetadata(issuer: string): Promise<AsMeta | null> {
  const i = new URL(issuer)
  const path = i.pathname === '/' ? '' : i.pathname.replace(/\/$/, '')
  const tries = path
    ? [`${i.origin}/.well-known/oauth-authorization-server${path}`, `${i.origin}/.well-known/openid-configuration${path}`, `${i.origin}${path}/.well-known/openid-configuration`]
    : [`${i.origin}/.well-known/oauth-authorization-server`, `${i.origin}/.well-known/openid-configuration`]
  for (const t of tries) {
    const m = await getJson(t)
    if (m?.authorization_endpoint && m?.token_endpoint) return m as AsMeta
  }
  return null
}

const canonical = (url: string) => {
  const u = new URL(url)
  u.hash = ''
  return u.toString()
}

export async function discoverMcp(url: string): Promise<{ as: AsMeta; resource: string; scopes?: string[] }> {
  let www = ''
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mine vault', version: '0.1.0' } } }),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT),
    })
    www = r.headers.get('www-authenticate') ?? ''
    await r.body?.cancel()
  } catch (err) {
    throw new Error(`Couldn’t reach ${new URL(url).host}: ${(err as Error).message}`)
  }
  const u = new URL(url)
  const hinted = www.match(/resource_metadata="([^"]+)"/)?.[1]
  const challenged = www.match(/scope="([^"]+)"/)?.[1]
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')
  let prm: any = null
  for (const t of hinted && /^https:\/\//i.test(hinted) ? [hinted] : [`${u.origin}/.well-known/oauth-protected-resource${path}`, `${u.origin}/.well-known/oauth-protected-resource`]) {
    prm = await getJson(t)
    if (prm?.authorization_servers?.length) break
    prm = null
  }
  const issuer: string = prm?.authorization_servers?.[0] ?? u.origin
  if (!/^https:\/\//i.test(issuer)) throw new Error(`${u.host}’s sign-in isn’t on https.`)
  const as = await asMetadata(issuer)
  if (!as) throw new Error(`${u.host} doesn’t say how to sign in.`)
  if (as.issuer && as.issuer.replace(/\/$/, '') !== issuer.replace(/\/$/, '')) throw new Error(`${u.host}’s sign-in details don’t match who it says signs people in.`)
  if (![as.authorization_endpoint, as.token_endpoint].every((e) => /^https:\/\//i.test(e))) throw new Error(`${u.host}’s sign-in isn’t on https.`)
  const scopes = challenged ? challenged.split(/\s+/) : prm?.scopes_supported?.length ? prm.scopes_supported : undefined
  return { as, resource: prm?.resource ?? canonical(url), scopes }
}

// --- clients ---------------------------------------------------------------------

const clientWhere = (k: string) => `client:${k}`

async function getClient(env: Env, key: CryptoKey, k: string): Promise<{ client: OAuthClient; method?: AuthMethod } | null> {
  const row = await env.DB.prepare('SELECT v FROM clients WHERE k = ?').bind(k).first<string>('v')
  if (!row) return null
  try {
    return JSON.parse(await open(key, clientWhere(k), row))
  } catch {
    return null
  }
}

async function putClient(env: Env, key: CryptoKey, k: string, v: { client: OAuthClient; method?: AuthMethod }) {
  await env.DB.prepare('INSERT INTO clients (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, await seal(key, clientWhere(k), JSON.stringify(v))).run()
}

/** The owner's own client id and secret for a sign-in, typed in on the connect page. */
export async function saveOwnerClient(env: Env, key: CryptoKey, signIn: string, client: OAuthClient) {
  await putClient(env, key, `owner:${signIn}`, { client })
}

export const hasOwnerClient = async (env: Env, signIn: string) => !!(await env.DB.prepare('SELECT 1 FROM clients WHERE k = ?').bind(`owner:${signIn}`).first())

function pickMethod(methods: string[], secret: boolean): AuthMethod {
  if (!secret) return 'none'
  return methods.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic'
}

async function clientFor(env: Env, key: CryptoKey, as: AsMeta, redirect: string): Promise<{ client: OAuthClient; method: AuthMethod }> {
  const methods = as.token_endpoint_auth_methods_supported ?? ['client_secret_basic']
  const mine = await getClient(env, key, `owner:${as.issuer}`)
  if (mine?.client.id) return { client: mine.client, method: pickMethod(methods, !!mine.client.secret) }
  if (as.registration_endpoint && /^https:\/\//i.test(as.registration_endpoint)) {
    const k = `dcr:${as.issuer}:${redirect}`
    const saved = await getClient(env, key, k)
    if (saved?.method) return saved as { client: OAuthClient; method: AuthMethod }
    const method: AuthMethod = methods.includes('none') ? 'none' : methods.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic'
    const r = await fetch(as.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'mine vault',
        client_uri: 'https://mine.computer',
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: method,
        application_type: 'web',
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT),
    })
    if (r.ok) {
      const j = (await r.json()) as { client_id: string; client_secret?: string }
      const out = { client: { id: String(j.client_id), secret: j.client_secret ? String(j.client_secret) : undefined }, method: j.client_secret ? method : ('none' as AuthMethod) }
      await putClient(env, key, k, out)
      return out
    }
  }
  throw new NeedsClient(`${new URL(as.issuer).host} only lets apps sign in once they’re registered with it.`, as.issuer, redirect)
}

// --- signing in ------------------------------------------------------------------

/** The MCP server's address, filled from what the vault holds. */
export async function mcpUrl(env: Env, key: CryptoKey, id: string, d: Def) {
  const values = await held(env, key, id)
  const url = fill(d.base, values)
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new Error('Its address isn’t complete yet.')
  }
  if (!allowedHost(u, hostsOf(d, values))) throw new Error('Its address isn’t one of its hosts.')
  return url
}

const sha = async (s: string) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

/** Where to send the owner's browser to sign in, and the state cookie that ties the answer to this browser. */
export async function startSignIn(env: Env, key: CryptoKey, origin: string, id: string, d: Def): Promise<{ to: string; state: string }> {
  const redirect = `${origin}/oauth/callback`
  let authorize: string, tokenUrl: string, scopes: string[] | undefined, resource: string | undefined, issuer: string | undefined, issRequired = false
  let client: OAuthClient, method: AuthMethod
  if (d.oauth?.mcp) {
    const disc = await discoverMcp(await mcpUrl(env, key, id, d))
    if (disc.as.code_challenge_methods_supported && !disc.as.code_challenge_methods_supported.includes('S256')) throw new Error('That service doesn’t support a safe sign-in (PKCE).')
    ;({ client, method } = await clientFor(env, key, disc.as, redirect))
    authorize = disc.as.authorization_endpoint
    tokenUrl = disc.as.token_endpoint
    resource = disc.resource
    issuer = disc.as.issuer
    issRequired = !!disc.as.authorization_response_iss_parameter_supported
    scopes = d.oauth.scopes?.length ? d.oauth.scopes : disc.scopes
    if (scopes && disc.as.scopes_supported?.includes('offline_access') && !scopes.includes('offline_access')) scopes = [...scopes, 'offline_access']
  } else {
    const signIn = d.oauth!.token!
    const mine = await getClient(env, key, `owner:${signIn}`)
    if (!mine?.client.id) throw new NeedsClient('This service needs the vault registered with it first.', signIn, redirect)
    client = mine.client
    method = client.secret ? 'client_secret_post' : 'none'
    authorize = d.oauth!.authorize!
    tokenUrl = signIn
    scopes = d.oauth!.scopes
  }
  const verifier = token(32)
  const state = token(16)
  const at = new URL(authorize)
  const q: Record<string, string> = {
    response_type: 'code',
    client_id: client.id,
    redirect_uri: redirect,
    state,
    code_challenge: await sha(verifier),
    code_challenge_method: 'S256',
    ...(scopes?.length ? { scope: scopes.join(' ') } : {}),
    ...(resource ? { resource } : {}),
    ...(d.oauth?.mcp ? {} : d.oauth?.extra),
  }
  for (const [k, v] of Object.entries(q)) at.searchParams.set(k, v)
  const pending = { verifier, redirect, tokenUrl, client, method, resource, issuer, issRequired }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE expires < ?').bind(now()),
    env.DB.prepare('INSERT INTO oauth_states (state, connection, v, expires) VALUES (?, ?, ?, ?)').bind(await sha(state), id, await seal(key, `state:${id}`, JSON.stringify(pending)), now() + STATE_MS),
  ])
  return { to: at.toString(), state }
}

async function tokenRequest(tokenUrl: string, client: OAuthClient, method: AuthMethod, params: Record<string, string>): Promise<any> {
  const body = new URLSearchParams(params)
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
  if (method === 'client_secret_basic' && client.secret) headers.authorization = 'Basic ' + btoa(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`)
  else {
    body.set('client_id', client.id)
    if (method === 'client_secret_post' && client.secret) body.set('client_secret', client.secret)
  }
  const r = await fetch(tokenUrl, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
  const text = await r.text()
  let j: any
  try {
    j = JSON.parse(text)
  } catch {
    j = Object.fromEntries(new URLSearchParams(text))
  }
  // only the service's error code: its description could echo what was sent
  if (!r.ok || !j.access_token) throw new Error(`The sign-in didn’t finish (${typeof j.error === 'string' ? j.error.slice(0, 60) : r.status}).`)
  return j
}

const toTokens = (j: any, base: Omit<Tokens, 'access' | 'refresh' | 'expires' | 'scope'>, old?: Tokens): Tokens => ({
  ...base,
  access: String(j.access_token),
  refresh: j.refresh_token ? String(j.refresh_token) : old?.refresh,
  expires: j.expires_in ? now() + Number(j.expires_in) * 1000 : undefined,
  scope: j.scope ? String(j.scope) : old?.scope,
})

const TOKENS = '$oauth'
const tokensWhere = (id: string) => `secret:${id}:${TOKENS}`

async function saveTokens(env: Env, key: CryptoKey, id: string, t: Tokens) {
  await env.DB.prepare('INSERT INTO secrets (connection, k, v) VALUES (?, ?, ?) ON CONFLICT (connection, k) DO UPDATE SET v = excluded.v').bind(id, TOKENS, await seal(key, tokensWhere(id), JSON.stringify(t))).run()
}

/** GET /oauth/callback: the service sends the owner's browser back with a code. */
export async function finishSignIn(env: Env, key: CryptoKey, url: URL, cookieState: string | undefined): Promise<string> {
  const state = url.searchParams.get('state') ?? ''
  if (!state || state !== cookieState) throw new Error('That sign-in didn’t start in this browser.')
  const row = await env.DB.prepare('DELETE FROM oauth_states WHERE state = ? RETURNING connection, v, expires').bind(await sha(state)).first<{ connection: string; v: string; expires: number }>()
  if (!row || row.expires < now()) throw new Error('That sign-in has expired. Start it again.')
  const err = url.searchParams.get('error')
  if (err) throw new Error('The service said no, or the sign-in was cancelled.')
  const code = url.searchParams.get('code')
  if (!code) throw new Error('The sign-in didn’t come back with a code.')
  const p = JSON.parse(await open(key, `state:${row.connection}`, row.v)) as { verifier: string; redirect: string; tokenUrl: string; client: OAuthClient; method: AuthMethod; resource?: string; issuer?: string; issRequired: boolean }
  const iss = url.searchParams.get('iss')
  if (p.issuer && (iss ? iss !== p.issuer : p.issRequired)) throw new Error('The sign-in came back from somewhere unexpected.')
  const j = await tokenRequest(p.tokenUrl, p.client, p.method, { grant_type: 'authorization_code', code, redirect_uri: p.redirect, code_verifier: p.verifier, ...(p.resource ? { resource: p.resource } : {}) })
  // the connection may have been forgotten while the owner was signing in
  if (!(await env.DB.prepare('SELECT 1 FROM connections WHERE id = ?').bind(row.connection).first())) throw new Error('That connection is gone.')
  await saveTokens(env, key, row.connection, toTokens(j, { tokenUrl: p.tokenUrl, client: p.client, method: p.method, resource: p.resource }))
  await env.DB.prepare('UPDATE connections SET broken = NULL WHERE id = ?').bind(row.connection).run()
  return row.connection
}

/** The connection's tokens, refreshed first if they've run out (or if asked). */
export async function currentTokens(env: Env, key: CryptoKey, id: string, force = false): Promise<Tokens | null> {
  const row = await env.DB.prepare('SELECT v FROM secrets WHERE connection = ? AND k = ?').bind(id, TOKENS).first<string>('v')
  if (!row) return null
  let t = JSON.parse(await open(key, tokensWhere(id), row)) as Tokens
  if (force || (t.expires && t.expires < now() + 60_000)) {
    if (!t.refresh) {
      if (force) await markBroken(env, id)
      return force ? null : t
    }
    try {
      const j = await tokenRequest(t.tokenUrl, t.client, t.method, { grant_type: 'refresh_token', refresh_token: t.refresh, ...(t.resource ? { resource: t.resource } : {}) })
      t = toTokens(j, { tokenUrl: t.tokenUrl, client: t.client, method: t.method, resource: t.resource }, t)
      await saveTokens(env, key, id, t)
    } catch {
      await markBroken(env, id)
      return null
    }
  }
  return t
}

const markBroken = (env: Env, id: string) => env.DB.prepare(`UPDATE connections SET broken = 'signed out' WHERE id = ?`).bind(id).run()
