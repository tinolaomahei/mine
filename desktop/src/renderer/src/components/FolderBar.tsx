import { useState } from 'react'
import { Copy, Folder, FolderOpen, FolderSearch } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const HOME = /^(?:[A-Za-z]:[\\/]Users[\\/][^\\/]+|\/Users\/[^/]+|\/home\/[^/]+)(?=[\\/]|$)/

/** The folder with the home folder as ~, split into where it sits and its own name. */
export function shortFolder(p: string) {
  const short = p.replace(HOME, '~')
  const cut = Math.max(short.lastIndexOf('\\'), short.lastIndexOf('/'))
  if (cut < 0 || cut === short.length - 1) return { parent: '', name: short }
  return { parent: short.slice(0, cut + 1), name: short.slice(cut + 1) }
}

const row = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[0.875rem] hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none'

export function FolderBar({ folder, onChoose, onBrowse, onCopy }: { folder: string; onChoose: () => void; onBrowse: () => void; onCopy: () => void }) {
  const [open, setOpen] = useState(false)
  const { parent, name } = shortFolder(folder)
  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Working in ${folder}. Click to change it.`}
          className="flex h-8 w-full min-w-0 items-center justify-center gap-2 rounded-lg border border-rule/80 bg-paper-2/60 px-3 font-mono text-[11.5px] transition-colors hover:border-rule hover:bg-paper-2 data-[state=open]:border-rule data-[state=open]:bg-paper-2"
        >
          <Folder className="size-3.5 shrink-0 text-neutral" />
          <span className="flex min-w-0 items-baseline">
            {parent && <span className="min-w-0 truncate [direction:rtl] text-neutral">{`\u200e${parent}\u200e`}</span>}
            <span className="shrink-0 text-ink">{name}</span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" sideOffset={6} className="w-[min(28rem,calc(100vw-2rem))] rounded-xl border-rule bg-surface p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
        <p className="px-2.5 pt-1.5 font-mono text-[10px] text-neutral uppercase">Working folder</p>
        <p className="px-2.5 pt-1 pb-2 font-mono text-[11.5px] break-all select-text">{folder}</p>
        <div className="border-t border-rule/60 pt-1">
          <button type="button" onClick={pick(onChoose)} className={row}>
            <FolderOpen className="size-4 text-neutral" />
            Choose another folder
          </button>
          <button type="button" onClick={pick(onBrowse)} className={row}>
            <FolderSearch className="size-4 text-neutral" />
            Browse the files
          </button>
          <button type="button" onClick={pick(onCopy)} className={row}>
            <Copy className="size-4 text-neutral" />
            Copy the path
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
