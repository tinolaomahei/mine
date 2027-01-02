// Signed links for S3 storage (AWS Signature Version 4, in the query string).
// AWS S3, Cloudflare R2, Backblaze B2, MinIO and others all take them. A link
// allows one method on one object for a few minutes, so a file goes straight
// between mine and the bucket and whoever holds the keys never handles it.
//
// The same file is in vault/src and desktop/src/main/storage: the vault is
// deployed from its own folder, so it can't import mine's. Change both.

export const SIGN_METHODS = ['GET', 'HEAD', 'PUT', 'DELETE'] as const
export type SignMethod = (typeof SIGN_METHODS)[number]

/** One object in a bucket, or with no key, a list of what's in it. */
export type SignRequest = {
  method: SignMethod
  /** The object's key, as it is: signing encodes it. */
  key: string
  query?: Record<string, string>
  /** Headers the request must be sent with, exactly. */
  headers?: Record<string, string>
  /** How long the link works, in seconds. */
  expires?: number
}

export type SignedLink = { url: string; headers: Record<string, string>; expires: number }

/** Long enough to start a transfer; one under way carries on past it. */
export const MAX_EXPIRES = 15 * 60
const DEFAULT_EXPIRES = 5 * 60

// Only what reading, writing and listing files needs. S3 picks what a request
// does from its query and headers (?policy, ?acl, x-amz-copy-source), so
// anything else could turn a link for a file into a change to the bucket.
const LIST_QUERY = new Set(['list-type', 'prefix', 'delimiter', 'max-keys', 'start-after', 'continuation-token'])
const READ_QUERY = new Set(['response-content-type', 'response-content-disposition'])
const HEADERS: Record<SignMethod, Set<string>> = {
  GET: new Set(),
  HEAD: new Set(),
  PUT: new Set(['content-type', 'content-length']),
  DELETE: new Set(),
}

const utf8 = new TextEncoder()
// RFC 3986: encodeURIComponent leaves these five alone, and S3 doesn't
const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
/** Half of an emoji, say, which can't be encoded. */
const broken = (s: string) => {
  try {
    encodeURIComponent(s)
    return false
  } catch {
    return true
  }
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', utf8.encode(s)))

async function hmac(key: Uint8Array<ArrayBuffer>, s: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, utf8.encode(s)))
}

/** What's wrong with a file's key, if anything. */
export function badKey(key: unknown): string | null {
  if (typeof key !== 'string' || broken(key) || utf8.encode(key).length > 1024) return 'key must be a string of 1024 bytes at most.'
  // an address drops "." and "..", so a key with them could climb out of the bucket
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(key) || key.split('/').some((s) => s === '' || s === '.' || s === '..')) return 'That key isn’t usable.'
  return null
}

/** Check a request from a caller, and keep only what may be signed. Throws an Error that says what's wrong. */
export function parseSign(input: unknown): Required<SignRequest> {
  const r = (input ?? {}) as Record<string, unknown>
  const method = SIGN_METHODS.find((m) => m === r.method)
  if (!method) throw new Error(`method must be ${SIGN_METHODS.join(', ')}.`)
  const key = (r.key ?? '') as string
  const bad = key === '' ? null : badKey(key)
  if (bad) throw new Error(bad)
  if (!key && method !== 'GET') throw new Error(`A ${method} needs the key of one file.`)

  const query = strings(r.query, 'query')
  const allowed = !key ? LIST_QUERY : method === 'GET' ? READ_QUERY : new Set<string>()
  for (const k of Object.keys(query)) if (!allowed.has(k)) throw new Error(`“${k}” can’t be in the query of a signed link like that.`)
  if (!key && query['list-type'] !== '2') throw new Error('A link with no key lists files: its query needs list-type=2.')

  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(strings(r.headers, 'headers'))) {
    const name = k.toLowerCase()
    if (!HEADERS[method].has(name)) throw new Error(`“${k}” can’t be a header of a signed ${method}.`)
    if (name in headers || !/^[\x20-\x7e]{1,500}$/.test(v)) throw new Error(`The header “${k}” isn’t usable.`)
    headers[name] = v.trim().replace(/ +/g, ' ')
  }

  const expires = r.expires ?? DEFAULT_EXPIRES
  if (typeof expires !== 'number' || !Number.isInteger(expires) || expires < 1 || expires > MAX_EXPIRES) throw new Error(`expires is in seconds, from 1 to ${MAX_EXPIRES}.`)
  return { method, key, query, headers, expires }
}

function strings(v: unknown, what: string): Record<string, string> {
  if (v == null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what} must be an object of strings.`)
  for (const [k, x] of Object.entries(v)) if (typeof x !== 'string' || broken(x)) throw new Error(`${what}.${k} must be a string.`)
  return { ...(v as Record<string, string>) }
}

/**
 * The link for a request parseSign has checked. base is the bucket's address:
 * https://bucket.s3.eu-west-1.amazonaws.com, or https://host/bucket.
 */
export async function signLink(base: string, keys: { access: string; secret: string; region: string }, r: Required<SignRequest>, at = new Date()): Promise<SignedLink> {
  const root = new URL(base)
  const path = `${root.pathname.replace(/\/+$/, '')}/${r.key.split('/').map(encode).join('/')}`
  const time = at.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const scope = `${time.slice(0, 8)}/${keys.region}/s3/aws4_request`
  const headers: Record<string, string> = { ...r.headers, host: root.host }
  const names = Object.keys(headers).sort()
  const query = Object.entries({
    ...r.query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${keys.access}/${scope}`,
    'X-Amz-Date': time,
    'X-Amz-Expires': String(r.expires),
    'X-Amz-SignedHeaders': names.join(';'),
  })
    .map(([k, v]) => [encode(k), encode(v)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const canonical = [r.method, path, query, ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n')
  const toSign = ['AWS4-HMAC-SHA256', time, scope, await sha256(canonical)].join('\n')
  let k = utf8.encode(`AWS4${keys.secret}`) as Uint8Array<ArrayBuffer>
  for (const part of [time.slice(0, 8), keys.region, 's3', 'aws4_request']) k = await hmac(k, part)
  const signature = [...(await hmac(k, toSign))].map((x) => x.toString(16).padStart(2, '0')).join('')
  return { url: `${root.origin}${path}?${query}&X-Amz-Signature=${signature}`, headers: r.headers, expires: at.getTime() + r.expires * 1000 }
}
