import { beforeEach, describe, expect, it } from 'vitest'
import { connected, DB, everything, reset, SECRET, upstream, vault } from './helpers'
import { b64url } from '../src/util'

beforeEach(reset)

const JIRA = {
  name: 'Jira',
  base: 'https://{{site}}.atlassian.net',
  hosts: ['*.atlassian.net'],
  auth: 'fields',
  fields: [
    { key: 'site', label: 'Site' },
    { key: 'email', label: 'Email' },
    { key: 'token', label: 'API token', secret: true },
  ],
  headers: { Authorization: 'Basic {{base64:email:token}}' },
}

const BOUNDARY = '----mineTestBoundary'
const FORM = [
  `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="ac-04.png"\r\nContent-Type: image/png\r\n\r\nPNGDATA\r\n`,
  `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="run.webm"\r\nContent-Type: video/webm\r\n\r\nWEBMDATA\r\n`,
  `--${BOUNDARY}--\r\n`,
].join('')

const envelope = (c: object) => b64url(new TextEncoder().encode(JSON.stringify(c)))

function uploadWith(d: { auth: Record<string, string> }, call: object, opts: { type?: string; body?: string; headers?: Record<string, string> } = {}) {
  const body = opts.body ?? FORM
  return vault('/call/upload', {
    method: 'POST',
    headers: { ...d.auth, 'vault-call': envelope(call), 'content-type': opts.type ?? `multipart/form-data; boundary=${BOUNDARY}`, 'content-length': String(new TextEncoder().encode(body).length), ...opts.headers },
    body,
  })
}

const ATTACH = { connection: 'jira', method: 'POST', path: '/rest/api/3/issue/ENF-130/attachments', headers: { 'X-Atlassian-Token': 'no-check' }, fields: { site: 'acme', email: 'a@b.c' }, redirect: 'error' }

describe('uploads', () => {
  it('says it takes them', async () => {
    const j = (await (await vault('/.well-known/mine-vault')).json()) as { features: string[] }
    expect(j.features).toContain('upload')
  })

  it('streams the multipart body through untouched, with its type and length, the auth over the top and the extra headers', async () => {
    const { d } = await connected(JIRA, 'jira', { token: SECRET })
    const up = upstream(() => Response.json([{ id: '1', filename: 'ac-04.png' }, { id: '2', filename: 'run.webm' }]))
    const r = await uploadWith(d, { ...ATTACH, headers: { ...ATTACH.headers, authorization: 'Bearer caller-tried', cookie: 'a=b', 'content-type': 'text/plain' } })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual([{ id: '1', filename: 'ac-04.png' }, { id: '2', filename: 'run.webm' }])
    const s = up.calls[0]
    expect(s.url).toBe('https://acme.atlassian.net/rest/api/3/issue/ENF-130/attachments')
    expect(s.method).toBe('POST')
    expect(s.body).toBe(FORM)
    expect(s.headers['content-type']).toBe(`multipart/form-data; boundary=${BOUNDARY}`)
    expect(s.headers['x-atlassian-token']).toBe('no-check')
    expect(s.headers.authorization).toBe('Basic ' + btoa(`a@b.c:${SECRET}`))
    expect(s.headers.cookie).toBeUndefined()
  })

  it('checks where it goes exactly like /call', async () => {
    const { d } = await connected(JIRA, 'jira', { token: SECRET })
    const up = upstream()
    const r = await uploadWith(d, { ...ATTACH, path: 'https://evil.example/upload' })
    expect(r.status).toBe(403)
    expect(r.headers.get('vault-error')).toBeTruthy()
    expect(up.calls).toHaveLength(0)
  })

  it('refuses a GET, a body in the envelope, a missing envelope, the wrong type and an unpaired computer', async () => {
    const { d } = await connected(JIRA, 'jira', { token: SECRET })
    const up = upstream()
    expect((await uploadWith(d, { ...ATTACH, method: 'GET' })).status).toBe(400)
    expect((await uploadWith(d, { ...ATTACH, body: 'x' })).status).toBe(400)
    expect((await uploadWith(d, ATTACH, { type: 'application/json' })).status).toBe(415)
    expect((await vault('/call/upload', { method: 'POST', headers: { ...d.auth, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, body: FORM })).status).toBe(400)
    const stranger = { auth: { authorization: 'Bearer not-a-device' } }
    expect((await uploadWith(stranger, ATTACH)).status).toBe(401)
    expect(up.calls).toHaveLength(0)
  })

  it('refuses more than the limit before sending anything', async () => {
    const { d } = await connected(JIRA, 'jira', { token: SECRET })
    const up = upstream()
    const r = await vault('/call/upload', {
      method: 'POST',
      headers: { ...d.auth, 'vault-call': envelope(ATTACH), 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, 'content-length': String(101 * 1024 * 1024) },
      body: FORM,
    })
    expect(r.status).toBe(413)
    expect(up.calls).toHaveLength(0)
  })

  it('a read-only connection can’t upload', async () => {
    const { d } = await connected(JIRA, 'jira', { token: SECRET })
    await DB.prepare('UPDATE connections SET read_only = 1 WHERE id = ?').bind('jira').run()
    const up = upstream()
    expect((await uploadWith(d, ATTACH)).status).toBe(403)
    expect(up.calls).toHaveLength(0)
  })

  it('is logged without the files, and nothing secret comes back', async () => {
    const { d } = await connected(JIRA, 'jira', { token: SECRET })
    upstream(() => Response.json([{ id: '1' }], { headers: { 'x-echo': `Basic ${btoa(`a@b.c:${SECRET}`)} ${SECRET}` } }))
    const r = await uploadWith(d, ATTACH)
    expect(await everything(r)).not.toContain(SECRET)
    const rows = (await DB.prepare('SELECT * FROM log').all<Record<string, unknown>>()).results
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ device: d.id, connection: 'jira', method: 'POST', host: 'acme.atlassian.net', status: 200 })
  })
})
