import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CommandView } from '@shared/commands'
import type { Attachment, ConversationLabel, ConversationRecord, HarnessId, HarnessInfo, TaskStatus } from '@shared/ipc'
import { pictureAt, tellAgent } from './attachments'
import { bringContext, findMentions } from './mentions'

export type ToolStatus = 'running' | 'done' | 'error' | 'stopping' | 'stopped'

/** A subagent the agent started, and how it's getting on. */
export type Task = {
  status: TaskStatus
  /** Its type, e.g. "Explore". */
  kind?: string
  /** What it was asked to do, in a few words. */
  about?: string
  /** What it's doing now. */
  doing?: string
  /** The last thing it said. */
  said?: string
  /** What it reported when it finished. */
  report?: string
  uses?: number
}

export type ToolCall = {
  id: string
  name: string
  input?: unknown
  status: ToolStatus
  output?: string
  /** Made by a subagent: the id of the tool call that started it. */
  parent?: string
  /** This call started a subagent. */
  task?: Task
}

/** Who's speaking: one of the person's agents (shared/team.ts), as they were when they said it. */
export type Who = { id: string; name: string; hue: number }

/** One of the person's agents, ready to answer a message. */
export type Cast = Who & {
  /** The agent CLI that runs them, when it isn't the conversation's. */
  harness?: { id: HarnessId; name: string }
  /** Who they are, where they are and how to behave. */
  brief: string
  /** When they last changed, so they're told again. */
  updatedAt: number
}

export type Turn =
  /** images: what its @mentions brought in, and the pictures added to it, to show (paths on this computer). files: everything added to it. attached: the pictures added, in older conversations. */
  | { id: string; kind: 'user'; text: string; via: 'voice' | 'text'; at?: number; images?: string[]; files?: Attachment[]; attached?: string[] }
  | {
      id: string
      kind: 'agent'
      harness: string
      /** Which of the person's agents said it. Missing: mine itself. */
      who?: Who
      /** The thread it's part of (a key of the conversation's sessions). */
      key?: string
      at?: number
      text: string
      tools: ToolCall[]
      state: 'running' | 'done' | 'error'
      error?: string
      /** It runs on another computer, on its own: it keeps going when this one sleeps or mine quits. */
      remote?: boolean
      /** That computer is out of reach right now (by name). It keeps working there. */
      away?: string
      /** "Keep going on your own": what needs a yes is allowed without asking. */
      alone?: boolean
      /** Widgets and views the agent showed under its reply. */
      views?: CommandView[]
      /** How full the agent's context was, in tokens, as of this reply. */
      context?: Context
      /** mine is bringing in what the message @mentioned, before the agent starts ("Screenshot in 3s"). */
      gathering?: string
      /** It's summarising the thread to free up context right now. */
      compacting?: boolean
      /** Times it summarised the thread during this reply. */
      compacted?: { trigger: 'auto' | 'manual'; before?: number; after?: number }[]
    }
  | { id: string; kind: 'note'; text: string }
  /** Something mine did itself via the fast decisions layer, without the agent. */
  | {
      id: string
      kind: 'action'
      at?: number
      text: string
      meta: string
      said: string
      via: 'voice' | 'text'
      undo?: () => void | Promise<void>
      state: 'done' | 'undone' | 'handed'
      view?: CommandView
      /** It ran but failed; the message says why. */
      error?: string
      /** For a person's command: what's needed to undo it, even after a restart. */
      command?: { name: string; undoState?: unknown }
    }
  /** A view shown on its own (e.g. a widget opened outside any reply). */
  | { id: string; kind: 'view'; view: CommandView }
  /** Something an agent made, waiting for the person's OK. */
  | { id: string; kind: 'approval'; item: 'command' | 'widget'; name: string }

/** How full an agent's context is: what the thread takes up, and how much fits (once known). */
export type Context = { used: number; window?: number }

const uid = (): string => crypto.randomUUID()

// The slash commands each agent takes, as it last said, so the menu has them before the first run.
const COMMANDS_KEY = (h: string) => `mine.slash.${h}`
// before an agent has run once and said, the ones it's sure to take
const FIRST: Record<string, string[]> = { claude: ['compact', 'context', 'usage', 'init', 'review', 'security-review'] }
export function knownCommands(harness: string | undefined): string[] {
  if (!harness) return []
  try {
    const v = JSON.parse(localStorage.getItem(COMMANDS_KEY(harness)) ?? 'null')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : (FIRST[harness] ?? [])
  } catch {
    return FIRST[harness] ?? []
  }
}

/** The command a tool runs, if it runs one (used for display and voice matching). */
export function commandOf(input: unknown): string | undefined {
  const i = input as Record<string, unknown> | undefined
  const c = i?.command ?? i?.cmd ?? i?.script
  return typeof c === 'string' ? c : Array.isArray(c) ? c.join(' ') : undefined
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

const BRANCHED = 'Branched from '
/** It carries on from part of another conversation, so its agent is told all of that first. */
const isBranch = (turns: Turn[]) => turns.some((t) => t.kind === 'note' && t.text.startsWith(BRANCHED))

/** A recap so a harness joining partway through (new folder, new agent, reopened
 * without its session) isn't starting cold, or one of several agents in a
 * conversation hears what the others said (`since`). */
function recap(turns: Turn[], me: Who | null, whole?: boolean, since?: boolean) {
  const mine = (w?: Who) => (w?.id ?? '') === (me?.id ?? '')
  // a branch only has what was said to go on, so it gets nearly all of it
  const [count, person, you] = whole ? [60, 6000, 6000] : [8, 500, 700]
  let room = 80_000
  const lines = turns
    .filter((t) => t.kind === 'user' || t.kind === 'agent' || t.kind === 'action')
    .slice(-count)
    .map((t) =>
      t.kind === 'user'
        ? `Person: ${short(t.text, person)}${t.files?.length ? ` (with ${t.files.map((f) => f.path).join(', ')})` : ''}`
        : t.kind === 'agent'
          ? `${mine(t.who) ? 'You' : (t.who?.name ?? 'mine')}: ${short(t.text, you)}`
          : t.kind === 'action'
            ? `mine (directly): ${t.text}`
            : '',
    )
    // the latest matter most: the oldest go first when there's too much
    .reverse()
    .filter((l) => (room -= l.length) > 0)
    .reverse()
  if (since) return `(mine: since you last spoke here, this was said:\n${lines.join('\n')}\n)\n\n`
  return `(mine: you're joining this conversation partway through, without its history. Earlier in it:\n${lines.join('\n')}\n)\n\n`
}

const titleOf = (turns: Turn[]) => {
  const first = turns.find((t) => t.kind === 'user')
  return first?.kind === 'user' ? short(first.text.replace(/\s+/g, ' ').trim(), 80) : 'Untitled'
}

/** Turns as saved: no functions (they can't be stored). */
const toStored = (turns: Turn[]) =>
  turns.map((t) => {
    if (t.kind !== 'action') return t
    const { undo: _undo, ...rest } = t
    return rest
  })

/**
 * Turns as reopened: anything still marked running was cut off when mine
 * closed, except a run on another computer that kept going (`going`), which is
 * read again from its start.
 */
function fromStored(turns: unknown[], going?: string): Turn[] {
  return (turns as Turn[]).map((t) =>
    t.kind === 'agent' && t.id === going
      ? { ...t, state: 'running', text: '', tools: [], error: undefined, away: undefined }
      : t.kind === 'agent' && t.state === 'running'
        ? { ...t, state: 'error', error: 'mine closed before this finished.', tools: settle(t.tools) }
        : t,
  )
}

/** files: what the person added to the message. */
type Said = { text: string; via: 'voice' | 'text'; files?: Attachment[] }
/** A message waiting for the agent to finish. */
export type Queued = Said & {
  id: string
  /** It was said already, to several agents at once: this one answers next. null is mine itself. */
  relay?: Cast | null
}
type Agent = { id: HarnessId; name: string }

/** One conversation mine has open: on screen, or carrying on in the background. */
type Live = {
  id: string
  createdAt: number
  turns: Turn[]
  /** The agent turn that's running now, if one is. */
  runId: string | null
  /** Which agent that run is with, so its session lands in the right place. */
  runHarness: HarnessId | null
  /** And which thread of it (a key of `sessions`). */
  runKey: string | null
  /** Messages waiting for this run to finish, in order. */
  queue: Queued[]
  /** The person's own name for it. */
  named?: string
  pinned?: boolean
  /** It's a channel or direct messages, so it stays what it is while it's empty. */
  place?: boolean
  /** Each harness keeps its own thread, so switching back resumes it, and so does each of the person's agents. */
  sessions: Record<string, string>
  /** Things to tell the agent at the start of the next message. */
  preface: string
  /** The agent and folder this conversation runs with. */
  harness?: Agent
  workdir?: string
  /** The screen it started on: its agent keeps that screen's connections, whichever is in view. Set by its first message. */
  screen?: string | null
  /** Turns exactly as opened from disk; viewing a conversation isn't changing it. */
  opened: Turn[] | null
  /** Something happened in it while it wasn't on screen. */
  unread: boolean
}

/** An open conversation, for the list of them. */
export type LiveConversation = {
  id: string
  title: string
  /** The run going on now, if one is (to match the permission prompts it's waiting on). */
  runId: string | null
  /** It finished, or failed, while it wasn't on screen. */
  unread: boolean
  failed: boolean
  queued: number
  pinned: boolean
  empty: boolean
  harness?: string
  workdir?: string
  /** The workspace it belongs to, once it has one. */
  screen?: string | null
  createdAt: number
}

const fresh = (harness?: Agent, workdir?: string): Live => ({
  id: uid(),
  createdAt: Date.now(),
  turns: [],
  runId: null,
  runHarness: null,
  runKey: null,
  queue: [],
  sessions: {},
  preface: '',
  harness,
  workdir,
  opened: null,
  unread: false,
})

const recordOf = (c: Live): ConversationRecord => ({
  id: c.id,
  title: c.named ?? titleOf(c.turns),
  harness: c.harness?.id ?? null,
  workdir: c.workdir ?? '',
  createdAt: c.createdAt,
  updatedAt: Date.now(),
  sessions: c.sessions,
  turns: toStored(c.turns),
  ...(c.screen ? { screen: c.screen } : {}),
  ...(c.named ? { named: c.named } : {}),
  ...(c.pinned ? { pinned: true } : {}),
})

/** At most this many stay open; the oldest quiet ones go back to past conversations. */
const MAX_OPEN = 8

/**
 * The conversations mine has open. One is on screen; the rest keep running in
 * the background, each with its own agent, folder and thread. What's returned
 * is the one on screen, plus the list of them all.
 */
export function useConversation(
  harness: HarnessInfo | undefined,
  workdir: string | undefined,
  screenNow: { current: string | null },
  /** Whether there's a half-written message in one, so an empty one isn't tidied away with it. */
  drafted: { current: (id: string) => boolean },
  /** Which of the person's agents a message in a conversation is for, in the order they answer. null is mine itself; so is nobody. */
  castFor: { current: (id: string, text: string) => (Cast | null)[] },
) {
  const harnessRef = useRef(harness)
  harnessRef.current = harness
  const workdirRef = useRef(workdir)
  workdirRef.current = workdir
  const agentNow = (): Agent | undefined => (harnessRef.current ? { id: harnessRef.current.id, name: harnessRef.current.name } : undefined)

  const [convs, setConvs] = useState<Record<string, Live>>(() => {
    const c = fresh(harness && { id: harness.id, name: harness.name }, workdir)
    return { [c.id]: c }
  })
  const convsRef = useRef(convs)
  const [activeId, setActiveId] = useState(() => Object.keys(convs)[0])
  const activeRef = useRef(activeId)
  // the slash commands each agent said it takes, freshest first
  const [commandsOf, setCommandsOf] = useState<Record<string, string[]>>({})

  // ---- saving: each conversation a moment after it stops changing ----
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const saveNow = (id: string) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    const c = convsRef.current[id]
    if (!c || c.turns === c.opened || !c.turns.some((t) => t.kind === 'user')) return
    void window.mine.conversations.save(recordOf(c))
  }
  const scheduleSave = (id: string) => {
    clearTimeout(timers.current.get(id))
    timers.current.set(
      id,
      setTimeout(() => saveNow(id), 600),
    )
  }
  useEffect(() => {
    const flush = () => {
      for (const id of [...timers.current.keys()]) saveNow(id)
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [])

  /** Change one conversation. The ref is kept current at once, so what follows sees it. */
  const update = (id: string, fn: (c: Live) => Live) => {
    const c = convsRef.current[id]
    if (!c) return
    const next = fn(c)
    if (next === c) return
    convsRef.current = { ...convsRef.current, [id]: next }
    setConvs(convsRef.current)
    if (next.turns !== c.turns) scheduleSave(id)
  }
  const setTurnsOf = (id: string, fn: (ts: Turn[]) => Turn[]) =>
    update(id, (c) => {
      const turns = fn(c.turns)
      return turns === c.turns ? c : { ...c, turns }
    })
  const setTurns = (fn: (ts: Turn[]) => Turn[]) => setTurnsOf(activeRef.current, fn)
  const tell = (id: string, text: string) => update(id, (c) => ({ ...c, preface: c.preface + text }))
  const active = () => convsRef.current[activeRef.current]

  const patchTool = (convId: string, turnId: string, toolId: string, fn: (t: ToolCall) => ToolCall) =>
    setTurnsOf(convId, (ts) =>
      ts.map((t) => (t.id === turnId && t.kind === 'agent' ? { ...t, tools: t.tools.map((x) => (x.id === toolId ? fn(x) : x)) } : t)),
    )

  // ---- sending ----
  /** Runs still bringing in their @mentions, so stop can stop that too. */
  const gathering = useRef(new Map<string, AbortController>())
  const sendIn = async (convId: string, text: string, via: 'voice' | 'text', added?: Attachment[], relay?: Cast | null) => {
    const c = convsRef.current[convId]
    const files = added?.length ? added : undefined
    // a picture or a file on its own is still a message
    const said = text.trim() || (files ? 'Take a look at this.' : '')
    if (!c || !said) return
    if (c.runId) {
      // one thing at a time in a conversation: what's said next waits its turn
      update(convId, (x) => ({ ...x, queue: [...x.queue, { id: uid(), text: said, via, ...(files ? { files } : {}) }] }))
      return
    }
    // who answers: the agents it names, or whoever answers here. Several take turns, each hearing the last
    const [who = null, ...others] = relay !== undefined ? [relay] : castFor.current(convId, said)
    const h = who?.harness ?? c.harness ?? agentNow()
    if (!h) return
    const key = who ? `${who.id}@${h.id}` : h.id
    const runId = uid()
    const folder = c.workdir ?? workdirRef.current
    // a conversation belongs to the screen it started on, so it can run there while the person works on another
    const screen = c.screen !== undefined ? c.screen : screenNow.current
    const remote = folder?.startsWith('ssh://') ?? false
    // a slash command goes exactly as typed, or the agent won't see it as one; what mine had to say waits for the next message
    const slash = said.startsWith('/')
    // no session for this harness yet, but there's history: bring it up to speed
    const joining = !slash && !c.sessions[key] && c.turns.some((t) => t.kind === 'user')
    // its own last reply here, and whatever others have said since
    const own = c.turns.findLastIndex((t) => t.kind === 'agent' && (t.key ? t.key === key : !who && !t.who && t.harness === h.name))
    const missed = !slash && !joining && own >= 0 ? c.turns.slice(own + 1) : []
    const caughtUp = joining ? recap(c.turns, who, isBranch(c.turns)) : missed.some((t) => t.kind === 'agent') ? recap(missed, who, false, true) : ''
    // who it is: said as its thread starts, and again once that's changed or may have been summarised away
    const last = c.turns[own]
    const knows = !!c.sessions[key] && last?.kind === 'agent' && (last.at ?? 0) > (who?.updatedAt ?? 0) && !last.compacted?.length
    const intro = who && !knows ? `(mine: ${who.brief})\n\n` : ''
    let prompt = slash ? said : intro + caughtUp + c.preface + said
    const saidId = uid()
    const pics = files?.filter((f) => f.kind === 'image').map((f) => f.path) ?? []
    update(convId, (x) => ({
      ...x,
      preface: slash ? x.preface : '',
      // one that runs on something of its own doesn't change what the conversation uses
      harness: who?.harness ? x.harness : h,
      workdir: folder,
      screen,
      runId,
      runHarness: h.id,
      runKey: key,
      queue: others.length ? [...others.map((o) => ({ id: uid(), text: said, via, relay: o, ...(files ? { files } : {}) })), ...x.queue] : x.queue,
      turns: [
        ...x.turns,
        ...(relay !== undefined ? [] : [{ id: saidId, kind: 'user' as const, text: said, via, at: Date.now(), ...(files && !slash ? { files, ...(pics.length ? { images: pics } : {}) } : {}) }]),
        { id: runId, kind: 'agent', harness: h.name, ...(who ? { who: { id: who.id, name: who.name, hue: who.hue } } : {}), key, at: Date.now(), text: '', tools: [], state: 'running', ...(remote ? { remote: true } : {}) },
      ],
    }))
    // a copy in the person's vault, if it keeps files. The message doesn't wait for it
    if (files && !slash && relay === undefined)
      void window.mine.attachments.keep(files).then((keys) => {
        if (keys.some(Boolean))
          setTurnsOf(convId, (ts) => ts.map((t) => (t.id === saidId && t.kind === 'user' && t.files ? { ...t, files: t.files.map((f, i) => (keys[i] ? { ...f, stored: keys[i] } : f)) } : t)))
      })
    try {
      const status = (s: string) =>
        setTurnsOf(convId, (ts) => ts.map((t) => (t.id === runId && t.kind === 'agent' ? { ...t, gathering: s || undefined } : t)))
      // what the person added (files, folders, pictures), for the agent to open
      if (files && !slash) {
        let at = files.map((f) => f.path)
        if (files.some((f) => f.stored)) {
          // sent before, and maybe gone from this computer since
          status('Getting your files')
          const r = await window.mine.attachments.here(files)
          status('')
          if (!r.ok) throw new Error(r.error)
          at = r.value
        }
        if (remote) {
          // the agent is on another computer: it gets copies there
          const ctl = new AbortController()
          gathering.current.set(runId, ctl)
          status(files.length === 1 ? `Copying ${files[0].name} over` : `Copying ${files.length} files over`)
          try {
            const r = await window.mine.attachments.send(at, folder!)
            if (!r.ok) throw new Error(r.error)
            if (ctl.signal.aborted) throw new Error('Stopped.')
            at = r.value
          } finally {
            gathering.current.delete(runId)
            status('')
          }
        }
        prompt += `\n\n${files.map((f, i) => tellAgent(f, at[i])).join('\n\n')}`
      }
      // what the message @mentions (lib/mentions.ts), brought in before the agent starts
      if (!slash && findMentions(said).length) {
        const ctl = new AbortController()
        gathering.current.set(runId, ctl)
        try {
          const got = await bringContext(said, { remote, status, signal: ctl.signal })
          prompt += got.text
          // shown on the message straight away, before the agent opens them
          if (got.images.length)
            setTurnsOf(convId, (ts) => ts.map((t) => (t.id === saidId && t.kind === 'user' ? { ...t, images: [...(t.images ?? []), ...got.images] } : t)))
        } finally {
          gathering.current.delete(runId)
          status('')
        }
      }
      await window.mine.agent.run({ runId, prompt, sessionRef: c.sessions[key], harness: h.id, workdir: folder, conversationId: convId, screen, ...(who ? { as: who.name } : {}) })
    } catch (err) {
      update(convId, (x) => ({
        ...x,
        runId: x.runId === runId ? null : x.runId,
        turns: x.turns.map((t) => (t.id === runId && t.kind === 'agent' ? { ...t, state: 'error', error: err instanceof Error ? err.message : String(err) } : t)),
      }))
    }
  }
  const sendInRef = useRef(sendIn)
  sendInRef.current = sendIn
  /** Send the first message waiting in a conversation, if nothing's running there. */
  const sendNext = (convId: string) => {
    const c = convsRef.current[convId]
    const next = c?.queue[0]
    if (!next || c.runId) return
    update(convId, (x) => ({ ...x, queue: x.queue.slice(1) }))
    void sendInRef.current(convId, next.text, next.via, next.files, next.relay)
  }

  // ---- what the agents send back, to whichever conversation asked ----
  useEffect(
    () =>
      window.mine.agent.onEvent((e) => {
        const all = Object.values(convsRef.current)
        const c = all.find((x) => x.runId === e.runId) ?? all.find((x) => x.turns.some((t) => t.id === e.runId))
        if (!c) return
        if (e.type === 'session') {
          const k = c.runKey ?? c.runHarness ?? c.harness?.id
          if (k) update(c.id, (x) => ({ ...x, sessions: { ...x.sessions, [k]: e.ref } }))
          return
        }
        if (e.type === 'commands') {
          const h = c.runHarness ?? c.harness?.id
          if (h) {
            localStorage.setItem(COMMANDS_KEY(h), JSON.stringify(e.names))
            setCommandsOf((m) => ({ ...m, [h]: e.names }))
          }
          return
        }
        setTurnsOf(c.id, (ts) =>
          ts.map((t) => {
            if (t.id !== e.runId || t.kind !== 'agent') return t
            switch (e.type) {
              case 'delta':
                return { ...t, text: t.text + e.text }
              case 'tool': {
                const known = t.tools.find((x) => x.id === e.id)
                if (known) return { ...t, tools: t.tools.map((x) => (x.id === e.id ? { ...x, input: e.input ?? x.input } : x)) }
                return {
                  ...t,
                  tools: [...t.tools, { id: e.id, name: e.name, input: e.input, status: 'running', ...(e.parent ? { parent: e.parent } : {}) }],
                }
              }
              case 'task': {
                const { type: _t, runId: _r, id, ...change } = e
                const set = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined))
                return {
                  ...t,
                  tools: t.tools.map((x) => (x.id === id ? { ...x, task: { status: 'running', ...x.task, ...set } } : x)),
                }
              }
              case 'tool-output':
                return { ...t, tools: t.tools.map((x) => (x.id === e.id ? { ...x, output: e.text } : x)) }
              case 'tool-end':
                return {
                  ...t,
                  tools: t.tools.map((x) =>
                    x.id === e.id
                      ? {
                          ...x,
                          output: e.output ?? x.output,
                          status: x.status === 'stopping' || x.status === 'stopped' ? 'stopped' : e.ok ? 'done' : 'error',
                        }
                      : x,
                  ),
                }
              case 'away':
                return { ...t, away: e.away ? e.computer : undefined }
              case 'context': {
                // until this run says how much fits, what the last one said still holds
                const window = e.window ?? t.context?.window ?? contextBefore(ts, t.id)?.window
                const used = e.used ?? t.context?.used ?? contextBefore(ts, t.id)?.used
                return used === undefined ? t : { ...t, context: { used, ...(window ? { window } : {}) } }
              }
              case 'compacting':
                return { ...t, compacting: e.on || undefined }
              case 'compacted':
                return { ...t, compacting: undefined, compacted: [...(t.compacted ?? []), { trigger: e.trigger, before: e.before, after: e.after }] }
              case 'done':
                return { ...t, state: 'done', text: t.text.trim(), tools: settle(t.tools), away: undefined, compacting: undefined }
              case 'error':
                return { ...t, state: 'error', error: e.message, tools: settle(t.tools), away: undefined, compacting: undefined }
            }
          }),
        )
        if (e.type === 'done' || e.type === 'error') {
          const current = convsRef.current[c.id]?.runId === e.runId
          update(c.id, (x) => (x.runId === e.runId ? { ...x, runId: null, unread: x.unread || x.id !== activeRef.current } : x))
          // send what's waiting, now this run's over. Stopped or failed, the rest hold until the person says go
          if (current && e.type === 'done') sendNext(c.id)
        }
      }),
    [],
  )

  // ---- runs on other computers that kept going while mine was closed ----
  useEffect(() => {
    void (async () => {
      for (const d of await window.mine.agent.detached()) {
        if (!d.conversationId) continue
        if (!convsRef.current[d.conversationId]) {
          const got = await window.mine.conversations.get(d.conversationId)
          if (!got) continue
          const rec = got.record
          const turns = fromStored(rec.turns, d.runId)
          const h = rec.harness ? { id: rec.harness, name: (turns.find((t) => t.id === d.runId) as { harness?: string } | undefined)?.harness ?? rec.harness } : agentNow()
          const c: Live = { ...fresh(h, rec.workdir), id: rec.id, createdAt: rec.createdAt, turns, opened: null, sessions: rec.sessions, runId: d.runId, runHarness: rec.harness, runKey: (turns.find((t) => t.id === d.runId) as { key?: string } | undefined)?.key ?? null, screen: rec.screen, named: rec.named, pinned: rec.pinned }
          convsRef.current = { ...convsRef.current, [c.id]: c }
          setConvs(convsRef.current)
        } else update(d.conversationId, (x) => ({ ...x, runId: d.runId, turns: fromStored(x.turns, d.runId) }))
        setTurnsOf(d.conversationId, (ts) => ts.map((t) => (t.id === d.runId && t.kind === 'agent' ? { ...t, remote: true, alone: d.alone } : t)))
        void window.mine.agent.attach(d.runId)
      }
    })()
  }, [])

  // ---- the agent and folder in settings belong to the conversation on screen ----
  useEffect(() => {
    const c = active()
    if (!harness || !c || c.harness?.id === harness.id) return
    const was = c.harness
    update(c.id, (x) => ({
      ...x,
      harness: { id: harness.id, name: harness.name },
      turns: was && x.turns.length ? [...x.turns, { id: uid(), kind: 'note', text: `Now using ${harness.name}` }] : x.turns,
    }))
  }, [harness?.id])

  // a new working folder means a new harness session; sending carries the thread over
  useEffect(() => {
    const c = active()
    if (!workdir || !c || c.workdir === workdir) return
    const was = c.workdir
    update(c.id, (x) => {
      if (!was) return { ...x, workdir }
      const said = x.turns.length > 0
      return {
        ...x,
        workdir,
        sessions: {},
        preface: said ? x.preface + `(mine: the working folder changed from ${was} to ${workdir}.)\n\n` : x.preface,
        // a command that changed the folder already says so
        turns:
          !said || x.turns[x.turns.length - 1]?.kind === 'action'
            ? x.turns
            : [...x.turns, { id: uid(), kind: 'note', text: `Now working in ${workdir}` }],
      }
    })
  }, [workdir])

  // ---- moving between conversations ----

  /** Let quiet conversations go back to past conversations: an empty one left behind, and the oldest past the limit. */
  const tidy = (leaving: string) => {
    const all = convsRef.current
    const quiet = (c: Live) => c.id !== activeRef.current && !c.runId && !c.queue.length && !c.unread && !(c.turns.length === 0 && drafted.current(c.id))
    const drop = new Set<string>()
    const left = all[leaving]
    if (left && quiet(left) && left.turns.length === 0) drop.add(leaving)
    const count = Object.keys(all).length
    for (const c of Object.values(all).filter(quiet).sort((a, b) => a.createdAt - b.createdAt)) {
      if (count - drop.size <= MAX_OPEN) break
      drop.add(c.id)
    }
    if (!drop.size) return
    for (const id of drop) saveNow(id)
    convsRef.current = Object.fromEntries(Object.entries(all).filter(([id]) => !drop.has(id)))
    setConvs(convsRef.current)
  }

  /** Put a conversation on screen. Says which agent and folder it runs with, for settings to follow. */
  const show = (id: string) => {
    const prev = activeRef.current
    activeRef.current = id
    setActiveId(id)
    update(id, (x) => (x.unread ? { ...x, unread: false } : x))
    if (prev !== id) tidy(prev)
    const c = convsRef.current[id]
    return { harness: c?.harness?.id, workdir: c?.workdir }
  }

  /** A new, empty conversation on screen. The others carry on. */
  const reset = useCallback(() => {
    const c = active()
    if (c && c.turns.length === 0 && !c.runId && !c.place) {
      update(c.id, (x) => ({ ...x, preface: '', queue: [], harness: agentNow(), workdir: workdirRef.current }))
      return
    }
    const next = fresh(agentNow(), workdirRef.current)
    convsRef.current = { ...convsRef.current, [next.id]: next }
    setConvs(convsRef.current)
    show(next.id)
  }, [])

  /** Begin a channel or direct messages: an empty conversation, with the id it was given, in its own workspace. */
  const start = useCallback((to: { id: string; named: string; screen: string; workdir?: string }) => {
    if (convsRef.current[to.id]) return void show(to.id)
    const next: Live = { ...fresh(agentNow(), to.workdir ?? workdirRef.current), id: to.id, named: to.named, screen: to.screen, place: true }
    convsRef.current = { ...convsRef.current, [next.id]: next }
    setConvs(convsRef.current)
    show(next.id)
  }, [])

  /** Switch to a conversation that's open. null if it isn't. */
  const switchTo = useCallback((id: string) => (convsRef.current[id] ? show(id) : null), [])

  /**
   * Show a saved conversation and carry on from it: in its own folder where
   * that's still there, with `agent` (its own, if it's still installed).
   */
  const open = useCallback((rec: ConversationRecord, at: { workdirExists: boolean; agent?: Agent }) => {
    if (convsRef.current[rec.id]) {
      show(rec.id)
      return true
    }
    const keeps = at.workdirExists && !!rec.workdir
    const turns = fromStored(rec.turns)
    const c: Live = {
      ...fresh(at.agent ?? agentNow(), keeps ? rec.workdir : workdirRef.current),
      id: rec.id,
      createdAt: rec.createdAt,
      screen: rec.screen,
      named: rec.named,
      pinned: rec.pinned,
      turns,
      opened: turns,
      // its folder is gone, so its sessions can't resume: start fresh here
      sessions: keeps ? rec.sessions : {},
      preface:
        !keeps && rec.workdir
          ? `(mine: this conversation was in ${rec.workdir}, which no longer exists. Now working in ${workdirRef.current}.)\n\n`
          : '',
    }
    convsRef.current = { ...convsRef.current, [c.id]: c }
    setConvs(convsRef.current)
    show(c.id)
    return true
  }, [])

  /**
   * Close an open conversation (it stays in past conversations). One that's
   * working has to stop first: null. Otherwise, if it was on screen, what's on
   * screen now runs with (for settings to follow).
   */
  const close = useCallback((id: string, /** It was deleted, so it isn't saved again. */ gone = false): { to: { harness?: HarnessId; workdir?: string } | null } | null => {
    const c = convsRef.current[id]
    if (!c) return { to: null }
    if (c.runId) return null
    if (gone) {
      clearTimeout(timers.current.get(id))
      timers.current.delete(id)
    } else saveNow(id)
    let to: { harness?: HarnessId; workdir?: string } | null = null
    if (id === activeRef.current) {
      const other = Object.values(convsRef.current)
        .filter((x) => x.id !== id)
        .sort((a, b) => b.createdAt - a.createdAt)[0]
      const next = other ?? fresh(agentNow(), workdirRef.current)
      convsRef.current = { ...convsRef.current, [next.id]: { ...next, unread: false } }
      activeRef.current = next.id
      setActiveId(next.id)
      to = { harness: next.harness?.id, workdir: next.workdir }
    }
    const { [id]: _gone, ...rest } = convsRef.current
    convsRef.current = rest
    setConvs(rest)
    return { to }
  }, [])

  // ---- the conversation on screen ----

  const send = useCallback(
    (text: string, via: 'voice' | 'text', files?: Attachment[]) => sendInRef.current(activeRef.current, text, via, files),
    [],
  )

  const stop = useCallback(() => {
    const r = active()?.runId
    if (r) gathering.current.get(r)?.abort()
    if (r) void window.mine.agent.cancel(r)
  }, [])

  /** Stop the agent in any open conversation. */
  const stopIn = useCallback((id: string) => {
    const r = convsRef.current[id]?.runId
    if (r) gathering.current.get(r)?.abort()
    if (r) void window.mine.agent.cancel(r)
  }, [])

  /** Stop one command. The agent sees it fail and carries on. */
  const stopTool = useCallback(async (toolId: string) => {
    const c = active()
    const runId = c?.runId
    const turn = c?.turns.find((t) => t.kind === 'agent' && t.id === runId)
    const tool = turn?.kind === 'agent' ? turn.tools.find((x) => x.id === toolId) : undefined
    if (!c || !runId || !tool || tool.status !== 'running') return false
    patchTool(c.id, runId, toolId, (x) => ({ ...x, status: 'stopping' }))
    const ok = await window.mine.agent.stopTool(runId, toolId)
    if (!ok) {
      patchTool(c.id, runId, toolId, (x) => (x.status === 'stopping' ? { ...x, status: 'running' } : x))
      return false
    }
    const cmd = commandOf(tool.input)
    tell(c.id, `(mine: the person stopped ${cmd ? `\`${short(cmd, 200)}\`` : `your ${tool.name} call`} while it was running. It did not finish.)\n\n`)
    return true
  }, [])

  /** Record something mine did itself, so the thread and the agent both know. */
  const addLocal = useCallback(
    (
      said: string,
      via: 'voice' | 'text',
      action: {
        text: string
        meta: string
        undo?: () => void | Promise<void>
        view?: CommandView
        error?: string
        command?: { name: string; undoState?: unknown }
      },
      /** Another part of what was just said: the action only, not the words again. */
      again?: boolean,
    ) => {
      tell(
        activeRef.current,
        action.error
          ? `(mine: the person said "${short(said, 200)}"; mine tried to ${action.text.toLowerCase()} directly but it failed: ${short(action.error, 300)}.)\n\n`
          : `(mine: the person said "${short(said, 200)}" and mine did it directly: ${action.text}.)\n\n`,
      )
      setTurns((ts) => [
        ...ts,
        ...(again ? [] : [{ id: uid(), kind: 'user' as const, text: said, via, at: Date.now() }]),
        { id: uid(), kind: 'action', at: Date.now(), said, via, state: 'done', ...action },
      ])
    },
    [],
  )

  /** A line from mine itself in the thread, for the person (the agent isn't told). */
  const note = useCallback((text: string) => setTurns((ts) => [...ts, { id: uid(), kind: 'note', text }]), [])

  const undoLocal = useCallback(async (id: string) => {
    const convId = activeRef.current
    const t = convsRef.current[convId]?.turns.find((x) => x.id === id)
    if (t?.kind !== 'action' || t.state !== 'done') return
    const undo = undoOf(t)
    if (!undo) return
    await undo()
    tell(convId, `(mine: the person then undid that.)\n\n`)
    setTurnsOf(convId, (ts) => ts.map((x) => (x.id === id && x.kind === 'action' ? { ...x, state: 'undone' } : x)))
  }, [])

  /** The fast layer guessed wrong: undo if possible and give it to the agent. */
  const handToAgent = useCallback(async (id: string) => {
    const convId = activeRef.current
    const t = convsRef.current[convId]?.turns.find((x) => x.id === id)
    if (t?.kind !== 'action' || t.state === 'handed') return
    const undo = undoOf(t)
    if (t.state === 'done' && undo && !t.error) await undo()
    setTurnsOf(convId, (ts) => ts.map((x) => (x.id === id && x.kind === 'action' ? { ...x, state: 'handed' } : x)))
    tell(convId, `(mine: that was a misread and has been undone. Handle the request below yourself.)\n\n`)
    await sendInRef.current(convId, t.said, t.via)
  }, [])

  /** Swap a view in place, e.g. a file list moving into a subfolder. */
  const setView = useCallback((turnId: string, view: CommandView) => {
    setTurns((ts) => ts.map((t) => (t.id === turnId && (t.kind === 'action' || t.kind === 'view') ? { ...t, view } : t)))
  }, [])

  /**
   * Show a view under the current reply, or on its own if there isn't one. An
   * agent's view goes to the conversation its run belongs to.
   */
  const showView = useCallback((view: CommandView, run?: string) => {
    const owner = run ? Object.values(convsRef.current).find((x) => x.runId === run || x.turns.some((t) => t.id === run)) : undefined
    setTurnsOf(owner?.id ?? activeRef.current, (ts) => {
      const last = ts[ts.length - 1]
      if (last?.kind === 'agent') return ts.map((t) => (t === last ? { ...last, views: [...(last.views ?? []), view] } : t))
      return [...ts, { id: uid(), kind: 'view', view }]
    })
  }, [])

  /** Ask the person to approve something an agent made (once per item). */
  const askApproval = useCallback((item: 'command' | 'widget', name: string) => {
    setTurns((ts) =>
      ts.some((t) => t.kind === 'approval' && t.item === item && t.name === name)
        ? ts
        : [...ts, { id: uid(), kind: 'approval', item, name }],
    )
  }, [])

  /** "Keep going on your own" for the run on screen, on another computer. Only ever the person's choice. */
  const setAlone = useCallback(async (on: boolean) => {
    const c = active()
    const runId = c?.runId
    if (!c || !runId) throw new Error('Nothing’s running.')
    const r = await window.mine.agent.alone(runId, on)
    if (!r.ok) throw new Error(r.error)
    setTurnsOf(c.id, (ts) => ts.map((t) => (t.id === runId && t.kind === 'agent' ? { ...t, alone: on } : t)))
  }, [])

  /**
   * Move the conversation on screen to another screen: from its next message its agent works with
   * that screen's connections, and what it makes goes there. Only ever the person's choice.
   */
  const moveTo = useCallback((screen: string, name: string) => {
    const id = activeRef.current
    const c = convsRef.current[id]
    if (!c || c.screen === screen) return
    update(id, (x) => ({ ...x, screen }))
    if (c.screen !== undefined)
      tell(id, `(mine: the person moved this conversation to the screen "${short(name, 80)}". From now on you work with that screen's connections, and what you make goes there.)\n\n`)
    scheduleSave(id)
  }, [])

  // ---- the messages waiting in the conversation on screen ----

  const dropQueued = useCallback((id: string) => update(activeRef.current, (x) => ({ ...x, queue: x.queue.filter((q) => q.id !== id) })), [])
  const moveQueued = useCallback(
    (id: string, by: number) =>
      update(activeRef.current, (x) => {
        const from = x.queue.findIndex((q) => q.id === id)
        if (from < 0) return x
        const queue = [...x.queue]
        const [q] = queue.splice(from, 1)
        queue.splice(Math.max(0, Math.min(queue.length, from + by)), 0, q)
        return { ...x, queue }
      }),
    [],
  )
  const sendQueued = useCallback(() => sendNext(activeRef.current), [])

  // ---- names, pins and branches ----

  /** Rename or pin a conversation, open or not. */
  const label = useCallback(async (id: string, l: ConversationLabel) => {
    update(id, (x) => ({
      ...x,
      ...(l.title !== undefined ? { named: l.title?.trim() || undefined } : {}),
      ...(l.pinned !== undefined ? { pinned: l.pinned || undefined } : {}),
    }))
    await window.mine.conversations.label(id, l)
  }, [])

  /** A conversation that's open, as it would be saved. */
  const record = useCallback((id: string) => (convsRef.current[id] ? recordOf(convsRef.current[id]) : null), [])

  /**
   * Carry on from one message in a new conversation; this one stays as it is.
   * From a reply, everything up to and including it. From something the person
   * said, everything before it, and what they said comes back to be changed.
   */
  const branch = useCallback((turnId: string): { id: string; said?: { text: string; files: Attachment[] } } | null => {
    const c = active()
    const at = c?.turns.findIndex((t) => t.id === turnId) ?? -1
    const t = c?.turns[at]
    if (!c || (t?.kind !== 'user' && t?.kind !== 'agent') || (t.kind === 'agent' && t.state === 'running')) return null
    const kept = (toStored(c.turns.slice(0, t.kind === 'user' ? at : at + 1)) as Turn[]).map((x): Turn => {
      // undoing something belongs to where it was done
      if (x.kind === 'action') return { ...x, id: uid(), command: undefined }
      return { ...x, id: uid() }
    })
    const from = c.named ?? titleOf(c.turns)
    const some = kept.some((x) => x.kind === 'user')
    const next: Live = {
      ...fresh(c.harness, c.workdir),
      screen: c.screen,
      ...(some
        ? { turns: [...kept, { id: uid(), kind: 'note', text: `${BRANCHED}${short(from, 60)}` }], named: `${short(from, 70)} (branch)` }
        : {}),
    }
    convsRef.current = { ...convsRef.current, [next.id]: next }
    setConvs(convsRef.current)
    if (some) scheduleSave(next.id)
    show(next.id)
    return { id: next.id, ...(t.kind === 'user' ? { said: { text: t.text, files: t.files ?? t.attached?.map(pictureAt) ?? [] } } : {}) }
  }, [])

  /** Ask again what the person said that this reply was to (after signing back in, say). */
  const retry = useCallback((turnId: string) => {
    const ts = active()?.turns ?? []
    const at = ts.findIndex((t) => t.id === turnId)
    const asked = ts.slice(0, at < 0 ? ts.length : at).reverse().find((t) => t.kind === 'user')
    if (asked?.kind === 'user') void sendInRef.current(activeRef.current, asked.text, 'text', asked.files ?? asked.attached?.map(pictureAt))
  }, [])

  const c = convs[activeId] ?? Object.values(convs)[0]
  const turns = c?.turns ?? []
  const runId = c?.runId ?? null
  const current = turns.find((t) => t.kind === 'agent' && t.id === runId)
  const runningTools = current?.kind === 'agent' ? current.tools.filter((t) => t.status === 'running') : []
  // how full the agent's context is: as of its latest reply, while it's still the same agent and thread
  const lastKey = [...turns].reverse().find((t) => t.kind === 'agent')
  const sameThread = !!c?.harness && !!c.sessions[(lastKey?.kind === 'agent' && lastKey.key) || c.harness.id]
  const context = sameThread ? contextBefore(turns) : undefined
  const harnessId = c?.harness?.id ?? harness?.id
  const commands = useMemo(() => (harnessId ? (commandsOf[harnessId] ?? knownCommands(harnessId)) : []), [harnessId, commandsOf])

  const live = useMemo<LiveConversation[]>(
    () =>
      Object.values(convs)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((x) => {
          const last = [...x.turns].reverse().find((t) => t.kind === 'agent')
          return {
            id: x.id,
            title: x.named ?? (x.turns.some((t) => t.kind === 'user') ? titleOf(x.turns) : 'New conversation'),
            runId: x.runId,
            unread: x.unread,
            failed: last?.kind === 'agent' && last.state === 'error',
            queued: x.queue.length,
            pinned: !!x.pinned,
            empty: x.turns.length === 0,
            harness: x.harness?.name,
            workdir: x.workdir,
            screen: x.screen,
            createdAt: x.createdAt,
          }
        }),
    [convs],
  )

  return {
    id: c?.id ?? activeId,
    turns,
    running: runId !== null,
    runningTools,
    /** What's waiting for the agent, in order. */
    queue: c?.queue ?? [],
    dropQueued,
    moveQueued,
    sendQueued,
    label,
    record,
    branch,
    send,
    stop,
    stopTool,
    setAlone,
    /** The run on screen is on another computer, keeping going on its own. */
    runningThere: current?.kind === 'agent' && !!current.remote,
    /** How full the agent's context is in this conversation, once it has said. */
    context,
    /** It's compacting the thread right now. */
    compacting: current?.kind === 'agent' && !!current.compacting,
    /** The slash commands this conversation's agent takes. */
    commands,
    retry,
    /** This conversation runs on another computer. */
    remote: c?.workdir?.startsWith('ssh://') ?? false,
    /** The folder this conversation works in. */
    workdir: c?.workdir,
    /** The screen this conversation belongs to, once its first message set it. */
    screen: c?.screen ?? null,
    moveTo,
    alone: current?.kind === 'agent' && !!current.alone,
    reset,
    start,
    open,
    addLocal,
    note,
    setView,
    showView,
    askApproval,
    undoLocal,
    handToAgent,
    /** Every open conversation, newest first. */
    live,
    /** The conversation on screen right now, and whether one's open: current even between renders. */
    at: () => activeRef.current,
    has: (id: string) => !!convsRef.current[id],
    switchTo,
    close,
    stopIn,
  }
}

/** How to undo an action: its own function, or a person's command's undo (which survives restarts). */
export function undoOf(t: Extract<Turn, { kind: 'action' }>): (() => void | Promise<void>) | undefined {
  if (t.error) return undefined
  if (t.undo) return t.undo
  const c = t.command
  if (c && c.undoState !== undefined) return () => void window.mine.commands.undo(c.name, c.undoState)
  return undefined
}

/** The latest context size the agent reported, before `turnId` (or in all of them). */
function contextBefore(turns: Turn[], turnId?: string): Context | undefined {
  const at = turnId ? turns.findIndex((t) => t.id === turnId) : turns.length
  for (let i = (at < 0 ? turns.length : at) - 1; i >= 0; i--) {
    const t = turns[i]
    if (t.kind === 'agent' && t.context) return t.context
  }
  return undefined
}

/** When a run ends, anything still marked running didn't report back. */
function settle(tools: ToolCall[]): ToolCall[] {
  return tools.map((t) => {
    const s = t.status === 'running' || t.status === 'stopping' ? { ...t, status: 'stopped' as const } : t
    return s.task?.status === 'running' ? { ...s, task: { ...s.task, status: 'stopped' } } : s
  })
}
