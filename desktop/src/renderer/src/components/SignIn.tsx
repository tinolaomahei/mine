import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import type { SignInState } from '@shared/ipc'
import { cn } from '@/lib/utils'

// Signing the agent back in, above the text box while it's under way: the
// browser does the signing in, and this says what's happening and takes the
// code from the page if the browser couldn't hand it back by itself.

const primary =
  'h-8 rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid transition-colors hover:bg-solid-hover disabled:opacity-60'
const quiet =
  'h-8 rounded-full px-3 text-[0.8125rem] font-semibold text-muted-foreground transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-60'

export function SignInCard({
  state,
  agent,
  compact,
  onAgain,
  onRetry,
  onClose,
}: {
  state: Exclude<SignInState, { state: 'idle' }>
  agent: string
  compact?: boolean
  onAgain: () => void
  /** Ask again what failed when the login ran out, if something did. */
  onRetry?: () => void
  /** Stop waiting, or put it away once it's done. */
  onClose: () => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    const r = await window.mine.agent.signInCode(code)
    if (r.ok) {
      setCode('')
      setError(null)
    } else setError(r.error)
  }

  return (
    <section
      role="status"
      aria-label={`Signing in to ${agent}`}
      className={cn('rounded-xl border border-bloom-deep/40 bg-surface', compact ? 'p-3' : 'p-3.5')}
    >
      <p className="flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
        <KeyRound className="size-3.5 text-bloom-deep" aria-hidden="true" />
        Sign in to {agent}
      </p>
      {state.state === 'waiting' && (
        <>
          <p className="mt-1.5 text-[0.9375rem] leading-snug">
            Finish in your browser.{' '}
            {state.url ? (
              <>
                If it didn’t open,{' '}
                <a href={state.url} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">
                  open the sign-in page
                </a>
                .
              </>
            ) : (
              'It’s opening now.'
            )}
          </p>
          {state.asks && (
            <div className="mt-2.5 flex items-center gap-1.5">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && code.trim() && void send()}
                placeholder="Or paste the code the page shows"
                aria-label="Sign-in code"
                spellCheck={false}
                autoComplete="off"
                className="h-8 min-w-0 flex-1 rounded-lg border border-rule bg-surface px-3 font-mono text-[0.8125rem] outline-none focus:border-bloom-deep"
              />
              <button type="button" disabled={!code.trim()} onClick={() => void send()} className={primary}>
                Send
              </button>
            </div>
          )}
          {error && <p className="mt-1.5 text-[0.8125rem] text-signal">{error}</p>}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={onClose} className={quiet}>
              Cancel
            </button>
          </div>
        </>
      )}
      {state.state === 'done' && (
        <>
          <p className="mt-1.5 text-[0.9375rem] leading-snug">You’re signed in again.</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {onRetry && (
              <button type="button" onClick={onRetry} className={primary}>
                Try that again
              </button>
            )}
            <button type="button" onClick={onClose} className={onRetry ? quiet : primary}>
              {onRetry ? 'Not now' : 'Done'}
            </button>
          </div>
        </>
      )}
      {state.state === 'failed' && (
        <>
          <p className="mt-1.5 text-[0.9375rem] leading-snug">Signing in didn’t finish.</p>
          <p className="mt-1 font-mono text-[11.5px] whitespace-pre-wrap text-signal">{state.message}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={onAgain} className={primary}>
              Try again
            </button>
            <button type="button" onClick={onClose} className={quiet}>
              Close
            </button>
          </div>
        </>
      )}
    </section>
  )
}
