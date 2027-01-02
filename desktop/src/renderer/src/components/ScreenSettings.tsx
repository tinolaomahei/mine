import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, Copy, ExternalLink, FolderOpen, Link2, Plus, Share2, Trash2, Upload, X } from 'lucide-react'
import type { Connection } from '@shared/connections'
import type { Screen } from '@shared/widgets'
import { SHARE_EVERY, type ShareEvery } from '@shared/share'
import { themeOf, type ThemeInfo } from '@shared/themes'
import { Row } from '@/components/Settings'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useShare } from '@/lib/useShare'
import { cn } from '@/lib/utils'

// One screen's own settings: its name, the folder and theme mine switches to
// whenever the person opens it, the connections it uses, and its shared link.

const btn = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors disabled:opacity-60'
const quiet = cn(btn, 'border border-rule hover:bg-paper-2')
const solid = cn(btn, 'bg-solid text-on-solid hover:bg-solid-hover')

function ago(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hr ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

function SharingRow({ screen, onShare, onPair }: { screen: Screen; onShare: () => void; onPair: () => void }) {
  const share = useShare()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // keeps "5 min ago" honest while the page stays open
  const [, setNow] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true)
    setError(null)
    const r = await fn()
    setBusy(false)
    if (!r.ok) setError(r.error ?? 'That didn’t work.')
  }
  const shell = (body: ReactNode, actions?: ReactNode) => (
    <div className="rounded-xl border border-rule bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[14rem]">
          <p className="text-[0.9375rem] font-semibold">Sharing</p>
          {body}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
  const muted = 'mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground'

  if (!share?.paired)
    return shell(
      <p className={muted}>Show this channel to someone at a link, without them installing anything. Pair a share of your own first.</p>,
      <button type="button" onClick={onPair} className={quiet}>
        Set up sharing
      </button>,
    )

  const s = share.screens.find((x) => x.screen === screen.id && x.on)
  if (!s)
    return shell(
      <p className={muted}>Not shared. Sharing puts a copy of this channel and the data it shows on {share.paired.host}, at a link only you hand out.</p>,
      <button type="button" onClick={onShare} className={solid}>
        <Share2 className="size-3.5" />
        Share
      </button>,
    )

  const a = share.auto[screen.id]
  const pick = (every: ShareEvery | null) => void act(() => window.mine.share.auto(screen.id, every))
  return (
    <div className="rounded-xl border border-rule bg-surface px-4 py-3">
      <p className="text-[0.9375rem] font-semibold">Sharing</p>
      <p className={muted}>
        A copy of this channel is at its link. Version {s.version}, updated {ago(s.pushedAt)}.
      </p>
      <div className="mt-3 flex min-w-0 items-center gap-2 rounded-lg border border-rule bg-paper py-1 pr-1 pl-3">
        <Link2 className="size-3.5 shrink-0 text-neutral" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] select-text">{s.url.replace(/^https:\/\//, '')}</span>
        <a href={s.url} target="_blank" rel="noreferrer" aria-label="Open the shared channel" className="grid size-7 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink">
          <ExternalLink className="size-3.5" />
        </a>
        <button type="button" disabled={busy} onClick={() => void act(() => window.mine.share.copy(screen.id))} aria-label="Copy the link" className="grid size-7 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink">
          <Copy className="size-3.5" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={onShare} className={solid}>
          <Upload className="size-3.5" />
          Update now
        </button>
        <button type="button" disabled={busy} onClick={() => void act(() => window.mine.share.relink(screen.id))} className={quiet}>
          New link
        </button>
        <button type="button" disabled={busy} onClick={() => void act(() => window.mine.share.stop(screen.id))} className={cn(quiet, 'text-signal hover:border-signal/50')}>
          Stop sharing
        </button>
      </div>

      <div className="mt-4 border-t border-rule pt-3">
        <p className="text-[0.875rem] font-semibold">Keep it up to date</p>
        <p className={muted}>
          While mine is open, it checks this channel and pushes a new version when its data changes. Each update goes through the same check for tokens; anything it finds stops that update.
        </p>
        <div role="radiogroup" aria-label="How often the shared copy updates" className="mt-2.5 flex flex-wrap gap-1.5">
          {([null, ...(Object.keys(SHARE_EVERY) as ShareEvery[])] as const).map((k) => {
            const on = (a?.every ?? null) === k
            return (
              <button
                key={k ?? 'off'}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={busy}
                onClick={() => pick(k)}
                className={cn(
                  'h-8 rounded-full border px-3 text-[0.8125rem] transition-colors',
                  on ? 'border-ink bg-ink font-semibold text-paper' : 'border-rule hover:bg-paper-2',
                )}
              >
                {k ? SHARE_EVERY[k].label : 'Only when I update it'}
              </button>
            )
          })}
        </div>
        {a && (
          <p className={cn('mt-2 text-[0.8125rem] leading-snug', a.error ? 'text-signal' : 'text-muted-foreground')}>
            {a.error ??
              (a.checked
                ? `Checked ${ago(a.checked)}${a.pushed && a.pushed >= a.checked - 1000 ? ', and pushed the changes' : ', nothing new'}.`
                : 'Checking it now.')}
          </p>
        )}
      </div>
      {error && <p className="mt-2 text-[0.8125rem] text-signal">{error}</p>}
    </div>
  )
}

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
          'None set. Opening this channel keeps whatever folder mine is working in.'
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
        {missing ? 'The theme this channel used isn’t in your themes any more.' : 'mine switches to this whenever you open the screen.'}
      </p>
      <div role="radiogroup" aria-label="Theme for this channel" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2">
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
          Use one from another channel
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
              {c.screens.length ? `On ${c.screens.map((s) => names[s] ?? 'a channel').join(', ')}` : 'Not on any channel'}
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
            The tools this channel pulls from, each signed in as its own account. Other channels don’t see them, and you don’t see theirs here.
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
                aria-label={c.screens.length > 1 ? `Take ${c.name} off this channel` : `Disconnect ${c.name}`}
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
  /** Builds the screen and shows what would go up; only the card's Share button uploads. */
  onShare: () => void
  /** Opens Settings, Sharing, to pair a share. */
  onPairShare: () => void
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
          Set a folder and a theme here and mine switches to them whenever you open this channel. Its connections are its own.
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
          <SharingRow screen={p.screen} onShare={p.onShare} onPair={p.onPairShare} />
          <Row label="Delete this channel" detail="Its widgets come off it. Your data stays.">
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
