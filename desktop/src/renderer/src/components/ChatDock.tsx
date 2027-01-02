import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { ArrowUp, Ear, Maximize2, Mic, PanelRightClose, Square, X } from 'lucide-react'
import type { Turn } from '@/lib/useConversation'
import { pasteFiles, useFileDrop } from '@/lib/attachments'
import { AttachButton, DropHint } from './Attachments'
import { LiveWords } from './LiveWords'
import type { MicLook } from '@/lib/useSpeech'
import { calm, morphOrb, ORB } from '@/lib/orbMorph'
import { keysFor } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'

// The conversation when a screen is showing: either a panel down the right
// side (still fully usable, with the screen making room beside it) or just a
// button in the bottom-right corner. The panel's left edge drags to make it
// wider or narrower. The button peeks at what's happening: what mine just
// did, or the agent's reply as it comes in.

export type DockState = 'panel' | 'button'

/** The panel's width in pixels: where it starts, and how narrow or wide it can go. */
export const PANEL = { width: 400, min: 320, max: 720 }
/** A width the panel can be, leaving the screen beside it at least half the window. */
export const clampPanel = (w: number) =>
  Math.round(Math.max(PANEL.min, Math.min(PANEL.max, Math.min(window.innerWidth / 2, Number(w) || PANEL.width))))

const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_#>|]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

function tail(text: string, n = 180) {
  const t = plain(text)
  return t.length <= n ? t : '…' + t.slice(t.length - n).replace(/^\S*\s/, '')
}

/** What the button shows next to itself, if anything. */
function peekOf(turns: Turn[], harness: string): { key: string; text: string; who: string } | null {
  const last = turns.at(-1)
  if (!last) return null
  if (last.kind === 'agent') {
    const working = last.state === 'running'
    const sub = [...last.tools].reverse().find((t) => t.task?.status === 'running')
    const tool = [...last.tools].reverse().find((t) => t.status === 'running')
    const doing = sub ? `Subagent: ${sub.task?.doing ?? sub.task?.about ?? sub.name}` : tool ? `Working: ${tool.name}` : 'Working on it…'
    const text = last.text ? tail(last.text) : working ? doing : (last.error ?? '')
    return text ? { key: `${last.id}.${last.state}`, text, who: last.who?.name ?? harness } : null
  }
  if (last.kind === 'action')
    return {
      key: `${last.id}.${last.state}`,
      text: last.error ? `${last.text}: ${last.error}` : last.text,
      who: 'mine',
    }
  if (last.kind === 'user') return { key: last.id, text: last.text, who: 'you' }
  return null
}

/** What goes with the message: the tray of it (PictureTray), and ways to add more. */
export type Extras = {
  tray: ReactNode
  any: boolean
  /** A picture on the clipboard was pasted. */
  onPaste: () => void
  onFiles: (files: File[]) => void
  /** Choose files with the paperclip. */
  onPick: () => void
}

export const DockComposer = forwardRef<
  HTMLTextAreaElement,
  {
    draft: string
    setDraft: (s: string) => void
    running: boolean
    harness: string
    mic: MicLook
    note: string | null
    /** What the person is saying, as they say it. It shows in the box, after anything they'd typed. */
    words?: string
    /** Set while they've tapped to talk: stop listening and send it. */
    onSaid?: () => void
    voiceRef: RefObject<HTMLDivElement | null>
    onSend: () => void
    onStop: () => void
    onMic: () => void
    /** The slash command menu: shown above the box, and first to see its keys. */
    slash?: { menu: ReactNode; onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean }
    /** How full the agent's context is. */
    meter?: ReactNode
    pictures?: Extras
    /** Messages waiting for the agent (QueueStrip). */
    queue?: ReactNode
    /** What the empty box says: "Message #general". */
    placeholder?: string
    /** Filling the window rather than in the panel: room for always listening too. */
    wide?: boolean
    /** Always listening, and the switch for it. */
    handsFree?: { on: boolean; set: (on: boolean) => void }
  }
>(function DockComposer({ draft, setDraft, running, harness, mic, note, words, onSaid, voiceRef, onSend, onStop, onMic, slash, meter, pictures, queue, placeholder, wide, handsFree }, ref) {
  const empty = !draft.trim() && !pictures?.any
  // what they're saying takes the empty box's place; typed words keep theirs, above it
  const over = !!words && !draft
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash?.onKeyDown(e)) return
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (onSaid) onSaid()
      else onSend()
    }
  }
  return (
    <div className={cn('shrink-0', wide ? 'px-5 pt-1 pb-4' : 'border-t border-rule/70 p-2.5')}>
      <p className="flex min-w-0 items-center gap-2 px-1.5 pb-1.5 font-mono text-[10.5px] text-neutral">
        <span className="min-w-0 flex-1 truncate" aria-live="polite">
        {note ??
          (mic === 'ambient'
            ? 'Listening for your voice · tap the mic to pause'
            : mic === 'listening'
            ? onSaid
              ? 'Listening · enter sends · esc throws it away'
              : 'Listening'
            : mic === 'thinking'
              ? 'Writing down what you said'
              : running
                ? `${harness} is working · esc stops`
                : `To ${harness} · space talks`)}
        </span>
        {meter}
      </p>
      {queue}
      {pictures?.tray}
      <div className="composer relative flex items-end gap-1.5 !rounded-[1.375rem] p-1.5">
        {slash?.menu}
        <div ref={voiceRef} className="dock-mic" data-state={mic}>
          <button
            type="button"
            onClick={onMic}
            disabled={mic === 'thinking'}
            aria-label={mic === 'listening' ? 'Stop listening and send' : 'Start talking'}
            aria-pressed={mic === 'listening'}
            className="grid size-9 place-items-center rounded-full"
          >
            <Mic className="size-4" strokeWidth={1.9} />
          </button>
        </div>
        <label htmlFor="dock-prompt" className="sr-only">
          Tell mine what you want
        </label>
        {/* the words land where they'll be read: in the box. The text box stays underneath, so keys still reach it */}
        <div className="relative flex min-h-9 min-w-0 flex-1 flex-col justify-center self-center">
        <textarea
          id="dock-prompt"
          ref={ref}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => pasteFiles(e, pictures)}
          placeholder={
            over ? '' : mic === 'listening' ? 'Say it…' : mic === 'thinking' ? 'Writing down what you said…' : running ? 'What’s next' : (placeholder ?? 'Tell mine what you want')
          }
          className={cn(
            'max-h-48 min-h-9 w-full resize-none bg-transparent px-1 py-[7px] font-serif text-[1rem] leading-[1.4] outline-none select-text [field-sizing:content] placeholder:text-neutral',
            over && 'absolute inset-0 h-full opacity-0',
          )}
        />
        {words && (
          <div aria-live="polite" className={cn('pointer-events-none px-1 pb-[7px] transition-opacity duration-150', over && 'pt-[7px]', mic === 'thinking' && 'opacity-60')}>
            <LiveWords text={words} />
          </div>
        )}
        </div>
        {handsFree && (
          <button
            type="button"
            role="switch"
            aria-checked={handsFree.on}
            aria-label="Always listening"
            title={handsFree.on ? 'Always listening is on' : 'Always listening: just talk, no tapping'}
            onClick={() => handsFree.set(!handsFree.on)}
            className={cn('grid size-9 shrink-0 place-items-center rounded-full transition-colors hover:bg-paper-2', handsFree.on ? 'bg-bloom-wash text-bloom-deep' : 'text-neutral hover:text-ink')}
          >
            <Ear className="size-4" aria-hidden="true" />
          </button>
        )}
        {pictures && <AttachButton onClick={pictures.onPick} className={wide ? undefined : '-ml-1.5'} />}
        {running && empty && !onSaid ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop the agent"
            title="Stop (Esc)"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-solid text-on-solid hover:bg-solid-hover"
          >
            <Square className="size-3" fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSaid ?? onSend}
            disabled={empty && !onSaid}
            aria-label={onSaid ? 'Stop listening and send' : running ? 'Queue as next message' : 'Send'}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-bloom text-on-bloom transition-colors hover:bg-solid hover:text-on-solid disabled:bg-paper-3 disabled:text-neutral"
          >
            <ArrowUp className="size-4" strokeWidth={2.2} />
          </button>
        )}
      </div>
    </div>
  )
})

export function ChatDock({
  state,
  onState,
  width,
  onWidth,
  onFull,
  turns,
  title,
  harness,
  running,
  mic,
  flash,
  voiceRef,
  conversation,
  composer,
  onFiles,
  menu,
}: {
  /** Files dropped on the panel, or on the button. */
  onFiles: (files: File[]) => void
  /** The "…" for this conversation. */
  menu?: ReactNode
  state: DockState
  onState: (s: DockState) => void
  /** The panel's width, in pixels; dragging its edge changes it. */
  width: number
  onWidth: (w: number) => void
  onFull: () => void
  turns: Turn[]
  title: string
  harness: string
  running: boolean
  mic: MicLook
  flash: string | null
  voiceRef: RefObject<HTMLDivElement | null>
  /** The conversation itself, for the panel. */
  conversation: ReactNode
  composer: ReactNode
}) {
  const peek = peekOf(turns, harness)
  const drop = useFileDrop(onFiles)

  // the window got narrower: the panel keeps half of it for the screen
  useEffect(() => {
    const fit = () => {
      const w = clampPanel(width)
      if (w !== width) onWidth(w)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [width, onWidth])

  /** Drag the panel's left edge. The screen beside it follows without easing while you do. */
  const startResize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const from = e.clientX
    const start = width
    const root = document.documentElement
    root.dataset.resizing = 'panel'
    const move = (m: globalThis.PointerEvent) => onWidth(clampPanel(start + (from - m.clientX)))
    const end = () => {
      delete root.dataset.resizing
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }
  const nudge = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowLeft') onWidth(clampPanel(width + step))
    else if (e.key === 'ArrowRight') onWidth(clampPanel(width - step))
    else if (e.key === 'Home') onWidth(clampPanel(PANEL.max))
    else if (e.key === 'End') onWidth(clampPanel(PANEL.min))
    else return
    e.preventDefault()
  }

  // what's drawn: the panel stays while it shrinks back into the orb
  const [face, setFace] = useState<DockState>(state)
  const shellRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLElement>(null)
  const skinRef = useRef<HTMLDivElement>(null)
  const markRef = useRef<SVGSVGElement>(null)
  const anims = useRef<Animation[]>([])
  const opening = useRef(false)
  const parts = () => {
    const [shell, box, skin, mark] = [shellRef.current, boxRef.current, skinRef.current, markRef.current]
    return shell && box && skin && mark ? { shell, box, skin, mark } : null
  }
  const stop = () => {
    anims.current.forEach((a) => a.cancel())
    anims.current = []
  }

  useEffect(() => {
    if (state === 'panel') {
      stop()
      if (face === 'button') {
        opening.current = !calm()
        setFace('panel')
      }
      return
    }
    if (face !== 'panel') return
    const p = parts()
    if (!p || calm()) return setFace('button')
    stop()
    const run = morphOrb(p, 'close')
    anims.current = run
    Promise.all(run.map((a) => a.finished)).then(
      () => {
        anims.current = []
        setFace('button')
      },
      () => {},
    )
  }, [state])

  useLayoutEffect(() => {
    if (face !== 'panel' || !opening.current) return
    opening.current = false
    const p = parts()
    if (!p) return
    const run = morphOrb(p, 'open')
    anims.current = run
    // once it's open, it's just the panel again: no clip, no shadow
    Promise.all(run.map((a) => a.finished)).then(
      () => {
        run.forEach((a) => a.cancel())
        if (anims.current === run) anims.current = []
      },
      () => {},
    )
  }, [face])

  const [shown, setShown] = useState<string | null>(null)
  const [unread, setUnread] = useState(false)
  const seen = useRef(peek?.key)

  // something new while it's a button: show it for a moment, and mark it unread
  useEffect(() => {
    if (state !== 'button') {
      seen.current = peek?.key
      setUnread(false)
      setShown(null)
      return
    }
    if (!peek || peek.key === seen.current) return
    seen.current = peek.key
    setShown(peek.key)
    if (peek.who !== 'you') setUnread(true)
  }, [peek?.key, state])
  useEffect(() => {
    if (!shown || running) return
    const t = setTimeout(() => setShown(null), 7000)
    return () => clearTimeout(t)
  }, [shown, running])

  if (face === 'button') {
    const bubble = flash ?? (shown && peek ? peek.text : null)
    const listening = mic === 'listening'
    return (
      <div className="fixed right-5 bottom-5 z-40 flex items-end gap-3">
        {bubble && (
          <div className="dock-peek flex max-w-[min(22rem,calc(100vw-7rem))] items-start gap-1 rounded-2xl rounded-br-md border border-rule bg-surface py-2 pr-1.5 pl-3.5 shadow-[0_12px_32px_-14px_rgb(0_0_0/0.3)]">
            <button type="button" onClick={() => onState('panel')} className="min-w-0 py-0.5 text-left">
              {!flash && peek && <span className="block font-mono text-[10px] text-neutral uppercase">{peek.who}</span>}
              <span className="line-clamp-3 text-[0.875rem] leading-snug">{bubble}</span>
            </button>
            {!flash && (
              <button
                type="button"
                onClick={() => setShown(null)}
                aria-label="Hide this"
                className="grid size-6 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        )}
        <div
          ref={voiceRef}
          {...drop.zone}
          className={cn('dock-orb rounded-full transition-shadow', drop.over && 'shadow-[0_0_0_6px_var(--bloom)]')}
          data-state={listening ? 'listening' : running ? 'working' : mic === 'ambient' ? 'ambient' : 'idle'}
          style={{ viewTransitionName: 'mine-chat' }}
        >
          <button
            type="button"
            onClick={() => onState('panel')}
            aria-label={`Open the conversation${unread ? ', something new' : ''} (${keysFor('toggle-conversation')})`}
            title={`Conversation (${keysFor('toggle-conversation')})`}
            className="relative grid size-14 place-items-center rounded-full bg-solid text-solid-icon transition-[background-color,transform] duration-150 hover:bg-solid-hover active:scale-95"
          >
            <svg viewBox="0 0 32 32" className="size-7" aria-hidden="true">
              <circle cx="16" cy="16" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="16" cy="16" r="5" fill="currentColor" />
            </svg>
            {unread && <span className="absolute top-0.5 right-0.5 size-3 rounded-full border-2 border-paper bg-bloom-deep" aria-hidden="true" />}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div ref={shellRef} className="absolute inset-y-0 right-0 z-40" style={{ width }}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the conversation panel"
        aria-valuenow={width}
        aria-valuemin={PANEL.min}
        aria-valuemax={PANEL.max}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={nudge}
        onDoubleClick={() => onWidth(clampPanel(PANEL.width))}
        title="Drag to resize · double-click to reset"
        className="dock-resize absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize outline-none"
      />
      <section
        ref={boxRef}
        {...drop.zone}
        aria-label="Conversation"
        className="dock-panel relative flex h-full flex-col overflow-hidden border-l border-rule/70 bg-paper shadow-[var(--raise-side)]"
        style={{ viewTransitionName: 'mine-chat' }}
      >
        {drop.over && <DropHint />}
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-rule/70 pr-1.5 pl-4">
          <span className={cn('size-1.5 shrink-0 rounded-full bg-bloom-deep', running && 'animate-pulse')} aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-[0.875rem] font-semibold">{title}</p>
          {menu}
          <button
            type="button"
            onClick={onFull}
            aria-label="Make the conversation full screen"
            title="Full screen"
            className="grid size-8 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
          >
            <Maximize2 className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onState('button')}
            aria-label={`Close the panel (${keysFor('toggle-conversation')})`}
            title={`Close the panel (${keysFor('toggle-conversation')})`}
            className="grid size-8 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
          >
            <PanelRightClose className="size-4" />
          </button>
        </header>
        {turns.length ? (
          conversation
        ) : (
          <div className="grid flex-1 place-items-center px-8 text-center">
            <p className="font-serif text-[1.0625rem] text-muted-foreground">
              Say what you want, or type it. {harness} is here while you work on your screen.
            </p>
          </div>
        )}
        {composer}
        <div ref={skinRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 bg-solid opacity-0" />
        <svg
          ref={markRef}
          viewBox="0 0 32 32"
          aria-hidden="true"
          className="pointer-events-none absolute z-10 size-7 text-bloom opacity-0"
          style={{ right: ORB.inset + 14 - 1, bottom: ORB.inset + 14 - 1 }}
        >
          <circle cx="16" cy="16" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="16" cy="16" r="5" fill="currentColor" />
        </svg>
      </section>
    </div>
  )
}
