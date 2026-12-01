import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { keyBytes } from './crypto'
import { b64url, cookie, cookies, type Env, fromB64, json, now, random, same, sha256, token, toB64, vaultError } from './util'

// The owner is a person with a passkey. The first visit sets one up (after
// pasting the vault's key, which only the person who deployed it has); from
// then on nobody else can, and every owner page needs a short session that
// only a passkey sign-in starts.

const SESSION = '__Host-vault-session'
const CHALLENGE = '__Host-vault-challenge'
export const SESSION_MS = 30 * 60_000
const CHALLENGE_MS = 5 * 60_000

export type Session = { csrf: string }

export async function hasOwner(env: Env) {
  return !!(await env.DB.prepare('SELECT 1 FROM passkeys LIMIT 1').first())
}

export async function session(env: Env, req: Request): Promise<Session | null> {
  const id = cookies(req)[SESSION]
  if (!id) return null
  const row = await env.DB.prepare('SELECT csrf, expires FROM sessions WHERE hash = ?').bind(await sha256(id)).first<{ csrf: string; expires: number }>()
  if (!row || row.expires < now()) return null
  return { csrf: row.csrf }
}

async function startSession(env: Env) {
  const id = token()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now()),
    env.DB.prepare('INSERT INTO sessions (hash, csrf, expires) VALUES (?, ?, ?)').bind(await sha256(id), token(), now() + SESSION_MS),
  ])
  return cookie(SESSION, id, SESSION_MS / 1000)
}

export async function endSession(env: Env, req: Request) {
  const id = cookies(req)[SESSION]
  if (id) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha256(id)).run()
  return cookie(SESSION, '', 0)
}

/** A POST from one of the vault's own pages: same origin, and for a signed-in owner, the session's CSRF token. */
export function sameOrigin(req: Request) {
  const url = new URL(req.url)
  const origin = req.headers.get('origin')
  // `null` is what a page with a strict referrer policy sends; the browser's own
  // Sec-Fetch-Site still says where the request came from
  if (origin && origin !== 'null') return origin === url.origin
  const site = req.headers.get('sec-fetch-site')
  return site === 'same-origin'
}

export async function checkCsrf(req: Request, s: Session, given: string | null | undefined) {
  return sameOrigin(req) && !!given && (await same(given, s.csrf))
}

const rp = (req: Request) => {
  const u = new URL(req.url)
  return { id: u.hostname, origin: u.origin }
}

async function newChallenge(env: Env, kind: string, challenge: string) {
  const id = token()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expires < ?').bind(now()),
    env.DB.prepare('INSERT INTO challenges (id, challenge, kind, expires) VALUES (?, ?, ?, ?)').bind(await sha256(id), challenge, kind, now() + CHALLENGE_MS),
  ])
  return cookie(CHALLENGE, id, CHALLENGE_MS / 1000)
}

async function takeChallenge(env: Env, req: Request, kind: string) {
  const id = cookies(req)[CHALLENGE]
  if (!id) return null
  const row = await env.DB.prepare('DELETE FROM challenges WHERE id = ? RETURNING challenge, kind, expires').bind(await sha256(id)).first<{ challenge: string; kind: string; expires: number }>()
  return row && row.kind === kind && row.expires >= now() ? row.challenge : null
}

/** POST /auth/... : passkey setup and sign-in. */
export async function auth(env: Env, req: Request, path: string): Promise<Response> {
  if (!sameOrigin(req)) return vaultError(403, 'That came from another site.')
  const body = (await req.json().catch(() => ({}))) as { setupKey?: string; csrf?: string; response?: any }
  const { id: rpID, origin } = rp(req)
  const owner = await hasOwner(env)

  if (path === '/auth/register/options' || path === '/auth/register/verify') {
    // the first passkey needs the vault's key; another one needs a signed-in owner
    if (owner) {
      const s = await session(env, req)
      if (!s || !(await checkCsrf(req, s, body.csrf))) return vaultError(403, 'Sign in first to add another passkey.')
    } else if (path === '/auth/register/options') {
      const key = keyBytes(env)
      let given: Uint8Array | null = null
      try {
        given = fromB64(String(body.setupKey ?? '').trim())
      } catch {}
      if (!key || !given || !(await same(toB64(given), toB64(key)))) return vaultError(403, 'That isn’t this vault’s key. Paste the VAULT_KEY you set when you deployed it.')
    }
  }

  if (path === '/auth/register/options') {
    const existing = await env.DB.prepare('SELECT id, transports FROM passkeys').all<{ id: string; transports: string | null }>()
    let userId = await env.DB.prepare(`SELECT v FROM meta WHERE k = 'owner'`).first<string>('v')
    if (!userId) {
      userId = b64url(random(16))
      await env.DB.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('owner', ?)`).bind(userId).run()
      userId = (await env.DB.prepare(`SELECT v FROM meta WHERE k = 'owner'`).first<string>('v'))!
    }
    const options = await generateRegistrationOptions({
      rpName: env.VAULT_NAME || 'mine vault',
      rpID,
      userName: 'owner',
      userDisplayName: `Owner of ${env.VAULT_NAME || 'this vault'}`,
      userID: fromB64(userId) as Uint8Array<ArrayBuffer>,
      attestationType: 'none',
      excludeCredentials: existing.results.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    })
    return json(options, 200, { 'set-cookie': await newChallenge(env, owner ? 'add' : 'register', options.challenge) })
  }

  if (path === '/auth/register/verify') {
    const challenge = await takeChallenge(env, req, owner ? 'add' : 'register')
    if (!challenge) return vaultError(400, 'That took too long. Try again.')
    let v
    try {
      v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true })
    } catch (e) {
      return vaultError(400, `That passkey didn’t check out: ${(e as Error).message}`)
    }
    if (!v.verified) return vaultError(400, 'That passkey didn’t check out.')
    const c = v.registrationInfo.credential
    const insert = owner
      ? env.DB.prepare('INSERT INTO passkeys (id, public_key, counter, transports, created) VALUES (?, ?, ?, ?, ?)')
      : // only if nobody beat them to it: setup is open exactly once
        env.DB.prepare('INSERT INTO passkeys (id, public_key, counter, transports, created) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM passkeys)')
    const r = await insert.bind(c.id, toB64(c.publicKey), c.counter, JSON.stringify(c.transports ?? []), now()).run()
    if (!r.meta.changes) return vaultError(409, 'This vault already has an owner.')
    return json({ ok: true }, 200, { 'set-cookie': await startSession(env) })
  }

  if (path === '/auth/signin/options') {
    if (!owner) return vaultError(409, 'Set up the vault first.')
    const keys = await env.DB.prepare('SELECT id, transports FROM passkeys').all<{ id: string; transports: string | null }>()
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'required',
      allowCredentials: keys.results.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
    })
    return json(options, 200, { 'set-cookie': await newChallenge(env, 'signin', options.challenge) })
  }

  if (path === '/auth/signin/verify') {
    const challenge = await takeChallenge(env, req, 'signin')
    if (!challenge) return vaultError(400, 'That took too long. Try again.')
    const credId = String(body.response?.id ?? '')
    const row = await env.DB.prepare('SELECT id, public_key, counter, transports FROM passkeys WHERE id = ?').bind(credId).first<{ id: string; public_key: string; counter: number; transports: string | null }>()
    if (!row) return vaultError(403, 'That passkey isn’t this vault’s.')
    let v
    try {
      v = await verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: { id: row.id, publicKey: fromB64(row.public_key) as Uint8Array<ArrayBuffer>, counter: row.counter, transports: row.transports ? JSON.parse(row.transports) : undefined },
      })
    } catch (e) {
      return vaultError(403, `That passkey didn’t check out: ${(e as Error).message}`)
    }
    if (!v.verified) return vaultError(403, 'That passkey didn’t check out.')
    await env.DB.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(v.authenticationInfo.newCounter, row.id).run()
    return json({ ok: true }, 200, { 'set-cookie': await startSession(env) })
  }

  return vaultError(404, 'Nothing here.')
}

/** For tests and first-run tooling: start a session without a passkey ceremony. Not routed. */
export const _startSession = startSession
