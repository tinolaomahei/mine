import { createHash, randomUUID } from 'node:crypto'
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, extname, join, parse } from 'node:path'
import { app, ipcMain, nativeTheme, Notification, type BrowserWindow } from 'electron'
import { eventFits, type BusEvent } from '@shared/bus'
import { parseColor, toHex } from '@shared/color'
import { COLORS, MOBILE_PORT, MOBILE_VERSION, type MobilePage, type MobileState, type Phone, type PhoneFile } from '@shared/mobile'
import { approve, forget, hashOf, isApproved } from '../approvals'
import { dropBytes, keepBytes } from '../attachments'
import { listenToBus, recentEvents, sendEvent } from '../bus'
import { FILE_TYPES, filePath } from '../data-files'
import { dataCall, type Doc } from '../data-store'
import { approveReaction, reactions, removeReaction, saveReaction } from '../reactions'
import { getSecret, setSecret } from '../secrets'
import { themeState } from '../theme'
import { addresses, closeLink, linkPort, openLink, type Line, type Message } from './link'
import { allPages, brokenPages, hasPage, loadPages, pageData, removePage, savePage } from './pages'
import { Parcels } from './parcels'
import { newKey, type KeyPair } from './secure'

// The person's phone: the mine app on it (../../../../android) connects over
// the local network, and this keeps it in step. Pages, the collections they
// use and mine's theme go over as they change; taps come back as events.
// Spec: ../../../../spec/mine-mobile.md.
//
// Rules this file keeps:
// - Nothing listens on the network until the person turns phones on.
// - A phone is let in only by the person's click, with the code in front of
//   them. Who's been let in is signed like any approval (approvals.ts).
// - A phone reads and changes only collections its pages list, and sends
//   events. It can't run anything: what an event does is a reaction's job.
// - A file it sends waits on a card for the person. No agent sees it until they
//   put it on a message.

type SavedPhone = Omit<Phone, 'connected'> & { key: string }
type Saved = { on: boolean; id: string; phones: SavedPhone[] }
/** What a phone last got of each collection: document id → what it looked like. */
type Session = { line: Line; phone: SavedPhone; has: Map<string, Map<string, string>> }

const file = () => join(app.getPath('userData'), 'mobile', 'link.json')
const KEY = 'mobile.key'
const MAX_PICTURE = 12 * 1024 * 1024

let getWin: () => BrowserWindow | undefined = () => undefined
let store: Saved = { on: false, id: '', phones: [] }
let error: string | undefined
/** mine's look as connected phones have it. */
let lookSent = ''
const sessions = new Map<Line, Session>()
let asking: { id: string; line: Line; name: string; model: string } | null = null
/** Keys the person just said no to, until when. */
const refused = new Map<string, number>()
/** Events already taken from phones, so one sent again after a dropped line happens once. */
const taken = new Map<string, { ok: boolean; error?: string }>()

const parcels = new Parcels()
/** What the phone sent that the person hasn't dealt with. */
let files: PhoneFile[] = []
const FILES = 30
let rang = 0

const phoneId = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 16)
const allowed = (key: string) => store.phones.some((p) => p.key === key) && isApproved('phone', phoneId(key), hashOf(key))

function load() {
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8'))
    store = { on: !!raw.on, id: String(raw.id ?? ''), phones: Array.isArray(raw.phones) ? raw.phones : [] }
  } catch {
    store = { on: false, id: '', phones: [] }
  }
  if (!store.id) store.id = randomUUID()
}

function save() {
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(`${file()}.tmp`, JSON.stringify(store, null, 1))
  renameSync(`${file()}.tmp`, file())
}

let keys: KeyPair | undefined
function myKey(): KeyPair {
  if (keys) return keys
  const kept = getSecret(KEY)
  if (kept) return (keys = JSON.parse(kept) as KeyPair)
  keys = newKey()
  setSecret(KEY, JSON.stringify(keys))
  return keys
}

export function mobileState(): MobileState {
  const live = new Set([...sessions.values()].map((s) => s.phone.key))
  const port = linkPort()
  return {
    on: store.on,
    name: hostname(),
    addresses: port ? addresses().map((a) => `${a}:${port}`) : [],
    ...(error ? { error } : {}),
    asking: asking ? { id: asking.id, name: asking.name, model: asking.model, code: asking.line.code } : null,
    phones: store.phones.map(({ key, ...p }) => ({ ...p, connected: live.has(key) })),
    files,
    pages: [
      ...allPages().map((p) => ({ name: p.name, title: p.page.title, ...(p.page.icon ? { icon: p.page.icon } : {}) })),
      ...brokenPages().map((b) => ({ name: b.name, title: b.name, error: b.error })),
    ],
    reactions: reactions(),
    recent: recentEvents().slice(0, 20),
  }
}

let telling: NodeJS.Timeout | undefined
export function mobileChanged() {
  // a burst of events is one redraw
  telling ??= setTimeout(() => {
    telling = undefined
    const w = getWin()
    if (w && !w.isDestroyed()) w.webContents.send('mobile:changed', mobileState())
  }, 50)
}

// --- keeping a phone in step --------------------------------------------------------

function lookNow(): Message {
  const { theme } = themeState()
  const pal = (p: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(COLORS).flatMap(([name, token]) => {
        const rgb = parseColor(p[token])
        return rgb ? [[name, toHex(rgb)]] : []
      }),
    )
  const m = /^([\d.]+)(rem|px)$/.exec(theme.radius.trim())
  return {
    t: 'theme',
    light: pal(theme.light),
    dark: pal(theme.dark),
    radius: m ? Math.min(40, Number(m[1]) * (m[2] === 'rem' ? 16 : 1)) : 14,
    mode: nativeTheme.themeSource,
  }
}

const envelope = (p: ReturnType<typeof allPages>[number]) => ({ name: p.name, hash: p.hash, page: p.page, icons: p.icons })

/** What a document looks like, leaving out when it was touched: a sync rewrites that on every one. */
const lookOf = ({ updatedAt: _u, ...d }: Doc) => createHash('sha1').update(JSON.stringify(d)).digest('base64')
const revOf = (looks: Map<string, string>) =>
  createHash('sha1')
    .update(JSON.stringify([...looks].sort(([a], [b]) => (a < b ? -1 : 1))))
    .digest('hex')

function readDocs(collection: string) {
  const docs = dataCall(app.getPath('userData'), 'list', [collection]) as Doc[]
  return { docs, looks: new Map(docs.map((d) => [d.id, lookOf(d)])) }
}

/** Send what changed in a collection since this phone last heard, or all of it the first time. */
function sendData(s: Session, collection: string, now: ReturnType<typeof readDocs>, phoneRev?: string) {
  const was = s.has.get(collection)
  s.has.set(collection, now.looks)
  const rev = revOf(now.looks)
  if (!was) {
    if (phoneRev !== rev) s.line.send({ t: 'data', collection, rev, all: now.docs })
    return
  }
  const set = now.docs.filter((d) => was.get(d.id) !== now.looks.get(d.id))
  const gone = [...was.keys()].filter((id) => !now.looks.has(id))
  if (set.length || gone.length) s.line.send({ t: 'data', collection, rev, set, gone })
}

/** A collection changed on disk (the data folder's watcher, in main/index.ts). */
export function mobileDataChanged(collection: string) {
  if (!sessions.size || !pageData().has(collection)) return
  const now = readDocs(collection)
  for (const s of sessions.values()) sendData(s, collection, now)
}

/** Bring a phone that just connected up to now, sending only what it hasn't got. */
function catchUp(s: Session, m: Message) {
  const pages = (m.pages ?? {}) as Record<string, string>
  const revs = (m.data ?? {}) as Record<string, string>
  const all = allPages()
  const look = lookNow()
  lookSent = JSON.stringify(look)
  s.line.send(look)
  // data first, so a page never shows before what it's about
  s.has.clear()
  for (const c of pageData()) sendData(s, c, readDocs(c), revs[c])
  s.line.send({
    t: 'pages',
    set: all.filter((p) => pages[p.name] !== p.hash).map(envelope),
    names: all.map((p) => p.name),
  })
  s.line.send({ t: 'ready' })
}

function pagesChanged(changed: string[]) {
  const all = allPages()
  const wanted = pageData()
  for (const s of sessions.values()) {
    for (const c of wanted) if (!s.has.has(c)) sendData(s, c, readDocs(c))
    for (const c of [...s.has.keys()]) if (!wanted.has(c)) s.has.delete(c)
    s.line.send({ t: 'pages', set: all.filter((p) => changed.includes(p.name)).map(envelope), names: all.map((p) => p.name) })
  }
  mobileChanged()
}

/** Open a page on every connected phone. Returns how many. */
export function openOnPhone(name: string) {
  if (!hasPage(name)) throw new Error(`There’s no phone page called ${name}.`)
  for (const s of sessions.values()) s.line.send({ t: 'open', page: name })
  return sessions.size
}

// --- what a phone says -----------------------------------------------------------------

function takeEvent(s: Session, m: Message) {
  const id = String(m.id ?? '').slice(0, 60)
  const ack = (r: { ok: boolean; error?: string }) => s.line.send({ t: 'ack', id, ...r })
  const key = `${s.phone.id}:${id}`
  const before = taken.get(key)
  if (before) return ack(before)
  let r: { ok: boolean; error?: string } = { ok: true }
  const keep = () => {
    taken.set(key, r)
    if (taken.size > 2000) taken.delete(taken.keys().next().value!)
  }
  try {
    if (m.t === 'event') {
      // remembered before it's acted on, so nothing can set it off twice
      keep()
      sendEvent(m.name, m.data, { kind: 'phone', id: s.phone.id, name: s.phone.name }, { id: `${s.phone.id}.${id}` })
    } else {
      const c = String(m.collection)
      const op = String(m.op)
      if (!pageData().has(c)) throw new Error(`No page lists the ${c} collection.`)
      if (op !== 'put' && op !== 'patch' && op !== 'remove') throw new Error(`A phone can’t ${op} data.`)
      dataCall(app.getPath('userData'), op, op === 'put' ? [c, m.doc] : op === 'patch' ? [c, m.doc_id, m.fields] : [c, m.doc_id])
    }
  } catch (err) {
    r = { ok: false, error: (err as Error).message }
  }
  keep()
  ack(r)
  // the phone showed the change before asking; put it right if it didn't happen
  if (!r.ok && m.t === 'change' && pageData().has(String(m.collection))) {
    const c = String(m.collection)
    const now = readDocs(c)
    s.has.set(c, now.looks)
    s.line.send({ t: 'data', collection: c, rev: revOf(now.looks), all: now.docs })
  }
}

/** A picture one of the pages' collections keeps (data-files.ts), and nothing else on this computer. */
function sendPicture(s: Session, src: string) {
  const [, root, collection = '', name = ''] = src.split('/')
  const no = (why: string) => s.line.send({ t: 'file', src, error: why })
  const type = FILE_TYPES[extname(name).slice(1)] ?? ''
  if (root !== '_files' || !pageData().has(collection) || !type.startsWith('image/')) return no('Not a picture a page can show.')
  const at = filePath(app.getPath('userData'), collection, name)
  if (!at) return no('It’s gone.')
  if (statSync(at).size > MAX_PICTURE) return no('Too big for the phone.')
  s.line.send({ t: 'file', src, type, bytes: readFileSync(at).toString('base64') })
}

/** A piece of a file the person shared from their phone. */
function takeFile(s: Session, m: Message) {
  if (files.length >= FILES) return s.line.send({ t: 'sent', id: m.id, have: 0, error: 'There’s a lot from your phone waiting already. Deal with that on the computer first.' })
  const { file, ...answer } = parcels.take(s.phone.id, m)
  if (file) {
    try {
      files = [...files, { id: randomUUID(), from: s.phone.name, file: keepBytes(file.name || 'file', file.bytes) }]
    } catch (err) {
      console.error('Keeping a file from the phone failed:', err)
      return s.line.send({ t: 'sent', id: answer.id, have: 0, error: 'The computer couldn’t keep it.' })
    }
    ring(s.phone.name)
    mobileChanged()
  }
  s.line.send({ t: 'sent', ...answer })
}

/** Say something came, when mine isn't what they're looking at. Several at once are one. */
function ring(from: string) {
  const w = getWin()
  const last = rang
  rang = Date.now()
  if (!w || w.isDestroyed() || w.isFocused() || rang - last < 5_000) return
  w.flashFrame(true)
  try {
    const n = new Notification({ title: `From ${from}`, body: 'Add it to your message, or save it to this computer.' })
    n.on('click', () => {
      if (w.isDestroyed()) return
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
    })
    n.show()
  } catch {
    /* notifications aren't available here */
  }
}

/** Copy to Downloads, never over something that's there. */
function saveFiles(ids: string[]) {
  const to = (name: string) => join(app.getPath('downloads'), name)
  return files
    .filter((f) => ids.includes(f.id))
    .map(({ id, file }) => {
      const { name, ext } = parse(file.name)
      for (let n = 1; ; n++) {
        const path = to(n === 1 ? file.name : `${name} (${n})${ext}`)
        try {
          copyFileSync(file.path, path, constants.COPYFILE_EXCL)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'EEXIST' && n < 1000) continue
          throw err
        }
        clearFiles([id], true)
        return path
      }
    })
}

function clearFiles(ids: string[], discard: boolean) {
  if (discard) for (const f of files) if (ids.includes(f.id)) dropBytes(f.file.path)
  files = files.filter((f) => !ids.includes(f.id))
  mobileChanged()
}

function take(line: Line, m: Message) {
  const s = sessions.get(line)
  if (!s) return
  if (m.t === 'have') catchUp(s, m)
  else if (m.t === 'event' || m.t === 'change') takeEvent(s, m)
  else if (m.t === 'file') sendPicture(s, String(m.src))
  else if (m.t === 'send') takeFile(s, m)
  else if (m.t === 'leave') forgetPhone(s.phone.id)
}

// --- letting phones in ------------------------------------------------------------------

const clean = (v: unknown, or: string) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 60) : '') || or

function begin(line: Line, phone: SavedPhone) {
  // a phone that came back before its old line was missed
  for (const [l, s] of sessions)
    if (s.phone.key === phone.key) {
      sessions.delete(l)
      l.close()
    }
  phone.lastSeen = Date.now()
  sessions.set(line, { line, phone, has: new Map() })
  save()
  line.send({ t: 'welcome', computer: { id: store.id, name: hostname() }, app: MOBILE_VERSION })
  mobileChanged()
}

function hello(line: Line, m: Message) {
  const name = clean(m.name, 'A phone')
  const model = clean(m.model, '')
  const phone = store.phones.find((p) => p.key === line.key)
  if (phone && allowed(line.key)) {
    Object.assign(phone, { name, model })
    return begin(line, phone)
  }
  if ((refused.get(line.key) ?? 0) > Date.now()) return line.close({ t: 'no', why: 'The person at the computer said no. Wait a minute to ask again.' })
  // the same phone asking again takes its own place; anyone else waits their turn
  if (asking && asking.line.key !== line.key) return line.close({ t: 'no', why: 'Another phone is asking right now. Try again in a moment.' })
  const was = asking
  asking = { id: randomUUID(), line, name, model }
  was?.line.close()
  line.send({ t: 'wait' })
  const w = getWin()
  if (w && !w.isDestroyed() && !w.isFocused()) w.flashFrame(true)
  mobileChanged()
}

/** Only ever from the window: the person clicking Connect or Not now on the card, for the request it showed. */
function decide(id: string, yes: boolean) {
  if (!asking || asking.id !== id) return false
  const { line, name, model } = asking
  asking = null
  getWin()?.flashFrame(false)
  if (!yes) {
    refused.set(line.key, Date.now() + 60_000)
    line.close({ t: 'no', why: 'The person at the computer said no.' })
    mobileChanged()
    return true
  }
  const pid = phoneId(line.key)
  const phone: SavedPhone = { id: pid, key: line.key, name, model, pairedAt: Date.now(), lastSeen: Date.now() }
  store.phones = [...store.phones.filter((p) => p.key !== line.key), phone]
  approve('phone', pid, hashOf(line.key))
  begin(line, phone)
  return true
}

/** Always safe: it can't come back without the person letting it in again. */
export function forgetPhone(id: string) {
  const p = store.phones.find((x) => x.id === id)
  if (!p) return false
  store.phones = store.phones.filter((x) => x.id !== id)
  forget('phone', id)
  save()
  for (const [l, s] of sessions)
    if (s.phone.id === id) {
      sessions.delete(l)
      l.close({ t: 'forgotten' })
    }
  mobileChanged()
  return true
}

async function start() {
  try {
    await openLink({
      me: () => ({ key: myKey(), id: store.id, name: hostname(), version: MOBILE_VERSION }),
      port: MOBILE_PORT,
      allowed: (line) => sessions.has(line),
      onHello: hello,
      onMessage: take,
      onClose: (line) => {
        if (asking?.line === line) asking = null
        const s = sessions.get(line)
        if (s) {
          s.phone.lastSeen = Date.now()
          parcels.drop(s.phone.id)
          sessions.delete(line)
          save()
        }
        mobileChanged()
      },
    })
    error = undefined
  } catch (err) {
    error = `Phones can’t reach mine: ${(err as Error).message}`
  }
  mobileChanged()
}

async function turn(on: boolean) {
  store.on = on
  save()
  if (on) await start()
  else {
    closeLink()
    asking = null
    sessions.clear()
    mobileChanged()
  }
  return mobileState()
}

// --- wiring ---------------------------------------------------------------------------------

/** How a reaction went, for the page that set it off. */
export function tellPhone(ev: BusEvent, data: Record<string, unknown>) {
  if (ev.from.kind !== 'phone') return
  for (const s of sessions.values()) if (s.phone.id === ev.from.id) s.line.send({ t: 'event', name: `${ev.name}.done`, data })
}

export function wireMobile(win: () => BrowserWindow | undefined) {
  getWin = win
  load()
  loadPages()
  if (store.on) void start()

  listenToBus((ev) => {
    mobileChanged()
    if (!sessions.size || !allPages().some((p) => Object.keys(p.page.on ?? {}).some((k) => eventFits(k, ev.name)))) return
    for (const s of sessions.values()) if (!(ev.from.kind === 'phone' && ev.from.id === s.phone.id)) s.line.send({ t: 'event', name: ev.name, data: ev.data })
  })
  nativeTheme.on('updated', () => lookChanged())

  const h = (name: string, fn: (...a: any[]) => unknown) =>
    ipcMain.handle(`mobile:${name}`, async (_e, ...args) => {
      try {
        return { ok: true, value: await fn(...args) }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    })
  ipcMain.handle('mobile:state', () => mobileState())
  // these three are only ever the person's click
  h('turn', (on: boolean) => turn(on === true))
  h('decide', (id: string, yes: boolean) => decide(String(id), yes === true))
  h('approve-reaction', (id: string, steps: string[]) => approveReaction(String(id), steps))
  h('forget', (id: string) => forgetPhone(String(id)))
  h('open', (name: string) => openOnPhone(String(name)))
  h('remove-page', (name: string) => dropPage(String(name)))
  h('save-files', (ids: string[]) => saveFiles(ids.map(String)))
  h('clear-files', (ids: string[], discard: boolean) => clearFiles(ids.map(String), discard === true))
  h('remove-reaction', (id: string) => removeReaction(String(id)))
}

/** mine's theme, or light and dark, changed: the phone wears it too. */
export function lookChanged() {
  if (!sessions.size) return
  const look = lookNow()
  const now = JSON.stringify(look)
  if (now === lookSent) return
  lookSent = now
  for (const s of sessions.values()) s.line.send(look)
}

function dropPage(name: string) {
  const had = removePage(name)
  if (had) pagesChanged([])
  return had
}

export function stopMobile() {
  closeLink()
}

/** What mine's MCP server (run by the agent) can ask for, over the pipe. */
export function mobilePipe(screenOf: (req: Record<string, any>) => string | null) {
  return {
    mobile: () => {
      // what the phone sent is the person's until they give it to an agent
      const { files: _theirs, ...s } = mobileState()
      return { ...s, asking: !!s.asking, pages: s.pages.map((p) => ({ ...p, page: allPages().find((x) => x.name === p.name)?.page })) }
    },
    savePage: (req: Record<string, any>) => {
      const name = String(req.name ?? '')
      const { fresh } = savePage(name, req.page as MobilePage)
      pagesChanged([name])
      const shown = req.show === false || (!fresh && req.show !== true) ? 0 : openOnPhone(name)
      return { fresh, shown, connected: sessions.size, on: store.on, paired: store.phones.length }
    },
    removePage: (req: Record<string, any>) => dropPage(String(req.name ?? '')),
    saveReaction: (req: Record<string, any>) => saveReaction(req.reaction ?? {}, screenOf(req)),
    removeReaction: (req: Record<string, any>) => removeReaction(String(req.id ?? '')),
    emitEvent: (req: Record<string, any>) => {
      const ev = sendEvent(req.event, req.data, { kind: 'agent' })
      const heard = reactions().filter((r) => eventFits(r.on, ev.name))
      return { id: ev.id, phones: sessions.size, reactions: heard.map((r) => r.id), waiting: heard.filter((r) => r.needsOk).map((r) => r.id) }
    },
  }
}
