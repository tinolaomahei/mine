import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { ClipboardImage } from '@shared/ipc'
import { cn } from '@/lib/utils'

// Above the message box: a picture just copied to the clipboard, offered once
// ("Add it to your message?"), and the pictures already added, each with a
// way to take it off again. They go with the next message.

function usePicture(path: string) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void window.mine.files.read(path).then((f) => live && f.kind === 'image' && setSrc(f.src))
    return () => {
      live = false
    }
  }, [path])
  return src
}

function Offer({ offer, onAdd, onDismiss }: { offer: ClipboardImage; onAdd: () => void; onDismiss: () => void }) {
  const src = usePicture(offer.path)
  return (
    <div
      role="group"
      aria-label="A picture on your clipboard"
      className="picture-offer flex items-center gap-3 rounded-2xl border border-rule bg-surface p-2 pr-2.5 shadow-[0_10px_28px_-16px_rgb(0_0_0/0.35)]"
    >
      <div className="grid h-14 w-20 shrink-0 place-items-center overflow-hidden rounded-lg border border-rule bg-paper-2">
        {src && <img src={src} alt="The picture on your clipboard" className="h-full w-full object-cover object-top" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[0.875rem] leading-snug font-semibold">Add this to your message?</p>
        <p className="truncate font-mono text-[10.5px] text-neutral">
          From your clipboard · {offer.width}×{offer.height}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="h-8 shrink-0 rounded-full px-3 text-[0.8125rem] text-neutral hover:bg-paper-2 hover:text-ink"
      >
        Not now
      </button>
      <button
        type="button"
        onClick={onAdd}
        className="h-8 shrink-0 rounded-full bg-bloom px-3.5 text-[0.8125rem] font-semibold text-on-bloom hover:bg-solid hover:text-on-solid"
      >
        Add
      </button>
    </div>
  )
}

function Added({ path, onRemove }: { path: string; onRemove: () => void }) {
  const src = usePicture(path)
  return (
    <li className="group relative">
      <div className="h-14 w-20 overflow-hidden rounded-lg border border-rule bg-paper-2">
        {src && <img src={src} alt="A picture going with your message" className="h-full w-full object-cover object-top" />}
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Take this picture off the message"
        title="Take it off"
        className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-rule bg-surface text-neutral shadow-sm hover:text-ink"
      >
        <X className="size-3" />
      </button>
    </li>
  )
}

export function PictureTray({
  offer,
  attached,
  onAdd,
  onDismiss,
  onRemove,
  className,
}: {
  offer: ClipboardImage | null
  attached: string[]
  onAdd: () => void
  onDismiss: () => void
  onRemove: (path: string) => void
  className?: string
}) {
  if (!offer && !attached.length) return null
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {offer && <Offer offer={offer} onAdd={onAdd} onDismiss={onDismiss} />}
      {attached.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-1.5 pr-1.5" aria-label="Pictures going with your message">
          {attached.map((p) => (
            <Added key={p} path={p} onRemove={() => onRemove(p)} />
          ))}
        </ul>
      )}
    </div>
  )
}
