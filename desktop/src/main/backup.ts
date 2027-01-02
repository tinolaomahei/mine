import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { BACKUP_MANIFEST, type BackupCounts, type BackupExport, type BackupImport } from '@shared/backup'
import type { PackedConnection } from '@shared/collections'
import { COMMAND_NAME } from '@shared/commands'
import { cleanMenu } from '@shared/menu'
import type { MenuNode, Screen } from '@shared/widgets'
import { hashOf, isApproved } from './approvals'
import { allCollections, restoreCollections } from './collections'
import { commandsDir, reload as reloadCommands } from './commands'
import { connectionsState, packConnection, unpackConnection } from './connections'
import { restoreConversation } from './conversations'
import { filesDir } from './data-files'
import { COLLECTION, data, dataDir } from './data-store'
import { looksSecret } from './leaks'
import { cleanScreens } from './screens'
import { loadTeam, restoreTeam } from './team'
import { listThemes, packTheme, unpackTheme } from './themes'
import { packWidget, reloadWidgets, unpackWidget, widgets } from './widgets'
import { readZip, writeZip, type ZipEntry } from './zip'

// Export all: every screen and group, the person's widgets, commands and
// themes, connections with their syncs, collections, data (and its files) and
// conversations, as one zip. It's the person's own copy, so their data goes in,
// but nothing secret does: tokens and typed-in values stay in the keychain or
// vault, and approvals stay with this computer's signing key. Importing adds
// what isn't here already; anything that can run waits for the person's Approve.

const NATIVE = '.native'
const FILE_NAME = /^[a-f0-9]{32}\.[a-z0-9]{2,5}$/
const CONVERSATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/i
/** Collections mine keeps as a mirror of its own state; they fill themselves again. */
const MIRRORS = new Set(['jobs'])
const CAPS = { files: 20_000, entry: 64 * 1024 * 1024, total: 2 * 1024 * 1024 * 1024 }

let getWin: () => BrowserWindow | undefined = () => undefined
const userDir = () => app.getPath('userData')

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 1), 'utf8')
const ls = (dir: string) => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}
const isFile = (p: string) => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

const zeroCounts = (): BackupCounts => ({ screens: 0, groups: 0, widgets: 0, commands: 0, themes: 0, connections: 0, syncs: 0, collections: 0, data: 0, files: 0, conversations: 0 })

function countGroups(menu: MenuNode[]): number {
  return menu.reduce((n, m) => n + (m.kind === 'group' ? 1 + countGroups(m.items) : 0), 0)
}

// --- out ---------------------------------------------------------------------------------

/** A connection as it goes in the zip: no token-looking header values, and the screens it's on. */
function connectionsOut(notes: string[]) {
  return connectionsState().connections.flatMap((c) => {
    const p = packConnection(c.id)
    if (!p) return []
    const way = rec(p.way)
    const headers = rec(way.headers)
    const clean = Object.fromEntries(Object.entries(headers).filter(([k, v]) => !looksSecret(k, String(v))))
    if (Object.keys(clean).length < Object.keys(headers).length) notes.push(`Left out a header on ${c.name} that looks like a token. Paste it in again after importing.`)
    return [{ ...p, ...(p.way ? { way: { ...way, ...(way.headers ? { headers: clean } : {}) } } : {}), id: c.id, screens: c.screens }]
  })
}

function* entriesOut(screens: Screen[], menu: MenuNode[], counts: BackupCounts, notes: string[]): Generator<ZipEntry> {
  const root = userDir()
  counts.screens = screens.length
  counts.groups = countGroups(menu)
  yield { name: 'screens.json', data: json({ screens, menu }) }
  // the person's agents, and each workspace's channels
  yield { name: 'team.json', data: json(loadTeam()) }

  const yours = widgets().filter((w) => w.source === 'yours')
  for (const w of yours) {
    try {
      for (const f of packWidget(w.id)) yield { name: `widgets/${w.id}/${f.path}`, data: f.text !== undefined ? Buffer.from(f.text, 'utf8') : Buffer.from(f.base64 ?? '', 'base64') }
      counts.widgets++
    } catch (err) {
      notes.push(`Left out the ${w.title} widget: ${(err as Error).message}`)
    }
  }

  for (const f of ls(commandsDir())) {
    const p = join(commandsDir(), f)
    if (!f.endsWith('.js') || !COMMAND_NAME.test(f.slice(0, -3)) || !isFile(p)) continue
    yield { name: `commands/${f}`, data: readFileSync(p) }
    counts.commands++
  }

  const themes = listThemes()
    .filter((t) => t.source === 'yours')
    .flatMap((t) => {
      const packed = packTheme(t.id)
      return packed ? [{ id: t.id, ...packed }] : []
    })
  counts.themes = themes.length
  yield { name: 'themes.json', data: json(themes) }

  const connections = connectionsOut(notes)
  counts.connections = connections.length
  counts.syncs = connections.reduce((n, c) => n + c.sources.length, 0)
  yield { name: 'connections.json', data: json(connections) }

  const collections = allCollections()
  counts.collections = collections.length
  yield { name: 'collections.json', data: json(collections) }

  for (const f of ls(dataDir(root))) {
    const name = f.slice(0, -5)
    const p = join(dataDir(root), f)
    if (!f.endsWith('.json') || !COLLECTION.test(name) || MIRRORS.has(name) || !isFile(p)) continue
    yield { name: `data/${f}`, data: readFileSync(p) }
    counts.data++
  }

  for (const c of ls(filesDir(root))) {
    if (!COLLECTION.test(c)) continue
    for (const f of ls(join(filesDir(root), c))) {
      const p = join(filesDir(root), c, f)
      if (!FILE_NAME.test(f) || !isFile(p)) continue
      yield { name: `files/${c}/${f}`, data: readFileSync(p) }
      counts.files++
    }
  }

  const convDir = join(root, 'conversations')
  for (const f of ls(convDir)) {
    const p = join(convDir, f)
    if (!CONVERSATION.test(f) || !isFile(p)) continue
    yield { name: `conversations/${f.toLowerCase()}`, data: readFileSync(p) }
    counts.conversations++
  }

  yield { name: BACKUP_MANIFEST, data: json({ mine: 'backup', version: 1, app: app.getVersion(), exportedAt: new Date().toISOString(), counts }) }
}

async function exportAll(rawScreens: unknown, rawMenu: unknown): Promise<BackupExport | null> {
  const screens = cleanScreens(rawScreens)
  const menu = cleanMenu(rawMenu)
  const day = new Date().toISOString().slice(0, 10)
  const opts = {
    title: 'Export everything in mine',
    defaultPath: join(app.getPath('documents'), `mine-${day}.zip`),
    filters: [{ name: 'mine backup', extensions: ['zip'] }],
  }
  const w = getWin()
  const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
  if (r.canceled || !r.filePath) return null
  const counts = zeroCounts()
  const notes: string[] = []
  const tmp = `${r.filePath}.${process.pid}.tmp`
  try {
    writeZip(tmp, entriesOut(screens, menu, counts, notes))
    renameSync(tmp, r.filePath)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
  return { path: r.filePath, counts, notes }
}

// --- in ----------------------------------------------------------------------------------

type In = { files: Map<string, Buffer>; result: BackupImport; widgetIds: Map<string, string>; themeIds: Map<string, string> }

const short = (v: unknown) => String(v ?? '').slice(0, 60)

function parse(files: Map<string, Buffer>, name: string): unknown {
  const b = files.get(name)
  if (!b) return undefined
  try {
    return JSON.parse(b.toString('utf8').replace(/^﻿/, ''))
  } catch {
    throw new Error(`${name} in that backup is damaged.`)
  }
}

/** Entries under a folder in the zip, by the rest of their path. */
function under(files: Map<string, Buffer>, prefix: string) {
  return [...files].filter(([n]) => n.startsWith(prefix)).map(([n, data]) => ({ rest: n.slice(prefix.length), data }))
}

function commandsIn(u: In) {
  mkdirSync(commandsDir(), { recursive: true })
  for (const { rest, data } of under(u.files, 'commands/')) {
    const name = rest.slice(0, -3)
    if (!rest.endsWith('.js') || rest.includes('/') || !COMMAND_NAME.test(name)) continue
    const to = join(commandsDir(), rest)
    if (existsSync(to)) {
      if (!readFileSync(to).equals(data)) u.result.notes.push(`Kept your ${name} command; the backup’s is different.`)
      continue
    }
    writeFileSync(to, data)
    u.result.counts.commands++
    if (!isApproved('command', name, hashOf(data.toString('utf8')))) u.result.waiting.commands++
  }
  if (u.result.counts.commands) void reloadCommands()
}

function widgetsIn(u: In) {
  const byName = new Map<string, { path: string; base64: string }[]>()
  for (const { rest, data } of under(u.files, 'widgets/')) {
    const at = rest.indexOf('/')
    if (at < 1) continue
    const name = rest.slice(0, at)
    byName.set(name, [...(byName.get(name) ?? []), { path: rest.slice(at + 1), base64: data.toString('base64') }])
  }
  const fresh: string[] = []
  for (const [name, files] of byName) {
    try {
      const got = unpackWidget(name, files)
      u.widgetIds.set(name, got.name)
      if (got.fresh) fresh.push(got.name)
    } catch (err) {
      u.result.notes.push(`Left out the ${short(name)} widget: ${(err as Error).message}`)
    }
  }
  const live = reloadWidgets()
  for (const w of live) if (w.source === 'native') u.widgetIds.set(w.id, w.id)
  u.result.counts.widgets = fresh.length
  u.result.waiting.widgets = fresh.filter((id) => !live.find((w) => w.id === id)?.approved).length
}

function themesIn(u: In) {
  for (const t of arr(parse(u.files, 'themes.json'))) {
    try {
      const had = new Set(listThemes().map((x) => x.id))
      const id = unpackTheme(t)
      if (typeof rec(t).id === 'string') u.themeIds.set(String(rec(t).id), id)
      if (!had.has(id)) u.result.counts.themes++
    } catch (err) {
      u.result.notes.push(`Left out the ${short(rec(t).name)} theme: ${(err as Error).message}`)
    }
  }
  for (const t of listThemes()) if (t.id.endsWith(NATIVE)) u.themeIds.set(t.id, t.id)
}

/** Screens that aren't here yet, keeping their ids, with widgets and themes under the names they came in as. */
function screensIn(u: In, here: Screen[], hereMenu: MenuNode[]) {
  const raw = rec(parse(u.files, 'screens.json'))
  const have = new Set(here.map((s) => s.id))
  const room = Math.max(0, 50 - here.length)
  const added: Screen[] = []
  for (const s of cleanScreens(raw.screens)) {
    if (have.has(s.id)) continue
    if (added.length >= room) {
      u.result.notes.push(`Left out ${s.name}: mine keeps up to 50 screens.`)
      continue
    }
    let lost = 0
    const items = s.items.flatMap((i) => {
      const widget = u.widgetIds.get(i.widget)
      if (!widget) return lost++, []
      return [{ ...i, widget }]
    })
    if (lost) u.result.notes.push(`${s.name} lost ${lost} ${lost === 1 ? 'widget' : 'widgets'} mine couldn’t bring in.`)
    const theme = s.theme ? u.themeIds.get(s.theme) : undefined
    const { theme: _theme, ...rest } = s
    added.push({ ...rest, items, ...(theme ? { theme } : {}) })
  }
  u.result.screens = added
  u.result.counts.screens = added.length

  // the menu: groups that aren't here come with what's in them; a group that is
  // here already gives up its new screens to where it would have been
  const newIds = new Set(added.map((s) => s.id))
  const groupsHere = new Set<string>()
  const walkHere = (list: MenuNode[]) => list.forEach((n) => n.kind === 'group' && (groupsHere.add(n.id), walkHere(n.items)))
  walkHere(hereMenu)
  let groups = 0
  const keep = (list: MenuNode[]): MenuNode[] =>
    list.flatMap((n): MenuNode[] => {
      if (n.kind === 'screen') return newIds.has(n.id) ? [n] : []
      const items = keep(n.items)
      if (groupsHere.has(n.id)) return items
      groups++
      return [{ ...n, items }]
    })
  u.result.menu = keep(cleanMenu(raw.menu))
  u.result.counts.groups = groups
}

function connectionsIn(u: In, screenIds: Set<string>) {
  const ids = new Map<string, string>()
  for (const p of arr(parse(u.files, 'connections.json')).slice(0, 100)) {
    const r = rec(p)
    const before = new Set(connectionsState().connections.map((c) => c.id))
    try {
      const screens = arr(r.screens).map(String).filter((s) => screenIds.has(s))
      const got = unpackConnection({ ...r, name: short(r.name), sources: arr(r.sources) } as unknown as PackedConnection, screens)
      if (typeof r.id === 'string') ids.set(r.id, got.connection.id)
      if (!before.has(got.connection.id)) {
        u.result.counts.connections++
        if (got.connection.status !== 'connected') u.result.waiting.connections++
      }
      u.result.counts.syncs += got.sources
      u.result.waiting.sources += got.sources
      if (got.skipped) u.result.notes.push(`Left out ${got.skipped} of ${got.connection.name}’s syncs that mine couldn’t read.`)
    } catch (err) {
      u.result.notes.push(`Left out ${short(r.name) || 'a connection'}: ${(err as Error).message}`)
    }
  }
  return ids
}

function dataIn(u: In) {
  const root = userDir()
  for (const { rest, data: bytes } of under(u.files, 'data/')) {
    const name = rest.slice(0, -5)
    if (!rest.endsWith('.json') || rest.includes('/') || !COLLECTION.test(name) || MIRRORS.has(name)) continue
    try {
      const raw = JSON.parse(bytes.toString('utf8'))
      if (data.merge(root, name, rec(raw).docs)) u.result.counts.data++
    } catch (err) {
      u.result.notes.push(`Left out the ${name} data: ${(err as Error).message}`)
    }
  }
  for (const { rest, data: bytes } of under(u.files, 'files/')) {
    const [c, f, ...more] = rest.split('/')
    if (more.length || !COLLECTION.test(c) || !FILE_NAME.test(f)) continue
    const to = join(filesDir(root), c, f)
    if (existsSync(to)) continue
    mkdirSync(join(filesDir(root), c), { recursive: true })
    writeFileSync(to, bytes)
    u.result.counts.files++
  }
}

function conversationsIn(u: In) {
  for (const { rest, data: bytes } of under(u.files, 'conversations/')) {
    if (!CONVERSATION.test(rest)) continue
    try {
      if (restoreConversation(JSON.parse(bytes.toString('utf8')))) u.result.counts.conversations++
    } catch {
      /* a damaged conversation stays out */
    }
  }
}

async function importAll(rawScreens: unknown, rawMenu: unknown): Promise<BackupImport | null> {
  const opts = { title: 'Import a mine backup', properties: ['openFile' as const], filters: [{ name: 'mine backup', extensions: ['zip'] }] }
  const w = getWin()
  const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
  const path = r.filePaths[0]
  if (r.canceled || !path) return null

  const files = readZip(path, CAPS)
  const manifest = rec(parse(files, BACKUP_MANIFEST))
  if (manifest.mine !== 'backup') throw new Error('That zip isn’t a mine backup. Make one with Export all.')
  if (manifest.version !== 1) throw new Error('That backup was made by a newer mine. Update mine, then try again.')

  const here = cleanScreens(rawScreens)
  const u: In = {
    files,
    result: { counts: zeroCounts(), screens: [], menu: [], waiting: { commands: 0, widgets: 0, sources: 0, connections: 0 }, notes: [] },
    widgetIds: new Map(),
    themeIds: new Map(),
  }
  commandsIn(u)
  widgetsIn(u)
  themesIn(u)
  screensIn(u, here, cleanMenu(rawMenu))
  const screenIds = new Set([...here, ...u.result.screens].map((s) => s.id))
  const connectionIds = connectionsIn(u, screenIds)
  dataIn(u)
  conversationsIn(u)
  const team = parse(files, 'team.json')
  if (team) restoreTeam(team, screenIds)
  u.result.counts.collections = restoreCollections(parse(files, 'collections.json'), { widget: u.widgetIds, theme: u.themeIds, connection: connectionIds })
  return u.result
}

// --- wiring ------------------------------------------------------------------------------

export function wireBackup(win: () => BrowserWindow | undefined) {
  getWin = win
  const h = (name: string, fn: (...a: unknown[]) => unknown) =>
    ipcMain.handle(`backup:${name}`, async (_e, ...args) => {
      try {
        return { ok: true, value: await fn(...args) }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    })
  h('export', (screens, menu) => exportAll(screens, menu))
  h('import', (screens, menu) => importAll(screens, menu))
}
