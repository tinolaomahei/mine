import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, relative, sep } from 'node:path'
import { app } from 'electron'
import { resolveTheme, solidIcon, type Palette, type Theme } from '@shared/theme'
import type { PlaceholderWhy, SharePlan } from '@shared/share'
import type { Screen, WidgetInfo } from '@shared/widgets'
import { hiddenSources } from './connections'
import { filePath } from './data-files'
import { dataCall, type Doc } from './data-store'
import { mentionsHome, tokensIn } from './leaks'
import { themeState } from './theme'
import { listThemes } from './themes'
import { widgets } from './widgets'

export type ShareBlob = { bytes: Buffer; type: string }
export type Snapshot = { blobs: Map<string, ShareBlob>; manifest: string; content: string; plan:Omit<SharePlan, 'id' | 'host' | 'link'> }

type Kept = { blob: string; type: string; bytes: number }
type SharedWidget = { title: string; files: Record<string, string>; data: Record<string, string>; placeholder?: true }
type Collection = { hex: string; docs: number; text: string }

type Build = {
  screen: Screen
  hidden: Set<string>
  blobs: Map<string, ShareBlob>
  collections: Map<string, Collection>
  files: Record<string, Kept>
  stop: Set<string>
  notes: Set<string>
}

const MAX_FILES = 60
const MAX_BYTES = 5 * 1024 * 1024
const KEPT = /\/_files\/([a-z0-9][a-z0-9_-]{0,47})\/([a-f0-9]{32}\.[a-z0-9]{2,5})/g
const MEDIA = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|video\/(mp4|webm|ogg)|audio\/(mpeg|mp4|aac|wav|ogg|flac|webm))$/
const FILE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const TEXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.csv'])

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

const KEPT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')

function keep(b: Build, bytes: Buffer, type: string) {
  const hex = sha256(bytes)
  if (!b.blobs.has(hex)) b.blobs.set(hex, { bytes, type })
  return hex
}

function check(b: Build, where: string, text: string) {
  for (const what of tokensIn(text)) b.stop.add(`${where} has what looks like ${what} in it.`)
  if (mentionsHome(text, homedir())) b.notes.add(`${where} mentions your home folder (${homedir()}), so anyone with the link sees your username.`)
}

function widgetFiles(dir: string) {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (out.length > MAX_FILES) throw new Error(`More than ${MAX_FILES} files.`)
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && !(d === dir && e.name === 'mock.json')) out.push(p)
    }
  }
  walk(dir)
  return out.sort()
}

function packFiles(b: Build, w: WidgetInfo) {
  const read: { path: string; ext: string; bytes: Buffer }[] = []
  let total = 0
  for (const full of widgetFiles(w.dir)) {
    const path = relative(w.dir, full).split(sep).join('/')
    if (!FILE_PATH.test(path)) {
      b.notes.add(`The ${w.title} widget’s “${path}” has a name the share doesn’t take, so it stays behind.`)
      continue
    }
    const bytes = readFileSync(full)
    total += bytes.length
    if (total > MAX_BYTES) throw new Error('Over 5 MB.')
    read.push({ path, ext: extname(path).toLowerCase(), bytes })
  }
  const files: Record<string, string> = {}
  for (const f of read) {
    if (TEXT.has(f.ext)) check(b, `The ${w.title} widget’s ${f.path}`, f.bytes.toString('utf8'))
    files[f.path] = keep(b, f.bytes, TYPES[f.ext] ?? 'application/octet-stream')
  }
  return files
}

function collection(b: Build, name: string): Collection {
  const had = b.collections.get(name)
  if (had) return had
  const docs = dataCall(app.getPath('userData'), 'list', [name], b.hidden) as Doc[]
  const text = JSON.stringify({ docs: Object.fromEntries(docs.map((d) => [d.id, d])) })
  check(b, `The ${name} collection`, text)
  const c = { hex: keep(b, Buffer.from(text, 'utf8'), 'application/json'), docs: docs.length, text }
  b.collections.set(name, c)
  return c
}

function keptFile(b: Build, coll: string, name: string) {
  const path = `/_files/${coll}/${name}`
  if (b.files[path]) return
  const type = KEPT_TYPES[name.split('.').pop() ?? '']
  if (!type || !MEDIA.test(type)) return void b.notes.add(`${path} isn’t a picture, video or sound the share shows, so it stays behind.`)
  const at = filePath(app.getPath('userData'), coll, name)
  if (!at) return
  const bytes = readFileSync(at)
  b.files[path] = { blob: keep(b, bytes, type), type, bytes: bytes.length }
}

function keptFiles(b: Build, declared: string[], text: string) {
  for (const m of text.matchAll(KEPT)) if (declared.includes(m[1])) keptFile(b, m[1], m[2])
}

function packData(b: Build, w: WidgetInfo) {
  const data: Record<string, string> = {}
  for (const name of w.data) {
    const c = collection(b, name)
    data[name] = c.hex
    keptFiles(b, w.data, c.text)
  }
  return data
}

function placeholderWhy(w: WidgetInfo | undefined): PlaceholderWhy | null {
  if (!w || w.error) return 'missing'
  if (w.app) return 'app'
  if (w.folders?.length) return 'folders'
  if (!w.approved) return 'unapproved'
  return null
}

function packWidget(b: Build, id: string, w: WidgetInfo | undefined): { shared: SharedWidget; why: PlaceholderWhy | null } {
  const title = w?.title ?? id
  const why = placeholderWhy(w)
  if (why || !w) return { shared: { title, files: {}, data: {}, placeholder: true }, why }
  try {
    return { shared: { title, files: packFiles(b, w), data: packData(b, w) }, why: null }
  } catch {
    return { shared: { title, files: {}, data: {}, placeholder: true }, why: 'missing' }
  }
}

function screenTheme(screen: Screen): Theme {
  const t = screen.theme ? listThemes().find((x) => x.id === screen.theme && !x.error) : undefined
  return t ? resolveTheme(t.patch) : themeState().theme
}

const withIcon = (p: Palette) => ({ ...p, 'solid-icon': solidIcon(p) })

function packTheme(b: Build) {
  const t = screenTheme(b.screen)
  const json = { light: withIcon(t.light), dark: withIcon(t.dark), fonts: { display: t.fonts.display, ui: t.fonts.ui, body: t.fonts.body, mono: t.fonts.mono }, radius: t.radius }
  return keep(b, Buffer.from(JSON.stringify(json), 'utf8'), 'application/json')
}

function packItems(b: Build) {
  const items = b.screen.items.map((i) => ({ id: i.id, widget: i.widget, x: i.x, y: i.y, w: i.w, h: i.h, props: i.props ?? {} }))
  check(b, `The widget settings on ${b.screen.name}`, JSON.stringify(items.map((i) => i.props)))
  return items
}

function packWidgets(b: Build) {
  const known = widgets()
  const shared: Record<string, SharedWidget> = {}
  const listed: SharePlan['widgets'] = []
  for (const id of new Set(b.screen.items.map((i) => i.widget))) {
    const { shared: s, why } = packWidget(b, id, known.find((w) => w.id === id))
    shared[id] = s
    listed.push({ id, title: s.title, ...(why ? { placeholder: why } : {}) })
  }
  return { shared, listed }
}

function planOf(b: Build, listed: SharePlan['widgets'], manifestBytes: number): Snapshot['plan'] {
  const bytes = [...b.blobs.values()].reduce((n, x) => n + x.bytes.length, 0)
  return {
    screen: b.screen.id,
    name: b.screen.name,
    widgets: listed,
    collections: [...b.collections].map(([name, c]) => ({ name, docs: c.docs })),
    files: Object.entries(b.files).map(([path, f]) => ({ path, type: f.type, bytes: f.bytes })),
    bytes: bytes + manifestBytes,
    stop: [...b.stop],
    notes: [...b.notes],
  }
}

export function snapshot(screen: Screen): Snapshot {
  const b: Build = { screen, hidden: hiddenSources(screen.id), blobs: new Map(), collections: new Map(), files: {}, stop: new Set(), notes: new Set() }
  const items = packItems(b)
  const { shared, listed } = packWidgets(b)
  const theme = packTheme(b)
  const body = { name: screen.name, theme, items, widgets: shared, files: b.files }
  const manifest = Buffer.from(JSON.stringify({ mineShare: 1, name: screen.name, pushedAt: Date.now(), theme, items, widgets: shared, files: b.files }), 'utf8')
  const plan = planOf(b, listed, manifest.length)
  const hex = sha256(manifest)
  b.blobs.set(hex, { bytes: manifest, type: 'application/json' })
  // the same screen showing the same data gives the same content, whenever it's built
  return { blobs: b.blobs, manifest: hex, content: sha256(Buffer.from(JSON.stringify(body), 'utf8')), plan }
}
