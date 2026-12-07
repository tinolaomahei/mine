import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { app, ipcMain, Notification, type BrowserWindow } from 'electron'
import type { AgentEvent } from '@shared/ipc'
import { isRemote } from '@shared/computers'
import {
  CRASH_LIMIT,
  CRASH_WINDOW_MS,
  FINISHED,
  ITEM_ENDED,
  JOB_DEFAULTS,
  jobStateText,
  type Checkpoint,
  type Cleanup,
  type Job,
  type JobAction,
  type JobItem,
  type JobLogKind,
  type JobLogLine,
  type JobSettings,
  type JobView,
} from '@shared/jobs'
import { data } from './data-store'
import { getSettings, setSettings } from './settings'

// The job engine. A job is owned here, in mine's main process, and kept on disk
// (userData/jobs/<id>.json, with an append-only <id>.log beside it), so closing
// the conversation that started it, or mine itself, doesn't end it. Each item
// gets a worker agent of its own. A worker that dies is restarted from the
// item's last checkpoint, backing off, and a job that keeps crashing stalls and
// tells the person rather than looping. A watchdog looks at any worker that's
// gone quiet, and "running" is only ever shown with a recent heartbeat.

/** How mine starts and watches a worker; wired in index.ts so a worker gets everything a conversation's agent does. */
export type JobDeps = {
  start(w: { runId: string; harness: string; folder: string; screen: string | null; prompt: string; agent: string; job: Job }, emit: (e: AgentEvent) => void): Promise<void>
  cancel(runId: string): void
  pid(runId: string): number | undefined
  /** Is this run asking the person something right now? */
  asking(runId: string): boolean
  /** Ask the person before running a cleanup command, as for an agent's own shell command. */
  ask(tool: string, input: unknown, folder: string, agent: string): Promise<{ allow: boolean }>
}

type Worker = {
  runId: string
  job: string
  item: string
  startedAt: number
  heartbeat: number
  doing: string
  said: string
  error?: string
  /** Why mine itself ended it, so its end isn't taken for a crash. */
  ending?: 'pause' | 'cancel' | 'skip' | 'retry' | 'quit'
  /** The watchdog looked and hasn't heard from it since. */
  suspect?: boolean
  /** The watchdog gave up on it; whatever its run does now is ignored. */
  dropped?: boolean
}

const MAX_LOG = 300
const dir = () => join(app.getPath('userData'), 'jobs')
const userDir = () => app.getPath('userData')

const jobs = new Map<string, Job>()
const logs = new Map<string, JobLogLine[]>()
const workers = new Map<string, Worker>()
/** Back-off before an item's worker is started again, by job:item. */
const waits = new Map<string, NodeJS.Timeout>()
/** Why an item's last worker stopped, for the next one's prompt, by job:item. */
const why = new Map<string, string>()
/** Jobs running their cleanup: they hold their resources until it's done. */
const cleaning = new Map<string, string[]>()
let meta = { seq: 0, seen: 0 }
let deps: JobDeps | undefined
let getWin: () => BrowserWindow | undefined = () => undefined
let quitting = false

export const jobSettings = (): JobSettings => ({ ...JOB_DEFAULTS, ...(getSettings().jobs ?? {}) })
const watchdogMs = () => Math.max(1, jobSettings().watchdogMinutes) * 60_000
const key = (job: string, item: string) => `${job}:${item}`

// --- on disk ------------------------------------------------------------------------

function writeAtomic(file: string, text: string) {
  mkdirSync(dir(), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

function save(j: Job) {
  writeAtomic(join(dir(), `${j.id}.json`), JSON.stringify(j, null, 1))
  changed()
}

const saveMeta = () => writeAtomic(join(dir(), 'jobs.json'), JSON.stringify(meta))

function load() {
  mkdirSync(dir(), { recursive: true })
  try {
    const m = JSON.parse(readFileSync(join(dir(), 'jobs.json'), 'utf8'))
    meta = { seq: Number(m.seq) || 0, seen: Number(m.seen) || 0 }
  } catch {
    /* first time */
  }
  for (const f of readdirSync(dir())) {
    if (!/^j[0-9a-f]+\.json$/.test(f)) continue
    try {
      const j = JSON.parse(readFileSync(join(dir(), f), 'utf8')) as Job
      jobs.set(j.id, j)
      const lines = readFileSync(join(dir(), `${j.id}.log`), 'utf8').trim().split('\n').slice(-MAX_LOG)
      logs.set(j.id, lines.flatMap((l) => { try { return [JSON.parse(l) as JobLogLine] } catch { return [] } }))
    } catch {
      /* a half-written file, or no log yet */
    }
  }
}

function log(j: Job, kind: JobLogKind, text: string, item?: string) {
  const line: JobLogLine = { seq: ++meta.seq, at: Date.now(), job: j.id, ...(item ? { item } : {}), kind, text: text.slice(0, 2000) }
  mkdirSync(dir(), { recursive: true })
  appendFileSync(join(dir(), `${j.id}.log`), JSON.stringify(line) + '\n')
  const l = logs.get(j.id) ?? []
  l.push(line)
  logs.set(j.id, l.slice(-MAX_LOG))
  saveMeta()
}

// --- what the window and agents see ---------------------------------------------------

function view(j: Job): JobView {
  const mine = [...workers.values()].filter((w) => w.job === j.id && !w.dropped)
  return {
    ...j,
    live: j.state === 'running' && !!j.heartbeat && Date.now() - j.heartbeat < watchdogMs() && mine.some((w) => !w.suspect),
    asking: mine.filter((w) => deps?.asking(w.runId)).map((w) => w.item),
    doing: Object.fromEntries(mine.map((w) => [w.item, w.doing])),
    log: (logs.get(j.id) ?? []).slice(-40),
  }
}

export const jobViews = () => [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).map(view)

const ago = (t?: number) => {
  if (!t) return 'never'
  const s = Math.round((Date.now() - t) / 1000)
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`
}
const counts = (j: Job) => {
  const n = (s: string) => j.items.filter((i) => i.state === s).length
  return [`${n('done')} done`, n('failed') && `${n('failed')} failed`, n('waiting') && `${n('waiting')} waiting on a person`, n('skipped') && `${n('skipped')} skipped`, `${j.items.length} items`]
    .filter(Boolean)
    .join(', ')
}
const current = (j: Job) => j.items.find((i) => i.state === 'running') ?? j.items.find((i) => i.state === 'pending')

/** One job, as a few honest lines. */
function describe(v: JobView) {
  const at = current(v)
  const state =
    v.state === 'running'
      ? v.asking.length
        ? 'running, waiting on the person to answer a question'
        : v.live
          ? `running (last heartbeat ${ago(v.heartbeat)})`
          : `NOT confirmed running: no heartbeat since ${ago(v.heartbeat)}; the watchdog is checking it`
      : jobStateText(v)
  return [
    `- ${v.title} (${v.id}): ${state}${v.reason ? `. ${v.reason}` : ''}${v.reason === counts(v) ? '' : `. ${counts(v)}`}. Restarts: ${v.restarts}.`,
    at && !FINISHED.includes(v.state) ? `  Current item: ${at.title}${at.key ? ` [${at.key}]` : ''}${at.checkpoint ? `, at step "${at.checkpoint.step}"` : ''}${v.doing[at.id] ? `, doing ${v.doing[at.id]}` : ''}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/** For agents: what's really going on, from here, never from memory. */
export function jobsReport(id?: string) {
  const vs = jobViews().filter((v) => (id ? v.id === id : true))
  if (!vs.length) return id ? `There's no job ${id}.` : 'No jobs.'
  if (id)
    return [
      describe(vs[0]),
      'Items:',
      ...vs[0].items.map((i) => `  ${i.id} ${i.title}${i.key ? ` [${i.key}]` : ''}: ${i.state}${i.note ? `, ${i.note}` : ''}${i.checkpoint ? `; checkpoint "${i.checkpoint.step}": next ${i.checkpoint.next} ${JSON.stringify(i.checkpoint.refs)}` : ''}`),
      'Recent log:',
      ...vs[0].log.slice(-15).map((l) => `  ${new Date(l.at).toLocaleTimeString()} ${l.text}`),
    ].join('\n')
  return vs.slice(0, 12).map(describe).join('\n')
}

/**
 * For a conversation's agent at the start of each run: every job that's going or
 * ended lately, and what happened since an agent last looked, so it never claims
 * a run is going when it isn't.
 */
export function jobsBrief(): string {
  const day = Date.now() - 24 * 3600_000
  const vs = jobViews().filter((v) => !FINISHED.includes(v.state) || (v.endedAt ?? 0) > day)
  // what changed, not the chatter: states, items ending, restarts, the watchdog, cleanup
  const told: JobLogKind[] = ['state', 'item', 'restart', 'watchdog', 'cleanup']
  const since = [...logs.values()].flat().filter((l) => l.seq > meta.seen && told.includes(l.kind)).sort((a, b) => a.seq - b.seq)
  meta.seen = meta.seq
  saveMeta()
  if (!vs.length && !since.length) return ''
  const title = (id: string) => jobs.get(id)?.title ?? id
  return [
    'mine jobs, as mine’s job engine reports them right now (the truth; don’t contradict it):',
    vs.length ? vs.map(describe).join('\n') : 'None going.',
    since.length
      ? `Since an agent last looked:\n${since.slice(-25).map((l) => `- ${new Date(l.at).toLocaleString()} ${title(l.job)}: ${l.text}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

let changeTimer: NodeJS.Timeout | undefined
/** Tell the window, and mirror every job into the "jobs" collection for the Jobs widget. */
function changed() {
  if (changeTimer) return
  changeTimer = setTimeout(() => {
    changeTimer = undefined
    const vs = jobViews()
    const w = getWin()
    if (w && !w.isDestroyed()) w.webContents.send('jobs:changed', vs)
    try {
      data.replace(
        userDir(),
        'jobs',
        vs.map((v) => ({
          id: v.id,
          title: v.title,
          state: v.state,
          stateText: jobStateText(v),
          reason: v.reason ?? '',
          heartbeat: v.heartbeat ?? null,
          watchdogMs: watchdogMs(),
          restarts: v.restarts,
          asking: v.asking,
          current: current(v)?.id ?? null,
          items: v.items.map((i) => ({ id: i.id, title: i.title, key: i.key ?? '', state: i.state, note: i.note ?? '', step: i.checkpoint?.step ?? '', doing: v.doing[i.id] ?? '' })),
          log: v.log.slice(-12).map((l) => ({ at: l.at, kind: l.kind, text: l.text })),
          createdAt: v.createdAt,
          endedAt: v.endedAt ?? null,
        })),
      )
    } catch (err) {
      console.error('Mirroring jobs failed:', err)
    }
  }, 400)
}

function notify(j: Job, title: string, body: string) {
  try {
    const n = new Notification({ title, body })
    n.on('click', () => {
      const w = getWin()
      if (!w || w.isDestroyed()) return
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
      w.webContents.send('jobs:open', j.id)
    })
    n.show()
  } catch {
    /* notifications aren't available here */
  }
}

// --- the queue --------------------------------------------------------------------------

function setState(j: Job, state: Job['state'], reason?: string) {
  if (j.state === state && j.reason === reason) return
  j.state = state
  j.reason = reason
  j.endedAt = FINISHED.includes(state) ? Date.now() : undefined
  const text = jobStateText({ state, live: true, asking: [] })
  log(j, 'state', `${text[0].toUpperCase()}${text.slice(1)}${reason ? `: ${reason}` : ''}.`)
  save(j)
}

/** Resources held now: by running jobs, and by ones still cleaning up. */
function held(except?: string) {
  const out = new Map<string, string>()
  for (const j of jobs.values()) if (j.id !== except && j.state === 'running') for (const r of j.resources) out.set(r, j.title)
  for (const [id, rs] of cleaning) if (id !== except) for (const r of rs) out.set(r, jobs.get(id)?.title ?? id)
  return out
}

const repos = new Map<string, string>()
/**
 * The repo a folder is in (the nearest folder above it with a .git), or the
 * folder itself when it isn't in one. Two jobs in the same repo would trip over
 * each other's branches and working tree, so a repo runs one job at a time.
 */
function repoOf(folder: string) {
  const known = repos.get(folder)
  if (known) return known
  let at = resolve(folder)
  let found = at
  for (;;) {
    if (existsSync(join(at, '.git'))) {
      found = at
      break
    }
    const up = dirname(at)
    if (up === at) break
    at = up
  }
  const id = process.platform === 'win32' ? found.toLowerCase() : found
  repos.set(folder, id)
  return id
}

/** Start what can start, and keep running jobs going. */
function tick() {
  if (quitting || !deps) return
  const s = jobSettings()
  const queued = [...jobs.values()].filter((j) => j.state === 'queued').sort((a, b) => a.createdAt - b.createdAt)
  for (const j of queued) {
    // one job per repo at a time; jobs in different repos run side by side
    const repo = repoOf(j.folder)
    const same = [...jobs.values()].find((x) => x.id !== j.id && (x.state === 'running' || cleaning.has(x.id)) && repoOf(x.folder) === repo)
    if (same) {
      const r = `waiting for “${same.title}”, which is working in the same repo`
      if (j.reason !== r) (j.reason = r), save(j)
      continue
    }
    const heavy = [...jobs.values()].filter((x) => x.state === 'running' && x.heavy).length
    if (j.heavy && heavy >= s.concurrency) {
      const r = `waiting for a free slot (${s.concurrency} heavy ${s.concurrency === 1 ? 'job' : 'jobs'} at once)`
      if (j.reason !== r) (j.reason = r), save(j)
      continue
    }
    const taken = held(j.id)
    const clash = j.resources.find((r) => taken.has(r))
    if (clash) {
      const r = `waiting for ${clash}, which “${taken.get(clash)}” holds`
      if (j.reason !== r) (j.reason = r), save(j)
      continue
    }
    j.startedAt ??= Date.now()
    j.heartbeat = Date.now()
    setState(j, 'running')
  }
  for (const j of jobs.values()) if (j.state === 'running') fill(j)
}

function fill(j: Job) {
  const busy = (i: JobItem) => [...workers.values()].some((w) => w.job === j.id && w.item === i.id && !w.dropped)
  // items that were running when their worker went (or mine restarted) come first
  const order = [...j.items.filter((i) => i.state === 'running'), ...j.items.filter((i) => i.state === 'pending')]
  // one backing off after a crash still holds its place, so "one at a time" stays one at a time
  const waiting = (i: JobItem) => waits.has(key(j.id, i.id))
  let free = j.itemsAtOnce - j.items.filter((i) => i.state === 'running' && (busy(i) || waiting(i))).length
  for (const i of order) {
    if (free <= 0) break
    if (busy(i) || waiting(i)) continue
    startItem(j, i)
    free--
  }
  const going = j.items.some((i) => i.state === 'running' || i.state === 'pending')
  if (!going && ![...workers.values()].some((w) => w.job === j.id && !w.dropped)) finish(j)
}

function prompt(j: Job, i: JobItem, n: number): string {
  const reason = why.get(key(j.id, i.id))
  const cp = i.checkpoint
  const recent = (logs.get(j.id) ?? []).filter((l) => !l.item || l.item === i.id).slice(-12)
  const others = j.items.filter((x) => x.id !== i.id)
  return [
    `Job: ${j.title} (${j.id})`,
    `Brief:\n${j.brief}`,
    `Your item (${n} of ${j.items.length}): ${i.title}${i.key ? ` [${i.key}]` : ''}${i.detail ? `\n${i.detail}` : ''}`,
    others.length ? `The job's other items, for context only (mine runs them): ${others.map((x) => `${x.title}${x.key ? ` [${x.key}]` : ''} (${x.state})`).join('; ')}` : '',
    cp || reason || i.attempts > 1
      ? [
          `This is attempt ${i.attempts} at this item.${reason ? ` The last worker stopped: ${reason}.` : ''}`,
          cp ? `Last checkpoint (${new Date(cp.at).toISOString()}):\n- step: ${cp.step}\n- done: ${cp.done}\n- next: ${cp.next}\n- refs: ${JSON.stringify(cp.refs)}` : 'No checkpoint was written, so check what’s already there (branches, PRs, files) before you start.',
          recent.length ? `Recent log:\n${recent.map((l) => `- ${new Date(l.at).toISOString()} ${l.text}`).join('\n')}` : '',
          'Carry on from there. Check each step is really done before moving past it, and don’t redo what is.',
        ]
          .filter(Boolean)
          .join('\n\n')
      : 'Start it now.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

function startItem(j: Job, i: JobItem) {
  if (!deps) return
  i.state = 'running'
  i.attempts += 1
  i.startedAt ??= Date.now()
  const runId = `job-${j.id}-${i.id}-${i.attempts}-${randomBytes(3).toString('hex')}`
  const w: Worker = { runId, job: j.id, item: i.id, startedAt: Date.now(), heartbeat: Date.now(), doing: 'starting', said: '' }
  workers.set(runId, w)
  const resumed = !!i.checkpoint || i.attempts > 1
  log(j, 'worker', `Started a worker on ${i.title}${resumed ? ' from its last checkpoint' : ''} (attempt ${i.attempts}).`, i.id)
  j.heartbeat = Date.now()
  const text = prompt(j, i, j.items.indexOf(i) + 1)
  why.delete(key(j.id, i.id))
  save(j)
  const d = deps
  Promise.resolve()
    .then(() => d.start({ runId, harness: j.harness, folder: j.folder, screen: j.screen, prompt: text, agent: `Job “${j.title}”`, job: j }, (e) => heard(w, e)))
    .catch((err: Error) => (w.error = err.message))
    .finally(() => ended(w))
}

function heard(w: Worker, e: AgentEvent) {
  if (w.dropped) return
  const now = Date.now()
  w.heartbeat = now
  const j = jobs.get(w.job)
  if (j) j.heartbeat = now
  if (w.suspect && j) {
    w.suspect = false
    log(j, 'watchdog', 'Heard from the worker again.', w.item)
  }
  if (e.type === 'tool') {
    const input = e.input as Record<string, unknown> | undefined
    const what = input?.command ?? input?.description ?? input?.file_path ?? input?.pattern
    w.doing = `${e.name.replace(/^mcp__mine__/, '')}${typeof what === 'string' ? `: ${what.slice(0, 80)}` : ''}`
  } else if (e.type === 'delta') w.said = (w.said + e.text).slice(-1500)
  else if (e.type === 'error') w.error = e.message
  changed()
}

function ended(w: Worker) {
  if (w.dropped || !workers.has(w.runId)) return
  workers.delete(w.runId)
  const j = jobs.get(w.job)
  const i = j?.items.find((x) => x.id === w.item)
  if (!j || !i) return
  if (quitting || w.ending === 'quit') return
  if (ITEM_ENDED.includes(i.state)) {
    // it reported how the item ended: on to the next
  } else if (w.ending === 'pause' || w.ending === 'cancel' || w.ending === 'retry') {
    i.state = 'pending'
    log(j, 'worker', `Stopped the worker on ${i.title} (${w.ending}).`, i.id)
    save(j)
  } else crash(j, i, w.error ? `it ended with an error: ${w.error.split('\n').slice(-2).join(' ')}` : 'it ended without reporting how the item went', w.said)
  tick()
}

function crash(j: Job, i: JobItem, reason: string, said?: string) {
  const now = Date.now()
  j.crashes = [...j.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now]
  if (said?.trim()) log(j, 'worker', `Its last words: ${said.trim().slice(-400)}`, i.id)
  log(j, 'restart', `The worker on ${i.title} stopped: ${reason}.`, i.id)
  why.set(key(j.id, i.id), reason)
  if (j.crashes.length >= CRASH_LIMIT) {
    i.state = 'pending'
    setState(j, 'stalled', `its worker stopped ${CRASH_LIMIT} times in ${CRASH_WINDOW_MS / 60_000} minutes, last because ${reason}`)
    notify(j, `“${j.title}” stalled`, `Its worker on ${i.title} keeps stopping. mine stopped restarting it. Say “retry the job” when it’s sorted.`)
    return
  }
  j.restarts += 1
  i.state = 'running' // started again by fill once the wait is over
  const delay = Math.min(60_000, 5_000 * 2 ** (j.crashes.length - 1))
  log(j, 'restart', `Restarting from the last checkpoint in ${Math.round(delay / 1000)} seconds.`, i.id)
  save(j)
  const k = key(j.id, i.id)
  clearTimeout(waits.get(k))
  waits.set(
    k,
    setTimeout(() => {
      waits.delete(k)
      tick()
    }, delay),
  )
}

function finish(j: Job) {
  if (FINISHED.includes(j.state)) return
  const n = (s: string) => j.items.filter((i) => i.state === s).length
  const summary = counts(j)
  if (n('waiting')) {
    setState(j, 'waiting', summary)
    notify(j, `“${j.title}” needs you`, j.items.filter((i) => i.state === 'waiting').map((i) => `${i.title}: ${i.note ?? 'waiting on a person'}`).join('\n'))
  } else if (n('failed') && !n('done')) {
    setState(j, 'failed', summary)
    notify(j, `“${j.title}” failed`, j.items.filter((i) => i.state === 'failed').map((i) => `${i.title}: ${i.note ?? ''}`).join('\n'))
  } else {
    setState(j, 'done', summary)
    notify(j, `“${j.title}” is finished`, summary)
  }
  void cleanUp(j)
  // its slot is free: the next job in the queue starts now, not on the next thing that happens
  void Promise.resolve().then(tick)
}

/** Run a job's cleanup, each command after the person's OK, then let its resources go. */
async function cleanUp(j: Job) {
  if (!j.cleanup.length || !deps) return
  cleaning.set(j.id, j.resources)
  try {
    for (const c of j.cleanup) {
      const line = [c.command, ...c.args].join(' ')
      log(j, 'cleanup', `Asking to run cleanup: ${line}`)
      save(j)
      const ok = await deps.ask('Bash', { command: line, description: `Clean up after the job “${j.title}”` }, c.cwd ?? j.folder, `Job “${j.title}”`).catch(() => ({ allow: false }))
      if (!ok.allow) {
        log(j, 'cleanup', `Didn’t run ${line}: the person said no.`)
        continue
      }
      const r = await new Promise<string>((done) =>
        execFile(c.command, c.args, { cwd: c.cwd ?? j.folder, windowsHide: true, timeout: 5 * 60_000, maxBuffer: 4 * 1024 * 1024 }, (err, out, errOut) =>
          done(err ? `failed: ${(errOut || err.message).trim().split('\n').slice(-3).join(' ')}` : `done${out.trim() ? `: ${out.trim().split('\n').slice(-2).join(' ')}` : ''}`),
        ),
      )
      log(j, 'cleanup', `${line}: ${r}`)
    }
  } finally {
    cleaning.delete(j.id)
    save(j)
    tick()
  }
}

// --- what people and agents can do -------------------------------------------------------------

export type NewJob = {
  title?: unknown
  brief?: unknown
  items?: unknown
  itemsAtOnce?: unknown
  heavy?: unknown
  resources?: unknown
  cleanup?: unknown
  folder?: unknown
  screen?: string | null
}

export function startJob(req: NewJob): JobView {
  const s = getSettings()
  const title = String(req.title ?? '').trim().slice(0, 120)
  const brief = String(req.brief ?? '').trim()
  if (!title) throw new Error('Give the job a title.')
  if (!brief) throw new Error('Give the job a brief: what it’s for and what “finished” means for each item.')
  const raw = Array.isArray(req.items) ? req.items : []
  if (!raw.length) throw new Error('Give the job its items, in order (one item for a single task).')
  if (raw.length > 100) throw new Error('A job takes up to 100 items.')
  if (!s.harness) throw new Error('Pick an agent in mine first.')
  // a worker reports its checkpoints and how each item went through mine's tools, which only Claude Code gets here
  if (s.harness !== 'claude') throw new Error('Jobs need Claude Code as the agent for now: its workers report through mine’s tools.')
  const folder = typeof req.folder === 'string' && req.folder ? req.folder : s.workdir
  if (isRemote(folder)) throw new Error('Jobs run on this computer for now. Switch to a folder here first.')
  if (!existsSync(folder)) throw new Error(`${folder} isn’t there.`)
  const items: JobItem[] = raw.map((x, n) => {
    const o = (x && typeof x === 'object' ? x : { title: String(x) }) as Record<string, unknown>
    const t = String(o.title ?? o.key ?? '').trim().slice(0, 200)
    if (!t) throw new Error(`Item ${n + 1} needs a title.`)
    return {
      id: `i${n + 1}`,
      title: t,
      ...(o.key ? { key: String(o.key).slice(0, 60) } : {}),
      ...(o.detail ? { detail: String(o.detail).slice(0, 8000) } : {}),
      state: 'pending',
      attempts: 0,
    }
  })
  const cleanup: Cleanup[] = (Array.isArray(req.cleanup) ? req.cleanup : []).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>
    const command = String(o.command ?? '').trim()
    if (!command || /[\s;&|<>]/.test(command)) throw new Error('A cleanup command is one program ("docker"), with its arguments in args, run without a shell.')
    if (!Array.isArray(o.args)) throw new Error(`Give ${command}’s arguments as a list of strings.`)
    return { command, args: o.args.map(String), ...(typeof o.cwd === 'string' && o.cwd ? { cwd: o.cwd } : {}) }
  })
  const j: Job = {
    id: `j${randomBytes(4).toString('hex')}`,
    title,
    brief: brief.slice(0, 20_000),
    items,
    state: 'queued',
    itemsAtOnce: Math.max(1, Math.min(8, Math.round(Number(req.itemsAtOnce) || 1))),
    heavy: req.heavy !== false,
    resources: (Array.isArray(req.resources) ? req.resources : []).map((r) => String(r).trim().toLowerCase()).filter(Boolean).slice(0, 20),
    cleanup,
    folder,
    harness: s.harness,
    screen: req.screen ?? null,
    crashes: [],
    restarts: 0,
    createdAt: Date.now(),
  }
  jobs.set(j.id, j)
  log(j, 'state', `Queued with ${items.length} ${items.length === 1 ? 'item' : 'items'}${j.itemsAtOnce > 1 ? `, ${j.itemsAtOnce} at a time` : ', one at a time'}.`)
  save(j)
  tick()
  return view(j)
}

/** Find a job from what a person or agent said: its id, or the only/latest one that fits. */
export function findJob(id?: string, can?: (j: Job) => boolean): Job {
  if (id) {
    const j = jobs.get(id) ?? [...jobs.values()].find((x) => x.title.toLowerCase() === id.toLowerCase())
    if (!j) throw new Error(`There’s no job ${id}.`)
    return j
  }
  const fits = [...jobs.values()].filter((j) => (can ? can(j) : true)).sort((a, b) => b.createdAt - a.createdAt)
  if (!fits.length) throw new Error('There’s no job that fits.')
  return fits[0]
}

function stopWorkers(j: Job, ending: Worker['ending'], item?: string) {
  for (const w of workers.values())
    if (w.job === j.id && (!item || w.item === item) && !w.dropped) {
      w.ending = ending
      deps?.cancel(w.runId)
    }
  for (const [k, t] of waits)
    if (k.startsWith(`${j.id}:`) && (!item || k === key(j.id, item))) {
      clearTimeout(t)
      waits.delete(k)
    }
}

export function controlJob(id: string | undefined, action: JobAction, itemId?: string): string {
  const live = (j: Job) => !FINISHED.includes(j.state)
  const j = findJob(
    id,
    action === 'resume' ? (x) => ['paused', 'stalled'].includes(x.state) : action === 'retry' ? (x) => x.items.some((i) => i.state !== 'done' && i.state !== 'skipped') : live,
  )
  const item = itemId ? j.items.find((i) => i.id === itemId || i.key === itemId || i.title.toLowerCase() === itemId.toLowerCase()) : undefined
  if (itemId && !item) throw new Error(`“${j.title}” has no item ${itemId}.`)
  switch (action) {
    case 'pause':
      if (!['queued', 'running', 'stalled'].includes(j.state)) return `“${j.title}” is ${jobStateText(view(j))}, so there’s nothing to pause.`
      stopWorkers(j, 'pause')
      for (const i of j.items) if (i.state === 'running' && ![...workers.values()].some((w) => w.job === j.id && w.item === i.id)) i.state = 'pending'
      setState(j, 'paused', 'paused by the person; it won’t resume on its own')
      tick()
      return `Paused “${j.title}”. It stays paused until you resume it.`
    case 'resume':
      if (!['paused', 'stalled'].includes(j.state)) return `“${j.title}” is ${jobStateText(view(j))}, not paused.`
      j.crashes = []
      setState(j, 'queued')
      tick()
      return `Resuming “${j.title}” from its last checkpoint${jobs.get(j.id)?.state === 'queued' ? ` once it can (${j.reason ?? 'queued'})` : ''}.`
    case 'cancel':
      if (FINISHED.includes(j.state)) return `“${j.title}” has already ended (${jobStateText(view(j))}).`
      stopWorkers(j, 'cancel')
      setState(j, 'cancelled', 'cancelled by the person')
      void cleanUp(j)
      tick()
      return `Cancelled “${j.title}”.`
    case 'retry': {
      const i = item ?? j.items.find((x) => x.state === 'running') ?? j.items.find((x) => x.state === 'failed' || x.state === 'waiting') ?? j.items.find((x) => x.state === 'pending')
      if (!i) return `“${j.title}” has nothing to retry.`
      stopWorkers(j, 'retry', i.id)
      i.state = 'pending'
      i.note = undefined
      i.endedAt = undefined
      why.set(key(j.id, i.id), 'the person asked to retry it')
      log(j, 'item', `Retrying ${i.title}, from its last checkpoint.`, i.id)
      j.crashes = []
      if (j.state !== 'running') setState(j, 'queued')
      else save(j)
      tick()
      return `Retrying ${i.title} in “${j.title}”.`
    }
    case 'skip': {
      const i = item ?? j.items.find((x) => x.state === 'running') ?? j.items.find((x) => x.state === 'pending')
      if (!i || ITEM_ENDED.includes(i.state)) return `“${j.title}” has nothing to skip.`
      i.state = 'skipped'
      i.note = 'skipped by the person'
      i.endedAt = Date.now()
      stopWorkers(j, 'skip', i.id)
      log(j, 'item', `Skipped ${i.title}.`, i.id)
      save(j)
      // a paused or stalled job with nothing left to do is finished, not paused
      if (j.state !== 'running' && !j.items.some((x) => !ITEM_ENDED.includes(x.state))) finish(j)
      tick()
      return `Skipped ${i.title} in “${j.title}”.`
    }
  }
  throw new Error(`Unknown action ${action}.`)
}

export function setJobSettings(patch: Partial<JobSettings>) {
  const next = { ...jobSettings() }
  if (patch.concurrency !== undefined) next.concurrency = Math.max(1, Math.min(8, Math.round(Number(patch.concurrency)) || 1))
  if (patch.watchdogMinutes !== undefined) next.watchdogMinutes = Math.max(1, Math.min(240, Math.round(Number(patch.watchdogMinutes)) || 10))
  if (patch.onStart === 'resume' || patch.onStart === 'ask') next.onStart = patch.onStart
  setSettings({ jobs: next })
  tick()
  changed()
  return next
}

// --- what a worker reports (through mine's MCP tools, tied to its run) --------------------------

function workerFor(runId: unknown): { w: Worker; j: Job; i: JobItem } {
  const w = workers.get(String(runId ?? ''))
  const j = w && jobs.get(w.job)
  const i = j?.items.find((x) => x.id === w!.item)
  if (!w || w.dropped || !j || !i) throw new Error('Only a job’s worker can report on it, and this run isn’t one (or mine has stopped it).')
  w.heartbeat = j.heartbeat = Date.now()
  return { w, j, i }
}

export const isWorker = (runId: unknown) => workers.has(String(runId ?? ''))
export const workerJob = (runId: unknown) => workers.get(String(runId ?? ''))?.job

/** A job that hasn't ended yet, for standing approvals that last as long as it does. */
export function jobAlive(id: string): { id: string; title: string; screen: string | null } | undefined {
  const j = jobs.get(id)
  return j && !FINISHED.includes(j.state) ? { id: j.id, title: j.title, screen: j.screen ?? null } : undefined
}

export function checkpoint(runId: unknown, req: Record<string, unknown>) {
  const { w, j, i } = workerFor(runId)
  const refs = Object.fromEntries(Object.entries((req.refs ?? {}) as Record<string, unknown>).slice(0, 20).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 400)]))
  const cp: Checkpoint = {
    step: String(req.step ?? '').slice(0, 200),
    done: String(req.done ?? '').slice(0, 4000),
    next: String(req.next ?? '').slice(0, 4000),
    refs: { ...(i.checkpoint?.refs ?? {}), ...refs },
    at: Date.now(),
  }
  if (!cp.step) throw new Error('Give step: where you are, in a few words.')
  i.checkpoint = cp
  w.doing = cp.step
  log(j, 'checkpoint', `${i.title}: ${cp.step}. Next: ${cp.next || '—'}`, i.id)
  save(j)
  return `Checkpoint kept for ${i.title}. If you stop, the next worker starts from here.`
}

export function reportItem(runId: unknown, req: Record<string, unknown>) {
  const { j, i } = workerFor(runId)
  const state = String(req.state ?? '')
  if (!['done', 'failed', 'waiting'].includes(state)) throw new Error('state is done, failed or waiting.')
  const note = String(req.note ?? '').trim().slice(0, 2000)
  if (state !== 'done' && !note) throw new Error('Say in note what went wrong, or what a person needs to do.')
  i.state = state as JobItem['state']
  i.note = note || undefined
  i.endedAt = Date.now()
  log(j, 'item', `${i.title}: ${state === 'done' ? 'done' : state === 'failed' ? 'failed' : 'waiting on a person'}${note ? `. ${note}` : ''}`, i.id)
  if (state === 'waiting') notify(j, `“${j.title}” needs you`, `${i.title}: ${note}`)
  save(j)
  const next = j.items.find((x) => x.state === 'pending')
  return `Recorded. ${next ? `mine moves on to ${next.title} itself.` : 'That was the last item.'} Stop now.`
}

export function workerLog(runId: unknown, text: unknown) {
  const { j, i } = workerFor(runId)
  const t = String(text ?? '').trim()
  if (!t) throw new Error('Give text.')
  log(j, 'note', t, i.id)
  save(j)
  return 'Logged.'
}

// --- the watchdog --------------------------------------------------------------------------------

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

let lastSaved = 0
function watch() {
  if (quitting || !deps) return
  const now = Date.now()
  for (const w of [...workers.values()]) {
    if (w.dropped || now - w.heartbeat < watchdogMs()) continue
    // waiting on the person's answer is quiet for a good reason
    if (deps.asking(w.runId)) continue
    const j = jobs.get(w.job)
    const i = j?.items.find((x) => x.id === w.item)
    if (!j || !i) continue
    const pid = deps.pid(w.runId)
    if (pid === undefined || !alive(pid)) {
      // gone: whatever its run says later no longer counts
      w.dropped = true
      workers.delete(w.runId)
      deps.cancel(w.runId)
      log(j, 'watchdog', `No word from the worker on ${i.title} for ${Math.round((now - w.heartbeat) / 60_000)} minutes, and its process is gone.`, i.id)
      crash(j, i, 'its process was gone (found by the watchdog)')
      continue
    }
    if (!w.suspect) {
      w.suspect = true
      log(j, 'watchdog', `No word from the worker on ${i.title} for ${Math.round((now - w.heartbeat) / 60_000)} minutes. Its process is still there, so it’s left to carry on, shown as quiet until it’s heard from.`, i.id)
      save(j)
    }
  }
  // heartbeats are kept now and then, not on every event
  if (now - lastSaved > 30_000) {
    lastSaved = now
    for (const j of jobs.values()) if (j.state === 'running') writeAtomic(join(dir(), `${j.id}.json`), JSON.stringify(j, null, 1))
  }
  tick()
  changed()
}

// --- wiring ----------------------------------------------------------------------------------------

export function wireJobs(win: () => BrowserWindow | undefined, d: JobDeps) {
  getWin = win
  deps = d
  load()
  // after mine (or the computer) restarted: what was running carries on, or waits for the person
  const was = [...jobs.values()].filter((j) => j.state === 'running')
  const ask = jobSettings().onStart === 'ask'
  for (const j of was) {
    for (const i of j.items) if (i.state === 'running') why.set(key(j.id, i.id), 'mine restarted (or the computer did) while it was working')
    if (ask) {
      for (const i of j.items) if (i.state === 'running') i.state = 'pending'
      setState(j, 'paused', 'mine restarted while it was running; say “resume the job” to carry on from its checkpoint')
    } else log(j, 'restart', 'mine restarted; carrying on from the last checkpoint.')
    save(j)
  }
  if (ask && was.length) notify(was[0], was.length === 1 ? `“${was[0].title}” is paused` : `${was.length} jobs are paused`, 'mine restarted while they were running. Resume them when you’re ready.')
  // a moment for the window and the agents to be found first
  setTimeout(tick, 4000)
  setInterval(watch, 60_000)
  changed()

  ipcMain.handle('jobs:list', () => jobViews())
  ipcMain.handle('jobs:control', (_e, id: string | null, action: JobAction, item?: string) => {
    try {
      return { ok: true, value: controlJob(id ?? undefined, action, item) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.handle('jobs:settings', (_e, patch?: Partial<JobSettings>) => (patch ? setJobSettings(patch) : jobSettings()))
}

/** mine is quitting: its workers stop with it, and the jobs stay as they were, to carry on next time. */
export function stopJobsForQuit() {
  quitting = true
  for (const w of workers.values()) {
    w.ending = 'quit'
    const j = jobs.get(w.job)
    if (j) log(j, 'worker', 'mine is quitting; the worker stops here and carries on from its checkpoint next time.', w.item)
  }
  for (const j of jobs.values()) writeAtomic(join(dir(), `${j.id}.json`), JSON.stringify(j, null, 1))
}
