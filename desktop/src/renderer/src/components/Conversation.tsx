import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CommandView as View } from '@shared/commands'
import { needsSignIn } from '@shared/ipc'
import { undoOf, type ToolCall, type Turn } from '@/lib/useConversation'
import { Approval } from './Approval'
import { CommandView } from './CommandView'
import { Markdown } from './Markdown'
import { Check, Copy, Pencil, RotateCcw, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { statusOf, ToolChip } from './ToolChip'
import { ImageThumbs, ToolImages } from './ToolImages'
import { SpokenEdits } from './SpokenEdits'
import { editsDone, editsFor } from '@/lib/spokenEdits'
import { useSaidOpen } from '@/lib/saidOpen'

const BARS = 36

/** A waveform for something said: made up, but always the same for the same message. */
function barsOf(id: string, text: string) {
  let h = 2166136261
  for (const c of id + text.length) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h >>> 0) % 1000) / 1000
  }
  // speech comes in phrases: a slow swell under quick variation, tapering at the ends
  const phase = next() * Math.PI * 2
  return Array.from({ length: BARS }, (_, i) => {
    const swell = 0.55 + 0.45 * Math.sin(phase + i * 0.45)
    const taper = Math.min(1, (i + 1) / 4, (BARS - i) / 4)
    return Math.max(0.14, Math.min(1, (0.25 + next() * 0.75) * swell * taper))
  })
}

/** About how long it took to say, at an easy speaking pace. */
const spokenFor = (text: string) => {
  const s = Math.max(1, Math.round((text.trim().split(/\s+/).length / 150) * 60))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** What the person said or typed. Something said sits behind a waveform until it's opened. */
function SaidText({ id, text, voice }: { id: string; text: string; voice: boolean }) {
  const [shown, toggle] = useSaidOpen(id)
  if (!voice) return <Words id={id} text={text} voice={false} />
  return (
    <>
      <button
        type="button"
        className="said-wave"
        aria-expanded={shown}
        aria-label={shown ? 'Hide what you said' : 'Show what you said'}
        title={shown ? 'Hide the words' : 'Show the words'}
        onClick={toggle}
      >
        <span className="said-wave-bars" aria-hidden="true">
          {barsOf(id, text).map((v, i) => (
            <span key={i} style={{ ['--h' as string]: v, ['--i' as string]: i }} />
          ))}
        </span>
        <span className="said-wave-time">{spokenFor(text)}</span>
      </button>
      {shown && (
        <div className="said-words">
          <Words id={id} text={text} voice />
        </div>
      )}
    </>
  )
}

/** The words themselves. Something just said shows its tidying happen first, once. */
function Words({ id, text, voice }: { id: string; text: string; voice: boolean }) {
  const [edits, setEdits] = useState(() => (voice ? editsFor(id, text) : null))
  if (edits)
    return (
      <SpokenEdits
        edits={edits}
        onDone={() => {
          editsDone(id)
          setEdits(null)
        }}
      />
    )
  return <Markdown text={text} breaks />
}

// The harness loading its own tool definitions: not the person's concern.
const HIDDEN = new Set(['ToolSearch'])
const SHOW = 8

/** The images on the person's message, so the reply below doesn't show them again. */
const imagesOn = (t?: Turn) => (t?.kind === 'user' ? t.images : undefined)

const kTokens =(n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

function Tools({ tools, onStop }: { tools: ToolCall[]; onStop?: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const visible = tools.filter((t) => !HIDDEN.has(t.name))
  // a subagent's own calls sit under the call that started it
  const known = new Set(tools.map((t) => t.id))
  const list = visible.filter((t) => !t.parent || !known.has(t.parent))
  const stepsOf = (id: string) => visible.filter((t) => t.parent === id)
  if (!list.length) return null
  // long runs collapse their earlier steps; running ones always stay visible
  const hidden = all ? [] : list.slice(0, Math.max(0, list.length - SHOW)).filter((t) => statusOf(t) !== 'running')
  const shown = list.filter((t) => !hidden.includes(t))
  return (
    <ul className="mb-3 flex flex-wrap gap-1.5" aria-label="Tools used">
      {hidden.length > 0 && (
        <li>
          <button
            type="button"
            onClick={() => setAll(true)}
            className="h-7 rounded-full px-2.5 font-mono text-[10.5px] text-neutral hover:bg-paper-2 hover:text-ink"
          >
            +{hidden.length} earlier
          </button>
        </li>
      )}
      {shown.map((t) => (
        <ToolChip key={t.id} tool={t} steps={stepsOf(t.id)} onStop={onStop} />
      ))}
    </ul>
  )
}

/** Put a message's text on the clipboard. */
export const copyText = (text: string) => navigator.clipboard.writeText(text)

const ACTION = 'flex size-7 items-center justify-center rounded-full text-neutral transition-colors hover:bg-paper-2 hover:text-ink focus-visible:text-ink'

/** The small buttons under a message: copy it, and for the person's own, edit it; for the latest reply, try again. */
function MessageActions({ text, onEdit, onRetry, end, keep }: { text: string; onEdit?: () => void; onRetry?: () => void; end?: boolean; keep?: boolean }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div
      className={cn(
        'mt-1 flex items-center gap-0.5 transition-opacity',
        end && 'justify-end',
        // the latest reply keeps its buttons showing; the rest show on hover or focus
        !keep && 'opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100',
      )}
    >
      <button
        type="button"
        title={copied ? 'Copied' : 'Copy'}
        aria-label={copied ? 'Copied' : 'Copy message'}
        onClick={() => void copyText(text).then(() => setCopied(true))}
        className={ACTION}
      >
        {copied ? <Check className="size-3.5 text-bloom-deep" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      </button>
      {onEdit && (
        <button type="button" title="Edit" aria-label="Edit and send again" onClick={onEdit} className={ACTION}>
          <Pencil className="size-3.5" aria-hidden="true" />
        </button>
      )}
      {onRetry && (
        <button type="button" title="Try again" aria-label="Try again" onClick={onRetry} className={ACTION}>
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

export function Conversation({
  turns,
  harness,
  onStopTool,
  onUndo,
  onHand,
  onSetView,
  onAlone,
  onSignIn,
  onEdit,
  onRetry,
  compact,
}: {
  /** Put something the person said back in the message box, to change and send again. */
  onEdit?: (text: string) => void
  /** Ask again what the person said that this reply was to. */
  onRetry?: (turnId: string) => void
  /** Sign the agent in again, after this reply failed because its login ran out. */
  onSignIn?: (turnId: string) => void
  /** Tighter, for the panel beside a screen. */
  compact?: boolean
  turns: Turn[]
  harness: string
  onStopTool?: (id: string) => void
  onUndo?: (id: string) => void
  onHand?: (id: string) => void
  /** A view changed itself, e.g. a file list opening a subfolder. */
  onSetView?: (turnId: string, view: View) => void
  /** "Keep going on your own" for a run on another computer (the person's click). */
  onAlone?: (on: boolean) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  // Follow the bottom until the reader scrolls up; scrolling back down picks it up again.
  const following = useRef(true)
  const toBottom = () => {
    const el = box.current
    if (el) el.scrollTop = el.scrollHeight
  }

  // Anything that makes the thread taller (streaming text, a file list, a widget
  // sizing itself) keeps it at the bottom while following.
  useEffect(() => {
    const ro = new ResizeObserver(() => following.current && toBottom())
    if (list.current) ro.observe(list.current)
    return () => ro.disconnect()
  }, [])

  // Whatever the person just said always brings the thread to the bottom.
  const lastSaid = [...turns].reverse().find((t) => t.kind === 'user')?.id
  const lastReply = [...turns].reverse().find((t) => t.kind === 'agent')?.id
  const busy = turns.some((t) => t.kind === 'agent' && t.state === 'running')
  useLayoutEffect(() => {
    following.current = true
    toBottom()
  }, [lastSaid])
  useLayoutEffect(() => {
    if (following.current) toBottom()
  }, [turns])

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }}
      className="scroll-soft min-h-0 flex-1 overflow-y-auto"
    >
      <ol
        ref={list}
        className={cn('flex flex-col', compact ? 'gap-6 px-4 pt-4 pb-4' : 'mx-auto max-w-[42rem] gap-8 px-6 pt-8 pb-6')}
        aria-label="Conversation"
      >
        {turns.map((t, at) => {
          if (t.kind === 'note')
            return (
              <li key={t.id} className="flex items-center gap-3 font-mono text-[10.5px] text-neutral uppercase">
                <span className="h-px flex-1 bg-rule" />
                {t.text}
                <span className="h-px flex-1 bg-rule" />
              </li>
            )
          if (t.kind === 'approval')
            return (
              <li key={t.id}>
                <Approval item={t.item} name={t.name} />
              </li>
            )
          if (t.kind === 'view')
            return (
              <li key={t.id}>
                <CommandView view={t.view} onChange={(v) => onSetView?.(t.id, v)} />
              </li>
            )
          if (t.kind === 'action')
            return (
              <li key={t.id}>
                <p className="mb-2 flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
                  <Zap className="size-3 text-bloom-deep" aria-hidden="true" />
                  mine <span aria-hidden="true">·</span> <span className="normal-case">{t.meta}</span>
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className={cn('text-[1.0625rem] font-semibold', t.state !== 'done' && 'text-neutral line-through decoration-1')}>
                    {t.text}
                  </p>
                  {t.state === 'done' && (
                    <span className="flex items-center gap-1">
                      {undoOf(t) && (
                        <button
                          type="button"
                          onClick={() => onUndo?.(t.id)}
                          className="h-7 rounded-full px-2.5 text-sm font-medium text-muted-foreground hover:bg-paper-2 hover:text-ink"
                        >
                          Undo
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onHand?.(t.id)}
                        className="h-7 rounded-full px-2.5 text-sm font-medium text-muted-foreground hover:bg-paper-2 hover:text-ink"
                      >
                        Ask {harness} instead
                      </button>
                    </span>
                  )}
                  {t.state === 'undone' && <span className="font-mono text-[10.5px] text-neutral uppercase">undone</span>}
                  {t.state === 'handed' && <span className="font-mono text-[10.5px] text-neutral uppercase">sent to {harness}</span>}
                </div>
                {t.error && (
                  <p className="mt-2 rounded-lg border border-signal/30 bg-signal/5 px-3 py-2 font-mono text-[11.5px] whitespace-pre-wrap text-signal">
                    {t.error}
                  </p>
                )}
                {t.view && t.state !== 'handed' && (
                  <div className="mt-3">
                    <CommandView view={t.view} onChange={(v) => onSetView?.(t.id, v)} />
                  </div>
                )}
              </li>
            )
          if (t.kind === 'user')
            return (
              <li key={t.id} className="group/msg self-end max-w-[85%]">
                <p className="mb-1.5 text-right font-mono text-[10.5px] text-neutral uppercase">
                  you {t.via === 'voice' ? 'said' : 'typed'}
                </p>
                <div className="said rounded-[1.25rem] rounded-br-md bg-solid px-4 py-2.5 text-[1.0625rem] leading-snug text-on-solid">
                  <SaidText id={t.id} text={t.text} voice={t.via === 'voice'} />
                </div>
                {t.images && <ImageThumbs paths={t.images} label="What you brought in" className="mt-2 justify-end" />}
                {t.text.trim() && <MessageActions end text={t.text} onEdit={onEdit && (() => onEdit(t.text))} />}
              </li>
            )
          return (
            <li key={t.id} className="group/msg">
              <p className="mb-2 flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
                <span className="size-1.5 rounded-full bg-bloom-deep" aria-hidden="true" />
                {t.harness}
              </p>
              {t.compacted?.map((k, i) => (
                <p key={i} className="mb-3 flex items-center gap-3 font-mono text-[10.5px] text-neutral uppercase">
                  <span className="h-px flex-1 bg-rule" />
                  {k.trigger === 'auto' ? 'Context nearly full: summarised the thread' : 'Summarised the thread'}
                  {k.before !== undefined && k.after !== undefined && ` · ${kTokens(k.before)} → ${kTokens(k.after)}`}
                  <span className="h-px flex-1 bg-rule" />
                </p>
              ))}
              {t.compacting && (
                <p className="mb-3 font-mono text-[10.5px] text-neutral uppercase" aria-live="polite">
                  Summarising the thread to free up context…
                </p>
              )}
              {t.gathering && t.state === 'running' && (
                <p className="mb-3 font-mono text-[10.5px] text-neutral uppercase" aria-live="polite">
                  {t.gathering}
                </p>
              )}
              <Tools tools={t.tools} onStop={t.state === 'running' ? onStopTool : undefined} />
              {/* its paths are on the other computer, which mine can't read from here */}
              {!t.remote && <ToolImages tools={t.tools} shown={imagesOn(turns[at - 1])} />}
              {(t.text || t.state === 'running') && (
                <div className="prose-agent">
                  {t.text && <Markdown text={t.text} />}
                  {t.state === 'running' && <span className="caret" aria-label="Working" />}
                </div>
              )}
              {t.state === 'running' && t.remote && (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8125rem] leading-snug text-muted-foreground">
                  <span className={cn('size-1.5 shrink-0 rounded-full', t.away ? 'bg-neutral' : 'bg-bloom-deep')} aria-hidden="true" />
                  <span className="min-w-0 flex-1 basis-[14rem]">
                    {t.away
                      ? `${t.away} is out of reach. It keeps working there, and mine catches up when it’s back.`
                      : t.alone
                        ? 'Keeping going on its own: anything that needs a yes is allowed. You can close mine or your laptop.'
                        : 'It runs on its own there, so you can close mine or your laptop. Anything that needs a yes waits for you, or is turned down while you’re away.'}
                  </span>
                  {onAlone && t.harness === 'Claude Code' && (
                    <button
                      type="button"
                      onClick={() => onAlone(!t.alone)}
                      className="h-7 shrink-0 rounded-full border border-rule px-3 text-[0.8125rem] font-medium text-ink hover:bg-paper-2"
                    >
                      {t.alone ? 'Ask me again' : 'Keep going on your own'}
                    </button>
                  )}
                </div>
              )}
              {t.state === 'error' &&
                (t.error === 'Stopped.' ? (
                  // the person stopped it: not a failure
                  <p className="mt-2 flex items-center gap-1.5 font-mono text-[10.5px] text-neutral uppercase">
                    <span className="size-1.5 rounded-[2px] bg-neutral" aria-hidden="true" />
                    Stopped
                  </p>
                ) : (
                  <>
                    <p className="mt-2 rounded-lg border border-signal/30 bg-signal/5 px-3 py-2 font-mono text-[11.5px] whitespace-pre-wrap text-signal">
                      {t.error}
                    </p>
                    {/* its login ran out: sign back in from here, then try again */}
                    {onSignIn && needsSignIn(t.error) && (
                      <button
                        type="button"
                        onClick={() => onSignIn(t.id)}
                        className="mt-2 h-8 rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid transition-colors hover:bg-solid-hover"
                      >
                        Sign in to {t.harness} again
                      </button>
                    )}
                  </>
                ))}
              {t.views?.map((v, i) => (
                <div key={i} className="mt-3">
                  <CommandView view={v} />
                </div>
              ))}
              {t.state !== 'running' && t.text.trim() && (
                <MessageActions
                  text={t.text}
                  keep={t.id === lastReply}
                  onRetry={onRetry && t.id === lastReply && !busy ? () => onRetry(t.id) : undefined}
                />
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
