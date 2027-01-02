// Small helpers shared by the rest of the vault.

export type Env = {
  DB: D1Database
  /** Where files go (files.ts). Left out of a vault that only keeps secrets. */
  FILES?: R2Bucket
  /** 32 random bytes, base64. A Worker secret, so it never sits in D1 with the data it locks. */
  VAULT_KEY?: string
  VAULT_NAME?: string
}

/** The vault's own errors: JSON, with a vault-error header so they can't pass for a service's. */
export function vaultError(status: number, error: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'vault-error': '1', 'cache-control': 'no-store', ...headers } })
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })
}

/** A thrown error that becomes a vaultError. */
export class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export function b64url(bytes: ArrayBuffer | Uint8Array) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64(s: string) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export const toB64 = (b: Uint8Array) => {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}

export function random(n = 32) {
  return crypto.getRandomValues(new Uint8Array(n))
}

/** A random token, base64url. */
export const token = (n = 32) => b64url(random(n))

export async function sha256(s: string) {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
}

/** Equal without leaking where they differ. Both are hashed first so lengths don't leak either. */
export async function same(a: string, b: string) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)])
  let d = 0
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i)
  return d === 0 && x.length === y.length
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function cookies(req: Request) {
  const out: Record<string, string> = {}
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

/** A cookie only this vault's pages get: HttpOnly, Secure, and Strict unless asked otherwise. */
export function cookie(name: string, value: string, maxAge: number, sameSite: 'Strict' | 'Lax' = 'Strict') {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=${sameSite}`
}

export const now = () => Date.now()

/** Where to go after signing in: a path on this vault, never somewhere else. */
export function safeNext(next: string | null | undefined) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/'
  return next
}
