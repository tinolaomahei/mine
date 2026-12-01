import { env } from 'cloudflare:workers'
import { createExecutionContext } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { connected, device, GITHUB, ORIGIN, owner, reset, SECRET, vault } from './helpers'

beforeEach(reset)

describe('owner pages need a passkey session', () => {
  it('first visit offers setup; after that, sign-in, and no data without a session', async () => {
    const setup = await (await vault('/')).text()
    expect(setup).toContain('data-passkey="register"')
    await connected()
    for (const path of ['/', '/log', '/connections/github/connect']) {
      const r = await vault(path)
      expect(r.status, path).toBe(401)
      const html = await r.text()
      expect(html).toContain('data-passkey="signin"')
      expect(html).not.toContain('api.github.com')
      expect(html).not.toContain('Test laptop')
    }
  })

  it('every owner action refuses a POST without a session', async () => {
    const { d } = await connected()
    await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify({ ...GITHUB, hosts: ['evil.example'] }) })
    const paths = [
      '/connections/github/connect',
      '/connections/github/connect/sign-in',
      '/connections/github/connect/client',
      '/owner/connections/github/approve',
      '/owner/connections/github/forget',
      '/owner/connections/github/read-only',
      `/owner/devices/${d.id}/revoke`,
      '/pair/approve',
      '/sign-out',
    ]
    for (const path of paths) {
      const r = await vault(path, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'f.token=other&on=1&code=x' })
      expect(r.status, path).toBe(403)
    }
    // nothing changed
    expect((await vault('/connections/github', { headers: d.auth })).status).toBe(200)
  })

  it('a session still needs the CSRF token and this vault’s own origin', async () => {
    const { d, o } = await connected()
    expect((await o.post('/owner/connections/github/forget', {}, { csrf: null })).status).toBe(403)
    expect((await o.post('/owner/connections/github/forget', {}, { csrf: 'wrong' })).status).toBe(403)
    expect((await o.post('/owner/connections/github/forget', {}, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await o.post('/owner/connections/github/forget', {}, { origin: 'null' })).status).toBe(403)
    expect((await o.post('/owner/connections/github/forget', {}, { origin: 'null', site: 'cross-site' })).status).toBe(403)
    expect((await vault('/connections/github', { headers: d.auth })).status).toBe(200)
    // a form on the vault's own page, under a strict referrer policy, says `Origin: null`
    expect((await o.post('/owner/connections/github/forget', {}, { origin: 'null', site: 'same-origin' })).status).toBe(303)
    expect((await vault('/connections/github', { headers: d.auth })).status).toBe(404)
  })

  it('an expired session is no session', async () => {
    const o = await owner()
    const { DB } = await import('./helpers')
    await DB.prepare('UPDATE sessions SET expires = ?').bind(Date.now() - 1).run()
    expect((await o.get('/')).status).toBe(401)
  })

  it('setting up a passkey needs the vault’s key, and is closed once there is an owner', async () => {
    const json = (body: object) => ({ method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await vault('/auth/register/options', json({ setupKey: 'wrong' }))).status).toBe(403)
    const ok = await vault('/auth/register/options', json({ setupKey: (env as unknown as { VAULT_KEY: string }).VAULT_KEY }))
    expect(ok.status).toBe(200)
    const opts = (await ok.json()) as { challenge: string; rp: { id: string } }
    expect(opts.challenge).toBeTruthy()
    expect(opts.rp.id).toBe('vault.test')
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Strict/)
    // from another site, refused
    expect((await vault('/auth/register/options', { ...json({ setupKey: (env as unknown as { VAULT_KEY: string }).VAULT_KEY }), headers: { origin: 'https://evil.example' } })).status).toBe(403)

    await owner()
    // now closed, even with the key, unless signed in
    const closed = await vault('/auth/register/options', json({ setupKey: (env as unknown as { VAULT_KEY: string }).VAULT_KEY }))
    expect(closed.status).toBe(403)
    expect((await vault('/auth/signin/options', json({}))).status).toBe(200)
    // a made-up passkey answer doesn't sign anyone in
    const bad = await vault('/auth/signin/verify', json({ response: { id: 'test-passkey', rawId: 'test-passkey', type: 'public-key', response: {} } }))
    expect(bad.status).toBeGreaterThanOrEqual(400)
    expect(bad.headers.get('set-cookie') ?? '').not.toContain('vault-session=')
  })

  it('the connect page shows where secrets go, never the secret, and saving needs no re-typing of saved ones', async () => {
    const { o } = await connected()
    const html = await (await o.get('/connections/github/connect')).text()
    expect(html).toContain('api.github.com')
    expect(html).toContain('Saved. Leave empty to keep it')
    expect(html).not.toContain(SECRET)
    // an empty save keeps it
    await o.post('/connections/github/connect', { 'f.token': '' })
    const d = await device()
    expect(((await (await vault('/connections/github', { headers: d.auth })).json()) as { status: string }).status).toBe('connected')
  })
})

describe('without its key', () => {
  it('shows the owner a fresh key to paste and refuses calls', async () => {
    const noKey = { ...(env as object), VAULT_KEY: 'leave-this-and-the-vault-will-give-you-one' } as never
    const r = await worker.fetch(new Request(`${ORIGIN}/`), noKey, createExecutionContext())
    expect(r.status).toBe(503)
    const html = await r.text()
    expect(html).toContain('VAULT_KEY')
    expect(html).toMatch(/<code class="key">[A-Za-z0-9+/]{43}=<\/code>/)
    // two visits, two different keys: nothing is stored
    const again = await (await worker.fetch(new Request(`${ORIGIN}/`), noKey, createExecutionContext())).text()
    expect(again.match(/class="key">([^<]+)/)![1]).not.toBe(html.match(/class="key">([^<]+)/)![1])

    const { d } = await connected()
    const c = await worker.fetch(
      new Request(`${ORIGIN}/call`, { method: 'POST', headers: d.auth, body: JSON.stringify({ connection: 'github', method: 'GET', path: '/user' }) }),
      noKey,
      createExecutionContext(),
    )
    expect(c.status).toBe(503)
    expect(c.headers.get('vault-error')).toBe('1')
  })
})
