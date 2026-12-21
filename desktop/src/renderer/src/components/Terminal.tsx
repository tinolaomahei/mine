import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { Check, ChevronDown, ExternalLink, Maximize2, Minimize2, Plus, Server, X } from 'lucide-react'
import type { ShellInfo, ShellKind, TerminalsInfo } from '@shared/terminal'
import { isRemote, parseLocation } from '@shared/computers'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCommands, type AppCommand } from '@/lib/abilities'
import { terminalLook, type TerminalLook } from '@/lib/terminalTheme'
import { MAC } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'

// The terminal drawer: the person's own shells, in a drawer that slides up over
// the stage, beside the conversation rather than part of it. Each tab is one
// shell (node-pty in main, drawn here by xterm.js), coloured from mine's live
// theme. It stays alive while hidden. Only the person's keystrokes reach a
// shell: the commands below open, switch and close tabs, and never type.

export type TerminalHandle = {
  /** Show the drawer; a first tab opens with the preferred shell. */
  open(shell?: string, cwd?: string): void
  hide(): void
  toggle(): void
  newTab(shell?: string, cwd?: string): void
  /** Ctrl+W reached the window: true when a shell had the keys, and got ^W. */
  ctrlW(): boolean
}

type Status = 'starting' | 'running' | 'ended' | 'failed'

type Tab = {
  key: string
  shell: ShellInfo
  /** Where it opened. */
  cwd: string
  status: Status
  code?: number
  error?: string
}

type Session = {
  term: XTerm
  fit: FitAddon
  el: HTMLDivElement
  pty?: string
  ended?: boolean
}

const HEIGHT_KEY = 'mine.terminal.height'
const MIN_HEIGHT = 160

/** A short mark for each kind of shell, in the tab and the menu. */
const MARK: Record<ShellKind, string> = {
  pwsh: 'PS',
  powershell: 'PS',
  cmd: 'C:\\',
  gitbash: '$',
  wsl: 'λ',
  zsh: '%',
  bash: '$',
  fish: '>',
  nu: 'nu',
  sh: '$',
  ssh: '',
}

const baseName = (p: string) => {
  if (p === '~') return '~'
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || p
}

function ShellMark({ kind, className }: { kind: ShellKind; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-[5px] bg-paper-3 px-1 font-mono text-[9px] leading-none font-semibold text-muted-foreground', className)}
    >
      {kind === 'ssh' ? <Server className="size-2.5" /> : MARK[kind]}
    </span>
  )
}

const idText = () => Math.random().toString(36).slice(2, 10)

export const TerminalDrawer = forwardRef<
  TerminalHandle,
  {
    /** The working folder, where new tabs open. */
    workdir?: string
    style?: CSSProperties
    /** Something covers the stage (the conversation full screen). */
    covered?: boolean
    onOpenChange?: (open: boolean) => void
    say?: (text: string) => void
  }
>(function TerminalDrawer({ workdir, style, covered, onOpenChange, say }, ref) {
  const [open, setOpen] = useState(false)
  const [max, setMax] = useState(false)
  const [height, setHeight] = useState(() => Number(localStorage.getItem(HEIGHT_KEY)) || 0)
  const [info, setInfo] = useState<TerminalsInfo | null>(null)
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)

  const shell = useRef<HTMLDivElement>(null)
  const sessions = useRef(new Map<string, Session>())
  const byPty = useRef(new Map<string, string>())
  const early = useRef(new Map<string, string>())
  const look = useRef<TerminalLook | null>(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const activeRef = useRef(active)
  activeRef.current = active
  const openRef = useRef(open)
  openRef.current = open

  const loadInfo = useCallback(async (fresh = false) => {
    const i = await window.mine.terminal.info(fresh)
    setInfo(i)
    return i
  }, [])
  useEffect(() => {
    void loadInfo()
  }, [loadInfo])

  const onOpenRef = useRef(onOpenChange)
  onOpenRef.current = onOpenChange
  useEffect(() => onOpenRef.current?.(open), [open])

  // the drawer going away ends its shells
  useEffect(
    () => () => {
      for (const s of sessions.current.values()) {
        if (s.pty) void window.mine.terminal.kill(s.pty)
        s.term.dispose()
      }
      sessions.current.clear()
    },
    [],
  )

  // ---- output from main, to whichever tab it belongs to --------------------
  useEffect(() => {
    const offData = window.mine.terminal.onData(({ id, data }) => {
      const key = byPty.current.get(id)
      const s = key && sessions.current.get(key)
      if (s) s.term.write(data)
      // it can arrive before start() answers
      else early.current.set(id, (early.current.get(id) ?? '') + data)
    })
    const offExit = window.mine.terminal.onExit(({ id, code }) => {
      const key = byPty.current.get(id)
      byPty.current.delete(id)
      if (!key) return
      const s = sessions.current.get(key)
      if (s) {
        s.ended = true
        s.pty = undefined
        s.term.write(`\r\n\x1b[2m${code ? `Ended with code ${code}.` : 'Ended.'} Press Enter to start it again, or Esc to close the tab.\x1b[0m\r\n`)
      }
      setTabs((ts) => ts.map((t) => (t.key === key ? { ...t, status: 'ended', code } : t)))
    })
    return () => {
      offData()
      offExit()
    }
  }, [])

  // ---- the look follows mine's theme, light and dark ----------------------
  useEffect(() => {
    const refresh = () =>
      requestAnimationFrame(() => {
        look.current = terminalLook()
        for (const s of sessions.current.values()) {
          s.term.options.theme = look.current.theme
          s.term.options.fontFamily = look.current.font
        }
      })
    const media = matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', refresh)
    const off = window.mine.theme.onChange(refresh)
    return () => {
      media.removeEventListener('change', refresh)
      off()
    }
  }, [])

  const fitActive = useCallback(() => {
    const key = activeRef.current
    const s = key && sessions.current.get(key)
    if (!s || !openRef.current || !s.el.offsetWidth) return
    try {
      s.fit.fit()
    } catch {
      /* not laid out yet */
    }
  }, [])

  // ---- starting a shell in a tab -------------------------------------------
  const startPty = useCallback(async (key: string) => {
    const s = sessions.current.get(key)
    const t = tabsRef.current.find((x) => x.key === key)
    if (!s || !t) return
    const r = await window.mine.terminal.start(t.shell.id, t.cwd, s.term.cols, s.term.rows)
    if (!sessions.current.has(key)) {
      // the tab closed while it started
      if (r.ok) void window.mine.terminal.kill(r.value.id)
      return
    }
    if (!r.ok) {
      s.ended = true
      s.term.write(`\x1b[31m${r.error}\x1b[0m\r\n\x1b[2mPress Enter to try again, or Esc to close the tab.\x1b[0m\r\n`)
      setTabs((ts) => ts.map((x) => (x.key === key ? { ...x, status: 'failed', error: r.error } : x)))
      return
    }
    s.pty = r.value.id
    s.ended = false
    byPty.current.set(r.value.id, key)
    const first = early.current.get(r.value.id)
    if (first) {
      early.current.delete(r.value.id)
      s.term.write(first)
    }
    window.mine.terminal.resize(r.value.id, s.term.cols, s.term.rows)
    setTabs((ts) => ts.map((x) => (x.key === key ? { ...x, status: 'running', shell: r.value.shell, cwd: r.value.cwd, code: undefined, error: undefined } : x)))
  }, [])

  const closeTab = useCallback((key: string) => {
    const s = sessions.current.get(key)
    if (s) {
      if (s.pty) {
        byPty.current.delete(s.pty)
        void window.mine.terminal.kill(s.pty)
      }
      s.term.dispose()
      sessions.current.delete(key)
    }
    const ts = tabsRef.current
    const i = ts.findIndex((t) => t.key === key)
    const rest = ts.filter((t) => t.key !== key)
    setTabs(rest)
    if (activeRef.current === key) setActive(rest[Math.min(i, rest.length - 1)]?.key ?? null)
    // the last tab gone puts the drawer away
    if (!rest.length) setOpen(false)
  }, [])

  const toggleRef = useRef<() => void>(() => {})
  const newTabRef = useRef<(shell?: string, cwd?: string) => void>(() => {})

  /** The tab's element is in the page: give it a terminal and a shell. */
  const attach = useCallback(
    (key: string, el: HTMLDivElement | null) => {
      if (!el || sessions.current.has(key)) return
      look.current ??= terminalLook()
      const term = new XTerm({
        fontFamily: look.current.font,
        fontSize: 12.5,
        lineHeight: 1.3,
        letterSpacing: 0,
        cursorBlink: true,
        cursorStyle: 'bar',
        cursorWidth: 2,
        cursorInactiveStyle: 'outline',
        scrollback: 10000,
        smoothScrollDuration: 80,
        macOptionIsMeta: true,
        allowProposedApi: false,
        drawBoldTextInBrightColors: false,
        // each letter stays readable on whatever a prompt paints behind it
        minimumContrastRatio: 3,
        // powerline arrows and box lines drawn by the renderer, whatever the font has
        customGlyphs: true,
        rescaleOverlappingGlyphs: true,
        theme: look.current.theme,
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      term.loadAddon(new WebLinksAddon((_e, url) => window.open(url)))
      const s: Session = { term, fit, el }
      sessions.current.set(key, s)

      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown') return true
        const mod = MAC ? e.metaKey : e.ctrlKey
        if (e.ctrlKey && !e.altKey && !e.metaKey && (e.code === 'Backquote' || e.key === '`' || e.key === '~')) {
          e.preventDefault()
          if (e.shiftKey) newTabRef.current()
          else toggleRef.current()
          return false
        }
        // copy what's selected, otherwise Ctrl+C is the shell's
        if (mod && (e.key === 'c' || e.key === 'C') && term.hasSelection() && (MAC || !e.altKey)) {
          e.preventDefault()
          void window.mine.terminal.clipWrite(term.getSelection())
          if (!MAC) term.clearSelection()
          return false
        }
        if (mod && e.shiftKey && (e.key === 'v' || e.key === 'V')) {
          e.preventDefault()
          void window.mine.terminal.clipRead().then((t) => t && term.paste(t))
          return false
        }
        // Ctrl+V / ⌘V: the window's own paste fills the terminal; don't also send ^V
        if (mod && !e.shiftKey && (e.key === 'v' || e.key === 'V')) return false
        return true
      })

      term.onData((d) => {
        if (s.ended) {
          if (d === '\r') {
            term.reset()
            setTabs((ts) => ts.map((x) => (x.key === key ? { ...x, status: 'starting' } : x)))
            void startPty(key)
          } else if (d === '\x1b') closeTab(key)
          return
        }
        if (s.pty) window.mine.terminal.write(s.pty, d)
      })
      term.onResize(({ cols, rows }) => s.pty && window.mine.terminal.resize(s.pty, cols, rows))

      term.open(el)
      // the GPU draws it (sharp, fast, and its own powerline glyphs); if that's lost, the page does
      try {
        const gl = new WebglAddon()
        gl.onContextLoss(() => gl.dispose())
        term.loadAddon(gl)
      } catch {
        /* no WebGL here: the DOM renderer carries on */
      }
      // right-click: copy what's selected, or paste
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        if (term.hasSelection()) {
          void window.mine.terminal.clipWrite(term.getSelection())
          term.clearSelection()
        } else void window.mine.terminal.clipRead().then((t) => t && term.paste(t))
      })
      const sized = () => {
        try {
          if (el.offsetWidth) fit.fit()
        } catch {
          /* not laid out yet */
        }
      }
      // the font has to be in before the grid is measured
      void document.fonts.load(`12.5px ${look.current.font}`).finally(() => {
        sized()
        void startPty(key)
        if (activeRef.current === key) term.focus()
      })
    },
    [startPty, closeTab],
  )

  // ---- sizing --------------------------------------------------------------
  useEffect(() => {
    const el = shell.current
    if (!el) return
    let frame = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fitActive)
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [fitActive])

  useEffect(() => {
    if (!open || !active) return
    const id = requestAnimationFrame(() => {
      fitActive()
      if (!covered) sessions.current.get(active)?.term.focus()
    })
    return () => cancelAnimationFrame(id)
  }, [open, active, max, covered, fitActive])

  // ---- what the person (and commands) can do -------------------------------
  const folderFor = useCallback(
    (shellId: string, cwd?: string) => {
      const where = cwd ?? workdir
      if (!where) return undefined
      // a folder on another computer only means something to that computer's shell
      if (isRemote(where)) return shellId === `ssh:${parseLocation(where).computer}` ? where : undefined
      return where
    },
    [workdir],
  )

  const newTab = useCallback(
    async (shellId?: string, cwd?: string) => {
      const i = info ?? (await loadInfo())
      // working on another computer: its shell first
      const remote = workdir && isRemote(workdir) ? `ssh:${parseLocation(workdir).computer}` : undefined
      const id = shellId ?? (remote && i.shells.some((s) => s.id === remote) ? remote : i.preferred)
      const sh = i.shells.find((s) => s.id === id)
      if (!sh) {
        say?.('mine didn’t find a shell to open.')
        return
      }
      const key = idText()
      const where = folderFor(sh.id, cwd)
      setTabs((ts) => [...ts, { key, shell: sh, cwd: where ?? '', status: 'starting' }])
      setActive(key)
      setOpen(true)
      setMenu(false)
    },
    [info, loadInfo, workdir, folderFor, say],
  )
  newTabRef.current = (s, c) => void newTab(s, c)

  const show = useCallback(
    (shellId?: string, cwd?: string) => {
      if (shellId || cwd || !tabsRef.current.length) void newTab(shellId, cwd)
      else setOpen(true)
    },
    [newTab],
  )
  const toggle = useCallback(() => (openRef.current ? setOpen(false) : show()), [show])
  toggleRef.current = toggle

  useImperativeHandle(
    ref,
    () => ({
      open: show,
      hide: () => setOpen(false),
      toggle,
      newTab: (s, c) => void newTab(s, c),
      ctrlW: () => {
        const a = document.activeElement
        if (!openRef.current || !a?.closest('[data-terminal-pane]')) return false
        const s = activeRef.current ? sessions.current.get(activeRef.current) : undefined
        if (s?.pty) window.mine.terminal.write(s.pty, '\x17')
        return true
      },
    }),
    [show, toggle, newTab],
  )

  const prefer = async (id: string) => {
    await window.mine.terminal.prefer(id)
    await loadInfo()
  }

  const outside = async (id: string) => {
    const t = tabs.find((x) => x.key === active)
    const where = t && t.shell.kind !== 'ssh' ? t.cwd : workdir && !isRemote(workdir) ? workdir : undefined
    const r = await window.mine.terminal.outside(id, where)
    setMenu(false)
    if (!r.ok) say?.(r.error)
  }

  // ---- resizing the drawer by its top edge ---------------------------------
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const stage = shell.current?.parentElement
    if (!stage) return
    const box = stage.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      const h = Math.max(MIN_HEIGHT, Math.min(box.height - 24, box.bottom - ev.clientY))
      setHeight(h)
      setMax(false)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setHeight((h) => (localStorage.setItem(HEIGHT_KEY, String(Math.round(h))), h))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---- commands --------------------------------------------------------------
  const shellOptions = useMemo(() => (info?.shells ?? []).map((s) => ({ value: s.id, description: s.kind === 'ssh' ? `A shell on ${s.name}, over ssh` : s.name })), [info])
  const outsideOptions = useMemo(() => (info?.outside ?? []).map((o) => ({ value: o.id, description: o.name })), [info])
  const tabOptions = tabs.map((t, i) => ({ value: String(i + 1), description: `${t.shell.name} in ${baseName(t.cwd || '~')}` }))

  const cmds: AppCommand[] = [
    {
      name: 'open-terminal',
      title: 'Open the terminal',
      description:
        'Open the terminal drawer at the bottom of mine, in the working folder. With a shell, opens a new tab with it (PowerShell, Git Bash, Command Prompt, WSL, a computer over ssh…). The person types into it; agents can only open it.',
      examples: ['open a terminal', 'open git bash', 'show the terminal', 'I need a powershell'],
      params: shellOptions.length ? { shell: { description: 'Which shell to open, if they named one', options: shellOptions } } : {},
      canUndo: false,
      run: ({ shell: s }) => {
        show(s || undefined)
        return { quiet: true }
      },
    },
    {
      name: 'hide-terminal',
      title: 'Hide the terminal',
      description: 'Put the terminal drawer away. Its shells keep running and come back when it opens again.',
      examples: ['hide the terminal', 'close the terminal drawer', 'put the terminal away'],
      params: {},
      canUndo: false,
      run: () => {
        setOpen(false)
        return { quiet: true }
      },
    },
    {
      name: 'new-terminal-tab',
      title: 'New terminal tab',
      description: 'Open another tab in the terminal drawer, with the default shell or the one named.',
      examples: ['new terminal tab', 'another terminal', 'open a new cmd tab', 'new wsl tab'],
      params: shellOptions.length ? { shell: { description: 'Which shell', options: shellOptions } } : {},
      canUndo: false,
      run: ({ shell: s }) => {
        void newTab(s || undefined)
        return { quiet: true }
      },
    },
    {
      name: 'default-terminal-shell',
      title: 'Default terminal shell',
      description: 'Choose the shell new terminal tabs open with.',
      examples: ['make git bash my default terminal', 'open powershell by default', 'use command prompt for new terminals'],
      params: { shell: { description: 'The shell', options: shellOptions } },
      canUndo: false,
      run: async ({ shell: s }) => {
        const sh = info?.shells.find((x) => x.id === s)
        if (!sh) throw new Error('mine didn’t find that shell here.')
        await prefer(sh.id)
        return { say: `New terminal tabs open with ${sh.name}.` }
      },
    },
  ]
  if (outsideOptions.length)
    cmds.push({
      name: 'open-folder-in-terminal-app',
      title: 'Open in a terminal app',
      description: 'Open the working folder (or the terminal tab’s folder) in a terminal app of its own, outside mine, like Rio or Windows Terminal.',
      examples: ['open this in rio', 'open the folder in windows terminal', 'pop the terminal out to rio'],
      params: { app: { description: 'Which terminal app', options: outsideOptions } },
      canUndo: false,
      run: async ({ app }) => {
        await outside(app)
        return { quiet: true }
      },
    })
  if (open && tabs.length)
    cmds.push(
      {
        name: 'close-terminal-tab',
        title: 'Close a terminal tab',
        description: 'Close a tab in the terminal drawer and end its shell. Without a tab, the one showing.',
        examples: ['close this terminal', 'close the terminal tab', 'close the second terminal tab'],
        params: { tab: { description: 'Which tab, counting from the left', options: tabOptions } },
        canUndo: false,
        run: ({ tab }) => {
          const t = tab ? tabs[Number(tab) - 1] : tabs.find((x) => x.key === active)
          if (!t) throw new Error('There’s no tab like that.')
          closeTab(t.key)
          return { quiet: true }
        },
      },
      {
        name: 'switch-terminal-tab',
        title: 'Switch terminal tab',
        description: 'Show another tab in the terminal drawer.',
        examples: ['go to the first terminal tab', 'switch to the git bash tab', 'next terminal'],
        params: { tab: { description: 'Which tab, counting from the left', options: tabOptions } },
        canUndo: false,
        run: ({ tab }) => {
          const t = tabs[Number(tab) - 1]
          if (!t) throw new Error('There’s no tab like that.')
          setActive(t.key)
          return { quiet: true }
        },
      },
      {
        name: 'terminal-full-height',
        title: 'Terminal full height',
        description: 'Make the terminal drawer fill the screen, or go back to its own height.',
        examples: ['make the terminal bigger', 'terminal full screen', 'shrink the terminal back'],
        params: { size: { description: 'Full or its own height', options: [{ value: 'full', description: 'Fill the screen' }, { value: 'drawer', description: 'Back to its own height' }] } },
        canUndo: false,
        run: ({ size }) => {
          setMax(size !== 'drawer')
          return { quiet: true }
        },
      },
    )
  useCommands(cmds)

  // ---- the drawer ------------------------------------------------------------
  const drawerHeight = max ? undefined : height || undefined

  return (
    <section
      ref={shell}
      data-terminal=""
      aria-label="Terminal"
      aria-hidden={!open}
      inert={!open || covered}
      style={{ ...style, height: max ? undefined : (drawerHeight ?? '42%'), top: max ? 8 : undefined }}
      onKeyDown={(e) => {
        // Esc in the tab bar puts it away; in a shell, Esc is the shell's
        if (e.key === 'Escape' && !(e.target as HTMLElement).closest('[data-terminal-pane]')) {
          e.preventDefault()
          setOpen(false)
        }
      }}
      className={cn(
        'absolute bottom-0 left-0 z-[35] flex flex-col px-2',
        'transition-[translate,opacity] duration-200 ease-out motion-reduce:transition-none',
        open && !covered ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-[calc(100%+16px)] opacity-0',
      )}
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-[calc(var(--radius)+2px)] border border-b-0 border-rule/80 bg-surface shadow-[0_-12px_40px_-18px_color-mix(in_oklab,var(--ink)_35%,transparent)]">
        {/* the top edge drags */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the terminal"
          onPointerDown={startResize}
          onDoubleClick={() => setMax((m) => !m)}
          className="group/grip absolute inset-x-0 top-0 z-10 flex h-2.5 cursor-row-resize justify-center"
        >
          <span className="mt-1 h-1 w-10 rounded-full bg-rule transition-colors group-hover/grip:bg-bloom-deep/60" />
        </div>

        <header className="flex h-10 shrink-0 items-center gap-1 pt-1.5 pr-1.5 pl-2">
          <div role="tablist" aria-label="Terminal tabs" className="scroll-soft flex min-w-0 items-center gap-1 overflow-x-auto">
            {tabs.map((t, i) => {
              const on = t.key === active
              return (
                <div
                  key={t.key}
                  role="tab"
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  title={`${t.shell.name}${t.cwd ? ` in ${t.cwd}` : ''}`}
                  onClick={() => setActive(t.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setActive(t.key)
                    if (e.key === 'ArrowRight') setActive(tabs[(i + 1) % tabs.length].key)
                    if (e.key === 'ArrowLeft') setActive(tabs[(i - 1 + tabs.length) % tabs.length].key)
                  }}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault()
                      closeTab(t.key)
                    }
                  }}
                  className={cn(
                    'group/tab flex h-7 shrink-0 cursor-default items-center gap-2 rounded-full pr-1 pl-1.5 text-[0.8125rem] outline-none select-none',
                    'transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-focus',
                    on ? 'bg-paper-2 text-ink' : 'text-muted-foreground hover:bg-paper-2/60 hover:text-ink',
                  )}
                >
                  <ShellMark kind={t.shell.kind} className={on ? 'bg-bloom-wash text-bloom-deep' : undefined} />
                  <span className={cn('max-w-[9rem] truncate', on && 'font-medium')}>{t.shell.name}</span>
                  {t.cwd && <span className="max-w-[8rem] truncate font-mono text-[10.5px] text-neutral">{baseName(t.cwd)}</span>}
                  <span
                    aria-label={t.status === 'running' ? 'running' : t.status === 'starting' ? 'starting' : t.status === 'failed' ? 'didn’t start' : `ended${t.code ? ` with code ${t.code}` : ''}`}
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      t.status === 'running' && 'bg-ok',
                      t.status === 'starting' && 'animate-pulse bg-neutral',
                      t.status === 'failed' && 'bg-signal',
                      t.status === 'ended' && (t.code ? 'bg-signal' : 'bg-neutral'),
                    )}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(t.key)
                    }}
                    aria-label={`Close ${t.shell.name}`}
                    className={cn('grid size-5 place-items-center rounded-full text-neutral hover:bg-surface hover:text-ink', !on && 'opacity-0 group-hover/tab:opacity-100')}
                  >
                    <X className="size-3" />
                  </button>
                </div>
              )
            })}
          </div>

          <Popover
            open={menu}
            onOpenChange={(o) => {
              setMenu(o)
              if (o) void loadInfo(true)
            }}
          >
            <div className="ml-0.5 flex h-7 shrink-0 items-center rounded-full text-muted-foreground">
              <button
                type="button"
                onClick={() => void newTab()}
                title={`New ${info?.shells.find((s) => s.id === info.preferred)?.name ?? 'terminal'} tab (Ctrl+Shift+\`)`}
                aria-label="New terminal tab"
                className="grid h-7 w-7 place-items-center rounded-l-full hover:bg-paper-2 hover:text-ink"
              >
                <Plus className="size-3.5" />
              </button>
              <PopoverTrigger asChild>
                <button type="button" aria-label="Choose a shell" className="grid h-7 w-5 place-items-center rounded-r-full hover:bg-paper-2 hover:text-ink">
                  <ChevronDown className="size-3" />
                </button>
              </PopoverTrigger>
            </div>
            <PopoverContent align="start" sideOffset={6} onOpenAutoFocus={(e) => e.preventDefault()} className="w-64 rounded-[var(--radius)] p-1.5">
              <p className="px-2 pt-1 pb-1.5 font-mono text-[10px] tracking-wide text-neutral uppercase">New tab</p>
              {(info?.shells ?? []).map((s) => (
                <div key={s.id} className="group/row relative flex items-center rounded-[calc(var(--radius)-4px)] focus-within:bg-paper-2 hover:bg-paper-2">
                  <button
                    type="button"
                    onClick={() => void newTab(s.id)}
                    className="flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-[calc(var(--radius)-4px)] px-2 text-left text-[0.8125rem] text-ink outline-none"
                  >
                    <ShellMark kind={s.kind} />
                    <span className="truncate">{s.name}</span>
                    {(s.kind === 'ssh' || s.kind === 'wsl') && <span className="font-mono text-[10px] text-neutral">{s.kind}</span>}
                  </button>
                  {s.id === info?.preferred ? (
                    <span title="New tabs open with this" className="mr-2 flex shrink-0 items-center gap-1 font-mono text-[10px] text-bloom-deep">
                      <Check className="size-3" /> default
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void prefer(s.id)}
                      className="absolute right-1 rounded-full bg-surface px-2 py-0.5 font-mono text-[10px] text-neutral opacity-0 outline-none group-hover/row:opacity-100 hover:text-ink focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-focus"
                    >
                      make default
                    </button>
                  )}
                </div>
              ))}
              {!!info?.outside.length && (
                <>
                  <div className="mx-2 my-1.5 h-px bg-rule/70" />
                  <p className="px-2 pt-0.5 pb-1.5 font-mono text-[10px] tracking-wide text-neutral uppercase">Open the folder in</p>
                  {info.outside.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => void outside(o.id)}
                      className="flex h-8 w-full items-center gap-2.5 rounded-[calc(var(--radius)-4px)] px-2 text-left text-[0.8125rem] text-ink outline-none hover:bg-paper-2 focus-visible:bg-paper-2"
                    >
                      <ExternalLink className="size-3.5 text-neutral" />
                      {o.name}
                    </button>
                  ))}
                </>
              )}
            </PopoverContent>
          </Popover>

          <div className="ml-auto flex shrink-0 items-center gap-0.5 text-muted-foreground">
            <button
              type="button"
              onClick={() => setMax((m) => !m)}
              aria-label={max ? 'Back to its own height' : 'Fill the screen'}
              title={max ? 'Back to its own height' : 'Fill the screen'}
              className="grid size-7 place-items-center rounded-full hover:bg-paper-2 hover:text-ink"
            >
              {max ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Hide the terminal"
              title="Hide (Ctrl+`). The shells keep running."
              className="grid size-7 place-items-center rounded-full hover:bg-paper-2 hover:text-ink"
            >
              <ChevronDown className="size-4" />
            </button>
          </div>
        </header>

        {/* the well: the theme's code colours, inset like a block of code */}
        <div className="relative mx-2 mb-2 min-h-0 flex-1 overflow-hidden rounded-[calc(var(--radius)-4px)] bg-code-bg">
          {tabs.map((t) => (
            <div
              key={t.key}
              data-terminal-pane=""
              role="tabpanel"
              aria-label={t.shell.name}
              className={cn('mine-terminal absolute inset-0 py-2 pr-1 pl-3', t.key !== active && 'invisible')}
            >
              <div ref={(el) => attach(t.key, el)} className="h-full w-full" />
            </div>
          ))}
        </div>
      </div>
    </section>
  )
})
