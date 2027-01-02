import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { Attachment } from '@shared/ipc'
import type { ToolCall } from '@/lib/useConversation'
import { cn } from '@/lib/utils'

// When the agent reads an image (a screenshot from @screenshot, a design, a
// photo), the person sees it too: a thumbnail under the tools, full screen on click.

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i

const pathOf = (t: ToolCall) => {
  const i = (t.input ?? {}) as Record<string, unknown>
  const p = i.file_path ?? i.path ?? i.filePath
  return typeof p === 'string' ? p : undefined
}

/** The images among these calls' reads, once each, in order. */
export function imagesRead(tools: ToolCall[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of tools) {
    if (!/^read$/i.test(t.name) || t.status !== 'done') continue
    const p = pathOf(t)
    if (p && IMAGE.test(p) && !seen.has(p)) {
      seen.add(p)
      out.push(p)
    }
  }
  return out
}

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** file: what's on the message, when it may have a copy in the vault. */
function Thumb({ path: was, file }: { path: string; file?: Attachment }) {
  const [path, setPath] = useState(was)
  const [src, setSrc] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    void (async () => {
      let f = await window.mine.files.read(was)
      if (f.kind === 'error' && file?.stored) {
        const r = await window.mine.attachments.here([file])
        if (!r.ok || !live) return
        setPath(r.value[0])
        f = await window.mine.files.read(r.value[0])
      }
      if (live && f.kind === 'image') setSrc(f.src)
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [was, file?.stored])
  useEffect(() => {
    if (!open) return
    // Esc closes the picture and nothing else: caught before mine's own Esc
    // (which stops the run and steps the chat down) gets to see it
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open])
  // gone (old screenshots are cleared out) or not an image after all: nothing to show
  if (!src) return null
  const name = base(path)
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`${name}: view full screen`}
        aria-label={`View ${name} full screen`}
        className="block overflow-hidden rounded-lg border border-rule bg-paper-2 transition-colors hover:border-ink"
      >
        <img src={src} alt={name} className="h-28 max-w-[16rem] object-cover object-top" />
      </button>
      {open &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={name}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[100] flex flex-col bg-black/85 p-6 backdrop-blur-sm"
          >
            <div className="mb-3 flex items-center gap-3 text-white/80">
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={path}>
                {path}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void window.mine.files.open(path)
                }}
                className="h-7 shrink-0 rounded-full px-3 text-sm font-medium hover:bg-white/10 hover:text-white"
              >
                Open in its app
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="grid min-h-0 flex-1 place-items-center">
              <img src={src} alt={name} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
            </div>
          </div>,
          document.body,
        )}
    </li>
  )
}

/** Images as thumbnails that open full screen. */
export function ImageThumbs({ paths, files, label, className }: { paths: string[]; files?: Attachment[]; label: string; className?: string }) {
  if (!paths.length) return null
  return (
    <ul className={cn('flex flex-wrap gap-2', className)} aria-label={label}>
      {paths.map((p) => (
        <Thumb key={p} path={p} file={files?.find((f) => f.path === p)} />
      ))}
    </ul>
  )
}

/** The images the agent read. `shown`: already on screen, e.g. a screenshot on the person's message. */
export function ToolImages({ tools, shown }: { tools: ToolCall[]; shown?: string[] }) {
  const paths = imagesRead(tools).filter((p) => !shown?.includes(p))
  return <ImageThumbs paths={paths} label="Images it looked at" className="mb-3" />
}
