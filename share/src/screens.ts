import { blobText, missing } from './blobs'
import { blobsOf, parseManifest } from './manifest'
import { type Env, HEX, json, now, Refused, shareError, token } from './util'

// Shared screens. A link (shares.id) points at one manifest; every push adds a
// version, and the link moves to it in one step. Turning a link off is
// immediate, and a new link kills the old one.

export const SHARE_ID = /^[A-Za-z0-9_-]{24}$/
export const SCREEN_ID = /^[A-Za-z0-9._:-]{1,120}$/

export type ShareRow = { id: string; screen: string; device: string; name: string; manifest: string; pushedAt: number; created: number; revokedAt: number | null }

const newId = () => token(18)

export const linkOf = (origin: string, id: string) => `${origin}/s/${id}`

/** The live link a computer has for a screen, if any. */
export function liveFor(env: Env, device: string, screen: string) {
  return env.DB.prepare('SELECT * FROM shares WHERE device = ? AND screen = ? AND revokedAt IS NULL ORDER BY created DESC LIMIT 1').bind(device, screen).first<ShareRow>()
}

/** A link anyone may view: it exists and isn't off. */
export function viewable(env: Env, id: string) {
  if (!SHARE_ID.test(id)) return Promise.resolve(null)
  return env.DB.prepare('SELECT * FROM shares WHERE id = ? AND revokedAt IS NULL').bind(id).first<ShareRow>()
}

async function versionCount(env: Env, share: string) {
  return (await env.DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE share = ?').bind(share).first<number>('n')) ?? 0
}

function cleanScreenName(v: unknown, fallback: string) {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
  return s || fallback || 'A screen'
}

/** Is everything the manifest names here? Throws a 409 with the missing list if not. */
async function checkComplete(env: Env, hex: string) {
  const text = await blobText(env, hex, 2 * 1024 * 1024)
  if (text === null) throw new Refused(409, 'Upload the manifest first.', { missing: [hex] })
  const m = parseManifest(text)
  const gone = await missing(env, blobsOf(m))
  if (gone.length) throw new Refused(409, 'Some files the manifest names aren’t uploaded yet.', { missing: gone })
  return m
}

/** PUT /screens/<screen>: point the screen's link at a new manifest, making the link on the first push. */
export async function publish(env: Env, device: string, screen: string, input: unknown, origin: string): Promise<Response> {
  if (!SCREEN_ID.test(screen)) return shareError(400, 'That isn’t a screen id.')
  const manifest = (input as { manifest?: unknown })?.manifest
  if (typeof manifest !== 'string' || !HEX.test(manifest)) return shareError(400, 'Send { "name": "…", "manifest": "<sha-256>" }.')
  const m = await checkComplete(env, manifest)
  const name = cleanScreenName((input as { name?: unknown }).name, m.name)
  const at = now()
  const live = await liveFor(env, device, screen)
  const id = live?.id ?? newId()
  const point = live
    ? env.DB.prepare('UPDATE shares SET manifest = ?, name = ?, pushedAt = ? WHERE id = ? AND revokedAt IS NULL').bind(manifest, name, at, id)
    : env.DB.prepare('INSERT INTO shares (id, screen, device, name, manifest, pushedAt, created) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, screen, device, name, manifest, at, at)
  await env.DB.batch([point, env.DB.prepare('INSERT INTO versions (share, manifest, pushedAt) VALUES (?, ?, ?)').bind(id, manifest, at)])
  return json({ share: id, url: linkOf(origin, id), version: await versionCount(env, id) })
}

/** Turn a link off. It stops working straight away. */
export async function turnOff(env: Env, id: string) {
  const r = await env.DB.prepare('UPDATE shares SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL').bind(now(), id).run()
  return r.meta.changes === 1
}

/** A new link for a live share, with its versions; the old link goes off in the same step. */
export async function relink(env: Env, old: ShareRow) {
  const id = newId()
  const at = now()
  await env.DB.batch([
    env.DB.prepare('UPDATE shares SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL').bind(at, old.id),
    env.DB.prepare('INSERT INTO shares (id, screen, device, name, manifest, pushedAt, created) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, old.screen, old.device, old.name, old.manifest, old.pushedAt, at),
    env.DB.prepare('INSERT INTO versions (share, manifest, pushedAt) SELECT ?, manifest, pushedAt FROM versions WHERE share = ? ORDER BY id').bind(id, old.id),
  ])
  return id
}

/** Go back: point a live link at one of its earlier versions. */
export async function restore(env: Env, share: string, version: number) {
  const v = await env.DB.prepare('SELECT manifest, pushedAt FROM versions WHERE id = ? AND share = ?').bind(version, share).first<{ manifest: string; pushedAt: number }>()
  if (!v) return false
  const r = await env.DB.prepare('UPDATE shares SET manifest = ?, pushedAt = ? WHERE id = ? AND revokedAt IS NULL').bind(v.manifest, v.pushedAt, share).run()
  return r.meta.changes === 1
}

/** DELETE /screens/<screen> */
export async function unshare(env: Env, device: string, screen: string) {
  const live = await liveFor(env, device, screen)
  if (!live) return shareError(404, 'That screen isn’t shared from this computer.')
  await turnOff(env, live.id)
  return json({ ok: true })
}

/** POST /screens/<screen>/relink */
export async function relinkScreen(env: Env, device: string, screen: string, origin: string) {
  const live = await liveFor(env, device, screen)
  if (!live) return shareError(404, 'That screen isn’t shared from this computer.')
  const id = await relink(env, live)
  return json({ share: id, url: linkOf(origin, id), version: await versionCount(env, id) })
}

/** GET /screens: each screen this computer has shared, its newest link, and whether it's on. */
export async function listScreens(env: Env, device: string, origin: string) {
  const rows = (await env.DB.prepare('SELECT * FROM shares WHERE device = ? ORDER BY created DESC').bind(device).all<ShareRow>()).results
  const seen = new Set<string>()
  const out = []
  for (const r of rows) {
    if (seen.has(r.screen)) continue
    seen.add(r.screen)
    out.push({ screen: r.screen, share: r.id, url: linkOf(origin, r.id), name: r.name, pushedAt: r.pushedAt, on: !r.revokedAt, version: await versionCount(env, r.id) })
  }
  return json({ screens: out })
}
