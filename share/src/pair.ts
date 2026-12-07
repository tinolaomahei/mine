import { type Env, json, now, sha256, shareError, token } from './util'

// Pairing a computer, exactly as the vault does it. mine makes a one-time code
// and opens the share's pair page with it; the owner signs in, checks the first
// six characters match what mine shows, and approves. mine meanwhile asks
// /pair/claim, and gets its token exactly once. Codes are kept only as hashes,
// are good for ten minutes from when the share first sees them, and are spent
// by the first claim.

export const PAIR_MS = 10 * 60_000
export const CODE = /^[A-Za-z0-9_-]{43}$/

type Pair = { code_hash: string; name: string; created: number; expires: number; state: 'waiting' | 'approved' | 'denied' | 'spent' }

export const cleanName = (s: string | null | undefined) => (s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) || 'A computer'

/** The page saw the code: remember it so its ten minutes start now. */
export async function seen(env: Env, code: string, name: string): Promise<Pair | null> {
  const hash = await sha256(code)
  await env.DB.batch([
    // spent codes stay, so a code can never be used twice
    env.DB.prepare(`DELETE FROM pairs WHERE expires < ? AND state != 'spent'`).bind(now() - 24 * 3600e3),
    env.DB.prepare(`INSERT OR IGNORE INTO pairs (code_hash, name, created, expires, state) VALUES (?, ?, ?, ?, 'waiting')`).bind(hash, cleanName(name), now(), now() + PAIR_MS),
  ])
  return env.DB.prepare('SELECT * FROM pairs WHERE code_hash = ?').bind(hash).first<Pair>()
}

/** The owner's yes or no. Only a waiting, unexpired code can be decided. */
export async function decide(env: Env, code: string, yes: boolean) {
  const r = await env.DB.prepare(`UPDATE pairs SET state = ? WHERE code_hash = ? AND state = 'waiting' AND expires >= ?`)
    .bind(yes ? 'approved' : 'denied', await sha256(code), now())
    .run()
  return r.meta.changes === 1
}

/** POST /pair/claim */
export async function claim(env: Env, input: unknown): Promise<Response> {
  const code = (input as { code?: unknown })?.code
  if (typeof code !== 'string' || !CODE.test(code)) return shareError(400, 'That isn’t a pairing code.')
  const hash = await sha256(code)
  // spend it and read it in one step, so two claims can't both win
  const p = await env.DB.prepare(`UPDATE pairs SET state = 'spent' WHERE code_hash = ? AND state = 'approved' AND expires >= ? RETURNING name`).bind(hash, now()).first<{ name: string }>()
  if (p) {
    const id = token(9)
    const t = token(32)
    await env.DB.prepare('INSERT INTO devices (id, name, token_hash, created) VALUES (?, ?, ?, ?)').bind(id, p.name, await sha256(t), now()).run()
    return json({ device: id, token: t })
  }
  const row = await env.DB.prepare('SELECT state, expires FROM pairs WHERE code_hash = ?').bind(hash).first<{ state: string; expires: number }>()
  // not seen yet (the owner hasn't opened the page) or not decided yet: keep asking
  if (!row || (row.state === 'waiting' && row.expires >= now())) return new Response(null, { status: 202, headers: { 'cache-control': 'no-store' } })
  if (row.state === 'denied') return shareError(403, 'The share’s owner said no to pairing this computer.')
  if (row.state === 'spent') return shareError(410, 'That pairing code has been used.')
  return shareError(410, 'That pairing code has expired. Start pairing again in mine.')
}

/** A device's token, from its Authorization header. Revoked or unknown is null. */
export async function device(env: Env, req: Request): Promise<{ id: string; name: string } | null> {
  const m = (req.headers.get('authorization') ?? '').match(/^Bearer\s+([A-Za-z0-9_-]{20,100})$/)
  if (!m) return null
  const d = await env.DB.prepare('SELECT id, name, last_used FROM devices WHERE token_hash = ? AND revoked IS NULL').bind(await sha256(m[1])).first<{ id: string; name: string; last_used: number | null }>()
  if (!d) return null
  if (!d.last_used || d.last_used < now() - 60_000) await env.DB.prepare('UPDATE devices SET last_used = ? WHERE id = ?').bind(now(), d.id).run()
  return { id: d.id, name: d.name }
}
