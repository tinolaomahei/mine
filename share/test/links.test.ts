import { beforeEach, describe, expect, it } from 'vitest'
import { DB, device, ORIGIN, owner, push, reset, share } from './helpers'

beforeEach(reset)

const works = async (id: string) => (await share(`/s/${id}`)).status === 200 && (await share(`/w/${id}/todos/`)).status === 200

describe('turning links off and giving new ones, from mine', () => {
  it('DELETE turns the link off straight away, page and widgets both', async () => {
    const d = await device()
    const p = await push(d)
    expect(await works(p.share)).toBe(true)
    expect((await share('/screens/scr-1', { method: 'DELETE', headers: d.auth })).status).toBe(200)
    const page = await share(`/s/${p.share}`)
    expect(page.status).toBe(404)
    expect(await page.text()).not.toContain('Book the dentist')
    expect((await share(`/w/${p.share}/todos/`)).status).toBe(404)
    expect((await share(`/s/${p.share}/data/${p.h.todos}`)).status).toBe(404)
    expect((await share(`/w/${p.share}/todos/_files/todos/pic.png`)).status).toBe(404)
    const listed = (await (await share('/screens', { headers: d.auth })).json()) as { screens: { on: boolean }[] }
    expect(listed.screens[0].on).toBe(false)
  })

  it('pushing again after turning off makes a new link; the old one stays dead', async () => {
    const d = await device()
    const p = await push(d)
    await share('/screens/scr-1', { method: 'DELETE', headers: d.auth })
    const q = await push(d)
    expect(q.share).not.toBe(p.share)
    expect(q.version).toBe(1)
    expect(await works(q.share)).toBe(true)
    expect((await share(`/s/${p.share}`)).status).toBe(404)
  })

  it('relink gives a new id with the same screen and versions, and kills the old one', async () => {
    const d = await device()
    const p = await push(d)
    await push(d, 'scr-1', 'Second')
    const r = await share('/screens/scr-1/relink', { method: 'POST', headers: d.auth })
    expect(r.status).toBe(200)
    const j = (await r.json()) as { share: string; url: string; version: number }
    expect(j.share).not.toBe(p.share)
    expect(j.url).toBe(`${ORIGIN}/s/${j.share}`)
    expect(j.version).toBe(2)
    expect(await works(j.share)).toBe(true)
    expect(await works(p.share)).toBe(false)
    expect((await push(d, 'scr-1', 'Third')).share).toBe(j.share)
  })

  it('DELETE and relink of a screen that isn’t shared are 404', async () => {
    const d = await device()
    expect((await share('/screens/nope', { method: 'DELETE', headers: d.auth })).status).toBe(404)
    expect((await share('/screens/nope/relink', { method: 'POST', headers: d.auth })).status).toBe(404)
  })
})

describe('the owner’s pages', () => {
  it('need a passkey session, and show nothing without one', async () => {
    const d = await device()
    const p = await push(d)
    await owner()
    for (const path of ['/', `/shares/${p.share}`]) {
      const r = await share(path)
      expect(r.status, path).toBe(401)
      const html = await r.text()
      expect(html).toContain('data-passkey="signin"')
      expect(html).not.toContain('Home')
      expect(html).not.toContain('Test laptop')
    }
    for (const path of [`/owner/shares/${p.share}/off`, `/owner/shares/${p.share}/relink`, `/owner/shares/${p.share}/restore`, `/owner/devices/${d.id}/revoke`, '/sign-out']) {
      const r = await share(path, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'version=1' })
      expect(r.status, path).toBe(403)
    }
    expect(await works(p.share)).toBe(true)
  })

  it('a session still needs the CSRF token and the share’s own origin', async () => {
    const d = await device()
    const p = await push(d)
    const o = await owner()
    expect((await o.post(`/owner/shares/${p.share}/off`, {}, { csrf: 'wrong' })).status).toBe(403)
    expect((await o.post(`/owner/shares/${p.share}/off`, {}, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await o.post(`/owner/shares/${p.share}/off`, {}, { origin: 'null', site: 'cross-site' })).status).toBe(403)
    expect(await works(p.share)).toBe(true)
  })

  it('list every shared screen and the computers, and turn a link off', async () => {
    const d = await device()
    const p = await push(d)
    const o = await owner()
    const html = await (await o.get('/')).text()
    expect(html).toContain(`/s/${p.share}`)
    expect(html).toContain('Home')
    expect(html).toContain('Test laptop')
    expect((await o.post(`/owner/shares/${p.share}/off`)).status).toBe(303)
    expect(await works(p.share)).toBe(false)
    expect(await (await o.get('/')).text()).toContain('Turned off')
  })

  it('give a new link', async () => {
    const d = await device()
    const p = await push(d)
    const o = await owner()
    const r = await o.post(`/owner/shares/${p.share}/relink`)
    expect(r.status).toBe(303)
    const id = r.headers.get('location')!.split('/').pop()!
    expect(id).not.toBe(p.share)
    expect(await works(id)).toBe(true)
    expect(await works(p.share)).toBe(false)
  })

  it('go back to an earlier version, at the same link', async () => {
    const d = await device()
    const first = await push(d, 'scr-1', 'First')
    const second = await push(d, 'scr-1', 'Second')
    const o = await owner()
    const page = await (await o.get(`/shares/${first.share}`)).text()
    expect(page).toContain('Version 2')
    expect(page).toContain('Showing')
    const v1 = await DB.prepare('SELECT id FROM versions WHERE manifest = ?').bind(first.manifestHex).first<number>('id')
    expect((await o.post(`/owner/shares/${first.share}/restore`, { version: String(v1) })).status).toBe(303)
    expect(await DB.prepare('SELECT manifest FROM shares WHERE id = ?').bind(first.share).first<string>('manifest')).toBe(first.manifestHex)
    expect((await share(`/s/${first.share}/data/${first.h.todos}`)).status).toBe(200)
    expect((await share(`/s/${first.share}/data/${second.h.todos}`)).status).toBe(404)
  })

  it('removing a computer stops its pushes', async () => {
    const d = await device()
    await push(d)
    const o = await owner()
    await o.post(`/owner/devices/${d.id}/revoke`)
    await expect(push(d)).rejects.toThrow(/401/)
  })
})
