import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import {
  COLLECTION_ID,
  KINDS,
  SCHEMA_URL,
  type Collection,
  type CollectionFile,
  type CollectionItem,
  type CollectionKind,
  type ExportPreview,
  type ImportResult,
} from '@shared/collections'
import { commandLine, isCommandCall, slug, type SourceDef } from '@shared/connections'
import type { Screen } from '@shared/widgets'
import { packConnection, unpackConnection } from './connections'
import { looksSecret, mentionsHome, tokensIn } from './leaks'
import { cleanScreens } from './screens'
import { listThemes, packTheme, unpackTheme } from './themes'
import { packWidget, reloadWidgets, unpackWidget, widgets } from './widgets'

// The person's collections (userData/collections.json), and moving one in and
// out as a single file. See src/shared/collections.ts for what goes in it.

const file = () => join(app.getPath('userData'), 'collections.json')
const NATIVE = '.native'
const ITEM_ID = /^[A-Za-z0-9._-]{1,80}$/
const MAX_COLLECTIONS = 100
const MAX_ITEMS = 200
const MAX_FILE = 30 * 1024 * 1024
const FETCH_TIMEOUT = 20_000

let getWin: () => BrowserWindow | undefined = () => undefined
let list: Collection[] = []

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const uid = () => randomUUID().replace(/-/g, '').slice(0, 12)
const sameItem = (a: CollectionItem, b: CollectionItem) => a.kind === b.kind && a.id === b.id

function cleanItem(raw: unknown): CollectionItem | null {
  const i = rec(raw)
  const kind = KINDS.find((k) => k === i.kind)
  return kind && typeof i.id === 'string' && ITEM_ID.test(i.id) ? { kind, id: i.id } : null
}

function cleanItems(raw: unknown): CollectionItem[] {
  const out: CollectionItem[] = []
  for (const i of arr(raw).map(cleanItem)) if (i && !out.some((o) => sameItem(o, i))) out.push(i)
  return out.slice(0, MAX_ITEMS)
}

function cleanCollection(raw: unknown): Collection | null {
  const c = rec(raw)
  if (typeof c.id !== 'string' || !COLLECTION_ID.test(c.id)) return null
  const name = String(c.name ?? '').trim().slice(0, 60) || 'Collection'
  return { id: c.id, name, items: cleanItems(c.items), createdAt: Number(c.createdAt) || Date.now(), updatedAt: Number(c.updatedAt) || Date.now() }
}

function load() {
  try {
    list = arr(JSON.parse(readFileSync(file(), 'utf8')).collections)
      .map(cleanCollection)
      .filter((c): c is Collection => !!c)
      .slice(0, MAX_COLLECTIONS)
  } catch {
    list = []
  }
}

function save() {
  const f = file()
  mkdirSync(dirname(f), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ collections: list }, null, 1))
  renameSync(tmp, f)
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send('collections:changed', list)
  return list
}

function find(id: string) {
  const c = list.find((x) => x.id === id)
  if (!c) throw new Error('There’s no collection like that.')
  return c
}

const change = (id: string, fn: (c: Collection) => Partial<Collection>) => {
  const at = find(id)
  list = list.map((c) => (c === at ? { ...c, ...fn(c), updatedAt: Date.now() } : c))
  return save()
}

function uniqueName(name: string) {
  const base = name.trim().slice(0, 56) || 'Collection'
  const taken = (n: string) => list.some((c) => c.name.toLowerCase() === n.toLowerCase())
  let out = base
  for (let n = 2; taken(out); n++) out = `${base} ${n}`
  return out
}

function create(name: string, items: CollectionItem[] = []): Collection {
  if (list.length >= MAX_COLLECTIONS) throw new Error(`mine keeps up to ${MAX_COLLECTIONS} collections.`)
  const title = uniqueName(name || 'Collection')
  let id = slug(title)
  for (let n = 2; list.some((c) => c.id === id); n++) id = `${slug(title)}-${n}`
  const c: Collection = { id, name: title, items: cleanItems(items), createdAt: Date.now(), updatedAt: Date.now() }
  list = [...list, c]
  save()
  return c
}

const rename = (id: string, name: string) => change(id, (c) => ({ name: name.trim().slice(0, 60) || c.name }))
const add = (id: string, items: unknown) => change(id, (c) => ({ items: cleanItems([...c.items, ...arr(items)]) }))
const drop = (id: string, item: unknown) => {
  const i = cleanItem(item)
  return change(id, (c) => ({ items: c.items.filter((x) => !i || !sameItem(x, i)) }))
}
const remove = (id: string) => {
  list = list.filter((c) => c.id !== id)
  return save()
}

/** Something was deleted: it leaves every collection it was in. */
function forget(item: unknown) {
  const i = cleanItem(item)
  if (!i || !list.some((c) => c.items.some((x) => sameItem(x, i)))) return list
  list = list.map((c) => (c.items.some((x) => sameItem(x, i)) ? { ...c, items: c.items.filter((x) => !sameItem(x, i)), updatedAt: Date.now() } : c))
  return save()
}

/** Every collection, for a backup. */
export const allCollections = () => list

/**
 * Collections from a backup, with their widgets and themes under the names
 * they came in as. One already here (same id) stays as it is. Returns how many came in.
 */
export function restoreCollections(raw: unknown, rename: Partial<Record<CollectionKind, Map<string, string>>>): number {
  let n = 0
  for (const c of arr(raw).map(cleanCollection)) {
    if (!c || list.some((x) => x.id === c.id) || list.length >= MAX_COLLECTIONS) continue
    const items = c.items.map((i) => ({ ...i, id: rename[i.kind]?.get(i.id) ?? i.id }))
    list = [...list, { ...c, name: uniqueName(c.name), items: cleanItems(items) }]
    n++
  }
  if (n) save()
  return n
}

// --- out to a file --------------------------------------------------------------------

const idsOf = (c: Collection, kind: CollectionKind) => c.items.filter((i) => i.kind === kind).map((i) => i.id)

function packScreens(screens: Screen[], themes: string[]): CollectionFile['screens'] {
  return screens.map((s) => ({
    name: s.name,
    ...(s.theme && themes.includes(s.theme) ? { theme: s.theme } : {}),
    items: s.items.map(({ widget, x, y, w, h, props }) => {
      const { instance: _instance, ...rest } = props ?? {}
      return { widget, x, y, w, h, ...(Object.keys(rest).length ? { props: rest } : {}) }
    }),
  }))
}

function pack(c: Collection, current: Screen[]): CollectionFile {
  const screens = cleanScreens(current).filter((s) => idsOf(c, 'screen').includes(s.id))
  const named = [...new Set([...idsOf(c, 'widget'), ...screens.flatMap((s) => s.items.map((i) => i.widget))])]
  const yours = named.filter((id) => !id.endsWith(NATIVE) && widgets().some((w) => w.id === id))
  return {
    $schema: SCHEMA_URL,
    mine: 'collection',
    version: 1,
    exportedAt: new Date().toISOString(),
    name: c.name,
    screens: packScreens(screens, idsOf(c, 'theme')),
    widgets: yours.map((name) => ({ name, files: packWidget(name) })),
    themes: idsOf(c, 'theme').flatMap((id) => {
      const t = packTheme(id)
      return t ? [{ id, ...t }] : []
    }),
    connections: idsOf(c, 'connection')
      .map(packConnection)
      .filter((x) => !!x),
    native: { widgets: named.filter((id) => id.endsWith(NATIVE)), themes: idsOf(c, 'theme').filter((id) => id.endsWith(NATIVE)) },
  }
}

// --- nothing secret goes out -----------------------------------------------------------
//
// The file is made to be published, so before it's written mine reads every word
// of it. A token stops the export; the home folder showing is worth a look.

type Leaks = { stop: string[]; notes: string[] }

function leaksIn(data: CollectionFile): Leaks {
  const stop: string[] = []
  const notes: string[] = []
  const home = homedir()
  const check = (where: string, v: unknown) => {
    const text = typeof v === 'string' ? v : JSON.stringify(v ?? '')
    for (const what of tokensIn(text)) stop.push(`${where} has what looks like ${what} in it.`)
    if (mentionsHome(text, home)) notes.push(`${where} mentions your home folder (${home}), so anyone reading the file sees your username.`)
  }
  for (const w of data.widgets) for (const f of w.files) if (f.text !== undefined) check(`The ${w.name} widget’s ${f.path}`, f.text)
  for (const s of data.screens) check(`The widget settings on ${s.name}`, s.items.map((i) => i.props ?? {}))
  for (const t of data.themes) check(`The ${t.name} theme`, t)
  for (const c of data.connections) {
    const headers = (c.way as { headers?: Record<string, unknown> } | undefined)?.headers ?? {}
    for (const [k, v] of Object.entries(headers)) if (looksSecret(k, String(v))) stop.push(`${c.name}’s ${k} header has what looks like a real token in it.`)
    check(c.name, { ...c, logo: undefined })
  }
  return { stop: [...new Set(stop)], notes: [...new Set(notes)] }
}

function refuse(name: string, stop: string[]): never {
  throw new Error(
    `mine didn’t export ${name}, because the file would carry something secret. ${stop.slice(0, 3).join(' ')}${stop.length > 3 ? ` And ${stop.length - 3} more.` : ''} Ask your agent to move it into a connection’s secret field, then export again.`,
  )
}

const titleOf = (id: string) => widgets().find((w) => w.id === id)?.title ?? id.replace(NATIVE, '')
const themeName = (id: string) => listThemes().find((t) => t.id === id)?.name ?? id.replace(NATIVE, '')

/** What exporting would write, for the person to read first. Refuses if it would carry a token. */
function preview(id: string, current: unknown): ExportPreview {
  const c = find(id)
  const data = pack(c, Array.isArray(current) ? current : [])
  const l = leaksIn(data)
  if (l.stop.length) refuse(c.name, l.stop)
  return {
    name: c.name,
    screens: data.screens.map((s) => s.name),
    widgets: [...data.widgets.map((w) => w.name), ...data.native.widgets].map(titleOf),
    themes: [...data.themes.map((t) => t.name), ...data.native.themes.map(themeName)],
    connections: data.connections.map((x) => x.name),
    syncs: data.connections.flatMap((x) =>
      x.sources.map((s) => {
        const call = s.call as SourceDef['call']
        return { title: `${x.name}: ${s.title}`, ...(call && isCommandCall(call) ? { runs: commandLine(call) } : {}) }
      }),
    ),
    notes: l.notes,
  }
}

const fileName = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'collection'

async function exportCollection(id: string, current: unknown): Promise<string | null> {
  const c = find(id)
  const data = pack(c, Array.isArray(current) ? current : [])
  const l = leaksIn(data)
  if (l.stop.length) refuse(c.name, l.stop)
  const w = getWin()
  const opts = { title: `Export ${c.name}`, defaultPath: join(app.getPath('documents'), `${fileName(c.name)}.mine.json`), filters: [{ name: 'mine collection', extensions: ['json'] }] }
  const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
  if (r.canceled || !r.filePath) return null
  writeFileSync(r.filePath, JSON.stringify(data, null, 1))
  return r.filePath
}

// --- in from a file ---------------------------------------------------------------------

type Unpacking = { items: CollectionItem[]; notes: string[]; waiting: ImportResult['waiting']; widgetIds: Map<string, string>; themeIds: Map<string, string> }

const short = (v: unknown) => String(v ?? '').slice(0, 60)

function unpackWidgets(raw: CollectionFile, u: Unpacking) {
  for (const w of arr(raw.widgets).slice(0, 50)) {
    const r = rec(w)
    try {
      const got = unpackWidget(String(r.name ?? ''), r.files)
      u.widgetIds.set(String(r.name), got.name)
      u.items.push({ kind: 'widget', id: got.name })
    } catch (err) {
      u.notes.push(`Left out the ${short(r.name)} widget: ${(err as Error).message}`)
    }
  }
  const live = reloadWidgets()
  u.waiting.widgets = [...u.widgetIds.values()].filter((id) => !live.find((w) => w.id === id)?.approved).length
  for (const id of arr(rec(raw.native).widgets).map(String)) {
    if (live.some((w) => w.id === id)) u.widgetIds.set(id, id)
    else u.notes.push(`This copy of mine doesn’t have the ${short(id.replace(NATIVE, ''))} widget.`)
  }
}

function unpackThemes(raw: CollectionFile, u: Unpacking) {
  for (const t of arr(raw.themes).slice(0, 50)) {
    try {
      const id = unpackTheme(t)
      u.items.push({ kind: 'theme', id })
      if (typeof rec(t).id === 'string') u.themeIds.set(String(rec(t).id), id)
    } catch (err) {
      u.notes.push(`Left out the ${short(rec(t).name)} theme: ${(err as Error).message}`)
    }
  }
  const have = listThemes()
  for (const id of arr(rec(raw.native).themes).map(String))
    if (have.some((t) => t.id === id)) {
      u.items.push({ kind: 'theme', id })
      u.themeIds.set(id, id)
    }
}

function unpackConnections(raw: CollectionFile, u: Unpacking, screens: string[]) {
  for (const p of arr(raw.connections).slice(0, 50)) {
    const r = rec(p)
    try {
      const got = unpackConnection({ ...r, name: short(r.name), sources: arr(r.sources) } as unknown as CollectionFile['connections'][number], screens)
      u.items.push({ kind: 'connection', id: got.connection.id })
      u.waiting.sources += got.sources
      if (got.connection.status !== 'connected') u.waiting.connections++
      if (got.skipped) u.notes.push(`Left out ${got.skipped} of ${got.connection.name}’s syncs that mine couldn’t read.`)
    } catch (err) {
      u.notes.push(`Left out ${short(r.name) || 'a connection'}: ${(err as Error).message}`)
    }
  }
}

function unpackScreens(raw: CollectionFile, u: Unpacking): Screen[] {
  const out: unknown[] = []
  for (const s of arr(raw.screens).slice(0, 20)) {
    const r = rec(s)
    let lost = 0
    const items = arr(r.items).flatMap((it) => {
      const i = rec(it)
      const widget = u.widgetIds.get(String(i.widget))
      if (!widget) return lost++, []
      const id = uid()
      return [{ ...i, id, widget, props: { ...rec(i.props), instance: id } }]
    })
    if (lost) u.notes.push(`${short(r.name)} lost ${lost} ${lost === 1 ? 'widget' : 'widgets'} mine couldn’t bring in.`)
    const theme = u.themeIds.get(String(r.theme))
    out.push({ id: uid(), name: r.name, items, ...(theme ? { theme } : {}), createdAt: Date.now(), updatedAt: Date.now() })
  }
  const screens = cleanScreens(out)
  u.items.push(...screens.map((s) => ({ kind: 'screen' as const, id: s.id })))
  return screens
}

function unpack(raw: CollectionFile, fallback: string): ImportResult {
  const u: Unpacking = { items: [], notes: [], waiting: { widgets: 0, sources: 0, connections: 0 }, widgetIds: new Map(), themeIds: new Map() }
  unpackWidgets(raw, u)
  unpackThemes(raw, u)
  const screens = unpackScreens(raw, u)
  unpackConnections(raw, u, screens.map((s) => s.id))
  const collection = create(short(raw.name).trim() || fallback, u.items)
  return { collection, screens, waiting: u.waiting, notes: u.notes }
}

function parseCollection(text: string): CollectionFile {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('That file isn’t a mine collection.')
  }
  const r = rec(raw)
  if (r.mine !== 'collection') throw new Error('That file isn’t a mine collection.')
  if (r.version !== 1) throw new Error('That collection was made by a newer mine. Update mine, then try again.')
  return r as unknown as CollectionFile
}

function readCollectionFile(path: string): CollectionFile {
  if (statSync(path).size > MAX_FILE) throw new Error('That file is too big to be a collection.')
  return parseCollection(readFileSync(path, 'utf8'))
}

// --- in from a link ---------------------------------------------------------------------
//
// Someone publishes theirs (example.com/mine.json) or a team keeps one in its
// repo. "example.com" alone looks for /mine.json, then /.well-known/mine.json.

function addressesFor(input: string): URL[] {
  const typed = input.trim()
  if (!typed) throw new Error('Give mine the address of a mine.json file.')
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
  } catch {
    throw new Error(`“${typed.slice(0, 80)}” isn’t a web address.`)
  }
  if (u.protocol !== 'https:') throw new Error('mine only imports collections from https:// addresses.')
  if (u.username || u.password) throw new Error('Leave the sign-in out of the address. mine.json files are public.')
  // a team's file on GitHub: the page someone copies, read as the file itself
  const blob = u.host === 'github.com' && u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/)
  if (blob) return [new URL(`https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`)]
  if (u.pathname !== '/' || u.search) return [u]
  return [new URL('/mine.json', u), new URL('/.well-known/mine.json', u)]
}

async function readBody(r: Response, host: string): Promise<string> {
  if (Number(r.headers.get('content-length')) > MAX_FILE) throw new Error(`${host}’s file is too big to be a collection.`)
  if (!r.body) return ''
  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_FILE) {
      void reader.cancel()
      throw new Error(`${host}’s file is too big to be a collection.`)
    }
    parts.push(value)
  }
  return Buffer.concat(parts).toString('utf8')
}

async function fetchCollection(input: string): Promise<{ file: CollectionFile; at: URL }> {
  const tries = addressesFor(input)
  for (const [i, url] of tries.entries()) {
    let r: Response
    try {
      r = await fetch(url, { redirect: 'follow', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT) })
    } catch (err) {
      const why = (err as Error).name === 'TimeoutError' ? 'took too long to answer' : 'couldn’t be reached'
      throw new Error(`${url.host} ${why}. Check the address and your connection.`)
    }
    const at = new URL(r.url || url)
    if (at.protocol !== 'https:') throw new Error(`${url.host} sent mine to an address that isn’t https, so it stopped.`)
    if (r.status === 404 && i < tries.length - 1) continue
    if (r.status === 404) throw new Error(`There’s no mine.json at ${url.host}. Try the file’s full address.`)
    if (!r.ok) throw new Error(`${at.host} answered ${r.status}${r.statusText ? ` ${r.statusText}` : ''}.`)
    return { file: parseCollection(await readBody(r, at.host)), at }
  }
  throw new Error('mine couldn’t find a collection there.')
}

async function importFromLink(input: unknown): Promise<ImportResult> {
  const { file, at } = await fetchCollection(String(input ?? ''))
  const host = at.host.replace(/^www\./, '')
  return { ...unpack(file, host), from: host }
}

async function importCollection(): Promise<ImportResult | null> {
  const w = getWin()
  const opts = { title: 'Import a collection', properties: ['openFile' as const], filters: [{ name: 'mine collection', extensions: ['json'] }] }
  const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
  const path = r.filePaths[0]
  if (r.canceled || !path) return null
  return unpack(readCollectionFile(path), basename(path).replace(/(\.mine)?\.json$/i, ''))
}

// --- wiring -------------------------------------------------------------------------------

export function wireCollections(win: () => BrowserWindow | undefined) {
  getWin = win
  load()
  const h = (name: string, fn: (...a: never[]) => unknown) =>
    ipcMain.handle(`collections:${name}`, async (_e, ...args) => {
      try {
        return { ok: true, value: await (fn as (...a: unknown[]) => unknown)(...args) }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    })
  ipcMain.handle('collections:list', () => list)
  h('create', (name: string, items?: unknown) => create(String(name ?? ''), cleanItems(items)))
  h('rename', (id: string, name: string) => rename(String(id), String(name ?? '')))
  h('add', (id: string, items: unknown) => add(String(id), items))
  h('drop', (id: string, item: unknown) => drop(String(id), item))
  h('remove', (id: string) => remove(String(id)))
  h('forget', (item: unknown) => forget(item))
  h('export', (id: string, screens: unknown) => exportCollection(String(id), screens))
  h('import', () => importCollection())
  h('import-link', (url: string) => importFromLink(url))
  h('preview', (id: string, screens: unknown) => preview(String(id), screens))
}
