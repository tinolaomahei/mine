import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { ipcMain } from 'electron'
import { STANDARD_COLLECTIONS, type SourceInfo } from '@shared/connections'
import type { Screen, WidgetInfo } from '@shared/widgets'
import { agentView, connectionsState } from './connections'
import { loadScreens } from './screens'
import { widgets } from './widgets'

// What the person is looking at in mine, for agents: the screen in view, the
// widgets on it, and the one they selected (clicked on, or picked by command),
// with the data it shows and the sources that fill that data. Every run is told
// this at its start; ui_context and get_widget answer it live.

/** The widget placement selected on each screen, by screen id. */
const selected = new Map<string, string>()

export function wireUi() {
  ipcMain.handle('screens:select', (_e, screen: unknown, item: unknown) => {
    if (typeof screen !== 'string' || !screen) return
    if (typeof item === 'string' && item) selected.set(screen, item)
    else selected.delete(screen)
  })
}

const screenOf = (id: string | null): Screen | undefined => (id ? loadScreens().find((s) => s.id === id) : undefined)
const infoOf = (id: string) => widgets().find((w) => w.id === id)

/** A widget by its id ("work.native", "todo-list"), folder name or title. */
export function findWidget(name: string): WidgetInfo | undefined {
  const n = name.trim().toLowerCase()
  const all = widgets()
  return all.find((w) => w.id === n) ?? all.find((w) => w.name === n) ?? all.find((w) => w.title.toLowerCase() === n)
}

/** The sources filling a collection, with the connection each comes through. Nothing secret: a call reads fields as {{@key}}. */
function feeding(collection: string, screen: string | null) {
  const st = connectionsState()
  const here = new Set(agentView(screen).connections.map((c) => c.id))
  return st.sources
    .filter((s) => s.into === collection)
    .map((s: SourceInfo) => {
      const c = st.connections.find((x) => x.id === s.connection)
      return {
        id: s.id,
        title: s.title,
        what: s.what,
        connection: c ? `${c.name}${c.account ? ` (${c.account})` : ''}` : s.connection,
        connectionId: s.connection,
        onThisScreen: here.has(s.connection),
        approved: s.approved,
        every: s.every,
        count: s.count,
        lastRun: s.lastRun ? new Date(s.lastRun).toISOString() : undefined,
        lastError: s.lastError,
        call: s.call,
        pick: s.pick,
      }
    })
}

const sourceLine = (f: ReturnType<typeof feeding>[number]) =>
  `${f.connection} "${f.title}" (source ${f.id}, every ${f.every} min${f.count != null ? `, ${f.count} items` : ''}${f.lastRun ? `, last synced ${f.lastRun}` : ', not synced yet'}${f.approved ? '' : ', waiting for approval'}${f.lastError ? `, last error: ${f.lastError}` : ''})`

/**
 * When the person is looking at another screen than the conversation's own, say so: the agent sees
 * that screen, but its connections are still the conversation's.
 */
function elsewhere(screen: Screen, conversation: string | null) {
  if (!conversation || conversation === screen.id) return null
  const own = screenOf(conversation)
  return own
    ? `This conversation belongs to the screen "${own.name}" (${own.id}), so your connections and sources are that screen's. The person is looking at "${screen.name}" now.`
    : null
}

/** The screen in view (or a run's), what's on it, and what's selected; and the conversation's own screen when that's another. */
export function uiContext(screenId: string | null, conversation: string | null = null) {
  const screen = screenOf(screenId)
  if (!screen) return { screen: null, note: 'No screen is in view; the person is in the conversation.' }
  const away = elsewhere(screen, conversation)
  const own = away ? screenOf(conversation) : undefined
  const pick = selected.get(screen.id)
  const item = screen.items.find((i) => i.id === pick)
  const describe = (it: Screen['items'][number]) => {
    const w = infoOf(it.widget)
    return {
      placement: it.id,
      widget: it.widget,
      title: w?.title ?? it.widget,
      source: w ? (w.source === 'native' ? 'mine’s own' : 'the person’s') : 'missing',
      data: w?.data ?? [],
      ...(w?.app ? { app: w.app } : {}),
      at: { x: it.x, y: it.y, w: it.w, h: it.h },
      ...(it.props ? { props: it.props } : {}),
      ...(w && !w.approved ? { waiting: 'for the person’s approval' } : {}),
      ...(w?.error ? { error: w.error } : {}),
    }
  }
  return {
    screen: { id: screen.id, name: screen.name, ...(screen.folder ? { folder: screen.folder } : {}) },
    ...(own ? { conversationScreen: { id: own.id, name: own.name }, note: away } : {}),
    widgets: screen.items.map(describe),
    selected: item
      ? {
          ...describe(item),
          dir: infoOf(item.widget)?.dir,
          collections: Object.fromEntries((infoOf(item.widget)?.data ?? []).map((c) => [c, feeding(c, own?.id ?? screen.id)])),
        }
      : null,
  }
}

/**
 * For the start of every run: where the person is, and the widget they selected.
 * dataDir: for an agent without mine's tools (Pi), where it reads collections as files instead.
 */
export function uiBrief(screenId: string | null, dataDir?: string, conversation: string | null = null): string {
  const screen = screenOf(screenId)
  if (!screen) return ''
  const away = elsewhere(screen, conversation)
  const lines = [`What the person sees in mine: the screen "${screen.name}" (to them, a channel; its widgets are its board).${away ? ` ${away}` : ''}`]
  const paras: string[] = []
  if (screen.items.length) {
    lines.push(
      'Widgets on it (title: widget id; collections it shows):',
      ...screen.items.slice(0, 40).map((it) => {
        const w = infoOf(it.widget)
        return `- ${w?.title ?? it.widget}: ${it.widget}${w?.data.length ? `; ${w.data.join(', ')}` : ''}${w?.app ? `; MCP App from ${w.app.connection} ${w.app.tool}` : ''}`
      }),
    )
  } else lines.push('It has no widgets yet.')
  const item = screen.items.find((i) => i.id === selected.get(screen.id))
  const w = item && infoOf(item.widget)
  if (item && w) {
    const fed = w.data.map((c) => {
      const f = feeding(c, conversation ?? screen.id)
      const std = c in STANDARD_COLLECTIONS ? ' (a standard collection)' : ''
      return `"${c}"${std}${f.length ? `, filled by ${f.map(sourceLine).join('; ')}` : ', which nothing syncs into: the widget and agents write it'}`
    })
    paras.push(
      [
        `The person has selected the widget "${w.title}" (${w.id}, placement ${item.id}${item.props ? `, props ${JSON.stringify(item.props).slice(0, 300)}` : ''}). Their message is probably about it: when they say "this", "it", "here", "these" or don't name a widget, take it to mean this one. Bring it into your answer: read its data before answering about what it shows, and its code before changing how it works.`,
        fed.length ? `It shows ${fed.join('. It also shows ')}.` : 'It keeps no data in mine’s collections.',
        w.app ? `It's an MCP App: mine calls ${w.app.connection}'s tool ${w.app.tool} each time it shows.` : '',
        `Its files are in ${w.dir}${w.source === 'native' ? ' (one of mine’s own, read-only)' : ' (the person’s; an edit waits for their approval again)'}.`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
  paras.push(
    dataDir
      ? `To look closer, read a widget's folder: widget.json is its setup (title, description, the collections it reads), index.html its code, mock.json its sample data. Its collections are in ${dataDir}, one <collection>.json each.`
      : 'To look closer: ui_context says what is on screen and selected right now (it can change while you work); get_widget gives any widget’s setup, files and code, the collections it shows with sample documents, and the sources and connections that fill them; data_list reads a collection in full.',
  )
  return [lines.join('\n'), ...paras].join('\n\n')
}

const TEXT = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.md', '.txt', '.svg'])
const ONE_FILE = 1024 * 1024
const ALL_FILES = 160 * 1024

function walk(dir: string, out: { path: string; bytes: number }[] = [], root = dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= 200) break
    if (e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) walk(full, out, root)
    else if (e.isFile()) out.push({ path: relative(root, full).split(sep).join('/'), bytes: statSync(full).size })
  }
  return out
}

/**
 * A widget in full, for get_widget: its widget.json, where it's placed, the
 * collections it shows and what fills them, and its files with their text
 * (or just the one asked for). The MCP server adds sample documents.
 */
export function widgetDetail(name: string, screen: string | null, file?: string) {
  const w = findWidget(name)
  if (!w) throw new Error(`There’s no widget called ${name}. list_abilities lists them.`)
  if (file) {
    const full = resolve(w.dir, file)
    if (!full.startsWith(resolve(w.dir) + sep)) throw new Error('That file isn’t in the widget’s folder.')
    const size = statSync(full).size
    if (size > ONE_FILE) throw new Error(`${file} is ${size} bytes, too big to read here.`)
    return { widget: w.id, file, text: readFileSync(full, 'utf8') }
  }
  let files: { path: string; bytes: number; text?: string }[] = []
  try {
    files = walk(w.dir)
  } catch {
    /* a broken widget can have no folder; say what's known */
  }
  let budget = ALL_FILES
  // the setup first, then the code, then the rest
  const order = (p: string) => (p === 'widget.json' ? 0 : p === 'index.html' ? 1 : p === 'mock.json' ? 3 : 2)
  files.sort((a, b) => order(a.path) - order(b.path) || a.path.localeCompare(b.path))
  for (const f of files) {
    if (!TEXT.has(extname(f.path).toLowerCase()) || f.bytes > budget) continue
    f.text = readFileSync(join(w.dir, f.path), 'utf8')
    budget -= f.bytes
  }
  const placed = loadScreens().flatMap((s) =>
    s.items.filter((i) => i.widget === w.id).map((i) => ({ screen: s.name, screenId: s.id, placement: i.id, at: { x: i.x, y: i.y, w: i.w, h: i.h }, ...(i.props ? { props: i.props } : {}) })),
  )
  return {
    id: w.id,
    title: w.title,
    description: w.description,
    examples: w.examples,
    source: w.source === 'native' ? 'mine’s own (read-only; make your own copy to change it)' : 'the person’s (edit with save_widget or in its folder; any change waits for their approval)',
    approved: w.approved,
    ...(w.error ? { error: w.error } : {}),
    ...(w.camera ? { camera: true } : {}),
    ...(w.microphone ? { microphone: true } : {}),
    ...(w.folders ? { folders: w.folders } : {}),
    ...(w.events ? { events: w.events } : {}),
    ...(w.app ? { app: w.app } : {}),
    size: w.size,
    minSize: w.minSize,
    dir: w.dir,
    placed,
    collections: Object.fromEntries(
      w.data.map((c) => [
        c,
        {
          ...(c in STANDARD_COLLECTIONS ? { standard: STANDARD_COLLECTIONS[c as keyof typeof STANDARD_COLLECTIONS] } : {}),
          filledBy: feeding(c, screen),
        },
      ]),
    ),
    files: files.map((f) => (f.text !== undefined ? f : { ...f, note: TEXT.has(extname(f.path).toLowerCase()) ? 'too long to include; ask for it with file' : 'not text' })),
  }
}
