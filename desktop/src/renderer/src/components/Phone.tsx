import { useEffect, useState } from 'react'
import { ShieldQuestion, Smartphone, Trash2 } from 'lucide-react'
import type { Attachment } from '@shared/ipc'
import type { MobileState, PhoneFile } from '@shared/mobile'
import { FileLabel } from '@/components/Attachments'
import { usePicture } from '@/components/PictureTray'
import { Row } from '@/components/Settings'
import { useCommands } from '@/lib/abilities'
import { cn } from '@/lib/utils'

// The person's phone: the card that lets one in, the card for what it sends, and its part of Settings.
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

function FromPhone({ file }: { file: Attachment }) {
  const src = usePicture(file.path)
  if (file.kind === 'image')
    return (
      <li className="h-44 min-w-12 shrink-0 overflow-hidden rounded-lg border border-rule bg-paper-2" title={file.name}>
        {src && <img src={src} alt={file.name} className="mx-auto h-full w-auto max-w-72 object-contain" />}
      </li>
    )
  return (
    <li className="flex h-14 max-w-full min-w-0 items-center gap-2 rounded-lg border border-rule bg-paper-2 px-3" title={file.name}>
      <FileLabel file={file} />
    </li>
  )
}

/** What the person shared from their phone: to go on their message, be saved here, or go. */
export function PhoneFiles({ files, onAdd }: { files: PhoneFile[]; onAdd: (files: Attachment[]) => void }) {
  const [saved, setSaved] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ids = files.map((f) => f.id)
  const key = ids.join()
  useEffect(() => setError(null), [key])
  const act = async (what: string) => {
    if (!files.length) throw new Error('There’s nothing from your phone waiting.')
    if (what !== 'add' && what !== 'save' && what !== 'discard') throw new Error('Add it to the message, save it or discard it?')
    setBusy(true)
    try {
      if (what === 'save') {
        const r = await window.mine.mobile.saveFiles(ids)
        if (!r.ok) throw new Error(r.error)
        setSaved(r.value)
        return 'Saved to Downloads'
      }
      if (what === 'add') onAdd(files.map((f) => f.file))
      const r = await window.mine.mobile.clearFiles(ids, what === 'discard')
      if (!r.ok) throw new Error(r.error)
      return what === 'add' ? 'Added to your message' : 'Discarded'
    } finally {
      setBusy(false)
    }
  }
  const click = (what: string) => void act(what).catch((err: Error) => setError(err.message))
  useCommands(
    files.length
      ? [
          {
            name: 'take-from-phone',
            title: 'What to do with what your phone sent',
            description: 'Deal with the pictures or files the person just shared from their phone, which are waiting on a card: put them on the message, save them to Downloads on this computer, or discard them.',
            examples: ['add it to my message', 'save that to this PC', 'download the screenshot from my phone', 'discard what my phone sent'],
            params: {
              what: {
                description: 'What to do with them',
                options: [
                  { value: 'add', description: 'Put them on the message being written' },
                  { value: 'save', description: 'Save them to Downloads on this computer' },
                  { value: 'discard', description: 'Delete them from this computer. The phone keeps its own.' },
                ],
              },
            },
            canUndo: false,
            run: async ({ what }, _said, from) => {
              if (from === 'agent') throw new Error('What comes from the person’s phone is theirs to deal with, on the card mine shows.')
              return { say: await act(what), quiet: true }
            },
          },
        ]
      : [],
  )
  if (!files.length && !saved.length) return null
  return (
    <section
      role="dialog"
      aria-label={files.length ? `From ${files[0].from}` : 'Saved to Downloads'}
      className="fixed top-16 right-4 z-50 w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-rule bg-surface p-4 shadow-xl"
    >
      {files.length ? (
        <>
          <p className="flex items-center gap-2 text-[0.9375rem] font-semibold">
            <Smartphone className="size-4 shrink-0 text-bloom-deep" aria-hidden="true" />
            <span className="truncate">{files.length > 1 ? `${files.length} files from ${files[0].from}` : `From ${files[0].from}`}</span>
          </p>
          <ul className="scroll-soft mt-3 flex max-h-72 flex-wrap gap-2 overflow-y-auto">
            {files.map((f) => (
              <FromPhone key={f.id} file={f.file} />
            ))}
          </ul>
          {error && <p className="mt-2 text-[0.8125rem] text-signal">{error}</p>}
          <div className="mt-4 flex flex-wrap gap-1.5">
            <button type="button" disabled={busy} onClick={() => click('add')} className={solid}>
              Add to message
            </button>
            <button type="button" disabled={busy} onClick={() => click('save')} className={quiet}>
              Save to this PC
            </button>
            <button type="button" disabled={busy} onClick={() => click('discard')} className={cn(btn, 'text-muted-foreground hover:bg-paper-2 hover:text-ink')}>
              Discard
            </button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 text-[0.9375rem] font-semibold">Saved to Downloads</p>
          <button
            type="button"
            onClick={() => {
              void window.mine.commands.reveal(saved[0])
              setSaved([])
            }}
            className={quiet}
          >
            Show in folder
          </button>
          <button type="button" onClick={() => setSaved([])} className={cn(btn, 'text-muted-foreground hover:bg-paper-2 hover:text-ink')}>
            Done
          </button>
        </div>
      )}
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
