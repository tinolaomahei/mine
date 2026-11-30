import { vaultKey } from './crypto'
import { type Def, getRow, heldKeys, held, hostsOf, pinnedKeys, statusOf } from './connections'
import { addressOf, allowedHost, fill } from './fill'
import { currentTokens } from './oauth'
import { type Env, now, Refused, vaultError } from './util'

// POST /call: one request through a connection. The vault fills the
// definition's base and auth headers, and nothing else: the caller's path,
// query, headers and body go on exactly as given, so a {{token}} written into
// a body stays a literal {{token}}. The request goes only to the hosts the
// stored definition pins, over https, and a redirect is never followed here:
// it comes back to the caller, whose next call is checked again.

const TIMEOUT = 60_000
const METHOD = /^[A-Za-z]{1,16}$/
/** Headers a caller can't set: they belong to the connection between the vault and the service. */
const HOP = new Set(['host', 'content-length', 'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-connection', 'expect'])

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

export function parseCall(input: unknown): Required<Omit<CallInput, 'body'>> & { body: string | null } {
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

export async function call(env: Env, ctx: ExecutionContext, deviceId: string, input: unknown): Promise<Response> {
  const c = parseCall(input)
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
  const send = async () => {
    const headers = new Headers()
    for (const [k, v] of Object.entries(c.headers)) {
      if (HOP.has(k.toLowerCase())) continue
      try {
        headers.set(k, v)
      } catch {
        throw new Refused(400, `The header “${k}” isn’t usable.`)
      }
    }
    // the connection's auth goes over the top of anything the caller set
    for (const [k, t] of Object.entries(authTemplates)) headers.set(k, fill(t, values))
    return fetch(url, { method: c.method, headers, body: c.body ?? undefined, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
  }

  let res: Response
  try {
    res = await send()
    // an OAuth service that says 401 gets one refresh and one more try
    if (res.status === 401 && tokens?.refresh) {
      const fresh = await currentTokens(env, key, row.id, true)
      if (fresh) {
        await res.body?.cancel()
        tokens = fresh
        values.oauth = fresh.access
        res = await send()
      }
    }
  } catch (e) {
    if (e instanceof Refused) return refuse(e.status, e.message, url.host)
    const timedOut = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError'
    return refuse(timedOut ? 504 : 502, timedOut ? `${url.host} took longer than a minute.` : `Couldn’t reach ${url.host}.`, url.host)
  }

  log(url.host, res.status)
  if (res.status >= 300 && res.status < 400 && c.redirect === 'error') {
    await res.body?.cancel()
    return vaultError(400, `${url.host} answered with a redirect, and this call doesn’t follow them.`, { 'vault-url': vaultUrl(url) })
  }
  const out = new Headers()
  for (const [k, v] of res.headers) {
    const l = k.toLowerCase()
    if (l === 'set-cookie' || l === 'set-cookie2' || l === 'vault-error' || l === 'vault-url') continue
    out.append(k, scrub(v))
  }
  out.set('vault-url', vaultUrl(url))
  // the body streams straight through (MCP answers in text/event-stream)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
}
