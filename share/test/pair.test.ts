import { beforeEach, describe, expect, it } from 'vitest'
import { token } from '../src/util'
import { DB, device, owner, reset, share } from './helpers'

const claim = (code: string) => share('/pair/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })

beforeEach(reset)

describe('discovery', () => {
  it('says it is a mine share, where to pair and where widgets run', async () => {
    const r = await share('/.well-known/mine-share')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ mineShare: 1, name: 'Test shares', pair: '/pair', view: 'https://share.test' })
  })
})

describe('pairing', () => {
  it('waits, gives the token exactly once after the owner approves, then the code is spent', async () => {
    const code = token(32)
    expect((await claim(code)).status).toBe(202)

    const o = await owner()
    const page = await share(`/pair?code=${code}&name=${encodeURIComponent('Tino’s laptop')}`)
    const html = await page.text()
    expect(html).toContain(code.slice(0, 6))
    expect(html).toContain('Sign in')
    expect(html).not.toContain('/pair/approve')
    expect((await claim(code)).status).toBe(202)

    const signedIn = await (await o.get(`/pair?code=${code}&name=Laptop`)).text()
    expect(signedIn).toContain('/pair/approve')
    expect((await o.post('/pair/approve', { code })).status).toBe(200)

    const first = await claim(code)
    expect(first.status).toBe(200)
    const j = (await first.json()) as { device: string; token: string }
    expect(j.token).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const rows = await DB.prepare('SELECT token_hash, name FROM devices').all<{ token_hash: string; name: string }>()
    expect(rows.results).toHaveLength(1)
    expect(rows.results[0].token_hash).not.toBe(j.token)
    expect(rows.results[0].name).toBe('Tino’s laptop')

    const st = await share('/screens', { headers: { authorization: `Bearer ${j.token}` } })
    expect(st.status).toBe(200)
    expect(await st.json()).toEqual({ screens: [] })

    const again = await claim(code)
    expect(again.status).toBe(410)
    expect(again.headers.get('share-error')).toBe('1')
    expect((await o.post('/pair/approve', { code })).status).toBe(410)
  })

  it('expires ten minutes after the share first sees the code', async () => {
    const code = token(32)
    const o = await owner()
    await o.get(`/pair?code=${code}&name=Laptop`)
    await DB.prepare('UPDATE pairs SET expires = ?').bind(Date.now() - 1).run()
    expect((await o.post('/pair/approve', { code })).status).toBe(410)
    expect((await claim(code)).status).toBe(410)
  })

  it('a no from the owner is final', async () => {
    const code = token(32)
    const o = await owner()
    await o.get(`/pair?code=${code}&name=Laptop`)
    await o.post('/pair/deny', { code })
    expect((await claim(code)).status).toBe(403)
    expect((await o.post('/pair/approve', { code })).status).toBe(410)
  })

  it('approving needs a signed-in owner from the share’s own page', async () => {
    const code = token(32)
    const o = await owner()
    await share(`/pair?code=${code}&name=Laptop`)
    const r = await share('/pair/approve', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://share.test' }, body: `code=${code}` })
    expect(r.status).toBe(403)
    expect((await o.post('/pair/approve', { code }, { origin: 'null', site: 'cross-site' })).status).toBe(403)
    expect((await claim(code)).status).toBe(202)
  })

  it('refuses codes that are not codes', async () => {
    expect((await claim('short')).status).toBe(400)
  })
})

describe('computers', () => {
  it('a removed computer gets 401 everywhere a computer goes', async () => {
    const d = await device()
    expect((await share('/screens', { headers: d.auth })).status).toBe(200)
    const o = await owner()
    expect((await o.post(`/owner/devices/${d.id}/revoke`)).status).toBe(303)
    for (const r of [
      await share('/screens', { headers: d.auth }),
      await share('/blobs/missing', { method: 'POST', headers: d.auth, body: JSON.stringify({ hashes: [] }) }),
      await share('/screens/s1', { method: 'DELETE', headers: d.auth }),
    ]) {
      expect(r.status).toBe(401)
      expect(r.headers.get('share-error')).toBe('1')
    }
  })

  it('no token, or a made-up one, gets 401', async () => {
    expect((await share('/screens')).status).toBe(401)
    expect((await share('/screens', { headers: { authorization: `Bearer ${token(32)}` } })).status).toBe(401)
  })
})
