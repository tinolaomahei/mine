import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type { Context } from '@/lib/useConversation'
import { isRemote } from '@shared/computers'
import { allMentions, findMentions } from '@/lib/mentions'
import { recentFiles, within } from '@/lib/recentFiles'
import { cn } from '@/lib/utils'

// Typing "/" in the text box lists the slash commands the agent takes, like
// its own terminal does. Most go straight to the agent as typed; a few mine
// answers itself because they can't work outside a terminal (see App.tsx).

export type Slash = { name: string; about?: string; mine?: boolean; /** For a file: what goes in the message, when that isn't just its name. */ insert?: string }

/** A file in the working folder as "@" writes it. Always with a dot or a slash, so it can't be taken for @screenshot. */
function fileItem(rel: string, folder: boolean): Slash {
  const path = rel.replace(/\\/g, '/') + (folder ? '/' : '')
  const safe = /[./]/.test(path) && !findMentions(`@${path}`).length ? path : `./${path}`
  return { name: path, about: folder ? 'Folder' : undefined, insert: /\s/.test(safe) ? `@"${safe}"` : `@${safe}` }
}

/** The files in the working folder that fit what's typed after "@". Before anything's typed, the ones opened lately. */
function useFiles(typed: string | undefined, folder: string | undefined): Slash[] {
  const [found, setFound] = useState<{ typed: string; items: Slash[] }>({ typed: '', items: [] })
  // "@screenshot-5s" is a mention with something to say, not a file
  const looking = typed && folder && !findMentions(`@${typed}`).some((m) => m.param !== undefined) ? typed : ''
  useEffect(() => {
    if (!looking || !folder) return
    let live = true
    const want = looking.toLowerCase()
    const name = looking.split('/').filter(Boolean).pop() ?? ''
    if (!name || /^\.+$/.test(name)) return
    const t = setTimeout(
      () =>
        void window.mine.files.find(folder, name).then((r) => {
          if (!live) return
          const items = r.matches.flatMap((m) => {
            const rel = within(folder, m.path)
            return rel ? [fileItem(rel, m.kind === 'dir')] : []
          })
          setFound({ typed: looking, items: want.includes('/') ? items.filter((i) => i.name.toLowerCase().includes(want.replace(/^\.\//, ''))) : items })
        }),
      // on another computer every folder is a round trip, so wait for a longer pause
      isRemote(folder) ? 500 : 120,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [looking, folder])
  if (typed === undefined || !folder) return []
  if (typed === '')
    return recentFiles()
      .flatMap((p) => within(folder, p) ?? [])
      .slice(0, 6)
      .map((rel) => fileItem(rel, false))
  return looking && found.typed === looking ? found.items : []
}

/** A few of Claude Code's, in words. The rest are named only. */
const ABOUT: Record<string, string> = {
  compact: 'Summarise the thread so far to free up context',
  context: 'What’s taking up the context',
  cost: 'What this conversation has cost',
  usage: 'How much of your plan is used',
  model: 'Which model it’s using',
  init: 'Write a CLAUDE.md for this folder',
  review: 'Review a pull request',
  'security-review': 'Look for security problems in the changes',
  memory: 'Its memory files',
  mcp: 'Its MCP servers',
  agents: 'Its subagents',
}

/** Commands, filtered by what's typed: an exact match, then names that start with it, then ones that contain it. */
function matches(all: Slash[], typed: string) {
  const q = typed.toLowerCase()
  const starts = all
    .filter((c) => c.name.toLowerCase().startsWith(q))
    .sort((a, b) => Number(b.name.toLowerCase() === q) - Number(a.name.toLowerCase() === q))
  const has = all.filter((c) => !starts.includes(c) && c.name.toLowerCase().includes(q))
  return [...starts, ...has].slice(0, 8)
}

/**
 * The menu for a text box. `onKeyDown` goes first in the box's own handler and
 * says whether it used the key. `run` sends a command picked from the menu.
 */
export function useSlashMenu({
  draft,
  setDraft,
  agentCommands,
  ours,
  run,
  folder,
  people,
}: {
  /** The agents "@" can call on here. */
  people: Slash[]
  /** The working folder: "@" finds files in it. */
  folder?: string
  draft: string
  setDraft: (s: string) => void
  agentCommands: string[]
  /** mine's own, which take the place of the agent's of the same name. */
  ours: Slash[]
  run: (text: string) => void
}) {
  const all = useMemo(() => {
    const mine = new Set(ours.map((c) => c.name))
    return [...ours, ...agentCommands.filter((n) => !mine.has(n)).map((name) => ({ name, about: ABOUT[name] }))]
  }, [agentCommands, ours])
  const slashTyped = /^\/(\S*)$/.exec(draft)?.[1]
  // "@" at the end of the text lists the context a message can bring in (lib/mentions.ts)
  const atTyped = slashTyped === undefined ? /(?:^|\s)@([^\s@"]*)$/.exec(draft)?.[1] : undefined
  const mention = atTyped !== undefined
  const typed = slashTyped ?? atTyped
  const [hidden, setHidden] = useState<string | null>(null)
  const files = useFiles(atTyped, folder)
  const list =
    typed === undefined || hidden === draft
      ? []
      : mention
        ? [
            ...matches(people, typed),
            ...matches(
              allMentions().map((m) => ({ name: m.name, about: m.examples?.length ? `${m.about} · @${m.name}-${m.examples[0]}` : m.about })),
              typed,
            ),
            ...files,
          ]
        : matches(all, typed)
  const [at, setAt] = useState(0)
  useEffect(() => setAt(0), [typed])
  // stays open on an exact match, so "/clear" still shows /clear to run; filling one in adds a space, which closes it
  const open = list.length > 0
  const sign = mention ? '@' : '/'

  const pick = (c: Slash, send: boolean) => {
    // a mention fills in, so the rest of the message can follow
    if (mention) setDraft(`${draft.slice(0, draft.length - typed!.length - 1)}${c.insert ?? `@${c.name}`} `)
    else if (send) {
      setDraft('')
      run(`/${c.name}`)
    } else setDraft(`/${c.name} `)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing) return false
    const n = list.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
    } else if (e.key === 'Tab') pick(list[at] ?? list[0], false)
    else if (e.key === 'Enter' && !e.shiftKey) pick(list[at] ?? list[0], true)
    else if (e.key === 'Escape') setHidden(draft)
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }

  const menu = open ? (
    <ul
      role="listbox"
      aria-label={mention ? 'Agents, files and context to bring in' : 'Slash commands'}
      className="scroll-soft absolute right-0 bottom-full left-0 z-30 mb-2 max-h-72 overflow-y-auto rounded-2xl border border-rule bg-surface p-1 shadow-[0_12px_32px_-14px_rgb(0_0_0/0.3)]"
    >
      {list.map((c, i) => (
        <li key={c.name} role="option" aria-selected={i === at}>
          <button
            type="button"
            // keep the cursor in the text box
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setAt(i)}
            onClick={() => pick(c, true)}
            className={cn('flex w-full items-baseline gap-3 rounded-xl px-3 py-1.5 text-left', i === at && 'bg-paper-2')}
          >
            <span className="shrink-0 font-mono text-[0.8125rem] text-ink">
              {sign}
              {c.name}
            </span>
            {c.about && <span className="min-w-0 truncate text-[0.8125rem] text-muted-foreground">{c.about}</span>}
            {c.mine && <span className="ml-auto shrink-0 font-mono text-[10px] text-neutral uppercase">mine</span>}
          </button>
        </li>
      ))}
      <li className="px-3 pt-1 pb-0.5 font-mono text-[10px] text-neutral">
        {mention ? '↑↓ choose · ↵ or tab fill in · esc hide' : '↑↓ choose · ↵ run · tab fill in · esc hide'}
      </li>
    </ul>
  ) : null

  return { menu, onKeyDown, open }
}

const tokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** How full the agent's context is, as a small ring and a number. */
export function ContextMeter({ context, compacting, className }: { context?: Context; compacting?: boolean; className?: string }) {
  if (compacting)
    return (
      <span className={cn('inline-flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] text-neutral', className)} aria-live="polite">
        <span className="size-2.5 animate-pulse rounded-full bg-bloom-deep" aria-hidden="true" />
        compacting
      </span>
    )
  if (!context) return null
  const share = context.window ? Math.min(1, context.used / context.window) : undefined
  const pct = share === undefined ? undefined : Math.round(share * 100)
  const r = 5
  const len = 2 * Math.PI * r
  const label =
    share === undefined
      ? `${tokens(context.used)} tokens of context used`
      : `${tokens(context.used)} of ${tokens(context.window!)} tokens of context used (${pct}%). It compacts the thread by itself when it’s nearly full, or type /compact.`
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] text-neutral', share !== undefined && share >= 0.8 && 'text-signal', className)}
      title={label}
      aria-label={label}
    >
      {share !== undefined && (
        <svg viewBox="0 0 14 14" className="size-3 -rotate-90" aria-hidden="true">
          <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={`${share * len} ${len}`} />
        </svg>
      )}
      {pct === undefined ? tokens(context.used) : `${pct}%`}
    </span>
  )
}
