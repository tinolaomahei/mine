import { links, unlink } from './links'
import { badKey } from './s3'
import { type Env, json, now, Refused, vaultError } from './util'

// The person's files, in an R2 bucket of the vault's own. The bucket is part
// of the Worker (wrangler.jsonc), so there are no keys to make or keep. Only a
// paired computer can reach it, with its token. Nothing here is public, except
// one file at a time through a link the person made (links.ts).
//
// It has nothing to do with secrets: those are in D1, and no path here leads
// there. A file is never replaced, only added or deleted, so whatever refers
// to one always gets the same bytes. Cloudflare takes 100 MB a request, so
// bigger files come in parts.
//
//   GET    /files?prefix=&cursor=               what's there
//   GET    /files/object?key=                   a file (HEAD and Range too)
//   PUT    /files/object?key=                   add one
//   DELETE /files/object?key=
//   POST   /files/upload?key=                   start one in parts: { upload }
//   PUT    /files/upload?key=&upload=&part=1    a part: { part, etag }
//   POST   /files/upload/finish?key=&upload=    { parts }
//   DELETE /files/upload?key=&upload=           give up on it
//   /files/links                                links to share (links.ts)

export const MAX_PART = 100 * 1024 * 1024
const TYPE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+(;\s*charset=[a-z0-9_-]+)?$/i

export async function files(env: Env, ctx: ExecutionContext, deviceId: string, req: Request, url: URL, body: () => Promise<unknown>): Promise<Response> {
  const bucket = env.FILES
  if (!bucket) return vaultError(501, 'This vault doesn’t keep files: it has no bucket for them.')
  const m = req.method
  const q = url.searchParams
  const done = (res: Response) => {
    ctx.waitUntil(env.DB.prepare('INSERT INTO log (at, device, connection, method, host, status) VALUES (?, ?, ?, ?, ?, ?)').bind(now(), deviceId, 'files', m === 'POST' ? 'PUT' : m, 'this vault', res.status).run())
    return res
  }

  if (url.pathname === '/files') {
    if (m !== 'GET') return vaultError(405, 'Use GET.')
    const l = await bucket.list({ prefix: q.get('prefix') ?? '', cursor: q.get('cursor') ?? undefined, limit: 1000, include: ['httpMetadata'] })
    return done(json({ files: l.objects.map((o) => ({ key: o.key, size: o.size, type: typeOf(o), changed: o.uploaded.toISOString() })), ...(l.truncated ? { cursor: l.cursor } : {}) }))
  }

  if (url.pathname === '/files/links') return done(await links(env, url, m, body))

  const key = q.get('key') ?? ''
  const bad = key ? badKey(key) : 'Say which file, with its key.'
  if (bad) return vaultError(400, bad)
  const free = async () => {
    if (await bucket.head(key)) throw new Refused(409, 'There’s already a file with that key.')
  }

  if (url.pathname === '/files/object') {
    if (m === 'GET' || m === 'HEAD') {
      const o = m === 'HEAD' ? await bucket.head(key) : await bucket.get(key, { range: req.headers })
      if (!o) return done(vaultError(404, 'That file isn’t in the vault.'))
      const h = new Headers({
        'content-type': typeOf(o),
        etag: o.httpEtag,
        'cache-control': 'private, no-store',
        // these files can be anything, and this is the address the owner signs in on
        'content-disposition': 'attachment',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'",
      })
      if (m === 'HEAD') h.set('content-length', String(o.size))
      const part = m === 'GET' && req.headers.has('range') ? span(o) : null
      if (part) h.set('content-range', `bytes ${part.from}-${part.to}/${o.size}`)
      return done(new Response(m === 'GET' ? (o as R2ObjectBody).body : null, { status: part ? 206 : 200, headers: h }))
    }
    if (m === 'PUT') {
      const body = sized(req)
      await free()
      const o = await bucket.put(key, body, { httpMetadata: { contentType: asked(req) } })
      return done(json({ key, size: o.size }))
    }
    if (m === 'DELETE') {
      await unlink(env, key)
      await bucket.delete(key)
      return done(json({ ok: true }))
    }
    return vaultError(405, 'Use GET, HEAD, PUT or DELETE.')
  }

  if (url.pathname === '/files/upload' && m === 'POST') {
    await free()
    const up = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: asked(req) } })
    return json({ upload: up.uploadId })
  }

  const id = q.get('upload')
  if (!id) return vaultError(400, 'Say which upload.')
  const up = bucket.resumeMultipartUpload(key, id)
  try {
    if (url.pathname === '/files/upload' && m === 'PUT') {
      const n = Number(q.get('part'))
      if (!Number.isInteger(n) || n < 1 || n > 10_000) return vaultError(400, 'part is a number from 1 to 10000.')
      const p = await up.uploadPart(n, sized(req))
      return json({ part: p.partNumber, etag: p.etag })
    }
    if (url.pathname === '/files/upload' && m === 'DELETE') {
      await up.abort()
      return json({ ok: true })
    }
    if (url.pathname === '/files/upload/finish' && m === 'POST') {
      const parts = ((await body()) as { parts?: unknown } | null)?.parts
      if (!Array.isArray(parts) || !parts.length || parts.some((p) => !Number.isInteger(p?.part) || typeof p?.etag !== 'string')) return vaultError(400, 'Send { "parts": [{ "part": 1, "etag": "…" }] }.')
      await free()
      const o = await up.complete(parts.map((p) => ({ partNumber: p.part, etag: p.etag })))
      return done(json({ key, size: o.size }))
    }
  } catch (e) {
    if (e instanceof Refused) throw e
    console.error('files error', (e as Error)?.message)
    return vaultError(400, 'The bucket didn’t take that. The upload may have been finished or given up on already.')
  }
  return vaultError(404, 'There’s nothing here.')
}

export const typeOf = (o: R2Object) => o.httpMetadata?.contentType ?? 'application/octet-stream'

/** The type a file says it is, if that's a type at all. */
const asked = (req: Request) => {
  const t = req.headers.get('content-type')?.trim() ?? ''
  return t.length <= 200 && TYPE.test(t) ? t : 'application/octet-stream'
}

/** The request's body, streamed on without the vault holding it. R2 needs to know its length first. */
function sized(req: Request) {
  const length = Number(req.headers.get('content-length') ?? NaN)
  if (!Number.isSafeInteger(length) || length < 0) throw new Refused(411, 'A file needs its length.')
  if (length > MAX_PART) throw new Refused(413, `Send a file over ${MAX_PART / 1024 / 1024} MB in parts.`)
  return req.body ?? new Uint8Array()
}

/** The bytes a ranged answer holds. */
function span(o: R2Object) {
  const r = o.range as { offset?: number; length?: number; suffix?: number } | undefined
  if (!r || !o.size) return null
  const from = r.suffix !== undefined ? Math.max(0, o.size - r.suffix) : (r.offset ?? 0)
  const to = r.suffix !== undefined || r.length === undefined ? o.size - 1 : Math.min(o.size, from + r.length) - 1
  return { from, to }
}
