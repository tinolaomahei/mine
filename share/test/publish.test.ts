import { beforeEach, describe, expect, it } from 'vitest'
import { DB, device, push, reset, screenFiles, share, upload } from './helpers'

beforeEach(reset)

const publish = (d: { auth: Record<string, string> }, screen: string, body: object) =>
  share(`/screens/${screen}`, { method: 'PUT', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })

const shownName = async (id: string) => {
  const html = await (await share(`/s/${id}`)).text()
  return JSON.parse(html.match(/<script id="share" type="application\/json">(.*?)<\/script>/s)![1]) as { items: { id: string }[] }
}

describe('publishing a screen', () => {
  it('refuses with 409 and the missing list until every file is up', async () => {
    const d = await device()
    const f = await screenFiles()
    const none = await publish(d, 'scr-1', { name: 'Home', manifest: f.manifestHex })
    expect(none.status).toBe(409)
    expect(((await none.json()) as { missing: string[] }).missing).toEqual([f.manifestHex])

    await upload(d, f.manifest)
    await upload(d, f.parts.theme)
    const some = await publish(d, 'scr-1', { name: 'Home', manifest: f.manifestHex })
    expect(some.status).toBe(409)
    const j = (await some.json()) as { missing: string[]; error: string }
    expect(j.missing.sort()).toEqual([f.h.html, f.h.js, f.h.todos, f.h.png].sort())
    expect(some.headers.get('share-error')).toBe('1')
    expect(await DB.prepare('SELECT COUNT(*) AS n FROM shares').first<number>('n')).toBe(0)
    expect(await DB.prepare('SELECT COUNT(*) AS n FROM versions').first<number>('n')).toBe(0)
  })

  it('makes the link on the first push and keeps it after', async () => {
    const d = await device()
    const first = await push(d)
    expect(first.share).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(first.url).toBe(`https://share.test/s/${first.share}`)
    expect(first.version).toBe(1)
    const second = await push(d, 'scr-1', 'Book the vet')
    expect(second.share).toBe(first.share)
    expect(second.version).toBe(2)
    const row = await DB.prepare('SELECT manifest FROM shares WHERE id = ?').bind(first.share).first<string>('manifest')
    expect(row).toBe(second.manifestHex)
  })

  it('a refused push leaves the link showing the last good version', async () => {
    const d = await device()
    const good = await push(d)
    const next = await screenFiles('Something new')
    await upload(d, next.manifest)
    const r = await publish(d, 'scr-1', { name: 'Home', manifest: next.manifestHex })
    expect(r.status).toBe(409)
    expect(await DB.prepare('SELECT manifest FROM shares WHERE id = ?').bind(good.share).first<string>('manifest')).toBe(good.manifestHex)
    expect(await DB.prepare('SELECT COUNT(*) AS n FROM versions').first<number>('n')).toBe(1)
    expect((await shownName(good.share)).items).toHaveLength(2)
  })

  it('refuses a manifest that isn’t one', async () => {
    const d = await device()
    const hex = await upload(d, JSON.stringify({ mineShare: 2 }))
    expect((await publish(d, 'scr-1', { manifest: hex })).status).toBe(400)
    const evil = await upload(d, JSON.stringify({ mineShare: 1, theme: 'a'.repeat(64), items: [], widgets: { x: { files: { '../index.html': 'a'.repeat(64) } } } }))
    expect((await publish(d, 'scr-1', { manifest: evil })).status).toBe(400)
    const html = await upload(d, JSON.stringify({ mineShare: 1, theme: 'a'.repeat(64), items: [], widgets: { x: { files: { 'index.html': 'a'.repeat(64) } } }, files: { '/_files/c/page.html': { blob: 'a'.repeat(64), type: 'text/html' } } }))
    expect((await publish(d, 'scr-1', { manifest: html })).status).toBe(400)
    expect((await publish(d, 'scr-1', { manifest: 'nope' })).status).toBe(400)
  })

  it('lists what this computer shared, and only that', async () => {
    const d = await device()
    const other = await device('Other')
    const p = await push(d)
    await push(other, 'scr-9')
    const j = (await (await share('/screens', { headers: d.auth })).json()) as { screens: { screen: string; share: string; on: boolean; version: number }[] }
    expect(j.screens).toEqual([expect.objectContaining({ screen: 'scr-1', share: p.share, on: true, version: 1 })])
  })

  it('one computer can’t point another computer’s link anywhere', async () => {
    const d = await device()
    const other = await device('Other')
    const p = await push(d)
    expect((await share('/screens/scr-1', { method: 'DELETE', headers: other.auth })).status).toBe(404)
    const q = await push(other)
    expect(q.share).not.toBe(p.share)
    expect((await share(`/s/${p.share}`)).status).toBe(200)
  })
})
