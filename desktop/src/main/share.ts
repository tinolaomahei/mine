import { randomBytes } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { app, clipboard, ipcMain, shell, type BrowserWindow } from 'electron'
import { isShareEvery, SHARE_EVERY, type ShareAuto, type ShareEvery, type SharedScreen, type SharePlan, type SharePushed, type ShareState } from '@shared/share'
import { deleteSecrets, getSecret, setSecret } from './secrets'
import { loadScreens } from './screens'
import { snapshot, type Snapshot } from './share-snapshot'

type Paired = { url: string; name: string; device: string; token: string }
type Pairing = { url: string; name: string; code: string; stop: boolean }
type Prepared = { snap: Snapshot; at: number; busy: boolean }
/** What mine keeps about a self-updating screen: the public part, plus what it last pushed. */
type AutoEntry = ShareAuto & { content?: string }

const KEY = 'share'
const PAIR_MS = 10 * 60_000
const POLL_MS = 2000
const PLAN_MS = 15 * 60_000
const ASK_AT_ONCE = 1000
const UPLOADS_AT_ONCE = 4

let pairing: Pairing | null = null
let lastError: string | undefined
let screens: SharedScreen[] = []
let getWin: () => BrowserWindow | undefined = () => undefined
const prepared = new Map<string, Prepared>()

// --- screens that update themselves ----------------------------------------------------------
// Kept here in the main process, in its own file, so only the window's click turns one on: no
// screen edit, command or agent tool can. Only a screen that's already shared updates, and every
// update goes through the same leak check as a click; anything it stops is skipped and noted.

const AUTO_TICK_MS = 60_000
const autoFile = () => join(app.getPath('userData'), 'share-auto.json')
const SCREEN_ID = /^[A-Za-z0-9_-]{1,64}$/
let auto: Record<string, AutoEntry> = {}
let ticking = false

function loadAuto() {
  auto = {}
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(autoFile(), 'utf8'))
  } catch {
    return
  }
  if (!raw || typeof raw !== 'object') return
  for (const [id, v] of Object.entries(raw as Record<string, Record<string, unknown>>)) {
    if (!SCREEN_ID.test(id) || !v || !isShareEvery(v.every)) continue
    auto[id] = {
      every: v.every,
      ...(typeof v.checked === 'number' ? { checked: v.checked } : {}),
      ...(typeof v.pushed === 'number' ? { pushed: v.pushed } : {}),
      ...(typeof v.error === 'string' ? { error: v.error.slice(0, 300) } : {}),
      ...(typeof v.content === 'string' && /^[0-9a-f]{64}$/.test(v.content) ? { content: v.content } : {}),
    }
  }
}

function saveAuto() {
  const tmp = `${autoFile()}.tmp`
  writeFileSync(tmp, JSON.stringify(auto, null, 2))
  renameSync(tmp, autoFile())
}

function publicAuto(): Record<string, ShareAuto> {
  const out: Record<string, ShareAuto> = {}
  for (const [id, { content: _content, ...a }] of Object.entries(auto)) out[id] = a
  return out
}

function paired(): Paired | null {
  const s = getSecret(KEY)
  if (!s) return null
  try {
    return JSON.parse(s) as Paired
  } catch {
    return null
  }
}

export function shareState(): ShareState {
  const p = paired()
  return {
    paired: p ? { name: p.name, url: p.url, host: new URL(p.url).host } : null,
    pairing: pairing ? { name: pairing.name, url: pairing.url, code: pairing.code.slice(0, 6) } : null,
    screens: p ? screens : [],
    auto: p ? publicAuto() : {},
    ...(lastError ? { error: lastError } : {}),
  }
}

const broadcast = () => getWin()?.webContents.send('share:changed', shareState())

function origin(input: string) {
  let v = input.trim()
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`
  const u = new URL(v)
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !local) throw new Error('A share’s address needs to start with https://.')
  return u.origin
}

async function discover(url: string): Promise<{ name: string; pair: string }> {
  let r: Response
  try {
    r = await fetch(`${url}/.well-known/mine-share`, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new Error(`mine couldn’t reach ${new URL(url).host}.`)
  }
  const j = (await r.json().catch(() => null)) as { mineShare?: number; name?: string; pair?: string } | null
  if (!r.ok || j?.mineShare !== 1 || typeof j.pair !== 'string') throw new Error(`${new URL(url).host} isn’t a mine share, or speaks a version mine doesn’t know.`)
  return { name: String(j.name || new URL(url).host).slice(0, 80), pair: j.pair }
}

async function startPairing(input: string) {
  if (pairing) pairing.stop = true
  lastError = undefined
  const url = origin(input)
  const meta = await discover(url)
  const page = new URL(meta.pair, url)
  if (page.origin !== url) throw new Error('That share’s pairing page is somewhere else. mine won’t follow it.')
  const p: Pairing = { url, name: meta.name, code: randomBytes(32).toString('base64url'), stop: false }
  pairing = p
  broadcast()
  page.searchParams.set('code', p.code)
  page.searchParams.set('name', hostname())
  await shell.openExternal(page.href)
  void waitForApproval(p)
}

async function claimOnce(p: Pairing): Promise<'wait' | 'done'> {
  const r = await fetch(`${p.url}/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: p.code }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (r.status === 202) return 'wait'
  const j = (await r.json().catch(() => ({}))) as { device?: string; token?: string; error?: string }
  if (!r.ok || !j.device || !j.token) throw new Error(j.error ?? `The share answered ${r.status}.`)
  setSecret(KEY, JSON.stringify({ url: p.url, name: p.name, device: j.device, token: j.token } satisfies Paired))
  return 'done'
}

const retryable = (err: unknown) => (err as Error).name === 'TimeoutError' || (err as Error).name === 'TypeError'

async function waitForApproval(p: Pairing) {
  const until = Date.now() + PAIR_MS
  while (!p.stop && Date.now() < until) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    if (p.stop) return
    try {
      if ((await claimOnce(p)) === 'wait') continue
      pairing = null
      broadcast()
      void refreshScreens()
      return
    } catch (err) {
      if (retryable(err)) continue
      lastError = (err as Error).message
      break
    }
  }
  if (!p.stop && !lastError) lastError = 'Pairing took too long. Try again.'
  if (pairing === p) pairing = null
  broadcast()
}

function forgetShare() {
  if (pairing) pairing.stop = true
  pairing = null
  lastError = undefined
  screens = []
  prepared.clear()
  auto = {}
  saveAuto()
  deleteSecrets(KEY)
  broadcast()
}

async function shareFetch(path: string, init: RequestInit & { timeout?: number } = {}) {
  const p = paired()
  if (!p) throw new Error('mine isn’t paired with a share. Pair one in Settings, Sharing.')
  const { timeout = 30_000, ...rest } = init
  return fetch(`${p.url}${path}`, {
    ...rest,
    headers: { ...(rest.headers as Record<string, string>), authorization: `Bearer ${p.token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
}

async function answer<T>(r: Response): Promise<T> {
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (r.ok) return j
  if (r.status === 401) throw new Error('Your share no longer knows this computer. Pair it again in Settings, Sharing.')
  throw new Error(j.error ?? `Your share answered ${r.status}.`)
}

const postJson = (path: string, method: string, body?: unknown) =>
  shareFetch(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

const screenPath = (id: string) => `/screens/${encodeURIComponent(id)}`

async function fetchScreens() {
  const j = await answer<{ screens?: SharedScreen[] }>(await shareFetch('/screens'))
  screens = Array.isArray(j.screens) ? j.screens : []
  return screens
}

export async function refreshScreens() {
  if (!paired()) return []
  try {
    await fetchScreens()
  } catch (err) {
    lastError = (err as Error).message
  }
  broadcast()
  return screens
}

function sweepPrepared() {
  for (const [id, p] of prepared) if (Date.now() - p.at > PLAN_MS) prepared.delete(id)
}

function prepareShare(screenId: string): SharePlan {
  const p = paired()
  if (!p) throw new Error('mine isn’t paired with a share. Pair one in Settings, Sharing.')
  const screen = loadScreens().find((s) => s.id === screenId)
  if (!screen) throw new Error('There’s no screen like that.')
  if (!screen.items.length) throw new Error(`${screen.name} has no widgets on it yet.`)
  sweepPrepared()
  const snap = snapshot(screen)
  const id = randomBytes(16).toString('base64url')
  prepared.set(id, { snap, at: Date.now(), busy: false })
  const live = screens.find((s) => s.screen === screen.id && s.on)
  return { ...snap.plan, id, host: new URL(p.url).host, ...(live ? { link: live.url } : {}) }
}

async function askMissing(hashes: string[]) {
  const out: string[] = []
  for (let i = 0; i < hashes.length; i += ASK_AT_ONCE) {
    const j = await answer<{ missing?: string[] }>(await postJson('/blobs/missing', 'POST', { hashes: hashes.slice(i, i + ASK_AT_ONCE) }))
    out.push(...(j.missing ?? []))
  }
  return out
}

async function uploadOne(snap: Snapshot, hex: string) {
  const blob = snap.blobs.get(hex)
  if (!blob) throw new Error('The share asked for a file mine didn’t offer.')
  const r = await shareFetch(`/blobs/${hex}`, { method: 'PUT', headers: { 'content-type': blob.type }, body: new Uint8Array(blob.bytes), timeout: 120_000 })
  await answer(r)
  return blob.bytes.length
}

async function upload(snap: Snapshot, hexes: string[]) {
  let bytes = 0
  const queue = [...hexes]
  const worker = async () => {
    for (let hex = queue.shift(); hex; hex = queue.shift()) {
      const sent = await uploadOne(snap, hex)
      bytes += sent
    }
  }
  await Promise.all(Array.from({ length: Math.min(UPLOADS_AT_ONCE, queue.length) }, worker))
  return bytes
}

async function publish(snap: Snapshot) {
  const body = { name: snap.plan.name, manifest: snap.manifest }
  return answer<{ share: string; url: string; version: number }>(await postJson(screenPath(snap.plan.screen), 'PUT', body))
}

/** Uploads what the share hasn't got, then points the screen's link at the new version. */
async function pushSnap(snap: Snapshot): Promise<SharePushed> {
  const all = [...snap.blobs.keys()].filter((h) => h !== snap.manifest)
  const missing = await askMissing([...all, snap.manifest])
  const files = await upload(snap, missing.filter((h) => h !== snap.manifest))
  const uploadedBytes = files + (missing.includes(snap.manifest) ? await upload(snap, [snap.manifest]) : 0)
  const done = await publish(snap)
  const a = auto[snap.plan.screen]
  if (a) {
    Object.assign(a, { content: snap.content, pushed: Date.now(), checked: Date.now() })
    delete a.error
    saveAuto()
  }
  return { url: done.url, version: done.version, uploaded: missing.length, uploadedBytes, files: snap.blobs.size }
}

async function pushShare(planId: string): Promise<SharePushed> {
  const p = prepared.get(planId)
  if (!p || Date.now() - p.at > PLAN_MS) throw new Error('That check is out of date. Share the screen again to see what’s going up.')
  if (p.snap.plan.stop.length) throw new Error(p.snap.plan.stop[0])
  if (p.busy) throw new Error('That screen is already going up.')
  p.busy = true
  try {
    const done = await pushSnap(p.snap)
    prepared.delete(planId)
    void refreshScreens()
    return done
  } finally {
    p.busy = false
  }
}

/** Turns a shared screen's own updates on or off. On is only ever the window's click. */
function setAuto(screenId: string, every: ShareEvery | null) {
  if (every === null) {
    if (!auto[screenId]) return
    delete auto[screenId]
  } else {
    if (!isShareEvery(every)) throw new Error('mine doesn’t know that interval.')
    sharedFor(screenId)
    // a new interval looks again on the next tick; the last push is kept, so nothing goes up twice
    const was = auto[screenId]
    auto[screenId] = { every, ...(was?.content ? { content: was.content } : {}), ...(was?.pushed ? { pushed: was.pushed } : {}) }
  }
  saveAuto()
  broadcast()
  if (every) void autoTick()
}

/** One self-updating screen: build it, and push it only when it changed and the check passes. */
async function autoOne(id: string, a: AutoEntry) {
  const screen = loadScreens().find((s) => s.id === id)
  if (!screen) {
    delete auto[id]
    return
  }
  a.checked = Date.now()
  delete a.error
  if (!screen.items.length) {
    a.error = `${screen.name} has no widgets on it, so it wasn’t updated.`
    return
  }
  try {
    const snap = snapshot(screen)
    if (snap.plan.stop.length) a.error = `Not updated: ${snap.plan.stop[0]}`
    else if (snap.content !== a.content) await pushSnap(snap)
  } catch (err) {
    a.error = `Not updated: ${(err as Error).message}`
  }
}

async function autoTick() {
  if (ticking || !paired()) return
  const due = Object.entries(auto).filter(([, a]) => !a.checked || Date.now() - a.checked >= SHARE_EVERY[a.every].ms)
  if (!due.length) return
  ticking = true
  try {
    try {
      await fetchScreens()
    } catch (err) {
      for (const [, a] of due) a.error = `Not updated: ${(err as Error).message}`
      return
    }
    for (const [id, a] of due) {
      // the link was turned off, here or on the share's own page: nothing left to update
      if (!screens.some((s) => s.screen === id && s.on)) delete auto[id]
      else await autoOne(id, a)
    }
  } finally {
    ticking = false
    saveAuto()
    broadcast()
  }
}

function sharedFor(screenId: string) {
  const s = screens.find((x) => x.screen === screenId && x.on)
  if (!s) throw new Error('That screen isn’t shared.')
  return s
}

async function stopSharing(screenId: string) {
  sharedFor(screenId)
  await answer(await shareFetch(screenPath(screenId), { method: 'DELETE' }))
  if (auto[screenId]) {
    delete auto[screenId]
    saveAuto()
  }
  await refreshScreens()
}

async function newLink(screenId: string) {
  sharedFor(screenId)
  const j = await answer<{ url: string }>(await postJson(`${screenPath(screenId)}/relink`, 'POST'))
  await refreshScreens()
  clipboard.writeText(j.url)
  return j.url
}

function copyLink(screenId: string) {
  const s = sharedFor(screenId)
  clipboard.writeText(s.url)
  return s.url
}

async function wrap(fn: () => unknown) {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

async function pairFromWindow(url: string) {
  try {
    await startPairing(url)
  } catch (err) {
    pairing = null
    lastError = (err as Error).message
    broadcast()
    throw err
  }
}

function cancelPairing() {
  if (pairing) pairing.stop = true
  pairing = null
  broadcast()
}

export function wireShare(win: () => BrowserWindow | undefined) {
  getWin = win
  ipcMain.handle('share:state', () => shareState())
  ipcMain.handle('share:refresh', () => wrap(() => refreshScreens()))
  ipcMain.handle('share:pair', (_e, url: string) => wrap(() => pairFromWindow(String(url))))
  ipcMain.handle('share:cancel', () => wrap(() => cancelPairing()))
  ipcMain.handle('share:forget', () => wrap(() => forgetShare()))
  ipcMain.handle('share:prepare', (_e, screen: string) => wrap(() => prepareShare(String(screen))))
  ipcMain.handle('share:push', (_e, plan: string) => wrap(() => pushShare(String(plan))))
  ipcMain.handle('share:drop', (_e, plan: string) => void prepared.delete(String(plan)))
  ipcMain.handle('share:stop', (_e, screen: string) => wrap(() => stopSharing(String(screen))))
  ipcMain.handle('share:relink', (_e, screen: string) => wrap(() => newLink(String(screen))))
  ipcMain.handle('share:copy', (_e, screen: string) => wrap(() => copyLink(String(screen))))
  ipcMain.handle('share:auto', (_e, screen: string, every: unknown) => wrap(() => setAuto(String(screen), every === null ? null : (every as ShareEvery))))
  loadAuto()
  void refreshScreens()
  setInterval(() => void autoTick(), AUTO_TICK_MS)
}
