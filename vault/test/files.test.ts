import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { DB, device, owner, reset, vault } from './helpers'

const BUCKET = (env as unknown as { FILES: R2Bucket }).FILES

beforeEach(async () => {
  await reset()
  for (const o of (await BUCKET.list()).objects) await BUCKET.delete(o.key)
})

type Device = { auth: Record<string, string> }
const at = (key: string) => `/files/object?key=${encodeURIComponent(key)}`
const put = (d: Device, key: string, body: string, headers: Record<string, string> = {}) => vault(at(key), { method: 'PUT', headers: { ...d.auth, 'content-type': 'text/plain', 'content-length': String(body.length), ...headers }, body })
const get = (d: Device, path: string, headers: Record<string, string> = {}) => vault(path, { headers: { ...d.auth, ...headers } })

describe('files', () => {
  it('keeps a file, gives it back as it was, lists it and deletes it', async () => {
    const d = await device()
    const key = '2027/01/a b & c (1)é.txt'
    expect((await put(d, key, 'hello')).status).toBe(200)
    const r = await get(d, at(key))
    expect(r.headers.get('content-type')).toBe('text/plain')
    expect(await r.text()).toBe('hello')
    const list = (await (await get(d, '/files?prefix=2027/')).json()) as { files: object[] }
    expect(list.files).toEqual([{ key, size: 5, type: 'text/plain', changed: expect.any(String) }])
    await (await vault(at(key), { method: 'DELETE', headers: d.auth })).text()
    const gone = await get(d, at(key))
    expect(gone.status).toBe(404)
    await gone.text()
  })

  it('only answers a paired computer: not a stranger, a removed one, or a signed-in browser', async () => {
    const d = await device()
    await put(d, 'a', 'private')
    const o = await owner()
    expect((await vault(at('a'))).status).toBe(401)
    expect((await vault('/files')).status).toBe(401)
    expect((await o.get(at('a'))).status).toBe(401)
    await DB.prepare('UPDATE devices SET revoked = 1').run()
    expect((await get(d, at('a'))).status).toBe(401)
  })

  it('never replaces a file', async () => {
    const d = await device()
    await put(d, 'a', 'first')
    expect((await put(d, 'a', 'second')).status).toBe(409)
    expect((await vault('/files/upload?key=a', { method: 'POST', headers: d.auth })).status).toBe(409)
    expect(await (await get(d, at('a'))).text()).toBe('first')
  })

  it('never serves a file as a page on the vault’s own address', async () => {
    const d = await device()
    await put(d, 'a.html', '<script>1</script>', { 'content-type': 'text/html' })
    const r = await get(d, at('a.html'))
    expect(r.headers.get('content-disposition')).toBe('attachment')
    expect(r.headers.get('content-security-policy')).toContain('sandbox')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    await r.text()
  })

  it('gives part of a file', async () => {
    const d = await device()
    await put(d, 'a', '0123456789')
    for (const [range, text, span] of [['bytes=2-4', '234', 'bytes 2-4/10'], ['bytes=7-', '789', 'bytes 7-9/10'], ['bytes=-2', '89', 'bytes 8-9/10']]) {
      const r = await get(d, at('a'), { range })
      expect(r.status).toBe(206)
      expect(r.headers.get('content-range')).toBe(span)
      expect(await r.text()).toBe(text)
    }
  })

  it('takes a big file in parts', async () => {
    const d = await device()
    const one = 'a'.repeat(5 * 1024 * 1024)
    const { upload } = (await (await vault('/files/upload?key=big', { method: 'POST', headers: { ...d.auth, 'content-type': 'video/mp4' } })).json()) as { upload: string }
    const parts: unknown[] = []
    for (const [i, body] of [one, 'end'].entries()) {
      const r = await vault(`/files/upload?key=big&upload=${encodeURIComponent(upload)}&part=${i + 1}`, { method: 'PUT', headers: { ...d.auth, 'content-length': String(body.length) }, body })
      parts.push(await r.json())
    }
    const fin = await vault(`/files/upload/finish?key=big&upload=${encodeURIComponent(upload)}`, { method: 'POST', headers: d.auth, body: JSON.stringify({ parts }) })
    expect(await fin.json()).toEqual({ key: 'big', size: one.length + 3 })
    const r = await get(d, at('big'))
    expect(r.headers.get('content-type')).toBe('video/mp4')
    expect(await r.text()).toBe(one + 'end')
  })

  it('refuses keys that could climb, and files over the limit', async () => {
    const d = await device()
    for (const k of ['', '../a', 'a//b', '/a', 'a/./b', 'a\\b', 'a\nb', 'x'.repeat(1025)]) expect((await put(d, k, 'x')).status, k).toBe(400)
    expect((await put(d, 'a', 'x', { 'content-length': String(101 * 1024 * 1024) })).status).toBe(413)
  })

  it('says it keeps files, and logs what was done without the file’s name', async () => {
    const d = await device()
    expect(((await (await vault('/.well-known/mine-vault')).json()) as { features: string[] }).features).toContain('files')
    await put(d, 'payslip.pdf', 'x')
    const log = await DB.prepare('SELECT connection, method, host, status FROM log').all()
    expect(log.results).toEqual([{ connection: 'files', method: 'PUT', host: 'this vault', status: 200 }])
  })
})
