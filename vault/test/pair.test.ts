import { beforeEach, describe, expect, it } from 'vitest'
import { token } from '../src/util'
import { DB, device, owner, reset, vault } from './helpers'

const claim = (code: string) => vault('/pair/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })

beforeEach(reset)

describe('discovery', () => {
  it('says it is a mine vault and where to pair', async () => {
    const r = await vault('/.well-known/mine-vault')
    expect(r.status).toBe(200)
    const j = (await r.json()) as Record<string, unknown>
    expect(j).toMatchObject({ mineVault: 1, name: 'Test vault', pair: '/pair' })
    expect(j.features).toContain('oauth')
  })
})

describe('pairing', () => {
  it('waits, gives the token exactly once after the owner approves, then the code is spent', async () => {
    const code = token(32)
    // mine may ask before the owner has even opened the page
    expect((await claim(code)).status).toBe(202)

    // the page shows the first six characters; without a session it asks for a sign-in
    const o = await owner()
    const page = await vault(`/pair?code=${code}&name=${encodeURIComponent('Tino’s laptop')}`)
    const html = await page.text()
    expect(html).toContain(code.slice(0, 6))
    expect(html).toContain('Sign in')
    expect(html).not.toContain('/pair/approve')
    expect((await claim(code)).status).toBe(202)

    const signedIn = await (await o.get(`/pair?code=${code}&name=Laptop`)).text()
    expect(signedIn).toContain('/pair/approve')

    const ok = await o.post('/pair/approve', { code })
    expect(ok.status).toBe(200)

    const first = await claim(code)
    expect(first.status).toBe(200)
    const j = (await first.json()) as { device: string; token: string }
    expect(j.device).toBeTruthy()
    expect(j.token).toMatch(/^[A-Za-z0-9_-]{43}$/)

    // only a hash of the token is kept
    const rows = await DB.prepare('SELECT token_hash, name FROM devices').all<{ token_hash: string; name: string }>()
    expect(rows.results).toHaveLength(1)
    expect(rows.results[0].token_hash).not.toBe(j.token)
    expect(rows.results[0].name).toBe('Tino’s laptop')

    // the token works
    const st = await vault('/connections/nothing', { headers: { authorization: `Bearer ${j.token}` } })
    expect(st.status).toBe(404)

    // single use
    const again = await claim(code)
    expect(again.status).toBe(410)
    expect(again.headers.get('vault-error')).toBe('1')
    expect(await again.text()).not.toContain(j.token)
    expect((await o.post('/pair/approve', { code })).status).toBe(410)
    expect((await vault(`/pair?code=${code}&name=x`)).status).toBe(410)
  })

  it('expires ten minutes after the vault first sees the code', async () => {
    const code = token(32)
    const o = await owner()
    await o.get(`/pair?code=${code}&name=Laptop`)
    await DB.prepare('UPDATE pairs SET expires = ?').bind(Date.now() - 1).run()
    expect((await o.post('/pair/approve', { code })).status).toBe(410)
    const r = await claim(code)
    expect(r.status).toBe(410)
    expect(r.headers.get('vault-error')).toBe('1')
  })

  it('an approved code that expires before mine claims it is no good either', async () => {
    const code = token(32)
    const o = await owner()
    await o.get(`/pair?code=${code}&name=Laptop`)
    await o.post('/pair/approve', { code })
    await DB.prepare('UPDATE pairs SET expires = ?').bind(Date.now() - 1).run()
    expect((await claim(code)).status).toBe(410)
    expect((await DB.prepare('SELECT COUNT(*) AS n FROM devices').first<number>('n'))).toBe(0)
  })

  it('a no from the owner is final', async () => {
    const code = token(32)
    const o = await owner()
    await o.get(`/pair?code=${code}&name=Laptop`)
    await o.post('/pair/deny', { code })
    expect((await claim(code)).status).toBe(403)
    expect((await o.post('/pair/approve', { code })).status).toBe(410)
  })

  it('approving needs a signed-in owner', async () => {
    const code = token(32)
    await owner()
    await vault(`/pair?code=${code}&name=Laptop`)
    const r = await vault('/pair/approve', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://vault.test' }, body: `code=${code}` })
    expect(r.status).toBe(403)
    expect((await claim(code)).status).toBe(202)
  })

  it('refuses codes that are not codes', async () => {
    expect((await claim('short')).status).toBe(400)
  })
})

describe('devices', () => {
  it('a removed computer gets 401 with a vault-error header', async () => {
    const d = await device()
    expect((await vault('/connections/github', { headers: d.auth })).status).toBe(404)
    const o = await owner()
    expect((await o.post(`/owner/devices/${d.id}/revoke`)).status).toBe(303)
    for (const r of [
      await vault('/connections/github', { headers: d.auth }),
      await vault('/call', { method: 'POST', headers: d.auth, body: JSON.stringify({ connection: 'github', method: 'GET', path: '/user' }) }),
    ]) {
      expect(r.status).toBe(401)
      expect(r.headers.get('vault-error')).toBe('1')
    }
  })

  it('no token, or a made-up one, gets 401', async () => {
    expect((await vault('/connections/github')).status).toBe(401)
    expect((await vault('/connections/github', { headers: { authorization: `Bearer ${token(32)}` } })).status).toBe(401)
  })
})
