import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, FolderOpen, Plus, Trash2, X } from 'lucide-react'
import type { Connection } from '@shared/connections'
import type { Screen } from '@shared/widgets'
import { themeOf, type ThemeInfo } from '@shared/themes'
import { Row } from '@/components/Settings'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// One screen's own settings: its name, the folder and theme mine switches to
// whenever the person opens it, and the connections it uses.

const btn = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors disabled:opacity-60'
const quiet = cn(btn, 'border border-rule hover:bg-paper-2')

function NameRow({ screen, onRename }: { screen: Screen; onRename: (name: string) => void }) {
  const [name, setName] = useState(screen.name)
  useEffect(() => setName(screen.name), [screen.name])
  const save = () => {
    if (name.trim() && name.trim() !== screen.name) onRename(name)
    else setName(screen.name)
  }
  return (
    <div className="rounded-xl border border-rule bg-surface px-4 py-3">
      <label htmlFor="screen-name" className="text-[0.9375rem] font-semibold">
        Name
      </label>
      <input
        id="screen-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setName(screen.name)
          }
        }}
        maxLength={60}
        className="mt-2 h-10 w-full rounded-lg border border-rule bg-paper px-3 text-[1rem] outline-none select-text focus:border-bloom-deep"
      />
    </div>
  )
}

function FolderRow({ screen, workdir, onChoose, onFolder }: { screen: Screen; workdir: string; onChoose: () => void; onFolder: (folder: string | null) => void }) {
  return (
    <Row
      label="Working folder"
      detail={
        screen.folder ? (
          <span className="font-mono text-[11px]">{screen.folder}</span>
        ) : (
          'None set. Opening this screen keeps whatever folder mine is working in.'
        )
      }
    >
      {!screen.folder && workdir && (
        <button type="button" onClick={() => onFolder(workdir)} className={quiet}>
          Use the one I’m in
        </button>
      )}
      <button type="button" onClick={onChoose} className={quiet}>
        <FolderOpen className="size-3.5" />
        {screen.folder ? 'Change' : 'Choose'}
      </button>
      {screen.folder && (
        <button type="button" onClick={() => onFolder(null)} aria-label="Clear the working folder" className={quiet}>
          <X className="size-3.5" />
          Clear
        </button>
      )}
    </Row>
  )
}

function Swatches({ info }: { info: ThemeInfo }) {
  const t = themeOf(info)
  return (
    <span className="flex shrink-0 -space-x-1" aria-hidden="true">
      {(['background', 'surface', 'solid', 'accent', 'accent-strong'] as const).map((k) => (
        <span key={k} className="size-4 rounded-full border border-rule" style={{ background: t.light[k] }} />
      ))}
    </span>
  )
}

function ThemeChoice({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-xl border-[1.5px] bg-surface px-3.5 py-2.5 text-left transition-[border-color,box-shadow] hover:border-neutral',
        on ? 'border-ink shadow-[0_0_0_3px_var(--bloom-wash)]' : 'border-rule',
      )}
    >
      <span className={cn('grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]', on ? 'border-ink bg-ink text-paper' : 'border-neutral')} aria-hidden="true">
        {on && <Check className="size-3" strokeWidth={3} />}
      </span>
      {children}
    </button>
  )
}

function ThemeRow({ screen, themes, onTheme }: { screen: Screen; themes: ThemeInfo[]; onTheme: (id: string | null) => void }) {
  const usable = themes.filter((t) => !t.error)
  const missing = !!screen.theme && !usable.some((t) => t.id === screen.theme)
  return (
    <div className="rounded-xl border border-rule bg-surface px-4 py-3">
      <p className="text-[0.9375rem] font-semibold">Theme</p>
      <p className="mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground">
        {missing ? 'The theme this screen used isn’t in your themes any more.' : 'mine switches to this whenever you open the screen.'}
      </p>
      <div role="radiogroup" aria-label="Theme for this screen" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2">
        <ThemeChoice on={!screen.theme || missing} onPick={() => onTheme(null)}>
          <span className="min-w-0 flex-1 truncate text-[0.9375rem]">Keep the current theme</span>
        </ThemeChoice>
        {usable.map((t) => (
          <ThemeChoice key={t.id} on={screen.theme === t.id} onPick={() => onTheme(t.id)}>
            <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{t.name}</span>
            <Swatches info={t} />
          </ThemeChoice>
        ))}
      </div>
    </div>
  )
}

const label = (c: Connection) => (c.account ? `${c.name} · ${c.account}` : c.name)

function ReusePicker({ elsewhere, names, onAdd }: { elsewhere: Connection[]; names: Record<string, string>; onAdd: (c: Connection) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={quiet}>
          <Plus className="size-3.5" />
          Use one from another screen
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-[min(22rem,calc(100vw-2rem))] rounded-xl border-rule bg-surface p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
        {elsewhere.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setOpen(false)
              onAdd(c)
            }}
            className="flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none"
          >
            <span className="w-full truncate text-[0.9375rem]">{label(c)}</span>
            <span className="w-full truncate font-mono text-[10px] text-neutral uppercase">
              {c.screens.length ? `On ${c.screens.map((s) => names[s] ?? 'a screen').join(', ')}` : 'Not on any screen'}
              {c.status === 'connected' ? '' : ' · not connected yet'}
            </span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

function ConnectionsRow(p: {
  connections: Connection[]
  elsewhere: Connection[]
  names: Record<string, string>
  onAdd: (c: Connection) => void
  onRemove: (c: Connection) => void
  onConnect: () => void
}) {
  return (
    <div className="rounded-xl border border-rule bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[14rem]">
          <p className="text-[0.9375rem] font-semibold">Connections</p>
          <p className="mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground">
            The tools this screen pulls from, each signed in as its own account. Other screens don’t see them, and you don’t see theirs here.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.elsewhere.length > 0 && <ReusePicker elsewhere={p.elsewhere} names={p.names} onAdd={p.onAdd} />}
          <button type="button" onClick={p.onConnect} className={quiet}>
            <Plus className="size-3.5" />
            Connect a tool
          </button>
        </div>
      </div>
      {p.connections.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {p.connections.map((c) => (
            <li key={c.id} className="flex h-7 max-w-full items-center rounded-full bg-paper-2 pr-0.5 pl-3 text-[0.8125rem]">
              <span className="truncate">{label(c)}</span>
              {c.status !== 'connected' && <span className="ml-1.5 shrink-0 font-mono text-[9.5px] text-neutral uppercase">to do</span>}
              <button
                type="button"
                onClick={() => p.onRemove(c)}
                aria-label={c.screens.length > 1 ? `Take ${c.name} off this screen` : `Disconnect ${c.name}`}
                className="ml-0.5 grid size-6 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-3 hover:text-ink"
              >
                <X className="size-3" strokeWidth={2.5} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function ScreenSettings(p: {
  screen: Screen
  themes: ThemeInfo[]
  workdir: string
  onBack: () => void
  onRename: (name: string) => void
  onChooseFolder: () => void
  onFolder: (folder: string | null) => void
  onTheme: (id: string | null) => void
  connections: Connection[]
  elsewhere: Connection[]
  names: Record<string, string>
  onAddConnection: (c: Connection) => void
  onRemoveConnection: (c: Connection) => void
  onConnect: () => void
  onDelete: () => void
}) {
  return (
    <div className="scroll-soft h-full overflow-y-auto">
      <div className="mx-auto max-w-[44rem] px-6 pt-8 pb-36">
        <button
          type="button"
          onClick={p.onBack}
          className="-ml-1 inline-flex items-center gap-1.5 rounded-full px-1 py-0.5 font-mono text-[10.5px] text-neutral uppercase transition-colors hover:text-ink"
        >
          <ArrowLeft className="size-3.5" /> Back to {p.screen.name}
        </button>
        <h2 className="mt-3 truncate font-display text-[clamp(2rem,1.5rem+1.8vw,2.75rem)] leading-[1.02] font-semibold tracking-[-0.04em]">{p.screen.name}</h2>
        <p className="mt-2 max-w-[34rem] font-serif text-[1.0625rem] leading-snug text-muted-foreground">
          Set a folder and a theme here and mine switches to them whenever you open this screen. Its connections are its own.
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <NameRow screen={p.screen} onRename={p.onRename} />
          <FolderRow screen={p.screen} workdir={p.workdir} onChoose={p.onChooseFolder} onFolder={p.onFolder} />
          <ThemeRow screen={p.screen} themes={p.themes} onTheme={p.onTheme} />
          <ConnectionsRow
            connections={p.connections}
            elsewhere={p.elsewhere}
            names={p.names}
            onAdd={p.onAddConnection}
            onRemove={p.onRemoveConnection}
            onConnect={p.onConnect}
          />
          <Row label="Delete this screen" detail="Its widgets come off it. Your data stays.">
            <button type="button" onClick={p.onDelete} className={cn(quiet, 'text-signal hover:border-signal/50')}>
              <Trash2 className="size-3.5" />
              Delete
            </button>
          </Row>
        </div>
      </div>
    </div>
  )
}
