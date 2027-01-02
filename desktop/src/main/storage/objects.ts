import { openAsBlob } from 'node:fs'
import type { SignedLink, SignRequest } from './s3'

// Files in a bucket, moved with signed links: each call gets a link for that
// one thing, then talks to the bucket directly. Where links come from (the
// vault, or this computer's keys) is store.ts's business.

export type Signer = (r: SignRequest) => Promise<SignedLink>
export type StoredObject = { key: string; size: number; changed: string }

const TIMEOUT = 30_000
/** A big file on a slow line. The link only has to be good when it starts. */
const TRANSFER_TIMEOUT = 60 * 60_000
/** S3's own limit for a file sent in one go. */
export const MAX_PUT = 5 * 1024 ** 3

async function ask(signer: Signer, r: SignRequest, body?: Blob, timeout = TIMEOUT) {
  const link = await signer(r)
  // the length is signed, and fetch works it out from the body itself
  const headers = Object.fromEntries(Object.entries(link.headers).filter(([k]) => k !== 'content-length'))
  const res = await fetch(link.url, { method: r.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  if (res.ok) return res
  // S3 says what's wrong in XML. Its message is for people, but other parts can repeat the signed request, so only these two are shown
  const text = r.method === 'HEAD' ? '' : await res.text()
  const code = tag(text, 'Code')
  throw Object.assign(new Error(`The storage answered ${res.status}${code ? ` (${code}: ${tag(text, 'Message') ?? ''})` : ''}.`), { status: res.status, code })
}

/** Send a file from disk, without reading it all into memory. */
export async function putFile(signer: Signer, key: string, path: string, type: string) {
  const blob = await openAsBlob(path, { type })
  if (blob.size > MAX_PUT) throw new Error('That file is over 5 GB, too big to store.')
  const res = await ask(signer, { method: 'PUT', key, headers: { 'content-type': type, 'content-length': String(blob.size) } }, blob, TRANSFER_TIMEOUT)
  await res.body?.cancel()
  return { size: blob.size }
}

/** A file's bytes, as they arrive. */
export const getObject = (signer: Signer, key: string) => ask(signer, { method: 'GET', key }, undefined, TRANSFER_TIMEOUT)

export async function removeObject(signer: Signer, key: string) {
  await (await ask(signer, { method: 'DELETE', key })).body?.cancel()
}

/** A page of what's in the bucket, in order of key. next: pass it back for the page after. */
export async function listObjects(signer: Signer, prefix: string, next?: string): Promise<{ objects: StoredObject[]; next?: string }> {
  const res = await ask(signer, { method: 'GET', key: '', query: { 'list-type': '2', prefix, ...(next ? { 'continuation-token': next } : {}) } })
  const xml = await res.text()
  const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, c]) => ({ key: tag(c, 'Key') ?? '', size: Number(tag(c, 'Size')) || 0, changed: tag(c, 'LastModified') ?? '' }))
  return { objects, ...(tag(xml, 'IsTruncated') === 'true' ? { next: tag(xml, 'NextContinuationToken') } : {}) }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** The text of the first <name> in some of S3's XML, which is flat and has no attributes on these. */
function tag(xml: string, name: string) {
  const m = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))
  return m?.[1].replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_m, h?: string, d?: string, e?: string) => (e ? ENTITIES[e.toLowerCase()] : String.fromCodePoint(h ? parseInt(h, 16) : Number(d))))
}
