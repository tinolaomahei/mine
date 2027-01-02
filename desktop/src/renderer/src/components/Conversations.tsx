import type { LiveConversation } from '@/lib/useConversation'
import { cn } from '@/lib/utils'

// What the agent in an open conversation is up to, for the lists that show it.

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
