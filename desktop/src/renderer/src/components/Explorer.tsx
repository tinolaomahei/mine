import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  ExternalLink,
  File,
  FilePlus2,
  Folder,
  FolderOpen,
  Minimize2,
  SquareTerminal,
  RotateCw,
} from 'lucide-react'
import type { FileEntry, FileListing, FilePreview } from '@shared/commands'
import { isRemote, locationOf, parseLocation } from '@shared/computers'
import { languageName, languageOf } from '@/lib/highlight'
import { noteRecent } from '@/lib/recentFiles'
import { keysFor } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { CodeEditor, type EditorHandle } from './CodeEditor'
import { baseName, bytes, date, FileBody, iconButton } from './FilePreview'
import type { FileTab } from './FileTabs'
import { Markdown } from './Markdown'

// The explorer, filling the stage with the chat on top: a folder tree on the left and open files in tabs
// on the right, editable, like a code editor. Back and forward walk the
// folders you've been in; up goes to the parent. Arrow keys move through the
// tree; Ctrl+S saves; Ctrl+W closes a tab; Ctrl+Tab switches tabs. The tabs
// themselves are drawn by FileTabs, above the screen too, so this stays
// mounted (hidden) while any file is open. A new file is a tab with no place
// on disk: its first save asks for a name.

type Row = { entry: FileEntry; depth: number }

type Tab = {
  /** Stays the same when a new file gets its name, so its editor (and undo) does too. */
  id: string
  path: string
  /** Not saved anywhere yet: the folder it goes in, and what it's called until then. */
  untitled?: { dir: string; name: string; /** The person chose the name. */ named: boolean }
  file: FilePreview | null
  dirty: boolean
  /** Markdown shows rendered (preview) or as text to edit. */
  mode: 'preview' | 'edit'
  /** What the preview shows: the editor's text when it was last switched to preview. */
  previewText?: string
  status?: { kind: 'saved' | 'error' | 'conflict'; text: string }
}

export type ExplorerHandle = {
  /** Save the open file. A new one needs a name: without it, the name bar opens. Throws if the name can't be used. */
  save: (name?: string) => Promise<'saved' | 'naming' | 'nothing'>
  /** Close a tab (the open one, if not said). True if it has unsaved changes, so it's asking first. */
  closeTab: (path?: string) => boolean
  /** Open a new, empty file, saved in `dir` (the folder showing, if not said) once it has a name. */
  newFile: (name?: string, dir?: string) => void
  openFile: (path: string) => void
  setMarkdownMode: (mode: 'preview' | 'edit') => boolean
  /** Open each folder down to a file in turn, so the person sees the way to it, then open it. False if it isn't under the root. */
  reveal: (path: string) => Promise<boolean>
  /** The folder showing. */
  folder: () => string
}

const MARKDOWN = /\.(md|markdown|mdx)$/i
const WIDTH_KEY = 'mine.explorer.width'
const readWidth = () => {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || 288
  } catch {
    return 288
  }
}

function segments(at: string) {
  // a folder on another computer: its POSIX path, each step kept as a location there
  if (isRemote(at)) {
    const { computer, path } = parseLocation(at)
    return [{ name: '/', path: locationOf(computer, '/') }, ...localSegments(path).map((s) => ({ ...s, path: locationOf(computer, s.path) }))]
  }
  return localSegments(at)
}

function localSegments(path: string) {
  // C:\Users\me\x → C:\, C:\Users, C:\Users\me, C:\Users\me\x
  const sep = path.includes('\\') ? '\\' : '/'
  const parts = path.split(/[\\/]/).filter(Boolean)
  const out: { name: string; path: string }[] = []
  let acc = ''
  parts.forEach((p, i) => {
    acc = i === 0 ? (path.startsWith('/') ? `/${p}` : `${p}${sep}`) : `${acc.replace(/[\\/]$/, '')}${sep}${p}`
    out.push({ name: p, path: acc })
  })
  return out
}

const isNew = (path: string) => path.startsWith('untitled:')
const tabName = (t: Tab) => t.untitled?.name ?? baseName(t.path)

/** Files that go without an extension. */
const BARE = /^(makefile|dockerfile|procfile|gemfile|rakefile|justfile|license|codeowners)$/i
/** A new file is a note unless its name says otherwise: "groceries" is groceries.md. */
const withExt = (name: string) => (/\.[a-z_][\w-]*$/i.test(name) || BARE.test(name) ? name : `${name}.md`)
const BAD_NAME = /[\\/:*?"<>|\x00-\x1f]/

/** What to offer as a new file's name: its first line, as a note's title usually is. */
function suggestName(t: Tab, text: string) {
  if (!t.untitled || t.untitled.named) return t.untitled?.name ?? ''
  const first = text.split('\n').find((l) => l.trim()) ?? ''
  return first.replace(/^[\s#>*+-]+/, '').replace(new RegExp(BAD_NAME, 'g'), ' ').replace(/\s+/g, ' ').trim().slice(0, 50).replace(/[. ]+$/, '') || t.untitled.name
}

const parentName = (p: string) => p.split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] ?? ''

export const Explorer = forwardRef<
  ExplorerHandle,
  {
    root: string
    file?: string
    /** Changes each time something asks for a folder or file, so asking again works while it's open. */
    asked: number
    /** Back to the screen. Open files stay in their tabs. */
    onClose: () => void
    /** The open files, for the tab strip. */
    onTabs: (tabs: FileTab[], active?: string) => void
    /** The last tab closed. */
    onEmpty: () => void
    /** Where the root is, for the title: "devbox" for a folder on another computer. */
    computer?: string
    /** Offer "Work here" on the folder showing, to make it the working folder. */
    onWorkHere?: (folder: string) => void
    /** The working folder now, so "Work here" isn't offered on it. */
    workdir?: string
    /** Kept alive but out of sight, under a full-screen conversation. */
    hidden?: boolean
    /** Where it sits: the right edge moves over for the chat panel. */
    style?: React.CSSProperties
    /** A search for a file is under way (find-file): what's being looked for. */
    searching?: string
    /** Open a terminal in the folder showing. */
    onTerminal?: (folder: string) => void
  }
>(function Explorer(
  { root, file, asked, onClose, onTabs, onEmpty, computer, onWorkHere, workdir, hidden, style, searching, onTerminal },
  ref,
) {
  const [history, setHistory] = useState({ stack: [root], at: 0 })
  const cwd = history.stack[history.at]
  const [listings, setListings] = useState(new Map<string, FileListing>())
  const [expanded, setExpanded] = useState(new Set<string>())
  const [focus, setFocus] = useState<string | undefined>(file)
  const [width, setWidth] = useState(readWidth)
  const tree = useRef<HTMLDivElement>(null)
  // the folder a reveal is passing through right now, lit up on the way down
  const [trail, setTrail] = useState<string | undefined>()

  // ---- tabs ----------------------------------------------------------------------

  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState<string | undefined>()
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const editors = useRef(new Map<string, EditorHandle>())
  // when the file was last read or saved, to spot changes made elsewhere
  const stamps = useRef(new Map<string, number>())
  const [ask, setAsk] = useState<string | null>(null)
  // a new file being given its name, and whether its tab closes once it's saved
  const [naming, setNaming] = useState<{ path: string; close?: boolean } | null>(null)
  const made = useRef(0)

  const patch = (path: string, fn: (t: Tab) => Tab) => setTabs((ts) => ts.map((t) => (t.path === path ? fn(t) : t)))
  const tab = tabs.find((t) => t.path === active)

  const openFile = useCallback(async (path: string) => {
    setActive(path)
    setAsk(null)
    if (!isNew(path)) noteRecent(path)
    if (tabsRef.current.some((t) => t.path === path)) return
    setTabs((ts) => [...ts, { id: path, path, file: null, dirty: false, mode: MARKDOWN.test(path) ? 'preview' : 'edit' }])
    const f = await window.mine.files.read(path)
    if (f.kind !== 'error') stamps.current.set(path, f.modified)
    patch(path, (t) => ({ ...t, file: f }))
  }, [])

  // what was asked for: a folder (only when it's another one, so the person's place in the tree stays) or a file
  const lastRoot = useRef(root)
  useEffect(() => {
    if (root !== lastRoot.current) go(root)
    lastRoot.current = root
    if (file) void openFile(file)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])

  const newFile = (name?: string, dir = cwd) => {
    const taken = new Set(tabsRef.current.map(tabName))
    let i = 1
    while (taken.has(`Untitled-${i}`)) i++
    const label = name?.replace(new RegExp(BAD_NAME, 'g'), ' ').trim() || `Untitled-${i}`
    const path = `untitled:${++made.current}/${withExt(label)}`
    const text: FilePreview = { kind: 'text', path, size: 0, modified: 0, text: '', truncated: false, ext: '.md', bom: false }
    setTabs((ts) => [...ts, { id: path, path, untitled: { dir, name: label, named: !!name?.trim() }, file: text, dirty: false, mode: 'edit' }])
    setActive(path)
    setAsk(null)
    setNaming(null)
    typeIn(path)
  }

  /** Coming back to a tab with no edits: pick up changes made on disk (by an agent, say). */
  const refresh = useCallback(async (path: string) => {
    const t = tabsRef.current.find((x) => x.path === path)
    const h = editors.current.get(path)
    if (!t || t.untitled || t.dirty || !h || t.file?.kind !== 'text') return
    const f = await window.mine.files.read(path)
    if (f.kind !== 'text' || f.modified === stamps.current.get(path)) return
    stamps.current.set(path, f.modified)
    h.view.dispatch({ changes: { from: 0, to: h.view.state.doc.length, insert: f.text } })
    h.saved = h.view.state.doc
    patch(path, (x) => ({ ...x, file: f, dirty: false, previewText: f.text }))
  }, [])

  const activate = (path: string) => {
    setActive(path)
    void refresh(path)
    typeIn(path)
  }
  /** Put the cursor in a file. Until the pane is in view it can't take focus, so this tries for a moment (timers, since frames stop while the window's covered). */
  const typeIn = (path: string, tries = 30) =>
    setTimeout(() => {
      const v = editors.current.get(path)?.view
      v?.requestMeasure()
      if (v && tabsRef.current.find((t) => t.path === path)?.mode !== 'edit') return
      v?.focus()
      if ((!v || document.activeElement !== v.contentDOM) && tries > 0) typeIn(path, tries - 1)
    }, 16)

  const save = useCallback(async (path: string | undefined, force = false) => {
    const t = tabsRef.current.find((x) => x.path === path)
    const h = path ? editors.current.get(path) : undefined
    if (!t || !h || t.file?.kind !== 'text' || t.file.truncated) return false
    if (t.untitled) return setNaming({ path: t.path }), false
    let text = h.view.state.doc.toString()
    // keep the file's own line endings and byte-order mark
    if (t.file.text.includes('\r\n')) text = text.replace(/\r?\n/g, '\r\n')
    if (t.file.bom) text = '\uFEFF' + text
    const r = await window.mine.files.write(t.path, text, stamps.current.get(t.path), force)
    if (!r.ok) {
      patch(t.path, (x) => ({ ...x, status: { kind: r.conflict ? 'conflict' : 'error', text: r.error } }))
      return false
    }
    stamps.current.set(t.path, r.modified)
    h.saved = h.view.state.doc
    const size = new Blob([text]).size
    patch(t.path, (x) => ({
      ...x,
      dirty: false,
      file: x.file?.kind === 'text' ? { ...x.file, size, modified: r.modified } : x.file,
      status: { kind: 'saved', text: 'Saved' },
    }))
    setTimeout(() => patch(t.path, (x) => (x.status?.kind === 'saved' ? { ...x, status: undefined } : x)), 1600)
    return true
  }, [])

  /** A new file's first save. Never replaces a file that's there. Returns what went wrong, if anything. */
  const saveAs = async (path: string, name: string, dir: string, close = false): Promise<string | null> => {
    const t = tabsRef.current.find((x) => x.path === path)
    const h = editors.current.get(path)
    if (!t?.untitled || !h) return 'That file isn’t open any more.'
    if (!name.trim()) return 'Give it a name.'
    if (BAD_NAME.test(name)) return 'A file name can’t have \\ / : * ? " < > | in it.'
    const sep = !isRemote(dir) && dir.includes('\\') ? '\\' : '/'
    const to = `${dir.replace(/[\\/]+$/, '')}${sep}${withExt(name.trim())}`
    if (tabsRef.current.some((x) => x.path.toLowerCase() === to.toLowerCase())) return `${baseName(to)} is already open. Pick another name.`
    const doc = h.view.state.doc
    const text = doc.toString()
    const r = await window.mine.files.write(to, text, 'new')
    if (!r.ok) return r.error
    noteRecent(to)
    void window.mine.files.list(dir).then((l) => setListings((m) => new Map(m).set(dir, l)))
    // saved on its way out, unless more was typed meanwhile
    if (close && h.view.state.doc.eq(doc)) return drop(path), null
    h.saved = doc
    editors.current.delete(path)
    editors.current.set(to, h)
    stamps.current.set(to, r.modified)
    patch(path, (x) => ({
      ...x,
      path: to,
      untitled: undefined,
      dirty: !h.view.state.doc.eq(doc),
      file: { kind: 'text', path: to, size: new Blob([text]).size, modified: r.modified, text, truncated: false, ext: to.slice(to.lastIndexOf('.')), bom: false },
      status: { kind: 'saved', text: 'Saved' },
    }))
    setActive((a) => (a === path ? to : a))
    setNaming(null)
    setTimeout(() => patch(to, (x) => (x.status?.kind === 'saved' ? { ...x, status: undefined } : x)), 1600)
    h.view.focus()
    return null
  }

  const reloadFromDisk = async (path: string) => {
    const h = editors.current.get(path)
    const f = await window.mine.files.read(path)
    if (f.kind !== 'text' || !h) return
    stamps.current.set(path, f.modified)
    h.view.dispatch({ changes: { from: 0, to: h.view.state.doc.length, insert: f.text } })
    h.saved = h.view.state.doc
    patch(path, (x) => ({ ...x, file: f, dirty: false, status: undefined, previewText: f.text }))
  }

  const drop = (path: string) => {
    editors.current.delete(path)
    stamps.current.delete(path)
    const i = tabsRef.current.findIndex((t) => t.path === path)
    const rest = tabsRef.current.filter((t) => t.path !== path)
    setTabs(rest)
    if (active === path) {
      const next = rest[Math.min(i, rest.length - 1)]?.path
      setActive(next)
      if (next) typeIn(next)
    }
    setAsk(null)
    setNaming(null)
    if (!rest.length) onEmpty()
  }
  const closeTab = (path: string | undefined) => {
    const t = tabsRef.current.find((x) => x.path === path)
    if (!t) return false
    if (!t.dirty) return drop(t.path), false
    setActive(t.path)
    setNaming(null)
    setAsk(t.path)
    return true
  }

  const setMode = (path: string, mode: 'preview' | 'edit') => {
    const h = editors.current.get(path)
    patch(path, (t) => ({ ...t, mode, previewText: h ? h.view.state.doc.toString() : t.previewText }))
    if (mode === 'edit') requestAnimationFrame(() => (h?.view.requestMeasure(), h?.view.focus()))
  }

  useImperativeHandle(ref, () => ({
    save: async (name) => {
      const t = tabsRef.current.find((x) => x.path === active)
      if (t?.untitled && name?.trim()) {
        const wrong = await saveAs(t.path, name, t.untitled.dir)
        if (wrong) throw new Error(wrong)
        return 'saved'
      }
      if (await save(active)) return 'saved'
      return t?.untitled ? 'naming' : 'nothing'
    },
    closeTab: (path) => closeTab(path ?? active),
    newFile,
    openFile: (path) => (tabsRef.current.some((t) => t.path === path) ? activate(path) : void openFile(path).then(() => typeIn(path))),
    setMarkdownMode: (mode) => {
      if (!active || !MARKDOWN.test(active)) return false
      setMode(active, mode)
      return true
    },
    reveal,
    folder: () => cwd,
  }))

  // unsaved edits: the window asks before closing (main shows the dialog)
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (tabsRef.current.some((t) => t.dirty)) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])

  // ---- the tree ------------------------------------------------------------------

  const load = useCallback(
    async (path: string, force = false) => {
      if (!force && listings.has(path)) return
      const l = await window.mine.files.list(path)
      setListings((m) => new Map(m).set(path, l))
    },
    [listings],
  )

  useEffect(() => {
    void load(cwd)
  }, [cwd, load])

  const go = (path: string) => {
    if (path === cwd) return
    setHistory((h) => ({ stack: [...h.stack.slice(0, h.at + 1), path], at: h.at + 1 }))
    setFocus(undefined)
  }
  const back = () => setHistory((h) => (h.at > 0 ? { ...h, at: h.at - 1 } : h))
  const forward = () => setHistory((h) => (h.at < h.stack.length - 1 ? { ...h, at: h.at + 1 } : h))
  const listing = listings.get(cwd)
  const up = () => listing?.parent && go(listing.parent)

  const toggle = (dir: string, open?: boolean) => {
    setExpanded((s) => {
      const next = new Set(s)
      const want = open ?? !next.has(dir)
      if (want) next.add(dir)
      else next.delete(dir)
      return next
    })
    if (open !== false) void load(dir)
  }

  const refreshTree = () => {
    const paths = [cwd, ...expanded]
    setListings(new Map())
    for (const p of paths) void window.mine.files.list(p).then((l) => setListings((m) => new Map(m).set(p, l)))
  }

  const rows = useMemo(() => {
    const out: Row[] = []
    const walk = (path: string, depth: number) => {
      for (const entry of listings.get(path)?.entries ?? []) {
        out.push({ entry, depth })
        if (entry.kind === 'dir' && expanded.has(entry.path)) walk(entry.path, depth + 1)
      }
    }
    walk(cwd, 0)
    return out
  }, [listings, expanded, cwd])

  const pick = (r: Row) => {
    setFocus(r.entry.path)
    if (r.entry.kind === 'dir') toggle(r.entry.path)
    else void openFile(r.entry.path)
  }

  const listingsRef = useRef(listings)
  listingsRef.current = listings
  const cwdRef = useRef(cwd)
  cwdRef.current = cwd
  const revealing = useRef(0)

  /** A folder's listing, read now if the tree doesn't have it yet. */
  const listed = async (dir: string) => {
    const had = listingsRef.current.get(dir)
    if (had) return had
    const l = await window.mine.files.list(dir)
    setListings((m) => new Map(m).set(dir, l))
    return l
  }
  /** Bring a row into view without taking the keys (the person may be talking or typing to the chat). */
  const showRow = (path: string) =>
    requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))

  async function reveal(path: string) {
    const run = ++revealing.current
    const sep = path.includes('\\') ? '\\' : '/'
    const trim = (p: string) => p.replace(/[\\/]+$/, '')
    const under = (dir: string) => path.toLowerCase().startsWith((trim(dir) + sep).toLowerCase())
    let base = cwdRef.current
    if (!under(base)) {
      if (!under(root)) return false
      base = root
      go(root)
    }
    const parts = path.slice(trim(base).length + 1).split(/[\\/]/).filter(Boolean)
    const dirs: string[] = []
    let at = trim(base)
    for (const part of parts.slice(0, -1)) dirs.push((at = `${at}${sep}${part}`))
    // quick, but slow enough to follow: the whole walk takes under a second
    const step = Math.max(70, Math.min(160, 800 / Math.max(1, dirs.length)))
    await listed(base)
    for (const d of dirs) {
      if (run !== revealing.current) return false
      setTrail(d)
      showRow(d)
      await listed(d)
      setExpanded((s) => new Set(s).add(d))
      await new Promise((r) => setTimeout(r, step))
    }
    if (run !== revealing.current) return false
    setTrail(undefined)
    setFocus(path)
    showRow(path)
    const found = (await listed(dirs.at(-1) ?? base)).entries.find((e) => e.path === path)
    if (found?.kind === 'dir') toggle(path, true)
    else void openFile(path)
    return true
  }

  const focusRow = (path: string) => {
    setFocus(path)
    requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus())
  }

  const onTreeKey = (e: ReactKeyboardEvent) => {
    if (e.altKey && e.key === 'ArrowLeft') return e.preventDefault(), back()
    if (e.altKey && e.key === 'ArrowRight') return e.preventDefault(), forward()
    if ((e.altKey && e.key === 'ArrowUp') || e.key === 'Backspace') return e.preventDefault(), up()
    const i = rows.findIndex((r) => r.entry.path === focus)
    const r = rows[i]
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (rows[i + 1] ?? (!r && rows[0])) focusRow((rows[i + 1] ?? rows[0]).entry.path)
        break
      case 'ArrowUp':
        e.preventDefault()
        if (i > 0) focusRow(rows[i - 1].entry.path)
        break
      case 'ArrowRight':
        if (!r || r.entry.kind !== 'dir') break
        e.preventDefault()
        if (!expanded.has(r.entry.path)) toggle(r.entry.path, true)
        else if (rows[i + 1]?.depth > r.depth) focusRow(rows[i + 1].entry.path)
        break
      case 'ArrowLeft': {
        if (!r) break
        e.preventDefault()
        if (r.entry.kind === 'dir' && expanded.has(r.entry.path)) toggle(r.entry.path, false)
        else
          for (let j = i - 1; j >= 0; j--)
            if (rows[j].depth < r.depth) {
              focusRow(rows[j].entry.path)
              break
            }
        break
      }
      case 'Enter':
      case ' ':
        if (!r) break
        e.preventDefault()
        if (e.key === 'Enter' && r.entry.kind === 'dir' && (e.ctrlKey || e.metaKey)) go(r.entry.path)
        else pick(r)
        break
    }
  }

  // Ctrl+S anywhere in the explorer (the editor handles its own first);
  // Ctrl+Tab / Ctrl+Shift+Tab move between tabs
  const onKey = (e: ReactKeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.defaultPrevented) {
      e.preventDefault()
      void save(active)
      return
    }
    if (e.ctrlKey && e.key === 'Tab' && tabs.length > 1) {
      e.preventDefault()
      const i = tabs.findIndex((t) => t.path === active)
      const next = tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length]
      activate(next.path)
    }
  }

  const startResize = (e: React.PointerEvent) => {
    const startX = e.clientX
    const start = width
    const move = (ev: PointerEvent) => setWidth(Math.min(640, Math.max(180, start + ev.clientX - startX)))
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      setWidth((w) => {
        try {
          localStorage.setItem(WIDTH_KEY, String(w))
        } catch {
          /* fine */
        }
        return w
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
  }

  const crumbs = segments(cwd)
  const names = tabs.map(tabName)
  const strip: FileTab[] = tabs.map((t, i) => ({
    path: t.path,
    name: names[i],
    parent: !t.untitled && names.filter((n) => n === names[i]).length > 1 ? parentName(t.path) : undefined,
    dirty: t.dirty,
  }))
  const stripKey = JSON.stringify([strip, active])
  useEffect(() => {
    onTabs(strip, active)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripKey])

  // opening it puts the keys in the tree, unless it opened for a new file
  useEffect(() => {
    requestAnimationFrame(() => !tabsRef.current.some((t) => t.untitled) && (tree.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus() ?? tree.current?.focus()))
  }, [])

  return (
    // a pane, not a dialog: the chat (orb, panel, full screen) stays usable on top of it
    <section
      data-explorer=""
      aria-label={`Files in ${baseName(cwd)}`}
      inert={hidden}
      onKeyDown={(e) => {
        // Esc inside the editor belongs to the editor (search, selections), not to closing
        if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement | null)?.closest('.cm-editor')) {
          e.preventDefault()
          onClose()
          return
        }
        onKey(e)
      }}
      style={style}
      className={cn('animate-in fade-in absolute inset-y-0 left-0 z-30 flex flex-col bg-paper duration-150 outline-none', hidden && 'invisible')}
    >

          <div className="relative flex h-11 shrink-0 items-center gap-1 border-b border-rule/70 px-2">
            {searching && <div role="status" aria-label={`Searching for ${searching}`} className="absolute inset-x-0 -bottom-px h-0.5 animate-pulse bg-bloom" />}
            <button type="button" onClick={back} disabled={history.at === 0} aria-label="Back" title="Back (Alt+←)" className={cn(iconButton, 'disabled:opacity-35')}>
              <ArrowLeft className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={forward}
              disabled={history.at >= history.stack.length - 1}
              aria-label="Forward"
              title="Forward (Alt+→)"
              className={cn(iconButton, 'disabled:opacity-35')}
            >
              <ArrowRight className="size-3.5" />
            </button>
            <button type="button" onClick={up} disabled={!listing?.parent} aria-label="Up a folder" title="Up a folder (Alt+↑)" className={cn(iconButton, 'disabled:opacity-35')}>
              <ArrowUp className="size-3.5" />
            </button>
            <nav aria-label="Folder path" className="ml-1.5 flex min-w-0 flex-1 items-center overflow-hidden font-mono text-[11.5px]">
              {crumbs.map((c, i) => (
                <span key={c.path} className={cn('flex min-w-0 items-center', i < crumbs.length - 2 && 'shrink-[3]')}>
                  {i > 0 && <ChevronRight className="mx-0.5 size-3 shrink-0 text-neutral" aria-hidden="true" />}
                  <button
                    type="button"
                    onClick={() => go(c.path)}
                    title={c.path}
                    aria-current={i === crumbs.length - 1 ? 'location' : undefined}
                    className={cn('truncate rounded-md px-1 py-0.5 hover:bg-paper-2', i === crumbs.length - 1 ? 'font-medium text-ink' : 'text-muted-foreground')}
                  >
                    {c.name}
                  </button>
                </span>
              ))}
            </nav>
            <button
              type="button"
              onClick={() => newFile()}
              title={`New file in ${baseName(cwd)} (${keysFor('new-file')})`}
              className="mr-1 flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-rule px-3 text-sm font-medium hover:bg-paper-2"
            >
              <FilePlus2 className="size-3.5" />
              New file
            </button>
            <button type="button" onClick={refreshTree} aria-label="Refresh" title="Refresh" className={iconButton}>
              <RotateCw className="size-3.5" />
            </button>
            {computer && <span className="mr-1 shrink-0 rounded-full bg-paper-2 px-2.5 py-0.5 font-mono text-[10.5px] text-neutral">on {computer}</span>}
            {onWorkHere && cwd !== workdir && (
              <button type="button" onClick={() => onWorkHere(cwd)} className="mr-1 flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-solid px-3 text-sm font-medium text-on-solid hover:bg-solid-hover" title="Make this the working folder">
                Work here
              </button>
            )}
            {onTerminal && (
              <button type="button" onClick={() => onTerminal(cwd)} aria-label="Open a terminal here" title="Open a terminal here" className={iconButton}>
                <SquareTerminal className="size-3.5" />
              </button>
            )}
            {!isRemote(cwd) && (
              <button type="button" onClick={() => void window.mine.commands.reveal(cwd)} aria-label="Show in the file manager" title="Show in the file manager" className={iconButton}>
                <FolderOpen className="size-3.5" />
              </button>
            )}
            <button type="button" onClick={onClose} className="ml-1 flex h-8 items-center gap-1.5 rounded-full border border-rule px-3 text-sm font-medium hover:bg-paper-2" title="Back to the screen (Esc). Open files stay in their tabs.">
              <Minimize2 className="size-3.5" />
              Close
            </button>
          </div>

          <div className="flex min-h-0 flex-1">
            {/* the tree */}
            <div
              ref={tree}
              role="tree"
              tabIndex={-1}
              aria-label={`Files in ${baseName(cwd)}`}
              onKeyDown={onTreeKey}
              style={{ width }}
              className="scroll-soft shrink-0 overflow-y-auto border-r border-rule/70 bg-surface/60 py-1 outline-none"
            >
              {listing?.error ? (
                <p className="px-3.5 py-3 font-mono text-[11px] text-signal">{listing.error}</p>
              ) : listing && rows.length === 0 ? (
                <p className="px-3.5 py-3 text-sm text-muted-foreground">This folder is empty.</p>
              ) : (
                rows.map((r, i) => {
                  const dir = r.entry.kind === 'dir'
                  const open = dir && expanded.has(r.entry.path)
                  const isSel = r.entry.path === active
                  const passing = r.entry.path === trail
                  const t = !dir ? tabs.find((x) => x.path === r.entry.path) : undefined
                  const tabbable = focus ? r.entry.path === focus : i === 0
                  return (
                    <button
                      key={r.entry.path}
                      type="button"
                      role="treeitem"
                      aria-expanded={dir ? open : undefined}
                      aria-selected={isSel}
                      aria-level={r.depth + 1}
                      data-path={r.entry.path}
                      tabIndex={tabbable ? 0 : -1}
                      onClick={() => pick(r)}
                      onDoubleClick={() => dir && go(r.entry.path)}
                      onFocus={() => setFocus(r.entry.path)}
                      title={dir ? `${r.entry.name} (double-click to open as the top folder)` : r.entry.name}
                      style={{ paddingLeft: 8 + r.depth * 14 }}
                      className={cn(
                        'flex h-[26px] w-full items-center gap-1.5 pr-3 text-left text-[0.8125rem] outline-none',
                        'focus-visible:ring-1 focus-visible:ring-focus focus-visible:ring-inset',
                        'transition-colors duration-150',
                        passing ? 'bg-bloom/25 text-ink' : isSel ? 'bg-bloom-wash text-ink' : 'hover:bg-paper-2',
                      )}
                    >
                      <ChevronRight className={cn('size-3 shrink-0 text-neutral transition-transform duration-100', !dir && 'invisible', open && 'rotate-90')} aria-hidden="true" />
                      {dir ? (
                        <Folder className="size-3.5 shrink-0 fill-bloom-wash text-bloom-deep" aria-hidden="true" />
                      ) : (
                        <File className="size-3.5 shrink-0 text-neutral" aria-hidden="true" />
                      )}
                      <span className={cn('min-w-0 flex-1 truncate', r.entry.name.startsWith('.') && 'text-neutral', isSel && 'font-medium')}>{r.entry.name}</span>
                      {t?.dirty && <span className="size-1.5 shrink-0 rounded-full bg-bloom-deep" aria-label="unsaved" />}
                    </button>
                  )
                })
              )}
              {!!listing?.more && <p className="px-3.5 py-2 font-mono text-[10.5px] text-neutral">{listing.more} more not shown</p>}
            </div>

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the file list"
              onPointerDown={startResize}
              className="-ml-[3px] w-[5px] shrink-0 cursor-col-resize hover:bg-bloom/40"
            />

            {/* open files */}
            <section aria-label="Open files" className="flex min-w-0 flex-1 flex-col">
              {ask && (
                <div role="alertdialog" aria-label="Unsaved changes" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule/70 bg-bloom-wash/60 px-4 py-2">
                  <p className="mr-auto text-[0.875rem]">
                    <span className="font-semibold">{names[tabs.findIndex((t) => t.path === ask)]}</span> has unsaved changes.
                  </p>
                  <Button
                    size="sm"
                    className="h-7 rounded-full px-3"
                    autoFocus
                    onClick={async () => {
                      if (isNew(ask)) {
                        setNaming({ path: ask, close: true })
                        setAsk(null)
                      } else if (await save(ask)) drop(ask)
                    }}
                  >
                    Save
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 rounded-full px-3" onClick={() => drop(ask)}>
                    Don’t save
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 rounded-full px-3 text-neutral" onClick={() => setAsk(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {tab?.untitled && naming?.path === tab.path && (
                <NameBar
                  key={tab.path}
                  suggested={suggestName(tab, editors.current.get(tab.path)?.view.state.doc.toString() ?? '')}
                  folder={tab.untitled.dir}
                  onSave={(name, dir) => saveAs(tab.path, name, dir, naming.close)}
                  onCancel={() => {
                    setNaming(null)
                    editors.current.get(tab.path)?.view.focus()
                  }}
                />
              )}

              {tab && <FileBar tab={tab} onSave={() => void save(tab.path)} onMode={(m) => setMode(tab.path, m)} onReload={() => void reloadFromDisk(tab.path)} onOverwrite={() => void save(tab.path, true)} />}

              {/* every text tab keeps its editor alive; only the active one shows */}
              {tabs.map((t) =>
                t.file?.kind === 'text' ? (
                  <CodeEditor
                    key={t.id}
                    path={t.path}
                    initial={t.file.text}
                    readOnly={t.file.truncated}
                    hidden={t.path !== active || (MARKDOWN.test(t.path) && t.mode === 'preview')}
                    onDirty={(d) => {
                      if (tabsRef.current.find((x) => x.path === t.path)?.dirty !== d)
                        patch(t.path, (x) => ({ ...x, dirty: d, status: x.status?.kind === 'saved' ? undefined : x.status }))
                    }}
                    onSave={() => void save(t.path)}
                    onReady={(h) => editors.current.set(t.path, h)}
                  />
                ) : null,
              )}

              {tab?.file?.kind === 'text' && MARKDOWN.test(tab.path) && tab.mode === 'preview' && (
                <div className="scroll-soft prose-agent min-h-0 flex-1 overflow-y-auto px-8 py-6">
                  <div className="mx-auto max-w-[46rem]">
                    <Markdown text={tab.previewText ?? tab.file.text} />
                  </div>
                </div>
              )}

              {tab && tab.file && tab.file.kind !== 'text' && (
                <FileBody
                  path={tab.path}
                  fill
                  f={{ file: tab.file, lines: [], lang: undefined, html: null, md: false, source: false, setSource: () => {} }}
                />
              )}
              {tab && !tab.file && <div className="flex-1" aria-busy="true" />}

              {!tab && (
                <div className="m-auto max-w-lg px-6 text-center">
                  <p className="font-display text-[1.5rem] font-semibold tracking-[-0.02em]">{baseName(cwd)}</p>
                  <p className="mt-1.5 font-serif text-[1rem] text-muted-foreground">Pick a file on the left to open it.</p>
                  <div className="mt-4 flex justify-center">
                    <Button size="sm" className="h-8 rounded-full px-4" onClick={() => newFile()}>
                      <FilePlus2 />
                      New file
                    </Button>
                  </div>
                  <ul className="mt-4 font-mono text-[10.5px] leading-5 text-neutral">
                    <li>↑ ↓ move · → open folder · ← close it · Enter opens a file</li>
                    <li>
                      {keysFor('go-to-file')} go to a file · Ctrl+S save · Ctrl+W close tab · Ctrl+Tab next tab
                    </li>
                    <li>Alt+← Alt+→ back and forward · Alt+↑ up · Esc close</li>
                  </ul>
                </div>
              )}
            </section>
          </div>
    </section>
  )
})

/** Where a new file gets its name, the first time it's saved. */
function NameBar({
  suggested,
  folder,
  onSave,
  onCancel,
}: {
  suggested: string
  folder: string
  onSave: (name: string, folder: string) => Promise<string | null>
  onCancel: () => void
}) {
  const [name, setName] = useState(suggested)
  const [dir, setDir] = useState(folder)
  const [wrong, setWrong] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const file = withExt(name.trim() || 'name')
  return (
    <form
      aria-label="Name the new file"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        setBusy(true)
        const err = await onSave(name, dir)
        setBusy(false)
        setWrong(err)
        if (err) input.current?.focus()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onCancel()
      }}
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule/70 bg-bloom-wash/60 px-4 py-2"
    >
      <label className="flex min-w-[14rem] flex-1 items-center gap-2 text-[0.875rem] font-medium">
        Name
        <input
          ref={input}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setWrong(null)
          }}
          spellCheck={false}
          aria-invalid={!!wrong}
          className="h-8 min-w-0 flex-1 rounded-lg border border-rule bg-surface px-2.5 font-normal outline-none focus-visible:border-ink"
        />
      </label>
      <Button size="sm" type="submit" disabled={busy} className="h-7 rounded-full px-3">
        Save
      </Button>
      <Button variant="ghost" size="sm" type="button" className="h-7 rounded-full px-3 text-neutral" onClick={onCancel}>
        Cancel
      </Button>
      <p role={wrong ? 'alert' : undefined} className={cn('flex w-full min-w-0 items-center gap-2 font-mono text-[10.5px]', wrong ? 'text-signal' : 'text-neutral')}>
        <span className="truncate" title={dir}>
          {wrong ?? `Saves as ${file} in ${isRemote(dir) ? parseLocation(dir).path : dir}`}
        </span>
        {!isRemote(dir) && (
          <button
            type="button"
            onClick={async () => {
              const to = await window.mine.settings.pickFolder(dir)
              if (to) setDir(to)
              setWrong(null)
              input.current?.focus()
            }}
            className="shrink-0 rounded-full px-2 py-0.5 font-sans text-[0.75rem] font-semibold text-ink hover:bg-paper-2"
          >
            Another folder…
          </button>
        )}
      </p>
    </form>
  )
}

/** The strip above a file: what it is, and what you can do with it. */
function FileBar({
  tab,
  onSave,
  onMode,
  onReload,
  onOverwrite,
}: {
  tab: Tab
  onSave: () => void
  onMode: (m: 'preview' | 'edit') => void
  onReload: () => void
  onOverwrite: () => void
}) {
  const f = tab.file
  const md = MARKDOWN.test(tab.path) && f?.kind === 'text'
  const meta =
    tab.untitled
      ? 'New file, not saved yet'
      : f && f.kind !== 'error'
      ? [languageName(languageOf(tab.path)) ?? (md ? 'Markdown' : undefined), bytes(f.size), date(f.modified)].filter(Boolean).join(' · ')
      : ''
  const status = tab.status
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-rule/70 pr-2 pl-4">
      <p className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-neutral" title={tab.untitled ? undefined : tab.path}>
        {meta}
        {f?.kind === 'text' && f.truncated && <span className="ml-2 text-signal">over 256 KB, so read-only here</span>}
      </p>

      {status && (
        <span
          role="status"
          className={cn('flex items-center gap-2 font-mono text-[10.5px]', status.kind === 'saved' ? 'text-muted-foreground' : 'text-signal')}
        >
          {status.text}
          {status.kind === 'conflict' && (
            <>
              <button type="button" onClick={onReload} className="rounded-full px-2 py-0.5 font-sans text-[0.75rem] font-semibold text-ink hover:bg-paper-2">
                Load theirs
              </button>
              <button type="button" onClick={onOverwrite} className="rounded-full px-2 py-0.5 font-sans text-[0.75rem] font-semibold text-ink hover:bg-paper-2">
                Keep mine
              </button>
            </>
          )}
        </span>
      )}

      {md && (
        <div role="radiogroup" aria-label="Markdown view" className="flex rounded-full bg-paper-2 p-0.5">
          {(['preview', 'edit'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={tab.mode === m}
              onClick={() => onMode(m)}
              className={cn(
                'h-6 rounded-full px-2.5 text-[0.75rem] font-medium transition-colors',
                tab.mode === m ? 'bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-muted-foreground hover:text-ink',
              )}
            >
              {m === 'preview' ? 'Preview' : 'Edit'}
            </button>
          ))}
        </div>
      )}

      {f?.kind === 'text' && !f.truncated && (
        <Button
          size="sm"
          onClick={onSave}
          disabled={!tab.dirty && !tab.untitled}
          className="h-7 rounded-full px-3 text-[0.8125rem] disabled:bg-transparent disabled:text-neutral disabled:opacity-100"
          title="Save (Ctrl+S)"
        >
          {tab.dirty || tab.untitled ? 'Save' : 'Saved'}
        </Button>
      )}
      {/* a file on another computer has no app or file manager here */}
      {!isRemote(tab.path) && !tab.untitled && (
        <>
          <button type="button" onClick={() => void window.mine.files.open(tab.path)} aria-label="Open in its app" title="Open in its app" className={iconButton}>
            <ExternalLink className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void window.mine.commands.reveal(tab.path)}
            aria-label="Show in the file manager"
            title="Show in the file manager"
            className={iconButton}
          >
            <FolderOpen className="size-3.5" />
          </button>
        </>
      )}
    </div>
  )
}
