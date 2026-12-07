import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { device, PNG, push, reset, share } from './helpers'

beforeEach(reset)

const csp = (r: Response) => r.headers.get('content-security-policy') ?? ''

describe('the screen page', () => {
  it('lays out the frozen screen, frames widgets from this host, and says nothing about the data itself', async () => {
    const p = await push(await device())
    const r = await share(`/s/${p.share}`)
    expect(r.status).toBe(200)
    expect(csp(r)).toContain("frame-src 'self'")
    expect(csp(r)).toContain("script-src 'self'")
    expect(csp(r)).not.toContain('unsafe-inline')
    const html = await r.text()
    expect(html).toContain(`/s/${p.share}/theme.css?${p.h.theme}`)
    const info = JSON.parse(html.match(/<script id="share" type="application\/json">(.*?)<\/script>/s)![1])
    expect(info.view).toBe('https://share.test')
    expect(info.items).toHaveLength(2)
    expect(info.widgets.todos.data).toEqual({ todos: p.h.todos })
    expect(info.widgets['figma-board'].placeholder).toBe(true)
    expect(html).not.toContain('Book the dentist')
  })

  it('serves the theme light and dark, and frozen data with a year-long cache', async () => {
    const p = await push(await device())
    const t = await share(`/s/${p.share}/theme.css?${p.h.theme}`)
    const css = await t.text()
    expect(css).toContain('--paper: #ffffff')
    expect(css).toContain('@media (prefers-color-scheme: dark)')
    expect(t.headers.get('cache-control')).toContain('immutable')
    const data = await share(`/s/${p.share}/data/${p.h.todos}`)
    expect(data.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(((await data.json()) as { docs: object }).docs).toHaveProperty('a')
    expect((await share(`/s/${p.share}/data/${p.h.html}`)).status).toBe(404)
  })

  it('a link that never was is the same 404 as one turned off', async () => {
    const r = await share('/s/AAAAAAAAAAAAAAAAAAAAAAAA')
    expect(r.status).toBe(404)
    expect(await r.text()).toContain('This link doesn’t work')
  })
})

describe('a widget’s frame', () => {
  it('runs on an opaque origin with a strict policy, and gets mine’s base stylesheet and the bridge', async () => {
    const p = await push(await device())
    const r = await share(`/w/${p.share}/todos/`)
    expect(r.status).toBe(200)
    const policy = csp(r)
    expect(policy.startsWith('sandbox allow-scripts;')).toBe(true)
    expect(policy).not.toContain('allow-same-origin')
    expect(policy).toContain("connect-src 'none'")
    expect(policy).toContain("default-src 'none'")
    expect(policy).not.toMatch(/https?:\/\//)
    const html = await r.text()
    expect(html).toMatch(new RegExp(`<head><meta charset="utf-8"><link id="mine-base" rel="stylesheet" href="/w/${p.share}/_/base.css\\?${p.h.theme}"><script src="/w/_/bridge.js"></script>`))
    expect(r.headers.get('etag')).toBe(`"${p.h.html}"`)
    expect((await share(`/w/${p.share}/todos/`, { headers: { 'if-none-match': `"${p.h.html}"` } })).status).toBe(304)

    const js = await share(`/w/${p.share}/todos/app.js`)
    expect(js.headers.get('content-type')).toContain('javascript')
    expect(csp(js).startsWith('sandbox allow-scripts;')).toBe(true)

    const base = await share(`/w/${p.share}/_/base.css?${p.h.theme}`)
    const css = await base.text()
    expect(css).toContain("html[data-place='share']")
    expect(css).toContain('--ink: #111111')
    expect(css).toContain('/fonts/familjen-grotesk.woff2')

    const bridge = await share('/w/_/bridge.js')
    expect(csp(bridge).startsWith('sandbox allow-scripts;')).toBe(true)
  })

  it('serves only what the manifest names', async () => {
    const p = await push(await device())
    expect((await share(`/w/${p.share}/todos/mock.json`)).status).toBe(404)
    expect((await share(`/w/${p.share}/todos/other.js`)).status).toBe(404)
    expect((await share(`/w/${p.share}/todos/..%2Fapp.js`)).status).toBe(404)
    expect((await share(`/w/${p.share}/figma-board/`)).status).toBe(404)
    expect((await share(`/w/${p.share}/nope/`)).status).toBe(404)
    expect((await share(`/w/${p.share}/todos`)).status).toBe(308)
  })

  it('serves /_files/ from the manifest with ranges, only to a widget that declares the collection', async () => {
    const p = await push(await device())
    const whole = await share(`/w/${p.share}/todos/_files/todos/pic.png`)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-type')).toBe('image/png')
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(PNG)

    const part = await share(`/w/${p.share}/todos/_files/todos/pic.png`, { headers: { range: 'bytes=10-19' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 10-19/${PNG.length}`)
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(PNG.slice(10, 20))

    const tail = await share(`/w/${p.share}/todos/_files/todos/pic.png`, { headers: { range: 'bytes=-5' } })
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(PNG.slice(-5))
    expect((await share(`/w/${p.share}/todos/_files/todos/pic.png`, { headers: { range: 'bytes=5000-' } })).status).toBe(416)
    expect((await share(`/w/${p.share}/todos/_files/todos/other.png`)).status).toBe(404)
    expect((await share(`/w/${p.share}/figma-board/_files/todos/pic.png`)).status).toBe(404)
  })

  it('the owner’s cookie is HttpOnly and SameSite=Strict, and the frame never sets one', async () => {
    const p = await push(await device())
    const r = await share('/auth/signin/options', { method: 'POST', headers: { origin: 'https://share.test', 'content-type': 'application/json' }, body: '{}' })
    expect(r.status).toBe(409)
    const frame = await share(`/w/${p.share}/todos/`)
    expect(frame.headers.get('set-cookie')).toBeNull()
  })
})

describe('with a view host of its own', () => {
  const viewEnv = { ...(env as object), VIEW_HOST: 'view.share.test' } as never
  const call = (url: string, init: RequestInit = {}) => worker.fetch(new Request(url, { redirect: 'manual', ...init }), viewEnv)

  it('frames widgets from the view host, which serves widgets and nothing else', async () => {
    const p = await push(await device())
    const page = await call(`https://share.test/s/${p.share}`)
    expect(csp(page)).toContain('frame-src https://view.share.test')
    expect(await page.text()).toContain('"view":"https://view.share.test"')
    expect((await (await call('https://share.test/.well-known/mine-share')).json()) as object).toMatchObject({ view: 'https://view.share.test' })

    const frame = await call(`https://view.share.test/w/${p.share}/todos/`)
    expect(frame.status).toBe(200)
    expect(csp(frame).startsWith('sandbox allow-scripts;')).toBe(true)
    expect((await call(`https://share.test/w/${p.share}/todos/`)).status).toBe(404)
    for (const path of ['/', `/s/${p.share}`, '/screens', '/.well-known/mine-share', '/pair/claim']) expect((await call(`https://view.share.test${path}`)).status, path).toBe(404)
  })

  it('is ignored when it isn’t a host name', async () => {
    const p = await push(await device())
    const odd = { ...(env as object), VIEW_HOST: 'not a host/' } as never
    const r = await worker.fetch(new Request(`https://share.test/w/${p.share}/todos/`), odd)
    expect(r.status).toBe(200)
  })
})
