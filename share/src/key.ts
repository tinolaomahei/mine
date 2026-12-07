import { type Env, fromB64, random, toB64 } from './util'

// SHARE_KEY is a Worker secret only the person who deployed the share has.
// The share keeps nothing locked with it: it's asked for once, to make the
// first passkey, so whoever finds a fresh deploy first can't claim it.

/** What .dev.vars.example ships with. A share whose key is still this shows how to set one. */
export const EXAMPLE_KEY = 'leave-this-and-the-share-will-give-you-one'

/** The key's 32 bytes, if SHARE_KEY is a real key. */
export function keyBytes(env: Env): Uint8Array | null {
  const k = env.SHARE_KEY?.trim()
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
