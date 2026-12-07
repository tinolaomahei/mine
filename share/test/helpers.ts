import { env, exports } from 'cloudflare:workers'
import { vi } from 'vitest'
import { ensureSchema } from '../src/db'
import { hexOf, sha256, token } from '../src/util'

export const ORIGIN = 'https://share.test'
export const DB = (env as unknown as { DB: D1Database }).DB
export const BLOBS = (env as unknown as { BLOBS: R2Bucket }).BLOBS

export async function reset() {
  vi.restoreAllMocks()
  await ensureSchema(DB, true)
  const tables = ['meta', 'passkeys', 'sessions', 'challenges', 'devices', 'pairs', 'shares', 'versions']
  await DB.batch(tables.map((t) => DB.prepare(`DELETE FROM ${t}`)))
  const listed = await BLOBS.list()
  if (listed.objects.length) await BLOBS.delete(listed.objects.map((o) => o.key))
}

export function share(path: string, init: RequestInit = {}) {
  return exports.default.fetch(new Request(ORIGIN + path, { redirect: 'manual', ...init }))
}

/** A paired computer, made the way /pair/claim makes one. */
export async function device(name = 'Test laptop') {
  const t = token(32)
  const id = token(9)
  await DB.prepare('INSERT INTO devices (id, name, token_hash, created) VALUES (?, ?, ?, ?)').bind(id, name, await sha256(t), Date.now()).run()
  return { id, token: t, auth: { authorization: `Bearer ${t}` } }
}

/** An owner with a passkey and a signed-in session, without a real passkey ceremony. */
export async function owner() {
  await DB.prepare(`INSERT OR IGNORE INTO passkeys (id, public_key, counter, transports, created) VALUES ('test-passkey', 'AA==', 0, '[]', ?)`).bind(Date.now()).run()
  const id = token()
  const csrf = token()
  await DB.prepare('INSERT INTO sessions (hash, csrf, expires) VALUES (?, ?, ?)').bind(await sha256(id), csrf, Date.now() + 600_000).run()
  const cookie = `__Host-share-session=${id}`
  return {
    cookie,
    csrf,
    get: (path: string) => share(path, { headers: { cookie } }),
    post: (path: string, form: Record<string, string> = {}, opts: { csrf?: string | null; origin?: string | null; site?: string } = {}) => {
      const body = new URLSearchParams(form)
      const c = opts.csrf === undefined ? csrf : opts.csrf
      if (c !== null) body.set('csrf', c)
      const headers: Record<string, string> = { cookie, 'content-type': 'application/x-www-form-urlencoded' }
      const o = opts.origin === undefined ? ORIGIN : opts.origin
      if (o !== null) headers.origin = o
      if (opts.site) headers['sec-fetch-site'] = opts.site
      return share(path, { method: 'POST', headers, body, redirect: 'manual' })
    },
  }
}

type Auth = { auth: Record<string, string> }

const enc = new TextEncoder()
export const bytesOf = (v: string | Uint8Array) => (typeof v === 'string' ? enc.encode(v) : v)

export async function upload(d: Auth, content: string | Uint8Array, type = 'application/octet-stream') {
  const bytes = bytesOf(content)
  const hex = await hexOf(bytes)
  const r = await share(`/blobs/${hex}`, { method: 'PUT', headers: { ...d.auth, 'content-type': type }, body: bytes })
  if (r.status !== 200) throw new Error(`upload failed ${r.status} ${await r.text()}`)
  return hex
}

export const THEME = JSON.stringify({ name: 'Test', light: { background: '#ffffff', text: '#111111', accent: '#ff3399' }, dark: { background: '#111111', text: '#eeeeee' }, fonts: { ui: "'Familjen Grotesk', sans-serif" }, radius: '10px' })

export const WIDGET_HTML = '<!doctype html><html><head><title>t</title></head><body><script>mine.data.list("todos").then(console.log)</script></body></html>'

export const TODOS = { docs: { a: { id: 'a', text: 'Book the dentist', done: false, pic: '/_files/todos/pic.png' }, b: { id: 'b', text: 'Water the plants', done: true } } }

export const PNG = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256))

/** Every file of a small screen, as hashes, without uploading them. */
export async function screenFiles(text = 'Book the dentist') {
  const todos = JSON.stringify({ docs: { ...TODOS.docs, a: { ...TODOS.docs.a, text } } })
  const parts = { theme: THEME, html: WIDGET_HTML, js: 'console.log(1)', todos }
  const h = { theme: await hexOf(enc.encode(parts.theme)), html: await hexOf(enc.encode(parts.html)), js: await hexOf(enc.encode(parts.js)), todos: await hexOf(enc.encode(todos)), png: await hexOf(PNG) }
  const manifest = JSON.stringify({
    mineShare: 1,
    name: 'Home',
    pushedAt: 1765065600000,
    theme: h.theme,
    items: [
      { id: 'i1', widget: 'todos', x: 0, y: 0, w: 6, h: 4, props: { instance: 'i1' } },
      { id: 'i2', widget: 'figma-board', x: 6, y: 0, w: 6, h: 4 },
    ],
    widgets: {
      todos: { title: 'To-dos', files: { 'index.html': h.html, 'app.js': h.js }, data: { todos: h.todos } },
      'figma-board': { title: 'Figma', placeholder: true },
    },
    files: { '/_files/todos/pic.png': { blob: h.png, type: 'image/png', bytes: PNG.length } },
  })
  return { parts, h, manifest, manifestHex: await hexOf(enc.encode(manifest)) }
}

/** Upload a whole screen and publish it. */
export async function push(d: Auth, screen = 'scr-1', text?: string) {
  const f = await screenFiles(text)
  await upload(d, f.parts.theme, 'application/json')
  await upload(d, f.parts.html, 'text/html')
  await upload(d, f.parts.js, 'text/javascript')
  await upload(d, f.parts.todos, 'application/json')
  await upload(d, PNG, 'image/png')
  await upload(d, f.manifest, 'application/json')
  const r = await share(`/screens/${screen}`, { method: 'PUT', headers: { ...d.auth, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Home', manifest: f.manifestHex }) })
  if (r.status !== 200) throw new Error(`publish failed ${r.status} ${await r.text()}`)
  return { ...f, ...((await r.json()) as { share: string; url: string; version: number }) }
}
