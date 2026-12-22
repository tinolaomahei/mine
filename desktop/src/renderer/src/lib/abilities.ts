import { createContext, useContext, useEffect, useId, useRef } from 'react'
import type { AppCommandInfo, CommandsState, CommandView } from '@shared/commands'
import type { WidgetInfo } from '@shared/widgets'

// Everything mine can do is a command. mine's own features register here, next
// to the code that implements them, so the decisions model can pick them from
// what the person says and agents can run them with run_command. When you add
// a feature to mine, add its command too.

export type AppOutcome = {
  say?: string
  view?: CommandView
  undo?: () => void | Promise<void>
  /** Don't record it in the conversation (e.g. starting a new one). say still flashes. */
  quiet?: boolean
}

/** agent: an agent (or a widget) ran it, and its call gives up after a few seconds. */
export type RunFrom = 'person' | 'agent'

/** direct: an agent itself ran it, never a widget. */
export type AppCommand = AppCommandInfo & { run: (params: Record<string, string>, said: string, from?: RunFrom, direct?: boolean) => AppOutcome | Promise<AppOutcome> }

let hush = 0

export const hushed = () => hush > 0

async function quietly<T>(nested: boolean, fn: () => Promise<T>): Promise<T> {
  if (nested) hush++
  try {
    return await fn()
  } finally {
    if (nested) hush--
  }
}

/** Add or take away one part's commands, by the part's id. */
export type PutCommands = (id: string, cmds: AppCommand[] | null) => void

export const CommandShelfContext = createContext<PutCommands>(() => {})

const infosOf = (cmds: AppCommand[]) => cmds.map(({ run: _run, ...info }) => info)

/**
 * A part of mine adds the commands for what it shows, for as long as it's
 * showing. Unmounted, they're gone, so the decisions model is only offered
 * what the person can see. Call it with everything the part's buttons, toggles
 * and menus do; the list can change from render to render.
 */
export function useCommands(cmds: AppCommand[]) {
  const put = useContext(CommandShelfContext)
  const id = useId()
  const ref = useRef(cmds)
  ref.current = cmds
  const key = JSON.stringify(infosOf(cmds))

  useEffect(() => {
    const infos = JSON.parse(key) as AppCommandInfo[]
    put(
      id,
      infos.map((info) => ({
        ...info,
        // always the latest render's run, so it sees current state
        run: (params, said, from) => {
          const c = ref.current.find((x) => x.name === info.name)
          if (!c) throw new Error(`mine has no ${info.name} right now.`)
          return c.run(params, said, from)
        },
      })),
    )
  }, [put, id, key])

  useEffect(() => () => put(id, null), [put, id])
}

/** Register mine's own commands with main and answer agents that run them. */
export function useAppCommands(cmds: AppCommand[]) {
  const ref = useRef(cmds)
  ref.current = cmds
  const infos = JSON.stringify(infosOf(cmds))

  useEffect(() => {
    void window.mine.commands.registerApp(JSON.parse(infos))
  }, [infos])

  useEffect(
    () =>
      window.mine.commands.onInvoke(async ({ id, name, params, said, nested, direct }) => {
        const t0 = performance.now()
        try {
          const c = ref.current.find((x) => x.name === name)
          if (!c) throw new Error(`mine has no ${name} right now.`)
          const out = await quietly(!!nested, async () => c.run(params ?? {}, said, 'agent', direct))
          await window.mine.commands.invokeDone(id, { ok: true, say: out.say, view: out.view, canUndo: false, ms: Math.round(performance.now() - t0) })
        } catch (err) {
          await window.mine.commands.invokeDone(id, { ok: false, error: (err as Error).message })
        }
      }),
    [],
  )

  return (name: string) => ref.current.find((c) => c.name === name)
}

/** What views need from the app: the registry, and ways to act. */
export type Abilities = {
  commands: CommandsState | null
  widgets: WidgetInfo[]
  /** Run a command directly with these params (no decisions model). */
  run: (name: string, params: Record<string, string>) => Promise<{ say?: string; view?: CommandView; error?: string }>
  /** Hand text to the agent as if the person said it. */
  ask: (text: string) => void
  /** Run a command or show a widget picked from the commands list, as if the person had asked for it. */
  perform: (kind: 'command' | 'widget', name: string) => void
  /** Open the full-screen explorer at a folder, optionally with a file open. */
  openExplorer: (root: string, file?: string) => void
  /** Pin a widget to a screen (the current one, or the last one visited). */
  addToScreen: (widget: string, props?: Record<string, unknown>) => void
  /** The screen in use. Widgets see only the data its connections sync. */
  screen: string | null
  /** A widget hit an error while running (null once it clears), so it can be handed to the agent. */
  widgetError: (id: string, error: string | null) => void
  /** Hand a broken widget and its error straight to the agent to fix. */
  fixWidget: (id: string, error?: string) => void
  /** Widgets folded away in the conversation, by id. */
  chatHidden: ReadonlySet<string>
  /** Fold a widget away in the conversation, or bring it back. */
  hideInChat: (id: string, hidden: boolean) => void
}

export const AbilitiesContext = createContext<Abilities>({
  commands: null,
  widgets: [],
  run: async () => ({ error: 'Not ready' }),
  ask: () => {},
  perform: () => {},
  openExplorer: () => {},
  addToScreen: () => {},
  screen: null,
  widgetError: () => {},
  fixWidget: () => {},
  chatHidden: new Set(),
  hideInChat: () => {},
})

export const useAbilities = () => useContext(AbilitiesContext)
