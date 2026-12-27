import { LayoutGrid, Plus, X } from 'lucide-react'
import { keysFor } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'

// The strip along the top of the stage while files are open: the screen
// first, then each file, then + for a new one. The screen and the files are
// tabs of one row, so going between them is a click and nothing closes.

export type FileTab = { path: string; name: string; /** Its folder, when another open file has the same name. */ parent?: string; dirty: boolean }

export const STRIP = 36

const base =
  'group/tab flex shrink-0 cursor-default items-center gap-1.5 border-r border-rule/60 text-[0.8125rem] outline-none select-none focus-visible:ring-1 focus-visible:ring-focus focus-visible:ring-inset'
const look = (on: boolean) => (on ? 'bg-paper font-medium text-ink shadow-[inset_0_2px_0_var(--bloom-deep)]' : 'text-muted-foreground hover:bg-paper-2')

export function FileTabs({
  screen,
  tabs,
  active,
  filesShown,
  onScreen,
  onOpen,
  onClose,
  onNew,
  right,
}: {
  /** What's behind the files: the screen's name, or Marketplace, Settings… */
  screen: string
  tabs: FileTab[]
  active?: string
  /** The files are in front, not the screen. */
  filesShown: boolean
  onScreen: () => void
  onOpen: (path: string) => void
  onClose: (path: string) => void
  onNew: () => void
  /** Room left on the right for the chat panel. */
  right: number
}) {
  return (
    <div
      role="tablist"
      aria-label="The screen and open files"
      data-explorer={filesShown ? '' : undefined}
      style={{ right, height: STRIP }}
      className="scroll-soft absolute top-0 left-0 z-30 flex overflow-x-auto overflow-y-hidden border-b border-rule/70 bg-paper-2/50"
    >
      <button type="button" role="tab" aria-selected={!filesShown} onClick={onScreen} title={`Show ${screen}`} className={cn(base, 'px-3', look(!filesShown))}>
        <LayoutGrid className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="max-w-[12rem] truncate">{screen}</span>
      </button>
      {tabs.map((t) => {
        const on = filesShown && t.path === active
        return (
          <div
            key={t.path}
            role="tab"
            aria-selected={on}
            tabIndex={0}
            title={t.path.startsWith('untitled:') ? `${t.name}, not saved yet` : t.path}
            onClick={() => onOpen(t.path)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
              e.preventDefault()
              onOpen(t.path)
            }}
            onMouseDown={(e) => {
              if (e.button !== 1) return
              e.preventDefault()
              onClose(t.path)
            }}
            className={cn(base, 'pr-1 pl-3', look(on))}
          >
            <span className="max-w-[14rem] truncate">{t.name}</span>
            {t.parent && <span className="max-w-[8rem] truncate font-mono text-[10px] text-neutral">{t.parent}</span>}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation()
                onClose(t.path)
              }}
              aria-label={`Close ${t.name}${t.dirty ? ' (unsaved)' : ''}`}
              title={on ? 'Close (Ctrl+W)' : 'Close'}
              className="grid size-6 place-items-center rounded-md text-neutral hover:bg-paper-3 hover:text-ink"
            >
              {t.dirty ? (
                <>
                  <span className="size-2 rounded-full bg-bloom-deep group-hover/tab:hidden" aria-hidden="true" />
                  <X className="hidden size-3.5 group-hover/tab:block" />
                </>
              ) : (
                <X className={cn('size-3.5', !on && 'opacity-0 group-hover/tab:opacity-100')} />
              )}
            </button>
          </div>
        )
      })}
      <button
        type="button"
        onClick={onNew}
        aria-label="New file"
        title={`New file (${keysFor('new-file')})`}
        className="mx-1 grid size-7 shrink-0 place-items-center self-center rounded-md text-neutral hover:bg-paper-3 hover:text-ink"
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}
