import { type Env, HEX, hexOf, json, Refused, shareError } from './util'

// Every file a share holds is a blob in R2, kept under the SHA-256 of its bytes
// as blobs/<hex>. A blob's address never changes what it holds, so it's stored
// once however many screens or pushes use it, and an upload of one that's
// already here is a no-op.

export const blobKey = (hex: string) => `blobs/${hex}`

const MAX_ASK = 5000

export const maxBytes = (env: Env) => Math.max(1, Number(env.MAX_FILE_MB) || 25) * 1024 * 1024

/** Which of these blobs aren't here yet. */
export async function missing(env: Env, hashes: string[]): Promise<string[]> {
  const unique = [...new Set(hashes)]
  const heads = await Promise.all(unique.map((h) => env.BLOBS.head(blobKey(h))))
  return unique.filter((_, i) => !heads[i])
}

/** POST /blobs/missing */
export async function askMissing(env: Env, input: unknown): Promise<Response> {
  const hashes = (input as { hashes?: unknown })?.hashes
  if (!Array.isArray(hashes) || hashes.some((h) => typeof h !== 'string' || !HEX.test(h))) return shareError(400, 'Send { "hashes": [...] }, each a SHA-256 in lowercase hex.')
  if (hashes.length > MAX_ASK) return shareError(413, `Ask about ${MAX_ASK} files at most at a time.`)
  return json({ missing: await missing(env, hashes as string[]) })
}

async function readCapped(req: Request, limit: number) {
  const declared = Number(req.headers.get('content-length'))
  if (declared > limit) throw new Refused(413, `That file is over the share’s limit of ${Math.round(limit / 1048576)} MB.`)
  if (!req.body) return new Uint8Array()
  const parts: Uint8Array[] = []
  let total = 0
  const reader = req.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw new Refused(413, `That file is over the share’s limit of ${Math.round(limit / 1048576)} MB.`)
    }
    parts.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.byteLength
  }
  return out
}

const cleanType = (t: string | null) => {
  const v = (t ?? '').split(',')[0].trim().toLowerCase()
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+(;\s*charset=[a-z0-9_-]+)?$/.test(v) ? v : 'application/octet-stream'
}

/** PUT /blobs/<hex>: the bytes must hash to the address, and fit the limit. */
export async function putBlob(env: Env, req: Request, hex: string): Promise<Response> {
  if (!HEX.test(hex)) return shareError(400, 'A blob’s address is its SHA-256 in lowercase hex.')
  if (await env.BLOBS.head(blobKey(hex))) {
    await req.body?.cancel()
    return json({ ok: true, had: true })
  }
  const bytes = await readCapped(req, maxBytes(env))
  if ((await hexOf(bytes)) !== hex) return shareError(400, 'Those bytes don’t hash to that address.')
  await env.BLOBS.put(blobKey(hex), bytes, { httpMetadata: { contentType: cleanType(req.headers.get('content-type')) } })
  return json({ ok: true })
}

/** A blob's bytes as text, for manifests and data. */
export async function blobText(env: Env, hex: string, limit = 16 * 1024 * 1024): Promise<string | null> {
  const o = await env.BLOBS.get(blobKey(hex))
  if (!o) return null
  if (o.size > limit) throw new Refused(413, 'That file is too big to read.')
  return o.text()
}
