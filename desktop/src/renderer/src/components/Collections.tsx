import { useState, type ReactNode } from 'react'
import { Check, Download, Link2, Pencil, Plus, Trash2, Upload, X } from 'lucide-react'
import { KINDS, type Collection, type CollectionItem, type CollectionKind, type ExportPreview } from '@shared/collections'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// Collections: the person's screens, widgets, themes and connections, gathered
// into sets they can export as one file and import somewhere else.

/** Something that can go in a collection, named the way the person sees it. */
export type Thing = CollectionItem & { name: string; mine?: boolean }

export const KIND_LABEL: Record<CollectionKind, [string, string]> = {
  screen: ['screen', 'screens'],
  widget: ['widget', 'widgets'],
  theme: ['theme', 'themes'],
  connection: ['connection', 'connections'],
}

export const countOf = (kind: CollectionKind, n: number) => `${n} ${KIND_LABEL[kind][n === 1 ? 0 : 1]}`
const title = (kind: CollectionKind) => KIND_LABEL[kind][1][0].toUpperCase() + KIND_LABEL[kind][1].slice(1)
const same = (a: CollectionItem, b: CollectionItem) => a.kind === b.kind && a.id === b.id

/** What's in a collection that still exists, in order. */
export function itemsOf(c: Collection, things: Thing[]): Thing[] {
  return c.items.flatMap((i) => things.filter((t) => same(t, i)))
}

export function summary(items: Thing[]) {
  const parts = KINDS.map((k) => [k, items.filter((i) => i.kind === k).length] as const)
    .filter(([, n]) => n)
    .map(([k, n]) => countOf(k, n))
  return parts.join(' · ') || 'Empty'
}

/** What an export writes, read before it's saved: the file may end up public. */
export function ExportSummary({ preview: p }: { preview: ExportPreview }) {
  const rows = [
    ['Screens', p.screens],
    ['Widgets', p.widgets],
    ['Themes', p.themes],
    ['Connections', p.connections],
  ] as const
  return (
    <span className="scroll-soft block max-h-[55vh] overflow-y-auto pr-1">
      <span className="block">It’s a mine.json file you can keep, share with your team or put on your website. Anyone with it can read it, so here’s what goes in.</span>
      <span className="mt-2 block">
        {rows.map(([label, l]) => (l.length ? <span key={label} className="block">{`${label}: ${l.join(', ')}`}</span> : null))}
      </span>
      {p.syncs.length > 0 && (
        <span className="mt-2 block">
          <span className="block">Syncs:</span>
          {p.syncs.map((x) => (
            <span key={x.title} className="block pl-3">
              {x.title}
              {x.runs && <code className="block font-mono text-[0.75rem] break-all text-muted-foreground">{x.runs}</code>}
            </span>
          ))}
        </span>
      )}
      <span className="mt-2 block text-muted-foreground">Left out: your tokens, anything you typed in, approvals and your data.</span>
      {p.notes.map((n) => (
        <span key={n} className="mt-1 block text-muted-foreground">
          {n}
        </span>
      ))}
    </span>
  )
}

function LinkImport({ onImport }: { onImport: (url: string) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    if (!url.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await onImport(url)
      setUrl('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Popover onOpenChange={(open) => !open && setError('')}>
      <PopoverTrigger asChild>
        <button type="button" className={quiet}>
          <Link2 className="size-3.5" />
          From a link
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-80 rounded-xl border-rule bg-surface p-3 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void go()
          }}
        >
          <label htmlFor="collection-link" className="text-[0.8125rem] font-semibold">
            Where’s the mine.json?
          </label>
          <input
            id="collection-link"
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="example.com/mine.json"
            spellCheck={false}
            className="mt-2 h-9 w-full rounded-lg border border-rule bg-paper px-3 font-mono text-[0.8125rem] outline-none select-text focus:border-bloom-deep"
          />
          <p className="mt-2 text-[0.75rem] text-muted-foreground">A site on its own works too: mine looks for its /mine.json. Widgets and syncs wait for your OK.</p>
          {error && (
            <p role="alert" className="mt-2 text-[0.8125rem] text-signal">
              {error}
            </p>
          )}
          <button type="submit" disabled={!url.trim() || busy} className={cn(primary, 'mt-3')}>
            {busy ? 'Importing…' : 'Import'}
          </button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

const btn = 'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors disabled:opacity-60'
const primary = cn(btn, 'bg-solid text-on-solid hover:bg-solid-hover')
const quiet = cn(btn, 'border border-rule hover:bg-paper-2')
const icon = 'grid size-8 shrink-0 place-items-center rounded-full text-neutral transition-colors hover:bg-paper-2 hover:text-ink'

function AddPicker({ c, things, onToggle }: { c: Collection; things: Thing[]; onToggle: (t: Thing, on: boolean) => void }) {
  const has = (t: Thing) => c.items.some((i) => same(i, t))
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={primary} aria-label={`Add to ${c.name}`}>
          <Plus className="size-3.5" strokeWidth={2.5} />
          Add
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="scroll-soft max-h-[min(28rem,70vh)] w-64 overflow-y-auto rounded-xl border-rule bg-surface p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
        {KINDS.map((kind) => {
          const list = things.filter((t) => t.kind === kind)
          return (
            <section key={kind} aria-label={title(kind)} className="mb-1 last:mb-0">
              <p className="px-2.5 pt-1.5 pb-1 font-mono text-[10px] text-neutral uppercase">{title(kind)}</p>
              {list.length === 0 && <p className="px-2.5 pb-1.5 text-[0.8125rem] text-muted-foreground">None yet</p>}
              {list.map((t) => {
                const on = has(t)
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    onClick={() => onToggle(t, !on)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.9375rem] hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none"
                  >
                    <span className={cn('grid size-4 shrink-0 place-items-center rounded border', on ? 'border-bloom-deep bg-bloom-deep text-paper' : 'border-rule')}>
                      {on && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{t.name}</span>
                    {t.mine && <span className="font-mono text-[10px] text-neutral uppercase">mine</span>}
                  </button>
                )
              })}
            </section>
          )
        })}
      </PopoverContent>
    </Popover>
  )
}

function NameField({ c, onRename, onDone }: { c: Collection; onRename: (name: string) => void; onDone: () => void }) {
  const [name, setName] = useState(c.name)
  const save = () => {
    if (name.trim() && name.trim() !== c.name) onRename(name)
    onDone()
  }
  return (
    <input
      autoFocus
      value={name}
      onChange={(e) => setName(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save()
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onDone()
        }
      }}
      maxLength={60}
      aria-label={`New name for ${c.name}`}
      className="h-9 w-full rounded-lg border border-bloom-deep bg-paper px-2 font-display text-[1.125rem] font-semibold outline-none select-text"
    />
  )
}

function Card(props: {
  c: Collection
  things: Thing[]
  editing: boolean
  onEdit: (on: boolean) => void
  onRename: (name: string) => void
  onToggle: (t: Thing, on: boolean) => void
  onExport: () => void
  onDelete: () => void
  onOpen: (t: Thing) => void
}) {
  const { c, things } = props
  const items = itemsOf(c, things)
  return (
    <article aria-label={`${c.name} collection`} className="min-w-0 rounded-xl border border-rule bg-surface">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 p-4 pb-3">
        <div className="min-w-[10rem] flex-1">
          {props.editing ? (
            <NameField c={c} onRename={props.onRename} onDone={() => props.onEdit(false)} />
          ) : (
            <h3 className="truncate font-display text-[1.125rem] font-semibold tracking-[-0.02em]">{c.name}</h3>
          )}
          <p className="mt-0.5 font-mono text-[10.5px] text-neutral uppercase">{summary(items)}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <AddPicker c={c} things={things} onToggle={props.onToggle} />
          <button type="button" onClick={props.onExport} disabled={!items.length} className={quiet}>
            <Download className="size-3.5" />
            Export
          </button>
          <button type="button" onClick={() => props.onEdit(true)} aria-label={`Rename ${c.name}`} className={icon}>
            <Pencil className="size-3.5" />
          </button>
          <button type="button" onClick={props.onDelete} aria-label={`Delete ${c.name}`} className={icon}>
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </header>
      <div className="flex flex-col gap-2 border-t border-rule/60 px-4 py-3">
        {!items.length && <p className="font-serif text-[0.9375rem] text-muted-foreground">Nothing in it yet. Add screens, widgets, themes or connections, then export them as one file.</p>}
        {KINDS.map((kind) => {
          const list = items.filter((i) => i.kind === kind)
          if (!list.length) return null
          return (
            <div key={kind} className="flex items-start gap-3">
              <span className="w-24 shrink-0 pt-1.5 font-mono text-[10px] text-neutral uppercase">{title(kind)}</span>
              <ul className="flex min-w-0 flex-wrap gap-1.5">
                {list.map((t) => (
                  <li key={t.id} className="flex h-7 max-w-full items-center rounded-full bg-paper-2 pr-0.5 pl-3 text-[0.8125rem]">
                    {t.kind === 'screen' ? (
                      <button type="button" onClick={() => props.onOpen(t)} className="truncate hover:underline">
                        {t.name}
                      </button>
                    ) : (
                      <span className="truncate">{t.name}</span>
                    )}
                    {t.mine && <span className="ml-1.5 font-mono text-[9.5px] text-neutral uppercase">mine</span>}
                    <button
                      type="button"
                      onClick={() => props.onToggle(t, false)}
                      aria-label={`Take ${t.name} out of ${c.name}`}
                      className="ml-0.5 grid size-6 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-3 hover:text-ink"
                    >
                      <X className="size-3" strokeWidth={2.5} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </article>
  )
}

export function CollectionsShelf({
  collections,
  things,
  notice,
  onNew,
  onImport,
  onImportLink,
  onRename,
  onToggle,
  onExport,
  onDelete,
  onOpen,
}: {
  collections: Collection[]
  /** Everything that could go in one. */
  things: Thing[]
  /** What the last import brought in and what it's waiting on. */
  notice: ReactNode
  /** Make one; answers its id so it can be named straight away. */
  onNew: () => Promise<string | null>
  onImport: () => void
  /** Bring one in from a published mine.json; fails with what went wrong. */
  onImportLink: (url: string) => Promise<void>
  onRename: (c: Collection, name: string) => void
  onToggle: (c: Collection, t: Thing, on: boolean) => void
  onExport: (c: Collection) => void
  onDelete: (c: Collection) => void
  onOpen: (t: Thing) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const startNew = async () => setEditing(await onNew())

  return (
    <div className="mt-8">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void startNew()} className={primary}>
          <Plus className="size-3.5" strokeWidth={2.5} />
          New collection
        </button>
        <button type="button" onClick={onImport} className={quiet}>
          <Upload className="size-3.5" />
          Import a file
        </button>
        <LinkImport onImport={onImportLink} />
      </div>
      {notice}
      {collections.length ? (
        <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(min(100%,26rem),1fr))] gap-4">
          {collections.map((c) => (
            <Card
              key={c.id}
              c={c}
              things={things}
              editing={editing === c.id}
              onEdit={(on) => setEditing(on ? c.id : null)}
              onRename={(name) => onRename(c, name)}
              onToggle={(t, on) => onToggle(c, t, on)}
              onExport={() => onExport(c)}
              onDelete={() => onDelete(c)}
              onOpen={onOpen}
            />
          ))}
        </div>
      ) : (
        <div className="mt-6 rounded-xl border border-dashed border-rule px-6 py-10 text-center">
          <p className="mx-auto max-w-[34rem] font-serif text-[1.0625rem] text-muted-foreground">
            Nothing here yet. Put a screen together with its widgets, a theme and the tools it pulls from, and you can export the lot as one file, then import it
            on another computer or give it to someone else.
          </p>
        </div>
      )}
    </div>
  )
}
