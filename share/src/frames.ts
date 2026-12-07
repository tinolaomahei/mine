import { blobKey } from './blobs'
import { FRAME_JS } from './bridge'
import { FILE_PATH, KEPT_PATH, loadManifest, type Manifest } from './manifest'
import { viewable } from './screens'
import { baseCss, loadTheme } from './theme'
import { type Env, viewHost } from './util'

// A shared widget's page, at /w/<id>/<widget>/. The deploy button gives one
// workers.dev host, so every response here carries `sandbox allow-scripts`
// in its content security policy: the browser runs the page on an opaque
// origin of its own, apart from the share's pages and the owner's cookies,
// even on the same host. The rest of the policy keeps it as offline as it is
// in mine: its own files and the share's, nothing from anywhere else, and no
// connections at all.

export const frameCsp = (env: Env) => [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  // on a view host of its own, the screen that frames it is on the share's other host
  viewHost(env) ? 'frame-ancestors https:' : "frame-ancestors 'self'",
].join('; ')

const YEAR = 'public, max-age=31536000, immutable'

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  txt: 'text/plain; charset=utf-8',
}

const typeOf = (path: string) => TYPES[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'

function headers(env: Env, type: string, extra: Record<string, string> = {}) {
  return {
    'content-type': type,
    'content-security-policy': frameCsp(env),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'cross-origin',
    ...extra,
  }
}

export const notFound = (env: Env) => new Response('Not found', { status: 404, headers: headers(env, 'text/plain; charset=utf-8', { 'cache-control': 'no-store' }) })

/** A widget's page gets mine's base stylesheet and the read-only bridge, first thing in its head. */
function inject(html: string, id: string, theme: string) {
  const head = `<meta charset="utf-8"><link id="mine-base" rel="stylesheet" href="/w/${id}/_/base.css?${theme}"><script src="/w/_/bridge.js"></script>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : head + html
}

const fresh = (req: Request, hex: string) => (req.headers.get('if-none-match') ?? '').includes(`"${hex}"`)

async function widgetFile(env: Env, req: Request, id: string, m: Manifest, widget: string, path: string) {
  const w = m.widgets[widget]
  const hex = w?.files[path]
  if (!hex || path === 'mock.json') return notFound(env)
  const cache = { etag: `"${hex}"`, 'cache-control': 'no-cache' }
  if (fresh(req, hex)) return new Response(null, { status: 304, headers: headers(env, typeOf(path), cache) })
  const o = await env.BLOBS.get(blobKey(hex))
  if (!o) return notFound(env)
  if (/\.html?$/i.test(path)) return new Response(inject(await o.text(), id, m.theme), { headers: headers(env, typeOf(path), cache) })
  return new Response(o.body, { headers: headers(env, typeOf(path), { ...cache, 'content-length': String(o.size) }) })
}

/** The bytes a range header asks for, or null for the whole file. 'bad' when it can't be met. */
export function rangeOf(header: string | null, size: number): { offset: number; length: number } | null | 'bad' {
  const r = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!r || (!r[1] && !r[2])) return null
  const start = r[1] ? Number(r[1]) : Math.max(0, size - Number(r[2]))
  const end = r[1] && r[2] ? Math.min(Number(r[2]), size - 1) : size - 1
  if (start > end || start >= size) return 'bad'
  return { offset: start, length: end - start + 1 }
}

/** A /_files/… path the data points to, from the manifest, with ranges so video seeks. Only from a collection the widget declares. */
async function keptFile(env: Env, req: Request, m: Manifest, widget: string, rest: string) {
  const path = `/_files/${rest}`
  const k = KEPT_PATH.exec(path)
  const f = m.files[path]
  if (!k || !f || !(k[1] in (m.widgets[widget]?.data ?? {}))) return notFound(env)
  const head = await env.BLOBS.head(blobKey(f.blob))
  if (!head) return notFound(env)
  const base = headers(env, f.type, { etag: `"${f.blob}"`, 'cache-control': 'no-cache', 'accept-ranges': 'bytes' })
  const range = rangeOf(req.headers.get('range'), head.size)
  if (range === 'bad') return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${head.size}` } })
  if (!range && fresh(req, f.blob)) return new Response(null, { status: 304, headers: base })
  const o = await env.BLOBS.get(blobKey(f.blob), range ? { range } : {})
  if (!o) return notFound(env)
  if (!range) return new Response(o.body, { headers: { ...base, 'content-length': String(head.size) } })
  const end = range.offset + range.length - 1
  return new Response(o.body, { status: 206, headers: { ...base, 'content-length': String(range.length), 'content-range': `bytes ${range.offset}-${end}/${head.size}` } })
}

/** Everything under /w/. */
export async function frame(env: Env, req: Request, path: string): Promise<Response> {
  if (path === '/w/_/bridge.js') return new Response(FRAME_JS, { headers: headers(env, 'text/javascript; charset=utf-8', { 'cache-control': 'public, max-age=300' }) })
  const parts = path.split('/').slice(2)
  const [id = '', widget = ''] = parts
  const row = await viewable(env, id)
  if (!row) return notFound(env)
  const m = await loadManifest(env, row.manifest)
  if (!m) return notFound(env)
  if (widget === '_' && parts[2] === 'base.css') {
    const pinned = new URL(req.url).search.slice(1) === m.theme
    return new Response(baseCss(await loadTheme(env, m.theme)), { headers: headers(env, 'text/css; charset=utf-8', { 'cache-control': pinned ? YEAR : 'no-cache' }) })
  }
  if (!m.widgets[widget] || m.widgets[widget].placeholder) return notFound(env)
  if (parts.length === 2) return new Response(null, { status: 308, headers: { location: `/w/${id}/${widget}/` } })
  let rest: string
  try {
    rest = parts.slice(2).map(decodeURIComponent).join('/')
  } catch {
    return notFound(env)
  }
  if (rest.startsWith('_files/')) return keptFile(env, req, m, widget, rest.slice('_files/'.length))
  const file = rest || 'index.html'
  if (!FILE_PATH.test(file)) return notFound(env)
  return widgetFile(env, req, id, m, widget, file)
}
