import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

// The lock on the link between mine and a phone (spec/mine-mobile.md, "The
// handshake"). Both sides have a lasting P-256 key and make a fresh one per
// connection; the three shared secrets between them make the keys, so only the
// phone that was let in can talk, and an old recording can't be opened later.
//
// The first time, both show a six-digit code made from everything that was
// said. The phone commits to its keys before it sees the computer's, so someone
// in the middle gets one guess in a million at making the two codes match.
//
// This file imports only Node, so its test can run it as it is.

const CURVE = 'prime256v1'
const LABEL = 'mine phone link v1'
const sha = (...b: Uint8Array[]) => {
  const h = createHash('sha256')
  for (const x of b) h.update(x)
  return h.digest()
}
const unb64 = (v: unknown, bytes: number) => {
  const b = Buffer.from(typeof v === 'string' ? v : '', 'base64')
  if (b.length !== bytes) throw new Error('A bad handshake.')
  return b
}
const sized = (b: Buffer) => {
  const n = Buffer.alloc(4)
  n.writeUInt32BE(b.length)
  return Buffer.concat([n, b])
}

export type KeyPair = { secret: string; public: string }
export function newKey(): KeyPair {
  const e = createECDH(CURVE)
  e.generateKeys()
  return { secret: e.getPrivateKey('base64'), public: e.getPublicKey('base64') }
}
function shared(mine: KeyPair, theirs: string) {
  const e = createECDH(CURVE)
  e.setPrivateKey(Buffer.from(mine.secret, 'base64'))
  // refuses a point that isn't on the curve
  return e.computeSecret(Buffer.from(theirs, 'base64'))
}

/** Sealed messages, one key each way. Each is numbered, so none can be dropped, repeated or swapped. */
export class Sealed {
  private out = 0n
  private in = 0n
  private sendKey: Buffer
  private openKey: Buffer
  constructor(sendKey: Buffer, openKey: Buffer) {
    this.sendKey = sendKey
    this.openKey = openKey
  }
  private static nonce(n: bigint) {
    const b = Buffer.alloc(12)
    b.writeBigUInt64BE(n, 4)
    return b
  }
  seal(text: string | Buffer): Buffer {
    const c = createCipheriv('aes-256-gcm', this.sendKey, Sealed.nonce(this.out++))
    return Buffer.concat([c.update(text as Buffer), c.final(), c.getAuthTag()])
  }
  open(b: Buffer): Buffer {
    if (b.length < 16) throw new Error('Too short.')
    const d = createDecipheriv('aes-256-gcm', this.openKey, Sealed.nonce(this.in++), { authTagLength: 16 })
    d.setAuthTag(b.subarray(b.length - 16))
    return Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()])
  }
}

function keysOf(secrets: Buffer[], frames: Buffer[]) {
  const k = Buffer.from(hkdfSync('sha256', Buffer.concat(secrets), sha(...frames.map(sized)), LABEL, 72))
  const code = String(k.readBigUInt64BE(64) % 1_000_000n).padStart(6, '0')
  return { toComputer: k.subarray(0, 32), toPhone: k.subarray(32, 64), code }
}

export type Opened = { link: Sealed; code: string; theirs: string }

/** The computer's side: answer the phone's first frame, then open its second. */
export function answer(first: Buffer, me: { key: KeyPair; id: string; name: string; version: number }) {
  const hi = JSON.parse(first.toString('utf8')) as { v?: unknown; commit?: unknown }
  if (hi.v !== 1) throw new Error('A phone speaking a version mine doesn’t know.')
  const commit = unb64(hi.commit, 32)
  const fresh = newKey()
  const reply = Buffer.from(JSON.stringify({ v: 1, id: me.id, name: me.name, app: me.version, fresh: fresh.public, key: me.key.public, nonce: randomBytes(16).toString('base64') }))
  const finish = (third: Buffer): Opened => {
    const m = JSON.parse(third.toString('utf8')) as Record<string, unknown>
    const f = unb64(m.fresh, 65)
    const k = unb64(m.key, 65)
    if (!timingSafeEqual(sha(f, k, unb64(m.nonce, 16)), commit)) throw new Error('The phone changed its mind half way.')
    const theirs = k.toString('base64')
    const secrets = [shared(fresh, f.toString('base64')), shared(me.key, f.toString('base64')), shared(fresh, theirs)]
    const keys = keysOf(secrets, [first, reply, third])
    return { link: new Sealed(keys.toPhone, keys.toComputer), code: keys.code, theirs }
  }
  return { reply, finish }
}

/** The phone's side. The app has its own in Kotlin; this one is for tests. */
export function approach(key: KeyPair) {
  const fresh = newKey()
  const nonce = randomBytes(16)
  const f = Buffer.from(fresh.public, 'base64')
  const k = Buffer.from(key.public, 'base64')
  const first = Buffer.from(JSON.stringify({ v: 1, commit: sha(f, k, nonce).toString('base64') }))
  const finish = (reply: Buffer): Opened & { third: Buffer } => {
    const m = JSON.parse(reply.toString('utf8')) as Record<string, string>
    const third = Buffer.from(JSON.stringify({ fresh: fresh.public, key: key.public, nonce: nonce.toString('base64') }))
    const secrets = [shared(fresh, m.fresh), shared(fresh, m.key), shared(key, m.fresh)]
    const keys = keysOf(secrets, [first, reply, third])
    return { link: new Sealed(keys.toComputer, keys.toPhone), code: keys.code, theirs: m.key, third }
  }
  return { first, finish }
}

/** Splits a stream into frames: four bytes of length, then that many bytes. */
export class Frames {
  private buf: Buffer[] = []
  private have = 0
  max: number
  constructor(max: number) {
    this.max = max
  }
  static wrap(b: Buffer) {
    return sized(b)
  }
  *push(chunk: Buffer): Generator<Buffer> {
    this.buf.push(chunk)
    this.have += chunk.length
    while (this.have >= 4) {
      if (this.buf[0].length < 4) this.buf = [Buffer.concat(this.buf)]
      const want = this.buf[0].readUInt32BE(0)
      if (want > this.max) throw new Error('Too big.')
      if (this.have < want + 4) return
      const all = this.buf.length === 1 ? this.buf[0] : Buffer.concat(this.buf)
      this.buf = all.length > want + 4 ? [all.subarray(want + 4)] : []
      this.have = all.length - want - 4
      yield all.subarray(4, want + 4)
    }
  }
}
