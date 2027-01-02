import { useEffect, useState } from 'react'
import { Link2, Loader2 } from 'lucide-react'
import type { KeptFile } from '@shared/ipc'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// A link to one file, for anyone. Making it is only ever the person's click on
// one of these buttons: a command can open this, but never press them.

type Link = NonNullable<KeptFile['link']>

const TIMES = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
]

export const until = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

const pill = 'inline-flex h-8 items-center justify-center rounded-full px-3 text-[0.8125rem] font-semibold disabled:opacity-50'

export function ShareFile({
  file,
  link: known,
  onChange,
  open: openProp,
  onOpenChange,
  className,
}: {
  file: { key: string; name: string }
  /** Its link, if that's known already. Left out, it's looked up when this opens. */
  link?: Link | null
  onChange?: (link: Link | null) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
}) {
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const [link, setLink] = useState<Link | null | undefined>(known)
  const [can, setCan] = useState(true)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)
  useEffect(() => setLink(known), [known])
  useEffect(() => {
    if (!open) return
    setNote(null)
    if (known !== undefined) return
    let live = true
    setLink(undefined)
    void window.mine.uploads.list().then((r) => {
      if (!live) return
      const f = r.ok ? r.value.files.find((x) => x.key === file.key) : undefined
      if (!r.ok) setNote({ text: r.error, bad: true })
      else if (!r.value.shares) setNote({ text: 'Your vault can’t share files yet. Update it, then restart mine.', bad: true })
      else if (!f) setNote({ text: 'This file isn’t in your vault any more.', bad: true })
      else if (f.waiting) setNote({ text: 'This file is still uploading. Try again in a moment.', bad: true })
      setCan(r.ok && r.value.shares && !!f && !f.waiting)
      setLink(f?.link ?? null)
    })
    return () => {
      live = false
    }
  }, [open, known, file.key])

  const set = (l: Link | null) => {
    setLink(l)
    onChange?.(l)
  }
  const make = async (days: number) => {
    setBusy(true)
    const r = await window.mine.uploads.share(file.key, file.name, days)
    setBusy(false)
    if (!r.ok) return setNote({ text: r.error, bad: true })
    set(r.value)
    setNote({ text: 'Link copied.' })
  }
  const stop = async () => {
    setBusy(true)
    const r = await window.mine.uploads.unshare(file.key)
    setBusy(false)
    if (!r.ok) return setNote({ text: r.error, bad: true })
    set(null)
    setNote({ text: 'The link is off. It won’t open for anyone now.' })
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange ?? setOpenState}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Share ${file.name}`}
          title={link ? `Shared until ${until(link.expires)}` : 'Share with a link'}
          className={cn('grid size-8 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink data-[state=open]:bg-paper-2 data-[state=open]:text-ink', link && 'text-bloom-deep', className)}
        >
          <Link2 className="size-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        onEscapeKeyDown={(e) => e.stopPropagation()}
        className="flex w-72 flex-col gap-2.5 rounded-xl border-rule bg-surface p-3.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]"
      >
        <p className="truncate text-[0.875rem] font-semibold" title={file.name}>
          Share {file.name}
        </p>
        {link === undefined ? (
          <Loader2 className="size-4 animate-spin text-neutral" aria-label="Looking" />
        ) : link ? (
          <>
            <p className="text-[0.8125rem] leading-snug text-muted-foreground">Anyone with the link can download this file until {until(link.expires)}.</p>
            <input
              readOnly
              value={link.url}
              aria-label="The link"
              onFocus={(e) => e.target.select()}
              className="h-8 w-full rounded-lg border border-rule bg-paper px-2.5 font-mono text-[11px] outline-none select-text focus:border-bloom-deep"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void window.mine.uploads.copy(link.url).then(() => setNote({ text: 'Link copied.' }))}
                className={cn(pill, 'flex-1 bg-solid text-on-solid hover:bg-solid-hover')}
              >
                Copy link
              </button>
              <button type="button" disabled={busy} onClick={() => void stop()} className={cn(pill, 'border border-rule hover:border-ink')}>
                Stop sharing
              </button>
            </div>
          </>
        ) : can ? (
          <>
            <p className="text-[0.8125rem] leading-snug text-muted-foreground">Make a link anyone can download this file from, without an account. How long should it work?</p>
            <div className="grid grid-cols-3 gap-1.5">
              {TIMES.map((t) => (
                <button key={t.days} type="button" disabled={busy} onClick={() => void make(t.days)} className={cn(pill, 'border border-rule hover:border-ink hover:bg-paper-2')}>
                  {t.label}
                </button>
              ))}
            </div>
          </>
        ) : null}
        {note && (
          <p role="status" className={cn('text-[0.8125rem] leading-snug', note.bad ? 'text-signal' : 'text-muted-foreground')}>
            {note.text}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
