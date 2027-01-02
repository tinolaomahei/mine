import { useState, type FormEvent, type ReactNode } from 'react'
import { Check, Hash, LayoutDashboard, SlidersHorizontal } from 'lucide-react'
import { Dialog } from 'radix-ui'
import type { HarnessId, HarnessInfo } from '@shared/ipc'
import { channelName, HUES, LIMITS, type Channel, type TeamAgent } from '@shared/team'
import type { AgentFields, ChannelFields } from '@/lib/useTeam'
import { cn } from '@/lib/utils'
import type { MenuGroup, ScreenKind } from '@shared/widgets'
import { Avatar } from './Avatar'
import { IconPicker } from './ScreenSwitcher'

// Making and changing an agent, a channel or a workspace. Both are only data: nothing runs
// until the person says something to them.

const field = 'w-full rounded-xl border border-rule bg-paper px-3 text-[0.9375rem] outline-none select-text placeholder:text-neutral focus:border-bloom-deep'
const quiet = 'h-9 rounded-full border border-rule px-4 text-sm font-semibold transition-colors hover:bg-paper-2'
const solid = 'h-9 rounded-full bg-solid px-4 text-sm font-semibold text-on-solid transition-colors hover:bg-solid-hover disabled:opacity-50'

function Shell({ title, about, onClose, onSubmit, children, footer }: { title: string; about: string; onClose: () => void; onSubmit: () => void; children: ReactNode; footer: ReactNode }) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink/25 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-[81] flex max-h-[calc(100vh-4rem)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-rule bg-surface shadow-[0_24px_60px_-20px_rgb(0_0_0/0.35)] outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e: FormEvent) => {
              e.preventDefault()
              onSubmit()
            }}
          >
            <div className="px-5 pt-5">
              <Dialog.Title className="font-display text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{title}</Dialog.Title>
              <Dialog.Description className="mt-1 font-serif text-[0.9375rem] leading-snug text-muted-foreground">{about}</Dialog.Description>
            </div>
            <div className="scroll-soft flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">{children}</div>
            <div className="flex shrink-0 items-center gap-2 border-t border-rule/70 px-5 py-3.5">{footer}</div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Labelled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[0.8125rem] font-semibold">
        {label}
        {hint && <span className="ml-1.5 font-normal text-neutral">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

/** Somewhere to start from, to change as the person likes. */
const STARTS: { name: string; role: string; instructions: string }[] = [
  { name: 'Builder', role: 'Writes the code', instructions: 'You build what’s asked. Read the code around a change before making it, match its style, and keep the change as small as it can be. Say what you changed in a few lines.' },
  { name: 'Reviewer', role: 'Finds what’s wrong', instructions: 'You review work, you don’t do it. Look for real bugs, missed cases and needless complexity. List what matters most first, each with where it is and why it’s a problem. If it’s fine, say so in a line. Don’t edit files.' },
  { name: 'Researcher', role: 'Finds things out', instructions: 'You look into questions and come back with an answer, the evidence for it, and how sure you are. Link your sources. Say plainly when you couldn’t find something.' },
  { name: 'Writer', role: 'Drafts and edits words', instructions: 'You write and edit. Plain words, short sentences, nothing that sounds like marketing. Keep the person’s own voice, and give one good version rather than several.' },
  { name: 'Planner', role: 'Turns ideas into steps', instructions: 'You turn a rough idea into a short, ordered list of steps with the risky ones called out. Ask at most one question, and only if the answer would change the plan. Don’t do the work yourself.' },
]

export function AgentDialog({
  agent,
  workspace,
  harnesses,
  current,
  onSave,
  onDelete,
  onClose,
}: {
  /** The one being changed; missing for a new one. */
  agent?: TeamAgent
  workspace: { id: string; name: string }
  /** The agent CLIs on this computer. */
  harnesses: HarnessInfo[]
  /** The one mine is using. */
  current: string
  onSave: (fields: AgentFields & { name: string }) => void
  onDelete?: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(agent?.name ?? '')
  const [role, setRole] = useState(agent?.role ?? '')
  const [instructions, setInstructions] = useState(agent?.instructions ?? '')
  const [harness, setHarness] = useState<string>(agent?.harness ?? '')
  const [hue, setHue] = useState<number>(agent?.hue ?? HUES[Math.floor(Math.random() * HUES.length)])
  const [everywhere, setEverywhere] = useState(!!agent && !agent.workspace)
  const save = () => {
    if (!name.trim()) return
    onSave({
      name,
      role,
      instructions,
      harness: (harness || undefined) as HarnessId | undefined,
      hue,
      workspace: everywhere ? undefined : (agent?.workspace ?? workspace.id),
    })
  }
  return (
    <Shell
      title={agent ? `Edit ${agent.name}` : 'New agent'}
      about={agent ? 'Changes count from your next message to them.' : 'Someone to message, or to bring into a channel with an @. They live on this computer.'}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          {onDelete && (
            <button type="button" onClick={onDelete} className="h-9 rounded-full px-3 text-sm font-semibold text-signal transition-colors hover:bg-signal/10">
              Delete
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className={quiet}>
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()} className={solid}>
            {agent ? 'Save' : 'Create agent'}
          </button>
        </>
      }
    >
      {!agent && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono text-[10.5px] text-neutral uppercase">Start from</span>
          {STARTS.map((s) => (
            <button
              key={s.name}
              type="button"
              onClick={() => {
                setName(s.name)
                setRole(s.role)
                setInstructions(s.instructions)
              }}
              className="h-7 rounded-full border border-rule px-2.5 text-[0.8125rem] font-medium transition-colors hover:border-neutral hover:bg-paper-2"
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-3">
        <Avatar id={agent?.id ?? 'new'} name={name || '?'} hue={hue} className="size-14 text-[1.125rem]" />
        <div className="min-w-0 flex-1">
          <Labelled label="Name">
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.name} placeholder="Nova" className={cn(field, 'h-10')} />
          </Labelled>
        </div>
      </div>
      <div role="radiogroup" aria-label="Colour" className="flex gap-2">
        {HUES.map((h) => (
          <button
            key={h}
            type="button"
            role="radio"
            aria-checked={h === hue}
            aria-label={`Colour ${HUES.indexOf(h) + 1}`}
            onClick={() => setHue(h)}
            className="grid size-7 place-items-center rounded-full"
            style={{ background: `oklch(0.8 0.11 ${h})`, color: `oklch(0.28 0.07 ${h})` }}
          >
            {h === hue && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <Labelled label="Role" hint="a few words">
        <input value={role} onChange={(e) => setRole(e.target.value)} maxLength={LIMITS.role} placeholder="Reviews pull requests" className={cn(field, 'h-10')} />
      </Labelled>
      <Labelled label="How they work">
        <textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          maxLength={LIMITS.instructions}
          rows={6}
          placeholder="What they’re for, how they should go about it, and how they should talk to you."
          className={cn(field, 'min-h-28 resize-y py-2.5 leading-snug')}
        />
      </Labelled>
      <Labelled label="Runs on">
        <select value={harness} onChange={(e) => setHarness(e.target.value)} className={cn(field, 'h-10')}>
          <option value="">Whatever mine is using (now {current})</option>
          {harnesses.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
          {/* kept, even where it isn't installed right now */}
          {harness && !harnesses.some((h) => h.id === harness) && <option value={harness}>{harness} (not installed)</option>}
        </select>
      </Labelled>
      <label className="flex cursor-pointer items-center gap-2.5 text-[0.9375rem]">
        <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} className="size-4 accent-[var(--bloom-deep)]" />
        In every workspace, not just {workspace.name}
      </label>
    </Shell>
  )
}

const KINDS = [
  { kind: 'talk', name: 'Conversation', about: 'Opens on what’s been said', Icon: Hash },
  { kind: 'board', name: 'Screen', about: 'Opens on a board of widgets, with the conversation beside it', Icon: LayoutDashboard },
] as const

export function ChannelDialog({
  channel,
  kind: was,
  agents,
  onSave,
  onDelete,
  onSettings,
  onClose,
}: {
  channel?: Channel
  /** What it opens as. Missing for one that can only be a conversation. */
  kind?: ScreenKind
  /** The agents in this workspace. */
  agents: TeamAgent[]
  onSave: (fields: ChannelFields & { name: string }, kind: ScreenKind) => void
  onDelete?: () => void
  /** Its folder, theme and connections, for a channel with a board of its own. */
  onSettings?: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(channel?.name ?? '')
  const [kind, setKind] = useState<ScreenKind>(was ?? 'talk')
  const [topic, setTopic] = useState(channel?.topic ?? '')
  const [inIt, setInIt] = useState<string[]>(channel?.agents.filter((id) => agents.some((a) => a.id === id)) ?? [])
  // one from before channels had boards keeps the plain kind of name
  const good = channel && !channel.main ? channelName(name) : name.trim()
  const lead = agents.find((a) => a.id === inIt[0])
  return (
    <Shell
      title={channel ? `Edit #${channel.name}` : 'New channel'}
      about={channel ? 'One place for one thing, with the agents you put in it.' : 'One place for one thing. It starts with the folder, theme and tools of the channel you’re in.'}
      onClose={onClose}
      onSubmit={() => good && onSave({ name: good, topic, agents: inIt }, kind)}
      footer={
        <>
          {onDelete && (
            <button type="button" onClick={onDelete} className="h-9 rounded-full px-3 text-sm font-semibold text-signal transition-colors hover:bg-signal/10">
              Delete
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className={quiet}>
            Cancel
          </button>
          <button type="submit" disabled={!good} className={solid}>
            {channel ? 'Save' : 'Create channel'}
          </button>
        </>
      }
    >
      <Labelled label="Name" hint={good && good !== name.trim() ? `#${good}` : undefined}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.name} placeholder="releases" className={cn(field, 'h-10')} />
      </Labelled>
      {was && (
        <div className="flex flex-col gap-1.5">
          <div role="radiogroup" aria-label="What kind of channel" className="grid grid-cols-2 gap-2">
            {KINDS.map(({ kind: k, name: label, about, Icon }) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={cn('flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors', kind === k ? 'border-bloom-deep bg-bloom-wash' : 'border-rule hover:bg-paper-2')}
              >
                <span className="flex items-center gap-2 text-[0.9375rem] font-semibold">
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </span>
                <span className="text-[0.8125rem] leading-snug text-muted-foreground">{about}</span>
              </button>
            ))}
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">You can switch any time. It keeps its widgets and its conversation either way.</p>
        </div>
      )}
      <Labelled label="Topic" hint="optional">
        <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={LIMITS.topic} placeholder="What this channel is for" className={cn(field, 'h-10')} />
      </Labelled>
      <div className="flex flex-col gap-1.5">
        <span className="text-[0.8125rem] font-semibold">Agents</span>
        {agents.length ? (
          <ul className="flex flex-col">
            {agents.map((a) => {
              const on = inIt.includes(a.id)
              return (
                <li key={a.id}>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-paper-2">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => setInIt((l) => (on ? l.filter((x) => x !== a.id) : [...l, a.id]))}
                      className="size-4 accent-[var(--bloom-deep)]"
                    />
                    <Avatar id={a.id} name={a.name} hue={a.hue} className="size-7 text-[0.6875rem]" />
                    <span className="min-w-0 flex-1 truncate text-[0.9375rem]">
                      {a.name}
                      {a.role && <span className="ml-2 text-[0.8125rem] text-muted-foreground">{a.role}</span>}
                    </span>
                    {inIt[0] === a.id && <span className="shrink-0 font-mono text-[10px] text-neutral uppercase">answers first</span>}
                  </label>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-[0.875rem] text-muted-foreground">You haven’t made any agents for this workspace yet. mine answers here until you do.</p>
        )}
        {agents.length > 0 && (
          <p className="text-[0.8125rem] leading-snug text-muted-foreground">
            {lead ? `${lead.name} answers unless you @mention someone else.` : 'With nobody picked, mine answers unless you @mention someone.'}
          </p>
        )}
      </div>
      {onSettings && (
        <button type="button" onClick={onSettings} className="flex h-9 items-center gap-2 self-start rounded-full border border-rule px-4 text-sm font-semibold transition-colors hover:bg-paper-2">
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          Folder, theme and tools
        </button>
      )}
    </Shell>
  )
}

/** A workspace, or a group of channels inside one: both are a name and an icon around some channels. */
export function WorkspaceDialog({
  group,
  onSave,
  onDelete,
  onClose,
}: {
  /** The one being changed; missing for a new workspace. */
  group?: MenuGroup
  onSave: (name: string, icon: string | null) => void
  /** Delete it with everything in it. Missing for a group inside a workspace. */
  onDelete?: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(group?.name ?? '')
  const [icon, setIcon] = useState<string | null>(group?.icon ?? null)
  return (
    <Shell
      title={group ? `Edit ${group.name}` : 'New workspace'}
      about={group ? 'Its name and the icon it goes by.' : 'One part of your work, with its own channels and agents. It starts with one channel.'}
      onClose={onClose}
      onSubmit={() => name.trim() && onSave(name.trim(), icon)}
      footer={
        <>
          {onDelete && (
            <button type="button" onClick={onDelete} className="h-9 rounded-full px-3 text-sm font-semibold text-signal transition-colors hover:bg-signal/10">
              Delete
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className={quiet}>
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()} className={solid}>
            {group ? 'Save' : 'Create workspace'}
          </button>
        </>
      }
    >
      <Labelled label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Music" className={cn(field, 'h-10')} />
      </Labelled>
      <div className="flex flex-col gap-1.5">
        <span className="text-[0.8125rem] font-semibold">
          Icon<span className="ml-1.5 font-normal text-neutral">optional</span>
        </span>
        <IconPicker value={icon ?? undefined} kind="group" onPick={setIcon} />
      </div>
    </Shell>
  )
}
