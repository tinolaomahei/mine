import { openAsBlob } from 'node:fs'
import type { StoredObject } from './objects'

// Files in the vault's own bucket (spec/mine-vault.md, Files). There are no
// keys: this computer's pairing is what lets it in. ask is vaultRequest in
// ../vault.ts, which adds the device token and turns refusals into errors.

export type Ask = (path: string, init?: RequestInit & { timeout?: number }) => Promise<Response>

/** Cloudflare takes 100 MB a request. Smaller parts cost less to send again. */
const PART = 32 * 1024 * 1024
const TRIES = 3
const TRANSFER_TIMEOUT = 15 * 60_000

const q = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]): [string, string] => [k, String(v)])).toString()

/** Send a file from disk, a part at a time if it's big, without reading it all into memory. */
export async function putFile(ask: Ask, key: string, path: string, type: string, part = PART) {
  const blob = await openAsBlob(path)
  const headers = { 'content-type': type }
  if (blob.size <= part) {
    await (await ask(`/files/object?${q({ key })}`, { method: 'PUT', headers, body: blob.slice(0, blob.size, type), timeout: TRANSFER_TIMEOUT })).json()
    return { size: blob.size }
  }
  const { upload } = (await (await ask(`/files/upload?${q({ key })}`, { method: 'POST', headers })).json()) as { upload: string }
  try {
    const parts: unknown[] = []
    for (let at = 0; at < blob.size; at += part) parts.push(await sendPart(ask, `/files/upload?${q({ key, upload, part: parts.length + 1 })}`, blob.slice(at, at + part)))
    await (await ask(`/files/upload/finish?${q({ key, upload })}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parts }), timeout: 60_000 })).json()
  } catch (err) {
    // R2 drops what's left after a week anyway
    await ask(`/files/upload?${q({ key, upload })}`, { method: 'DELETE' }).catch(() => {})
    throw err
  }
  return { size: blob.size }
}

/** One part, sent again if the line drops. A refusal from the vault (it has a status) won't change, so isn't retried. */
async function sendPart(ask: Ask, path: string, body: Blob) {
  for (let n = 1; ; n++) {
    try {
      return await (await ask(path, { method: 'PUT', body, timeout: TRANSFER_TIMEOUT })).json()
    } catch (err) {
      if (n === TRIES || (err as { status?: number }).status) throw err
      await new Promise((r) => setTimeout(r, n * 1000))
    }
  }
}

/** A file's bytes, as they arrive. */
export const getObject = (ask: Ask, key: string) => ask(`/files/object?${q({ key })}`, { timeout: TRANSFER_TIMEOUT })

export async function removeObject(ask: Ask, key: string) {
  await (await ask(`/files/object?${q({ key })}`, { method: 'DELETE' })).json()
}

export type FileLink = { key: string; name: string; url: string; expires: number }

/** The links to files that still work. */
export const listLinks = async (ask: Ask) => ((await (await ask('/files/links')).json()) as { links: FileLink[] }).links

/** Give a file a link anyone can download it from. Takes the place of the one it had. */
export const makeLink = async (ask: Ask, key: string, name: string, days: number) =>
  (await (await ask('/files/links', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, name, days }) })).json()) as FileLink

export async function dropLink(ask: Ask, key: string) {
  await (await ask(`/files/links?${q({ key })}`, { method: 'DELETE' })).json()
}

/** A page of what's there, in order of key. next: pass it back for the page after. */
export async function listObjects(ask: Ask, prefix: string, next?: string): Promise<{ objects: StoredObject[]; next?: string }> {
  const j = (await (await ask(`/files?${q({ prefix, ...(next ? { cursor: next } : {}) })}`)).json()) as { files: StoredObject[]; cursor?: string }
  return { objects: j.files, ...(j.cursor ? { next: j.cursor } : {}) }
}
