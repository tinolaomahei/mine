import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { COLLECTION_ID, KINDS, type Collection, type CollectionFile, type CollectionItem, type CollectionKind, type ImportResult } from '@shared/collections'
import { slug } from '@shared/connections'
import type { Screen } from '@shared/widgets'
import { packConnection, unpackConnection } from './connections'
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

const fileName = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'collection'

async function exportCollection(id: string, current: unknown): Promise<string | null> {
  const c = find(id)
  const data = pack(c, Array.isArray(current) ? current : [])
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

function readCollectionFile(path: string): CollectionFile {
  if (statSync(path).size > MAX_FILE) throw new Error('That file is too big to be a collection.')
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error('That file isn’t a mine collection.')
  }
  const r = rec(raw)
  if (r.mine !== 'collection') throw new Error('That file isn’t a mine collection.')
  if (r.version !== 1) throw new Error('That collection was made by a newer mine. Update mine, then try again.')
  return r as unknown as CollectionFile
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
}
