import { open, seal, vaultKey } from './crypto'
import { typeOf } from './files'
import { badKey } from './s3'
import { type Env, json, now, Refused, sha256, token, vaultError } from './util'
import { page } from './pages'

// Links to share a file: anyone with one can download that file, and nothing
// else, until it ends or the person turns it off. The token in it is random
// and looked up by its hash. It's also kept sealed, so mine can show the link
// again. A file has one link at most.
//
//   GET    /files/links          the ones that still work
//   POST   /files/links          { key, name, days }
//   DELETE /files/links?key=
//   GET    /f/<token>            the file, for anyone

const DAY = 86_400_000
const MAX_DAYS = 30

type Row = { key: string; hash: string; sealed: string; name: string; expires: number }

export const unlink = (env: Env, key: string) => env.DB.prepare('DELETE FROM links WHERE key = ?').bind(key).run()

export async function links(env: Env, url: URL, m: string, body: () => Promise<unknown>): Promise<Response> {
  const lock = await vaultKey(env)
  if (!lock) return vaultError(503, 'The vault has no key yet.')
  const at = (t: string) => `${url.origin}/f/${t}`

  if (m === 'GET') {
    await env.DB.prepare('DELETE FROM links WHERE expires <= ?').bind(now()).run()
    const { results } = await env.DB.prepare('SELECT * FROM links ORDER BY created DESC').all<Row>()
    return json({ links: await Promise.all(results.map(async (r) => ({ key: r.key, name: r.name, url: at(await open(lock, `link:${r.key}`, r.sealed)), expires: r.expires }))) })
  }

  if (m === 'POST') {
    const b = ((await body()) ?? {}) as { key?: unknown; name?: unknown; days?: unknown }
    const bad = badKey(b.key) ?? (b.key ? null : 'Say which file, with its key.')
    if (bad) throw new Refused(400, bad)
    const key = b.key as string
    const days = b.days ?? 7
    if (typeof days !== 'number' || !(days >= 1 && days <= MAX_DAYS)) throw new Refused(400, `days is a number from 1 to ${MAX_DAYS}.`)
    if (!(await env.FILES!.head(key))) throw new Refused(404, 'That file isn’t in the vault.')
    const name = cleanFile(b.name) || key.split('/').pop()!
    const t = token()
    const expires = now() + days * DAY
    await env.DB.prepare('INSERT OR REPLACE INTO links (key, hash, sealed, name, created, expires) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(key, await sha256(t), await seal(lock, `link:${key}`, t), name, now(), expires)
      .run()
    return json({ key, name, url: at(t), expires })
  }

  if (m === 'DELETE') {
    await unlink(env, url.searchParams.get('key') ?? '')
    return json({ ok: true })
  }
  return vaultError(405, 'Use GET, POST or DELETE.')
}

/** The file behind a link, for whoever has it. */
export async function shared(env: Env, ctx: ExecutionContext, t: string, m: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT * FROM links WHERE hash = ? AND expires > ?').bind(await sha256(t), now()).first<Row>()
  const o = row && env.FILES ? await (m === 'HEAD' ? env.FILES.head(row.key) : env.FILES.get(row.key)) : null
  // ended, turned off or never was: all the same from outside
  if (!row || !o) return page('This link doesn’t work', '<h1>This link doesn’t work</h1><p class="lede">It may have ended, or been turned off. Ask whoever sent it for a new one.</p>', { status: 404 })
  ctx.waitUntil(env.DB.prepare('INSERT INTO log (at, device, connection, method, host, status) VALUES (?, ?, ?, ?, ?, ?)').bind(now(), null, 'files', m, 'a shared link', 200).run())
  return new Response(m === 'GET' ? (o as R2ObjectBody).body : null, {
    headers: {
      'content-type': typeOf(o),
      'content-length': String(o.size),
      // always a download, never a page: this is the address the owner signs in on
      'content-disposition': `attachment; filename="${row.name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(row.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex',
    },
  })
}

/** A file's name, with nothing a header or a folder could trip on. */
function cleanFile(v: unknown) {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return v.toWellFormed().replace(/[\u0000-\u001f\u007f/\\<>:"|?*]/g, '_').trim().slice(0, 200).toWellFormed()
}
