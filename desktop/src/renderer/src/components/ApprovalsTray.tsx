import { useState } from 'react'
import { ShieldQuestion } from 'lucide-react'
import { QUESTION_TOOL, type PermissionAsk, type PermissionChoice } from '@shared/permissions'
import { PermissionPrompt } from '@/components/PermissionPrompt'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// Everything waiting on the person's OK, wherever it comes from: a job's
// workers (which never ask inside a conversation), conversations in the
// background, and this one. Grouped by where it comes from, with Approve all.
// Like every ask card, only the person's click answers: none of these buttons
// is a command, and nothing here answers on its own.

export type AskGroup = {
  key: string
  /** "Paperwork for ENF-175", "Fix the login bug"… */
  label: string
  /** "job" or "conversation", and the screen it was started from if known. */
  kind: 'job' | 'conversation' | 'other'
  screen?: string
  asks: PermissionAsk[]
}

const button =
  'h-7 shrink-0 rounded-full border border-rule px-3 text-[0.75rem] font-semibold transition-colors hover:bg-paper-2 disabled:opacity-60'

/** Questions want answers, not leave, so Approve all leaves them for the person. */
const approvable = (asks: PermissionAsk[]) => asks.filter((a) => a.tool !== QUESTION_TOOL)

export function ApprovalsTray({ groups, open, onOpen }: { groups: AskGroup[]; open: boolean; onOpen: (open: boolean) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const total = groups.reduce((n, g) => n + g.asks.length, 0)
  if (!total) return null

  const answerAll = async (key: string, asks: PermissionAsk[], choice: PermissionChoice = 'allow') => {
    setBusy(key)
    try {
      for (const a of asks) await window.mine.permissions.answer(a.id, choice)
    } finally {
      setBusy(null)
    }
  }
  // "all changes for this job" covers its connection changes; anything else it's waiting on is just allowed once
  const allowJob = async (g: AskGroup) => {
    const offer = g.asks.find((a) => a.grant?.job)
    setBusy(g.key)
    try {
      if (offer) await window.mine.permissions.answer(offer.id, 'grant-job-all')
      const rest = approvable(g.asks).filter((a) => a.id !== offer?.id && !a.grant?.job)
      for (const a of rest) await window.mine.permissions.answer(a.id, 'allow')
    } finally {
      setBusy(null)
    }
  }
  const everyone = groups.flatMap((g) => approvable(g.asks))

  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${total} ${total === 1 ? 'approval' : 'approvals'} waiting on you`}
          title={`${total} waiting on you`}
          className="flex h-7 items-center gap-1 rounded-full bg-bloom-wash px-2 font-mono text-[11px] font-semibold text-ink transition-colors hover:bg-bloom-wash/70"
        >
          <ShieldQuestion className="size-3.5 text-bloom-deep" />
          {total}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="flex max-h-[min(80vh,44rem)] w-[min(32rem,calc(100vw-2rem))] flex-col rounded-xl border-rule bg-surface p-0 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]"
      >
        <div className="flex items-center gap-2 border-b border-rule/70 px-3 py-2">
          <p className="font-mono text-[10.5px] text-neutral uppercase">Waiting on you · {total}</p>
          {everyone.length > 1 && groups.length > 1 && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void answerAll('*', everyone)}
              title="Allow each of these once. Questions still wait for your answer."
              className={cn(button, 'ml-auto bg-solid text-on-solid border-transparent hover:bg-solid-hover')}
            >
              Approve all {everyone.length}
            </button>
          )}
        </div>
        <div className="scroll-soft flex flex-col gap-3 overflow-y-auto p-2.5">
          {groups.map((g) => {
            const ok = approvable(g.asks)
            const jobOffer = g.kind === 'job' && g.asks.some((a) => a.grant?.job)
            return (
              <section key={g.key} aria-label={g.label} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.875rem] font-semibold">{g.label}</p>
                    <p className="truncate font-mono text-[10.5px] text-neutral uppercase">
                      {g.kind === 'job' ? 'job' : g.kind === 'conversation' ? 'conversation' : 'mine'}
                      {g.screen && ` · ${g.screen}`} · {g.asks.length} waiting
                    </p>
                  </div>
                  {jobOffer && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void allowJob(g)}
                      title="Every change this job makes in your connected accounts goes through without asking until it ends, on any connection. Deletes still ask. Each one is logged in Settings. Anything else it’s waiting on is allowed once."
                      className={cn(button, 'hover:border-bloom-deep/50 hover:bg-bloom-wash')}
                    >
                      Allow all for this job
                    </button>
                  )}
                  {ok.length > 1 && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void answerAll(g.key, ok)}
                      title="Allow each of these once."
                      className={button}
                    >
                      {busy === g.key ? 'Approving…' : `Approve all ${ok.length}`}
                    </button>
                  )}
                </div>
                {g.asks.map((a) => (
                  <PermissionPrompt key={a.id} ask={a} compact />
                ))}
              </section>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
