import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronRight, CopyPlus, FolderPlus, PencilLine, Plus, Settings, SlidersHorizontal, Store, X } from 'lucide-react'
import { canDrop, findNode, pathTo, type Drop } from '@shared/menu'
import type { MenuGroup, MenuNode, Screen } from '@shared/widgets'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ICON_NAMES, iconFor, MENU_ICONS } from '@/lib/menuIcons'
import { keysFor } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'

// The way to every screen, from the title bar: open one, make one, duplicate
// one, change its settings, or go to the widget marketplace. Deleting is in a
// screen's settings, so it's never one stray click away. Screens sit in the
// person's own order, in groups they name. Drag a row to move it: between two
// rows to reorder, onto a group to put it in, onto a screen to make a group of
// the two. Groups go inside groups the same way. Alt+Up and Alt+Down move the
// focused row with the keyboard.

export type Stage = { kind: 'screen'; id: string } | { kind: 'screen-settings'; id: string } | { kind: 'market' } | { kind: 'setup' } | { kind: 'settings' }

const row =
  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[0.9375rem] transition-colors duration-100 hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none'
const iconBtn = 'grid size-7 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-3 hover:text-ink'
const INDENT = 14
// a row's own buttons, sliding in from the right when it's hovered or focused
const actions =
  'pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 translate-x-4 opacity-0 transition-[opacity,translate] duration-200 ease-out group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100 focus-within:pointer-events-auto focus-within:translate-x-0 focus-within:opacity-100 motion-reduce:transition-none'

type Over = { target: string; where: 'before' | 'after' | 'into' } | { target: null; where: 'end' }

export function ScreenSwitcher({
  screens,
  menu,
  stage,
  showing,
  onOpen,
  onCreate,
  onScreenSettings,
  onDuplicate,
  onMarket,
  onSettings,
  onMove,
  onShift,
  onNewGroup,
  onGroup,
  onRemoveGroup,
  onIcon,
  onRename,
}: {
  screens: Screen[]
  menu: MenuNode[]
  stage: Stage | null
  /** Whether the stage is in view (the conversation isn't full screen). */
  showing: boolean
  onOpen: (id: string) => void
  onCreate: () => void
  onScreenSettings: (id: string) => void
  /** Copy a screen to the end of its group and open the copy, returning its id so it can be named. Deleting lives in the screen's settings, out of easy reach. */
  onDuplicate: (id: string) => string | null
  onMarket: () => void
  onSettings: () => void
  /** Move a row. Returns the id of the group it made, when it was dropped on a screen. */
  onMove: (id: string, drop: Drop) => string | null
  onShift: (id: string, way: 'up' | 'down') => void
  onNewGroup: () => string
  onGroup: (id: string, patch: { name?: string; icon?: string | null; open?: boolean }) => void
  onRemoveGroup: (id: string) => void
  onIcon: (screenId: string, icon: string | null) => void
  onRename: (screenId: string, name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<Over | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [picking, setPicking] = useState<string | null>(null)
  const opener = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const byId = new Map(screens.map((s) => [s.id, s]))

  const current = stage?.kind === 'screen' || stage?.kind === 'screen-settings' ? byId.get(stage.id) : undefined
  // a full conversation still belongs to a screen, so the button names it
  const label = !showing ? (current?.name ?? 'Screens') : stage?.kind === 'market' ? 'Marketplace' : stage?.kind === 'setup' ? 'Your tools' : stage?.kind === 'settings' ? 'Settings' : (current?.name ?? 'Screens')
  // the groups the screen showing sits in, so the button reads "Work / Clients / Acme"
  const trail = current && label === current.name ? pathTo(menu, current.id) : []
  const TriggerIcon = stage?.kind === 'market' && showing ? Store : iconFor(current?.icon, 'screen')
  const go = (fn: () => void) => {
    setOpen(false)
    fn()
  }

  useEffect(() => {
    if (!open) {
      setNaming(null)
      setPicking(null)
    }
  }, [open])

  const endDrag = () => {
    if (opener.current) clearTimeout(opener.current.timer)
    opener.current = null
    setDrag(null)
    setOver(null)
  }

  /** Where a drag over this row would land, from how far down the row the pointer is. */
  const dropAt = (e: DragEvent, node: MenuNode): Over | null => {
    if (!drag || drag === node.id) return null
    const r = e.currentTarget.getBoundingClientRect()
    const f = (e.clientY - r.top) / r.height
    const dragged = findNode(menu, drag)
    // a group dropped on a screen just sits beside it
    const intoOk = node.kind === 'group' || dragged?.kind === 'screen'
    const where = intoOk ? (f < 0.28 ? 'before' : f > 0.72 ? 'after' : 'into') : f < 0.5 ? 'before' : 'after'
    const d: Over = { target: node.id, where }
    return canDrop(menu, drag, d) ? d : null
  }

  const onRowDragOver = (e: DragEvent, node: MenuNode) => {
    const d = dropAt(e, node)
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (over?.target !== d.target || over.where !== d.where) setOver(d)
    // hovering a closed group opens it, so things can go deeper
    if (node.kind === 'group' && !node.open && d.where === 'into') {
      if (opener.current?.id !== node.id) {
        if (opener.current) clearTimeout(opener.current.timer)
        opener.current = { id: node.id, timer: setTimeout(() => onGroup(node.id, { open: true }), 650) }
      }
    } else if (opener.current) {
      clearTimeout(opener.current.timer)
      opener.current = null
    }
  }

  const onRowDrop = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (drag && over) {
      const made = onMove(drag, over)
      if (made) setNaming(made)
    }
    endDrag()
  }

  const shiftKeys = (e: KeyboardEvent, id: string) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    onShift(id, e.key === 'ArrowUp' ? 'up' : 'down')
    // keep focus on the row that moved
    const el = e.currentTarget as HTMLElement
    requestAnimationFrame(() => el.focus())
  }

  const marker = (node: MenuNode, depth: number) =>
    over && over.target === node.id && over.where !== 'into' ? (
      <span
        aria-hidden="true"
        className={cn('pointer-events-none absolute right-1 h-0.5 rounded-full bg-bloom-deep', over.where === 'before' ? '-top-px' : '-bottom-px')}
        style={{ left: 8 + depth * INDENT }}
      />
    ) : null

  const rows = (nodes: MenuNode[], depth: number) =>
    nodes.map((node) => {
      const into = over?.target === node.id && over.where === 'into'
      const dragging = drag === node.id
      const common = {
        draggable: naming !== node.id,
        onDragStart: (e: DragEvent) => {
          e.stopPropagation()
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', node.id)
          setPicking(null)
          setDrag(node.id)
        },
        onDragEnd: endDrag,
        onDragOver: (e: DragEvent) => onRowDragOver(e, node),
        onDrop: onRowDrop,
      }

      if (node.kind === 'screen') {
        const s = byId.get(node.id)
        if (!s) return null
        const here = current?.id === s.id
        const Icon = iconFor(s.icon, 'screen')
        return (
          <li key={s.id} className={cn('relative', dragging && 'opacity-40')}>
            <div
              {...common}
              className={cn('group relative flex items-center rounded-lg transition-colors', into && 'bg-bloom-wash ring-1 ring-bloom-deep/50')}
              style={{ paddingLeft: depth * INDENT }}
            >
              <button
                type="button"
                onClick={() => setPicking(picking === s.id ? null : s.id)}
                aria-label={`Icon for ${s.name}`}
                aria-expanded={picking === s.id}
                title="Change icon"
                className={cn('ml-1 grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-paper-3', here ? 'text-bloom-deep' : 'text-neutral')}
              >
                <Icon className="size-3.5" />
              </button>
              {naming === s.id ? (
                <div className="flex min-w-0 flex-1 items-center py-1 pr-1 pl-1.5">
                  <NameBox
                    value={s.name}
                    label="Screen name"
                    onDone={(name) => {
                      if (name) onRename(s.id, name)
                      setNaming(null)
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  aria-current={here ? 'page' : undefined}
                  onClick={() => go(() => onOpen(s.id))}
                  onKeyDown={(e) => {
                    if (e.key === 'F2') return (e.preventDefault(), setNaming(s.id))
                    shiftKeys(e, s.id)
                  }}
                  className={cn(row, 'min-w-0 flex-1 pr-24 pl-1.5', here && 'bg-paper-2 font-medium')}
                >
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                </button>
              )}
              {!drag && naming !== s.id && (
                <span data-actions className={actions}>
                  <button type="button" onClick={() => setNaming(s.id)} aria-label={`Rename ${s.name}`} className={iconBtn}>
                    <PencilLine className="size-3.5" />
                  </button>
                  <button type="button" onClick={() => go(() => onScreenSettings(s.id))} aria-label={`Settings for ${s.name}`} className={iconBtn}>
                    <SlidersHorizontal className="size-3.5" />
                  </button>
                  <button type="button" onClick={() => setNaming(onDuplicate(s.id))} aria-label={`Duplicate ${s.name}`} title="Duplicate" className={iconBtn}>
                    <CopyPlus className="size-3.5" />
                  </button>
                </span>
              )}
              {marker(node, depth)}
            </div>
            {picking === s.id && (
              <div style={{ paddingLeft: depth * INDENT }}>
                <IconPicker value={s.icon} kind="screen" onPick={(i) => (onIcon(s.id, i), setPicking(null))} />
              </div>
            )}
          </li>
        )
      }

      const g = node
      const openG = g.open !== false
      const Icon = iconFor(g.icon, 'group', openG)
      const count = countScreens(g)
      const hasHere = !openG && current && containsScreen(g, current.id)
      return (
        <li key={g.id} className={cn('relative', dragging && 'opacity-40')}>
          <div
            {...common}
            className={cn('group relative flex items-center rounded-lg transition-colors', into && 'bg-bloom-wash ring-1 ring-bloom-deep/50')}
            style={{ paddingLeft: depth * INDENT }}
          >
            <button
              type="button"
              onClick={() => setPicking(picking === g.id ? null : g.id)}
              aria-label={`Icon for ${g.name}`}
              aria-expanded={picking === g.id}
              title="Change icon"
              className={cn('ml-1 grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-paper-3', hasHere ? 'text-bloom-deep' : 'text-muted-foreground')}
            >
              <Icon className="size-3.5" />
            </button>
            {naming === g.id ? (
              <div className="flex min-w-0 flex-1 items-center py-1 pr-1 pl-1.5">
                <NameBox
                  value={g.name}
                  label="Group name"
                  onDone={(name) => {
                    if (name) onGroup(g.id, { name })
                    setNaming(null)
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                aria-expanded={openG}
                onClick={() => onGroup(g.id, { open: !openG })}
                onDoubleClick={() => setNaming(g.id)}
                onKeyDown={(e) => {
                  if (e.key === 'F2') return (e.preventDefault(), setNaming(g.id))
                  shiftKeys(e, g.id)
                }}
                className={cn(row, 'min-w-0 flex-1 pl-1.5 font-medium')}
              >
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
                {/* at the very end, making way for the row's buttons on hover */}
                <span className="flex shrink-0 items-center gap-1.5 transition-[opacity,translate] duration-200 ease-out group-has-[[data-actions]:focus-within]:-translate-x-3 group-has-[[data-actions]:focus-within]:opacity-0 group-hover:-translate-x-3 group-hover:opacity-0 motion-reduce:transition-none">
                  <span className="font-mono text-[10px] text-neutral">{count}</span>
                  <ChevronRight className={cn('size-3.5 text-neutral transition-transform duration-150', openG && 'rotate-90')} />
                </span>
              </button>
            )}
            {!drag && naming !== g.id && (
              <span data-actions className={actions}>
                <button type="button" onClick={() => setNaming(g.id)} aria-label={`Rename ${g.name}`} className={iconBtn}>
                  <PencilLine className="size-3.5" />
                </button>
                <button type="button" onClick={() => onRemoveGroup(g.id)} aria-label={`Ungroup ${g.name}`} title="Ungroup (its screens stay)" className={iconBtn}>
                  <X className="size-3.5" strokeWidth={2.25} />
                </button>
              </span>
            )}
            {marker(node, depth)}
          </div>
          {picking === g.id && (
            <div style={{ paddingLeft: depth * INDENT }}>
              <IconPicker value={g.icon} kind="group" onPick={(i) => (onGroup(g.id, { icon: i }), setPicking(null))} />
            </div>
          )}
          {openG && (
            <ul className="relative">
              {g.items.length ? (
                rows(g.items, depth + 1)
              ) : (
                <li className="py-1 text-[0.8125rem] text-neutral" style={{ paddingLeft: 44 + (depth + 1) * INDENT }}>
                  Empty. Drag screens here.
                </li>
              )}
              <span aria-hidden="true" className="pointer-events-none absolute top-0 bottom-1 w-px bg-rule" style={{ left: 18 + depth * INDENT }} />
            </ul>
          )}
        </li>
      )
    })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Screens. ${showing ? `Showing ${[...trail, label].join(', ')}.` : `The conversation is full screen${current ? `, on ${[...trail, label].join(', ')}` : ''}.`}`}
          className={cn(
            'flex h-8 max-w-[min(26rem,40vw)] min-w-0 items-center gap-1.5 rounded-full border pr-2 pl-2.5 text-[0.875rem] font-medium transition-colors',
            showing ? 'border-bloom-deep/40 bg-bloom-wash text-ink' : 'border-rule bg-surface text-muted-foreground hover:text-ink',
          )}
        >
          <TriggerIcon className="size-3.5 shrink-0" />
          {trail.length > 0 && (
            // the groups give way first, so the screen's own name stays readable
            <span className="flex min-w-0 shrink items-center gap-1 font-normal text-muted-foreground" aria-hidden="true">
              <span className="truncate">{trail.join(' / ')}</span>
              <span className="shrink-0 text-neutral">/</span>
            </span>
          )}
          <span className="max-w-[12rem] shrink-0 truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-neutral" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        // open on the screen showing, not the first row's icon button
        onOpenAutoFocus={(e) => {
          const here = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[aria-current=page]')
          if (here) {
            e.preventDefault()
            here.focus({ preventScroll: false })
          }
        }}
        align="start"
        sideOffset={6}
        className="w-[min(19rem,calc(100vw-2rem))] rounded-xl border-rule bg-surface p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]"
      >
        <p className="px-2.5 pt-1.5 pb-1 font-mono text-[10px] text-neutral uppercase">Screens</p>
        {screens.length === 0 && <p className="px-2.5 py-2 text-[0.875rem] text-muted-foreground">None yet. A screen is a blank page for widgets.</p>}
        <div className="scroll-soft max-h-[min(30rem,calc(100vh-14rem))] overflow-x-hidden overflow-y-auto">
          <ul>{rows(menu, 0)}</ul>
          {drag && (
            <div
              onDragOver={(e) => {
                const d: Over = { target: null, where: 'end' }
                if (!canDrop(menu, drag, d)) return
                e.preventDefault()
                if (over?.where !== 'end') setOver(d)
              }}
              onDragLeave={() => over?.where === 'end' && setOver(null)}
              onDrop={onRowDrop}
              className={cn(
                'mt-1 rounded-lg border border-dashed px-2.5 py-2 text-center text-[0.8125rem] transition-colors',
                over?.where === 'end' ? 'border-bloom-deep bg-bloom-wash text-ink' : 'border-rule text-neutral',
              )}
            >
              Drop here for the top level
            </div>
          )}
        </div>
        {!drag && screens.length > 1 && (
          <p className="px-2.5 pt-1 pb-0.5 text-[0.75rem] text-neutral">Drag to reorder. Drop on a screen to group.</p>
        )}
        <div className="grid grid-cols-2 gap-1">
          <button type="button" onClick={() => go(onCreate)} className={cn(row, 'text-muted-foreground hover:text-ink')}>
            <Plus className="size-3.5" />
            New screen
          </button>
          <button type="button" onClick={() => setNaming(onNewGroup())} className={cn(row, 'text-muted-foreground hover:text-ink')}>
            <FolderPlus className="size-3.5" />
            New group
          </button>
        </div>
        <div className="my-1 h-px bg-rule/70" />
        <button type="button" onClick={() => go(onMarket)} className={cn(row, showing && stage?.kind === 'market' && 'bg-paper-2')}>
          <Store className="size-3.5 text-bloom-deep" />
          <span className="flex-1">Marketplace</span>
        </button>
        <button type="button" onClick={() => go(onSettings)} className={cn(row, showing && stage?.kind === 'settings' && 'bg-paper-2')}>
          <Settings className="size-3.5 text-neutral" />
          <span className="flex-1">Settings</span>
          <kbd className="font-mono text-[10px] text-neutral">{keysFor('settings')}</kbd>
        </button>
        <p className="px-2.5 pt-1.5 pb-1 font-mono text-[10px] text-neutral">
          <kbd className="font-mono">{keysFor('toggle-conversation')}</kbd> shows or hides the conversation
        </p>
      </PopoverContent>
    </Popover>
  )
}

function IconPicker({ value, kind, onPick }: { value?: string; kind: 'screen' | 'group'; onPick: (icon: string | null) => void }) {
  return (
    <div role="listbox" aria-label="Choose an icon" className="mx-1 my-1 grid grid-cols-8 gap-0.5 rounded-lg bg-paper-2 p-1">
      {MENU_ICONS.filter((k) => k !== (kind === 'group' ? 'folder' : 'screen')).map((k) => {
        const I = iconFor(k, kind)
        const on = value === k
        return (
          <button
            key={k}
            type="button"
            role="option"
            aria-selected={on}
            title={ICON_NAMES[k]}
            aria-label={ICON_NAMES[k]}
            onClick={() => onPick(on ? null : k)}
            className={cn('grid aspect-square place-items-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-ink', on && 'bg-surface text-bloom-deep')}
          >
            <I className="size-3.5" />
          </button>
        )
      })}
    </div>
  )
}

/** A row's name, edited in place. Enter or clicking away keeps it, Escape doesn't. */
function NameBox({ value, label, onDone }: { value: string; label: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(value)
  // Escape, then the blur as it goes, mustn't save
  const finished = useRef(false)
  const done = (keep: boolean) => {
    if (finished.current) return
    finished.current = true
    onDone(keep && name.trim() && name.trim() !== value ? name : null)
  }
  return (
    <input
      autoFocus
      aria-label={label}
      value={name}
      maxLength={60}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') done(true)
        if (e.key === 'Escape') {
          e.preventDefault()
          done(false)
        }
      }}
      className="h-7 min-w-0 flex-1 rounded-md border border-bloom-deep/60 bg-paper px-2 text-[0.9375rem] outline-none select-text"
    />
  )
}

const countScreens = (g: MenuGroup): number => g.items.reduce((n, i) => n + (i.kind === 'screen' ? 1 : countScreens(i)), 0)
const containsScreen = (g: MenuGroup, id: string): boolean => g.items.some((i) => (i.kind === 'screen' ? i.id === id : containsScreen(i, id)))
