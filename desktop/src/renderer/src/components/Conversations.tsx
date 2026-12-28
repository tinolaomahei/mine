import type { ReactNode } from 'react'
import { PanelLeftClose, Pin, Plus, Square, X } from 'lucide-react'
import type { ConversationSummary } from '@shared/ipc'
import type { LiveConversation } from '@/lib/useConversation'
import { cn } from '@/lib/utils'

// The conversations mine has open, each with what its agent is doing, and the
// most recent past ones under them. Any of them is a click away, and switching
// never stops the others.

export type Activity = 'needs-you' | 'working' | 'failed' | 'done' | 'idle'

/** What an open conversation's agent is up to. `asking` holds the runs waiting on a permission answer. */
export function activityOf(c: LiveConversation, asking: Set<string>): Activity {
  if (c.runId && asking.has(c.runId)) return 'needs-you'
  if (c.runId) return 'working'
  if (c.unread && c.failed) return 'failed'
  if (c.unread) return 'done'
  return 'idle'
}

export const ACTIVITY_LABEL: Record<Activity, string> = {
  'needs-you': 'Needs you',
  working: 'Working',
  failed: 'Stopped with a problem',
  done: 'Finished',
  idle: '',
}

/** A dot for what an agent is up to: pulsing while it works, solid once it has news. */
export function ActivityDot({ activity, className }: { activity: Activity; className?: string }) {
  if (activity === 'idle') return <span className={cn('size-2 shrink-0', className)} aria-hidden="true" />
  return (
    <span className={cn('relative grid size-2 shrink-0 place-items-center', className)} aria-hidden="true">
      {(activity === 'working' || activity === 'needs-you') && (
        <span className={cn('absolute inset-0 animate-ping rounded-full opacity-60', activity === 'needs-you' ? 'bg-signal' : 'bg-bloom')} />
      )}
      <span
        className={cn(
          'relative size-2 rounded-full',
          activity === 'needs-you' || activity === 'failed' ? 'bg-signal' : activity === 'working' ? 'bg-bloom-deep' : 'bg-ok',
        )}
      />
    </span>
  )
}

const folder = (p?: string) => (p ? (p.split(/[\\/]/).filter(Boolean).pop() ?? p) : '')

export function Conversations({
  live,
  recent,
  current,
  asking,
  onOpen,
  onNew,
  onClose,
  onStop,
  onAll,
  onHide,
  drafts,
  menu,
}: {
  /** The conversations with a half-written message. */
  drafts: ReadonlySet<string>
  /** The "…" for a conversation: rename, pin, save as a file. */
  menu: (c: { id: string; title: string; pinned?: boolean }) => ReactNode
  live: LiveConversation[]
  /** Past conversations, newest first. Open ones are left out here. */
  recent: ConversationSummary[]
  current: string
  asking: Set<string>
  onOpen: (id: string) => void
  onNew: () => void
  onClose: (id: string) => void
  onStop: (id: string) => void
  /** Show every past conversation. */
  onAll: () => void
  onHide: () => void
}) {
  const open = new Set(live.map((c) => c.id))
  const past = recent.filter((c) => !open.has(c.id))
  const pinned = past.filter((c) => c.pinned)
  const earlier = past.filter((c) => !c.pinned).slice(0, 12)
  const shown = [...live].sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const working = live.filter((c) => c.runId).length

  return (
    <nav aria-label="Conversations" className="flex h-full w-full flex-col border-r border-rule/70 bg-paper-2/40">
      <div className="flex shrink-0 items-center gap-1 px-2.5 pt-3 pb-2">
        <h2 className="min-w-0 flex-1 truncate pl-1.5 font-mono text-[10.5px] text-neutral uppercase">Conversations</h2>
        {working > 0 && (
          <span className="shrink-0 rounded-full bg-bloom-wash px-1.5 py-0.5 font-mono text-[10px] text-ink" title={`${working} working`}>
            {working} working
          </span>
        )}
        <button
          type="button"
          onClick={onNew}
          aria-label="New conversation"
          title="New conversation"
          className="grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <Plus className="size-4" />
        </button>
        <button
          type="button"
          onClick={onHide}
          aria-label="Hide the conversation list"
          title="Hide the list"
          className="grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <PanelLeftClose className="size-4" />
        </button>
      </div>

      <div className="scroll-soft min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        <ul aria-label="Open">
          {shown.map((c) => {
            const here = c.id === current
            const act = activityOf(c, asking)
            return (
              <li key={c.id} className="group relative">
                <button
                  type="button"
                  aria-current={here ? 'true' : undefined}
                  onClick={() => !here && onOpen(c.id)}
                  className={cn(
                    'grid w-full grid-cols-[1rem_minmax(0,1fr)] items-center rounded-lg py-2 pr-2 pl-1.5 group-hover:pr-16 group-focus-within:pr-16 text-left transition-colors duration-100 hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none',
                    here && 'bg-paper-2',
                  )}
                >
                  <ActivityDot activity={act} />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-[0.9rem] leading-snug', here && 'font-semibold', c.empty && 'text-muted-foreground')}>
                      {c.pinned && <Pin className="mr-1 inline size-3 text-bloom-deep" aria-label="Pinned" />}
                      {c.title}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10.5px] text-neutral">
                      {[act !== 'idle' ? ACTIVITY_LABEL[act] : null, c.queued ? `${c.queued} waiting` : null, drafts.has(c.id) && !here ? 'draft' : null, c.harness, folder(c.workdir)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </button>
                {!c.empty && (
                  <span className="absolute top-1/2 right-8 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
                    {menu(c)}
                  </span>
                )}
                {c.runId ? (
                  <button
                    type="button"
                    onClick={() => onStop(c.id)}
                    aria-label={`Stop the agent in “${c.title}”`}
                    title="Stop"
                    className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-neutral opacity-0 transition-opacity duration-100 group-hover:opacity-100 hover:bg-paper-3 hover:text-ink focus-visible:opacity-100"
                  >
                    <Square className="size-3" fill="currentColor" />
                  </button>
                ) : (
                  (live.length > 1 || !c.empty) && (
                    <button
                      type="button"
                      onClick={() => onClose(c.id)}
                      aria-label={`Close “${c.title}”`}
                      title="Close (it stays in past conversations)"
                      className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-neutral opacity-0 transition-opacity duration-100 group-hover:opacity-100 hover:bg-paper-3 hover:text-ink focus-visible:opacity-100"
                    >
                      <X className="size-3.5" strokeWidth={2.25} />
                    </button>
                  )
                )}
              </li>
            )
          })}
        </ul>

        {[
          { name: 'Pinned', list: pinned },
          { name: 'Earlier', list: earlier },
        ].map(({ name, list }) =>
          list.length > 0 && (
          <section key={name} aria-label={name} className="mt-3">
            <h3 className="px-2.5 pt-1 pb-1 font-mono text-[10px] text-neutral uppercase">{name}</h3>
            <ul>
              {list.map((c) => (
                <li key={c.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    className="block w-full truncate rounded-lg py-1.5 pr-2 pl-[1.375rem] group-hover:pr-9 text-left text-[0.875rem] text-muted-foreground transition-colors duration-100 hover:bg-paper-2 hover:text-ink focus-visible:bg-paper-2 focus-visible:outline-none"
                  >
                    {c.title}
                  </button>
                  <span className="absolute top-1/2 right-1.5 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
                    {menu(c)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {past.length > 0 && (
          <button
            type="button"
            onClick={onAll}
            className="mt-1 w-full rounded-lg py-1.5 pl-[1.375rem] text-left font-mono text-[10.5px] text-neutral uppercase hover:bg-paper-2 hover:text-ink"
          >
            All past conversations
          </button>
        )}
      </div>
    </nav>
  )
}
