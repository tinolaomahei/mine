import { useState } from 'react'
import { Check, Copy, Folder, FolderOpen, FolderSearch, Laptop, Plus, Server } from 'lucide-react'
import { parseLocation, type ComputerInfo } from '@shared/computers'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

const HOME = /^(?:[A-Za-z]:[\\/]Users[\\/][^\\/]+|\/Users\/[^/]+|\/home\/[^/]+)(?=[\\/]|$)/

/** The folder with the home folder as ~, split into where it sits and its own name. */
export function shortFolder(p: string, home?: string) {
  const short = home && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p.replace(HOME, '~')
  const cut = Math.max(short.lastIndexOf('\\'), short.lastIndexOf('/'))
  if (cut < 0 || cut === short.length - 1) return { parent: '', name: short }
  return { parent: short.slice(0, cut + 1), name: short.slice(cut + 1) }
}

const row = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[0.875rem] hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none'

export function FolderBar({
  folder,
  computers = [],
  onChoose,
  onBrowse,
  onCopy,
  onComputer,
  onAddComputer,
}: {
  /** A folder here, or a location on another computer (ssh://devbox/home/you/code). */
  folder: string
  computers?: ComputerInfo[]
  onChoose: () => void
  onBrowse: () => void
  onCopy: () => void
  onComputer?: (id: string | null) => void
  onAddComputer?: () => void
}) {
  const [open, setOpen] = useState(false)
  const loc = parseLocation(folder)
  const on = loc.computer ? computers.find((c) => c.id === loc.computer) : undefined
  const home = on?.status.state === 'ok' ? on.status.home : undefined
  const { parent, name } = shortFolder(loc.path, home)
  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  const where = loc.computer ? (on?.name ?? loc.computer) : null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Working in ${loc.path}${where ? ` on ${where}` : ''}. Click to change it.`}
          className="flex h-8 w-full min-w-0 items-center justify-center gap-2 rounded-lg border border-rule/80 bg-paper-2/60 px-3 font-mono text-[11.5px] transition-colors hover:border-rule hover:bg-paper-2 data-[state=open]:border-rule data-[state=open]:bg-paper-2"
        >
          {where ? <Server className="size-3.5 shrink-0 text-neutral" /> : <Folder className="size-3.5 shrink-0 text-neutral" />}
          <span className="flex min-w-0 items-baseline">
            {where && <span className="shrink-0 font-semibold text-ink">{where}:</span>}
            {parent && <span className="min-w-0 truncate [direction:rtl] text-neutral">{`‎${parent}‎`}</span>}
            <span className="shrink-0 text-ink">{name}</span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" sideOffset={6} className="w-[min(28rem,calc(100vw-2rem))] rounded-xl border-rule bg-surface p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
        <p className="px-2.5 pt-1.5 font-mono text-[10px] text-neutral uppercase">Working folder{where ? ` on ${where}` : ''}</p>
        <p className="px-2.5 pt-1 pb-2 font-mono text-[11.5px] break-all select-text">{loc.path}</p>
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
        {onComputer && (
          <div className="mt-1 border-t border-rule/60 pt-1">
            <p className="px-2.5 pt-1.5 pb-1 font-mono text-[10px] text-neutral uppercase">Work on</p>
            <button type="button" onClick={pick(() => onComputer(null))} className={row} aria-current={!where ? 'true' : undefined}>
              <Laptop className="size-4 text-neutral" />
              <span className="flex-1">This computer</span>
              {!where && <Check className="size-3.5 text-neutral" />}
            </button>
            {computers.map((c) => (
              <button key={c.id} type="button" onClick={pick(() => onComputer(c.id))} className={row} aria-current={c.id === loc.computer ? 'true' : undefined}>
                <Server className="size-4 text-neutral" />
                <span className="flex-1">{c.name}</span>
                <span className={cn('font-mono text-[10.5px] text-neutral', c.status.state === 'error' && 'text-ink')}>
                  {c.status.state === 'error' ? 'can’t reach it' : c.status.state === 'untrusted' ? 'needs a check' : c.status.state === 'checking' ? 'connecting…' : ''}
                </span>
                {c.id === loc.computer && <Check className="size-3.5 text-neutral" />}
              </button>
            ))}
            {onAddComputer && (
              <button type="button" onClick={pick(onAddComputer)} className={row}>
                <Plus className="size-4 text-neutral" />
                Add a computer…
              </button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
