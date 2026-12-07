// Small helpers shared by the rest of the share.

export type Env = {
  DB: D1Database
  BLOBS: R2Bucket
  /** 32 random bytes, base64. A Worker secret that proves who deployed the share when they make its first passkey. */
  SHARE_KEY?: string
  SHARE_NAME?: string
  /** A second domain for widgets, like "view.example.com". Empty: widgets run on the share's own address. */
  VIEW_HOST?: string
  /** The biggest file a computer may upload, in MB. 25 unless set. */
  MAX_FILE_MB?: string
}

/** The share's own errors: JSON, with a share-error header. */
export function shareError(status: number, error: string, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ error, ...extra }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'share-error': '1', 'cache-control': 'no-store', ...headers } })
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })
}

/** A thrown error that becomes a shareError. */
export class Refused extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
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

/** The SHA-256 of some bytes, as lowercase hex: a blob's address. */
export async function hexOf(bytes: ArrayBuffer | Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export const HEX = /^[0-9a-f]{64}$/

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

/** A cookie only this share's own pages get: HttpOnly, Secure and SameSite=Strict, so a shared widget's page never carries it. */
export function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
}

export const now = () => Date.now()

/** Where to go after signing in: a path on this share, never somewhere else. */
export function safeNext(next: string | null | undefined) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/'
  return next
}

/** The view host, if the share has one: a bare host name, lowercased. */
export function viewHost(env: Env) {
  const h = (env.VIEW_HOST ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  return /^[a-z0-9.-]+(:\d+)?$/.test(h) ? h : ''
}

/** Where shared widgets run: the view host when there is one, else this share's own origin. */
export function viewOrigin(env: Env, url: URL) {
  const h = viewHost(env)
  return h ? `https://${h}` : url.origin
}
