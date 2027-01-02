import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, Notification } from 'electron'
import { eventFits, type BusEvent } from '@shared/bus'
import { fill, fillText, truthy } from '@shared/expr'
import { checkReaction, describeStep, needsApproval, type Reaction, type ReactionInfo, type ReactionStep } from '@shared/mobile'
import { approve, forget, hashOf, isApproved } from './approvals'
import { listenToBus, sendEvent } from './bus'
import { dataCall } from './data-store'

// Reactions: what mine does when an event happens. An agent writes one
// ("when lights.toggle happens, run toggle-lights"). One that only touches
// mine's own data or shows something works straight away, since the agent could
// do that anyway. One that runs a command, calls a connection or speaks to the
// agent does nothing until the person OKs exactly what it does, and again after
// any change.

type Saved = Reaction & { screen: string | null; createdAt: number }
type Run = { lastRun?: number; lastError?: string }

export type ReactionDeps = {
  command: (name: string, params: Record<string, string>) => Promise<{ ok: true; say?: string } | { ok: false; error: string }>
  /** A call through a connection, as an agent would make it: a change still asks the person. */
  request: (step: ReactionStep, title: string, screen: string | null) => Promise<unknown>
  ask: (text: string) => void
  open: (page: string) => void
  /** Ask the person to OK it; true once they have. */
  approval: (title: string, on: string, steps: string[]) => Promise<boolean>
  changed: () => void
  /** Tell whoever set it off how it went. */
  done: (ev: BusEvent, data: Record<string, unknown>) => void
}

const MAX = 200
const DEEPEST = 4
/** Events one reaction may have waiting while it's busy. */
const WAITING = 20

const file = () => join(app.getPath('userData'), 'mobile', 'reactions.json')
let list: Saved[] = []
let deps: ReactionDeps
const runs = new Map<string, Run>()
const queues = new Map<string, { n: number; tail: Promise<void> }>()

const hash = (r: Saved) => hashOf(JSON.stringify([r.id, r.title, r.on, r.when ?? null, r.do, r.screen]))
const ready = (r: Saved) => !needsApproval(r) || isApproved('reaction', r.id, hash(r))

function save() {
  mkdirSync(dirname(file()), { recursive: true })
  const tmp = `${file()}.tmp`
  writeFileSync(tmp, JSON.stringify({ reactions: list }, null, 1))
  renameSync(tmp, file())
  deps.changed()
}

export const reactions = (): ReactionInfo[] =>
  list.map(({ id, title, on, when, do: steps, ...r }) => ({
    id,
    title,
    on,
    ...(when ? { when } : {}),
    do: steps,
    steps: steps.map(describeStep),
    needsOk: !ready({ id, title, on, when, do: steps, ...r }),
    ...runs.get(id),
  }))

export function saveReaction(raw: Record<string, unknown>, screen: string | null): { id: string; waiting: boolean } {
  const errors = checkReaction(raw)
  if (errors.length) throw new Error(`That reaction isn’t right:\n- ${errors.join('\n- ')}`)
  const r: Saved = {
    id: String(raw.id),
    title: String(raw.title).trim().slice(0, 100),
    on: String(raw.on),
    ...(raw.when ? { when: String(raw.when) } : {}),
    do: JSON.parse(JSON.stringify(raw.do)),
    screen,
    createdAt: Date.now(),
  }
  if (JSON.stringify(r).length > 64 * 1024) throw new Error('A reaction is at most 64 KB.')
  if (!list.some((x) => x.id === r.id) && list.length >= MAX) throw new Error(`There are ${MAX} reactions already. Remove some first.`)
  list = [...list.filter((x) => x.id !== r.id), r]
  runs.delete(r.id)
  save()
  if (ready(r)) return { id: r.id, waiting: false }
  // the card asks about exactly this version; one saved over it asks for itself
  const asked = hash(r)
  void deps.approval(r.title, r.on, r.do.map(describeStep)).then((yes) => {
    const now = list.find((x) => x.id === r.id)
    if (!yes || !now || hash(now) !== asked) return
    approve('reaction', r.id, asked)
    deps.changed()
  })
  return { id: r.id, waiting: true }
}

/** Only ever from the window: the person clicking Approve, having been shown `steps`. */
export function approveReaction(id: string, steps: string[]) {
  const r = list.find((x) => x.id === id)
  if (!r) throw new Error('There’s no reaction like that.')
  if (JSON.stringify(r.do.map(describeStep)) !== JSON.stringify(steps)) throw new Error('It changed since you looked. Check it again.')
  approve('reaction', r.id, hash(r))
  deps.changed()
}

export function removeReaction(id: string) {
  if (!list.some((r) => r.id === id)) return false
  list = list.filter((r) => r.id !== id)
  forget('reaction', id)
  runs.delete(id)
  save()
  return true
}

async function step(s: ReactionStep, r: Saved, scope: Record<string, unknown>, depth: number): Promise<unknown> {
  const f = fill(s, scope) as ReactionStep
  const dir = app.getPath('userData')
  switch (s.do) {
    case 'run': {
      const params = Object.fromEntries(Object.entries((f.params ?? {}) as Record<string, unknown>).flatMap(([k, v]) => (v === null || v === undefined ? [] : [[k, String(v)]])))
      const out = await deps.command(String(f.command), params)
      if (!out.ok) throw new Error(out.error)
      return out.say ?? null
    }
    case 'request':
      return deps.request(f, r.title, r.screen)
    case 'ask':
      deps.ask(String(f.text))
      return null
    case 'notify':
      new Notification({ title: String(f.title), body: f.text === undefined ? '' : String(f.text) }).show()
      return null
    case 'put':
      return dataCall(dir, 'put', [f.collection, f.doc])
    case 'patch':
      return dataCall(dir, 'patch', [f.collection, f.id, f.fields])
    case 'remove':
      return dataCall(dir, 'remove', [f.collection, f.id])
    case 'emit':
      sendEvent(f.event, f.data, { kind: 'reaction', id: r.id, name: r.title }, { depth: depth + 1 })
      return null
    case 'open':
      deps.open(String(f.page))
      return null
  }
  throw new Error(`mine can’t ${s.do}.`)
}

async function react(r: Saved, ev: BusEvent, depth: number) {
  // looked up again: it may have been changed, or taken away, while this waited
  const now = list.find((x) => x.id === r.id)
  if (!now || !ready(now)) return
  const scope: Record<string, unknown> = { event: { ...ev }, result: null }
  try {
    for (const s of now.do) scope.result = await step(s, now, scope, depth)
    runs.set(now.id, { lastRun: Date.now() })
    deps.done(ev, { ok: true, result: scope.result ?? null, reaction: now.id })
  } catch (err) {
    const error = (err as Error).message
    runs.set(now.id, { lastRun: Date.now(), lastError: error })
    deps.done(ev, { ok: false, error, reaction: now.id })
  }
  deps.changed()
}

export function wireReactions(d: ReactionDeps) {
  deps = d
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8'))
    list = (Array.isArray(raw.reactions) ? raw.reactions : []).filter((r: unknown) => {
      const { screen: _s, createdAt: _c, ...def } = (r ?? {}) as Saved
      return !checkReaction(def).length
    })
  } catch {
    list = []
  }
  listenToBus((ev, { depth }) => {
    for (const r of list) {
      if (!eventFits(r.on, ev.name)) continue
      if (r.when && !truthy(fillText(r.when, { event: { ...ev } }))) continue
      if (!ready(r)) {
        deps.done(ev, { ok: false, error: `“${r.title}” is waiting for your OK in mine on your computer.`, reaction: r.id })
        continue
      }
      if (depth >= DEEPEST) {
        runs.set(r.id, { ...runs.get(r.id), lastError: 'Stopped: reactions were setting each other off.' })
        deps.changed()
        continue
      }
      // one at a time each, in order, so two quick taps don't race
      const q = queues.get(r.id) ?? { n: 0, tail: Promise.resolve() }
      if (q.n >= WAITING) {
        deps.done(ev, { ok: false, error: 'It’s still busy with the last ones.', reaction: r.id })
        continue
      }
      q.n++
      q.tail = q.tail.then(() => react(r, ev, depth)).finally(() => void q.n--)
      queues.set(r.id, q)
    }
  })
}

export const reactionRunId = () => `reaction-${randomUUID()}`
