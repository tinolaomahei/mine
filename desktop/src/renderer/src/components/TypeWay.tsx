import { forwardRef, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowUp, Mic, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { WaySwitch } from './WaySwitch'
import { pasteFiles } from '@/lib/attachments'
import { AttachButton } from './Attachments'
import type { Extras } from './ChatDock'

export const TypeWay = forwardRef<
  HTMLTextAreaElement,
  {
    draft: string
    setDraft: (s: string) => void
    running: boolean
    harness: string
    onSend: () => void
    onStop: () => void
    onSwitch: () => void
    /** The slash command menu: shown above the box, and first to see its keys. */
    slash?: { menu: ReactNode; onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean }
    /** How full the agent's context is. */
    meter?: ReactNode
    pictures?: Extras
  }
>(function TypeWay({ draft, setDraft, running, harness, onSend, onStop, onSwitch, slash, meter, pictures }, ref) {
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash?.onKeyDown(e)) return
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      // while the agent works, Enter queues this as the next message
      onSend()
    }
  }
  const empty = draft.trim().length === 0 && !pictures?.any

  return (
    <div className="relative flex min-h-full items-center px-20">
      <WaySwitch side="left" label="Speak" onClick={onSwitch}>
        <Mic />
      </WaySwitch>

      <div className="composer relative mx-auto w-full max-w-[40rem]">
        {slash?.menu}
        {pictures?.tray}
        <label htmlFor="prompt" className="sr-only">
          Tell mine what you want
        </label>
        <Textarea
          id="prompt"
          ref={ref}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => pasteFiles(e, pictures)}
          placeholder={running ? 'Type what’s next. It goes when this finishes.' : 'Tell mine what you want'}
          rows={1}
          className="max-h-56 min-h-[3.75rem] resize-none border-0 bg-transparent px-5 pt-4 pb-1 font-serif text-[1.125rem] leading-[1.5] shadow-none placeholder:text-neutral focus-visible:ring-0 md:text-[1.125rem] dark:bg-transparent"
        />
        <div className="flex items-center justify-between gap-3 pr-2.5 pb-2.5 pl-5">
          <p className="flex min-w-0 items-center gap-2 font-mono text-[10.5px] text-neutral">
            {meter}
            <span className="truncate">
            {running ? (
              <>
                <kbd className="font-mono">esc</kbd> stop <span aria-hidden="true">·</span> <kbd className="font-mono">↵</kbd> queue next
              </>
            ) : (
              <>
                <kbd className="font-mono">↵</kbd> send <span aria-hidden="true">·</span> <kbd className="font-mono">⇧↵</kbd> new line{' '}
                <span aria-hidden="true">·</span> to {harness}
              </>
            )}
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
          {pictures && <AttachButton onClick={pictures.onPick} className="size-10" />}
          {running && empty ? (
            <Button
              type="button"
              size="icon"
              onClick={onStop}
              aria-label="Stop the agent"
              title="Stop (Esc)"
              className="size-10 shrink-0 rounded-full"
            >
              <Square fill="currentColor" className="size-3.5" />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon"
              onClick={onSend}
              disabled={empty}
              aria-label={running ? 'Queue as next message' : 'Send'}
              className="size-10 shrink-0 rounded-full bg-bloom text-on-bloom hover:bg-solid hover:text-on-solid disabled:bg-paper-3 disabled:text-neutral disabled:opacity-100"
            >
              <ArrowUp className="size-[18px]" strokeWidth={2.2} />
            </Button>
          )}
          </div>
        </div>
      </div>
    </div>
  )
})
