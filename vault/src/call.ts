import { vaultKey } from './crypto'
import { type Def, getRow, heldKeys, held, hostsOf, pinnedKeys, statusOf } from './connections'
import { addressOf, allowedHost, fill } from './fill'
import { currentTokens } from './oauth'
import { type Env, fromB64, now, Refused, vaultError } from './util'

// POST /call: one request through a connection. The vault fills the
// definition's base and auth headers, and nothing else: the caller's path,
// query, headers and body go on exactly as given, so a {{token}} written into
// a body stays a literal {{token}}. The request goes only to the hosts the
// stored definition pins, over https, and a redirect is never followed here:
// it comes back to the caller, whose next call is checked again.
//
// POST /call/upload: the same, for files. The body is the multipart/form-data
// to send, streamed straight through without the vault holding it, and the
// call itself (everything /call takes but body) is in the vault-call header,
// base64url JSON. Only POST, PUT and PATCH, with a known length.

const TIMEOUT = 60_000
/** Uploads take longer than a JSON change. */
const UPLOAD_TIMEOUT = 5 * 60_000
/** Cloudflare's own limit on a request body. */
export const MAX_UPLOAD = 100 * 1024 * 1024
const METHOD = /^[A-Za-z]{1,16}$/
const UPLOAD_METHODS = ['POST', 'PUT', 'PATCH']
/** Headers a caller can't set: they belong to the connection between the vault and the service, or would say who's asking. */
const HOP = new Set(['host', 'content-length', 'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-connection', 'expect', 'cookie'])

export type CallInput = {
  connection: string
  method: string
  path?: string
  query?: Record<string, string>
  headers?: Record<string, string>
  fields?: Record<string, string>
  body?: string | null
  redirect?: 'manual' | 'error'
}

type Parsed = Required<Omit<CallInput, 'body'>> & { body: string | null }

function strings(v: unknown, what: string): Record<string, string> {
  if (v == null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) throw new Refused(400, `${what} must be an object of strings.`)
  const out: Record<string, string> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (typeof x !== 'string') throw new Refused(400, `${what}.${k} must be a string.`)
    out[k] = x
  }
  return out
}

export function parseCall(input: unknown): Parsed {
  const c = input as Record<string, unknown>
  if (!c || typeof c !== 'object') throw new Refused(400, 'Send a JSON object.')
  if (typeof c.connection !== 'string' || !c.connection) throw new Refused(400, 'Say which connection.')
  if (typeof c.method !== 'string' || !METHOD.test(c.method)) throw new Refused(400, 'method must be an HTTP method.')
  if (c.path != null && typeof c.path !== 'string') throw new Refused(400, 'path must be a string.')
  if (c.body != null && typeof c.body !== 'string') throw new Refused(400, 'body must be a string or null.')
  const redirect = c.redirect ?? 'manual'
  if (redirect !== 'manual' && redirect !== 'error') throw new Refused(400, 'redirect must be “manual” or “error”.')
  return {
    connection: c.connection,
    method: c.method.toUpperCase(),
    path: (c.path as string) ?? '',
    query: strings(c.query, 'query'),
    headers: strings(c.headers, 'headers'),
    fields: strings(c.fields, 'fields'),
    body: (c.body as string | null) ?? null,
    redirect,
  }
}

/** Replace any secret value in s, so it can't come back in a header or address. */
function scrubber(secrets: string[]) {
  const all = secrets.filter((s) => s.length >= 4).flatMap((s) => [...new Set([s, encodeURIComponent(s), encodeURI(s)])]).sort((a, b) => b.length - a.length)
  return (s: string) => {
    for (const x of all) if (s.includes(x)) s = s.split(x).join('[hidden]')
    return s
  }
}

type Ready = {
  url: URL
  /** The headers to send: the caller's, then the connection's auth over the top. */
  headers: (extra?: Record<string, string>) => Headers
  /** Get a fresh sign-in, for one more try after a 401. False if there's none to get. */
  refresh: () => Promise<boolean>
  refreshable: boolean
  scrub: (s: string) => string
  vaultUrl: (u: URL) => string
  log: (host: string, status: number) => void
}

/** Everything /call and /call/upload check before sending, and what they need to send. A Response is a refusal. */
async function prepare(env: Env, ctx: ExecutionContext, deviceId: string, c: Parsed): Promise<Ready | Response> {
  const log = (host: string, status: number) =>
    ctx.waitUntil(env.DB.prepare('INSERT INTO log (at, device, connection, method, host, status) VALUES (?, ?, ?, ?, ?, ?)').bind(now(), deviceId, c.connection.slice(0, 64), c.method, host.slice(0, 255), status).run())
  const refuse = (status: number, error: string, host = '') => {
    log(host, status)
    return vaultError(status, error)
  }

  const row = await getRow(env, c.connection)
  if (!row) return refuse(404, `The vault doesn’t know the connection “${c.connection}”.`)
  const d = JSON.parse(row.def) as Def
  const key = await vaultKey(env)
  if (!key) return refuse(503, 'The vault isn’t set up yet: it needs its key.')
  if (row.read_only && c.method !== 'GET' && c.method !== 'HEAD') return refuse(403, `${d.name} is read only in the vault, so it can’t ${c.method}.`)
  const st = await statusOf(env, row)
  if (st.status !== 'connected') return refuse(409, st.status === 'broken' ? `${d.name} needs signing in again, in the vault.` : `${d.name} isn’t set up in the vault yet.`)

  // plain fields come from the caller, except ones that pick a host; secret ones only from the vault
  const pinned = new Set(pinnedKeys(d))
  const values: Record<string, string> = {}
  for (const f of d.fields) if (!f.secret && !pinned.has(f.key) && typeof c.fields[f.key] === 'string') values[f.key] = c.fields[f.key]
  const stored = await held(env, key, row.id)
  for (const k of heldKeys(d)) if (k in stored) values[k] = stored[k]
  const secretValues = d.fields.filter((f) => f.secret).map((f) => stored[f.key] ?? '')

  let tokens = d.auth === 'oauth' ? await currentTokens(env, key, row.id) : null
  if (d.auth === 'oauth') {
    if (!tokens) return refuse(409, `${d.name} needs signing in again, in the vault.`)
    values.oauth = tokens.access
    secretValues.push(tokens.access, tokens.refresh ?? '')
  }
  const scrub = scrubber(secretValues)
  // the address it sent to, unless that holds a secret (a secret calendar address, say): then just where
  const vaultUrl = (u: URL) => {
    const v = scrub(u.href)
    if (v === u.href) return v
    return scrub(u.origin) === u.origin ? `${u.origin}/` : 'https://hidden.invalid/'
  }

  let url: URL
  try {
    url = addressOf(fill(d.base, values), c.path, c.query)
  } catch {
    return refuse(400, 'That isn’t a usable address.')
  }
  const hosts = hostsOf(d, values)
  if (!allowedHost(url, hosts)) {
    const where = url.protocol === 'https:' ? scrub(url.host) : `${url.protocol}//${scrub(url.host)}`
    return refuse(403, `The vault only sends ${d.name}’s details to ${hosts.map((h) => `https://${h}`).join(', ') || 'its own hosts'}, not ${where}.`, scrub(url.host))
  }
  if ((c.method === 'GET' || c.method === 'HEAD') && c.body) return refuse(400, `A ${c.method} can’t have a body.`, url.host)

  const authTemplates: Record<string, string> = d.auth === 'oauth' ? { Authorization: 'Bearer {{oauth}}', ...d.headers } : d.headers
  const headers = (extra: Record<string, string> = {}) => {
    const h = new Headers()
    for (const [k, v] of Object.entries(c.headers)) {
      if (HOP.has(k.toLowerCase())) continue
      try {
        h.set(k, v)
      } catch {
        throw new Refused(400, `The header “${k}” isn’t usable.`)
      }
    }
    for (const [k, v] of Object.entries(extra)) h.set(k, v)
    // the connection's auth goes over the top of anything the caller set
    for (const [k, t] of Object.entries(authTemplates)) h.set(k, fill(t, values))
    return h
  }
  const refresh = async () => {
    if (!tokens?.refresh) return false
    const fresh = await currentTokens(env, key, row.id, true)
    if (!fresh) return false
    tokens = fresh
    values.oauth = fresh.access
    secretValues.push(fresh.access, fresh.refresh ?? '')
    return true
  }
  return { url, headers, refresh, refreshable: !!tokens?.refresh, scrub, vaultUrl, log }
}

/** What went wrong sending, as the vault's own error. */
function failed(r: Ready, e: unknown, timeout: number) {
  if (e instanceof Refused) {
    r.log(r.url.host, e.status)
    return vaultError(e.status, e.message)
  }
  const timedOut = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError'
  r.log(r.url.host, timedOut ? 504 : 502)
  return timedOut ? vaultError(504, `${r.url.host} took longer than ${timeout / 60_000 === 1 ? 'a minute' : `${timeout / 60_000} minutes`}.`) : vaultError(502, `Couldn’t reach ${r.url.host}.`)
}

/** The service's answer, streamed back, without its cookies and with any secret scrubbed from its headers. */
async function answer(r: Ready, res: Response, redirect: Parsed['redirect']) {
  r.log(r.url.host, res.status)
  if (res.status >= 300 && res.status < 400 && redirect === 'error') {
    await res.body?.cancel()
    return vaultError(400, `${r.url.host} answered with a redirect, and this call doesn’t follow them.`, { 'vault-url': r.vaultUrl(r.url) })
  }
  const out = new Headers()
  for (const [k, v] of res.headers) {
    const l = k.toLowerCase()
    if (l === 'set-cookie' || l === 'set-cookie2' || l === 'vault-error' || l === 'vault-url') continue
    out.append(k, r.scrub(v))
  }
  out.set('vault-url', r.vaultUrl(r.url))
  // the body streams straight through (MCP answers in text/event-stream)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
}

export async function call(env: Env, ctx: ExecutionContext, deviceId: string, input: unknown): Promise<Response> {
  const c = parseCall(input)
  const r = await prepare(env, ctx, deviceId, c)
  if (r instanceof Response) return r
  const send = () => fetch(r.url, { method: c.method, headers: r.headers(), body: c.body ?? undefined, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
  let res: Response
  try {
    res = await send()
    // an OAuth service that says 401 gets one refresh and one more try
    if (res.status === 401 && r.refreshable && (await r.refresh())) {
      await res.body?.cancel()
      res = await send()
    }
  } catch (e) {
    return failed(r, e, TIMEOUT)
  }
  return answer(r, res, c.redirect)
}

/** The call an upload carries in its vault-call header. */
function uploadCall(req: Request): Parsed {
  const raw = req.headers.get('vault-call')
  if (!raw || raw.length > 64_000) throw new Refused(400, 'An upload says what it’s for in a vault-call header: the call as base64url JSON, without body.')
  let input: unknown
  try {
    input = JSON.parse(new TextDecoder().decode(fromB64(raw)))
  } catch {
    throw new Refused(400, 'The vault-call header isn’t base64url JSON.')
  }
  const c = parseCall(input)
  if (c.body !== null) throw new Refused(400, 'An upload’s body is the request’s own body, not one in vault-call.')
  if (!UPLOAD_METHODS.includes(c.method)) throw new Refused(400, `An upload is a ${UPLOAD_METHODS.join(', ')}.`)
  // the service gets the body's own type, boundary and all, and nothing a caller says instead
  for (const k of Object.keys(c.headers)) if (k.toLowerCase() === 'content-type') delete c.headers[k]
  return c
}

export async function upload(env: Env, ctx: ExecutionContext, deviceId: string, req: Request): Promise<Response> {
  const c = uploadCall(req)
  const type = req.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data;\s*boundary=/i.test(type) || type.length > 200) return vaultError(415, 'An upload is multipart/form-data, with its boundary.')
  const length = Number(req.headers.get('content-length'))
  if (!req.body || !Number.isSafeInteger(length) || length <= 0) return vaultError(411, 'An upload needs its length.')
  if (length > MAX_UPLOAD) return vaultError(413, `An upload through the vault can be up to ${MAX_UPLOAD / 1024 / 1024} MB.`)
  const r = await prepare(env, ctx, deviceId, c)
  if (r instanceof Response) {
    await req.body.cancel()
    return r
  }
  // a stream is only sent once, so there's no retry after a 401: prepare() already refreshed a sign-in about to run out
  try {
    // streamed through at its stated length, so the service sees Content-Length and the vault never holds it all
    const { readable, writable } = new FixedLengthStream(length)
    ctx.waitUntil(req.body.pipeTo(writable).catch(() => {}))
    const res = await fetch(r.url, { method: c.method, headers: r.headers({ 'content-type': type }), body: readable, redirect: 'manual', signal: AbortSignal.timeout(UPLOAD_TIMEOUT) })
    return answer(r, res, c.redirect)
  } catch (e) {
    return failed(r, e, UPLOAD_TIMEOUT)
  }
}
