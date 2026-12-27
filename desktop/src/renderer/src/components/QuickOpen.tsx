import { useEffect, useMemo, useRef, useState } from 'react'
import { File, FilePlus2 } from 'lucide-react'
import { isRemote } from '@shared/computers'
import { recentFiles, within } from '@/lib/recentFiles'
import { cn } from '@/lib/utils'
import { baseName } from './FilePreview'

// Go to a file from anywhere: type part of its name, Enter opens it. Before
// anything's typed it lists the files opened lately. The last row always makes
// a new file, called whatever was typed.

type Row = { kind: 'file'; path: string } | { kind: 'new' }

export function QuickOpen({ root, onPick, onNew, onClose }: { root: string; onPick: (path: string) => void; onNew: (name?: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; paths: string[]; error?: string }>({ query: '', paths: [] })
  const [at, setAt] = useState(0)
  // Enter before the search came back: open the best match once it does
  const eager = useRef(false)
  const list = useRef<HTMLUListElement>(null)
  const recent = useMemo(() => recentFiles().filter((p) => within(root, p)).slice(0, 8), [root])
  const q = query.trim()
  const pending = !!q && found.query !== q

  useEffect(() => {
    eager.current = false
    if (!q) return
    let live = true
    // on another computer every folder is a round trip, so wait for a longer pause
    const t = setTimeout(
      () =>
        void window.mine.files.find(root, q).then((r) => {
          if (live) setFound({ query: q, paths: r.matches.filter((m) => m.kind === 'file').map((m) => m.path), error: r.error })
        }),
      isRemote(root) ? 500 : 120,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [q, root])

  const files = q ? found.paths : recent
  const rows: Row[] = [...files.map((path) => ({ kind: 'file' as const, path })), { kind: 'new' }]
  const sel = Math.min(at, rows.length - 1)

  // closed without picking: the cursor goes back where it was
  const before = useRef(document.activeElement as HTMLElement | null)
  const cancel = () => {
    onClose()
    before.current?.focus?.()
  }
  const run = (r: Row) => {
    onClose()
    if (r.kind === 'file') onPick(r.path)
    else onNew(q || undefined)
  }
  useEffect(() => {
    if (!pending && eager.current && files.length) run(rows[0])
    eager.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found])
  useEffect(() => {
    // braces matter: it can return a promise, which React would take for a cleanup
    list.current?.children[sel]?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-ink/10 px-4 pt-[12vh]" onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        cancel()
      }}>
      <div role="dialog" aria-modal="true" aria-label="Go to a file" className="animate-in fade-in zoom-in-95 h-fit w-full max-w-xl overflow-hidden rounded-xl border border-rule bg-surface shadow-[0_24px_60px_-20px_rgb(0_0_0/0.4)] duration-100">
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setAt(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
            if (step) {
              e.preventDefault()
              setAt((sel + step + rows.length) % rows.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (pending && sel === 0) eager.current = true
              else run(rows[sel])
            } else if (e.key === 'Escape') {
              e.preventDefault()
              cancel()
            } else if (e.key === 'Tab') e.preventDefault()
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls="quick-open-list"
          aria-activedescendant={`quick-open-${sel}`}
          aria-label="File name"
          placeholder={`Go to a file in ${baseName(root)}`}
          className="h-12 w-full border-b border-rule/70 bg-transparent px-4 text-[0.9375rem] outline-none placeholder:text-neutral"
        />
        {/* a click leaves the cursor in the box */}
        <ul ref={list} id="quick-open-list" role="listbox" aria-label="Files" onMouseDown={(e) => e.preventDefault()} className="scroll-soft max-h-[50vh] overflow-y-auto p-1.5">
          {rows.map((r, i) => {
            const inside = r.kind === 'file' ? (within(root, r.path) ?? r.path).split(/[\\/]/).slice(0, -1).join('/') : ''
            return (
              <li
                key={r.kind === 'file' ? r.path : 'new'}
                id={`quick-open-${i}`}
                role="option"
                aria-selected={i === sel}
                onClick={() => run(r)}
                className={cn('flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[0.875rem] hover:bg-paper-2', i === sel && 'bg-bloom-wash hover:bg-bloom-wash')}
              >
                {r.kind === 'file' ? <File className="size-4 shrink-0 text-neutral" /> : <FilePlus2 className="size-4 shrink-0 text-bloom-deep" />}
                <span className="min-w-0 truncate">{r.kind === 'file' ? baseName(r.path) : q ? `New file called “${q}”` : 'New file'}</span>
                {inside && <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-neutral">{inside}</span>}
              </li>
            )
          })}
        </ul>
        {q && (pending || found.error || !files.length) && (
          <p role="status" className={cn('border-t border-rule/60 px-4 py-2 font-mono text-[10.5px]', found.error && !pending ? 'text-signal' : 'text-neutral')}>
            {pending ? 'Searching…' : (found.error ?? 'No file with that name.')}
          </p>
        )}
      </div>
    </div>
  )
}
