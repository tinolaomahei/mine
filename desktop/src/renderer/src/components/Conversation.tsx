import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment } from '@shared/ipc'
import type { CommandView as View } from '@shared/commands'
import { needsSignIn } from '@shared/ipc'
import { undoOf, type ToolCall, type Turn } from '@/lib/useConversation'
import { MINE } from '@shared/team'
import { Approval } from './Approval'
import { Avatar, YourAvatar } from './Avatar'
import { CommandView } from './CommandView'
import { Markdown } from './Markdown'
import { ArrowDown, Check, Copy, GitBranch, Pencil, Quote, RotateCcw, Square, Volume2, Zap } from 'lucide-react'
import { SentFiles } from './Attachments'
import { FindBar } from './FindBar'
import { useCommands } from '@/lib/abilities'
import { pictureAt } from '@/lib/attachments'
import { readAloud, stopReading, useReading } from '@/lib/readAloud'
import { announce } from '@/lib/status'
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
function SaidText({ id, text, voice, reveal }: { id: string; text: string; voice: boolean; /** Show the words whatever: something's being looked for in them. */ reveal: boolean }) {
  const [open, toggle] = useSaidOpen(id)
  const shown = open || reveal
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

/** The text selected in one message, if any is. */
export function pickedText(): { text: string; rect: DOMRect } | null {
  const s = window.getSelection()
  if (!s || s.isCollapsed || !s.rangeCount) return null
  const range = s.getRangeAt(0)
  const at = range.commonAncestorContainer
  const host = at instanceof Element ? at : at.parentElement
  const text = s.toString().trim()
  return text && host?.closest('[data-said]') ? { text, rect: range.getBoundingClientRect() } : null
}

/** Beside text selected in a message: ask about just that part. */
function QuoteButton({ onQuote }: { onQuote: (text: string) => void }) {
  const [picked, setPicked] = useState<ReturnType<typeof pickedText>>(null)
  useEffect(() => {
    // once the mouse is up, not while it's still selecting
    const look = () => setTimeout(() => setPicked(pickedText()), 0)
    const gone = () => window.getSelection()?.isCollapsed && setPicked(null)
    const hide = () => setPicked(null)
    document.addEventListener('pointerup', look)
    document.addEventListener('keyup', look)
    document.addEventListener('selectionchange', gone)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('pointerup', look)
      document.removeEventListener('keyup', look)
      document.removeEventListener('selectionchange', gone)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])
  if (!picked) return null
  const { rect } = picked
  return createPortal(
    <button
      type="button"
      // keep the selection until it's quoted
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onQuote(picked.text)
        window.getSelection()?.removeAllRanges()
        setPicked(null)
      }}
      style={{ top: Math.max(56, rect.top - 40), left: Math.max(56, Math.min(window.innerWidth - 56, rect.left + rect.width / 2)) }}
      className="fixed z-[60] flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid shadow-[0_10px_28px_-12px_rgb(0_0_0/0.5)] hover:bg-solid-hover"
    >
      <Quote className="size-3" aria-hidden="true" />
      Quote
    </button>,
    document.body,
  )
}

/** Read a reply out, or say why it can't be. */
export function startReading(id: string, text: string) {
  try {
    readAloud(id, text)
  } catch (err) {
    announce((err as Error).message)
  }
}

/** The small buttons under a message: copy it and branch from it; for the person's own, edit it; for a reply, hear it, and for the latest, try again. */
function MessageActions({
  text,
  onEdit,
  onRetry,
  onBranch,
  readId,
  keep,
}: {
  text: string
  onEdit?: () => void
  onRetry?: () => void
  onBranch?: () => void
  /** It's a reply that can be read out: its id. */
  readId?: string
  keep?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const reading = useReading() === readId && readId !== undefined
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div
      className={cn(
        'mt-1 flex items-center gap-0.5 transition-opacity',
        // the latest reply keeps its buttons showing; the rest show on hover or focus
        !keep && !reading && 'opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100',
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
      {readId !== undefined && (
        <button
          type="button"
          title={reading ? 'Stop reading (Esc)' : 'Read aloud'}
          aria-label={reading ? 'Stop reading' : 'Read aloud'}
          aria-pressed={reading}
          onClick={() => (reading ? stopReading() : startReading(readId, text))}
          className={cn(ACTION, reading && 'text-bloom-deep')}
        >
          {reading ? <Square className="size-3" fill="currentColor" aria-hidden="true" /> : <Volume2 className="size-3.5" aria-hidden="true" />}
        </button>
      )}
      {onBranch && (
        <button type="button" title="Branch from here in a new conversation" aria-label="Branch from here in a new conversation" onClick={onBranch} className={ACTION}>
          <GitBranch className="size-3.5" aria-hidden="true" />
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

/** When something was said: the time, with the day in front unless it was today. */
function When({ at }: { at?: number }) {
  if (!at) return null
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const today = d.toDateString() === new Date().toDateString()
  return (
    <time dateTime={d.toISOString()} title={d.toLocaleString()} className="text-[0.75rem] font-normal text-neutral">
      {today ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`}
    </time>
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
  onBranch,
  onQuote,
  onOpenFile,
  find,
  onFindClose,
  compact,
}: {
  /** Carry on from a message in a new conversation. */
  onBranch?: (turnId: string) => void
  /** Ask about some text selected in a message. */
  onQuote?: (text: string) => void
  /** Open a file or folder that's on a message. */
  onOpenFile?: (f: Attachment) => void
  /** Finding words in this conversation: what to look for to begin with. */
  find?: { q: string } | null
  onFindClose?: () => void
  /** Put something the person said back in the message box, to change and send again. */
  onEdit?: (text: string, files?: Attachment[]) => void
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
  // scrolled up: what the thread was then, so anything since counts as new
  const [away, setAway] = useState<string | null>(null)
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
  const last = turns.at(-1)
  const stamp = `${turns.length}.${last?.id}.${last?.kind === 'agent' ? last.text.length : 0}`
  const jump = () => {
    following.current = true
    setAway(null)
    toBottom()
  }
  useCommands([
    {
      name: 'jump-to-latest',
      title: 'Jump to the latest message',
      description: 'Scroll the conversation on screen down to its latest message.',
      examples: ['jump to the latest', 'go to the bottom', 'scroll down to the end', 'back to the newest message'],
      where: ['conversation'],
      params: {},
      canUndo: false,
      run: () => {
        jump()
        return { quiet: true }
      },
    },
  ])
  const busy = turns.some((t) => t.kind === 'agent' && t.state === 'running')
  useLayoutEffect(() => {
    following.current = true
    setAway(null)
    toBottom()
  }, [lastSaid])
  useLayoutEffect(() => {
    if (following.current) toBottom()
  }, [turns])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    {find && <FindBar list={list} asked={find} stamp={turns} onClose={() => onFindClose?.()} />}
    {onQuote && <QuoteButton onQuote={onQuote} />}
    {away !== null && (
      <button
        type="button"
        onClick={jump}
        aria-label={away !== stamp ? 'Something new: jump to the latest' : 'Jump to the latest'}
        className={cn(
          'absolute bottom-3 left-1/2 z-10 flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border px-3.5 text-[0.8125rem] font-semibold shadow-[0_10px_28px_-14px_rgb(0_0_0/0.4)] transition-colors',
          away !== stamp ? 'border-transparent bg-bloom text-on-bloom hover:bg-solid hover:text-on-solid' : 'border-rule bg-surface text-ink hover:border-ink',
        )}
      >
        <ArrowDown className="size-3.5" aria-hidden="true" />
        {away !== stamp ? 'New below' : 'Latest'}
      </button>
    )}
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        setAway((was) => (following.current ? null : (was ?? stamp)))
      }}
      className="scroll-soft min-h-0 flex-1 overflow-y-auto"
    >
      <ol
        ref={list}
        className={cn('flex flex-col', compact ? 'gap-3 px-3.5 pt-4 pb-3' : 'max-w-[62rem] gap-4 px-5 pt-6 pb-4')}
        aria-label="Conversation"
      >
        {turns.map((t, at) => {
          const pic = compact ? 'size-7 text-[0.6875rem]' : undefined
          const inset = compact ? 'pl-[2.375rem]' : 'pl-12'
          const row = cn('group/msg flex', compact ? 'gap-2.5' : 'gap-3')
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
              <li key={t.id} className={inset}>
                <Approval item={t.item} name={t.name} />
              </li>
            )
          if (t.kind === 'view')
            return (
              <li key={t.id} className={inset}>
                <CommandView view={t.view} onChange={(v) => onSetView?.(t.id, v)} />
              </li>
            )
          if (t.kind === 'action')
            return (
              <li key={t.id} className={row}>
                <Avatar id={MINE} name="mine" hue={0} className={pic} />
                <div className="min-w-0 flex-1">
                <p className="mb-1 flex min-w-0 items-baseline gap-2 text-[0.9375rem] leading-tight font-bold">
                  mine
                  <When at={t.at} />
                  <span className="flex min-w-0 items-center gap-1 font-mono text-[10.5px] font-normal text-neutral">
                    <Zap className="size-3 shrink-0 text-bloom-deep" aria-hidden="true" />
                    <span className="truncate">{t.meta}</span>
                  </span>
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
                </div>
              </li>
            )
          if (t.kind === 'user')
            return (
              <li key={t.id} className={row}>
                <YourAvatar className={pic} />
                <div className="min-w-0 flex-1">
                <p className="mb-1 flex items-baseline gap-2 text-[0.9375rem] leading-tight font-bold">
                  You
                  <When at={t.at} />
                </p>
                {/* something said is a recording in its own bubble; something typed is just its words */}
                <div
                  data-said
                  className={
                    t.via === 'voice'
                      ? 'said w-fit max-w-full rounded-[1.25rem] rounded-tl-md bg-solid px-4 py-2 text-[1.0625rem] leading-snug text-on-solid'
                      : 'prose-agent'
                  }
                >
                  <SaidText id={t.id} text={t.text} voice={t.via === 'voice'} reveal={!!find} />
                </div>
                {t.images && <ImageThumbs paths={t.images} files={t.files} label="What you brought in" className="mt-2" />}
                {t.files && <SentFiles files={t.files.filter((f) => f.kind !== 'image')} onOpen={onOpenFile} />}
                {t.text.trim() && (
                  <MessageActions
                    text={t.text}
                    onEdit={onEdit && (() => onEdit(t.text, t.files ?? t.attached?.map(pictureAt)))}
                    onBranch={onBranch && (() => onBranch(t.id))}
                  />
                )}
                </div>
              </li>
            )
          return (
            <li key={t.id} className={row}>
              <Avatar id={t.who?.id ?? MINE} name={t.who?.name ?? 'mine'} hue={t.who?.hue ?? 0} className={pic} />
              <div className="min-w-0 flex-1">
              <p className="mb-1 flex min-w-0 items-baseline gap-2 text-[0.9375rem] leading-tight font-bold">
                <span className="truncate">{t.who?.name ?? 'mine'}</span>
                <When at={t.at} />
                <span className="shrink-0 font-mono text-[10.5px] font-normal text-neutral">{t.harness}</span>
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
                <div data-said className="prose-agent">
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
                  readId={t.id}
                  onBranch={onBranch && (() => onBranch(t.id))}
                  onRetry={onRetry && t.id === lastReply && !busy ? () => onRetry(t.id) : undefined}
                />
              )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
    </div>
  )
}
