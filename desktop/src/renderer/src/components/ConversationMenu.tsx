import { useState, type ReactNode } from 'react'
import { Check, Ellipsis, FileText, Pencil, Pin, PinOff, Printer, Search, Volume2 } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** What can be done with a conversation, from the "…" beside it. Each is a command too (App.tsx). */
export type MenuActs = {
  onRename: (name: string) => void
  onPin: (on: boolean) => void
  onExport: (format: 'markdown' | 'pdf') => void
  /** Only for the conversation on screen. */
  onFind?: () => void
  reading?: { on: boolean; set: (on: boolean) => void }
}

function Row({ icon, onClick, checked, children }: { icon: ReactNode; onClick: () => void; checked?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role={checked === undefined ? undefined : 'switch'}
      aria-checked={checked}
      onClick={onClick}
      className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[0.875rem] hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none [&_svg]:size-3.5 [&_svg]:text-neutral"
    >
      {icon}
      <span className="flex-1">{children}</span>
      {checked && <Check aria-hidden="true" />}
    </button>
  )
}

export function ConversationMenu({ title, pinned, acts, className }: { title: string; pinned: boolean; acts: MenuActs; className?: string }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState<string | null>(null)
  const shut = (o: boolean) => {
    setOpen(o)
    setName(null)
  }
  const pick = (fn: () => void) => () => {
    shut(false)
    fn()
  }
  return (
    <Popover open={open} onOpenChange={shut}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`More for “${title}”`}
          title="More"
          className={cn('grid size-7 place-items-center rounded-full text-neutral hover:bg-paper-3 hover:text-ink data-[state=open]:bg-paper-3 data-[state=open]:text-ink data-[state=open]:opacity-100', className)}
        >
          <Ellipsis className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        // Esc closes this and nothing behind it
        onEscapeKeyDown={(e) => e.stopPropagation()}
        className="w-60 rounded-xl border-rule bg-surface p-1 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]"
      >
        {name !== null ? (
          <form
            className="flex items-center gap-1.5 p-1"
            onSubmit={(e) => {
              e.preventDefault()
              const to = name
              shut(false)
              acts.onRename(to)
            }}
          >
            <input
              autoFocus
              value={name}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
              aria-label="Name"
              placeholder="Its first message"
              maxLength={200}
              className="h-8 min-w-0 flex-1 rounded-lg border border-rule bg-transparent px-2.5 text-[0.875rem] outline-none select-text focus:border-bloom-deep"
            />
            <button type="submit" className="h-8 rounded-full bg-bloom px-3 text-[0.8125rem] font-semibold text-on-bloom hover:bg-solid hover:text-on-solid">
              Save
            </button>
          </form>
        ) : (
          <>
            {acts.onFind && (
              <Row icon={<Search />} onClick={pick(acts.onFind)}>
                Find in it
              </Row>
            )}
            <Row icon={<Pencil />} onClick={() => setName(title)}>
              Rename
            </Row>
            <Row icon={pinned ? <PinOff /> : <Pin />} onClick={pick(() => acts.onPin(!pinned))}>
              {pinned ? 'Unpin' : 'Pin to the top'}
            </Row>
            <Row icon={<FileText />} onClick={pick(() => acts.onExport('markdown'))}>
              Save as Markdown
            </Row>
            <Row icon={<Printer />} onClick={pick(() => acts.onExport('pdf'))}>
              Save as a PDF
            </Row>
            {acts.reading && (
              <Row icon={<Volume2 />} checked={acts.reading.on} onClick={() => acts.reading!.set(!acts.reading!.on)}>
                Read replies aloud
              </Row>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
