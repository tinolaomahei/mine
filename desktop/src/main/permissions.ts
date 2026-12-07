import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import type { GrantOffer, PermissionAsk, PermissionChoice, PermissionRule } from '@shared/permissions'
import { pathMatches } from '@shared/connections'
import { ALL, QUESTION_TOOL, describeRule, questionsOf, ruleFor } from '@shared/permissions'

// When an agent wants to do something it needs the person's OK for (run
// `git fetch`, edit a file, fetch a page), Claude Code asks mine's MCP server,
// which asks here over the local pipe. The window shows the request and only
// the person's click answers it. "Always" remembers a narrow rule for that
// folder, so the same kind of thing goes through on its own next time.

const file = () => join(app.getPath('userData'), 'permissions.json')
// a folder on another computer is a location (ssh://devbox/home/x), kept exactly as it is
const key = (folder: string) => (folder.startsWith('ssh://') ? folder.replace(/\/+$/, '') : resolve(folder).toLowerCase())

let getWin: () => BrowserWindow | undefined = () => undefined
/** updatedInput replaces the tool's input: how a question's answers get back to the agent. grant: the standing approval that let it through. */
export type PermissionAnswer = { allow: boolean; message?: string; updatedInput?: unknown; grant?: string }

/**
 * Makes a standing approval from the person's click (connections/grants.ts); answers its id.
 * always: until revoked; job: this kind of call, for the job; job-all: every change the job makes, until it ends.
 */
export type GrantKind = 'always' | 'job' | 'job-all'
let makeGrant: (offer: GrantOffer, kind: GrantKind) => string = () => {
  throw new Error('Standing approvals aren’t ready.')
}
const pending = new Map<string, { ask: PermissionAsk; answer: (r: PermissionAnswer) => void }>()

function loadRules(): PermissionRule[] {
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8'))
    return Array.isArray(raw.rules) ? raw.rules.filter((r: PermissionRule) => r && typeof r.tool === 'string' && typeof r.folder === 'string') : []
  } catch {
    return []
  }
}

function saveRules(rules: PermissionRule[]) {
  const f = file()
  mkdirSync(dirname(f), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ rules }, null, 1))
  renameSync(tmp, f)
  send('permissions:rules', rules)
}

const send = (channel: string, value: unknown) => {
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send(channel, value)
}

/** Does a remembered rule already cover this? */
function covered(tool: string, input: unknown, folder: string, outside?: string) {
  const rules = loadRules()
  if (!outside && rules.some((r) => r.tool === ALL && key(r.folder) === key(folder))) return true
  const want = ruleFor(tool, input, folder)
  if (!want) return false
  return rules.some(
    (r) => key(r.folder) === key(folder) && r.tool === want.tool && (r.prefix ?? null) === (want.prefix ?? null) && (r.domain ?? null) === (want.domain ?? null),
  )
}

/**
 * Ask the person. Resolves when they click, or denies when the run ends first.
 * Anything a remembered rule covers goes straight through.
 */
/**
 * once: no folder rule covers it or is offered for it (a change in a connected
 * account); grant: the standing approval the card may offer instead.
 */
export function askPermission(req: {
  tool: string
  input: unknown
  runId?: string
  folder: string
  agent: string
  outside?: string
  once?: boolean
  grant?: GrantOffer
  job?: PermissionAsk['job']
}): Promise<PermissionAnswer> {
  const question = req.tool === QUESTION_TOOL
  // only the person can answer a question, so no rule lets one through
  if (!question && !req.once && covered(req.tool, req.input, req.folder, req.outside)) return Promise.resolve({ allow: true })
  if (question && !questionsOf(req.input).length) return Promise.resolve({ allow: false, message: 'There was no question in it to ask.' })
  const rule = req.once ? null : ruleFor(req.tool, req.input, req.folder)
  const ask: PermissionAsk = {
    id: randomUUID(),
    runId: req.runId ?? null,
    agent: req.agent,
    tool: req.tool,
    input: req.input,
    folder: req.folder,
    always: rule ? describeRule(rule) : null,
    ...(req.outside ? { outside: req.outside } : {}),
    ...(req.grant ? { grant: req.grant } : {}),
    ...(req.job ? { job: req.job } : {}),
    at: Date.now(),
  }
  return new Promise<PermissionAnswer>((answer) => {
    pending.set(ask.id, { ask, answer })
    send('permissions:ask', ask)
    // it's waiting on the person: get their attention if they're elsewhere
    const w = getWin()
    if (w && !w.isDestroyed() && !w.isFocused()) w.flashFrame(true)
  })
}

/** Is this run waiting on the person's answer right now? */
export const isAsking = (runId: string) => [...pending.values()].some((p) => p.ask.runId === runId)

/** A run ended (finished, failed or stopped): anything it was still asking is moot. */
export function dropPermissions(runId: string) {
  for (const [id, p] of pending)
    if (p.ask.runId === runId) {
      pending.delete(id)
      p.answer({ allow: false, message: 'The run ended before the person answered.' })
      send('permissions:drop', id)
    }
}

export function wirePermissions(win: () => BrowserWindow | undefined, grant?: typeof makeGrant) {
  getWin = win
  if (grant) makeGrant = grant
  ipcMain.handle('permissions:list', () => [...pending.values()].map((p) => p.ask))
  // only ever from the window: the person clicking Allow, Always or Deny
  ipcMain.handle('permissions:answer', (_e, id: string, choice: PermissionChoice) => {
    const p = pending.get(String(id))
    if (!p) return false
    // a question is answered with its answers (permissions:reply), or dismissed
    if (p.ask.tool === QUESTION_TOOL && choice !== 'deny') return false
    pending.delete(p.ask.id)
    if (p.ask.tool === QUESTION_TOOL) {
      p.answer({ allow: false, message: 'The person dismissed the question without answering. Ask them in your reply instead, or carry on with your best judgement and say what you chose.' })
      send('permissions:drop', p.ask.id)
      win()?.flashFrame(false)
      return true
    }
    // a standing approval for this kind of change, and anything else waiting that it covers
    if (choice === 'grant' || choice === 'grant-job' || choice === 'grant-job-all') {
      const offer = p.ask.grant
      const forJob = choice !== 'grant'
      const wide = choice === 'grant-job-all'
      if (!offer || (forJob && !offer.job)) return false
      let id: string
      try {
        id = makeGrant(offer, wide ? 'job-all' : forJob ? 'job' : 'always')
      } catch {
        return false
      }
      pending.delete(p.ask.id)
      p.answer({ allow: true, grant: id })
      send('permissions:drop', p.ask.id)
      for (const [other, q] of pending) {
        const g = q.ask.grant
        if (!g) continue
        // job-wide: every change that job is waiting on, on any connection
        if (wide ? g.job !== offer.job : g.connection !== offer.connection || g.method !== offer.method || !pathMatches(offer.pattern, g.path)) continue
        if (forJob && g.job !== offer.job) continue
        pending.delete(other)
        q.answer({ allow: true, grant: id })
        send('permissions:drop', other)
      }
      win()?.flashFrame(false)
      return true
    }
    if (choice === 'always') {
      const rule = ruleFor(p.ask.tool, p.ask.input, p.ask.folder)
      if (rule && !covered(p.ask.tool, p.ask.input, p.ask.folder, p.ask.outside)) saveRules([...loadRules(), rule])
    }
    // "all" is about the folder; for something in another account it's just this once
    if (choice === 'all' && !p.ask.outside) {
      const folder = p.ask.folder
      if (!loadRules().some((r) => r.tool === ALL && key(r.folder) === key(folder))) saveRules([...loadRules(), { folder, tool: ALL }])
      // everything else already waiting in that folder goes through too
      for (const [other, q] of pending)
        if (other !== p.ask.id && !q.ask.outside && q.ask.tool !== QUESTION_TOOL && key(q.ask.folder) === key(folder)) {
          pending.delete(other)
          q.answer({ allow: true })
          send('permissions:drop', other)
        }
    }
    const allow = choice !== 'deny'
    p.answer(allow ? { allow } : { allow, message: 'The person said no. Ask them what they’d like instead, or find another way.' })
    send('permissions:drop', p.ask.id)
    win()?.flashFrame(false)
    return true
  })
  // only ever from the window: the person answering an agent's question
  ipcMain.handle('permissions:reply', (_e, id: string, answers: unknown) => {
    const p = pending.get(String(id))
    if (!p || p.ask.tool !== QUESTION_TOOL) return false
    const qs = questionsOf(p.ask.input)
    const given = (answers && typeof answers === 'object' ? answers : {}) as Record<string, unknown>
    // keyed by each question's own text, as the agent expects; every one needs an answer
    const out: Record<string, string> = {}
    for (const q of qs) {
      const a = given[q.question]
      if (typeof a !== 'string' || !a.trim()) return false
      out[q.question] = a.trim().slice(0, 2000)
    }
    pending.delete(p.ask.id)
    const input = p.ask.input && typeof p.ask.input === 'object' ? (p.ask.input as Record<string, unknown>) : {}
    p.answer({ allow: true, updatedInput: { ...input, answers: out } })
    send('permissions:drop', p.ask.id)
    win()?.flashFrame(false)
    return true
  })
  ipcMain.handle('permissions:rules', () => loadRules())
  // turning "allow all" off is always safe, so a command can do it too
  ipcMain.handle('permissions:stop-all', (_e, folder: string) => {
    const keep = loadRules().filter((r) => !(r.tool === ALL && key(r.folder) === key(String(folder))))
    saveRules(keep)
    return keep
  })
  ipcMain.handle('permissions:forget', (_e, folder?: string) => {
    const keep = folder ? loadRules().filter((r) => key(r.folder) !== key(folder)) : []
    saveRules(keep)
    return keep
  })
}
