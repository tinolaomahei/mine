import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { keyBytes } from './key'
import { b64url, cookie, cookies, type Env, fromB64, json, now, random, same, sha256, shareError, token, toB64 } from './util'

// The owner is a person with a passkey, as in the vault. The first visit sets
// one up (after pasting the share's key, which only the person who deployed it
// has); from then on nobody else can, and every owner page needs a short
// session that only a passkey sign-in starts. Its cookie is HttpOnly and
// SameSite=Strict, so a shared widget's page never carries it.

const SESSION = '__Host-share-session'
const CHALLENGE = '__Host-share-challenge'
export const SESSION_MS = 30 * 60_000
const CHALLENGE_MS = 5 * 60_000

export type Session = { csrf: string }

type RegistrationAnswer = Parameters<typeof verifyRegistrationResponse>[0]['response']
type SignInAnswer = Parameters<typeof verifyAuthenticationResponse>[0]['response']
type AuthBody = { setupKey?: string; csrf?: string; response?: RegistrationAnswer & SignInAnswer }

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

/** A POST from one of the share's own pages: same origin, and for a signed-in owner, the session's CSRF token. */
export function sameOrigin(req: Request) {
  const url = new URL(req.url)
  const origin = req.headers.get('origin')
  // `null` is what a page with a strict referrer policy sends, and what a
  // sandboxed widget sends: the browser's own Sec-Fetch-Site tells them apart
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

const shareName = (env: Env) => env.SHARE_NAME || 'mine share'

/** May this request register a passkey? The first needs the share's key; another needs a signed-in owner. */
async function mayRegister(env: Env, req: Request, path: string, body: AuthBody, owner: boolean) {
  if (owner) {
    const s = await session(env, req)
    return !!s && (await checkCsrf(req, s, body.csrf))
  }
  if (path !== '/auth/register/options') return true
  const key = keyBytes(env)
  let given: Uint8Array | null = null
  try {
    given = fromB64(String(body.setupKey ?? '').trim())
  } catch {}
  return !!key && !!given && (await same(toB64(given), toB64(key)))
}

async function ownerUserId(env: Env) {
  const have = await env.DB.prepare(`SELECT v FROM meta WHERE k = 'owner'`).first<string>('v')
  if (have) return have
  await env.DB.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('owner', ?)`).bind(b64url(random(16))).run()
  return (await env.DB.prepare(`SELECT v FROM meta WHERE k = 'owner'`).first<string>('v'))!
}

async function registerOptions(env: Env, req: Request, owner: boolean) {
  const existing = await env.DB.prepare('SELECT id, transports FROM passkeys').all<{ id: string; transports: string | null }>()
  const options = await generateRegistrationOptions({
    rpName: shareName(env),
    rpID: rp(req).id,
    userName: 'owner',
    userDisplayName: `Owner of ${env.SHARE_NAME || 'this share'}`,
    userID: fromB64(await ownerUserId(env)) as Uint8Array<ArrayBuffer>,
    attestationType: 'none',
    excludeCredentials: existing.results.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  })
  return json(options, 200, { 'set-cookie': await newChallenge(env, owner ? 'add' : 'register', options.challenge) })
}

async function registerVerify(env: Env, req: Request, body: AuthBody, owner: boolean) {
  const challenge = await takeChallenge(env, req, owner ? 'add' : 'register')
  if (!challenge) return shareError(400, 'That took too long. Try again.')
  const { id: rpID, origin } = rp(req)
  let v
  try {
    v = await verifyRegistrationResponse({ response: body.response!, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true })
  } catch (e) {
    return shareError(400, `That passkey didn’t check out: ${(e as Error).message}`)
  }
  if (!v.verified) return shareError(400, 'That passkey didn’t check out.')
  const c = v.registrationInfo.credential
  const insert = owner
    ? env.DB.prepare('INSERT INTO passkeys (id, public_key, counter, transports, created) VALUES (?, ?, ?, ?, ?)')
    : // only if nobody beat them to it: setup is open exactly once
      env.DB.prepare('INSERT INTO passkeys (id, public_key, counter, transports, created) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM passkeys)')
  const r = await insert.bind(c.id, toB64(c.publicKey), c.counter, JSON.stringify(c.transports ?? []), now()).run()
  if (!r.meta.changes) return shareError(409, 'This share already has an owner.')
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env) })
}

async function signInOptions(env: Env, req: Request, owner: boolean) {
  if (!owner) return shareError(409, 'Set up the share first.')
  const keys = await env.DB.prepare('SELECT id, transports FROM passkeys').all<{ id: string; transports: string | null }>()
  const options = await generateAuthenticationOptions({
    rpID: rp(req).id,
    userVerification: 'required',
    allowCredentials: keys.results.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
  })
  return json(options, 200, { 'set-cookie': await newChallenge(env, 'signin', options.challenge) })
}

async function signInVerify(env: Env, req: Request, body: AuthBody) {
  const challenge = await takeChallenge(env, req, 'signin')
  if (!challenge) return shareError(400, 'That took too long. Try again.')
  const credId = String(body.response?.id ?? '')
  const row = await env.DB.prepare('SELECT id, public_key, counter, transports FROM passkeys WHERE id = ?').bind(credId).first<{ id: string; public_key: string; counter: number; transports: string | null }>()
  if (!row) return shareError(403, 'That passkey isn’t this share’s.')
  const { id: rpID, origin } = rp(req)
  let v
  try {
    v = await verifyAuthenticationResponse({
      response: body.response!,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: { id: row.id, publicKey: fromB64(row.public_key) as Uint8Array<ArrayBuffer>, counter: row.counter, transports: row.transports ? JSON.parse(row.transports) : undefined },
    })
  } catch (e) {
    return shareError(403, `That passkey didn’t check out: ${(e as Error).message}`)
  }
  if (!v.verified) return shareError(403, 'That passkey didn’t check out.')
  await env.DB.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(v.authenticationInfo.newCounter, row.id).run()
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env) })
}

/** POST /auth/... : passkey setup and sign-in. */
export async function auth(env: Env, req: Request, path: string): Promise<Response> {
  if (!sameOrigin(req)) return shareError(403, 'That came from another site.')
  const body = (await req.json().catch(() => ({}))) as AuthBody
  const owner = await hasOwner(env)
  const registering = path === '/auth/register/options' || path === '/auth/register/verify'
  if (registering && !(await mayRegister(env, req, path, body, owner)))
    return shareError(403, owner ? 'Sign in first to add another passkey.' : 'That isn’t this share’s key. Paste the SHARE_KEY you set when you deployed it.')
  if (path === '/auth/register/options') return registerOptions(env, req, owner)
  if (path === '/auth/register/verify') return registerVerify(env, req, body, owner)
  if (path === '/auth/signin/options') return signInOptions(env, req, owner)
  if (path === '/auth/signin/verify') return signInVerify(env, req, body)
  return shareError(404, 'Nothing here.')
}
