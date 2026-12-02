import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { app, ipcMain, net, protocol, shell, type BrowserWindow } from 'electron'
import { pathToFileURL } from 'node:url'
import { googleFontsUrl, themeCss } from '@shared/theme'
import type { PackedFile } from '@shared/collections'
import { appCsp, readAppSpec } from '@shared/mcp-apps'
import { GRID, WIDGET_NAME, type GridSize, type WidgetInfo, type WidgetMock } from '@shared/widgets'
import { approve, forget, hashOf, isApproved } from './approvals'
import { FILE_TYPES, filePath } from './data-files'
import { themeState } from './theme'

// Widgets are served over mine-widget:// with a strict content policy: inline
// code runs, nothing reaches the network. The one exception is an MCP App,
// which may reach the sites its approved widget.json names (see appCsp). mine's own (native) widgets ship in
// resources/widgets and are served as <name>.native. The person's live in
// userData/widgets/<name>/ and aren't served until they approve the folder's
// exact contents.

export const SCHEME = 'mine-widget'
export const widgetsDir = () => join(app.getPath('userData'), 'widgets')
export const nativeDir = () => join(__dirname, '../../resources/widgets')
const NATIVE = '.native'
const PREVIEW = '.preview'
/** Where a widget finds the files its collections keep: /_files/<collection>/<name>. */
const KEPT = '/_files/'

const MAX_FILES = 60
const MAX_BYTES = 5 * 1024 * 1024

let list: WidgetInfo[] = []
let getWin: () => BrowserWindow | undefined = () => undefined

/** Must run before the app is ready. */
export function registerWidgetScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }])
}

const CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${SCHEME}:`,
  `style-src 'unsafe-inline' ${SCHEME}: https://fonts.googleapis.com`,
  `font-src ${SCHEME}: data: https://fonts.gstatic.com`,
  `img-src ${SCHEME}: data: blob:`,
  `media-src ${SCHEME}: data: blob:`,
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

function filesOf(dir: string) {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (out.length > MAX_FILES) throw new Error(`More than ${MAX_FILES} files.`)
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) out.push(p)
    }
  }
  walk(dir)
  return out.sort()
}

/** One hash over every file's path and bytes, so any change needs approving again. */
function folderHash(dir: string) {
  let total = 0
  const parts: Buffer[] = []
  for (const f of filesOf(dir)) {
    const bytes = readFileSync(f)
    total += bytes.length
    if (total > MAX_BYTES) throw new Error('Over 5 MB.')
    parts.push(Buffer.from(relative(dir, f).split(sep).join('/') + '\0'), bytes, Buffer.from('\0'))
  }
  return hashOf(Buffer.concat(parts))
}

const cells = (v: unknown, fallback: GridSize): GridSize => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const n = (x: unknown, d: number, max: number) => Math.max(1, Math.min(max, Math.round(Number(x)) || d))
  return { w: n(o.w, fallback.w, GRID.cols), h: n(o.h, fallback.h, 24) }
}

function readWidget(name: string, source: WidgetInfo['source']): WidgetInfo {
  const dir = join(source === 'native' ? nativeDir() : widgetsDir(), name)
  const id = source === 'native' ? name + NATIVE : name
  const base: WidgetInfo = {
    id,
    name,
    source,
    title: name,
    description: '',
    examples: [],
    data: [],
    size: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    mock: false,
    approved: source === 'native',
    dir,
  }
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'widget.json'), 'utf8'))
    statSync(join(dir, 'index.html'))
    const data = Array.isArray(meta.data) ? meta.data.map(String) : []
    const size = cells(meta.size, base.size)
    const min = cells(meta.minSize, base.minSize)
    // an MCP App: only the person's, never one of mine's own
    const app = source === 'yours' && meta.app !== undefined ? readAppSpec(meta.app) : null
    if (meta.app !== undefined && !app) throw new Error('Its "app" in widget.json isn’t a connection, tool and ui:// resource.')
    return {
      ...base,
      ...(app ? { app } : {}),
      title: String(meta.title ?? name),
      description: String(meta.description ?? ''),
      examples: Array.isArray(meta.examples) ? meta.examples.map(String).slice(0, 8) : [],
      data: data.filter((c: string) => /^[a-z0-9][a-z0-9_-]{0,47}$/.test(c)),
      size,
      minSize: { w: Math.min(min.w, size.w), h: Math.min(min.h, size.h) },
      mock: existsSync(join(dir, 'mock.json')),
      // mine's own widgets ship with the app; the person's need their OK
      approved: source === 'native' || isApproved('widget', name, folderHash(dir)),
    }
  } catch (err) {
    return { ...base, error: (err as Error).message.split('\n')[0] }
  }
}

const folders = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && WIDGET_NAME.test(e.name))
      .map((e) => e.name)
  } catch {
    return [] // none yet
  }
}

/** Where a widget's files are, by id, or null if it isn't one. */
function dirOf(id: string) {
  if (id.endsWith(NATIVE)) {
    const name = id.slice(0, -NATIVE.length)
    return WIDGET_NAME.test(name) ? { dir: join(nativeDir(), name), native: true, name } : null
  }
  return WIDGET_NAME.test(id) ? { dir: join(widgetsDir(), id), native: false, name: id } : null
}

/** A widget's sample data, for previews. */
export function widgetMock(id: string): WidgetMock {
  const at = dirOf(String(id))
  if (!at) return {}
  try {
    const file = join(at.dir, 'mock.json')
    if (statSync(file).size > 1024 * 1024) return {}
    const m = JSON.parse(readFileSync(file, 'utf8'))
    return m && typeof m === 'object' ? { props: m.props ?? {}, data: m.data ?? {}, ...(m.toolResult !== undefined ? { toolResult: m.toolResult } : {}) } : {}
  } catch {
    return {}
  }
}

export function reloadWidgets() {
  list = [...folders(nativeDir()).map((n) => readWidget(n, 'native')), ...folders(widgetsDir()).map((n) => readWidget(n, 'yours'))]
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send('widgets:changed', list)
  return list
}

export const widgets = () => list

// --- what every widget gets -----------------------------------------------------

/** The theme as CSS, with short names for the fonts. */
function baseCss() {
  const theme = themeState().theme
  // Bloom's fonts are bundled with the app as "<Name> Variable"; widgets get the Google copies
  const alias = (f: string) => f.replace(/'([^']+) Variable'/g, "'$1 Variable', '$1'")
  const google = [...theme.fonts.google]
  const all = [theme.fonts.display, theme.fonts.ui, theme.fonts.body, theme.fonts.mono].join(',')
  if (all.includes('Familjen Grotesk')) google.push('Familjen Grotesk:wght@400..700')
  if (all.includes('Newsreader')) google.push('Newsreader:opsz,wght@6..72,400..600')
  if (all.includes('Martian Mono')) google.push('Martian Mono:wght@400;500')
  const url = googleFontsUrl([...new Set(google)])
  return `${url ? `@import url("${url}");\n` : ''}${themeCss(theme)}
:root {
  color-scheme: light dark;
  --font-display: ${alias(theme.fonts.display)};
  --font-ui: ${alias(theme.fonts.ui)};
  --font-body: ${alias(theme.fonts.body)};
  --font-mono: ${alias(theme.fonts.mono)};
}
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
html[data-place='screen'], html[data-place='preview'], html[data-place='screen'] body, html[data-place='preview'] body { height: 100%; }
body { color: var(--ink); font: 15px/1.45 var(--font-ui); -webkit-font-smoothing: antialiased; }
button, input, select, textarea { font: inherit; color: inherit; }
`
}

const BRIDGE = `(() => {
  let n = 0
  const pending = new Map()
  const watchers = new Map()
  const call = (method, ...args) =>
    new Promise((resolve, reject) => {
      const id = ++n
      pending.set(id, { resolve, reject })
      parent.postMessage({ mine: 1, id, method, args }, '*')
    })
  // the host passes { p: props, place, preview } in the hash
  let hash = {}
  try { hash = JSON.parse(decodeURIComponent(location.hash.slice(1)) || '{}') || {} } catch {}
  const props = hash.p && typeof hash.p === 'object' ? hash.p : {}
  const place = hash.place === 'screen' || hash.place === 'preview' ? hash.place : 'conversation'
  document.documentElement.dataset.place = place
  addEventListener('message', (e) => {
    if (e.source !== parent) return
    const m = e.data
    if (!m || !m.mine) return
    if (m.id) {
      const p = pending.get(m.id)
      pending.delete(m.id)
      if (p) m.ok ? p.resolve(m.value) : p.reject(new Error(m.error))
    } else if (m.event === 'data') {
      for (const fn of watchers.get(m.collection) || []) try { fn() } catch (err) { console.error(err) }
    } else if (m.event === 'theme') {
      const link = document.getElementById('mine-base')
      if (link) link.href = '${SCHEME}://_/base.css?' + Date.now()
    }
  })
  window.mine = {
    props,
    place,
    preview: !!hash.preview,
    data: {
      list: (c, where) => call('data.list', c, where),
      get: (c, id) => call('data.get', c, id),
      put: (c, doc) => call('data.put', c, doc),
      patch: (c, id, fields) => call('data.patch', c, id, fields),
      remove: (c, id) => call('data.remove', c, id),
      // keep an image, video or audio (a Blob, ArrayBuffer or data: URL) on disk for c; resolves to { src, type, bytes }
      file: (c, bytes) => call('data.file', c, bytes),
      watch(c, fn) {
        if (!watchers.has(c)) watchers.set(c, new Set())
        watchers.get(c).add(fn)
        return () => watchers.get(c).delete(fn)
      },
    },
    run: (command, params) => call('run', command, params || {}),
    ask: (text) => call('ask', String(text)),
    open: (url) => call('open', String(url)),
  }
  // on a screen the host sets the size; in the conversation it follows the content
  const size = () => place === 'conversation' && parent.postMessage({ mine: 1, event: 'height', height: Math.ceil(document.documentElement.getBoundingClientRect().height) }, '*')
  addEventListener('DOMContentLoaded', () => { new ResizeObserver(size).observe(document.documentElement); size() })
  addEventListener('error', (e) => parent.postMessage({ mine: 1, event: 'error', message: String(e.message || e) }, '*'))
  addEventListener('unhandledrejection', (e) => parent.postMessage({ mine: 1, event: 'error', message: String((e.reason && e.reason.message) || e.reason) }, '*'))
})()
`

const respond = (body: string | Buffer, type: string, status = 200, csp = CSP) =>
  new Response(typeof body === 'string' ? body : new Uint8Array(body), { status, headers: { 'content-type': type, 'content-security-policy': csp, 'cache-control': 'no-store' } })

function inject(html: string) {
  const head = `<meta charset="utf-8"><link id="mine-base" rel="stylesheet" href="${SCHEME}://_/base.css"><script src="${SCHEME}://_/bridge.js"></script>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : head + html
}

/** The MCP App a folder holds, if it is one, read from its widget.json now. */
function appIn(dir: string) {
  try {
    return readAppSpec(JSON.parse(readFileSync(join(dir, 'widget.json'), 'utf8')).app)
  } catch {
    return null
  }
}

/**
 * A file one of the widget's collections keeps (data-files.ts), with ranges so
 * video seeks. Only from a collection the widget declares, and never in a
 * preview, which runs on sample data alone.
 */
function serveKept(req: Request, id: string, path: string, preview: boolean) {
  const [, collection = '', name = ''] = path.split('/').slice(1)
  const missing = respond('Not found', 'text/plain', 404)
  if (preview || !widgets().find((w) => w.id === id)?.data.includes(collection)) return missing
  const file = filePath(app.getPath('userData'), collection, name)
  if (!file) return missing
  const type = FILE_TYPES[extname(name).slice(1)] ?? 'application/octet-stream'
  const bytes = readFileSync(file)
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '')
  if (!range || (!range[1] && !range[2])) return respond(bytes, type)
  const start = range[1] ? Number(range[1]) : Math.max(0, bytes.length - Number(range[2]))
  const end = range[1] && range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1
  if (start > end || start >= bytes.length) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${bytes.length}` } })
  return new Response(new Uint8Array(bytes.subarray(start, end + 1)), {
    status: 206,
    headers: { 'content-type': type, 'content-security-policy': CSP, 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${bytes.length}` },
  })
}

function serve(req: Request) {
  const url = new URL(req.url)
  let host = url.hostname
  if (host === '_') {
    if (url.pathname === '/base.css') return respond(baseCss(), TYPES['.css'])
    if (url.pathname === '/bridge.js') return respond(BRIDGE, TYPES['.js'])
    return respond('Not found', 'text/plain', 404)
  }
  // a marketplace preview loads from <id>.preview, so it can be told apart from the real thing
  const preview = host.endsWith(PREVIEW)
  if (preview) host = host.slice(0, -PREVIEW.length)
  const at = dirOf(host)
  if (!at) return respond('Not found', 'text/plain', 404)
  const dir = at.dir
  // the person's widgets: check the exact files on disk now, not what was there at the last scan
  let ok = at.native
  try {
    ok ||= isApproved('widget', at.name, folderHash(dir))
  } catch {
    ok = false
  }
  if (!ok) return respond('This widget isn’t approved.', 'text/plain', 403)
  // sample data goes to the host, not the widget
  if (url.pathname === '/mock.json') return respond('Not found', 'text/plain', 404)
  if (url.pathname.startsWith(KEPT)) return serveKept(req, host, url.pathname, preview)
  const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)
  const file = resolve(dir, '.' + path)
  if (!file.startsWith(dir + sep)) return respond('Not found', 'text/plain', 404)
  const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
  const missing = () => respond('Not found', 'text/plain', 404)
  // a widget asking for a file it hasn't got (a logo it tries, say) is a plain 404, not an error in main
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return missing()
  try {
    if (extname(file).toLowerCase() === '.html') {
      // an MCP App brings its own bridge and takes mine's look from its host context. It may
      // reach the sites its approved widget.json names, and nothing else.
      const html = readFileSync(file, 'utf8')
      const app = at.native ? null : appIn(dir)
      return app ? respond(html, type, 200, appCsp(SCHEME, app.sites)) : respond(inject(html), type)
    }
    return net
      .fetch(pathToFileURL(file).toString())
      .then(async (r) => respond(Buffer.from(await r.arrayBuffer()), type, r.status))
      .catch(missing)
  } catch {
    return missing()
  }
}

export function approveWidget(name: string) {
  if (!WIDGET_NAME.test(name)) throw new Error('Not a widget name.')
  approve('widget', name, folderHash(join(widgetsDir(), name)))
  return reloadWidgets()
}

export function removeWidget(name: string) {
  if (!WIDGET_NAME.test(name)) throw new Error('Not a widget name.')
  rmSync(join(widgetsDir(), name), { recursive: true, force: true })
  forget('widget', name)
  return reloadWidgets()
}

// --- collections: a widget's files, out and back in ----------------------------------

const TEXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md'])
const SAFE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

type WidgetFile = { path: string; bytes: Buffer }

function readFiles(dir: string): WidgetFile[] {
  let total = 0
  return filesOf(dir).map((f) => {
    const bytes = readFileSync(f)
    total += bytes.length
    if (total > MAX_BYTES) throw new Error('Over 5 MB.')
    return { path: relative(dir, f).split(sep).join('/'), bytes }
  })
}

/** One of the person's widgets, every file, for a collection. */
export function packWidget(name: string): PackedFile[] {
  if (!WIDGET_NAME.test(name)) throw new Error('Not a widget name.')
  return readFiles(join(widgetsDir(), name)).map(({ path, bytes }) =>
    TEXT.has(extname(path).toLowerCase()) ? { path, text: bytes.toString('utf8') } : { path, base64: bytes.toString('base64') },
  )
}

function fileFrom(raw: unknown): WidgetFile {
  const f = (raw ?? {}) as Partial<PackedFile>
  const path = String(f.path ?? '')
  if (!SAFE_PATH.test(path) || path.split('/').some((p) => p === '.' || p === '..')) throw new Error(`“${path.slice(0, 80)}” isn’t a file name mine will write.`)
  if (typeof f.text === 'string') return { path, bytes: Buffer.from(f.text, 'utf8') }
  if (typeof f.base64 === 'string') return { path, bytes: Buffer.from(f.base64, 'base64') }
  throw new Error(`${path} has nothing in it.`)
}

function checkFiles(raw: unknown): WidgetFile[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_FILES) throw new Error(`A widget has 1 to ${MAX_FILES} files.`)
  const files = raw.map(fileFrom)
  if (files.reduce((n, f) => n + f.bytes.length, 0) > MAX_BYTES) throw new Error('Over 5 MB.')
  const paths = new Set(files.map((f) => f.path.toLowerCase()))
  if (paths.size !== files.length) throw new Error('Two files have the same name.')
  if (!paths.has('widget.json') || !paths.has('index.html')) throw new Error('It needs widget.json and index.html.')
  return files
}

function sameFiles(dir: string, files: WidgetFile[]) {
  try {
    const have = readFiles(dir)
    return have.length === files.length && files.every((f) => have.find((h) => h.path === f.path)?.bytes.equals(f.bytes))
  } catch {
    return false
  }
}

function writeFolder(name: string, files: WidgetFile[]) {
  const temp = join(widgetsDir(), `.import-${process.pid}-${Date.now()}`)
  for (const f of files) {
    const to = join(temp, ...f.path.split('/'))
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, f.bytes)
  }
  renameSync(temp, join(widgetsDir(), name))
}

/**
 * One of the person's widgets, written whole by main (an MCP App fetched from
 * a connection). Like any change, it waits for their OK before it runs.
 */
export function writeWidget(name: string, files: { path: string; text: string }[]) {
  if (!WIDGET_NAME.test(name)) throw new Error('name must be lowercase-with-dashes, like figma-board.')
  const checked = checkFiles(files)
  mkdirSync(widgetsDir(), { recursive: true })
  rmSync(join(widgetsDir(), name), { recursive: true, force: true })
  writeFolder(name, checked)
  return reloadWidgets().find((w) => w.id === name)
}

/**
 * A widget from a collection, written in as one of the person's. It isn't
 * approved, so it won't run until they OK it. The same files already here are
 * reused; a different widget with the same name gets a new name.
 */
export function unpackWidget(name: string, raw: unknown): { name: string; fresh: boolean } {
  if (!WIDGET_NAME.test(name)) throw new Error('Not a widget name.')
  const files = checkFiles(raw)
  mkdirSync(widgetsDir(), { recursive: true })
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${name.slice(0, 44)}-${n}`
    const dir = join(widgetsDir(), candidate)
    if (!existsSync(dir)) {
      writeFolder(candidate, files)
      return { name: candidate, fresh: true }
    }
    if (sameFiles(dir, files)) return { name: candidate, fresh: false }
  }
  throw new Error(`There are too many widgets called ${name}.`)
}

export function wireWidgets(win: () => BrowserWindow | undefined) {
  getWin = win
  protocol.handle(SCHEME, serve)
  reloadWidgets()

  let timer: NodeJS.Timeout | undefined
  const rescan = () => {
    clearTimeout(timer)
    timer = setTimeout(reloadWidgets, 200)
  }
  try {
    mkdirSync(widgetsDir(), { recursive: true })
    watch(widgetsDir(), { recursive: true }, rescan)
  } catch {
    /* recursive watch unsupported: rescans happen on approve/remove */
  }

  ipcMain.handle('widgets:list', () => list)
  ipcMain.handle('widgets:mock', (_e, id: string) => widgetMock(id))
  // only ever from the window: the person clicking Approve
  ipcMain.handle('widgets:approve', (_e, name: string) => approveWidget(name))
  ipcMain.handle('widgets:remove', (_e, name: string) => removeWidget(name))
  ipcMain.handle('widgets:reveal', (_e, name: string) => {
    if (WIDGET_NAME.test(name)) void shell.openPath(join(widgetsDir(), name))
  })
}
