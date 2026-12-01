import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CommandView } from '@shared/commands'
import type { ConversationRecord, HarnessId, HarnessInfo, TaskStatus } from '@shared/ipc'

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

export type Turn =
  | { id: string; kind: 'user'; text: string; via: 'voice' | 'text' }
  | {
      id: string
      kind: 'agent'
      harness: string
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
    }
  | { id: string; kind: 'note'; text: string }
  /** Something mine did itself via the fast decisions layer, without the agent. */
  | {
      id: string
      kind: 'action'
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

const uid = (): string => crypto.randomUUID()

/** The command a tool runs, if it runs one (used for display and voice matching). */
export function commandOf(input: unknown): string | undefined {
  const i = input as Record<string, unknown> | undefined
  const c = i?.command ?? i?.cmd ?? i?.script
  return typeof c === 'string' ? c : Array.isArray(c) ? c.join(' ') : undefined
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** A recap so a harness joining partway through (new folder, new agent, reopened
 * without its session) isn't starting cold. */
function recap(turns: Turn[]) {
  const lines = turns
    .filter((t) => t.kind === 'user' || t.kind === 'agent' || t.kind === 'action')
    .slice(-8)
    .map((t) =>
      t.kind === 'user'
        ? `Person: ${short(t.text, 500)}`
        : t.kind === 'agent'
          ? `You: ${short(t.text, 700)}`
          : t.kind === 'action'
            ? `mine (directly): ${t.text}`
            : '',
    )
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

type Said = { text: string; via: 'voice' | 'text' }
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
  queued: Said | null
  /** Each harness keeps its own thread, so switching back resumes it. */
  sessions: Partial<Record<HarnessId, string>>
  /** Things to tell the agent at the start of the next message. */
  preface: string
  /** The agent and folder this conversation runs with. */
  harness?: Agent
  workdir?: string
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
  queued: boolean
  empty: boolean
  harness?: string
  workdir?: string
  createdAt: number
}

const fresh = (harness?: Agent, workdir?: string): Live => ({
  id: uid(),
  createdAt: Date.now(),
  turns: [],
  runId: null,
  runHarness: null,
  queued: null,
  sessions: {},
  preface: '',
  harness,
  workdir,
  opened: null,
  unread: false,
})

const recordOf = (c: Live): ConversationRecord => ({
  id: c.id,
  title: titleOf(c.turns),
  harness: c.harness?.id ?? null,
  workdir: c.workdir ?? '',
  createdAt: c.createdAt,
  updatedAt: Date.now(),
  sessions: c.sessions,
  turns: toStored(c.turns),
})

/** At most this many stay open; the oldest quiet ones go back to past conversations. */
const MAX_OPEN = 8

/**
 * The conversations mine has open. One is on screen; the rest keep running in
 * the background, each with its own agent, folder and thread. What's returned
 * is the one on screen, plus the list of them all.
 */
export function useConversation(harness: HarnessInfo | undefined, workdir: string | undefined) {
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
  const sendIn = async (convId: string, text: string, via: 'voice' | 'text') => {
    const c = convsRef.current[convId]
    const h = c?.harness ?? agentNow()
    const said = text.trim()
    if (!c || !h || !said) return
    if (c.runId) {
      // one thing at a time in a conversation: the next message waits for this run
      update(convId, (x) => ({ ...x, queued: { text: said, via } }))
      return
    }
    const runId = uid()
    const folder = c.workdir ?? workdirRef.current
    const remote = folder?.startsWith('ssh://') ?? false
    // no session for this harness yet, but there's history: bring it up to speed
    const joining = !c.sessions[h.id] && c.turns.some((t) => t.kind === 'user')
    const prompt = (joining ? recap(c.turns) : '') + c.preface + said
    update(convId, (x) => ({
      ...x,
      preface: '',
      harness: h,
      workdir: folder,
      runId,
      runHarness: h.id,
      turns: [
        ...x.turns,
        { id: uid(), kind: 'user', text: said, via },
        { id: runId, kind: 'agent', harness: h.name, text: '', tools: [], state: 'running', ...(remote ? { remote: true } : {}) },
      ],
    }))
    try {
      await window.mine.agent.run({ runId, prompt, sessionRef: c.sessions[h.id], harness: h.id, workdir: folder, conversationId: convId })
    } catch (err) {
      update(convId, (x) => ({
        ...x,
        runId: x.runId === runId ? null : x.runId,
        turns: x.turns.map((t) => (t.id === runId && t.kind === 'agent' ? { ...t, state: 'error', error: String(err) } : t)),
      }))
    }
  }
  const sendInRef = useRef(sendIn)
  sendInRef.current = sendIn

  // ---- what the agents send back, to whichever conversation asked ----
  useEffect(
    () =>
      window.mine.agent.onEvent((e) => {
        const all = Object.values(convsRef.current)
        const c = all.find((x) => x.runId === e.runId) ?? all.find((x) => x.turns.some((t) => t.id === e.runId))
        if (!c) return
        if (e.type === 'session') {
          const h = c.runHarness ?? c.harness?.id
          if (h) update(c.id, (x) => ({ ...x, sessions: { ...x.sessions, [h]: e.ref } }))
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
              case 'done':
                return { ...t, state: 'done', text: t.text.trim(), tools: settle(t.tools), away: undefined }
              case 'error':
                return { ...t, state: 'error', error: e.message, tools: settle(t.tools), away: undefined }
            }
          }),
        )
        if (e.type === 'done' || e.type === 'error') {
          const queued = convsRef.current[c.id]?.runId === e.runId ? convsRef.current[c.id].queued : null
          update(c.id, (x) =>
            x.runId === e.runId ? { ...x, runId: null, queued: null, unread: x.unread || x.id !== activeRef.current } : x,
          )
          // send whatever was waiting, now this run's over
          if (queued) void sendInRef.current(c.id, queued.text, queued.via)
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
          const c: Live = { ...fresh(h, rec.workdir), id: rec.id, createdAt: rec.createdAt, turns, opened: null, sessions: rec.sessions, runId: d.runId, runHarness: rec.harness }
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
    const quiet = (c: Live) => c.id !== activeRef.current && !c.runId && !c.queued && !c.unread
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
    if (c && c.turns.length === 0 && !c.runId) {
      update(c.id, (x) => ({ ...x, preface: '', queued: null, harness: agentNow(), workdir: workdirRef.current }))
      return
    }
    const next = fresh(agentNow(), workdirRef.current)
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
  const close = useCallback((id: string): { to: { harness?: HarnessId; workdir?: string } | null } | null => {
    const c = convsRef.current[id]
    if (!c) return { to: null }
    if (c.runId) return null
    saveNow(id)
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

  const send = useCallback((text: string, via: 'voice' | 'text') => sendInRef.current(activeRef.current, text, via), [])

  const stop = useCallback(() => {
    const r = active()?.runId
    if (r) void window.mine.agent.cancel(r)
  }, [])

  /** Stop the agent in any open conversation. */
  const stopIn = useCallback((id: string) => {
    const r = convsRef.current[id]?.runId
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
    ) => {
      tell(
        activeRef.current,
        action.error
          ? `(mine: the person said "${short(said, 200)}"; mine tried to ${action.text.toLowerCase()} directly but it failed: ${short(action.error, 300)}.)\n\n`
          : `(mine: the person said "${short(said, 200)}" and mine did it directly: ${action.text}.)\n\n`,
      )
      setTurns((ts) => [
        ...ts,
        { id: uid(), kind: 'user', text: said, via },
        { id: uid(), kind: 'action', said, via, state: 'done', ...action },
      ])
    },
    [],
  )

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

  const clearQueued = useCallback(() => update(activeRef.current, (x) => (x.queued ? { ...x, queued: null } : x)), [])

  const c = convs[activeId] ?? Object.values(convs)[0]
  const turns = c?.turns ?? []
  const runId = c?.runId ?? null
  const current = turns.find((t) => t.kind === 'agent' && t.id === runId)
  const runningTools = current?.kind === 'agent' ? current.tools.filter((t) => t.status === 'running') : []

  const live = useMemo<LiveConversation[]>(
    () =>
      Object.values(convs)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((x) => {
          const last = [...x.turns].reverse().find((t) => t.kind === 'agent')
          return {
            id: x.id,
            title: x.turns.some((t) => t.kind === 'user') ? titleOf(x.turns) : 'New conversation',
            runId: x.runId,
            unread: x.unread,
            failed: last?.kind === 'agent' && last.state === 'error',
            queued: !!x.queued,
            empty: x.turns.length === 0,
            harness: x.harness?.name,
            workdir: x.workdir,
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
    queued: c?.queued ?? null,
    clearQueued,
    send,
    stop,
    stopTool,
    setAlone,
    /** The run on screen is on another computer, keeping going on its own. */
    runningThere: current?.kind === 'agent' && !!current.remote,
    alone: current?.kind === 'agent' && !!current.alone,
    reset,
    open,
    addLocal,
    setView,
    showView,
    askApproval,
    undoLocal,
    handToAgent,
    /** Every open conversation, newest first. */
    live,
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

/** When a run ends, anything still marked running didn't report back. */
function settle(tools: ToolCall[]): ToolCall[] {
  return tools.map((t) => {
    const s = t.status === 'running' || t.status === 'stopping' ? { ...t, status: 'stopped' as const } : t
    return s.task?.status === 'running' ? { ...s, task: { ...s.task, status: 'stopped' } } : s
  })
}
