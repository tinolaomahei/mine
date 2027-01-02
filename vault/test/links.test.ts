import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { DB, device, everything, owner, reset, vault } from './helpers'

const BUCKET = (env as unknown as { FILES: R2Bucket }).FILES
const KEY = 'attachments/abc/1.docx'

beforeEach(async () => {
  await reset()
  for (const o of (await BUCKET.list()).objects) await BUCKET.delete(o.key)
  await BUCKET.put(KEY, 'the plan', { httpMetadata: { contentType: 'text/html' } })
  await BUCKET.put('attachments/abc/2.txt', 'private')
})

type Device = { auth: Record<string, string> }
const make = (d: Device, body: object) => vault('/files/links', { method: 'POST', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const made = async (d: Device, body: object = {}) => (await (await make(d, { key: KEY, name: 'Plan é "1".docx', ...body })).json()) as { url: string; expires: number }
const visit = (url: string, init?: RequestInit) => vault(new URL(url).pathname, init)
const list = async (d: Device) => ((await (await vault('/files/links', { headers: d.auth })).json()) as { links: object[] }).links

describe('links to a file', () => {
  it('lets anyone download that file, under its own name, and never as a page', async () => {
    const d = await device()
    const l = await made(d)
    const r = await visit(l.url)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="Plan _ _1_.docx"; filename*=UTF-8''Plan%20%C3%A9%20_1_.docx`)
    expect(r.headers.get('content-security-policy')).toContain('sandbox')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await r.text()).toBe('the plan')
    expect((await visit(l.url, { method: 'HEAD' })).headers.get('content-length')).toBe('8')
    expect(await list(d)).toEqual([{ key: KEY, name: 'Plan é _1_.docx', url: l.url, expires: l.expires }])
  })

  it('can only be made, seen or turned off by a paired computer', async () => {
    const d = await device()
    await made(d)
    const o = await owner()
    for (const auth of [{}, { cookie: o.cookie }])
      for (const method of ['GET', 'POST', 'DELETE']) {
        const r = await vault(`/files/links?key=${KEY}`, { method, headers: auth as Record<string, string>, ...(method === 'POST' ? { body: '{}' } : {}) })
        expect(r.status).toBe(401)
        await r.text()
      }
    expect(await list(d)).toHaveLength(1)
  })

  it('stops when it’s turned off, when it ends, when a new one is made and when the file goes', async () => {
    const d = await device()
    const gone = async (url: string) => {
      const r = await visit(url)
      expect(r.status).toBe(404)
      expect(await r.text()).not.toContain('the plan')
    }
    const a = await made(d)
    await (await vault(`/files/links?key=${KEY}`, { method: 'DELETE', headers: d.auth })).text()
    await gone(a.url)
    const b = await made(d)
    const c = await made(d)
    await gone(b.url)
    await DB.prepare('UPDATE links SET expires = ?').bind(Date.now() - 1).run()
    await gone(c.url)
    expect(await list(d)).toEqual([])
    const e = await made(d)
    await (await vault(`/files/object?key=${KEY}`, { method: 'DELETE', headers: d.auth })).text()
    await BUCKET.put(KEY, 'the plan')
    await gone(e.url)
    await gone(`https://vault.test/f/${'A'.repeat(43)}`)
  })

  it('refuses a file that isn’t there, a bad key and a link that lasts too long', async () => {
    const d = await device()
    for (const [body, status] of [[{ key: 'no' }, 404], [{ key: '../x' }, 400], [{}, 400], [{ key: KEY, days: 31 }, 400], [{ key: KEY, days: 0 }, 400], [{ key: KEY, days: '7' }, 400]] as const) {
      const r = await make(d, body)
      expect(r.status).toBe(status)
      await r.text()
    }
  })

  it('keeps no working link in the database or the log', async () => {
    const d = await device()
    const l = await made(d)
    await everything(await visit(l.url))
    const t = l.url.split('/').pop()!
    for (const table of ['links', 'log']) expect(JSON.stringify((await DB.prepare(`SELECT * FROM ${table}`).all()).results)).not.toContain(t)
  })
})
