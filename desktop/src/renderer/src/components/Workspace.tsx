import { Fragment, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  CopyPlus,
  Hash,
  Folder,
  FolderOpen,
  History,
  LayoutDashboard,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plug,
  Plus,
  Share2,
  SlidersHorizontal,
  Square,
  SquarePen,
  Store,
  UserPlus,
  Files,
} from 'lucide-react'
import { MINE_AGENT, type Channel, type TeamAgent } from '@shared/team'
import { screenOrder, type Space } from '@shared/menu'
import { kindOf, type MenuGroup, type MenuNode, type Screen } from '@shared/widgets'
import type { TalkPlace } from '@/lib/useTeam'
import { iconFor } from '@/lib/menuIcons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { Avatar } from './Avatar'
import { ACTIVITY_LABEL, ActivityDot, type Activity } from './Conversations'

// How the person gets around mine: workspaces down the far left, and beside
// them what's in the one they're in: its channels, its agents and its chats. A
// workspace is a group of screens, and each screen is a channel with a board of
// its own; a group inside it folds. Everything here is a command too (App.tsx).

const ICON = 'grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-paper-3 hover:text-ink'

const initials = (name: string) => {
  const words = name.trim().split(/[\s-]+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  return (words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...(words[0] ?? '?')].slice(0, 2).join('')).toUpperCase()
}

/** Every workspace, one click away, in the person's own order. */
export function WorkspaceRail({
  spaces,
  current,
  activity,
  keys,
  onOpen,
  onNew,
  all,
}: {
  spaces: Space[]
  current: string | null
  /** What's going on in a workspace's conversations. */
  activity: (workspace: Space) => Activity
  /** The shortcut for the nth workspace, if it has one. */
  keys: (n: number) => string | null
  onOpen: (id: string) => void
  onNew: () => void
  /** The full list, to name, order and group them. */
  all: ReactNode
}) {
  return (
    <nav aria-label="Workspaces" className="flex w-[3.75rem] shrink-0 flex-col items-center border-r border-rule/70 bg-paper-2">
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto py-3 [scrollbar-width:none]">
        {spaces.map((w, i) => {
          const here = w.id === current
          const act = activity(w)
          const Icon = w.icon ? iconFor(w.icon, w.group ? 'group' : 'screen') : null
          const key = keys(i + 1)
          return (
            <div key={w.id} className="group relative flex w-full shrink-0 justify-center">
              <span
                aria-hidden="true"
                className={cn('absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-ink transition-[height] duration-150', here ? 'h-7' : 'h-0 group-hover:h-3')}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => onOpen(w.id)}
                    aria-current={here ? 'page' : undefined}
                    aria-label={[w.name, ACTIVITY_LABEL[act]].filter(Boolean).join(', ')}
                    className={cn(
                      'grid size-10 place-items-center rounded-xl text-[0.8125rem] font-bold tracking-[-0.01em] transition-colors',
                      here ? 'bg-solid text-on-solid' : 'bg-paper-3 text-muted-foreground hover:text-ink',
                    )}
                  >
                    {Icon ? <Icon className="size-[1.125rem]" /> : initials(w.name)}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">{[w.name, key && ` (${key})`].filter(Boolean).join('')}</TooltipContent>
              </Tooltip>
              {act !== 'idle' && <ActivityDot activity={act} className="absolute -top-0.5 right-2" />}
            </div>
          )
        })}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={onNew}
              aria-label="New workspace"
              className="grid size-10 shrink-0 place-items-center rounded-xl border border-dashed border-neutral/60 text-muted-foreground transition-colors hover:border-ink hover:text-ink"
            >
              <Plus className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">New workspace</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex shrink-0 flex-col items-center py-2.5">{all}</div>
    </nav>
  )
}

/** One row of the sidebar. Its own buttons come up over its end on hover. */
function Row({
  icon,
  label,
  note,
  here,
  near,
  depth = 0,
  open,
  activity = 'idle',
  onClick,
  actions,
  onStop,
}: {
  icon: ReactNode
  label: string
  note?: ReactNode
  here?: boolean
  /** It's where they are, but something else of its is open: its board, or a chat. */
  near?: boolean
  /** How far in it sits. */
  depth?: number
  /** Whether what's in it shows, for a group. */
  open?: boolean
  activity?: Activity
  onClick: () => void
  actions?: ReactNode
  /** Set while something's running there. */
  onStop?: () => void
}) {
  const news = activity === 'done' || activity === 'failed' || activity === 'needs-you'
  return (
    <li className="group relative">
      <button
        type="button"
        aria-current={here ? 'page' : undefined}
        aria-expanded={open}
        aria-label={[label, ACTIVITY_LABEL[activity]].filter(Boolean).join(', ')}
        onClick={onClick}
        style={depth ? { paddingLeft: 8 + depth * 16 } : undefined}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-lg pr-2 pl-2 text-left text-[0.9375rem] transition-colors duration-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
          here ? 'bg-solid text-on-solid' : 'text-muted-foreground hover:bg-paper-3 hover:text-ink',
          near && !here && 'bg-paper-3 text-ink',
          news && !here && 'font-semibold text-ink',
        )}
      >
        <span className="grid size-5 shrink-0 place-items-center [&_svg]:size-4">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className={cn('flex shrink-0 items-center gap-1.5', (actions || onStop) && 'group-focus-within:invisible group-hover:invisible')}>
          {note}
          {activity !== 'idle' && <ActivityDot activity={activity} />}
        </span>
      </button>
      {(actions || onStop) && (
        <span
          className={cn(
            'absolute top-1/2 right-0.5 flex -translate-y-1/2 items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100',
            here && '[&_button]:text-on-solid [&_button]:hover:text-ink',
          )}
        >
          {onStop && (
            <button type="button" onClick={onStop} aria-label={`Stop the agent in ${label}`} title="Stop" className={ICON}>
              <Square className="size-3" fill="currentColor" />
            </button>
          )}
          {actions}
        </span>
      )}
    </li>
  )
}

function Section({ title, add, onAdd, children }: { title: string; add: string; onAdd: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section aria-label={title} className="mt-4">
      <div className="flex h-7 items-center pr-0.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-lg px-2 text-left text-[0.8125rem] font-semibold text-muted-foreground hover:text-ink"
        >
          <ChevronDown className={cn('size-3.5 transition-transform duration-150', !open && '-rotate-90')} aria-hidden="true" />
          {title}
        </button>
        <button type="button" onClick={onAdd} aria-label={add} title={add} className={ICON}>
          <Plus className="size-4" />
        </button>
      </div>
      {open && <ul>{children}</ul>}
    </section>
  )
}

export type ChatRow = { id: string; title: string; pinned?: boolean; empty?: boolean }

export function WorkspaceSidebar({
  workspace,
  here,
  screens,
  view,
  current,
  channelsOf,
  agents,
  dmOf,
  chats,
  activity,
  activityOn,
  drafts,
  toolsLeft,
  onKind,
  onTools,
  onMarket,
  onUploads,
  onPast,
  onChannel,
  onScreen,
  onScreenBoard,
  onScreenTalk,
  onEditScreen,
  onGroup,
  onFold,
  onEditGroup,
  onEditSpace,
  onNewChannel,
  onEditChannel,
  onAgent,
  onNewAgent,
  onEditAgent,
  onChat,
  onNewChat,
  onStop,
  onHide,
  onSettings,
  onDuplicate,
  onShare,
  menu,
}: {
  workspace: Space
  /** The screen they're on: the channel whose board, folder and tools are in use. */
  here: Screen
  screens: Screen[]
  /** What fills the middle of the window. */
  view: 'talk' | 'board' | 'tools' | 'market' | 'uploads' | 'other'
  /** The conversation that's open. */
  current: string
  /** The channels on a screen: its own, and any made there before screens were channels. */
  channelsOf: (screen: string) => Channel[]
  agents: TeamAgent[]
  /** The direct messages with an agent here, if there have been any. */
  dmOf: (agent: string) => string | undefined
  chats: ChatRow[]
  activity: (conversation: string) => Activity
  /** What's going on anywhere on these screens. */
  activityOn: (screens: string[]) => Activity
  drafts: ReadonlySet<string>
  /** How many things there are to set up. */
  toolsLeft: number
  /** Turn the channel they're in from a board into a conversation, or back. */
  onKind: () => void
  onTools: () => void
  onMarket: () => void
  /** The files from their messages. */
  onUploads: () => void
  onPast: () => void
  onChannel: (c: Channel) => void
  /** Go to a screen as the kind of channel it is. */
  onScreen: (screen: string) => void
  /** Straight to its board, or its conversation, whichever kind it is. */
  onScreenBoard: (screen: string) => void
  onScreenTalk: (screen: string) => void
  onEditScreen: (s: Screen) => void
  /** Go into a group of channels, or fold it if they're in it. */
  onGroup: (g: MenuGroup) => void
  onFold: (g: MenuGroup) => void
  onEditGroup: (g: MenuGroup) => void
  /** Name the workspace, or delete it. */
  onEditSpace: () => void
  onNewChannel: () => void
  onEditChannel: (c: Channel) => void
  onAgent: (a: TeamAgent) => void
  onNewAgent: () => void
  onEditAgent: (a: TeamAgent) => void
  onChat: (id: string) => void
  onNewChat: () => void
  onStop: (conversation: string) => void
  onHide: () => void
  onSettings: () => void
  onDuplicate: () => void
  onShare?: () => void
  /** The "…" for a chat. */
  menu: (c: ChatRow) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  const item = 'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[0.9375rem] hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none [&_svg]:size-4 [&_svg]:text-neutral'
  const talking = (id: string | undefined) => view === 'talk' && !!id && id === current
  const draft = (id: string | undefined) => (id && id !== current && drafts.has(id) ? <Pencil className="size-3" aria-label="Draft" /> : undefined)
  const stop = (id: string | undefined) => {
    const a = id ? activity(id) : 'idle'
    return id && (a === 'working' || a === 'needs-you') ? () => onStop(id) : undefined
  }
  const rows = (nodes: MenuNode[], depth: number): ReactNode =>
    nodes.map((n) => {
      if (n.kind === 'group') {
        const open = n.open !== false
        const inside = screenOrder(n.items)
        const Icon = n.icon ? iconFor(n.icon, 'group') : open ? FolderOpen : Folder
        return (
          <Fragment key={n.id}>
            <Row
              icon={<Icon />}
              label={n.name}
              depth={depth}
              open={open}
              near={!open && view !== 'other' && inside.includes(here.id)}
              activity={open ? 'idle' : activityOn(inside)}
              note={<ChevronDown className={cn('size-3.5 opacity-70 transition-transform duration-150', !open && '-rotate-90')} aria-hidden="true" />}
              onClick={() => onGroup(n)}
              actions={
                <>
                  <button type="button" onClick={() => onEditGroup(n)} aria-label={`Edit ${n.name}`} title="Edit" className={ICON}>
                    <Pencil className="size-3.5" />
                  </button>
                  <button type="button" onClick={() => onFold(n)} aria-label={`${open ? 'Fold' : 'Unfold'} ${n.name}`} title={open ? 'Fold' : 'Unfold'} className={ICON}>
                    <ChevronDown className={cn('size-3.5', !open && '-rotate-90')} />
                  </button>
                </>
              }
            />
            {open && rows(n.items, depth + 1)}
          </Fragment>
        )
      }
      const s = screens.find((x) => x.id === n.id)
      if (!s) return null
      const on = channelsOf(s.id)
      const main = on.find((c) => c.main)?.conversation
      const board = kindOf(s) === 'board'
      const Icon = s.icon ? iconFor(s.icon, 'screen') : board ? LayoutDashboard : Hash
      return (
        <Fragment key={s.id}>
          <Row
            icon={<Icon />}
            label={s.name}
            depth={depth}
            here={talking(main) || (view === 'board' && s.id === here.id)}
            near={s.id === here.id && view === 'talk'}
            activity={main ? activity(main) : 'idle'}
            note={draft(main)}
            onClick={() => onScreen(s.id)}
            onStop={stop(main)}
            actions={
              <>
                {board ? (
                  <button type="button" onClick={() => onScreenTalk(s.id)} aria-label={`The conversation in ${s.name}`} title="Just the conversation" className={ICON}>
                    <MessageSquare className="size-3.5" />
                  </button>
                ) : (
                  s.items.length > 0 && (
                    <button type="button" onClick={() => onScreenBoard(s.id)} aria-label={`The board of ${s.name}`} title="Its board" className={ICON}>
                      <LayoutDashboard className="size-3.5" />
                    </button>
                  )
                )}
                <button type="button" onClick={() => onEditScreen(s)} aria-label={`Edit #${s.name}`} title="Edit" className={ICON}>
                  <Pencil className="size-3.5" />
                </button>
              </>
            }
          />
          {on
            .filter((c) => !c.main)
            .map((c) => (
              <Row
                key={c.id}
                icon={<Hash />}
                label={c.name}
                depth={depth + 1}
                here={talking(c.conversation)}
                activity={activity(c.conversation)}
                note={draft(c.conversation)}
                onClick={() => onChannel(c)}
                onStop={stop(c.conversation)}
                actions={
                  <button type="button" onClick={() => onEditChannel(c)} aria-label={`Edit #${c.name}`} title="Edit" className={ICON}>
                    <Pencil className="size-3.5" />
                  </button>
                }
              />
            ))}
        </Fragment>
      )
    })
  return (
    <nav aria-label={workspace.name} className="flex w-[15.5rem] shrink-0 flex-col border-r border-rule/70 bg-paper-2/50">
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-rule/70 pr-1.5 pl-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg px-2 text-left font-display text-[1.0625rem] font-semibold tracking-[-0.02em] hover:bg-paper-3 data-[state=open]:bg-paper-3"
            >
              <span className="truncate">{workspace.name}</span>
              <ChevronDown className="size-3.5 shrink-0 text-neutral" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 rounded-xl border-rule bg-surface p-1 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
            <button type="button" onClick={pick(onEditSpace)} className={item}>
              <Pencil />
              {workspace.group ? 'Edit workspace' : 'Edit channel'}
            </button>
            <button type="button" onClick={pick(onNewChannel)} className={item}>
              <Hash />
              New channel
            </button>
            <button type="button" onClick={pick(onNewAgent)} className={item}>
              <UserPlus />
              New agent
            </button>
            <div className="my-1 h-px bg-rule/70" />
            <p className="truncate px-2.5 pt-1 pb-0.5 font-mono text-[10px] text-neutral">#{here.name}</p>
            <button type="button" onClick={pick(onSettings)} className={item}>
              <SlidersHorizontal />
              Folder, theme and tools
            </button>
            <button type="button" onClick={pick(onKind)} className={item}>
              {kindOf(here) === 'board' ? <MessageSquare /> : <LayoutDashboard />}
              {kindOf(here) === 'board' ? 'Make it a conversation' : 'Make it a board'}
            </button>
            <button type="button" onClick={pick(onDuplicate)} className={item}>
              <CopyPlus />
              Duplicate channel
            </button>
            {onShare && (
              <button type="button" onClick={pick(onShare)} className={item}>
                <Share2 />
                Share its board
              </button>
            )}
          </PopoverContent>
        </Popover>
        <button type="button" onClick={onNewChat} aria-label="New chat" title="New chat" className={ICON}>
          <SquarePen className="size-4" />
        </button>
        <button type="button" onClick={onHide} aria-label="Hide the sidebar" title="Hide the sidebar" className={ICON}>
          <PanelLeftClose className="size-4" />
        </button>
      </div>

      <div className="scroll-soft min-h-0 flex-1 overflow-y-auto px-2 pt-2.5 pb-4">
        <ul>
          <Row
            icon={<Plug />}
            label="Tools"
            here={view === 'tools'}
            onClick={onTools}
            note={toolsLeft ? <span className="rounded-full bg-bloom px-1.5 font-mono text-[10.5px] leading-4 font-semibold text-on-bloom">{toolsLeft}</span> : undefined}
          />
          <Row icon={<Store />} label="Marketplace" here={view === 'market'} onClick={onMarket} />
          <Row icon={<Files />} label="Files" here={view === 'uploads'} onClick={onUploads} />
        </ul>

        <Section title="Channels" add="New channel" onAdd={onNewChannel}>
          {rows(workspace.nodes, 0)}
        </Section>

        <Section title="Agents" add="New agent" onAdd={onNewAgent}>
          {[MINE_AGENT, ...agents].map((a) => {
            const id = dmOf(a.id)
            return (
              <Row
                key={a.id}
                icon={<Avatar id={a.id} name={a.name} hue={a.hue} className="size-5 text-[0.5625rem]" />}
                label={a.name}
                here={talking(id)}
                activity={id ? activity(id) : 'idle'}
                note={draft(id)}
                onClick={() => onAgent(a)}
                onStop={stop(id)}
                actions={
                  a.id === MINE_AGENT.id ? undefined : (
                    <button type="button" onClick={() => onEditAgent(a)} aria-label={`Edit ${a.name}`} title="Edit" className={ICON}>
                      <Pencil className="size-3.5" />
                    </button>
                  )
                }
              />
            )
          })}
        </Section>

        <Section title="Chats" add="New chat" onAdd={onNewChat}>
          {chats.map((c) => (
            <Row
              key={c.id}
              icon={c.pinned ? <Pin className="text-bloom-deep" /> : <MessageSquare />}
              label={c.title}
              here={talking(c.id)}
              activity={activity(c.id)}
              note={draft(c.id)}
              onClick={() => onChat(c.id)}
              onStop={stop(c.id)}
              actions={c.empty ? undefined : menu(c)}
            />
          ))}
          <Row icon={<History />} label="All past conversations" onClick={onPast} />
        </Section>
      </div>
    </nav>
  )
}

/** Over the conversation: where it is, who's in it, and the way to the board. */
export function PlaceHeader({
  place,
  title,
  workspace,
  screen,
  members,
  onShowSidebar,
  onEdit,
  hasBoard,
  onBoard,
  menu,
}: {
  place: TalkPlace | null
  /** A chat's own title. */
  title: string
  workspace: string
  /** The channel whose board, folder and tools it works with. */
  screen: string
  /** Who's in the channel. */
  members: TeamAgent[]
  /** Set while the sidebar is hidden. */
  onShowSidebar?: () => void
  /** Change the channel or the agent. */
  onEdit?: () => void
  /** Its channel is a board, or has widgets. Otherwise the button makes it one. */
  hasBoard: boolean
  onBoard: () => void
  menu?: ReactNode
}) {
  const about = place?.channel ? place.channel.topic : place?.agent ? [place.agent.role, `works on #${screen}`].filter(Boolean).join(' · ') : `A chat in #${screen}, ${workspace}`
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rule/70 pr-2.5 pl-4">
      {onShowSidebar && (
        <button type="button" onClick={onShowSidebar} aria-label="Show the sidebar" title="Show the sidebar" className={cn(ICON, '-ml-2')}>
          <PanelLeftOpen className="size-4" />
        </button>
      )}
      {place?.agent && <Avatar id={place.agent.id} name={place.agent.name} hue={place.agent.hue} className="size-6 text-[0.625rem]" />}
      <h1 className="max-w-[60%] min-w-0 shrink-0 truncate font-display text-[1.0625rem] font-semibold tracking-[-0.02em]">{place?.name ?? title}</h1>
      <p className="min-w-0 flex-1 truncate text-[0.875rem] text-muted-foreground">{about}</p>
      {place?.channel && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={members.length ? `In this channel: ${members.map((a) => a.name).join(', ')}. Change who’s here.` : 'Add agents to this channel'}
          title={members.length ? members.map((a) => a.name).join(', ') : 'Add agents'}
          className="flex h-8 shrink-0 items-center rounded-full px-1.5 hover:bg-paper-2"
        >
          {members.slice(0, 4).map((a, i) => (
            <Avatar key={a.id} id={a.id} name={a.name} hue={a.hue} className={cn('size-6 text-[0.625rem] ring-2 ring-paper', i > 0 && '-ml-1.5')} />
          ))}
          {members.length > 4 && <span className="ml-1.5 font-mono text-[10.5px] text-muted-foreground">+{members.length - 4}</span>}
          {!members.length && (
            <span className="flex items-center gap-1.5 px-1 text-[0.8125rem] font-semibold text-muted-foreground">
              <UserPlus className="size-4" aria-hidden="true" />
              Add agents
            </span>
          )}
        </button>
      )}
      {place?.agent && onEdit && (
        <button type="button" onClick={onEdit} aria-label={`Edit ${place.agent.name}`} title={`Edit ${place.agent.name}`} className={ICON}>
          <Pencil className="size-3.5" />
        </button>
      )}
      <button
        type="button"
        onClick={onBoard}
        title={hasBoard ? 'Open the board, with this beside it' : 'Make this channel a board of widgets, with this beside it'}
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-rule px-3 text-[0.8125rem] font-semibold transition-colors hover:bg-paper-2"
      >
        <LayoutDashboard className="size-3.5" aria-hidden="true" />
        {hasBoard ? 'Board' : 'Add a board'}
      </button>
      {menu}
    </header>
  )
}

/** A conversation with nothing in it yet: what it's for, and ways to begin. */
export function PlaceIntro({
  place,
  workspace,
  answers,
  tries,
  onTry,
  onNewAgent,
  onEdit,
}: {
  place: TalkPlace | null
  workspace: string
  /** Who answers here when nobody is mentioned. */
  answers: string
  tries: string[]
  onTry: (text: string) => void
  onNewAgent: () => void
  onEdit?: () => void
}) {
  const button = 'h-9 rounded-full border border-rule bg-surface px-4 text-[0.9375rem] transition-colors hover:border-neutral'
  return (
    <div className="scroll-soft flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mt-auto w-full px-6 pt-10 pb-6">
        {place?.agent ? (
          <Avatar id={place.agent.id} name={place.agent.name} hue={place.agent.hue} className="size-16 text-[1.375rem]" />
        ) : (
          <span className="grid size-16 place-items-center rounded-[28%] bg-paper-2 text-ink" aria-hidden="true">
            {place ? <Hash className="size-7" /> : <MessageSquare className="size-7" />}
          </span>
        )}
        <h2 className="mt-4 font-display text-[1.875rem] leading-tight font-semibold tracking-[-0.03em]">{place?.name ?? 'New chat'}</h2>
        <p className="mt-1.5 max-w-[38rem] font-serif text-[1.0625rem] leading-snug text-muted-foreground">
          {place?.channel
            ? `This is the start of ${place.name} in ${workspace}. ${answers} answers here, and an @ brings in anyone else.`
            : place?.agent
              ? `${place.agent.role ? `${place.agent.role}. ` : ''}This is just you and ${place.agent.name}, in ${workspace}.`
              : `Something one-off in ${workspace}. ${answers} answers, and an @ brings in anyone else.`}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          {tries.map((t) => (
            <button key={t} type="button" onClick={() => onTry(t)} className={button}>
              {t}
            </button>
          ))}
          {place?.channel && (
            <>
              <button type="button" onClick={onNewAgent} className={button}>
                Make an agent
              </button>
              {onEdit && (
                <button type="button" onClick={onEdit} className={button}>
                  Set up this channel
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
