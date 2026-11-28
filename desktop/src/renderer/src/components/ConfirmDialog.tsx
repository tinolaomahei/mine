import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { AlertDialog } from 'radix-ui'

// Before anything in mine is deleted, the person says so. Anywhere can ask
// (a button, a command, an agent running one) and the answer only ever comes
// from a click here. Keep it is where focus starts, so a stray Enter keeps it.

export type ConfirmAsk = {
  title: string
  body?: ReactNode
  /** The button that goes ahead, like "Delete". */
  yes: string
  no?: string
  /** One more thing they can choose to do as well, like deleting what's inside. */
  also?: { label: string; detail?: ReactNode; checked?: boolean }
  /** Close as a no after this long, for an agent that can't wait forever. */
  timeout?: number
}

export type ConfirmAnswer = false | { also: boolean }

type Pending = ConfirmAsk & { id: number; answer: (a: ConfirmAnswer) => void }

let queue: Pending[] = []
let next = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))

/** Ask the person first. Resolves false if they keep it. */
export function confirmFirst(ask: ConfirmAsk): Promise<ConfirmAnswer> {
  return new Promise((resolve) => {
    const id = next++
    let timer: ReturnType<typeof setTimeout> | undefined
    let done = false
    const answer = (a: ConfirmAnswer) => {
      if (done) return
      done = true
      clearTimeout(timer)
      queue = queue.filter((p) => p.id !== id)
      emit()
      resolve(a)
    }
    if (ask.timeout) timer = setTimeout(() => answer(false), ask.timeout)
    queue = [...queue, { ...ask, id, answer }]
    emit()
  })
}

/** Whether a question is on screen, so keys typed go to it and nowhere else. */
export const confirmShowing = () => queue.length > 0

function Ask({ ask }: { ask: Pending }) {
  const [also, setAlso] = useState(!!ask.also?.checked)
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && ask.answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[90] bg-ink/25 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialog.Content
          onEscapeKeyDown={(e) => {
            e.preventDefault()
            ask.answer(false)
          }}
          className="fixed top-1/2 left-1/2 z-[91] flex max-h-[min(36rem,calc(100vh-4rem))] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-rule bg-surface p-5 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.35)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <AlertDialog.Title className="font-display text-[1.25rem] leading-tight font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">
            {ask.title}
          </AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div className="mt-2 font-serif text-[1rem] leading-snug text-muted-foreground">{ask.body ?? 'You can’t undo this.'}</div>
          </AlertDialog.Description>
          {ask.also && (
            <label className="mt-4 flex min-h-0 cursor-pointer gap-3 rounded-xl border border-rule p-3 has-[:checked]:border-signal/50 has-[:checked]:bg-signal/5">
              <input type="checkbox" checked={also} onChange={(e) => setAlso(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--signal)]" />
              <span className="flex min-h-0 min-w-0 flex-col">
                <span className="text-[0.9375rem] font-semibold">{ask.also.label}</span>
                {ask.also.detail && <span className="scroll-soft mt-1 max-h-48 overflow-y-auto text-[0.8125rem] leading-snug text-muted-foreground">{ask.also.detail}</span>}
              </span>
            </label>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel className="h-9 rounded-full border border-rule px-4 text-sm font-semibold whitespace-nowrap transition-colors hover:bg-paper-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
              {ask.no ?? 'Keep it'}
            </AlertDialog.Cancel>
            <AlertDialog.Action
              onClick={() => ask.answer({ also })}
              className="h-9 rounded-full bg-signal px-4 text-sm font-semibold whitespace-nowrap text-paper transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              {ask.also && also ? `${ask.yes} all of it` : ask.yes}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

/** Shows the questions, one at a time. Render it once, near the top. */
export function ConfirmHost() {
  const asks = useSyncExternalStore(subscribe, () => queue)
  const top = asks[0]
  return top ? <Ask key={top.id} ask={top} /> : null
}
