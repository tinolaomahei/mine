import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { History as HistoryIcon, Search, X } from 'lucide-react'
import type { ConversationHit, ConversationSummary, HarnessInfo } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useCommands, type AppCommand } from '@/lib/abilities'
import type { LiveConversation } from '@/lib/useConversation'
import { cn } from '@/lib/utils'
import { confirmFirst } from './ConfirmDialog'
import { ACTIVITY_LABEL, ActivityDot, activityOf } from './Conversations'

const DAY = 86_400_000

const startOfDay = (t: number) => {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function group(t: number, today: number) {
  if (t >= today) return 'Today'
  if (t >= today - DAY) return 'Yesterday'
  if (t >= today - 6 * DAY) return 'This week'
  return 'Earlier'
}

function when(t: number, today: number) {
  const d = new Date(t)
  if (t >= today) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (t >= today - 6 * DAY) return d.toLocaleDateString(undefined, { weekday: 'short' })
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

const folder = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** Past conversations, from the clock in the title bar. */
export function History({
  harnesses,
  current,
  live,
  asking,
  onOpen,
  onDelete,
  open: openProp,
  onOpenChange: setOpenProp,
  startWith = '',
  version,
  menu,
}: {
  /** What to look for when it opens. */
  startWith?: string
  /** Changes when a conversation is renamed or pinned. */
  version: number
  /** The "…" for a conversation: rename, pin, save as a file. */
  menu: (c: ConversationSummary) => ReactNode
  harnesses: HarnessInfo[]
  current: string
  /** The conversations open now, to show what each agent is doing. */
  live: LiveConversation[]
  /** Runs waiting on the person's answer to a permission prompt. */
  asking: Set<string>
  /** find: words that were found in it, to go to. */
  onOpen: (id: string, find?: string) => void
  onDelete: (id: string) => void
  /** Controlled by the app when given, so a command can open it. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = (o: boolean) => (setOpenProp ?? setOpenState)(o)
  const [list, setList] = useState<ConversationSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  const onOpenChange = (o: boolean) => {
    setOpen(o)
  }
  // fresh list each time it opens, however it was opened
  useEffect(() => {
    if (!open) return
    setQuery(startWith)
    void window.mine.conversations.list().then(setList)
  }, [open, startWith])
  useEffect(() => {
    if (open) void window.mine.conversations.list().then(setList)
  }, [version])

  // the words in the conversations too, once there's a pause in the typing
  const [hits, setHits] = useState<{ q: string; found: Map<string, ConversationHit> }>({ q: '', found: new Map() })
  const typed = query.trim()
  useEffect(() => {
    if (!open || typed.length < 2) return
    let live = true
    const t = setTimeout(
      () => void window.mine.conversations.search(typed).then((l) => live && setHits({ q: typed, found: new Map(l.map((h) => [h.id, h])) })),
      200,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [typed, open])
  const searching = typed.length >= 2 && hits.q !== typed
  const hitOf = (id: string) => (typed.length >= 2 && hits.q === typed ? hits.found.get(id) : undefined)

  const today = startOfDay(Date.now())
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out = new Map<string, ConversationSummary[]>()
    for (const c of list ?? []) {
      if (q && !c.title.toLowerCase().includes(q) && !c.workdir.toLowerCase().includes(q) && !hitOf(c.id)) continue
      const g = c.pinned ? 'Pinned' : group(c.updatedAt, today)
      out.set(g, [...(out.get(g) ?? []), c])
    }
    return [...out].sort(([a], [b]) => Number(b === 'Pinned') - Number(a === 'Pinned'))
  }, [list, query, today, hits])

  const liveById = new Map(live.map((c) => [c.id, c]))
  const activity = (id: string) => {
    const c = liveById.get(id)
    return c ? activityOf(c, asking) : 'idle'
  }
  // elsewhere, an agent is working or has news
  const news = live.filter((c) => c.id !== current).map((c) => activityOf(c, asking))
  const badge = news.includes('needs-you') ? 'needs-you' : news.includes('working') ? 'working' : news.find((a) => a !== 'idle')
  const nameOf = (id: string | null) => harnesses.find((h) => h.id === id)?.name ?? id ?? ''
  const searchable = (list?.length ?? 0) > 1

  /** Delete a past conversation, once the person says yes. False when they said no. */
  const remove = async (c: ConversationSummary) => {
    const sure = await confirmFirst({
      title: `Delete “${c.title}”?`,
      body: 'The whole conversation goes, what you said and what the agent said. You can’t undo this.',
      yes: 'Delete',
    })
    if (!sure) return false
    await window.mine.conversations.remove(c.id)
    setList((l) => l?.filter((x) => x.id !== c.id) ?? l)
    onDelete(c.id)
    return true
  }

  // what this list's buttons do, so it can be said too
  const deletable = (list ?? []).filter((c) => !liveById.get(c.id)?.runId)
  useCommands([
    ...(deletable.length
      ? [
          {
            name: 'delete-conversation',
            title: 'Delete a conversation',
            description: 'Delete one of the past conversations for good, after the person says yes to it. One whose agent is working can’t be deleted.',
            examples: ['delete the conversation about the logo', 'get rid of that old chat', 'remove yesterday’s conversation'],
            where: ['history'],
            params: {
              conversation: { about: 'conversation', description: 'Which conversation', required: true, options: deletable.map((c) => ({ value: c.id, description: c.title })) },
            },
            canUndo: false,
            run: async ({ conversation }: Record<string, string>) => {
              const c = deletable.find((x) => x.id === conversation)
              if (!c) throw new Error('That conversation isn’t in the list.')
              return (await remove(c)) ? { say: `Deleted ${c.title}.` } : { say: 'Kept it.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(open
      ? [
          {
            name: 'close-history',
            title: 'Close the conversation list',
            description: 'Close the list of past conversations.',
            examples: ['close the list', 'close the conversation list', 'never mind, close that'],
            where: ['history'],
            params: {},
            canUndo: false,
            run: () => {
              setOpen(false)
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
  ])

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Conversations" className="relative rounded-full">
              <HistoryIcon />
              {badge && <ActivityDot activity={badge} className="absolute top-0.5 right-0.5" />}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{badge ? `Conversations · ${ACTIVITY_LABEL[badge]} elsewhere` : 'Conversations'}</TooltipContent>
      </Tooltip>

      <PopoverContent
        align="end"
        sideOffset={6}
        onOpenAutoFocus={(e) => {
          if (!searchable) return
          e.preventDefault()
          searchRef.current?.focus()
        }}
        className="flex max-h-[min(30rem,calc(100vh-5rem))] w-[min(22rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-xl border-rule bg-surface p-0 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]"
      >
        {searchable && (
          <label className="flex shrink-0 items-center gap-2 border-b border-rule/70 px-3.5">
            <Search className="size-3.5 shrink-0 text-neutral" aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a conversation, or words in one"
              aria-label="Find a conversation"
              spellCheck={false}
              className="h-10 min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none select-text placeholder:text-neutral"
            />
          </label>
        )}

        <div className="scroll-soft min-h-0 overflow-y-auto p-1.5">
          {list === null ? null : list.length === 0 ? (
            <p className="px-2.5 py-6 text-center font-serif text-[1rem] text-muted-foreground">
              Nothing yet. Conversations appear here once you’ve said something.
            </p>
          ) : groups.length === 0 ? (
            <p className="px-2.5 py-6 text-center text-[0.875rem] text-muted-foreground">{searching ? 'Looking…' : `Nothing says “${typed}”.`}</p>
          ) : (
            groups.map(([label, items]) => (
              <section key={label} aria-label={label} className="mb-1 last:mb-0">
                <h3 className="px-2.5 pt-2 pb-1 font-mono text-[10px] text-neutral uppercase">{label}</h3>
                <ul>
                  {items.map((c) => {
                    const here = c.id === current
                    const act = activity(c.id)
                    const working = !!liveById.get(c.id)?.runId
                    const hit = hitOf(c.id)
                    return (
                      <li key={c.id} className="group relative">
                        <button
                          type="button"
                          aria-current={here ? 'true' : undefined}
                          onClick={() => {
                            setOpen(false)
                            if (!here || hit) onOpen(c.id, hit && typed)
                          }}
                          className={cn(
                            'grid w-full grid-cols-[0.75rem_minmax(0,1fr)] items-baseline rounded-lg py-2 pr-2 pl-1.5 group-hover:pr-17 group-focus-within:pr-17 text-left transition-colors duration-100 hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none disabled:opacity-45 disabled:hover:bg-transparent',
                            here && 'bg-paper-2',
                          )}
                        >
                          {act !== 'idle' ? (
                            <ActivityDot activity={act} className="-translate-x-0.5 self-center" />
                          ) : (
                            <span
                              className={cn('size-1.5 -translate-y-px self-center rounded-full', here ? 'bg-bloom-deep' : 'bg-transparent')}
                              aria-hidden="true"
                            />
                          )}
                          <span className="min-w-0">
                            <span className="block truncate text-[0.9375rem] leading-snug">{c.title}</span>
                            <span className="mt-0.5 block truncate font-mono text-[10.5px] text-neutral">
                              {[act !== 'idle' ? ACTIVITY_LABEL[act] : null, nameOf(c.harness), folder(c.workdir), when(c.updatedAt, today)]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                            {hit && (
                              <span className="mt-1 line-clamp-2 text-[0.8125rem] leading-snug text-muted-foreground">
                                {hit.snippet}
                                {hit.count > 1 && <span className="font-mono text-[10px] text-neutral"> · {hit.count} places</span>}
                              </span>
                            )}
                          </span>
                        </button>

                        <span className="absolute top-1/2 right-8.5 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
                          {menu(c)}
                        </span>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => void remove(c)}
                          aria-label={`Delete “${c.title}”`}
                          className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-neutral opacity-0 transition-opacity duration-100 group-hover:opacity-100 hover:bg-paper-3 hover:text-ink focus-visible:opacity-100 disabled:hidden"
                        >
                          <X className="size-3.5" strokeWidth={2.25} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
