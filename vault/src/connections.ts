import { open, seal } from './crypto'
import { fill, keysIn } from './fill'
import { type Env, now, Refused } from './util'

// A connection's definition is what mine uses itself (spec/mine-json.md): where
// it goes, which hosts it may reach, and how its details fill the auth headers.
// Only the owner can widen where a secret goes: the first definition takes
// effect straight away (nothing is stored for it yet), a later change to
// anything that decides where secrets go or how they're used waits for the
// owner's approval, and calls keep using the old one until then.

export const CONNECTION_ID = /^[a-z0-9][a-z0-9-]{0,47}$/

export type Field = { key: string; label: string; secret?: boolean; url?: boolean; help?: string; placeholder?: string }
export type OAuthDef = { mcp?: boolean; authorize?: string; token?: string; scopes?: string[]; extra?: Record<string, string> }
/** S3 storage: which fields hold its keys, for signing links to its files (sign.ts). */
export type SignDef = { kind: 's3'; region: string; access: string; secret: string }
export type Def = {
  name: string
  base: string
  hosts: string[]
  auth: 'fields' | 'oauth'
  fields: Field[]
  headers: Record<string, string>
  oauth?: OAuthDef
  sign?: SignDef
}

export type Row = { id: string; def: string; pending: string | null; read_only: number; broken: string | null; created: number; updated: number }

const FIELD_KEY = /^[A-Za-z0-9_.-]{1,64}$/
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/
const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i
const str = (v: unknown, max = 2000) => typeof v === 'string' && v.length <= max
/** Header values that would end the header early or smuggle another one. */
const cleanValue = (v: string) => !/[\r\n\0]/.test(v)

/** Check a definition from mine, and keep only what the vault uses. */
export function parseDef(input: unknown): Def {
  const d = input as Record<string, unknown>
  const bad = (why: string): never => {
    throw new Refused(400, `That definition isn’t right: ${why}`)
  }
  if (!d || typeof d !== 'object') bad('it isn’t an object.')
  if (!str(d.name, 200) || !(d.name as string).trim()) bad('it needs a name.')
  if (!str(d.base) || !/^(https:\/\/|\{\{)/i.test(d.base as string)) bad('base must be an https:// address.')
  if (!Array.isArray(d.hosts) || !d.hosts.length || d.hosts.length > 20) bad('it needs hosts, the only places its secrets may go.')
  for (const h of d.hosts as unknown[]) if (!str(h, 300) || !(HOST.test(h as string) || /\{\{/.test(h as string))) bad(`“${String(h)}” isn’t a host.`)
  if (d.auth !== 'fields' && d.auth !== 'oauth') bad('auth must be “fields” or “oauth”.')
  const fields: Field[] = []
  for (const f of (d.fields ?? []) as Record<string, unknown>[]) {
    if (!f || !str(f.key, 64) || !FIELD_KEY.test(f.key as string) || f.key === 'oauth' || !str(f.label ?? '', 200)) bad('a field has no usable key.')
    if (fields.some((x) => x.key === f.key)) bad(`the field “${f.key}” is there twice.`)
    fields.push({ key: f.key as string, label: String(f.label ?? f.key), secret: !!f.secret, url: !!f.url, help: str(f.help, 1000) ? (f.help as string) : undefined, placeholder: str(f.placeholder, 200) ? (f.placeholder as string) : undefined })
  }
  if (!Array.isArray(d.fields ?? []) || fields.length > 30) bad('fields must be a list.')
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries((d.headers ?? {}) as Record<string, unknown>)) {
    if (!HEADER_NAME.test(k) || !str(v) || !cleanValue(v as string)) bad(`the header “${k}” isn’t usable.`)
    headers[k] = v as string
  }
  if (Object.keys(headers).length > 20) bad('too many headers.')
  let oauth: OAuthDef | undefined
  if (d.auth === 'oauth') {
    const o = d.oauth as Record<string, unknown> | undefined
    if (!o || typeof o !== 'object') bad('an OAuth connection needs an oauth block.')
    const scopes = Array.isArray(o!.scopes) ? (o!.scopes as unknown[]).filter((s) => str(s, 200)).map(String).slice(0, 50) : []
    if (o!.mcp === true) oauth = { mcp: true, scopes }
    else {
      if (!str(o!.authorize) || !/^https:\/\//i.test(o!.authorize as string) || !str(o!.token) || !/^https:\/\//i.test(o!.token as string)) bad('oauth needs https authorize and token addresses, or mcp: true.')
      const extra: Record<string, string> = {}
      for (const [k, v] of Object.entries((o!.extra ?? {}) as Record<string, unknown>)) if (str(k, 100) && str(v, 500)) extra[k] = v as string
      oauth = { authorize: o!.authorize as string, token: o!.token as string, scopes, extra }
    }
  }
  let sign: SignDef | undefined
  if (d.sign != null) {
    const g = d.sign as Record<string, unknown>
    const field = (k: unknown, secret: boolean) => fields.some((f) => f.key === k && !!f.secret === secret)
    if (g.kind !== 's3' || d.auth !== 'fields') bad('sign must be of kind “s3”, with auth “fields”.')
    if (!str(g.region, 64) || !/^[a-z0-9-]+$/i.test(g.region as string)) bad('sign needs a region.')
    // the access key ID is in every signed link, so it can't be a field that's meant to be secret
    if (!field(g.access, false) || !field(g.secret, true)) bad('sign needs a plain field for its access key ID and a secret one for its secret key.')
    // the bucket is in base, so no caller's value may be part of it
    if (/\{\{|[?#]/.test(d.base as string) || !URL.canParse(d.base as string)) bad('with sign, base is the bucket’s full address.')
    const host = new URL(d.base as string).host
    if (!(d.hosts as string[]).includes(host)) bad(`with sign, hosts must have ${host}.`)
    sign = { kind: 's3', region: g.region as string, access: g.access as string, secret: g.secret as string }
  }
  return { name: (d.name as string).trim(), base: d.base as string, hosts: d.hosts as string[], auth: d.auth as Def['auth'], fields, headers, oauth, ...(sign ? { sign } : {}) }
}

/** The parts that decide where secrets go and how they're used. A change to these waits for the owner. */
export function guarded(d: Def) {
  return JSON.stringify({
    base: d.base,
    hosts: d.hosts,
    auth: d.auth,
    headers: Object.entries(d.headers).map(([k, v]) => [k.toLowerCase(), v]).sort(),
    oauth: d.oauth ?? null,
    sign: d.sign ?? null,
    fields: d.fields.map((f) => [f.key, !!f.secret]).sort(),
  })
}

/**
 * Plain fields that decide a host. mine sends plain fields with each call, but
 * one that picks where a request goes would let a caller send the secrets
 * anywhere, so the vault keeps these itself: the owner sets them alongside the
 * secrets, and a caller's value for them is ignored. The access key ID that goes
 * with a signing key is kept the same way, so the pair is entered together.
 */
export function pinnedKeys(d: Def) {
  const inHosts = new Set(d.hosts.flatMap(keysIn))
  return d.fields.filter((f) => !f.secret && (inHosts.has(f.key) || f.key === d.sign?.access)).map((f) => f.key)
}

/** What the vault itself must hold for a connection to work: secret fields and pinned ones. */
export const heldKeys = (d: Def) => [...d.fields.filter((f) => f.secret).map((f) => f.key), ...pinnedKeys(d)]

/** The hosts a connection may reach, filled. An entry that fills to a full address counts as its host. */
export function hostsOf(d: Def, values: Record<string, string>) {
  const out: string[] = []
  for (const h of d.hosts) {
    if (!h.includes('{{')) {
      out.push(h)
      continue
    }
    const v = fill(h, values).trim()
    if (!v) continue
    try {
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
        const u = new URL(v)
        if (u.protocol === 'https:') out.push(u.host)
      } else if (/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i.test(v)) out.push(v)
    } catch {}
  }
  return out
}

// --- storage ---------------------------------------------------------------------

export async function getRow(env: Env, id: string) {
  return env.DB.prepare('SELECT * FROM connections WHERE id = ?').bind(id).first<Row>()
}

export const where = (id: string, k: string) => `secret:${id}:${k}`

/** The values the vault holds for a connection, decrypted. Only used to send a call or to check what's set. */
export async function held(env: Env, key: CryptoKey, id: string): Promise<Record<string, string>> {
  const rows = await env.DB.prepare(`SELECT k, v FROM secrets WHERE connection = ? AND k NOT LIKE '$%'`).bind(id).all<{ k: string; v: string }>()
  const out: Record<string, string> = {}
  for (const r of rows.results) {
    try {
      out[r.k] = await open(key, where(id, r.k), r.v)
    } catch {}
  }
  return out
}

export async function setHeld(env: Env, key: CryptoKey, id: string, k: string, value: string) {
  await env.DB.prepare('INSERT INTO secrets (connection, k, v) VALUES (?, ?, ?) ON CONFLICT (connection, k) DO UPDATE SET v = excluded.v')
    .bind(id, k, await seal(key, where(id, k), value))
    .run()
}

/** Which keys have a value, without opening any of them. */
export async function setKeys(env: Env, id: string) {
  const rows = await env.DB.prepare('SELECT k FROM secrets WHERE connection = ?').bind(id).all<{ k: string }>()
  return new Set(rows.results.map((r) => r.k))
}

export type Status = { status: 'connected' | 'todo' | 'broken'; set: string[]; account?: string }

export async function statusOf(env: Env, row: Row): Promise<Status> {
  const d = JSON.parse(row.def) as Def
  const have = await setKeys(env, row.id)
  const declared = new Set(heldKeys(d))
  const set = [...have].filter((k) => declared.has(k))
  const complete = heldKeys(d).every((k) => have.has(k)) && (d.auth !== 'oauth' || have.has('$oauth'))
  if (row.broken) return { status: 'broken', set }
  return { status: complete ? 'connected' : 'todo', set }
}

/** PUT /connections/{id}: register a connection, or propose a change to it. */
export async function putConnection(env: Env, id: string, input: unknown) {
  const def = parseDef(input)
  const row = await getRow(env, id)
  const t = now()
  if (!row) {
    await env.DB.prepare('INSERT INTO connections (id, def, pending, created, updated) VALUES (?, ?, NULL, ?, ?)').bind(id, JSON.stringify(def), t, t).run()
    return { ...(await statusOf(env, (await getRow(env, id))!)), pending: false }
  }
  const cur = JSON.parse(row.def) as Def
  if (guarded(cur) === guarded(def)) {
    // names, labels and help change freely; a change back withdraws any pending one
    await env.DB.prepare('UPDATE connections SET def = ?, pending = NULL, updated = ? WHERE id = ?').bind(JSON.stringify(def), t, id).run()
    return { ...(await statusOf(env, (await getRow(env, id))!)), pending: false }
  }
  await env.DB.prepare('UPDATE connections SET pending = ?, updated = ? WHERE id = ?').bind(JSON.stringify(def), t, id).run()
  return { ...(await statusOf(env, row)), pending: true }
}

export async function forget(env: Env, id: string) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM connections WHERE id = ?').bind(id),
    env.DB.prepare('DELETE FROM secrets WHERE connection = ?').bind(id),
    env.DB.prepare('DELETE FROM oauth_states WHERE connection = ?').bind(id),
  ])
}

/** The owner approves a pending change: it becomes the definition calls use. */
export async function approve(env: Env, id: string) {
  const row = await getRow(env, id)
  if (!row?.pending) return
  const next = JSON.parse(row.pending) as Def
  const cur = JSON.parse(row.def) as Def
  // a switch between fields and oauth leaves nothing usable behind
  const stmts = [env.DB.prepare('UPDATE connections SET def = ?, pending = NULL, broken = NULL, updated = ? WHERE id = ? AND pending = ?').bind(row.pending, now(), id, row.pending)]
  if (cur.auth !== next.auth || JSON.stringify(cur.oauth ?? null) !== JSON.stringify(next.oauth ?? null)) stmts.push(env.DB.prepare(`DELETE FROM secrets WHERE connection = ? AND k = '$oauth'`).bind(id))
  await env.DB.batch(stmts)
}

export async function reject(env: Env, id: string) {
  await env.DB.prepare('UPDATE connections SET pending = NULL, updated = ? WHERE id = ?').bind(now(), id).run()
}
