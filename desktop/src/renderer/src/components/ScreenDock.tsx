import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, CloudDownload, FilePlus2, Plus, RotateCw, Settings, Share2, SlidersHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'

// A glass dock along the bottom of a screen, with what you'd do to the screen
// you're on: add widgets, reload them, pull fresh data, its settings and
// mine's. It tucks away to a small tab, and remembers that. Both rise in
// with a little spring, and sink away the same way.

/** A slight overshoot, so it settles rather than stops. */
const SPRING = 'ease-[cubic-bezier(0.34,1.4,0.64,1)]'

const glass =
  'border border-white/40 bg-surface/55 shadow-[0_18px_40px_-18px_rgb(0_0_0/0.45),0_2px_6px_-2px_rgb(0_0_0/0.12),inset_0_1px_0_rgb(255_255_255/0.5)] backdrop-blur-2xl backdrop-saturate-150 dark:border-white/12 dark:bg-surface/45 dark:shadow-[0_18px_40px_-18px_rgb(0_0_0/0.8),inset_0_1px_0_rgb(255_255_255/0.08)]'

function Action({ label, keys, onClick, active, children }: { label: string; keys?: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        'group/act relative grid size-12 place-items-center rounded-full text-muted-foreground transition-[background-color,color,translate,scale] duration-150 ease-out hover:-translate-y-0.5 hover:bg-surface/80 hover:text-ink focus-visible:bg-surface/80 focus-visible:text-ink focus-visible:outline-none active:translate-y-0 active:scale-95',
        active && 'text-bloom-deep',
      )}
    >
      {children}
      {/* the label, above it on hover */}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute bottom-full left-1/2 mb-3 -translate-x-1/2 translate-y-1 rounded-full px-3 py-1 text-[0.75rem] font-medium whitespace-nowrap text-ink opacity-0 transition-[opacity,translate] duration-150 group-hover/act:translate-y-0 group-hover/act:opacity-100 group-focus-visible/act:translate-y-0 group-focus-visible/act:opacity-100',
          glass,
        )}
      >
        {label}
        {keys && <kbd className="ml-1.5 font-mono text-[10px] text-neutral">{keys}</kbd>}
      </span>
    </button>
  )
}

export function ScreenDock({
  name,
  hidden,
  onHidden,
  onAddWidget,
  onNewFile,
  newFileKeys,
  onReload,
  onSync,
  onScreenSettings,
  onShare,
  onSettings,
  settingsKeys,
}: {
  /** The screen it's for. */
  name: string
  hidden: boolean
  onHidden: (hidden: boolean) => void
  onAddWidget: () => void
  onNewFile: () => void
  newFileKeys?: string
  onReload: () => void
  /** Pull fresh data from the person's tools; absent when nothing syncs. */
  onSync?: () => Promise<unknown>
  onScreenSettings: () => void
  onShare?: () => void
  onSettings: () => void
  settingsKeys?: string
}) {
  const [spin, setSpin] = useState<'reload' | 'sync' | null>(null)
  // in from below when the screen opens, not already there
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const f = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(f)
  }, [])
  const up = entered && !hidden
  const spinFor = async (which: 'reload' | 'sync', fn: () => unknown) => {
    setSpin(which)
    try {
      await fn()
    } finally {
      setTimeout(() => setSpin((s) => (s === which ? null : s)), 600)
    }
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center pb-4">
      {/* tucked away: a small tab to bring it back */}
      <button
        type="button"
        onClick={() => onHidden(false)}
        aria-label={`Show the dock for ${name}`}
        title="Show the dock"
        tabIndex={hidden ? 0 : -1}
        aria-hidden={!hidden}
        className={cn(
          'absolute bottom-2 grid h-6 w-16 place-items-center rounded-full text-neutral transition-[opacity,translate,scale] duration-300 hover:scale-110 hover:text-ink motion-reduce:transition-none',
          SPRING,
          glass,
          entered && hidden ? 'pointer-events-auto translate-y-0 scale-100 opacity-100 delay-200' : 'translate-y-6 scale-75 opacity-0',
        )}
      >
        <ChevronUp className="size-3.5" />
      </button>

      <nav
        aria-label={`${name} dock`}
        inert={hidden}
        className={cn(
          'flex items-center gap-1 rounded-full p-2 transition-[opacity,translate,scale,filter] motion-reduce:transition-none',
          up
            ? cn('pointer-events-auto translate-y-0 scale-100 opacity-100 blur-none duration-500', SPRING)
            : 'translate-y-[calc(100%+1.5rem)] scale-90 opacity-0 blur-sm duration-300 ease-in',
          glass,
        )}
      >
        <Action label="Add widgets" onClick={onAddWidget}>
          <Plus className="size-5" />
        </Action>
        <Action label="New file" keys={newFileKeys} onClick={onNewFile}>
          <FilePlus2 className="size-[1.1875rem]" />
        </Action>
        <Action label="Reload widgets" onClick={() => void spinFor('reload', onReload)}>
          <RotateCw className={cn('size-[1.1875rem] transition-transform', spin === 'reload' && 'animate-spin')} />
        </Action>
        {onSync && (
          <Action label="Sync my tools" onClick={() => void spinFor('sync', onSync)}>
            <CloudDownload className={cn('size-5', spin === 'sync' && 'animate-pulse text-bloom-deep')} />
          </Action>
        )}
        <span className="mx-1 h-7 w-px bg-ink/10" aria-hidden="true" />
        <Action label="Screen settings" onClick={onScreenSettings}>
          <SlidersHorizontal className="size-[1.1875rem]" />
        </Action>
        {onShare && (
          <Action label="Share this screen" onClick={onShare}>
            <Share2 className="size-[1.1875rem]" />
          </Action>
        )}
        <Action label="Settings" keys={settingsKeys} onClick={onSettings}>
          <Settings className="size-5" />
        </Action>
        <span className="mx-1 h-7 w-px bg-ink/10" aria-hidden="true" />
        <Action label="Hide the dock" onClick={() => onHidden(true)}>
          <ChevronDown className="size-5" />
        </Action>
      </nav>
    </div>
  )
}
