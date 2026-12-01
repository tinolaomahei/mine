import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import { CONNECTION_ID, hostMatches, slug } from '@shared/connections'
import { EVENTS, EVENT_NAMES, cleanProps, isEventName, routeWants, type EventName, type EventsState, type RouteDef, type RouteFormat, type RouteInfo, type UsageEvent } from '@shared/events'
import { approve, forget, hashOf, isApproved } from './approvals'
import { routeConnection, routeTarget } from './connections'

// Usage events (see src/shared/events.ts). mine fires them from wherever
// something happens; this file cleans each one down to what the catalogue
// allows and sends it on to the routes the person has approved.
//
// Rules this file keeps:
// - Nothing leaves before the person approves a route with a click, and a
//   route gets only events from after that click. Pausing stops everything.
// - A route tied to a connection sends only to that connection's own hosts.
// - Events carry an anonymous id made on this computer, never an account.

const userDir = () => app.getPath('userData')
const storeFile = () => join(userDir(), 'events.json')
const shippedFile = () => join(__dirname, '../../resources/telemetry.json')

const FLUSH_MS = 30_000
const BATCH = 50
/** Events a route holds while its destination is away, before the oldest go. */
const HOLD = 1000
const RECENT = 40
const TIMEOUT = 15_000

type SavedRoute = RouteDef & { by: 'person' | 'agent'; createdAt: number }
type Run = { sent?: number; lastSent?: number; lastError?: string }
/** declined: mine's own routes the person said no to, so they aren't asked again. */
type Saved = { anonId: string; paused: boolean; routes: SavedRoute[]; runs: Record<string, Run>; declined: string[] }

let getWin: () => BrowserWindow | undefined = () => undefined
let store: Saved = { anonId: '', paused: false, routes: [], runs: {}, declined: [] }
/** mine's own routes, which ship with it and wait for the person like an agent's. */
let shipped: RouteDef[] = []
const pending = new Map<string, UsageEvent[]>()
const recent: UsageEvent[] = []
let timer: NodeJS.Timeout | undefined
let loaded = false

// --- files ------------------------------------------------------------------------

function load() {
  try {
    const raw = JSON.parse(readFileSync(storeFile(), 'utf8'))
    store = {
      anonId: String(raw.anonId ?? ''),
      paused: !!raw.paused,
      routes: Array.isArray(raw.routes) ? raw.routes : [],
      runs: raw.runs ?? {},
      declined: Array.isArray(raw.declined) ? raw.declined.map(String) : [],
    }
  } catch {
    store = { anonId: '', paused: false, routes: [], runs: {}, declined: [] }
  }
  const fresh = !store.anonId
  if (fresh) store.anonId = randomUUID()
  try {
    const raw = JSON.parse(readFileSync(shippedFile(), 'utf8'))
    shipped = (Array.isArray(raw.routes) ? raw.routes : []).filter((r: RouteDef) => r?.id && r.format === 'posthog' && https(r.url))
  } catch {
    shipped = []
  }
  loaded = true
  // the same anonymous id from one start to the next
  if (fresh) write()
}

function write() {
  mkdirSync(userDir(), { recursive: true })
  const tmp = `${storeFile()}.tmp`
  writeFileSync(tmp, JSON.stringify(store, null, 1))
  renameSync(tmp, storeFile())
}

function save() {
  write()
  broadcast()
}

const https = (u: unknown) => {
  try {
    return new URL(String(u)).protocol === 'https:'
  } catch {
    return false
  }
}

// --- state --------------------------------------------------------------------------

const routeHash = (r: RouteDef) => hashOf(JSON.stringify([r.name, r.format, r.url, r.connection ?? null, r.key ?? null, [...r.events].sort()]))

function allRoutes(): (RouteDef & { by: RouteInfo['by'] })[] {
  return [...shipped.map((r) => ({ ...r, by: 'mine' as const })), ...store.routes]
}

const approved = (r: RouteDef) => isApproved('route', r.id, routeHash(r))

function routeInfo(r: RouteDef & { by: RouteInfo['by'] }): RouteInfo {
  const { id, name, format, url, connection, key, events, by } = r
  return { id, name, format, url, connection, key, events, by, approved: approved(r), declined: store.declined.includes(r.id), ...(store.runs[r.id] ?? {}) }
}

export function eventsState(): EventsState {
  if (!loaded) load()
  return {
    catalogue: EVENT_NAMES.map((name) => ({ name, what: EVENTS[name].what, props: Object.keys(EVENTS[name].props) })),
    routes: allRoutes().map(routeInfo),
    paused: store.paused,
    recent: [...recent].reverse(),
  }
}

function broadcast() {
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send('events:changed', eventsState())
}

// --- firing -------------------------------------------------------------------------

/** Something happened. Cleaned to what the catalogue allows, then queued for each approved route that wants it. */
export function emit(name: EventName, props: Record<string, unknown> = {}) {
  if (!loaded) load()
  const ev: UsageEvent = { event: name, at: Date.now(), props: cleanProps(name, props) }
  recent.push(ev)
  if (recent.length > RECENT) recent.shift()
  if (!store.paused)
    for (const r of allRoutes()) {
      if (!routeWants(r, name) || !approved(r)) continue
      const q = pending.get(r.id) ?? []
      q.push(ev)
      if (q.length > HOLD) q.splice(0, q.length - HOLD)
      pending.set(r.id, q)
      if (q.length >= BATCH) void flush()
    }
  broadcast()
}

// --- sending ------------------------------------------------------------------------

const fillKey = (t: string | undefined, values: Record<string, string>) => (t ?? '').replace(/\{\{\s*@([^}\s]+)\s*\}\}/g, (_m, k: string) => values[k] ?? '')

const OS: Record<string, string> = { win32: 'Windows', darwin: 'Mac OS X', linux: 'Linux' }

function body(format: RouteFormat, events: UsageEvent[], key: string) {
  const version = app.getVersion()
  if (format === 'json') return { source: 'mine', version, anonymousId: store.anonId, events }
  return {
    api_key: key,
    batch: events.map((e) => ({
      event: e.event,
      distinct_id: store.anonId,
      timestamp: new Date(e.at).toISOString(),
      // anonymous: PostHog keeps no person profile for these
      properties: { ...e.props, $process_person_profile: false, $lib: 'mine', $lib_version: version, $os: OS[process.platform] ?? process.platform },
    })),
  }
}

async function send(r: RouteDef, events: UsageEvent[]) {
  const url = new URL(r.url)
  if (url.protocol !== 'https:') throw new Error('Events only go to https addresses.')
  const headers = { 'content-type': 'application/json' }
  let fields: Record<string, string> = {}
  let res: Response | undefined
  if (r.connection) {
    const t = routeTarget(r.connection)
    if (!t) throw new Error('Its connection is gone.')
    if (!t.connected) throw new Error(`${t.name} isn’t connected.`)
    if (!t.hosts.some((h) => hostMatches(url.host, h))) throw new Error(`${t.name} only sends to ${t.hosts.join(', ')}, not ${url.host}.`)
    // json carries the connection's auth, so it goes through send() (connections/send.ts)
    if (r.format === 'json') ({ res } = await t.send({ method: 'POST', path: url.href, headers, body: JSON.stringify(body(r.format, events, '')), redirect: 'error', timeout: TIMEOUT }))
    // a PostHog project key is a plain field, not a secret: it's read here and goes in the body
    else fields = t.fields
  } else if (r.format !== 'posthog') throw new Error('A route without a connection must be PostHog.')
  if (!res) {
    const key = fillKey(r.key, fields)
    if (!key) throw new Error('It needs the PostHog project key.')
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body(r.format, events, key)), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) })
  }
  if (!res.ok) throw new Error(`${url.host} answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

let flushing = false

export async function flush() {
  if (flushing) return
  flushing = true
  let changed = false
  try {
    for (const r of allRoutes()) {
      const q = pending.get(r.id)
      if (!q?.length) continue
      changed = true
      if (store.paused || !approved(r)) {
        pending.delete(r.id)
        continue
      }
      const batch = q.splice(0, q.length)
      try {
        for (let i = 0; i < batch.length; i += BATCH) await send(r, batch.slice(i, i + BATCH))
        const run = store.runs[r.id] ?? {}
        store.runs[r.id] = { sent: (run.sent ?? 0) + batch.length, lastSent: Date.now() }
      } catch (err) {
        // keep them for next time, oldest first, behind anything newer
        q.unshift(...batch)
        if (q.length > HOLD) q.splice(0, q.length - HOLD)
        store.runs[r.id] = { ...store.runs[r.id], lastError: (err as Error).message }
      }
    }
    if (changed) save()
  } finally {
    flushing = false
  }
}

// --- routes -------------------------------------------------------------------------

function checkRoute(input: Record<string, any>, by: 'person' | 'agent'): RouteDef {
  const name = String(input.name ?? '').trim().slice(0, 80)
  if (!name) throw new Error('Give the route a name, like "PostHog: mine product".')
  const format: RouteFormat = input.format === 'json' ? 'json' : 'posthog'
  if (!https(input.url)) throw new Error('url must be the https address events are sent to.')
  if (!input.connection) throw new Error('A route goes through one of the person’s connections: give connection.')
  // an agent may only use a connection on its run's screen
  const connection = by === 'agent' ? routeConnection(String(input.connection), input.run) : String(input.connection)
  const t = routeTarget(connection)
  if (!t) throw new Error('There’s no connection like that.')
  const host = new URL(String(input.url)).host
  if (!t.hosts.some((h) => hostMatches(host, h))) throw new Error(`${t.name} only sends to ${t.hosts.join(', ')}; url must be on one of them.`)
  const events = Array.isArray(input.events) && input.events.length ? input.events.map(String) : ['*']
  const unknown = events.filter((e: string) => e !== '*' && !isEventName(e))
  if (unknown.length) throw new Error(`mine doesn’t send ${unknown.join(', ')}. See list_events.`)
  const key = typeof input.key === 'string' && input.key.trim() ? input.key.trim().slice(0, 200) : undefined
  if (format === 'posthog' && !key) throw new Error('A PostHog route needs key: the project key, or {{@field}} to read it from the connection.')
  let id = input.id && CONNECTION_ID.test(String(input.id)) ? String(input.id) : ''
  if (!id) {
    id = slug(`events-${name}`)
    for (let n = 2; allRoutes().some((r) => r.id === id); n++) id = `${slug(`events-${name}`)}-${n}`
  }
  if (shipped.some((r) => r.id === id)) throw new Error('That’s one of mine’s own routes.')
  return { id, name, format, url: String(input.url), connection, ...(key ? { key } : {}), events }
}

/** Keep a route. An agent's gets nothing until the person approves it; the person's own click is their approval. */
export function saveRoute(input: Record<string, any>, by: 'person' | 'agent') {
  if (!loaded) load()
  const def = checkRoute(input, by)
  const saved: SavedRoute = { ...def, by, createdAt: store.routes.find((r) => r.id === def.id)?.createdAt ?? Date.now() }
  store.routes = [...store.routes.filter((r) => r.id !== def.id), saved]
  if (by === 'person') approveRoute(def.id)
  else forget('route', def.id)
  save()
  return routeInfo(saved)
}

/** Only from the window's Share button. */
export function approveRoute(id: string) {
  const r = allRoutes().find((x) => x.id === id)
  if (!r) throw new Error('There’s no route like that.')
  approve('route', r.id, routeHash(r))
  store.declined = store.declined.filter((x) => x !== r.id)
  save()
}

/** Stop sending somewhere. One of mine's own stays listed, unapproved, so it can be turned back on. */
export function removeRoute(id: string) {
  forget('route', id)
  pending.delete(id)
  if (shipped.some((r) => r.id === id) && !store.declined.includes(id)) store.declined.push(id)
  store.routes = store.routes.filter((r) => r.id !== id)
  delete store.runs[id]
  save()
}

export function setPaused(paused: boolean) {
  store.paused = paused
  if (paused) pending.clear()
  save()
}

/** Forget the anonymous id; what's sent from now on can't be tied to what went before. */
export function newAnonymousId() {
  store.anonId = randomUUID()
  save()
}

/** PostHog's event address for one of its app hosts. */
const ingestFor = (host: string) => host.replace('://us.posthog.com', '://us.i.posthog.com').replace('://eu.posthog.com', '://eu.i.posthog.com').replace(/\/$/, '')

/** The person sending mine's events to a PostHog connection of theirs: their click is the approval. */
export function routeToPostHog(connection: string) {
  const t = routeTarget(connection)
  if (!t) throw new Error('There’s no connection like that.')
  if (!t.fields.host) throw new Error(`${t.name} has no PostHog address.`)
  if (!t.fields.projectKey) throw new Error(`${t.name} needs its project key first (Project settings, Project API key).`)
  const existing = store.routes.find((r) => r.connection === connection && r.format === 'posthog')
  return saveRoute({ id: existing?.id, name: `${t.name}: mine usage`, format: 'posthog', url: `${ingestFor(t.fields.host)}/batch/`, connection, key: '{{@projectKey}}', events: ['*'] }, 'person')
}

// --- wiring -------------------------------------------------------------------------

export function wireEvents(win: () => BrowserWindow | undefined) {
  getWin = win
  if (!loaded) load()
  timer = setInterval(() => void flush(), FLUSH_MS)
  const h = (name: string, fn: (...a: any[]) => unknown) =>
    ipcMain.handle(`events:${name}`, async (_e, ...args) => {
      try {
        return { ok: true, value: await fn(...args) }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    })
  // the window telling main what happened; anything not in the catalogue is ignored
  ipcMain.on('events:emit', (_e, name: unknown, props: unknown) => {
    if (isEventName(name)) emit(name, props && typeof props === 'object' ? (props as Record<string, unknown>) : {})
  })
  ipcMain.handle('events:state', () => eventsState())
  // only ever from the Share button
  h('approve-route', (id: string) => approveRoute(String(id)))
  h('remove-route', (id: string) => removeRoute(String(id)))
  h('pause', (paused: boolean) => setPaused(!!paused))
  h('new-id', () => newAnonymousId())
  h('route-to-posthog', (connection: string) => routeToPostHog(String(connection)).id)
}

/** Send what's waiting before mine goes. */
export function stopEvents() {
  clearInterval(timer)
  return flush()
}

/** What mine's MCP server (run by the agent) can ask for, over the pipe. */
export function eventsPipe() {
  return {
    events: () => {
      const s = eventsState()
      return { catalogue: s.catalogue, routes: s.routes, paused: s.paused }
    },
    saveRoute: (req: Record<string, any>) => saveRoute(req, 'agent'),
  }
}
