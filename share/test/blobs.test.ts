import { beforeEach, describe, expect, it } from 'vitest'
import { hexOf } from '../src/util'
import { BLOBS, bytesOf, device, reset, share, upload } from './helpers'

beforeEach(reset)

const put = (d: { auth: Record<string, string> }, hex: string, body: BodyInit, type = 'text/plain') => share(`/blobs/${hex}`, { method: 'PUT', headers: { ...d.auth, 'content-type': type }, body })

describe('uploading files', () => {
  it('says which are missing, and stops saying so once they are uploaded', async () => {
    const d = await device()
    const a = await hexOf(bytesOf('one'))
    const b = await hexOf(bytesOf('two'))
    const ask = async () => (await (await share('/blobs/missing', { method: 'POST', headers: d.auth, body: JSON.stringify({ hashes: [a, b, a] }) })).json()) as { missing: string[] }
    expect((await ask()).missing.sort()).toEqual([a, b].sort())
    await upload(d, 'one')
    expect((await ask()).missing).toEqual([b])
  })

  it('refuses bytes that don’t hash to the address, and keeps nothing', async () => {
    const d = await device()
    const hex = await hexOf(bytesOf('what I said'))
    const r = await put(d, hex, 'something else')
    expect(r.status).toBe(400)
    expect(r.headers.get('share-error')).toBe('1')
    expect(await BLOBS.head(`blobs/${hex}`)).toBeNull()
  })

  it('refuses an address that isn’t a lowercase SHA-256', async () => {
    const d = await device()
    const hex = await hexOf(bytesOf('x'))
    expect((await put(d, hex.toUpperCase(), 'x')).status).toBe(400)
    expect((await put(d, 'abc', 'x')).status).toBe(400)
    expect((await share('/blobs/missing', { method: 'POST', headers: d.auth, body: JSON.stringify({ hashes: ['nope'] }) })).status).toBe(400)
  })

  it('answers 413 over the size limit', async () => {
    const d = await device()
    const big = new Uint8Array(1024 * 1024 + 1)
    const r = await put(d, await hexOf(big), big, 'application/octet-stream')
    expect(r.status).toBe(413)
  })

  it('is idempotent, and keeps the type it was given', async () => {
    const d = await device()
    const hex = await upload(d, '{"a":1}', 'application/json')
    expect(await upload(d, '{"a":1}', 'application/json')).toBe(hex)
    const again = await put(d, hex, '{"a":1}')
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ok: true, had: true })
    const o = await BLOBS.head(`blobs/${hex}`)
    expect(o?.httpMetadata?.contentType).toBe('application/json')
  })

  it('needs a paired computer', async () => {
    const hex = await hexOf(bytesOf('x'))
    expect((await share(`/blobs/${hex}`, { method: 'PUT', body: 'x' })).status).toBe(401)
  })
})
