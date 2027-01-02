import { useEffect, useState } from 'react'
import { ShieldQuestion, Smartphone, Trash2 } from 'lucide-react'
import type { MobileState } from '@shared/mobile'
import { Row } from '@/components/Settings'
import { cn } from '@/lib/utils'

// The person's phone: the card that lets one in, and its part of Settings.
// Letting a phone in and OKing a reaction are only ever clicks here.

const btn = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors disabled:opacity-60'
const quiet = cn(btn, 'border border-rule hover:bg-paper-2')
const solid = cn(btn, 'bg-solid text-on-solid hover:bg-solid-hover')

/** A phone asking to connect, over whatever's on screen. */
export function PhoneAsking({ asking }: { asking: MobileState['asking'] }) {
  const [busy, setBusy] = useState(false)
  useEffect(() => setBusy(false), [asking?.id])
  if (!asking) return null
  const decide = (yes: boolean) => {
    setBusy(true)
    void window.mine.mobile.decide(asking.id, yes)
  }
  return (
    <section
      role="alertdialog"
      aria-label={`${asking.name} wants to connect`}
      className="fixed top-16 left-1/2 z-50 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-bloom-deep/40 bg-surface p-5 shadow-xl"
    >
      <p className="flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
        <Smartphone className="size-3.5 text-bloom-deep" aria-hidden="true" />
        A phone wants to connect
      </p>
      <p className="mt-2 text-[1.0625rem] leading-snug font-semibold">{asking.name}</p>
      {asking.model && asking.model !== asking.name && <p className="text-[0.8125rem] text-muted-foreground">{asking.model}</p>}
      <p className="mt-4 font-mono text-[2rem] leading-none font-medium tracking-[0.08em]" aria-label={`Code ${asking.code.split('').join(' ')}`}>
        {asking.code.slice(0, 3)} {asking.code.slice(3)}
      </p>
      <p className="mt-3 font-serif text-[0.9375rem] leading-snug text-muted-foreground">
        Connect only if your phone shows this same code. It can then see and change the data its pages use, and set off your reactions.
      </p>
      <div className="mt-4 flex gap-1.5">
        <button type="button" disabled={busy} onClick={() => decide(true)} className={solid}>
          Connect
        </button>
        <button type="button" disabled={busy} onClick={() => decide(false)} className={cn(btn, 'text-muted-foreground hover:bg-paper-2 hover:text-ink')}>
          Not now
        </button>
      </div>
    </section>
  )
}

const ago = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function PhonePart({ state, toggle }: { state: MobileState | null; toggle: (on: boolean, change: (on: boolean) => void) => React.ReactNode }) {
  const [error, setError] = useState<string | null>(null)
  if (!state) return null
  const act = (p: Promise<{ ok: boolean; error?: string }>) => {
    setError(null)
    void p.then((r) => !r.ok && setError(r.error ?? 'That didn’t work.'))
  }
  return (
    <>
      <Row
        label="Let your phone find this computer"
        detail={
          state.on ? (
            <>
              Open mine on your phone, on the same Wi-Fi, and pick {state.name}.
              {state.addresses[0] && (
                <>
                  {' '}
                  If it isn’t listed, type in <span className="font-mono text-[11.5px] text-ink">{state.addresses[0]}</span>.
                </>
              )}
            </>
          ) : (
            'Off: nothing on your network can reach mine.'
          )
        }
      >
        {toggle(state.on, (on) => act(window.mine.mobile.turn(on)))}
      </Row>
      {state.phones.map((p) => (
        <Row key={p.id} label={p.name} detail={p.connected ? 'Connected now' : `Last here ${ago(p.lastSeen)}`}>
          <button type="button" onClick={() => act(window.mine.mobile.forget(p.id))} className={quiet}>
            Forget
          </button>
        </Row>
      ))}
      {state.pages.length > 0 && <h4 className="mt-3 text-[0.9375rem] font-semibold">Pages</h4>}
      {state.pages.map((p) => (
        <Row key={p.name} label={p.title} detail={p.error ? <span className="text-signal">{p.error}</span> : <span className="font-mono text-[11px]">{p.name}</span>}>
          {!p.error && state.phones.some((x) => x.connected) && (
            <button type="button" onClick={() => act(window.mine.mobile.open(p.name))} className={quiet}>
              Open on phone
            </button>
          )}
          <button type="button" aria-label={`Delete ${p.title}`} title="Delete" onClick={() => act(window.mine.mobile.removePage(p.name))} className={cn(quiet, 'px-2')}>
            <Trash2 className="size-3.5" />
          </button>
        </Row>
      ))}
      {state.reactions.length > 0 && <h4 className="mt-3 text-[0.9375rem] font-semibold">Reactions</h4>}
      {state.reactions.map((r) => (
        <Row
          key={r.id}
          label={r.title}
          detail={
            <>
              <span className="block">
                When <span className="font-mono text-[11.5px] text-ink">{r.on}</span> happens:
              </span>
              {r.steps.map((s, i) => (
                <span key={i} className="block">
                  {s}
                </span>
              ))}
              {r.lastError && <span className="mt-1 block text-signal">{r.lastError}</span>}
            </>
          }
        >
          {r.needsOk && (
            <button type="button" onClick={() => act(window.mine.mobile.approveReaction(r.id, r.steps))} className={solid}>
              <ShieldQuestion className="size-3.5" aria-hidden="true" />
              Approve
            </button>
          )}
          <button type="button" aria-label={`Delete ${r.title}`} title="Delete" onClick={() => act(window.mine.mobile.removeReaction(r.id))} className={cn(quiet, 'px-2')}>
            <Trash2 className="size-3.5" />
          </button>
        </Row>
      ))}
      {(error ?? state.error) && <p className="text-[0.8125rem] text-signal">{error ?? state.error}</p>}
    </>
  )
}
