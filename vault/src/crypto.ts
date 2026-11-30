import { type Env, fromB64, random, toB64 } from './util'

// Secrets are locked with AES-GCM under VAULT_KEY, a Worker secret. The key
// lives in Cloudflare's secret store for this Worker, never in D1, so a copy
// of the database alone opens nothing. Each value is bound to where it's kept
// (its connection and field), so a locked value can't be moved to another
// connection and read out there.

/** What .dev.vars.example ships with. A vault whose key is still this won't start. */
export const EXAMPLE_KEY = 'leave-this-and-the-vault-will-give-you-one'

const cache = new Map<string, CryptoKey>()

/** The vault's key, or null when it isn't set up right. */
export async function vaultKey(env: Env): Promise<CryptoKey | null> {
  const raw = keyBytes(env)
  if (!raw) return null
  const k = env.VAULT_KEY!
  let key = cache.get(k)
  if (!key) {
    key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
    cache.set(k, key)
  }
  return key
}

/** The key's 32 bytes, if VAULT_KEY is a real key. */
export function keyBytes(env: Env): Uint8Array | null {
  const k = env.VAULT_KEY?.trim()
  if (!k || k === EXAMPLE_KEY) return null
  try {
    const b = fromB64(k)
    return b.length === 32 ? b : null
  } catch {
    return null
  }
}

/** A fresh key for the person to paste into the Worker's settings. Never stored. */
export const newKey = () => toB64(random(32))

const enc = new TextEncoder()
const dec = new TextDecoder()

export async function seal(key: CryptoKey, where: string, value: string) {
  const iv = random(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(where) }, key, enc.encode(value))
  return `v1.${toB64(iv)}.${toB64(new Uint8Array(ct))}`
}

export async function open(key: CryptoKey, where: string, sealed: string) {
  const [v, iv, ct] = sealed.split('.')
  if (v !== 'v1' || !iv || !ct) throw new Error('unreadable')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: enc.encode(where) }, key, fromB64(ct))
  return dec.decode(pt)
}
