import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import { GRANT_VERBS, grantablePath, pathMatches, type Grant, type GrantUse, type GrantVerb, type GrantsState } from '@shared/connections'
import { approve, forget, hashOf, isApproved } from '../approvals'

// Standing approvals: the person OKs a kind of change through a connection
// once ("POST to /rest/api/3/issue/*/attachments on Jira"), for one job or
// until they revoke it. An agent's call that fits runs without asking, and
// every one is logged for the person to see.
//
// Rules this file keeps:
// - A grant is only ever made from the person's click on an ask card. Never
//   from an agent, a command or the pipe.
// - Each grant is signed like any approval (approvals.ts), so one written into
//   the file by anything else covers nothing.
// - Deletes are never covered, and a grant covers only its connection, its
//   verb and paths that fit its pattern segment for segment. The one wider
//   kind is job-wide (everything): every POST, PUT and PATCH one job's workers
//   make, through any connection, and it ends with the job.
// - Revoking is always safe, so a command may do it.

type JobHooks = { alive(job: string): { title: string } | undefined }

let getWin: () => BrowserWindow | undefined = () => undefined
let jobs: JobHooks = { alive: () => undefined }
let store: { grants: Grant[]; log: GrantUse[] } | null = null

const file = () => join(app.getPath('userData'), 'connection-grants.json')
const MAX_LOG = 500

function load() {
  if (store) return store
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8'))
    store = { grants: Array.isArray(raw.grants) ? raw.grants : [], log: Array.isArray(raw.log) ? raw.log : [] }
  } catch {
    store = { grants: [], log: [] }
  }
  return store
}

function save() {
  const s = load()
  mkdirSync(app.getPath('userData'), { recursive: true })
  const tmp = `${file()}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ grants: s.grants, log: s.log.slice(-MAX_LOG) }, null, 1))
  renameSync(tmp, file())
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send('grants:changed', grantsState())
}

// a job-wide one signs its kind too, so no narrow grant can be edited into one
const hashFor = (g: Pick<Grant, 'connection' | 'method' | 'pattern' | 'job' | 'everything'>) =>
  hashOf(JSON.stringify([g.connection, g.method, g.pattern, g.job ?? null, ...(g.everything ? ['everything'] : [])]))
const signed = (g: Grant) => isApproved('grant', g.id, hashFor(g))
/** In force: signed, and its job (if it has one) still going. */
const live = (g: Grant) => signed(g) && (!g.job || !!jobs.alive(g.job))

export function grantsState(): GrantsState {
  const s = load()
  return { grants: s.grants.filter(signed).map((g) => ({ ...g, live: live(g) })), log: s.log.slice(-200).reverse() }
}

/** Why a rule can't be granted, or null if it can. Narrow enough to read at a glance. */
export function ruleProblem(method: string, pattern: string): string | null {
  if (!(GRANT_VERBS as readonly string[]).includes(method)) return `A standing approval covers ${GRANT_VERBS.join(', ')}, never ${method || 'that'}. Deletes always ask.`
  if (!grantablePath(pattern.replace(/\*/g, 'x'))) return `${pattern} isn’t a path mine can match: start with /, no query, no .. and no encoded slashes.`
  const parts = pattern.split('/').slice(1)
  if (parts.some((p) => p.includes('*') && p !== '*')) return 'A * stands for a whole segment, like /issue/*/attachments.'
  const fixed = parts.filter((p) => p !== '*').length
  if (fixed < 2 || fixed <= parts.length - fixed) return `${pattern} is too broad: most of its segments must be fixed.`
  return null
}

/** Only from the person's click on an ask card (permissions.ts, or a job's up-front ask). */
export function addGrant(g: { connection: string; name: string; method: GrantVerb; pattern: string; job?: string }): Grant {
  const problem = ruleProblem(g.method, g.pattern)
  if (problem) throw new Error(problem)
  const s = load()
  const had = s.grants.find((x) => x.connection === g.connection && x.method === g.method && x.pattern === g.pattern && (x.job ?? null) === (g.job ?? null) && signed(x))
  if (had) return had
  const grant: Grant = {
    id: `g${randomBytes(5).toString('hex')}`,
    connection: g.connection,
    name: g.name,
    method: g.method,
    pattern: g.pattern,
    ...(g.job ? { job: g.job, jobTitle: jobs.alive(g.job)?.title } : {}),
    createdAt: Date.now(),
    uses: 0,
  }
  approve('grant', grant.id, hashFor(grant))
  s.grants.push(grant)
  save()
  return grant
}

/**
 * Only from the person's click on an ask card ("Allow all changes for this
 * job"): every POST, PUT and PATCH the job's workers make, through any
 * connection, until the job ends. Never deletes.
 */
export function addJobWideGrant(job: string): Grant {
  const title = jobs.alive(job)?.title
  if (!title) throw new Error('That job has ended.')
  const s = load()
  const had = s.grants.find((x) => x.everything && x.job === job && signed(x))
  if (had) return had
  const grant: Grant = {
    id: `g${randomBytes(5).toString('hex')}`,
    connection: '*',
    name: 'Every connection',
    method: '*',
    pattern: '*',
    everything: true,
    job,
    jobTitle: title,
    createdAt: Date.now(),
    uses: 0,
  }
  approve('grant', grant.id, hashFor(grant))
  s.grants.push(grant)
  save()
  return grant
}

/** Revoke one, or all of them (no id). Always safe. */
export function revokeGrant(id?: string): number {
  const s = load()
  const gone = s.grants.filter((g) => !id || g.id === id)
  for (const g of gone) forget('grant', g.id)
  s.grants = s.grants.filter((g) => !gone.includes(g))
  if (gone.length) save()
  return gone.length
}

/** Revoke every grant of a connection that's gone. */
export function revokeFor(connection: string) {
  for (const g of load().grants.filter((x) => x.connection === connection)) revokeGrant(g.id)
}

/** The live grant that covers this call, if one does. job: the job of the run making it, if it's a job's worker. */
export function grantFor(connection: string, method: string, path: string, job?: string): Grant | null {
  if (!(GRANT_VERBS as readonly string[]).includes(method)) return null
  const fits = (g: Grant) =>
    g.everything
      ? !!job && g.job === job && g.connection === '*' && g.method === '*' && grantablePath(path)
      : g.connection === connection && g.method === method && (!g.job || g.job === job) && pathMatches(g.pattern, path)
  return load().grants.find((g) => fits(g) && live(g)) ?? null
}

/** Log a call a grant let through. */
export function logUse(g: Grant, call: { method: string; path: string; files: string[]; job?: string }) {
  const s = load()
  const now = Date.now()
  const kept = s.grants.find((x) => x.id === g.id)
  if (kept) {
    kept.uses++
    kept.lastUsed = now
  }
  s.log.push({ at: now, grant: g.id, connection: g.connection, method: call.method, path: call.path, files: call.files.slice(0, 50), ...(call.job ? { job: call.job, jobTitle: jobs.alive(call.job)?.title } : {}) })
  if (s.log.length > MAX_LOG) s.log = s.log.slice(-MAX_LOG)
  save()
}

export function wireGrants(win: () => BrowserWindow | undefined, hooks: JobHooks) {
  getWin = win
  jobs = hooks
  ipcMain.handle('grants:list', () => grantsState())
  // revoking is always safe; there's no IPC that makes one
  ipcMain.handle('grants:revoke', (_e, id?: string) => {
    revokeGrant(typeof id === 'string' && id ? id : undefined)
    return grantsState()
  })
}
