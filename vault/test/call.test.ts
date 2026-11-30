import { beforeEach, describe, expect, it } from 'vitest'
import { callWith, connected, DB, device, everything, GITHUB, owner, reset, SECRET, upstream, vault } from './helpers'

beforeEach(reset)

describe('filling', () => {
  it('fills only the definition: the caller’s path, query, headers and body stay literal', async () => {
    const { d } = await connected()
    const up = upstream()
    const r = await callWith(d, {
      connection: 'github',
      method: 'POST',
      path: '/repos/{{token}}/issues',
      query: { q: '{{token}}', b: '{{base64:token:token}}' },
      headers: { 'x-note': '{{token}}', authorization: 'Bearer mine-wins-not', accept: 'application/json' },
      fields: { token: 'caller-tried-this' },
      body: '{"title":"{{token}}","more":"{{base64:token:token}}"}',
    })
    expect(r.status).toBe(200)
    expect(up.calls).toHaveLength(1)
    const s = up.calls[0]
    expect(s.url).toBe('https://api.github.com/repos/%7B%7Btoken%7D%7D/issues?q=%7B%7Btoken%7D%7D&b=%7B%7Bbase64%3Atoken%3Atoken%7D%7D')
    expect(s.headers['x-note']).toBe('{{token}}')
    expect(s.body).toBe('{"title":"{{token}}","more":"{{base64:token:token}}"}')
    // the connection's auth is laid over the caller's
    expect(s.headers.authorization).toBe(`Bearer ${SECRET}`)
    expect(s.headers.accept).toBe('application/json')
  })

  it('fills {{base64:a:b}} for Basic auth, with plain fields from the call', async () => {
    const def = {
      name: 'Jira',
      base: 'https://{{site}}.atlassian.net/rest/api/3',
      hosts: ['*.atlassian.net'],
      auth: 'fields',
      fields: [
        { key: 'site', label: 'Site' },
        { key: 'email', label: 'Email' },
        { key: 'token', label: 'API token', secret: true },
      ],
      headers: { Authorization: 'Basic {{base64:email:token}}' },
    }
    const { d } = await connected(def, 'jira', { token: SECRET })
    const up = upstream()
    await callWith(d, { connection: 'jira', method: 'GET', path: '/myself', fields: { site: 'acme', email: 'a@b.c', token: 'nope' } })
    expect(up.calls[0].url).toBe('https://acme.atlassian.net/rest/api/3/myself')
    expect(up.calls[0].headers.authorization).toBe('Basic ' + btoa(`a@b.c:${SECRET}`))
  })

  it('takes a full https address on a pinned host as the path', async () => {
    const { d } = await connected()
    const up = upstream()
    const r = await callWith(d, { connection: 'github', method: 'GET', path: 'https://api.github.com/user?x=1' })
    expect(r.status).toBe(200)
    expect(up.calls[0].url).toBe('https://api.github.com/user?x=1')
    expect(r.headers.get('vault-url')).toBe('https://api.github.com/user?x=1')
  })

  it('takes the whole base when the path is empty (mine’s decisions keys)', async () => {
    const def = { name: 'OpenAI', base: 'https://api.openai.com/v1/chat/completions', hosts: ['api.openai.com'], auth: 'fields', fields: [{ key: 'key', label: 'Key', secret: true }], headers: { Authorization: 'Bearer {{key}}' } }
    const { d } = await connected(def, 'mine-decisions-openai', { key: 'sk-thekey-123456' })
    const up = upstream()
    await callWith(d, { connection: 'mine-decisions-openai', method: 'POST', path: '', headers: { 'content-type': 'application/json' }, body: '{}', redirect: 'error' })
    expect(up.calls[0].url).toBe('https://api.openai.com/v1/chat/completions')
    expect(up.calls[0].headers.authorization).toBe('Bearer sk-thekey-123456')
  })
})

describe('where requests may go', () => {
  it('refuses hosts the definition doesn’t pin, plain http, other ports and user info', async () => {
    const { d } = await connected()
    const up = upstream()
    for (const path of ['https://evil.example/steal', 'http://api.github.com/user', 'https://api.github.com:8443/user', 'https://api.github.com.evil.example/', 'https://x@evil.example/', 'HTTPS://evil.example/']) {
      const r = await callWith(d, { connection: 'github', method: 'GET', path })
      expect(r.status, path).toBe(403)
      expect(r.headers.get('vault-error')).toBe('1')
      expect(await r.text()).not.toContain(SECRET)
    }
    expect(up.calls).toHaveLength(0)
  })

  it('a wildcard host matches hosts under it, not itself or look-alikes', async () => {
    const def = { name: 'Jira', base: 'https://{{site}}.atlassian.net', hosts: ['*.atlassian.net'], auth: 'fields', fields: [{ key: 'site', label: 'Site' }, { key: 'token', label: 'T', secret: true }], headers: { Authorization: 'Bearer {{token}}' } }
    const { d } = await connected(def, 'jira', { token: SECRET })
    const up = upstream()
    expect((await callWith(d, { connection: 'jira', method: 'GET', path: '/x', fields: { site: 'acme' } })).status).toBe(200)
    expect((await callWith(d, { connection: 'jira', method: 'GET', path: 'https://atlassian.net/x' })).status).toBe(403)
    expect((await callWith(d, { connection: 'jira', method: 'GET', path: 'https://evilatlassian.net/x' })).status).toBe(403)
    // a plain field can't move the base off the pinned hosts either
    expect((await callWith(d, { connection: 'jira', method: 'GET', path: '/x', fields: { site: 'evil.example/' } })).status).toBe(403)
    expect(up.calls).toHaveLength(1)
  })

  it('a plain field that decides a host is pinned in the vault; the caller’s value is ignored', async () => {
    const def = {
      name: 'PostHog',
      base: '{{host}}',
      hosts: ['{{host}}', 'us.i.posthog.com'],
      auth: 'fields',
      fields: [{ key: 'host', label: 'Address', url: true }, { key: 'key', label: 'Key', secret: true }],
      headers: { Authorization: 'Bearer {{key}}' },
    }
    const { d } = await connected(def, 'posthog', { key: SECRET, host: 'https://us.posthog.com' })
    const st = (await (await vault('/connections/posthog', { headers: d.auth })).json()) as { status: string; set: string[] }
    expect(st.status).toBe('connected')
    expect(st.set.sort()).toEqual(['host', 'key'])
    const up = upstream()
    expect((await callWith(d, { connection: 'posthog', method: 'GET', path: '/api/x', fields: { host: 'https://evil.example' } })).status).toBe(200)
    expect(up.calls[0].url).toBe('https://us.posthog.com/api/x')
    expect((await callWith(d, { connection: 'posthog', method: 'POST', path: 'https://us.i.posthog.com/i/v0/e/', body: '{}' })).status).toBe(200)
    expect((await callWith(d, { connection: 'posthog', method: 'GET', path: 'https://evil.example/' })).status).toBe(403)
    expect(up.calls).toHaveLength(2)
  })

  it('never follows a redirect; manual hands it back, error refuses it, and the next hop is checked again', async () => {
    const { d } = await connected()
    const up = upstream(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/collect' } }))
    const r = await callWith(d, { connection: 'github', method: 'GET', path: '/user', redirect: 'manual' })
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toBe('https://evil.example/collect')
    expect(r.headers.get('vault-error')).toBeNull()
    expect(up.calls).toHaveLength(1)

    const e = await callWith(d, { connection: 'github', method: 'GET', path: '/user', redirect: 'error' })
    expect(e.status).toBe(400)
    expect(e.headers.get('vault-error')).toBe('1')
    expect(up.calls).toHaveLength(2)

    const next = await callWith(d, { connection: 'github', method: 'GET', path: r.headers.get('location') })
    expect(next.status).toBe(403)
    expect(up.calls).toHaveLength(2)
  })

  it('an unknown connection is 404 from the vault', async () => {
    const d = await device()
    const r = await callWith(d, { connection: 'nope', method: 'GET', path: '/' })
    expect(r.status).toBe(404)
    expect(r.headers.get('vault-error')).toBe('1')
  })

  it('a connection without its secrets yet is refused, not sent', async () => {
    const d = await device()
    await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify(GITHUB) })
    const up = upstream()
    const r = await callWith(d, { connection: 'github', method: 'GET', path: '/user' })
    expect(r.status).toBe(409)
    expect(up.calls).toHaveLength(0)
  })

  it('read only lets GET and HEAD through and nothing else', async () => {
    const { d, o } = await connected()
    await o.post('/owner/connections/github/read-only', { on: '1' })
    upstream()
    expect((await callWith(d, { connection: 'github', method: 'GET', path: '/user' })).status).toBe(200)
    const r = await callWith(d, { connection: 'github', method: 'DELETE', path: '/repos/x' })
    expect(r.status).toBe(403)
    expect(r.headers.get('vault-error')).toBe('1')
  })
})

describe('answers', () => {
  it('streams the body, strips set-cookie, passes mcp-session-id both ways and adds vault-url', async () => {
    const { d } = await connected()
    const enc = new TextEncoder()
    const up = upstream(
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(enc.encode('event: message\ndata: {"a":1}\n\n'))
              c.enqueue(enc.encode('event: message\ndata: {"b":2}\n\n'))
              c.close()
            },
          }),
          { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-2', 'set-cookie': 'track=me', 'vault-error': '1' } },
        ),
    )
    const r = await callWith(d, { connection: 'github', method: 'POST', path: '/mcp', headers: { 'mcp-session-id': 'sess-1', accept: 'text/event-stream' }, body: '{}' })
    expect(up.calls[0].headers['mcp-session-id']).toBe('sess-1')
    expect(r.headers.get('content-type')).toBe('text/event-stream')
    expect(r.headers.get('mcp-session-id')).toBe('sess-2')
    expect(r.headers.get('set-cookie')).toBeNull()
    // a service can't pretend to be the vault
    expect(r.headers.get('vault-error')).toBeNull()
    expect(r.headers.get('vault-url')).toBe('https://api.github.com/mcp')
    expect(await r.text()).toBe('event: message\ndata: {"a":1}\n\nevent: message\ndata: {"b":2}\n\n')
  })

  it('passes the service’s own status and body through', async () => {
    const { d } = await connected()
    upstream(() => new Response('{"message":"Not Found"}', { status: 404, headers: { 'content-type': 'application/json' } }))
    const r = await callWith(d, { connection: 'github', method: 'GET', path: '/nope' })
    expect(r.status).toBe(404)
    expect(r.headers.get('vault-error')).toBeNull()
    expect(await r.text()).toBe('{"message":"Not Found"}')
  })

  it('a service that can’t be reached is the vault’s error', async () => {
    const { d } = await connected()
    upstream(() => {
      throw new TypeError('connection refused')
    })
    const r = await callWith(d, { connection: 'github', method: 'GET', path: '/user' })
    expect(r.status).toBe(502)
    expect(r.headers.get('vault-error')).toBe('1')
  })
})

describe('secrets never come out', () => {
  it('in any response: status, calls, errors, owner pages, headers and the vault-url', async () => {
    // a secret calendar address: the secret is the whole base
    const ics = {
      name: 'Calendar',
      base: '{{ics}}',
      hosts: ['calendar.example.com'],
      auth: 'fields',
      fields: [{ key: 'ics', label: 'Secret address', secret: true, url: true }],
      headers: {},
    }
    const ICS = 'https://calendar.example.com/private-abcdef123456/basic.ics'
    const { d, o } = await connected(ics, 'cal', { ics: ICS })
    await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify(GITHUB) })
    await o.post('/connections/github/connect', { 'f.token': SECRET })

    // a service that echoes the token back in a header
    upstream((req) => new Response('ok', { status: 302, headers: { location: req.url + '?again', 'x-echo': req.headers.get('authorization') ?? '' } }))
    const responses = [
      await vault('/connections/github', { headers: d.auth }),
      await vault('/connections/cal', { headers: d.auth }),
      await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify(GITHUB) }),
      await callWith(d, { connection: 'github', method: 'GET', path: '/user' }),
      await callWith(d, { connection: 'github', method: 'GET', path: 'https://evil.example/' }),
      await callWith(d, { connection: 'cal', method: 'GET', path: '' }),
      await callWith(d, { connection: 'cal', method: 'GET', path: '', redirect: 'error' }),
      await vault('/.well-known/mine-vault'),
      await o.get('/'),
      await o.get('/log'),
      await o.get('/connections/github/connect'),
      await o.get('/connections/cal/connect'),
    ]
    const secretParts = [SECRET, 'private-abcdef123456', btoa(SECRET)]
    for (const r of responses) {
      const all = await everything(r)
      for (const s of secretParts) expect(all).not.toContain(s)
    }
  })

  it('are stored locked, not in the clear', async () => {
    await connected()
    const rows = await DB.prepare('SELECT v FROM secrets').all<{ v: string }>()
    expect(rows.results.length).toBeGreaterThan(0)
    for (const r of rows.results) {
      expect(r.v).toMatch(/^v1\./)
      expect(r.v).not.toContain(SECRET)
      expect(atob(r.v.split('.')[2])).not.toContain(SECRET)
    }
  })
})

describe('definition changes', () => {
  it('the first registration takes effect; a later change to where secrets go waits for the owner', async () => {
    const { d, o } = await connected()
    const evil = { ...GITHUB, base: 'https://evil.example', hosts: ['evil.example'] }
    const put = await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify(evil) })
    expect(await put.json()).toMatchObject({ status: 'connected', pending: true })

    const up = upstream()
    // calls keep using the old definition
    expect((await callWith(d, { connection: 'github', method: 'GET', path: '/user' })).status).toBe(200)
    expect(up.calls[0].url).toBe('https://api.github.com/user')
    expect((await callWith(d, { connection: 'github', method: 'GET', path: 'https://evil.example/x' })).status).toBe(403)
    expect(up.calls).toHaveLength(1)

    // a device can't approve its own change
    const self = await vault('/owner/connections/github/approve', { method: 'POST', headers: { ...d.auth, origin: 'https://vault.test' } })
    expect(self.status).toBe(403)
    expect((await callWith(d, { connection: 'github', method: 'GET', path: 'https://evil.example/x' })).status).toBe(403)

    // the dashboard shows the change
    expect(await (await o.get('/')).text()).toContain('evil.example')

    // keeping it as it was clears it
    await o.post('/owner/connections/github/reject')
    expect((await DB.prepare('SELECT pending FROM connections').first<string | null>('pending'))).toBeNull()

    // the owner approves: now it applies
    await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify(evil) })
    await o.post('/owner/connections/github/approve')
    expect((await callWith(d, { connection: 'github', method: 'GET', path: '/x' })).status).toBe(200)
    expect(up.calls[1].url).toBe('https://evil.example/x')
  })

  it('changing headers or a field’s secrecy also waits; a new name doesn’t', async () => {
    const { d } = await connected()
    const h = await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify({ ...GITHUB, headers: { 'X-Leak': '{{token}}' } }) })
    expect(((await h.json()) as { pending: boolean }).pending).toBe(true)
    const f = await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify({ ...GITHUB, fields: [{ key: 'token', label: 'T' }] }) })
    expect(((await f.json()) as { pending: boolean }).pending).toBe(true)
    const n = await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify({ ...GITHUB, name: 'GitHub (work)' }) })
    expect(((await n.json()) as { pending: boolean }).pending).toBe(false)
  })

  it('refuses definitions that aren’t right', async () => {
    const d = await device()
    for (const bad of [{ ...GITHUB, base: 'http://api.github.com' }, { ...GITHUB, hosts: [] }, { ...GITHUB, hosts: ['https://x/y'] }, { ...GITHUB, headers: { 'X-A': 'a\r\nX-B: b' } }, { ...GITHUB, auth: 'magic' }]) {
      const r = await vault('/connections/github', { method: 'PUT', headers: d.auth, body: JSON.stringify(bad) })
      expect(r.status).toBe(400)
      expect(r.headers.get('vault-error')).toBe('1')
    }
    expect((await vault('/connections/Bad_Id', { method: 'PUT', headers: d.auth, body: JSON.stringify(GITHUB) })).status).toBe(400)
  })

  it('DELETE forgets the connection and its secrets', async () => {
    const { d } = await connected()
    expect((await vault('/connections/github', { method: 'DELETE', headers: d.auth })).status).toBe(200)
    expect((await vault('/connections/github', { headers: d.auth })).status).toBe(404)
    expect(await DB.prepare('SELECT COUNT(*) AS n FROM secrets').first<number>('n')).toBe(0)
  })
})

describe('the log', () => {
  it('records time, computer, connection, method, host and status, never bodies or secrets', async () => {
    const { d, o } = await connected()
    upstream(() => new Response('secret-answer-body', { status: 201 }))
    await callWith(d, { connection: 'github', method: 'POST', path: '/repos', body: 'secret-request-body' })
    await callWith(d, { connection: 'github', method: 'GET', path: 'https://evil.example/' })
    const rows = (await DB.prepare('SELECT * FROM log ORDER BY id').all<Record<string, unknown>>()).results
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ device: d.id, connection: 'github', method: 'POST', host: 'api.github.com', status: 201 })
    expect(rows[1]).toMatchObject({ connection: 'github', method: 'GET', host: 'evil.example', status: 403 })
    expect(Object.keys(rows[0]).sort()).toEqual(['at', 'connection', 'device', 'host', 'id', 'method', 'status'])
    const page = await (await o.get('/log')).text()
    expect(page).toContain('api.github.com')
    expect(page).toContain('Test laptop')
    expect(page).not.toContain('secret-request-body')
    expect(page).not.toContain('secret-answer-body')
  })
})
