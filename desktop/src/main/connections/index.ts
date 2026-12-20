import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'
import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import {
  CONNECTION_ID,
  GRANT_VERBS,
  STANDARD_COLLECTIONS,
  UPLOAD_DEFAULTS,
  UPLOAD_TYPES,
  allowedExtraHeader,
  atPath,
  grantablePath,
  commandLine,
  hostMatches,
  isCommandCall,
  isToolCall,
  pickDocs,
  slug,
  stepsLeft,
  suggestPattern,
  WRITE_VERBS,
  writesOf,
  type ApiCall,
  type CommandCall,
  type CommandFormat,
  type Connection,
  type ConnectionsState,
  type Field,
  type GrantVerb,
  type ServiceDef,
  type ServiceInfo,
  type SourceDef,
  type SourceAuthor,
  type SourceInfo,
  type Step,
  type ToolCall,
  type Uploads,
  type Way,
  type WayInfo,
  type WriteVerb,
} from '@shared/connections'
import type { PackedConnection, PackedSource } from '@shared/collections'
import { APP_MIME, siteHosts, sitesWanted, uiResourceOf, visibilityOf, type AppSites, type AppSpec } from '@shared/mcp-apps'
import { widgets, writeWidget } from '../widgets'
import { approve, forget, hashOf, isApproved } from '../approvals'
import { COLLECTION, data } from '../data-store'
import { downloadFile, filePath } from '../data-files'
import { loadScreens } from '../screens'
import { emit } from '../events'
import { homeOut, isHomePath, looksSecret, queryLooksSecret, tokensIn } from '../leaks'
import { deleteSecrets, getSecret, setSecret } from '../secrets'
import { apiGet, apiWrite, fill } from './api'
import { addGrant, grantFor, logUse, revokeFor, ruleProblem } from './grants'
import { multipart } from './multipart'
import { fetchLogo, isLogo } from './logo'
import { runCommand } from './command'
import { McpClient, resultData, Unauthorized, type RemoteTool } from './mcp-client'
import { send, type Details, type Sender } from './send'
import { forgetInVault, openInVault, vaultCall, vaultOn, vaultState, vaultStatus, vaultTakesUploads } from '../vault'
import { cancelSignIn, NeedsClient, refresh, signIn, type OAuthClient, type SignInPlan, type Tokens } from './oauth'

// The person's connections to the tools they use, and the sources that pull
// data from them into collections. See src/shared/connections.ts.
//
// Rules this file keeps:
// - Tokens and secret fields live in the keychain-encrypted secret store and
//   never go to the window or to an agent. Requests go only to a connection's
//   own hosts.
// - A source an agent defines doesn't run until the person approves it with a
//   click (the same signed approvals as commands and widgets).
// - An agent calling a tool that might change something asks the person first.

const userDir = () => app.getPath('userData')
const storeFile = () => join(userDir(), 'connections.json')
const servicesDir = () => join(__dirname, '../../resources/services')

const LOCAL_ACCOUNT = 'This computer'
const LOCAL_NOTE = 'Nothing to sign in to here. It runs programs already signed in on this computer, and shows you each exact command before it runs.'

type SavedSource = SourceDef & { by: SourceAuthor; createdAt: number }
type Run = { lastRun?: number; lastError?: string; count?: number }
type Saved = { connections: Connection[]; sources: SavedSource[]; runs: Record<string, Run> }

let getWin: () => BrowserWindow | undefined = () => undefined
let store: Saved = { connections: [], sources: [], runs: {} }
let catalogue: ServiceDef[] = []
const clients = new Map<string, McpClient>()
const toolCache = new Map<string, RemoteTool[]>()
const timers = new Map<string, NodeJS.Timeout>()
/** The screen in view. Agents work with its connections, and widgets see only their data. */
let showing: string | null = null

// --- files --------------------------------------------------------------------------

function load() {
  try {
    const raw = JSON.parse(readFileSync(storeFile(), 'utf8'))
    store = { connections: raw.connections ?? [], sources: raw.sources ?? [], runs: raw.runs ?? {} }
  } catch {
    store = { connections: [], sources: [], runs: {} }
  }
  // a sign-in that was under way when mine closed isn't any more
  for (const c of store.connections) if (c.status === 'connecting') c.status = 'todo'
  // from before connections belonged to screens: they were on all of them
  const everywhere = allScreens()
  for (const c of store.connections) if (!Array.isArray(c.screens)) c.screens = [...everywhere]
}

function save() {
  mkdirSync(userDir(), { recursive: true })
  const tmp = `${storeFile()}.tmp`
  writeFileSync(tmp, JSON.stringify(store, null, 1))
  renameSync(tmp, storeFile())
  broadcast()
}

function loadCatalogue() {
  try {
    catalogue = readdirSync(servicesDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(servicesDir(), f), 'utf8')) as ServiceDef)
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    catalogue = []
  }
}

/**
 * Apps mine is registered as with services that need that (GitHub, Slack,
 * Google...). resources/oauth-clients.json ships with mine; a file of the same
 * name in userData adds to it. `cimd` is the https address of mine's client ID
 * metadata document, once it's hosted.
 */
function oauthConfig(): { cimd?: string; clients: Record<string, OAuthClient> } {
  const read = (f: string) => {
    try {
      return JSON.parse(readFileSync(f, 'utf8'))
    } catch {
      return {}
    }
  }
  const a = read(join(__dirname, '../../resources/oauth-clients.json'))
  const b = read(join(userDir(), 'oauth-clients.json'))
  return { cimd: b.cimd || a.cimd || undefined, clients: { ...(a.clients ?? {}), ...(b.clients ?? {}) } }
}

// --- state for the window and agents ----------------------------------------------

/** Who mine registers with, for the clients in oauth-clients.json. */
const REGISTRARS: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', github: 'GitHub', slack: 'Slack', asana: 'Asana', hubspot: 'HubSpot' }

function wayInfo(w: Way, index: number, service: string): WayInfo {
  const label = w.label ?? (w.auth === 'oauth' ? 'Sign in' : 'Use an API token')
  if (w.auth === 'oauth') {
    const key = w.kind === 'mcp' ? w.client : w.oauth.client
    if (key && !oauthConfig().clients[key]?.id)
      return { index, kind: w.kind, auth: w.auth, label, ready: false, why: `mine isn’t registered with ${REGISTRARS[key] ?? service} yet, so signing in isn’t open.` }
  }
  return { index, kind: w.kind, auth: w.auth, label, ready: true }
}

const serviceInfo = (s: ServiceDef): ServiceInfo => ({ ...s, ways: s.ways.map((w, i) => wayInfo(w, i, s.name)) })

const runOf = (id: string): Run => store.runs[id] ?? {}
const sourceHash = (s: SourceDef) => hashOf(JSON.stringify([s.connection, s.title, s.what, s.call, s.every, s.into, s.pick ?? null]))

function readOnlyOf(s: SavedSource): boolean | null {
  if (isCommandCall(s.call)) return null
  if (!isToolCall(s.call)) return true
  const name = s.call.tool
  return toolCache.get(s.connection)?.find((t) => t.name === name)?.annotations?.readOnlyHint ?? null
}

function sourceInfo(s: SavedSource): SourceInfo {
  return { ...s, approved: isApproved('source', s.id, sourceHash(s)), readOnly: readOnlyOf(s), ...runOf(s.id) }
}

export function connectionsState(): ConnectionsState {
  const vault = vaultState().paired
  return { services: catalogue.map(serviceInfo), connections: store.connections, sources: store.sources.map(sourceInfo), vault: vault ? { name: vault.name, host: vault.host } : null }
}

function broadcast() {
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send('connections:changed', connectionsState())
}

const find = (id: string) => {
  const c = store.connections.find((x) => x.id === id)
  if (!c) throw new Error('There’s no connection like that.')
  return c
}

const update = (c: Connection, patch: Partial<Connection>) => {
  Object.assign(c, patch)
  save()
}

// --- screens ------------------------------------------------------------------------------

const allScreens = () => loadScreens().map((s) => s.id)
/** Where something new goes: the screen given (the one in view), or every screen if none is. */
const here = (screen: string | null = showing) => (screen ? [screen] : allScreens())
const onScreen = (c: Connection, screen: string | null) => !screen || c.screens.includes(screen)

export function setShowing(screen: string | null) {
  showing = screen
}

/** The screen in view right now, whatever screen a run works on. */
export const showingScreen = () => showing

/** The screen a run works on (its conversation's), or null when the request isn't from a pinned run. */
export const runScreenOf = (req?: Record<string, any>): string | null => {
  const run = req?.run ? String(req.run) : ''
  return runScreens.get(run) ?? null
}

/**
 * The screen each agent run started on. A run keeps working with that screen's
 * connections while the person moves to another one, so several can run side by side.
 */
const runScreens = new Map<string, string | null>()

/** Pin a run to its conversation's screen (the one in view if it has none, or that screen's gone). */
export function pinRun(runId: string, screen?: unknown): string | null {
  const at = typeof screen === 'string' && allScreens().includes(screen) ? screen : showing
  runScreens.set(runId, at)
  return at
}

export function unpinRun(runId: string) {
  runScreens.delete(runId)
}

/** The screen an agent's request works on: its run's, else the one in view. */
export const screenFor = (req?: Record<string, any>): string | null => {
  const run = req?.run ? String(req.run) : ''
  return runScreens.has(run) ? runScreens.get(run)! : showing
}

/** Widgets showing what a connection syncs look again, now that it shows somewhere else. */
function refreshData(c: Connection) {
  for (const into of new Set(store.sources.filter((s) => s.connection === c.id).map((s) => s.into))) getWin()?.webContents.send('data:changed', into)
}

/** Put a connection on another screen as well, sign-in and all. */
export function attach(id: string, screen: string) {
  const c = find(id)
  if (c.screens.includes(screen)) return
  update(c, { screens: [...c.screens, screen] })
  refreshData(c)
}

/** Take a connection off one screen. It stays connected for the others. */
export function detach(id: string, screen: string) {
  const c = find(id)
  update(c, { screens: c.screens.filter((s) => s !== screen) })
  refreshData(c)
}

export function forgetScreen(screen: string) {
  for (const c of store.connections) c.screens = c.screens.filter((s) => s !== screen)
  save()
}

/** The sources whose data a screen doesn't show: those of connections on other screens. */
export function hiddenSources(screen: string | null = showing): Set<string> {
  if (!screen) return new Set()
  const away = new Set(store.connections.filter((c) => !c.screens.includes(screen)).map((c) => c.id))
  return new Set(store.sources.filter((s) => away.has(s.connection)).map((s) => s.id))
}

/** A connection an agent may use: one on its screen. */
const seen = (id: string, screen: string | null) => {
  const c = find(id)
  if (!onScreen(c, screen)) throw new Error(`${c.name} (${c.id}) is on another screen, so it isn’t yours to use here. The person can add it to this screen in the screen’s settings.`)
  return c
}

/** A source an agent may touch: one of a connection on its screen. */
function ownSource(id: string, screen: string | null) {
  const s = store.sources.find((x) => x.id === id)
  if (s) seen(s.connection, screen)
}

// --- values, hosts and headers ------------------------------------------------------

const secretName = (id: string, key: string) => `conn:${id}:${key}`
const fieldsOf = (w: Way): Field[] => (w.auth === 'fields' ? w.fields : [])

/** Every field value, secrets included. Only for building requests here. */
function values(c: Connection) {
  const v: Record<string, string> = { ...c.fields }
  for (const f of fieldsOf(c.way)) if (f.secret) v[f.key] = getSecret(secretName(c.id, f.key)) ?? ''
  return v
}

/** The hosts this connection's details may go to. */
function hostsOf(c: Connection): string[] {
  if (c.way.kind === 'local') return []
  if (c.way.kind === 'mcp') return [new URL(c.way.url).host]
  const v = values(c)
  return c.way.hosts
    .map((h) => {
      if (!h.includes('{{')) return h
      try {
        return new URL(fill(h, v)).host
      } catch {
        return ''
      }
    })
    .filter(Boolean)
}

const tokensOf = (c: Connection): Tokens | null => {
  const t = getSecret(secretName(c.id, 'oauth'))
  return t ? (JSON.parse(t) as Tokens) : null
}

/** A connection's auth headers as placeholders; send() fills them at the last moment. */
function authOf(c: Connection): Record<string, string> {
  if (c.way.kind === 'local') return {}
  return c.way.auth === 'fields' ? c.way.headers : { Authorization: 'Bearer {{oauth}}' }
}

/**
 * What a request may be filled with, and where it may go: field values,
 * secrets and the current sign-in ({{oauth}}). Only for send(). fresh: refresh
 * the sign-in even if it hasn't run out.
 */
async function detailsOf(c: Connection, fresh = false): Promise<Details> {
  const hosts = hostsOf(c)
  if (c.way.auth !== 'oauth') return { hosts, values: values(c) }
  let t = tokensOf(c)
  if (!t) throw new Error(`${c.name} isn’t signed in yet.`)
  if (t.refresh && (fresh || (t.expires && t.expires - Date.now() < 60_000))) {
    t = await refresh(t)
    setSecret(secretName(c.id, 'oauth'), JSON.stringify(t))
  }
  return { hosts, values: { ...c.fields, oauth: t.access } }
}

/** The one way a request with this connection's details leaves (connections/send.ts), or the vault's way. */
function sender(c: Connection, fresh = false): Sender {
  if (vaultOn()) return (req) => vaultCall(c.id, () => definitionOf(c), { ...c.fields }, req)
  const base = c.way.kind === 'mcp' ? c.way.url : c.way.kind === 'api' ? c.way.base : ''
  const auth = authOf(c)
  return (req) => send(c.name, () => detailsOf(c, fresh), { ...req, base, auth })
}

/** A connection as a vault keeps it (spec/mine-vault.md): where it may go and how its details are used. */
function definitionOf(c: Connection) {
  const w = c.way
  if (w.kind === 'local') throw new Error(`${c.name} runs programs on this computer; a vault has nothing to keep for it.`)
  const fields = (w.auth === 'fields' ? w.fields : []).map((f) => ({ key: f.key, label: f.label, ...(f.secret ? { secret: true } : {}), ...(f.help ? { help: f.help } : {}) }))
  const where = w.kind === 'mcp' ? { base: w.url, hosts: [new URL(w.url).host] } : { base: w.base, hosts: w.hosts }
  if (w.auth === 'fields') return { name: c.name, ...where, auth: 'fields', fields, headers: w.headers }
  if (w.kind === 'mcp') return { name: c.name, ...where, auth: 'oauth', fields, oauth: { mcp: true, scopes: w.scopes ?? [] } }
  return { name: c.name, ...where, auth: 'oauth', fields, oauth: { authorize: w.oauth.authorize, token: w.oauth.token, scopes: w.oauth.scopes, ...(w.oauth.extra ? { extra: w.oauth.extra } : {}) } }
}

// --- with a vault -------------------------------------------------------------------------

const watching = new Map<string, ReturnType<typeof setInterval>>()

/** Keep a connection's state in step with what the vault holds, then prove it works. */
async function syncFromVault(c: Connection) {
  const v = await vaultStatus(c.id)
  if (!v) return false
  const secrets = fieldsOf(c.way).filter((f) => f.secret && v.set.includes(f.key)).map((f) => f.key)
  if (secrets.join() !== c.secrets.join()) update(c, { secrets })
  const ready = c.way.auth === 'oauth' ? v.status === 'connected' : fieldsOf(c.way).every((f) => (f.secret ? secrets.includes(f.key) : !!c.fields[f.key]))
  if (!ready) return false
  clients.delete(c.id)
  return (await test(c.id)).ok
}

/** The person's click: add a connection's secrets, or sign in, in the vault's own page, while mine watches. */
export async function connectInVault(id: string) {
  const c = find(id)
  const { pending } = await openInVault(c.id, definitionOf(c))
  update(c, { status: c.status === 'connected' ? c.status : 'connecting', error: pending ? 'Approve the change in your vault first.' : undefined })
  clearInterval(watching.get(c.id))
  const until = Date.now() + 10 * 60_000
  const timer = setInterval(async () => {
    const now = store.connections.find((x) => x.id === id)
    try {
      if (!now || Date.now() > until || (await syncFromVault(now))) stop()
    } catch {
      /* the vault was out of reach for a moment */
    }
  }, 3000)
  const stop = () => {
    clearInterval(timer)
    watching.delete(id)
    const now = store.connections.find((x) => x.id === id)
    if (now?.status === 'connecting') update(now, { status: 'todo' })
  }
  watching.set(c.id, timer)
}

/**
 * Secrets have moved to a vault: forget every copy on this computer. Each
 * connection is ready again once the person adds its details in the vault,
 * or straight away if the vault already has them.
 */
export function useVaultForSecrets() {
  for (const c of store.connections) {
    if (c.way.kind === 'local') continue
    forgetCredentials(c)
    update(c, { secrets: [], status: 'todo', error: undefined })
    void syncFromVault(c).catch(() => {})
  }
  broadcast()
}

/** Back to this computer: the vault's secrets stay there, so each connection needs its details again. */
export function stopUsingVault() {
  for (const t of watching.values()) clearInterval(t)
  watching.clear()
  for (const c of store.connections) {
    if (c.way.kind === 'local') continue
    clients.delete(c.id)
    toolCache.delete(c.id)
    update(c, { secrets: [], status: 'todo', error: undefined })
  }
  broadcast()
}

/** The headers filled in, only for copying to another computer's kit (remote/kit.ts). */
async function headersFor(c: Connection): Promise<Record<string, string>> {
  const { values: v } = await detailsOf(c)
  return Object.fromEntries(Object.entries(authOf(c)).map(([k, t]) => [k, fill(t, v)]))
}

function mcpFor(c: Connection) {
  if (c.way.kind !== 'mcp') throw new Error(`${c.name} isn’t an MCP connection.`)
  let m = clients.get(c.id)
  if (!m) {
    m = new McpClient(c.way.url, sender(c))
    clients.set(c.id, m)
  }
  return m
}

/**
 * What a usage-event route needs from its connection, for main only: where it
 * may send, its plain (not secret) field values, and send() for anything
 * that needs its auth.
 */
export function routeTarget(id: string) {
  const c = store.connections.find((x) => x.id === id)
  if (!c) return null
  return { name: c.name, connected: c.status === 'connected', hosts: hostsOf(c), fields: { ...c.fields }, send: sender(c) }
}

/** A connection an agent may name in a route: one on its run's screen. */
export const routeConnection = (id: string, run?: unknown) => seen(id, screenFor({ run })).id

type Call = SourceDef['call']

/** One request to a service, with a single retry after refreshing an expired sign-in. */
function runLocal(c: Connection, call: Call) {
  if (!isCommandCall(call)) throw new Error(`${c.name} runs programs on this computer; give a command and its args.`)
  return runCommand(call)
}

/**
 * A 403 can mean one path is off limits to a key that otherwise works. Before
 * marking the connection broken, ask the service's own check again: only when
 * that is refused too is the key itself at fault.
 */
async function keyStillWorks(c: Connection, call: Call) {
  if (c.way.kind !== 'api') return false
  const check = c.way.test
  if (!check) return true
  if ('path' in call && call.path === check.path) return false
  try {
    await apiGet({ send: sender(c), path: check.path })
    return true
  } catch (err) {
    return !(err as { unauthorized?: boolean }).unauthorized
  }
}

async function callService(c: Connection, call: Call): Promise<unknown> {
  if (c.way.kind === 'local') return runLocal(c, call)
  const way = c.way
  const once = async (fresh: boolean): Promise<unknown> => {
    if (way.kind === 'mcp') {
      if (!isToolCall(call)) throw new Error(`${c.name} is reached through its tools; name a tool.`)
      if (fresh) await detailsOf(c, true)
      const r = await mcpFor(c).call(call.tool, call.args ?? {})
      const value = resultData(r)
      if (r?.isError) throw new Error(typeof value === 'string' ? value : JSON.stringify(value).slice(0, 400))
      return value
    }
    if (!('path' in call)) throw new Error(`${c.name} is reached through its web API; give a path.`)
    return apiGet({ send: sender(c, fresh), path: call.path, query: call.query, format: call.format })
  }
  try {
    return await once(false)
  } catch (err) {
    const unauthorized = err instanceof Unauthorized || (err as { unauthorized?: boolean }).unauthorized
    if (!unauthorized) throw err
    if ((err as { status?: number }).status === 403 && (await keyStillWorks(c, call))) throw err
    if (c.way.auth === 'oauth' && tokensOf(c)?.refresh) {
      try {
        return await once(true)
      } catch {
        /* fall through: signed out */
      }
    }
    update(c, { status: 'broken', error: c.way.auth === 'oauth' ? 'Signed out. Sign in again.' : (err as Error).message })
    throw err
  }
}

// --- making connections -------------------------------------------------------------

function stepsFor(way: Way, extra: Omit<Step, 'id'>[] = []): Step[] {
  const steps: Step[] = extra.map((s, i) => ({ ...s, id: `s${i + 1}` }))
  if (way.kind === 'local') steps.push({ id: 'local', kind: 'note', label: LOCAL_NOTE })
  else if (way.auth === 'oauth') steps.push({ id: 'signin', kind: 'signin', label: way.label ?? 'Sign in' })
  else {
    for (const f of way.fields) steps.push({ id: `f-${f.key}`, kind: 'field', field: f.key, label: f.label, detail: f.help })
    steps.push({ id: 'test', kind: 'test', label: 'Check it works' })
  }
  return steps
}

const uniqueId = (base: string) => {
  let id = slug(base)
  for (let n = 2; store.connections.some((c) => c.id === id); n++) id = `${slug(base)}-${n}`
  return id
}

/** Put one of mine's services on the person's checklist (or return it if it's there). */
export function addService(
  serviceId: string,
  by: 'agent' | 'person',
  opts: { why?: string; way?: number; fields?: Record<string, string>; screens?: string[] } = {},
): Connection {
  const s = catalogue.find((x) => x.id === serviceId)
  if (!s) throw new Error(`mine doesn’t know ${serviceId}. Describe the connection instead.`)
  const screens = opts.screens ?? here()
  // each screen signs in on its own; one already on these screens is the same one
  const existing = store.connections.find((c) => c.service === s.id && screens.some((x) => c.screens.includes(x)))
  if (existing) {
    if (opts.why && !existing.why) update(existing, { why: opts.why })
    if (opts.way !== undefined && existing.status !== 'connected') useWay(existing.id, opts.way)
    return existing
  }
  const infos = s.ways.map((w, i) => wayInfo(w, i, s.name))
  const index = opts.way !== undefined && infos[opts.way] ? opts.way : (infos.find((w) => w.ready)?.index ?? 0)
  const way = s.ways[index]
  const c: Connection = {
    id: uniqueId(s.id),
    service: s.id,
    name: s.name,
    colour: s.colour,
    why: opts.why,
    way,
    wayIndex: index,
    steps: stepsFor(way, s.steps?.[index]),
    status: 'todo',
    fields: {},
    secrets: [],
    done: [],
    opens: s.opens,
    screens,
    by,
    createdAt: Date.now(),
  }
  for (const [k, v] of Object.entries(opts.fields ?? {})) {
    const f = fieldsOf(way).find((x) => x.key === k)
    if (f && !f.secret) c.fields[k] = normalise(f, String(v))
  }
  store.connections.push(c)
  save()
  return c
}

/** Switch a connection to another of its service's ways (say, a token instead of signing in). */
export function useWay(id: string, index: number) {
  const c = find(id)
  const s = catalogue.find((x) => x.id === c.service)
  const way = s?.ways[index]
  if (!s || !way) throw new Error('There’s no other way to connect that.')
  forgetCredentials(c)
  update(c, { way, wayIndex: index, steps: stepsFor(way, s.steps?.[index]), status: 'todo', error: undefined, account: undefined, fields: {}, secrets: [], done: [] })
}

const https = (u: string) => {
  try {
    return new URL(u).protocol === 'https:'
  } catch {
    return false
  }
}

const TYPE_IT_IN = 'Add a secret field to the way and use {{key}} there instead, so the person types it into the checklist and it stays encrypted.'

/** A token belongs in a secret field, never in the way itself, which travels in collections. */
function noTokensIn(w: Way) {
  if (w.auth === 'fields')
    for (const [k, v] of Object.entries(w.headers ?? {}))
      if (looksSecret(k, String(v))) throw new Error(`The ${k} header has what looks like a real token in it. ${TYPE_IT_IN}`)
  const addresses = [w.kind === 'mcp' ? w.url : w.kind === 'api' ? w.base : '', ...(w.kind === 'api' ? w.hosts : [])]
  if (w.kind === 'api' && w.auth === 'oauth') addresses.push(w.oauth.authorize, w.oauth.token, ...Object.values(w.oauth.extra ?? {}))
  for (const a of addresses) {
    const q = (() => {
      try {
        return [...new URL(String(a)).searchParams]
      } catch {
        return []
      }
    })()
    if (tokensIn(String(a)).length || q.some(([k, v]) => queryLooksSecret(k, v))) throw new Error(`${String(a).split('?')[0]} has what looks like a real token in it. ${TYPE_IT_IN}`)
  }
}

/** A connection an agent designed, for a service mine doesn't know. Checked before it's kept. */
function addLocal(name: string, why: unknown, opens: unknown, screens: string[], logo?: string): Connection {
  const way: Way = { kind: 'local', auth: 'none', label: 'Programs on this computer' }
  const c: Connection = {
    id: uniqueId(name),
    name,
    why: why ? String(why).slice(0, 300) : undefined,
    way,
    steps: stepsFor(way),
    status: 'connected',
    account: LOCAL_ACCOUNT,
    fields: {},
    secrets: [],
    done: [],
    opens: Array.isArray(opens) ? opens.map(String).slice(0, 10) : undefined,
    logo,
    screens,
    by: 'agent',
    createdAt: Date.now(),
    connectedAt: Date.now(),
  }
  store.connections.push(c)
  save()
  emit('connection.connected', { service: 'own', kind: 'local' })
  return c
}

export function addCustom(input: Record<string, any>, screens = here()): Connection {
  const name = String(input.name ?? '').trim().slice(0, 60)
  if (!name) throw new Error('Give the connection a name.')
  const logo = isLogo(input.logo) ? input.logo : undefined
  if (input.way?.kind === 'local') return addLocal(name, input.why, input.opens, screens, logo)
  const w = input.way as Way | undefined
  if (!w || (w.kind !== 'mcp' && w.kind !== 'api'))
    throw new Error('way.kind must be "mcp" (a remote MCP server), "api" (a web API read with GETs) or "local" (programs on this computer).')
  const fields = (w.auth === 'fields' ? w.fields : []) ?? []
  if (w.auth !== 'oauth' && w.auth !== 'fields') throw new Error('way.auth must be "oauth" or "fields".')
  for (const f of fields) if (!/^[a-z][a-zA-Z0-9_]{0,31}$/.test(String(f?.key)) || !f.label) throw new Error('Each field needs a key (letters and digits) and a label.')
  if (w.kind === 'mcp' && !https(w.url)) throw new Error('way.url must be the MCP server’s https address.')
  if (w.kind === 'api') {
    if (!w.base || !Array.isArray(w.hosts) || !w.hosts.length) throw new Error('An api way needs base and hosts (the only hosts the token may go to).')
    if (w.auth === 'oauth' && (!https(w.oauth?.authorize) || !https(w.oauth?.token))) throw new Error('oauth needs https authorize and token addresses.')
    if (w.writes !== undefined) {
      if (!Array.isArray(w.writes) || w.writes.some((v) => !(WRITE_VERBS as readonly string[]).includes(String(v).toUpperCase())))
        throw new Error(`way.writes lists the verbs it may change things with: any of ${WRITE_VERBS.join(', ')}.`)
      w.writes = writesOf({ ...w, writes: w.writes.map((v) => String(v).toUpperCase()) as WriteVerb[] })
      if (!w.writes.length) delete w.writes
    }
    if (w.uploads !== undefined) w.uploads = checkUploads(w.uploads)
  }
  if (w.auth === 'fields' && typeof w.headers !== 'object') throw new Error('A fields way needs headers, e.g. { "Authorization": "Bearer {{token}}" }.')
  noTokensIn(w)
  const steps = (Array.isArray(input.steps) ? input.steps : [])
    .filter((s: any) => ['link', 'confirm', 'note'].includes(s?.kind) && s.label)
    .map((s: any) => ({ kind: s.kind, label: String(s.label).slice(0, 200), ...(s.kind === 'link' && https(s.url) ? { url: String(s.url) } : {}), ...(s.detail ? { detail: String(s.detail).slice(0, 400) } : {}) }))
  const c: Connection = {
    id: uniqueId(name),
    name,
    why: input.why ? String(input.why).slice(0, 300) : undefined,
    way: w,
    steps: stepsFor(w, steps),
    status: 'todo',
    fields: {},
    secrets: [],
    done: [],
    opens: Array.isArray(input.opens) ? input.opens.map(String).slice(0, 10) : undefined,
    logo,
    screens,
    by: 'agent',
    createdAt: Date.now(),
  }
  store.connections.push(c)
  save()
  return c
}

function normalise(f: Field, value: string) {
  let v = value.trim()
  if (f.url && v) {
    if (!/^https?:\/\//i.test(v)) v = `https://${v}`
    const u = new URL(v)
    if (u.protocol !== 'https:') throw new Error('That address needs to start with https://.')
    v = (u.pathname === '/' && !u.search ? u.origin : u.toString()).replace(/\/$/, '')
  }
  return v
}

function forgetCredentials(c: Connection) {
  deleteSecrets(`conn:${c.id}:`)
  clients.delete(c.id)
  toolCache.delete(c.id)
}

export async function setField(id: string, key: string, value: string) {
  const c = find(id)
  const f = fieldsOf(c.way).find((x) => x.key === key)
  if (!f) throw new Error('That isn’t one of its fields.')
  const v = normalise(f, value)
  if (f.secret && vaultOn()) throw new Error('Your secrets are kept in your vault. Add this one there.')
  if (f.secret) {
    if (v) setSecret(secretName(c.id, key), v)
    else deleteSecrets(secretName(c.id, key))
    const secrets = c.secrets.filter((k) => k !== key).concat(v ? [key] : [])
    update(c, { secrets, status: c.status === 'connected' ? 'todo' : c.status, error: undefined })
  } else update(c, { fields: { ...c.fields, [key]: v }, status: c.status === 'connected' ? 'todo' : c.status, error: undefined })
  clients.delete(c.id)
  // everything's in: try it straight away
  if (fieldsOf(c.way).every((x) => c.fields[x.key] || c.secrets.includes(x.key))) void test(c.id).catch(() => {})
}

export function tick(id: string, step: string, done: boolean) {
  const c = find(id)
  update(c, { done: done ? [...new Set([...c.done, step])] : c.done.filter((s) => s !== step) })
}

/** Prove a connection works, and learn whose account it is. */
export async function test(id: string) {
  const c = find(id)
  try {
    let account: string | undefined
    if (c.way.kind === 'local') account = LOCAL_ACCOUNT
    else if (c.way.kind === 'mcp') {
      const m = mcpFor(c)
      m.reset()
      const tools = await m.tools()
      toolCache.set(c.id, tools)
      account = m.serverName ? `${m.serverName} · ${tools.length} tools` : `${tools.length} tools`
    } else if (c.way.kind === 'api' && c.way.test) {
      const r = await callService(c, { path: c.way.test.path })
      const a = c.way.test.account ? atPath(r, c.way.test.account) : undefined
      account = a ? String(a) : Array.isArray(r) ? `${r.length} upcoming events` : undefined
    }
    if (c.status !== 'connected') emit('connection.connected', { service: c.service ?? 'own', kind: c.way.kind })
    update(c, { status: 'connected', account, error: undefined, connectedAt: c.connectedAt ?? Date.now() })
    schedule()
    for (const s of store.sources) if (s.connection === c.id && sourceInfo(s).approved) void runSource(s.id).catch(() => {})
    return { ok: true, account }
  } catch (err) {
    if (c.status !== 'broken') update(c, { status: c.secrets.length || tokensOf(c) ? 'broken' : 'todo', error: (err as Error).message })
    return { ok: false, error: (err as Error).message }
  }
}

export async function startSignIn(id: string) {
  const c = find(id)
  if (c.way.auth !== 'oauth') throw new Error(`${c.name} connects with a token, not by signing in.`)
  // with a vault, the vault signs in and keeps the tokens
  if (vaultOn()) {
    await connectInVault(c.id)
    return { ok: true }
  }
  const cfg = oauthConfig()
  update(c, { status: 'connecting', error: undefined })
  try {
    const tokens =
      c.way.kind === 'mcp'
        ? await signIn({ kind: 'mcp', url: c.way.url, scopes: c.way.scopes, registered: c.way.client ? cfg.clients[c.way.client] : undefined, cimd: cfg.cimd })
        : await signIn({ kind: 'direct', ...c.way.oauth, registered: cfg.clients[c.way.oauth.client] ?? { id: '' } })
    setSecret(secretName(c.id, 'oauth'), JSON.stringify(tokens))
    clients.delete(c.id)
    return await test(c.id)
  } catch (err) {
    const msg = err instanceof NeedsClient ? `${(err as Error).message} Try another way below, if there is one.` : (err as Error).message
    update(c, { status: 'todo', error: msg })
    return { ok: false, error: msg }
  }
}

/**
 * What a computer's kit needs to reach a connection itself (main/remote/kit.ts):
 * for a sign-in, how to sign in afresh, so the other computer gets a grant of
 * its own and never this one's tokens; for pasted details, the filled-in
 * headers, which the person chose to copy there; and which of its tools only
 * read. Main only.
 */
export async function connectionForKit(id: string): Promise<
  | { kind: 'oauth'; name: string; url: string; plan: SignInPlan; readOnly: string[] }
  | { kind: 'fields'; name: string; url: string; headers: Record<string, string>; readOnly: string[] }
  | { kind: 'local'; name: string }
> {
  const c = find(id)
  if (c.way.kind === 'local') return { kind: 'local', name: c.name }
  if (c.way.kind !== 'mcp') throw new Error(`${c.name} reaches its service through its web API, which an agent on another computer can’t use yet. Connect it through its MCP server instead, if it has one.`)
  if (c.status !== 'connected') throw new Error(`Connect ${c.name} here first, so mine can see what it can do.`)
  const readOnly = (await withSignIn(c, (m) => m.tools()).catch(() => [])).filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name)
  if (c.way.auth === 'fields') {
    if (vaultOn()) throw new Error(`${c.name}’s details are in your vault, so they can’t be copied to another computer. Give that computer its own connection instead.`)
    return { kind: 'fields', name: c.name, url: c.way.url, headers: await headersFor(c), readOnly }
  }
  const cfg = oauthConfig()
  return {
    kind: 'oauth',
    name: c.name,
    url: c.way.url,
    plan: { kind: 'mcp', url: c.way.url, scopes: c.way.scopes, registered: c.way.client ? cfg.clients[c.way.client] : undefined, cimd: cfg.cimd },
    readOnly,
  }
}

export function removeConnection(id: string) {
  const c = find(id)
  for (const s of store.sources.filter((x) => x.connection === c.id)) removeSource(s.id, false)
  forgetCredentials(c)
  revokeFor(c.id)
  clearInterval(watching.get(c.id))
  if (vaultOn() && c.way.kind !== 'local') void forgetInVault(c.id).catch(() => {})
  store.connections = store.connections.filter((x) => x.id !== c.id)
  save()
  schedule()
}

// --- sources --------------------------------------------------------------------------

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const plainText = (s: string) => !/[\0\r\n]/.test(s)
const FORMATS: CommandFormat[] = ['json', 'jsonl', 'lines']

function checkCommand(raw: unknown): CommandCall {
  const r = record(raw)
  const command = typeof r.command === 'string' ? r.command.trim() : ''
  if (!command || command.length > 260 || !plainText(command)) throw new Error('call.command is the program to run, like "gh".')
  const args = Array.isArray(r.args) ? r.args : []
  if (args.length > 200 || !args.every((a): a is string => typeof a === 'string' && a.length <= 8000 && plainText(a)))
    throw new Error('call.args is a list of strings, one per argument, with no line breaks.')
  const cwd = typeof r.cwd === 'string' && r.cwd.trim() ? r.cwd.trim() : undefined
  if (cwd && !isAbsolute(cwd) && !isHomePath(cwd)) throw new Error('call.cwd must be a full path, or one in the home folder like ~/code.')
  const format = FORMATS.find((f) => f === r.format)
  return { command, args, ...(cwd ? { cwd } : {}), ...(format ? { format } : {}) }
}

function checkTool(c: Connection, raw: unknown): ToolCall {
  const r = record(raw)
  if (typeof r.tool !== 'string') throw new Error(`${c.name} is an MCP connection: call needs { tool, args }.`)
  return { tool: r.tool, args: record(r.args) }
}

function checkApi(c: Connection, raw: unknown): ApiCall {
  const r = record(raw)
  if (typeof r.path !== 'string') throw new Error(`${c.name} is a web API connection: call needs { path, query?, format? }.`)
  if (r.method !== undefined && String(r.method).toUpperCase() !== 'GET') throw new Error('A source only reads, so its call is always a GET. Make a change with connection_call instead.')
  const query = r.query ? Object.fromEntries(Object.entries(record(r.query)).map(([k, v]) => [k, String(v)])) : undefined
  for (const [k, v] of Object.entries(query ?? {})) if (queryLooksSecret(k, v)) throw new Error(`call.query.${k} has what looks like a real token in it. Tokens go in the connection’s fields and headers, never in a source.`)
  const format = r.format === 'ics' || r.format === 'json' ? r.format : undefined
  return { path: r.path, query, format }
}

function callFor(c: Connection, raw: unknown): SourceDef['call'] {
  if (c.way.kind === 'local') return checkCommand(raw)
  if (c.way.kind === 'mcp') return checkTool(c, raw)
  return checkApi(c, raw)
}

function checkSource(input: Record<string, any>): SourceDef {
  const c = find(String(input.connection ?? ''))
  const title = String(input.title ?? '').trim().slice(0, 80)
  if (!title) throw new Error('Give the source a title.')
  const into = String(input.into ?? '')
  if (!COLLECTION.test(into)) throw new Error(`"${into}" isn't a collection name. Use lowercase letters, digits, - and _.`)
  const pick = input.pick && typeof input.pick === 'object' ? input.pick : undefined
  if (pick?.fields && Object.values(pick.fields).some((v) => typeof v !== 'string')) throw new Error('pick.fields maps each field to a path or template string.')
  if (pick && [pick.items, pick.id].some((v) => v !== undefined && typeof v !== 'string')) throw new Error('pick.items and pick.id are paths, like "data.items".')
  if (pick?.files !== undefined && (!Array.isArray(pick.files) || pick.files.length > 10 || pick.files.some((f: unknown) => typeof f !== 'string' || !/^[A-Za-z_][\w-]{0,47}$/.test(f))))
    throw new Error('pick.files lists up to 10 document field names whose values are https addresses of pictures, video or sound.')
  const every = Math.min(1440, Math.max(5, Math.round(Number(input.every) || 15)))
  const def: SourceDef = {
    id: input.id && CONNECTION_ID.test(String(input.id)) ? String(input.id) : '',
    connection: c.id,
    title,
    what: String(input.what ?? title).slice(0, 300),
    call: callFor(c, input.call),
    every,
    into,
    pick,
  }
  if (!def.id) {
    let id = slug(`${c.id}-${title}`)
    for (let n = 2; store.sources.some((s) => s.id === id); n++) id = `${slug(`${c.id}-${title}`)}-${n}`
    def.id = id
  }
  return def
}

/** Keep a source. An agent's waits for the person's approval; the person's own is approved by their click. */
export function saveSource(input: Record<string, any>, by: SourceAuthor) {
  const def = checkSource(input)
  const saved: SavedSource = { ...def, by, createdAt: store.sources.find((s) => s.id === def.id)?.createdAt ?? Date.now() }
  store.sources = [...store.sources.filter((s) => s.id !== def.id), saved]
  if (by === 'person') approve('source', def.id, sourceHash(def))
  save()
  schedule()
  if (by === 'person') void runSource(def.id).catch(() => {})
  return sourceInfo(saved)
}

/** Only from the window's Approve button. */
export function approveSource(id: string) {
  const s = store.sources.find((x) => x.id === id)
  if (!s) throw new Error('There’s no source like that.')
  approve('source', s.id, sourceHash(s))
  save()
  schedule()
  void runSource(s.id).catch(() => {})
}

export function removeSource(id: string, persist = true) {
  const s = store.sources.find((x) => x.id === id)
  if (!s) return false
  try {
    data.sync(userDir(), s.into, s.id, [])
  } catch {
    /* the collection may be gone */
  }
  forget('source', s.id)
  store.sources = store.sources.filter((x) => x.id !== id)
  delete store.runs[id]
  clearInterval(timers.get(id))
  timers.delete(id)
  if (persist) save()
  return true
}

const running = new Set<string>()
const FILES_AT_ONCE = 6

/**
 * A source's file fields: each https address becomes a file mine keeps for the collection, and the
 * field its "/_files/…" src. The address is remembered in `_from`, so an unchanged one reuses the
 * file it already has. A download that fails leaves the field out rather than linking the web.
 * Public https only, with no one's details (downloadFile), so it never goes through send().
 */
async function keepFiles(s: SourceDef, docs: { id: string; doc: Record<string, unknown> }[]) {
  const fields = s.pick?.files ?? []
  const jobs: (() => Promise<void>)[] = []
  for (const { id, doc } of docs) {
    const prev = data.get(userDir(), s.into, `${s.id}.${id}`.slice(0, 120))
    const prevFrom = (prev?._from ?? {}) as Record<string, string>
    const from: Record<string, string> = {}
    for (const f of fields) {
      const url = doc[f]
      if (typeof url !== 'string' || !url.startsWith('https://')) {
        if (typeof url === 'string' && !url.startsWith('/_files/')) delete doc[f]
        continue
      }
      from[f] = url
      const had = prev?.[f]
      const name = typeof had === 'string' ? had.split('/').pop() ?? '' : ''
      if (prevFrom[f] === url && typeof had === 'string' && filePath(userDir(), s.into, name)) {
        doc[f] = had
        continue
      }
      delete doc[f]
      jobs.push(async () => {
        try {
          doc[f] = (await downloadFile(userDir(), s.into, url)).src
        } catch {
          // left out: the widget shows its own stand-in
        }
      })
    }
    if (Object.keys(from).length) doc._from = from
  }
  await Promise.all(Array.from({ length: Math.min(FILES_AT_ONCE, jobs.length) }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job()
  }))
}

export async function runSource(id: string) {
  const s = store.sources.find((x) => x.id === id)
  if (!s) throw new Error('There’s no source like that.')
  if (!sourceInfo(s).approved) throw new Error(`“${s.title}” needs your OK before it runs.`)
  const c = find(s.connection)
  if (c.status !== 'connected') throw new Error(`${c.name} isn’t connected yet.`)
  if (running.has(id)) return runOf(id)
  running.add(id)
  try {
    const answer = await callService(c, s.call)
    const docs = pickDocs(answer, s.pick, c.fields)
    if (s.into in STANDARD_COLLECTIONS) for (const d of docs) d.doc.service ??= c.name
    if (s.pick?.files?.length) await keepFiles(s, docs)
    const count = data.sync(userDir(), s.into, s.id, docs)
    store.runs[id] = { lastRun: Date.now(), count }
  } catch (err) {
    store.runs[id] = { ...runOf(id), lastRun: Date.now(), lastError: (err as Error).message }
  } finally {
    running.delete(id)
    save()
  }
  return runOf(id)
}

export async function syncAll(connection?: string) {
  const list = store.sources.filter((s) => (!connection || s.connection === connection) && sourceInfo(s).approved)
  const ok = list.filter((s) => store.connections.find((c) => c.id === s.connection)?.status === 'connected')
  await Promise.all(ok.map((s) => runSource(s.id).catch(() => null)))
  return ok.length
}

/** Every approved source of a connected connection syncs on its own clock. */
function schedule() {
  for (const t of timers.values()) clearInterval(t)
  timers.clear()
  for (const s of store.sources) {
    const c = store.connections.find((x) => x.id === s.connection)
    if (c?.status !== 'connected' || !sourceInfo(s).approved) continue
    timers.set(s.id, setInterval(() => void runSource(s.id).catch(() => {}), s.every * 60_000))
  }
}

// --- collections ------------------------------------------------------------------------
// A connection travels as how to connect and what it syncs. Never its sign-in,
// tokens or anything typed in: whoever imports it does the checklist themselves.

const OWN_STEPS = ['link', 'confirm', 'note']

/** A program's folder and arguments say ~ for the home folder, so the file doesn't carry the person's username. */
const portable = (call: SourceDef['call']): SourceDef['call'] =>
  isCommandCall(call) ? { ...call, args: call.args.map((a) => homeOut(a)), ...(call.cwd ? { cwd: homeOut(call.cwd) } : {}) } : call

const packSource = ({ title, what, call, every, into, pick }: SavedSource): PackedSource => ({ title, what, call: portable(call), every, into, ...(pick ? { pick } : {}) })

export function packConnection(id: string): PackedConnection | null {
  const c = store.connections.find((x) => x.id === id)
  if (!c) return null
  const sources = store.sources.filter((s) => s.connection === c.id).map(packSource)
  if (c.service) return { service: c.service, wayIndex: c.wayIndex, name: c.name, sources }
  const steps = c.steps
    .filter((s) => OWN_STEPS.includes(s.kind) && s.id !== 'local')
    .map(({ kind, label, url, detail }) => ({ kind, label, ...(url ? { url } : {}), ...(detail ? { detail } : {}) }))
  return { name: c.name, colour: c.colour, why: c.why, way: c.way, steps, opens: c.opens, ...(c.logo ? { logo: c.logo } : {}), sources }
}

/**
 * The connection an import uses: one already on its screens, or one nobody's
 * signed in to yet. Never someone's signed-in account from another screen.
 */
function connectionFor(p: PackedConnection, screens: string[]): Connection {
  const fits = (c: Connection) => (c.status !== 'connected' && !c.secrets.length) || screens.some((s) => c.screens.includes(s))
  const like = (c: Connection) => (p.service ? c.service === p.service : !c.service && c.name === p.name && JSON.stringify(c.way) === JSON.stringify(p.way))
  const had = store.connections.find((c) => like(c) && fits(c))
  if (had) {
    update(had, { screens: [...new Set([...had.screens, ...screens])] })
    return had
  }
  if (p.service) return addService(String(p.service), 'person', { way: typeof p.wayIndex === 'number' ? p.wayIndex : undefined, screens })
  return addCustom({ name: p.name, why: p.why, way: p.way, steps: p.steps, opens: p.opens, logo: p.logo }, screens)
}

/** Bring a connection in from a collection, onto its screens (or the one in view). Its syncs wait for the person's OK. */
export function unpackConnection(p: PackedConnection, screens: string[]): { connection: Connection; sources: number; skipped: number } {
  const c = connectionFor(p, screens.length ? screens : here())
  let sources = 0
  let skipped = 0
  for (const s of (Array.isArray(p.sources) ? p.sources : []).slice(0, 20)) {
    const same = store.sources.some((x) => x.connection === c.id && x.title === s.title && JSON.stringify(x.call) === JSON.stringify(s.call))
    if (same) continue
    try {
      saveSource({ title: s.title, what: s.what, call: s.call, every: s.every, into: s.into, pick: s.pick, connection: c.id }, 'import')
      sources++
    } catch {
      skipped++
    }
  }
  return { connection: c, sources, skipped }
}

// --- MCP Apps ---------------------------------------------------------------------------
//
// A tool can name a ui:// page that shows its result (an MCP App). mine keeps
// the page as one of the person's widgets, approved like any other, and calls
// the tool through the connection it came from. The page runs offline; every
// call it makes comes through here, and one that might change something in
// the person's account asks them first.

const MAX_PAGE = 4 * 1024 * 1024

async function toolsOf(c: Connection) {
  if (!toolCache.has(c.id)) toolCache.set(c.id, await mcpFor(c).tools())
  return toolCache.get(c.id)!
}

/** An MCP request, signing in again once if the sign-in has run out. */
async function withSignIn<T>(c: Connection, fn: (m: McpClient) => Promise<T>): Promise<T> {
  try {
    return await fn(mcpFor(c))
  } catch (err) {
    if (!(err instanceof Unauthorized)) throw err
    if (c.way.auth === 'oauth' && tokensOf(c)?.refresh) {
      try {
        await detailsOf(c, true)
        return await fn(mcpFor(c))
      } catch {
        /* fall through: signed out */
      }
    }
    update(c, { status: 'broken', error: c.way.auth === 'oauth' ? 'Signed out. Sign in again.' : (err as Error).message })
    throw err
  }
}

const sameServer = (a: string, b: string) => {
  try {
    const x = new URL(a)
    const y = new URL(b)
    return x.host === y.host && x.pathname.replace(/\/+$/, '') === y.pathname.replace(/\/+$/, '')
  } catch {
    return false
  }
}

/** The connection an app uses on a screen: the one it was made from, else one there that reaches the same server. */
function appConnection(spec: AppSpec, screen: string | null): Connection {
  const reaches = (c: Connection) => c.way.kind === 'mcp' && sameServer(c.way.url, spec.server) && onScreen(c, screen)
  const c = store.connections.find((x) => x.id === spec.connection && reaches(x)) ?? store.connections.find(reaches)
  if (!c) throw new Error(`None of this screen’s connections reach ${new URL(spec.server).host}. Connect it here to use this app.`)
  if (c.status !== 'connected') throw new Error(`${c.name} isn’t connected yet.`)
  return c
}

/** The HTML page an app's tool shows its result in, and the sites it says it needs. */
async function appPage(c: Connection, uri: string): Promise<{ html: string; sites: AppSites }> {
  const contents = await withSignIn(c, (m) => m.readResource(uri))
  const item = contents.find((x) => x.uri === uri) ?? contents[0]
  if (!item) throw new Error(`${c.name} sent nothing for ${uri}.`)
  const mime = String(item.mimeType ?? '').replace(/\s/g, '').toLowerCase()
  if (mime && !mime.startsWith('text/html')) throw new Error(`${uri} is ${item.mimeType}, not an app’s page (${APP_MIME}).`)
  const html = typeof item.text === 'string' ? item.text : typeof item.blob === 'string' ? Buffer.from(item.blob, 'base64').toString('utf8') : ''
  if (!html.trim()) throw new Error(`${uri} is empty.`)
  if (html.length > MAX_PAGE) throw new Error(`${uri} is over 4 MB.`)
  // the csp can sit on the item read, or on the resource as listed
  return { html, sites: sitesWanted(item._meta) }
}

const plain = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** An agent making a widget of an MCP App: fetch its page and write it in, waiting for the person's OK. */
async function saveAppWidget(req: Record<string, any>) {
  const c = seen(String(req.connection ?? ''), screenFor(req))
  if (c.status !== 'connected') throw new Error(`${c.name} isn’t connected yet.`)
  if (c.way.kind !== 'mcp') throw new Error(`${c.name} isn’t an MCP server, so it has no apps.`)
  const tool = (await toolsOf(c)).find((t) => t.name === String(req.tool ?? ''))
  if (!tool) throw new Error(`${c.name} has no tool called ${req.tool}. See connection_tools.`)
  const resource = uiResourceOf(tool)
  if (!resource) throw new Error(`${tool.name} has no app. connection_tools shows an "app" for the tools that do.`)
  const mock = plain(req.mock)
  if (mock.toolResult === undefined)
    throw new Error('Give mock: { toolResult }, a realistic, made-up result of the tool in its own shape (content, and structuredContent if it has one), for the marketplace preview. Never the person’s real data.')
  const { html, sites } = await appPage(c, resource)
  const wants = siteHosts(sites)
  const spec: AppSpec = { connection: c.id, server: c.way.url, tool: tool.name, args: plain(req.args), resource, ...(wants.length ? { sites } : {}) }
  const meta = {
    title: String(req.title ?? tool.title ?? tool.name).slice(0, 80),
    description: String(req.description ?? tool.description ?? '').slice(0, 800),
    examples: Array.isArray(req.examples) ? req.examples.map(String).slice(0, 8) : [],
    data: [],
    size: req.size,
    minSize: req.minSize,
    app: spec,
  }
  const name = String(req.name ?? '')
  const w = writeWidget(name, [
    { path: 'widget.json', text: JSON.stringify(meta, null, 2) },
    { path: 'index.html', text: html },
    { path: 'mock.json', text: JSON.stringify({ props: {}, toolResult: mock.toolResult }, null, 2) },
  ])
  return { name, title: meta.title, resource, wants, ...(w?.error ? { error: w.error } : {}) }
}

/**
 * A call from an app widget on a screen: its own tool with its saved arguments
 * when it loads (tool null), or another tool on the same server that its view
 * asks for. The window passes these on; only approved app widgets get them.
 */
async function appCall(widget: string, screen: string | null, tool: string | null, args: unknown, ask: Ask) {
  const w = widgets().find((x) => x.id === widget)
  if (!w?.app || !w.approved) throw new Error('That isn’t an approved app.')
  const c = appConnection(w.app, screen)
  const name = tool ?? w.app.tool
  const t = (await toolsOf(c)).find((x) => x.name === name)
  if (!t) throw new Error(`${c.name} has no tool called ${name} any more.`)
  // a view may only call its server's tools that are open to apps
  if (tool !== null && !visibilityOf(t).includes('app')) throw new Error(`${c.name} doesn’t let its apps call ${name}.`)
  const input = tool === null ? w.app.args : plain(args)
  // anything that might change something in their account is the person's call
  if (t.annotations?.readOnlyHint !== true) {
    // it's the widget asking, not the agent, so the card says so
    const r = await ask(`${c.name}: ${name}`, input, undefined, c.name, `The ${w.title} widget`)
    if (!r.allow) throw new Error(r.message ?? 'The person said no.')
  }
  return withSignIn(c, (m) => m.call(name, input))
}

/** A host's site: example.com for app.example.com, example.co.nz for app.example.co.nz. */
function siteOf(host: string) {
  const parts = host.toLowerCase().split(':')[0].split('.')
  const n = parts.length >= 3 && parts.at(-1)!.length === 2 && /^(co|com|org|net|ac|gov|govt|edu|school)$/.test(parts.at(-2)!) ? 3 : 2
  return parts.slice(-n).join('.')
}

/**
 * A link an app widget asks mine to open (ui/open-link): to its own server's
 * site (an app at mcp.excalidraw.com may open excalidraw.com), or anywhere
 * any widget may open one. https only, in the browser.
 */
function appOpen(widget: string, url: string) {
  const w = widgets().find((x) => x.id === widget)
  if (!w?.app || !w.approved) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  const site = siteOf(new URL(w.app.server).host)
  const host = u.host.toLowerCase()
  if (host === site || host.endsWith(`.${site}`)) {
    void shell.openExternal(u.toString())
    return true
  }
  return openLink(u.toString())
}

/** The window's way in for app widgets. Needs the same ask as agents, so it's wired with it. */
export function wireAppCalls(ask: Ask) {
  ipcMain.handle('connections:app-call', async (_e, widget: string, screen: string | null, tool: string | null, args: unknown) => {
    try {
      return { ok: true, value: await appCall(String(widget), typeof screen === 'string' && screen ? screen : null, typeof tool === 'string' ? tool : null, args, ask) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.handle('connections:app-open', (_e, widget: string, url: string) => appOpen(String(widget), String(url)))
}

// --- for agents -------------------------------------------------------------------------

function reachedBy(w: Way) {
  if (w.kind === 'local') return 'programs on this computer: call { command, args, cwd?, format? }'
  if (w.kind === 'mcp') return `MCP tools at ${w.url}`
  const writes = writesOf(w)
  return `web API at ${w.base.includes('{{') ? '(the person’s address)' : w.base}${writes.length ? `; can change things with ${writes.join(', ')} (the person OKs each)` : ''}`
}

/** How calls with the person's details are made, and where those details live, in words an agent can repeat. */
export function secretsBrief(): string {
  const v = vaultState().paired
  return v
    ? `The person keeps their tokens and keys in their vault, "${v.name}" at ${v.host}, not on this computer. mine makes every call for you (connection_call, sources, MCP connections): it sends the request to the vault with the connection named instead of its details, and the vault adds the token, checks the host is one the connection allows, forwards it to the service and passes the answer back. Nothing on this computer, you included, can read those tokens. Only connections that run programs on this computer (kind local) skip the vault. Pairing with or forgetting the vault is only the person's click in Settings, Secrets.`
    : `The person's tokens and keys are kept encrypted by mine on this computer (no vault is paired; one can be in Settings, Secrets). mine makes every call for you (connection_call, sources, MCP connections) and adds the details itself, sending them only to that connection's own hosts. You never see them.`
}

/** What an agent sees: no secrets, no tokens, just what's there and what's left to do. */
export function agentView(at: string | null = showing) {
  const all = connectionsState()
  const connections = all.connections.filter((c) => onScreen(c, at))
  const st = { ...all, connections, sources: all.sources.filter((s) => connections.some((c) => c.id === s.connection)) }
  const screen = at ? loadScreens().find((s) => s.id === at) : undefined
  return {
    secrets: { vault: all.vault, how: secretsBrief() },
    ...(screen ? { screen: `${screen.name}. These are its connections. Other screens have their own, which you can’t see or use from here.` } : {}),
    services: st.services.map((s) => ({ id: s.id, name: s.name, what: s.what, group: s.group, ways: s.ways.map((w) => ({ index: w.index, label: w.label, kind: w.kind, ready: w.ready, ...(w.why ? { why: w.why } : {}) })), readyMadeSources: Object.values(s.sources ?? {}).flat().map((x) => x.title) })),
    connections: st.connections.map((c) => ({
      id: c.id,
      name: c.name,
      service: c.service,
      status: c.status,
      account: c.account,
      error: c.error,
      reachedBy: reachedBy(c.way),
      stepsLeft: stepsLeft(c),
      fields: c.fields,
    })),
    sources: st.sources.map(({ id, connection, title, into, every, approved, lastRun, lastError, count }) => ({ id, connection, title, into, every, approved, lastRun, lastError, count })),
    standardCollections: STANDARD_COLLECTIONS,
  }
}

/** A line or two per connection for the start of every agent run, so it knows what the person's own data already holds. */
export function dataBrief(at: string | null = showing): string {
  const v = agentView(at)
  const lines = v.connections
    .filter((c) => c.status === 'connected')
    .map((c) => {
      const srcs = v.sources.filter((s) => s.connection === c.id && s.approved)
      const syncing = srcs.map((s) => `${s.title} into "${s.into}"${s.count != null ? ` (${s.count} items` : ' ('}${s.lastRun ? `, last synced ${new Date(s.lastRun).toISOString()}` : ', not synced yet'})`)
      return `- ${c.name}${c.account ? ` (${c.account})` : ''}: ${syncing.length ? `syncing ${syncing.join('; ')}` : 'connected, nothing syncing; ask it live with connection_call'}`
    })
  // where the secrets are is told on every screen, connected or not, so no agent goes looking for it
  const how = `How mine reaches the person's services: ${v.secrets.how}`
  if (!lines.length) return how
  return `What the person's own data holds right now${v.screen ? ` (screen ${v.screen.split('.')[0]})` : ''}:\n${lines.join('\n')}\n\n${how}`
}

/**
 * A kind of change the person can OK once and for all (connections/grants.ts),
 * offered on the ask card for a change through a web API. path: this call's,
 * so other calls waiting that fit go through too.
 */
export type GrantOffer = { connection: string; name: string; method: GrantVerb; pattern: string; path: string; job?: string; jobTitle?: string }

/**
 * who: what the card says is asking, when it isn't the agent (an app widget).
 * extra.once: no folder rule ever covers it, or is offered ("Always allow" in a folder);
 * extra.grant: offer a standing approval for this kind of call instead.
 * grant on the answer: the standing approval the person made, or that let it through.
 */
type Ask = (
  tool: string,
  input: unknown,
  run?: string,
  outside?: string,
  who?: string,
  extra?: { once?: boolean; grant?: GrantOffer },
) => Promise<{ allow: boolean; message?: string; grant?: string }>

/** Which job a run works for, if it's a job's worker (index.ts wires it to main/jobs.ts). */
type JobOf = (run?: string) => { id: string; title: string } | undefined

async function agentCommand(c: Connection, req: Record<string, unknown>, ask: Ask) {
  const call = checkCommand(req)
  const where = call.cwd ? ` in ${call.cwd}` : ''
  const r = await ask('Bash', { command: commandLine(call), description: `A test run for ${c.name}, through mine${where}` }, req.run ? String(req.run) : undefined)
  if (!r.allow) throw new Error(r.message ?? 'The person said no.')
  return runCommand(call)
}

async function agentCall(req: Record<string, any>, ask: Ask, jobOf: JobOf) {
  const c = seen(String(req.connection ?? ''), screenFor(req))
  if (c.status !== 'connected') throw new Error(`${c.name} isn’t connected yet. The person has ${stepsLeft(c)} step(s) left on its checklist.`)
  if (c.way.kind === 'local') return agentCommand(c, req, ask)
  if (c.way.kind === 'mcp') {
    const tool = String(req.tool ?? '')
    if (!toolCache.has(c.id)) toolCache.set(c.id, await mcpFor(c).tools())
    const t = toolCache.get(c.id)!.find((x) => x.name === tool)
    if (!t || !visibilityOf(t).includes('model')) throw new Error(`${c.name} has no tool called ${tool}. See connection_tools.`)
    // anything that might change something in their account is the person's call
    if (t.annotations?.readOnlyHint !== true) {
      const r = await ask(`${c.name}: ${tool}`, req.args ?? {}, req.run ? String(req.run) : undefined, c.name)
      if (!r.allow) throw new Error(r.message ?? 'The person said no.')
    }
    return callService(c, { tool, args: req.args ?? {} })
  }
  // the verb, not method: the pipe's envelope uses method for its own name
  const method = String(req.verb || 'GET').toUpperCase()
  if (method === 'GET') {
    if (req.body !== undefined || req.files !== undefined || req.bodyFile !== undefined) throw new Error('A GET has no body or files.')
    if (req.headers !== undefined) throw new Error('Extra headers go with changes only.')
    return callService(c, { path: String(req.path ?? ''), query: req.query, format: req.format })
  }
  return agentWrite(c, method, req, ask, jobOf)
}

/**
 * A change through a web API connection: only a verb its way lists, and only
 * after the person says yes to this exact call. "Allow all" never covers it.
 */
async function agentWrite(c: Connection, method: string, req: Record<string, any>, ask: Ask, jobOf: JobOf) {
  const allowed = writesOf(c.way)
  if (!(WRITE_VERBS as readonly string[]).includes(method)) throw new Error(`method is GET or one of ${WRITE_VERBS.join(', ')}.`)
  if (!allowed.includes(method as WriteVerb))
    throw new Error(allowed.length ? `${c.name} can only change things with ${allowed.join(', ')}.` : `${c.name} only reads: its connection doesn’t list any verbs that change things.`)
  const path = String(req.path ?? '')
  if (!path) throw new Error('Give the path to send it to.')
  const query = req.query ? Object.fromEntries(Object.entries(record(req.query)).map(([k, v]) => [k, String(v)])) : undefined
  // everything is checked before anyone is asked, so a refused call sends nothing
  const headers = extraHeaders(c, req.headers)
  const files = req.files === undefined ? undefined : checkFiles(c, req.files)
  const fields = req.fields === undefined ? undefined : checkFormFields(req.fields)
  if (files && req.body !== undefined) throw new Error('Send body or files, not both. Extra text parts go in fields.')
  if (fields && !files) throw new Error('fields are the text parts that go with files. Without files, send a JSON body.')
  if (req.bodyFile !== undefined && (files || req.body !== undefined)) throw new Error('Send one of body, bodyFile or files.')
  // read once, before anyone is asked: what the person OKs is exactly what's sent
  const fromFile = req.bodyFile === undefined ? undefined : readBodyFile(req.bodyFile)
  if (files && vaultOn()) await vaultTakesUploads()

  const run = req.run ? String(req.run) : undefined
  const job = jobOf(run)
  const names = (files ?? []).map((f) => f.name)
  const standing = grantFor(c.id, method, path, job?.id)
  let used = standing?.id
  if (!standing) {
    const shown = files
      ? { files: files.map((f) => ({ field: f.field, name: f.name, size: sizeText(f.size) })), ...(fields ? { fields } : {}), ...(headers ? { headers } : {}) }
      : fromFile
        ? { bodyFile: fromFile.path, size: sizeText(fromFile.size), starts: fromFile.starts, ...(headers ? { headers } : {}) }
        : { ...(headers ? { headers } : {}), ...(req.body !== undefined ? { body: req.body } : {}) }
    const r = await ask(`${c.name}: ${method} ${path}`, shown, run, c.name, undefined, { once: true, grant: offerFor(c, method, path, job) })
    if (!r.allow) throw new Error(r.message ?? 'The person said no.')
    used = r.grant
  }
  const once = async (fresh: boolean) =>
    apiWrite({
      send: sender(c, fresh),
      method: method as WriteVerb,
      path,
      query,
      headers,
      ...(files ? { form: await formOf(files, fields) } : fromFile ? { body: fromFile.text, long: true } : { body: req.body }),
    })
  let result: unknown
  try {
    result = await once(false)
  } catch (err) {
    // an expired sign-in gets one refresh; a change is never retried for anything else
    if (!((err as { status?: number }).status === 401 && c.way.auth === 'oauth' && tokensOf(c)?.refresh)) throw err
    result = await once(true)
  }
  if (used) {
    const g = grantFor(c.id, method, path, job?.id)
    if (g) logUse(g, { method, path, files: fromFile ? [basename(fromFile.path)] : names, job: job?.id })
  }
  return result
}

/** A standing approval to offer on the card: the call with its ids as *, or just this path if that's too broad. Never for deletes. */
function offerFor(c: Connection, method: string, path: string, job?: { id: string; title: string }): GrantOffer | undefined {
  if (!(GRANT_VERBS as readonly string[]).includes(method) || !grantablePath(path)) return undefined
  const pattern = [suggestPattern(path), path].find((p) => !ruleProblem(method, p))
  if (!pattern) return undefined
  return { connection: c.id, name: c.name, method: method as GrantVerb, pattern, path, ...(job ? { job: job.id, jobTitle: job.title } : {}) }
}

/** Ask for standing approvals a job needs, once, before it starts. Returns the ones the person OKed (made by addGrantsForJob). */
export function checkJobGrants(raw: unknown, screen: string | null): Omit<GrantOffer, 'path' | 'job' | 'jobTitle'>[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 10) throw new Error('approvals is a list of up to 10 { connection, method, path } rules.')
  return raw.map((x) => {
    const o = record(x)
    const c = seen(String(o.connection ?? ''), screen)
    const method = String(o.method ?? '').toUpperCase()
    const pattern = String(o.path ?? '')
    if (!writesOf(c.way).includes(method as WriteVerb)) throw new Error(`${c.name} can’t change things with ${method || 'that'}: connection_tools says which verbs it can.`)
    const problem = ruleProblem(method, pattern)
    if (problem) throw new Error(problem)
    return { connection: c.id, name: c.name, method: method as GrantVerb, pattern }
  })
}

/** Only after the person OKed them on the job's card. */
export function addGrantsForJob(rules: Omit<GrantOffer, 'path' | 'job' | 'jobTitle'>[], job: string) {
  for (const r of rules) addGrant({ ...r, job })
}

// --- file uploads ---------------------------------------------------------------------

type FilePart = { field: string; path: string; name: string; size: number; type: string }

const PART_NAME = /^[A-Za-z0-9_.[\]-]{1,60}$/
const mb = (n: number) => n * 1024 * 1024
const sizeText = (n: number) => (n >= mb(1) ? `${(n / mb(1)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function checkUploads(raw: unknown): Uploads | undefined {
  const u = record(raw)
  const headers = Array.isArray(u.headers) ? u.headers.map(String) : []
  const bad = headers.find((h) => !allowedExtraHeader(h))
  if (bad) throw new Error(`uploads.headers may only list X- headers that aren’t about auth, so not ${bad}.`)
  const cap = (v: unknown, max: number) => (v === undefined ? undefined : Math.max(1, Math.min(max, Math.round(Number(v) || 0))))
  const out: Uploads = { ...(headers.length ? { headers: headers.slice(0, 5) } : {}) }
  const f = cap(u.maxFileMB, 500)
  const t = cap(u.maxTotalMB, 1000)
  if (f) out.maxFileMB = f
  if (t) out.maxTotalMB = t
  return Object.keys(out).length ? out : undefined
}

/** Jira and Confluence want X-Atlassian-Token on uploads, however the connection was made. */
const ATLASSIAN_HOSTS = /(^|\.)atlassian\.net$|^api\.atlassian\.com$/i

/** What a connection allows for uploads and extra headers, or null for one that can't change things. */
function uploadsOf(c: Connection) {
  if (c.way.kind !== 'api' || !writesOf(c.way).length) return null
  // mine's own services: what its catalogue says now, not when it was connected
  const now = catalogue.find((s) => s.id === c.service)?.ways[c.wayIndex ?? -1]
  const u: Uploads = { ...(c.way.uploads ?? {}), ...(now?.kind === 'api' ? (now.uploads ?? {}) : {}) }
  const headers = new Set((u.headers ?? []).filter(allowedExtraHeader))
  if (hostsOf(c).some((h) => ATLASSIAN_HOSTS.test(h))) headers.add('X-Atlassian-Token')
  return {
    files: writesOf(c.way).some((v) => v === 'POST' || v === 'PUT'),
    headers: [...headers],
    maxFileMB: u.maxFileMB ?? UPLOAD_DEFAULTS.maxFileMB,
    maxTotalMB: u.maxTotalMB ?? UPLOAD_DEFAULTS.maxTotalMB,
  }
}

/** A caller's extra headers: only ones the connection allows, never auth or cookies. */
function extraHeaders(c: Connection, raw: unknown): Record<string, string> | undefined {
  if (raw === undefined) return undefined
  const given = record(raw)
  const allowed = uploadsOf(c)?.headers ?? []
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(given)) {
    if (/^(authorization|proxy-authorization|cookie)$/i.test(k)) throw new Error(`mine adds ${c.name}’s own auth to every call, so a call can’t set ${k}.`)
    const name = allowed.find((a) => a.toLowerCase() === k.toLowerCase())
    if (!name) throw new Error(allowed.length ? `${c.name} only takes these extra headers: ${allowed.join(', ')}.` : `${c.name} doesn’t take any extra headers.`)
    const value = String(v)
    if (value.length > 200 || /[\r\n\0]/.test(value) || looksSecret(k, value)) throw new Error(`The ${k} header’s value isn’t one mine will send.`)
    out[name] = value
  }
  return Object.keys(out).length ? out : undefined
}

/** Inside mine's own folder: its secrets, approvals and the person's data. Never uploaded. */
function inMine(real: string) {
  let root = app.getPath('userData')
  try {
    root = realpathSync(root)
  } catch {
    /* not there: compare as it is */
  }
  const r = relative(root.toLowerCase(), real.toLowerCase())
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** Each file an agent asks to upload, checked before anything is asked or sent. */
function checkFiles(c: Connection, raw: unknown): FilePart[] {
  const u = uploadsOf(c)
  if (!u?.files) throw new Error(`${c.name} can’t take files: it needs to be a web API connection that can POST or PUT.`)
  if (!Array.isArray(raw) || !raw.length) throw new Error('files is a list of { field, path, name? }, one per file.')
  if (raw.length > UPLOAD_DEFAULTS.files) throw new Error(`Send up to ${UPLOAD_DEFAULTS.files} files in one call.`)
  let total = 0
  const parts = raw.map((x): FilePart => {
    const o = record(x)
    const field = o.field === undefined ? 'file' : String(o.field)
    if (!PART_NAME.test(field)) throw new Error(`${field} isn’t a part name mine will send. Use letters, digits, _ . - [ ].`)
    const given = String(o.path ?? '')
    if (!given || !isAbsolute(given)) throw new Error(`Give each file’s full path${given ? `, not ${given}` : ''}.`)
    let real: string
    let size: number
    try {
      real = realpathSync(given)
      const st = statSync(real)
      if (!st.isFile()) throw new Error(`${given} isn’t a file.`)
      size = st.size
    } catch (err) {
      throw new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? `${given} isn’t there.` : (err as Error).message)
    }
    if (inMine(real)) throw new Error(`${given} is in mine’s own folder, which is never uploaded.`)
    const name = o.name === undefined ? basename(real) : String(o.name)
    if (!name || name.length > 200 || /[\\/\0\r\n"]/.test(name) || name === '.' || name === '..') throw new Error(`${name || 'That'} isn’t a file name mine will send.`)
    const ext = extname(real).slice(1).toLowerCase()
    const named = extname(name).slice(1).toLowerCase()
    const kinds = Object.keys(UPLOAD_TYPES).join(', ')
    if (!UPLOAD_TYPES[ext]) throw new Error(`${basename(real)}: mine only uploads ${kinds}.`)
    if (named !== ext && !(UPLOAD_TYPES[named] && UPLOAD_TYPES[named] === UPLOAD_TYPES[ext])) throw new Error(`${name} should keep its file’s .${ext} ending.`)
    if (size > mb(u.maxFileMB)) throw new Error(`${name} is ${sizeText(size)}; ${c.name} takes files up to ${u.maxFileMB} MB.`)
    total += size
    return { field, path: real, name, size, type: UPLOAD_TYPES[ext] }
  })
  if (total > mb(u.maxTotalMB)) throw new Error(`Together they’re ${sizeText(total)}; one call to ${c.name} takes up to ${u.maxTotalMB} MB. Send them in a few calls.`)
  return parts
}

/** The biggest bodyFile: well inside what a vault's /call holds in memory. */
const BODY_FILE_MB = 20

/**
 * A change's JSON body, read by mine from a .json file on disk (bodyFile), so a big one
 * (a whole agent session for a trajectory model) never passes through the agent. Same
 * rules as uploads: a full path, never inside mine's own folder. It must parse as JSON;
 * it's sent as written, and nothing in it is filled.
 */
function readBodyFile(raw: unknown): { path: string; text: string; size: number; starts: string } {
  const given = typeof raw === 'string' ? raw : ''
  if (!given || !isAbsolute(given)) throw new Error(`bodyFile is the full path of a .json file${given ? `, not ${given}` : ''}.`)
  let real: string
  let size: number
  try {
    real = realpathSync(given)
    const st = statSync(real)
    if (!st.isFile()) throw new Error(`${given} isn’t a file.`)
    size = st.size
  } catch (err) {
    throw new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? `${given} isn’t there.` : (err as Error).message)
  }
  if (inMine(real)) throw new Error(`${given} is in mine’s own folder, which is never uploaded.`)
  if (extname(real).toLowerCase() !== '.json') throw new Error(`bodyFile is a .json file, not ${basename(real)}.`)
  if (size > mb(BODY_FILE_MB)) throw new Error(`${basename(real)} is ${sizeText(size)}; a bodyFile can be up to ${BODY_FILE_MB} MB.`)
  const text = readFileSync(real, 'utf8').replace(/^﻿/, '')
  try {
    JSON.parse(text)
  } catch {
    throw new Error(`${basename(real)} isn’t valid JSON.`)
  }
  const starts = text.length > 300 ? `${text.slice(0, 300)}…` : text
  return { path: real, text, size, starts }
}

/**
 * Where to write a call's answer instead of handing it back (responseFile), so a long one
 * never passes through the agent: a .json file in a folder that's already there, never
 * inside mine's own folder. It's written whole, replacing what was there.
 */
function checkResponseFile(raw: unknown): string {
  const given = typeof raw === 'string' ? raw : ''
  if (!given || !isAbsolute(given)) throw new Error(`responseFile is the full path of a .json file to write${given ? `, not ${given}` : ''}.`)
  if (extname(given).toLowerCase() !== '.json') throw new Error(`responseFile is a .json file, not ${basename(given)}.`)
  let folder: string
  try {
    folder = realpathSync(dirname(given))
    if (!statSync(folder).isDirectory()) throw new Error(`${dirname(given)} isn’t a folder.`)
  } catch (err) {
    throw new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? `${dirname(given)} isn’t there.` : (err as Error).message)
  }
  const target = join(folder, basename(given))
  if (inMine(target)) throw new Error(`${given} is in mine’s own folder, which agents never write to.`)
  try {
    // a link could lead the write anywhere, so only a plain file (or none yet)
    const st = lstatSync(target)
    if (!st.isFile()) throw new Error(`${given} isn’t a plain file.`)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  return target
}

function checkFormFields(raw: unknown): Record<string, string> {
  const o = record(raw)
  const entries = Object.entries(o)
  if (entries.length > 20) throw new Error('Up to 20 fields.')
  for (const [k, v] of entries) {
    if (!PART_NAME.test(k)) throw new Error(`${k} isn’t a part name mine will send.`)
    if (typeof v !== 'string' || v.length > 10_000) throw new Error(`fields.${k} is a string of up to 10,000 characters.`)
  }
  return o as Record<string, string>
}

/** The multipart body, built afresh for each try: its files are read from disk as it's sent. */
function formOf(files: FilePart[], fields?: Record<string, string>) {
  return multipart(fields ?? {}, files)
}

async function agentTools(req: Record<string, any>) {
  const c = seen(String(req.connection ?? ''), screenFor(req))
  if (c.status !== 'connected') throw new Error(`${c.name} isn’t connected yet.`)
  if (c.way.kind === 'mcp') {
    const tools = await mcpFor(c).tools()
    toolCache.set(c.id, tools)
    broadcast()
    return tools
      .filter((t) => visibilityOf(t).includes('model'))
      .map((t) => {
        const app = uiResourceOf(t)
        return { name: t.name, description: t.description?.slice(0, 600), readOnly: t.annotations?.readOnlyHint ?? null, inputSchema: t.inputSchema, ...(app ? { app } : {}) }
      })
  }
  if (c.way.kind === 'local')
    return {
      kind: 'programs on this computer',
      run: 'connection_call { connection, command, args, cwd?, format? } runs one once (the person OKs it) so you can see its output.',
      formats: { json: 'one JSON value, or several in a row (a paginated CLI)', jsonl: 'one JSON value per line', lines: 'plain text, one item per line' },
    }
  const s = catalogue.find((x) => x.id === c.service)
  const index = c.wayIndex ?? -1
  const writes = writesOf(c.way)
  const up = uploadsOf(c)
  return {
    kind: writes.length ? `web API: reads with GET; changes with ${writes.join(', ')}, each one after the person says yes, or under a standing approval they gave` : 'web API (GET only)',
    ...(writes.length ? { change: `connection_call { connection, method: "${writes[0]}", path, body } makes one change, after the person OKs it. A body too big to write out goes as bodyFile: the full path of a .json file, up to ${BODY_FILE_MB} MB, that mine reads and sends as is. Sources only read.` } : {}),
    ...(up
      ? {
          uploads: up.files
            ? `Yes. connection_call { connection, method: "POST", path, files: [{ field: "file", path: "<full path>", name? }], fields?, headers? } sends them as multipart/form-data; mine reads each file from disk itself. Up to ${up.maxFileMB} MB a file and ${up.maxTotalMB} MB a call, ${UPLOAD_DEFAULTS.files} files at most, only ${Object.keys(UPLOAD_TYPES).join(', ')}. Not with body.`
            : 'No: files need POST or PUT.',
          extraHeaders: up.headers.length ? up.headers : 'none',
          standingApprovals:
            'Each change asks the person unless a standing approval they gave covers it (connection, verb and path pattern; never deletes). A job can ask for the ones it needs up front: job_start approvals.',
        }
      : {}),
    ...(s?.examples?.length ? { examples: s.examples } : {}),
    base: c.way.base.includes('{{') ? fill(c.way.base, c.fields) : c.way.base,
    hosts: hostsOf(c),
    readyMadeSources: index >= 0 ? s?.sources?.[index] ?? [] : [],
  }
}

// --- logos ------------------------------------------------------------------------------

let logoCache: Record<string, string> | undefined

/** Each service's real logo as a data URI, read once. They're only ever shown in an <img>. */
function logos() {
  if (logoCache) return logoCache
  const types: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png' }
  logoCache = {}
  for (const s of catalogue) {
    const ext = s.logo?.split('.').pop() ?? ''
    if (!s.logo || !types[ext] || s.logo.includes('/') || s.logo.includes('\\')) continue
    try {
      logoCache[s.id] = `data:${types[ext]};base64,${readFileSync(join(servicesDir(), 'logos', s.logo)).toString('base64')}`
    } catch {
      /* no logo: it shows its initial */
    }
  }
  return logoCache
}

// --- wiring -------------------------------------------------------------------------------

/** Widgets may open links, but only to the person's own services. */
export function openLink(url: string) {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  const ok = store.connections.some((c) => [...(c.opens ?? []), ...hostsOf(c)].some((h) => hostMatches(u.host, h)))
  if (ok) void shell.openExternal(u.toString())
  return ok
}

export function wireConnections(win: () => BrowserWindow | undefined) {
  getWin = win
  loadCatalogue()
  load()
  schedule()
  // catch up after a while closed, without slowing the start
  setTimeout(() => {
    for (const s of store.sources) {
      const due = (runOf(s.id).lastRun ?? 0) + s.every * 60_000 < Date.now()
      if (due && sourceInfo(s).approved && store.connections.find((c) => c.id === s.connection)?.status === 'connected') void runSource(s.id).catch(() => {})
    }
  }, 8000)

  const h = (name: string, fn: (...a: any[]) => unknown) =>
    ipcMain.handle(`connections:${name}`, async (_e, ...args) => {
      try {
        return { ok: true, value: await fn(...args) }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    })
  ipcMain.handle('connections:list', () => connectionsState())
  ipcMain.handle('connections:logos', () => logos())
  h('add', (service: string, way?: number, screen?: string) =>
    addService(String(service), 'person', { way: typeof way === 'number' ? way : undefined, ...(typeof screen === 'string' && screen ? { screens: [screen] } : {}) }).id,
  )
  h('attach', (id: string, screen: string) => attach(String(id), String(screen)))
  h('detach', (id: string, screen: string) => detach(String(id), String(screen)))
  h('forget-screen', (screen: string) => forgetScreen(String(screen)))
  ipcMain.handle('connections:showing', (_e, screen: string | null) => setShowing(typeof screen === 'string' && screen ? screen : null))
  h('use-way', (id: string, index: number) => useWay(String(id), Number(index)))
  h('remove', (id: string) => removeConnection(String(id)))
  h('set-field', (id: string, key: string, value: string) => setField(String(id), String(key), String(value ?? '')))
  h('vault-connect', (id: string) => connectInVault(String(id)))
  h('tick', (id: string, step: string, done: boolean) => tick(String(id), String(step), !!done))
  h('sign-in', (id: string) => startSignIn(String(id)))
  h('cancel-sign-in', () => cancelSignIn())
  h('test', (id: string) => test(String(id)))
  // the person adding one of mine's ready-made sources: their click is the approval
  h('add-source', (connection: string, title: string) => {
    const c = find(String(connection))
    const s = catalogue.find((x) => x.id === c.service)
    const index = c.wayIndex ?? -1
    const def = (index >= 0 ? s?.sources?.[index] ?? [] : []).find((x) => x.title === title)
    if (!def) throw new Error('There’s no ready-made source like that.')
    return saveSource({ ...def, connection: c.id }, 'person').id
  })
  // only ever from the Approve button
  h('approve-source', (id: string) => approveSource(String(id)))
  h('remove-source', (id: string) => removeSource(String(id)))
  h('sync', (connection?: string) => syncAll(connection ? String(connection) : undefined))
  ipcMain.handle('connections:open', (_e, url: string) => openLink(String(url)))
}

/** What mine's MCP server (run by the agent) can ask for, over the pipe. */
export function connectionsPipe(ask: Ask, jobOf: JobOf) {
  return {
    // each run works with the screen it started on (pinRun), not whichever is in view now
    connections: (req: Record<string, any>) => agentView(screenFor(req)),
    suggestConnection: async (req: Record<string, any>) => {
      // one mine doesn't know shows its own logo, so the person can tell what it is
      const own = async () => {
        if (!req.logo) throw new Error('Give logo: the https address of the service’s logo, or its website, so the person can see which service this is.')
        return addCustom({ ...req, logo: await fetchLogo(String(req.logo)) }, here(screenFor(req)))
      }
      const c = req.service ? addService(String(req.service), 'agent', { why: req.why, way: typeof req.way === 'number' ? req.way : undefined, fields: req.fields, screens: here(screenFor(req)) }) : await own()
      return { id: c.id, name: c.name, status: c.status, steps: c.steps.map((s) => s.label), stepsLeft: stepsLeft(c) }
    },
    connectionTools: (req: Record<string, any>) => agentTools(req),
    connectionCall: async (req: Record<string, any>) => {
      // checked before the call, so a bad path never costs one
      const out = req.responseFile === undefined ? undefined : checkResponseFile(req.responseFile)
      const v = await agentCall(req, ask, jobOf)
      const text = typeof v === 'string' ? v : JSON.stringify(v)
      if (out) {
        writeFileSync(out, text)
        return `Saved the answer (${sizeText(Buffer.byteLength(text))}) to ${out}.`
      }
      return text.length > 20_000 ? `${text.slice(0, 20_000)}\n… (cut at 20,000 characters; ask for less)` : text
    },
    saveSource: (req: Record<string, any>) => (seen(String(req.connection ?? ''), screenFor(req)), saveSource(req, 'agent')),
    saveAppWidget: (req: Record<string, any>) => saveAppWidget(req),
    removeSource: (req: Record<string, any>) => (ownSource(String(req.id ?? ''), screenFor(req)), removeSource(String(req.id ?? ''))),
    syncSource: (req: Record<string, any>) => (ownSource(String(req.id ?? ''), screenFor(req)), runSource(String(req.id ?? ''))),
    hiddenSources: (req: Record<string, any>) => [...hiddenSources(screenFor(req))],
  }
}
