import { beforeEach, describe, expect, it } from 'vitest'
import { parseSign, signLink } from '../src/s3'
import { connected, DB, device, everything, owner, reset, upstream, vault } from './helpers'

beforeEach(reset)

const ACCESS = 'AKIAIOSFODNN7EXAMPLE'
const KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
const STORE = {
  name: 'Files',
  base: 'https://acc.r2.cloudflarestorage.com/mine-files',
  hosts: ['acc.r2.cloudflarestorage.com'],
  auth: 'fields',
  fields: [
    { key: 'access', label: 'Access key ID' },
    { key: 'secret', label: 'Secret access key', secret: true },
  ],
  headers: {},
  sign: { kind: 's3', region: 'auto', access: 'access', secret: 'secret' },
}

const stored = () => connected(STORE, 'files', { access: ACCESS, secret: KEY })
const ask = (d: { auth: Record<string, string> }, body: object) => vault('/sign', { method: 'POST', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify({ connection: 'files', ...body }) })
const register = (d: { auth: Record<string, string> }, def: object) => vault('/connections/files', { method: 'PUT', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify(def) })

describe('the signature', () => {
  it('matches the worked example in AWS’s own docs', async () => {
    const r = { ...parseSign({ method: 'GET', key: 'test.txt' }), expires: 86400 }
    const link = await signLink('https://examplebucket.s3.amazonaws.com', { access: ACCESS, secret: KEY, region: 'us-east-1' }, r, new Date('2013-05-24T00:00:00Z'))
    expect(new URL(link.url).searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404')
  })

  it('encodes a key so it arrives as it was, inside the bucket', async () => {
    const name = 'a b+c (1)!*\'#?&é%2e.png'
    const link = await signLink(STORE.base, { access: ACCESS, secret: KEY, region: 'auto' }, parseSign({ method: 'GET', key: `f/${name}` }))
    const u = new URL(link.url)
    expect(decodeURIComponent(u.pathname)).toBe(`/mine-files/f/${name}`)
    expect(u.hash).toBe('')
  })
})

describe('POST /sign', () => {
  it('gives a link for one file, without the secret and without sending anything', async () => {
    const { d } = await stored()
    const up = upstream()
    const r = await ask(d, { method: 'PUT', key: 'f/1/cat.png', headers: { 'Content-Type': 'image/png', 'content-length': '12' }, expires: 60 })
    expect(r.status).toBe(200)
    const text = await everything(r.clone())
    expect(text).not.toContain(KEY)
    expect(text).not.toContain(encodeURIComponent(KEY))
    const link = (await r.json()) as { url: string; headers: Record<string, string>; expires: number }
    const u = new URL(link.url)
    expect(u.origin + u.pathname).toBe(`${STORE.base}/f/1/cat.png`)
    expect(u.searchParams.get('X-Amz-Expires')).toBe('60')
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
    expect(link.headers).toEqual({ 'content-type': 'image/png', 'content-length': '12' })
    expect(up.calls).toHaveLength(0)
    const log = await DB.prepare('SELECT method, host, status FROM log').all()
    expect(log.results).toEqual([{ method: 'PUT', host: 'acc.r2.cloudflarestorage.com', status: 200 }])
  })

  it('refuses anything that isn’t reading, writing or listing files', async () => {
    const { d } = await stored()
    const bad: object[] = [
      { method: 'POST', key: 'a' },
      { method: 'PUT', key: '' },
      { method: 'DELETE', key: '' },
      { method: 'GET', key: '' },
      { method: 'GET', key: '', query: { policy: '' } },
      { method: 'PUT', key: 'a', query: { acl: '' } },
      { method: 'PUT', key: 'a', headers: { 'x-amz-copy-source': '/other/thing' } },
      { method: 'PUT', key: 'a', headers: { 'content-type': 'a\nhost:evil.example' } },
      { method: 'GET', key: '../other-bucket/a' },
      { method: 'GET', key: 'a/./b' },
      { method: 'GET', key: '/a' },
      { method: 'GET', key: 'a\\..\\b' },
      { method: 'GET', key: 'a', query: { 'X-Amz-Expires': '604800' } },
      { method: 'GET', key: 'a', expires: 604800 },
    ]
    for (const b of bad) expect((await ask(d, b)).status, JSON.stringify(b)).toBe(400)
  })

  it('lists files', async () => {
    const { d } = await stored()
    const r = await ask(d, { method: 'GET', query: { 'list-type': '2', prefix: 'f/' } })
    expect(r.status).toBe(200)
    expect(new URL(((await r.json()) as { url: string }).url).searchParams.get('prefix')).toBe('f/')
  })

  it('only signs for a paired computer, and only storage that’s set up', async () => {
    expect((await vault('/sign', { method: 'POST', body: '{}' })).status).toBe(401)
    const d = await device()
    expect((await ask(d, { method: 'GET', key: 'a' })).status).toBe(404)
    await register(d, STORE)
    expect((await ask(d, { method: 'GET', key: 'a' })).status).toBe(409)
  })

  it('won’t sign for a connection that isn’t storage', async () => {
    const { d } = await connected()
    expect((await ask(d, { connection: 'github', method: 'GET', key: 'a' })).status).toBe(400)
  })

  it('keeps to read only', async () => {
    const { d, o } = await stored()
    await o.post('/owner/connections/files/read-only', { on: '1' })
    expect((await ask(d, { method: 'GET', key: 'a' })).status).toBe(200)
    expect((await ask(d, { method: 'PUT', key: 'a' })).status).toBe(403)
    expect((await ask(d, { method: 'DELETE', key: 'a' })).status).toBe(403)
  })

  it('keeps signing for the old bucket until the owner allows a new one', async () => {
    const { d, o } = await stored()
    const where = async () => new URL(((await (await ask(d, { method: 'GET', key: 'a' })).json()) as { url: string }).url).pathname
    const put = await register(d, { ...STORE, base: 'https://acc.r2.cloudflarestorage.com/other' })
    expect(((await put.json()) as { pending: boolean }).pending).toBe(true)
    expect(await where()).toBe('/mine-files/a')
    await o.post('/owner/connections/files/approve')
    expect(await where()).toBe('/other/a')
  })

  it('a change to how it signs waits for the owner too', async () => {
    const { d } = await stored()
    const put = await register(d, { ...STORE, sign: { ...STORE.sign, region: 'eu-west-1' } })
    expect(((await put.json()) as { pending: boolean }).pending).toBe(true)
    expect(await (await (await owner()).get('/')).text()).toContain('eu-west-1')
  })

  it('refuses a definition that could sign with, or show, the wrong thing', async () => {
    const d = await device()
    const bad = [
      { ...STORE, sign: { ...STORE.sign, secret: 'access' } },
      { ...STORE, sign: { ...STORE.sign, access: 'secret' } },
      { ...STORE, sign: { ...STORE.sign, region: 'a/b' } },
      { ...STORE, sign: { ...STORE.sign, kind: 'other' } },
      { ...STORE, base: 'https://{{access}}.example.com' },
      { ...STORE, base: 'https://elsewhere.example.com/b' },
    ]
    for (const b of bad) expect((await register(d, b)).status, JSON.stringify(b)).toBe(400)
  })
})
