import { ArrowDown, ArrowUp, Paperclip, Pencil, X } from 'lucide-react'
import type { Queued } from '@/lib/useConversation'
import { cn } from '@/lib/utils'

const BUTTON = 'grid size-6 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-3 hover:text-ink disabled:invisible'

/**
 * The messages waiting for the agent, in the order they'll go. When a reply
 * was stopped or failed they wait for the person to say go.
 */
export function QueueStrip({
  queue,
  held,
  onMove,
  onEdit,
  onDrop,
  onSend,
  className,
}: {
  queue: Queued[]
  /** Nothing's running, so they won't go by themselves. */
  held: boolean
  onMove: (id: string, by: -1 | 1) => void
  onEdit: (id: string) => void
  onDrop: (id: string) => void
  onSend: () => void
  className?: string
}) {
  if (!queue.length) return null
  return (
    <section aria-label="Messages waiting" className={cn('rounded-2xl bg-paper-2 py-1.5 pr-1.5 pl-3.5', className)}>
      <div className="flex h-6 items-center gap-2">
        <h2 className="flex-1 font-mono text-[10.5px] text-neutral uppercase">
          {held ? 'On hold' : 'Up next'}
          {queue.length > 1 && ` · ${queue.length}`}
        </h2>
        {held && (
          <button type="button" onClick={onSend} className="h-6 rounded-full bg-bloom px-2.5 text-[0.75rem] font-semibold text-on-bloom hover:bg-solid hover:text-on-solid">
            Send next
          </button>
        )}
      </div>
      <ol className="scroll-soft max-h-32 overflow-y-auto">
        {queue.map((q, i) => (
          <li key={q.id} className="group/q flex items-center gap-0.5 text-sm">
            <span className="min-w-0 flex-1 truncate py-0.5" title={q.text}>
              {/* said already, to several agents: this is the next one's turn */}
              {q.relay !== undefined && <span className="font-semibold">{q.relay?.name ?? 'mine'} answers: </span>}
              {q.text}
            </span>
            {!!q.files?.length && (
              <span className="flex shrink-0 items-center gap-0.5 px-1 font-mono text-[10px] text-neutral" title={q.files.map((f) => f.name).join(', ')}>
                <Paperclip className="size-3" aria-hidden="true" />
                {q.files.length}
              </span>
            )}
            {queue.length > 1 && (
              <>
                <button type="button" disabled={i === 0} onClick={() => onMove(q.id, -1)} aria-label="Send this one sooner" title="Sooner" className={BUTTON}>
                  <ArrowUp className="size-3" />
                </button>
                <button type="button" disabled={i === queue.length - 1} onClick={() => onMove(q.id, 1)} aria-label="Send this one later" title="Later" className={BUTTON}>
                  <ArrowDown className="size-3" />
                </button>
              </>
            )}
            {q.relay === undefined && (
              <button type="button" onClick={() => onEdit(q.id)} aria-label="Put this back in the message box" title="Edit" className={BUTTON}>
                <Pencil className="size-3" />
              </button>
            )}
            <button type="button" onClick={() => onDrop(q.id)} aria-label="Drop this message" title="Drop it" className={BUTTON}>
              <X className="size-3" strokeWidth={2.5} />
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
