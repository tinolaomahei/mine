import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, FilePlus2, Files, Minimize2, Monitor, Moon, Settings as Cog, ShieldCheck, SquarePen, SquareTerminal, Sun } from 'lucide-react'
import type { ThemePref } from '@shared/ipc'
import { keysFor } from '@/lib/shortcuts'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const THEMES: Record<ThemePref, { next: ThemePref; label: string; Icon: typeof Sun }> = {
  system: { next: 'light', label: 'Theme follows your system', Icon: Monitor },
  light: { next: 'dark', label: 'Light theme', Icon: Sun },
  dark: { next: 'system', label: 'Dark theme', Icon: Moon },
}

const MIN_ROOM = 160
const MAX_ROOM = 480
const GAP = 24

type Ref<T> = { current: T | null }

/** How wide the middle can be and still sit at the window's centre without touching either side. */
function useRoom(bar: Ref<HTMLElement>, left: Ref<HTMLElement>, right: Ref<HTMLElement>) {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const els = [bar.current, left.current, right.current]
    if (els.some((e) => !e)) return
    const [b, l, r] = els as HTMLElement[]
    const measure = () => {
      const width = b.clientWidth
      const side = Math.max(l.getBoundingClientRect().right, width - r.getBoundingClientRect().left)
      setRoom(width - 2 * side - 2 * GAP)
    }
    measure()
    const watch = new ResizeObserver(measure)
    els.forEach((e) => watch.observe(e as HTMLElement))
    return () => watch.disconnect()
  }, [bar, left, right])
  return room
}


function NavButtons({ canBack, canForward, onBack, onForward }: { canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void }) {
  return (
    <div className="-mr-1 ml-1 flex shrink-0 items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" onClick={onBack} disabled={!canBack} aria-label="Back" className="rounded-full">
            <ChevronLeft />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Back ({keysFor('back')})</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" onClick={onForward} disabled={!canForward} aria-label="Forward" className="rounded-full">
            <ChevronRight />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Forward ({keysFor('forward')})</TooltipContent>
      </Tooltip>
    </div>
  )
}

export function TitleBar({
  canReset,
  theme,
  onTheme,
  onSettings,
  settingsOpen,
  updateWaiting,
  onReset,
  history,
  screens,
  setup,
  approvals,
  onMinimise,
  onStopAllowAll,
  folder,
  nav,
  onNewFile,
  onFiles,
  filesOpen,
  onTerminal,
  terminalOpen,
}: {
  canReset: boolean
  theme: ThemePref
  onTheme: (t: ThemePref) => void
  /** Opens settings; missing before mine is set up. */
  onSettings?: () => void
  settingsOpen?: boolean
  /** A new version is ready to install or download. */
  updateWaiting?: boolean
  onReset: () => void
  /** The past-conversations button. */
  history?: ReactNode
  /** The way to screens and the widget marketplace. */
  screens?: ReactNode
  /** How much of connecting the person's tools is left. */
  setup?: ReactNode
  /** Everything waiting on the person's OK; renders nothing when there's none. */
  approvals?: ReactNode
  /** Shown when the conversation is full screen and a screen could show instead. */
  onMinimise?: () => void
  /** Set while agents may do anything in this folder without asking; turns it off. */
  onStopAllowAll?: () => void
  /** The working folder, centred like an address bar. */
  folder?: ReactNode
  /** Back and forward through where the person's been. */
  nav?: { canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void }
  /** Starts a new file in the working folder. */
  onNewFile?: () => void
  /** Shows or hides the working folder's files. */
  onFiles?: () => void
  filesOpen?: boolean
  /** Shows or hides the terminal drawer. */
  onTerminal?: () => void
  terminalOpen?: boolean
}) {
  const t = THEMES[theme]
  const bar = useRef<HTMLElement>(null)
  const left = useRef<HTMLDivElement>(null)
  const right = useRef<HTMLDivElement>(null)
  const room = useRoom(bar, left, right)

  return (
    <header ref={bar} className="titlebar relative flex shrink-0 items-center gap-3 border-b border-rule/70">
      <div ref={left} className="flex shrink-0 items-center gap-3">
        <span className="wordmark" role="img" aria-label="mine">
          m
        </span>

        {nav && <NavButtons {...nav} />}

        {screens && <div className="ml-3 flex shrink-0 items-center">{screens}</div>}
        {setup && <div className="-ml-1.5 flex shrink-0 items-center">{setup}</div>}
        {approvals && <div className="-ml-1.5 flex shrink-0 items-center empty:hidden">{approvals}</div>}

        {onStopAllowAll && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                onClick={onStopAllowAll}
                aria-label="Agents can do anything in this folder without asking. Click to make them ask again."
                className="h-8 shrink-0 rounded-full border border-bloom-deep/40 bg-bloom-wash px-2.5 font-mono text-[11px] font-normal text-ink hover:bg-bloom/30"
              >
                <ShieldCheck className="text-bloom-deep" />
                allowing all
              </Button>
            </TooltipTrigger>
            <TooltipContent>Agents don’t ask before anything in this folder. Click to make them ask again.</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="flex-1" />

      {folder && room >= MIN_ROOM && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: Math.min(room, MAX_ROOM) }}>
          {folder}
        </div>
      )}

      <div ref={right} className="flex shrink-0 items-center gap-3">
        {onNewFile && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={onNewFile} aria-label="New file" className="rounded-full">
                <FilePlus2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New file ({keysFor('new-file')})</TooltipContent>
          </Tooltip>
        )}

        {onFiles && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onFiles}
                aria-label={filesOpen ? 'Hide your files' : 'Show your files'}
                aria-pressed={filesOpen}
                className={filesOpen ? 'rounded-full bg-paper-2 text-bloom-deep' : 'rounded-full'}
              >
                <Files />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{`${filesOpen ? 'Hide your files' : 'Your files'} (${keysFor('explorer')}). ${keysFor('go-to-file')} goes to one by name.`}</TooltipContent>
          </Tooltip>
        )}

        {onTerminal && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onTerminal}
                aria-label={terminalOpen ? 'Hide the terminal' : 'Open a terminal'}
                aria-pressed={terminalOpen}
                className={terminalOpen ? 'rounded-full bg-paper-2 text-bloom-deep' : 'rounded-full'}
              >
                <SquareTerminal />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{`${terminalOpen ? 'Hide the terminal' : 'Terminal'} (${keysFor('terminal')})`}</TooltipContent>
          </Tooltip>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onTheme(t.next)}
              aria-label={`${t.label}. Switch to ${THEMES[t.next].label.toLowerCase()}`}
              className="rounded-full"
            >
              <t.Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t.label}. Click for {t.next === 'system' ? 'system' : t.next}.
          </TooltipContent>
        </Tooltip>

        {history}

        {onSettings && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onSettings}
                aria-label={updateWaiting ? 'Settings. A new version of mine is ready.' : 'Settings'}
                aria-pressed={settingsOpen}
                className={settingsOpen ? 'relative rounded-full bg-paper-2' : 'relative rounded-full'}
              >
                <Cog />
                {updateWaiting && <span aria-hidden="true" className="absolute top-1 right-1 size-2 rounded-full bg-bloom-deep ring-2 ring-paper" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{`${updateWaiting ? 'A new version is ready. ' : ''}Settings (${keysFor('settings')})`}</TooltipContent>
          </Tooltip>
        )}

        {onMinimise && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={onMinimise} aria-label="Minimise the conversation and show the screen" className="rounded-full">
                <Minimize2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Show the screen ({keysFor('toggle-conversation')})</TooltipContent>
          </Tooltip>
        )}

        {canReset && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={onReset} aria-label="New conversation" className="rounded-full">
                <SquarePen />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New conversation ({keysFor('new-conversation')})</TooltipContent>
          </Tooltip>
        )}
      </div>
    </header>
  )
}
