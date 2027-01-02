import { env, exports } from 'cloudflare:workers'
import { vi } from 'vitest'
import { ensureSchema } from '../src/db'
import { sha256, token } from '../src/util'

export const ORIGIN = 'https://vault.test'
export const DB = (env as unknown as { DB: D1Database }).DB

export async function reset() {
  vi.restoreAllMocks()
  await ensureSchema(DB, true)
  const tables = ['meta', 'passkeys', 'sessions', 'challenges', 'devices', 'pairs', 'connections', 'secrets', 'clients', 'oauth_states', 'log', 'links']
  await DB.batch(tables.map((t) => DB.prepare(`DELETE FROM ${t}`)))
}

export function vault(path: string, init: RequestInit = {}) {
  return exports.default.fetch(new Request(ORIGIN + path, { redirect: 'manual', ...init }))
}

/** A paired computer, made the way /pair/claim makes one. */
export async function device(name = 'Test laptop') {
  const t = token(32)
  const id = token(9)
  await DB.prepare('INSERT INTO devices (id, name, token_hash, created) VALUES (?, ?, ?, ?)').bind(id, name, await sha256(t), Date.now()).run()
  return { id, token: t, auth: { authorization: `Bearer ${t}` } }
}

/** An owner with a passkey and a signed-in session, without a real passkey ceremony. */
export async function owner() {
  await DB.prepare(`INSERT OR IGNORE INTO passkeys (id, public_key, counter, transports, created) VALUES ('test-passkey', 'AA==', 0, '[]', ?)`).bind(Date.now()).run()
  const id = token()
  const csrf = token()
  await DB.prepare('INSERT INTO sessions (hash, csrf, expires) VALUES (?, ?, ?)').bind(await sha256(id), csrf, Date.now() + 600_000).run()
  const cookie = `__Host-vault-session=${id}`
  return {
    cookie,
    csrf,
    get: (path: string) => vault(path, { headers: { cookie } }),
    post: (path: string, form: Record<string, string> = {}, opts: { csrf?: string | null; origin?: string | null; site?: string } = {}) => {
      const body = new URLSearchParams(form)
      const c = opts.csrf === undefined ? csrf : opts.csrf
      if (c !== null) body.set('csrf', c)
      const headers: Record<string, string> = { cookie, 'content-type': 'application/x-www-form-urlencoded' }
      const o = opts.origin === undefined ? ORIGIN : opts.origin
      if (o !== null) headers.origin = o
      if (opts.site) headers['sec-fetch-site'] = opts.site
      return vault(path, { method: 'POST', headers, body, redirect: 'manual' })
    },
  }
}

export type Seen = { url: string; method: string; headers: Record<string, string>; body: string }

/** Stand in for every service the vault reaches. Records what it was sent. */
export function upstream(answer: (req: Request, seen: Seen) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const calls: Seen[] = []
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init)
    const seen: Seen = { url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: req.body ? await req.clone().text() : '' }
    calls.push(seen)
    return answer(req, seen)
  })
  return { calls, spy }
}

export const GITHUB = {
  name: 'GitHub',
  base: 'https://api.github.com',
  hosts: ['api.github.com'],
  auth: 'fields',
  fields: [{ key: 'token', label: 'Personal access token', secret: true }],
  headers: { Authorization: 'Bearer {{token}}' },
}

export const SECRET = 'ghp_SuperSecretValue1234567890'

/** Register a connection from a device and have the owner type its secret in. */
export async function connected(def: object = GITHUB, id = 'github', values: Record<string, string> = { token: SECRET }) {
  const d = await device()
  const o = await owner()
  const put = await vault(`/connections/${id}`, { method: 'PUT', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify(def) })
  if (put.status !== 200) throw new Error(`PUT failed ${put.status} ${await put.text()}`)
  const form: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) form[`f.${k}`] = v
  const saved = await o.post(`/connections/${id}/connect`, form)
  if (saved.status !== 303) throw new Error(`connect failed ${saved.status} ${await saved.text()}`)
  return { d, o }
}

export function callWith(d: { auth: Record<string, string> }, body: object) {
  return vault('/call', { method: 'POST', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

/** Everything a response says, for checking nothing secret is in it. */
export async function everything(r: Response) {
  return `${r.status}\n${[...r.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${await r.text()}`
}
