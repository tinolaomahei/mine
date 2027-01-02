import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, Archive, Check, Download, ExternalLink, FolderOpen, Laptop, Loader2, Mic, Monitor, Moon, Plus, RefreshCw, RotateCw, Server, ShieldCheck, Sun, Trash2, X, Zap } from 'lucide-react'
import { VAULT_DEPLOY_URL } from '@shared/vault'
import { useVault } from '@/lib/useVault'
import { SHARE_DEPLOY_URL, SHARE_EVERY, type ShareAuto, type SharedScreen, type ShareEvery } from '@shared/share'
import { useShare } from '@/lib/useShare'
import { grantLabel, type Connection, type ConnectionsState, type GrantsState } from '@shared/connections'
import type { EventsState, RouteInfo } from '@shared/events'
import type { HarnessId, HarnessInfo, KeptFiles, SpeechModel, SpeechStatus, ThemePref, UpdateState } from '@shared/ipc'
import { computerOf, type ComputerInfo, type ComputersState } from '@shared/computers'
import type { Kit, KitMode } from '@shared/kits'
import { ALL, describeRule, sameFolder, type PermissionRule } from '@shared/permissions'
import { ConnectionCard } from '@/components/Connections'
import { PhonePart } from '@/components/Phone'
import { useMobile } from '@/lib/useMobile'
import { entryText, SHORTCUT_GROUPS } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { openCamera, openMicrophone } from '@/lib/camera'
import { levelOf, Recorder, seconds } from '@/lib/recorder'
import { languageName, useSpeechModels } from '@/lib/useSpeechModels'
import { attempt, heardKey, type SpeechWord } from '@shared/speech-tidy'

// Every setting in one place: which agent, where it works, instant commands,
// voice, the look, connected tools, what agents may do without asking.

export const SETTINGS_SECTIONS = {
  agent: 'Agent',
  computers: 'Computers',
  phone: 'Phone',
  instant: 'Instant commands',
  voice: 'Voice',
  clipboard: 'Clipboard',
  microphone: 'Microphone',
  camera: 'Camera',
  appearance: 'Appearance',
  connections: 'Connections',
  secrets: 'Secrets',
  sharing: 'Sharing',
  usage: 'Usage events',
  permissions: 'Permissions',
  approvals: 'Standing approvals',
  backup: 'Export all',
  shortcuts: 'Shortcuts',
  about: 'About',
} as const

export type SettingsSection = keyof typeof SETTINGS_SECTIONS

const btn = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors disabled:opacity-60'
const quiet = cn(btn, 'border border-rule hover:bg-paper-2')
const solid = cn(btn, 'bg-solid text-on-solid hover:bg-solid-hover')

const WAYS: Record<Connection['way']['kind'], { title: string; about: string }> = {
  mcp: { title: 'Through MCP', about: 'The service’s own MCP server. You sign in once and mine calls its tools.' },
  api: { title: 'Through their API', about: 'mine reads the service’s web API, with a sign-in or a token you pasted.' },
  local: { title: 'Programs on this computer', about: 'Command-line tools already signed in here. Each sync runs a command you approved.' },
}

const MODES: { value: ThemePref; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
]

function Section({ id, title, about, children }: { id: SettingsSection; title: string; about?: string; children: ReactNode }) {
  return (
    <section id={`settings-${id}`} aria-labelledby={`settings-${id}-title`} className="scroll-mt-6 border-t border-rule/70 pt-6 pb-10 first:border-t-0 first:pt-0">
      <h3 id={`settings-${id}-title`} className="font-display text-[1.375rem] font-semibold tracking-[-0.025em]">
        {title}
      </h3>
      {about && <p className="mt-1 max-w-[34rem] font-serif text-[0.9875rem] leading-snug text-muted-foreground">{about}</p>}
      <div className="mt-4 flex flex-col gap-3">{children}</div>
    </section>
  )
}

export function Row({ label, detail, children }: { label: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-rule bg-surface px-4 py-3">
      <div className="min-w-0 flex-1 basis-[14rem]">
        <p className="text-[0.9375rem] font-semibold">{label}</p>
        {detail && <div className="mt-0.5 text-[0.8125rem] leading-snug break-words text-muted-foreground">{detail}</div>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className="grid h-8 place-items-center px-1">
      <span aria-hidden="true" className={cn('relative h-5 w-9 rounded-full transition-colors', on ? 'bg-bloom-deep' : 'bg-paper-3')}>
        <span className={cn('absolute top-0.5 size-4 rounded-full bg-paper shadow-sm transition-[left]', on ? 'left-[1.125rem]' : 'left-0.5')} />
      </span>
    </button>
  )
}

// --- agent ---------------------------------------------------------------------------------

function HarnessChoice({ h, on, onPick }: { h: HarnessInfo; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 rounded-xl border-[1.5px] bg-surface px-4 py-3 text-left transition-[border-color,box-shadow] hover:border-neutral',
        on ? 'border-ink shadow-[0_0_0_3px_var(--bloom-wash)]' : 'border-rule',
      )}
    >
      <span className={cn('mt-0.5 grid size-5 place-items-center rounded-full border-[1.5px]', on ? 'border-ink bg-ink text-paper' : 'border-neutral')} aria-hidden="true">
        {on && <Check className="size-3" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold">{h.name}</span>
          <span className="text-[0.8125rem] text-neutral">{h.vendor}</span>
        </span>
        <span className="mt-0.5 block truncate font-mono text-[10.5px] text-neutral">{h.path}</span>
      </span>
      {h.version && <span className="font-mono text-[10.5px] text-neutral">v{h.version}</span>}
    </button>
  )
}

function AgentSection({
  harnesses,
  current,
  workdir,
  onHarness,
  onRescan,
  onWorkdir,
  onExplore,
}: {
  harnesses: HarnessInfo[]
  current: HarnessId | null
  workdir: string
  onHarness: (id: HarnessId) => void
  onRescan: () => Promise<void>
  onWorkdir: () => void
  onExplore: () => void
}) {
  const [scanning, setScanning] = useState(false)
  const found = harnesses.filter((h) => h.found)
  const missing = harnesses.filter((h) => !h.found)
  const rescan = async () => {
    setScanning(true)
    await onRescan()
    setScanning(false)
  }
  return (
    <Section id="agent" title="Agent" about="mine hands what you say to the agent you already use, signed in the way you already are.">
      <div role="radiogroup" aria-label="Agent" className="grid gap-2">
        {found.map((h) => (
          <HarnessChoice key={h.id} h={h} on={h.id === current} onPick={() => onHarness(h.id)} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" onClick={rescan} disabled={scanning} className={quiet}>
          <RefreshCw className={cn('size-3.5', scanning && 'animate-spin')} />
          Search again
        </button>
        {missing.length > 0 && <span className="font-mono text-[10.5px] text-neutral">Also works with {missing.map((h) => h.name).join(', ')}.</span>}
      </div>
      <Row label="Working folder" detail={<span className="font-mono text-[11px]">{workdir}</span>}>
        <button type="button" onClick={onExplore} className={quiet}>
          Browse files
        </button>
        <button type="button" onClick={onWorkdir} className={quiet}>
          <FolderOpen className="size-3.5" />
          Change
        </button>
      </Row>
    </Section>
  )
}

// --- computers ---------------------------------------------------------------------------

function statusLine(c: ComputerInfo) {
  const s = c.status
  if (s.state === 'checking') return 'Connecting…'
  if (s.state === 'unknown') return 'Not checked yet.'
  if (s.state === 'untrusted') return 'New to this computer: check its fingerprint below.'
  if (s.state === 'error') return s.message
  return `${s.os || 'Connected'} · ${s.agents.length ? s.agents.join(', ') : 'no agents installed there yet'}`
}

function ComputerRow({
  c,
  here,
  kit,
  connections,
  onUse,
  onCheck,
  onTrust,
  onRemove,
}: {
  c: ComputerInfo
  here: boolean
  kit: Kit | undefined
  connections: Connection[]
  onUse: () => void
  onCheck: () => void
  onTrust: (fingerprints: string[]) => void
  onRemove: () => void
}) {
  const s = c.status
  return (
    <div className="rounded-xl border border-rule bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-[14rem] items-start gap-3">
          <Server className="mt-0.5 size-4 shrink-0 text-neutral" />
          <div className="min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-2 text-[0.9375rem] font-semibold">
              {c.name}
              <span className="font-mono text-[10.5px] font-normal text-neutral">
                {c.destination}
                {c.port ? `:${c.port}` : ''}
              </span>
              {here && <span className="rounded-full bg-paper-2 px-2 py-0.5 font-mono text-[10px] font-normal text-neutral uppercase">Working here</span>}
            </p>
            <p className={cn('mt-0.5 text-[0.8125rem] leading-snug break-words', s.state === 'error' ? 'text-ink' : 'text-muted-foreground')}>{statusLine(c)}</p>
            {s.state === 'error' && s.hint && <p className="mt-1 max-w-[34rem] text-[0.8125rem] leading-snug text-muted-foreground">{s.hint}</p>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button type="button" onClick={onCheck} disabled={s.state === 'checking'} className={quiet} aria-label={`Check ${c.name} again`}>
            <RefreshCw className={cn('size-3.5', s.state === 'checking' && 'animate-spin')} />
            Check
          </button>
          {!here && s.state === 'ok' && (
            <button type="button" onClick={onUse} className={solid}>
              Work here
            </button>
          )}
          <button type="button" onClick={onRemove} className={quiet} aria-label={`Remove ${c.name}`} title="Remove">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>
      {s.state === 'ok' && <KitPanel c={c} kit={kit} connections={connections} />}
      {s.state === 'untrusted' && (
        <div className="mt-3 rounded-lg border border-rule/80 bg-paper-2/60 px-3.5 py-3">
          <p className="text-[0.875rem] font-semibold">Is this really {c.name}?</p>
          <p className="mt-1 max-w-[36rem] text-[0.8125rem] leading-snug text-muted-foreground">
            This computer hasn’t connected to it before. It showed this host key. Check it matches the one on {c.name} itself (run{' '}
            <code className="font-mono text-[11px]">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> there, or ask whoever runs it). Once you trust it, it goes in your known_hosts,
            like answering yes in a terminal.
          </p>
          <ul className="mt-2 grid gap-1">
            {s.fingerprints.map((f) => (
              <li key={f} className="font-mono text-[11px] break-all select-text">
                {f}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => onTrust(s.fingerprints)} className={solid}>
              <ShieldCheck className="size-3.5" />
              It matches, trust it
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// --- a computer's kit: the person's tools an agent there reaches by itself ----------------

const HOW: Record<Kit['items'][number]['how'], string> = {
  'signed-in': 'its own sign-in',
  copied: 'a copy of what you pasted',
  gh: 'the GitHub CLI’s token',
}

function KitPanel({ c, kit, connections }: { c: ComputerInfo; kit: Kit | undefined; connections: Connection[] }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pick, setPick] = useState('')
  const [mode, setMode] = useState<KitMode>('read')
  const [token, setToken] = useState('')
  const items = kit?.items ?? []
  const can = connections.filter((x) => x.status === 'connected' && x.id !== 'mine' && !items.some((i) => i.connection === x.id) && (x.way.kind === 'mcp' || x.way.kind === 'local'))
  const act = async (label: string, fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(label)
    setError(null)
    const r = await fn()
    setBusy(null)
    if (!r.ok) setError(r.error ?? 'That didn’t work.')
    return r.ok
  }
  const field = 'h-8 rounded-lg border border-rule bg-paper px-2.5 text-[0.8125rem] outline-none focus-visible:border-ink'
  return (
    <div className="mt-3 rounded-lg border border-rule/80 bg-paper-2/40 px-3.5 py-3">
      <p className="text-[0.875rem] font-semibold">Kit</p>
      <p className="mt-0.5 max-w-[38rem] text-[0.8125rem] leading-snug text-muted-foreground">
        What an agent on {c.name} reaches by itself, so a task like “build it, then update the ticket” finishes with your laptop shut. Each tool gets a sign-in of {c.name}’s own, which you can revoke on its own. It’s kept there for your user only, so anyone who can log in as you on {c.name} could use it.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 basis-[14rem] text-[0.8125rem]">
          <span className="font-semibold">Claude Code’s sign-in</span>
          <span className="text-muted-foreground">
            {kit?.agent ? ' is there.' : ' (optional, if it isn’t signed in there): run claude setup-token in a terminal here and paste what it gives you.'}
          </span>
        </span>
        {kit?.agent ? (
          <button type="button" disabled={!!busy} onClick={() => void act('agent', () => window.mine.kits.agent(c.id, null))} className={quiet}>
            Take it away
          </button>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void act('agent', () => window.mine.kits.agent(c.id, token)).then((ok) => ok && setToken(''))
            }}
          >
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="sk-ant-oat…" autoComplete="off" spellCheck={false} className={cn(field, 'w-44 font-mono')} />
            <button type="submit" disabled={!token.trim() || !!busy} className={quiet}>
              Save there
            </button>
          </form>
        )}
      </div>

      {items.length > 0 && (
        <ul className="mt-3 grid gap-1.5">
          {items.map((i) => (
            <li key={i.connection} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface px-3 py-2">
              <span className="min-w-0 flex-1 basis-[12rem] text-[0.8125rem]">
                <span className="font-semibold">{i.name}</span>
                <span className="text-muted-foreground"> · {HOW[i.how]}</span>
              </span>
              <span role="radiogroup" aria-label={`What a run going on its own may do with ${i.name}`} className="flex rounded-full border border-rule p-0.5 text-[0.75rem]">
                {(['read', 'change'] as KitMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={i.mode === m}
                    disabled={!!busy || (i.how === 'gh' && m === 'read')}
                    onClick={() => i.mode !== m && void act(i.connection, () => window.mine.kits.mode(c.id, i.connection, m))}
                    className={cn('rounded-full px-2.5 py-1 font-medium disabled:opacity-50', i.mode === m ? 'bg-ink text-paper' : 'text-muted-foreground hover:text-ink')}
                  >
                    {m === 'read' ? 'Read only' : 'Read and change'}
                  </button>
                ))}
              </span>
              <button type="button" disabled={!!busy} onClick={() => void act(i.connection, () => window.mine.kits.remove(c.id, i.connection))} className={quiet} aria-label={`Take ${i.name} out of ${c.name}’s kit`} title="Take it out">
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {can.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="A tool to add" className={cn(field, 'min-w-40')}>
            <option value="">Add a tool…</option>
            {can.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <select value={mode} onChange={(e) => setMode(e.target.value as KitMode)} aria-label="While you’re away" className={field}>
            <option value="read">Read only while you’re away</option>
            <option value="change">Read and change while you’re away</option>
          </select>
          <button
            type="button"
            disabled={!pick || !!busy}
            onClick={() => void act('add', () => window.mine.kits.add(c.id, pick, mode)).then((ok) => ok && setPick(''))}
            className={solid}
          >
            {busy === 'add' ? 'Signing in…' : 'Sign in for ' + c.name}
          </button>
        </div>
      ) : (
        !items.length && <p className="mt-3 text-[0.8125rem] text-muted-foreground">Connect your tools here first (Settings, Connections), then add them to the kit.</p>
      )}
      {error && <p className="mt-2 text-[0.8125rem] text-ink">{error}</p>}
    </div>
  )
}

function AddComputer({ open, onOpen, onAdd }: { open: boolean; onOpen: (open: boolean) => void; onAdd: (input: { name: string; destination: string; port?: number }) => Promise<string | null> }) {
  const [name, setName] = useState('')
  const [destination, setDestination] = useState('')
  const [port, setPort] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const field = 'h-9 w-full rounded-lg border border-rule bg-paper px-3 text-[0.875rem] outline-none focus-visible:border-ink'
  if (!open)
    return (
      <div>
        <button type="button" onClick={() => onOpen(true)} className={quiet}>
          <Plus className="size-3.5" />
          Add a computer
        </button>
      </div>
    )
  const submit = async () => {
    setBusy(true)
    const err = await onAdd({ name, destination: destination.trim(), port: port.trim() ? Number(port) : undefined })
    setBusy(false)
    setError(err)
    if (!err) {
      onOpen(false)
      setName('')
      setDestination('')
      setPort('')
    }
  }
  return (
    <form
      className="grid gap-3 rounded-xl border border-rule bg-surface px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <p className="max-w-[36rem] text-[0.8125rem] leading-snug text-muted-foreground">
        mine connects with the ssh already on this computer, using your SSH keys and ~/.ssh/config, never a password. If <code className="font-mono text-[11px]">ssh</code> and the address works in a
        terminal without asking anything, it works here. The other computer needs Linux or macOS, and an agent like Claude Code installed there.
      </p>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_6rem]">
        <label className="grid gap-1 text-[0.8125rem] font-medium">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Dev box" className={field} />
        </label>
        <label className="grid gap-1 text-[0.8125rem] font-medium">
          Address
          <input
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="you@devbox.local"
            autoFocus
            spellCheck={false}
            autoCapitalize="off"
            className={cn(field, 'font-mono text-[12px]')}
          />
        </label>
        <label className="grid gap-1 text-[0.8125rem] font-medium">
          Port
          <input value={port} onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, ''))} placeholder="22" inputMode="numeric" className={cn(field, 'font-mono text-[12px]')} />
        </label>
      </div>
      {error && <p className="text-[0.8125rem] text-ink">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !destination.trim()} className={solid}>
          Add and connect
        </button>
        <button type="button" onClick={() => (onOpen(false), setError(null))} className={quiet}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function ComputersSection({
  state,
  connections,
  workdir,
  adding,
  onAdding,
  onUse,
  onRemove,
}: {
  state: ComputersState | null
  connections: Connection[]
  workdir: string
  adding: boolean
  onAdding: (open: boolean) => void
  onUse: (id: string | null) => void
  onRemove: (c: ComputerInfo) => void
}) {
  const on = computerOf(workdir)
  const list = state?.computers ?? []
  const [kits, setKits] = useState<Record<string, Kit>>({})
  useEffect(() => {
    void window.mine.kits.list().then(setKits)
    return window.mine.kits.onChange(setKits)
  }, [])
  return (
    <Section
      id="computers"
      title="Computers"
      about="Agents can work on another computer: one at home, a friend’s, or a small Linux box in the cloud. mine reaches it over SSH. Your data, widgets and connections stay here."
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-rule bg-surface px-4 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <Laptop className="mt-0.5 size-4 shrink-0 text-neutral" />
          <div>
            <p className="flex items-baseline gap-2 text-[0.9375rem] font-semibold">
              This computer
              {!on && <span className="rounded-full bg-paper-2 px-2 py-0.5 font-mono text-[10px] font-normal text-neutral uppercase">Working here</span>}
            </p>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">Where mine itself runs.</p>
          </div>
        </div>
        {on && (
          <button type="button" onClick={() => onUse(null)} className={solid}>
            Work here
          </button>
        )}
      </div>
      {list.map((c) => (
        <ComputerRow
          key={c.id}
          c={c}
          here={on === c.id}
          kit={kits[c.id]}
          connections={connections}
          onUse={() => onUse(c.id)}
          onCheck={() => void window.mine.computers.check(c.id)}
          onTrust={(fp) => void window.mine.computers.trust(c.id, fp)}
          onRemove={() => onRemove(c)}
        />
      ))}
      {state && !state.ssh ? (
        <Row label="No ssh on this computer" detail="Install OpenSSH to work on other computers. On Windows it’s the optional feature called OpenSSH Client." />
      ) : (
        <AddComputer
          open={adding}
          onOpen={onAdding}
          onAdd={async (input) => {
            const r = await window.mine.computers.add(input)
            return r.ok ? null : r.error
          }}
        />
      )}
    </Section>
  )
}

// --- instant commands, voice, appearance -----------------------------------------------------

function InstantSection({ provider, model, onChange }: { provider: string | null; model?: string; onChange: () => void }) {
  const off = !provider || provider === 'off'
  return (
    <Section id="instant" title="Instant commands" about="A small, fast model that runs mine’s own commands straight away, so “dark mode” doesn’t wait for the agent.">
      <Row
        label={off ? 'Off' : provider}
        detail={off ? 'Everything you say goes to the agent.' : model ? <span className="font-mono text-[11px]">{model}</span> : 'Its default model.'}
      >
        <Zap className={cn('size-4', off ? 'text-neutral' : 'fill-bloom text-bloom-deep')} aria-hidden="true" />
        <button type="button" onClick={onChange} className={quiet}>
          {off ? 'Set up' : 'Change'}
        </button>
      </Row>
    </Section>
  )
}

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`)

function speechDetail(s: SpeechStatus | null) {
  if (!s) return 'Checking…'
  if (s.state === 'ready') return s.streaming ? 'Your words show as you say them.' : 'Your words are written down when you stop talking.'
  if (s.state === 'downloading') return `Downloading: ${Math.round((s.received / Math.max(1, s.bytes)) * 100)}%, ${mb(s.received)} of ${mb(s.bytes)}`
  if (s.state === 'error') return s.message
  return `It isn’t downloaded yet (${mb(s.bytes)}). Your voice never leaves this computer.`
}

function ModelChoice({ m, status, onPick, onRemove }: { m: SpeechModel; status: SpeechStatus | null; onPick: () => void; onRemove: () => void }) {
  const getting = m.chosen && status?.state === 'downloading'
  return (
    <div
      className={cn(
        'flex items-start gap-x-3 rounded-xl border-[1.5px] bg-surface px-4 py-3 transition-[border-color,box-shadow]',
        m.chosen ? 'border-ink shadow-[0_0_0_3px_var(--bloom-wash)]' : 'border-rule hover:border-neutral',
      )}
    >
      <button type="button" role="radio" aria-checked={m.chosen} onClick={onPick} className="flex min-w-0 flex-1 items-start gap-x-3 rounded-lg text-left">
        <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]', m.chosen ? 'border-ink bg-ink text-paper' : 'border-neutral')} aria-hidden="true">
          {m.chosen && <Check className="size-3" strokeWidth={3} />}
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-semibold">{m.label}</span>
            {m.streaming && <span className="rounded-full bg-bloom-wash px-1.5 text-[10.5px] font-semibold text-bloom-deep">Live words</span>}
          </span>
          <span className="mt-0.5 block text-[0.8125rem] leading-snug text-muted-foreground">{m.about}</span>
          <span className="mt-1 block truncate font-mono text-[10.5px] text-neutral">
            {m.community ? 'A community conversion · ' : ''}
            {m.source}
          </span>
        </span>
      </button>
      <span className="flex items-center gap-2 font-mono text-[10.5px] text-neutral">
        {getting && status?.state === 'downloading'
          ? `${Math.round((status.received / Math.max(1, status.bytes)) * 100)}%`
          : m.downloaded
            ? 'Downloaded'
            : mb(m.bytes)}
        {m.downloaded && !m.chosen && (
          <button type="button" onClick={onRemove} aria-label={`Delete ${m.label}`} title={`Delete ${m.label} (${mb(m.bytes)})`} className="grid size-7 place-items-center rounded-full hover:bg-paper-2 hover:text-ink">
            <Trash2 className="size-3.5" />
          </button>
        )}
      </span>
    </div>
  )
}

const wordField = 'h-8 min-w-0 flex-1 rounded-lg border border-rule bg-paper px-2.5 text-[0.8125rem] outline-none focus-visible:border-ink'

/** One go at saying a word ends by itself after this long, in case the person forgets to tap. */
const ATTEMPT_MS = 6000

/**
 * Filler words out, and the person's own words: each one they mean, with the ways the
 * speech model wrote it when they said it here, in their own voice, as many times as they like.
 */
function VoiceWords({
  dropFillers,
  onDropFillers,
  words,
  onWords,
  handsFree,
  ready,
}: {
  dropFillers: boolean
  onDropFillers: (on: boolean) => void
  words: SpeechWord[]
  onWords: (w: SpeechWord[]) => void
  handsFree: boolean
  ready: boolean
}) {
  const [draft, setDraft] = useState('')
  /** The word being said right now, and the stage it's at. */
  const [saying, setSaying] = useState<{ meant: string; stage: 'listening' | 'writing' } | null>(null)
  /** What the last go was heard as, by word. */
  const [notes, setNotes] = useState<Record<string, string>>({})
  const recorder = useRef<Recorder | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // a go finishes after the list may have changed; always build on the latest
  const latest = useRef(words)
  latest.current = words

  const note = (meant: string, text: string) => setNotes((n) => ({ ...n, [meant]: text }))
  const change = (meant: string, fn: (w: SpeechWord) => SpeechWord) => onWords(latest.current.map((w) => (w.meant === meant ? fn(w) : w)))

  const add = (e: FormEvent) => {
    e.preventDefault()
    const meant = draft.trim()
    if (!meant) return
    if (!latest.current.some((w) => w.meant.toLowerCase() === meant.toLowerCase())) onWords([...latest.current, { meant, heard: [] }])
    setDraft('')
  }

  const finish = async (meant: string) => {
    clearTimeout(timer.current)
    const r = recorder.current
    if (!r) return
    recorder.current = null
    setSaying({ meant, stage: 'writing' })
    try {
      const samples = await r.stop()
      if (seconds(samples) < 0.35) return note(meant, 'That was too short. Tap, say it, then tap again.')
      const heard = attempt(await window.mine.speech.transcribe(samples))
      if (!heard) return note(meant, 'No words came through. Try a little closer to the mic.')
      const right = heardKey(heard) === heardKey(meant)
      note(meant, right ? `Heard it right: “${heard}”` : `Heard “${heard}”`)
      if (!right) change(meant, (w) => (w.heard.some((h) => heardKey(h) === heardKey(heard)) ? w : { ...w, heard: [...w.heard, heard] }))
    } catch (err) {
      note(meant, err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setSaying(null)
      // always listening picks up again once the go is written down
      if (handsFree) void window.mine.speech.listen(true).catch(() => {})
    }
  }

  const say = async (meant: string) => {
    if (saying) return saying.meant === meant && saying.stage === 'listening' ? finish(meant) : undefined
    note(meant, '')
    // always listening would hear the word too, and send it: it waits while this go is said
    if (handsFree) await window.mine.speech.listen(false)
    const r = new Recorder(
      () => {},
      () => void finish(meant),
    )
    try {
      await r.start()
      recorder.current = r
      setSaying({ meant, stage: 'listening' })
      timer.current = setTimeout(() => void finish(meant), ATTEMPT_MS)
    } catch (err) {
      await r.cancel()
      if (handsFree) void window.mine.speech.listen(true).catch(() => {})
      note(meant, err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      void recorder.current?.cancel()
    },
    [],
  )

  return (
    <>
      <Row label="Take out filler words" detail={dropFillers ? 'Um, uh, erm and hmm are taken out before your words are sent.' : 'Your words are sent just as they were heard.'}>
        <Switch on={dropFillers} label="Take out filler words" onChange={onDropFillers} />
      </Row>
      <div className="rounded-xl border border-rule bg-surface px-4 py-3">
        <p className="text-[0.9375rem] font-semibold">Your words</p>
        <p className="mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground">
          Add a name or phrase you use, then press Say it and say it the way you normally would, as many times as you like. Each way the speech model writes it down is kept, and when one turns up in
          what you say, mine puts your word back.
        </p>
        <form onSubmit={add} className="mt-3 flex flex-wrap items-center gap-2">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="A name or phrase, like Inugo" aria-label="A word you mean" spellCheck={false} className={wordField} />
          <button type="submit" disabled={!draft.trim()} className={quiet}>
            <Plus className="size-3.5" /> Add
          </button>
        </form>
        {words.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2">
            {words.map((w) => {
              const mine = saying?.meant === w.meant
              const listening = mine && saying?.stage === 'listening'
              return (
                <li key={w.meant} className="rounded-lg border border-rule/70 bg-paper px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[0.875rem] font-semibold">{w.meant}</span>
                    <button
                      type="button"
                      onClick={() => void say(w.meant)}
                      disabled={!ready || (!!saying && !listening)}
                      aria-pressed={listening}
                      title={ready ? undefined : 'Download a speech model first'}
                      className={cn(quiet, listening && 'border-bloom-deep bg-bloom-wash text-bloom-deep')}
                    >
                      {mine && saying?.stage === 'writing' ? <Loader2 className="size-3.5 animate-spin" /> : <Mic className="size-3.5" />}
                      {listening ? 'Listening… tap when done' : mine ? 'Writing it down…' : 'Say it'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onWords(latest.current.filter((x) => x.meant !== w.meant))}
                      aria-label={`Forget ${w.meant}`}
                      title={`Forget ${w.meant}`}
                      className="grid size-7 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  {w.heard.length > 0 ? (
                    <ul aria-label={`Ways ${w.meant} was heard`} className="mt-2 flex flex-wrap gap-1.5">
                      {w.heard.map((h) => (
                        <li key={h} className="inline-flex items-center gap-1 rounded-full bg-paper-2 py-0.5 pr-1 pl-2.5 text-[0.75rem]">
                          {h}
                          <button
                            type="button"
                            onClick={() => change(w.meant, (x) => ({ ...x, heard: x.heard.filter((y) => y !== h) }))}
                            aria-label={`Remove “${h}”`}
                            className="grid size-4 place-items-center rounded-full text-neutral hover:bg-paper-3 hover:text-ink"
                          >
                            <X className="size-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[0.75rem] text-neutral">No goes yet. Press Say it and say it a few times.</p>
                  )}
                  {notes[w.meant] && (
                    <p aria-live="polite" className="mt-1.5 text-[0.75rem] text-muted-foreground">
                      {notes[w.meant]}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </>
  )
}

function VoiceSection({ status, handsFree, onHandsFree, children }: { status: SpeechStatus | null; handsFree: boolean; onHandsFree: (on: boolean) => void; children?: ReactNode }) {
  const { models, language, refresh } = useSpeechModels()
  const [problem, setProblem] = useState<string | null>(null)
  const chosen = models.find((m) => m.chosen)
  const act = async (fn: () => Promise<unknown>) => {
    setProblem(null)
    try {
      await fn()
    } catch (err) {
      setProblem(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    }
    await refresh()
  }
  const canDownload = status?.state === 'missing' || status?.state === 'error'
  const languages = chosen ? [...chosen.languages].sort((a, b) => languageName(a).localeCompare(languageName(b))) : []
  return (
    <Section id="voice" title="Voice" about="Speech is turned into text on this computer, by the model you choose here. Models come from Hugging Face.">
      <Row label="Always listening" detail={handsFree ? 'The mic stays on and picks you up when you talk. Space pauses it.' : 'Tap the mic or press Space to talk.'}>
        <Switch on={handsFree} label="Always listening" onChange={onHandsFree} />
      </Row>
      <Row label={chosen?.label ?? status?.model ?? 'Speech model'} detail={problem ?? speechDetail(status)}>
        {canDownload && (
          <button type="button" onClick={() => void act(() => window.mine.speech.prepare())} className={quiet}>
            {status?.state === 'error' ? 'Try again' : 'Download'}
          </button>
        )}
      </Row>
      {chosen && (
        <Row
          label="Language"
          detail={chosen.detects ? 'It can tell which language you’re speaking, or you can set one.' : `${chosen.label} needs to be told which language you speak.`}
        >
          <select
            value={chosen.languages.includes(language) ? language : ''}
            onChange={(e) => void act(() => window.mine.speech.setLanguage(e.target.value))}
            aria-label="Language"
            className="h-8 max-w-64 min-w-40 rounded-lg border border-rule bg-paper px-2.5 text-[0.8125rem] outline-none focus-visible:border-ink"
          >
            <option value="">{chosen.detects ? 'Work it out' : `${languageName(chosen.languages.includes('en') ? 'en' : chosen.languages[0])} (default)`}</option>
            {languages.map((l) => (
              <option key={l} value={l}>
                {languageName(l)}
              </option>
            ))}
          </select>
        </Row>
      )}
      {children}
      <div role="radiogroup" aria-label="Speech model" className="flex flex-col gap-2">
        {models.map((m) => (
          <ModelChoice
            key={m.id}
            m={m}
            status={status}
            onPick={() => void act(() => window.mine.speech.use(m.id))}
            onRemove={() => void act(() => window.mine.speech.remove(m.id))}
          />
        ))}
      </div>
    </Section>
  )
}

function MicrophoneSection({ microphones, microphone, onMicrophone }: { microphones: string[]; microphone: string; onMicrophone: (name: string) => void }) {
  const [listening, setListening] = useState(false)
  const [level, setLevel] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  // a listen through the mic, only while the person asks for one, shown as a level
  useEffect(() => {
    if (!listening) return
    let stream: MediaStream | null = null
    let ctx: AudioContext | null = null
    let frame = 0
    let live = true
    setProblem(null)
    openMicrophone().then(
      (s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop())
        stream = s
        ctx = new AudioContext()
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        ctx.createMediaStreamSource(s).connect(analyser)
        const buf = new Float32Array(analyser.fftSize)
        const tick = () => {
          analyser.getFloatTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += v * v
          setLevel(levelOf(Math.sqrt(sum / buf.length)))
          frame = requestAnimationFrame(tick)
        }
        tick()
      },
      (e: Error) => live && (setProblem(e.message), setListening(false)),
    )
    return () => {
      live = false
      cancelAnimationFrame(frame)
      setLevel(0)
      stream?.getTracks().forEach((t) => t.stop())
      void ctx?.close()
    }
  }, [listening, microphone])
  return (
    <Section id="microphone" title="Microphone" about="Talking to mine, and widgets that hear the mic (to record video with sound, say), use this one.">
      <Row
        label="Which microphone"
        detail={microphones.length ? (problem ?? 'Widgets hear it only if you approved them to, and only while they show.') : 'mine doesn’t see a microphone on this computer yet.'}
      >
        {microphones.length > 0 && (
          <>
            <select
              value={microphones.includes(microphone) ? microphone : ''}
              onChange={(e) => onMicrophone(e.target.value)}
              aria-label="Which microphone"
              className="h-8 max-w-64 min-w-40 rounded-lg border border-rule bg-paper px-2.5 text-[0.8125rem] outline-none focus-visible:border-ink"
            >
              <option value="">System default</option>
              {microphones.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setListening((l) => !l)} className={quiet}>
              {listening ? 'Stop' : 'Listen'}
            </button>
          </>
        )}
      </Row>
      {listening && (
        <div className="mt-2 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-paper-2" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
          <div className="h-full rounded-full bg-bloom transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
        </div>
      )}
    </Section>
  )
}

function CameraSection({ cameras, camera, onCamera }: { cameras: string[]; camera: string; onCamera: (name: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [looking, setLooking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // a look through the camera, only while the person asks for one
  useEffect(() => {
    if (!looking) return
    let stream: MediaStream | null = null
    let live = true
    setProblem(null)
    openCamera(camera || undefined).then(
      (s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop())
        stream = s
        if (video.current) video.current.srcObject = s
      },
      (e: Error) => live && (setProblem(e.message), setLooking(false)),
    )
    return () => {
      live = false
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [looking, camera])
  return (
    <Section id="camera" title="Camera" about="Widgets that show the camera, and stills agents take (always after asking you), use this one.">
      <Row
        label="Which camera"
        detail={cameras.length ? (problem ?? 'Widgets see it only if you approved them to; agents ask every time.') : 'mine doesn’t see a camera on this computer.'}
      >
        {cameras.length > 0 && (
          <>
            <select
              value={cameras.includes(camera) ? camera : ''}
              onChange={(e) => onCamera(e.target.value)}
              aria-label="Which camera"
              className="h-8 max-w-64 min-w-40 rounded-lg border border-rule bg-paper px-2.5 text-[0.8125rem] outline-none focus-visible:border-ink"
            >
              <option value="">System default</option>
              {cameras.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setLooking((l) => !l)} className={quiet}>
              {looking ? 'Stop' : 'Look'}
            </button>
          </>
        )}
      </Row>
      {looking && <video ref={video} autoPlay muted playsInline className="mt-2 aspect-video w-full max-w-sm rounded-lg bg-paper-2 object-cover" style={{ transform: 'scaleX(-1)' }} />}
    </Section>
  )
}

function AppearanceSection({
  mode,
  look,
  onMode,
  onThemes,
  onReset,
}: {
  mode: ThemePref
  look: string | null
  onMode: (m: ThemePref) => void
  onThemes: () => void
  onReset: () => void
}) {
  return (
    <Section id="appearance" title="Appearance">
      <Row label="Light or dark">
        <div role="radiogroup" aria-label="Light or dark" className="flex rounded-full border border-rule p-0.5">
          {MODES.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => onMode(value)}
              className={cn(
                'flex h-7 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold transition-colors',
                mode === value ? 'bg-solid text-on-solid' : 'text-muted-foreground hover:text-ink',
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Theme" detail={look ?? 'mine’s own look.'}>
        <button type="button" onClick={onReset} className={quiet}>
          Reset
        </button>
        <button type="button" onClick={onThemes} className={quiet}>
          Browse themes
        </button>
      </Row>
    </Section>
  )
}

// --- connections ---------------------------------------------------------------------------

function ConnectionsSection({ state, onConnect, onDescribe }: { state: ConnectionsState | null; onConnect: () => void; onDescribe: () => void }) {
  const list = state?.connections ?? []
  const kinds = (Object.keys(WAYS) as Connection['way']['kind'][]).filter((k) => list.some((c) => c.way.kind === k))
  const connected = list.filter((c) => c.status === 'connected').length
  return (
    <Section
      id="connections"
      title="Connections"
      about={list.length ? `${connected} of ${list.length} connected. Their data keeps your widgets up to date.` : 'The tools you use every day, joined to mine so widgets can show your real data.'}
    >
      {kinds.map((k) => (
        <div key={k} className="flex flex-col gap-2">
          <div className="mt-1">
            <h4 className="font-mono text-[10.5px] text-neutral uppercase">{WAYS[k].title}</h4>
            <p className="text-[0.8125rem] text-muted-foreground">{WAYS[k].about}</p>
          </div>
          {list
            .filter((c) => c.way.kind === k)
            .map((c) => (
              <ConnectionCard key={c.id} c={c} service={state?.services.find((s) => s.id === c.service)} sources={state?.sources ?? []} />
            ))}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onConnect} className={list.length ? quiet : solid}>
          <Plus className="size-3.5" />
          Connect a tool
        </button>
        <button type="button" onClick={onDescribe} className={quiet}>
          Tell mine about your day
        </button>
      </div>
    </Section>
  )
}

// --- usage events --------------------------------------------------------------------------

const BY_ROUTE: Record<RouteInfo['by'], string> = { mine: 'mine would like', agent: 'Your agent wants', person: 'You chose' }

const hostOf = (u: string) => {
  try {
    return new URL(u).host
  } catch {
    return u
  }
}

function RouteRow({ r }: { r: RouteInfo }) {
  const [error, setError] = useState<string | null>(null)
  const act = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const a = await p
    setError(a.ok ? null : (a.error ?? 'That didn’t work.'))
  }
  const which = r.events.includes('*') ? 'every event listed below' : r.events.join(', ')
  if (r.declined)
    return (
      <Row label={r.name} detail={<>Not sharing. <span className="font-mono text-[11px]">{hostOf(r.url)}</span></>}>
        <button type="button" onClick={() => void act(window.mine.events.approveRoute(r.id))} className={quiet}>
          Share
        </button>
      </Row>
    )
  if (!r.approved)
    return (
      <div role="group" aria-label={`${r.name}, waiting for your OK`} className="rounded-xl border border-bloom-deep/40 bg-bloom-wash/40 px-4 py-3">
        <p className="text-[0.9375rem] font-semibold">{r.name}</p>
        <p className="mt-0.5 font-serif text-[0.9375rem] leading-snug">
          {BY_ROUTE[r.by]} to send mine’s usage events to <span className="font-mono text-[12px]">{hostOf(r.url)}</span>: {which}. Only what each event says it carries, with an
          anonymous id made on this computer. Nothing you say, type or open.
        </p>
        <div className="mt-2.5 flex gap-2">
          <button type="button" onClick={() => void act(window.mine.events.approveRoute(r.id))} className={solid}>
            <ShieldCheck className="size-3.5" /> Share
          </button>
          <button type="button" onClick={() => void act(window.mine.events.removeRoute(r.id))} className={quiet}>
            No thanks
          </button>
        </div>
        {error && <p className="mt-1.5 text-[0.8125rem] text-signal">{error}</p>}
      </div>
    )
  return (
    <Row
      label={r.name}
      detail={
        <>
          <span className="font-mono text-[11px]">{hostOf(r.url)}</span> · {r.events.includes('*') ? 'every event' : `${r.events.length} events`} ·{' '}
          {r.lastSent ? `${r.sent ?? 0} sent, last ${since(r.lastSent)}` : 'nothing sent yet'}
          {(r.lastError || error) && <span className="mt-1 block text-signal">{error ?? r.lastError}</span>}
        </>
      }
    >
      <button type="button" onClick={() => void act(window.mine.events.removeRoute(r.id))} className={quiet}>
        Stop sending
      </button>
    </Row>
  )
}

function UsageSection({ state, connections }: { state: EventsState | null; connections: ConnectionsState | null }) {
  const [error, setError] = useState<string | null>(null)
  const routes = state?.routes ?? []
  const sharing = routes.filter((r) => r.approved)
  const offers = (connections?.connections ?? []).filter((c) => c.service === 'posthog' && c.status === 'connected' && !routes.some((r) => r.connection === c.id))
  const toPostHog = async (id: string) => {
    const a = await window.mine.events.routeToPostHog(id)
    setError(a.ok ? null : a.error)
  }
  return (
    <Section
      id="usage"
      title="Usage events"
      about="mine can tell an analytics tool what you do in it (a widget added, a command run), so it can get better. Only where you say, and only after you say yes."
    >
      <Row
        label={state?.paused ? 'Paused' : sharing.length ? `Sharing with ${sharing.length === 1 ? sharing[0].name : `${sharing.length} places`}` : 'Not sharing'}
        detail={state?.paused ? 'Nothing goes anywhere, whatever you’ve said yes to.' : sharing.length ? 'Sent every half a minute, with an anonymous id.' : 'Nothing leaves this computer.'}
      >
        <Switch on={!state?.paused} label="Share usage events" onChange={(on) => void window.mine.events.pause(!on)} />
      </Row>
      {routes.map((r) => (
        <RouteRow key={r.id} r={r} />
      ))}
      {offers.map((c) => (
        <Row key={c.id} label={`Send mine’s usage to ${c.name}`} detail={c.account ?? 'Your PostHog project.'}>
          <button type="button" onClick={() => void toPostHog(c.id)} className={quiet}>
            Send here
          </button>
        </Row>
      ))}
      {error && <p className="text-[0.8125rem] text-signal">{error}</p>}
      <details className="rounded-xl border border-rule bg-surface px-4 py-3">
        <summary className="cursor-pointer text-[0.9375rem] font-semibold">What mine sends</summary>
        <dl className="mt-2 flex flex-col">
          {(state?.catalogue ?? []).map((e) => (
            <div key={e.name} className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] gap-3 border-t border-rule/50 py-1.5 first:border-t-0">
              <dt className="font-mono text-[11px] break-all">{e.name}</dt>
              <dd className="text-[0.8125rem] leading-snug text-muted-foreground">
                {e.what}
                {e.props.length > 0 && <span className="mt-0.5 block font-mono text-[10.5px] text-neutral">{e.props.join(' · ')}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <details className="rounded-xl border border-rule bg-surface px-4 py-3">
        <summary className="cursor-pointer text-[0.9375rem] font-semibold">The last few, as sent</summary>
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">Kept in memory only, whether or not they went anywhere.</p>
        <pre className="mt-2 max-h-64 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
          {(state?.recent ?? []).map((e) => `${new Date(e.at).toLocaleTimeString()}  ${e.event}  ${JSON.stringify(e.props)}`).join('\n') || 'Nothing yet.'}
        </pre>
      </details>
      <button type="button" onClick={() => void window.mine.events.newId()} className={cn(quiet, 'self-start')}>
        New anonymous id
      </button>
    </Section>
  )
}

// --- secrets ---------------------------------------------------------------------------------

/** Copies of the files on messages, in the person's vault (main/storage/kept.ts). */
function KeepFilesRow({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [kept, setKept] = useState<KeptFiles | null>(null)
  useEffect(() => {
    let live = true
    const look = () => void window.mine.attachments.kept().then((k) => live && setKept(k))
    look()
    const t = setInterval(look, 3000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [on])
  if (!kept) return null
  if (kept.can === false) return <Row label="Keep files from your messages" detail="Your vault doesn’t keep files yet. Turn that on in its settings file, then restart mine." />
  const waiting = kept.waiting ? `${kept.waiting} ${kept.waiting === 1 ? 'file is' : 'files are'} waiting to go up.` : ''
  return (
    <Row
      label="Keep files from your messages"
      detail={
        <>
          {on ? 'Files and pictures you add are copied here, up to 500 MB each, so they still open if they’re gone from this computer. Deleting the conversation deletes them.' : 'New files stay only on this computer.'}
          {on && waiting && <span className="mt-1 block">{waiting}</span>}
          {on && kept.error && <span className="mt-1 block text-signal">{kept.error}</span>}
        </>
      }
    >
      <Switch on={on} label="Keep files from your messages" onChange={onChange} />
    </Row>
  )
}

/** Where tokens and keys live: this computer, or the person's own vault (spec/mine-vault.md). Pairing is only ever this click. */
function SecretsSection({ keepFiles, onKeepFiles }: { keepFiles: boolean; onKeepFiles: (on: boolean) => void }) {
  const vault = useVault()
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const pair = async (e: FormEvent) => {
    e.preventDefault()
    if (!address.trim()) return
    setBusy(true)
    const r = await window.mine.vault.pair(address)
    setBusy(false)
    if (r.ok) setAddress('')
  }
  return (
    <Section
      id="secrets"
      title="Secrets"
      about="Agents run as you, so anything mine keeps on this computer, an agent can get at. A vault of your own keeps your tokens and keys somewhere else: agents can use your connections, but never see what’s behind them."
    >
      {vault?.paired ? (
        <Row label={`Kept in ${vault.paired.name}`} detail={<span className="font-mono text-[11px]">{vault.paired.host}</span>}>
          <ShieldCheck className="size-4 text-bloom-deep" aria-hidden="true" />
          <a href={vault.paired.url} target="_blank" rel="noreferrer" className={quiet}>
            Open <ExternalLink className="size-3" />
          </a>
          {sure ? (
            <>
              <button type="button" onClick={() => setSure(false)} className={quiet}>
                Keep it
              </button>
              <button
                type="button"
                onClick={() => {
                  setSure(false)
                  void window.mine.vault.forget()
                }}
                className={solid}
              >
                Stop using it
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setSure(true)} className={quiet}>
              Stop using it
            </button>
          )}
        </Row>
      ) : vault?.pairing ? (
        <Row
          label={`Waiting for you in ${vault.pairing.name}`}
          detail={
            <>
              Check your browser shows <span className="font-mono text-[12px] font-semibold text-ink">{vault.pairing.code}</span>, then approve this computer.
            </>
          }
        >
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
          <button type="button" onClick={() => void window.mine.vault.cancel()} className={quiet}>
            Cancel
          </button>
        </Row>
      ) : (
        <>
          <Row label="On this computer" detail="Encrypted, but an agent running as you could still get at them.">
            <a href={VAULT_DEPLOY_URL} target="_blank" rel="noreferrer" className={solid}>
              Set up a vault <ExternalLink className="size-3" />
            </a>
          </Row>
          <form onSubmit={pair} className="flex flex-col gap-1.5 rounded-xl border border-rule bg-surface px-4 py-3">
            <label htmlFor="vault-address" className="text-[0.9375rem] font-semibold">
              Already have one?
            </label>
            <p className="text-[0.8125rem] leading-snug text-muted-foreground">
              Its address, then approve this computer in your browser. mine then forgets the copies here, and you add each one in the vault.
            </p>
            <div className="mt-1 flex gap-2">
              <input
                id="vault-address"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="vault.example.workers.dev"
                className="h-9 min-w-0 flex-1 rounded-[calc(var(--radius)*0.6)] border border-rule bg-paper px-3 font-mono text-[12.5px] outline-none placeholder:text-neutral focus-visible:border-bloom-deep"
              />
              <button type="submit" disabled={!address.trim() || busy} className={solid}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : 'Pair'}
              </button>
            </div>
          </form>
        </>
      )}
      {vault?.paired && <KeepFilesRow on={keepFiles} onChange={onKeepFiles} />}
      {vault?.error && <p className="text-[0.8125rem] text-signal">{vault.error}</p>}
    </Section>
  )
}

// --- sharing ---------------------------------------------------------------------------------

function SharedRow({ s, every }: { s: SharedScreen; every?: ShareEvery }) {
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    await fn()
    setBusy(false)
  }
  return (
    <Row
      label={s.name}
      detail={
        <>
          <span className="font-mono text-[11px]">{s.url.replace(/^https:\/\//, '')}</span>
          {every && <span className="block">Updates {SHARE_EVERY[every].label.toLowerCase()}</span>}
        </>
      }
    >
      <button type="button" disabled={busy} onClick={() => void act(() => window.mine.share.copy(s.screen))} className={quiet}>
        Copy link
      </button>
      <button type="button" disabled={busy} onClick={() => void act(() => window.mine.share.relink(s.screen))} className={quiet}>
        New link
      </button>
      <button type="button" disabled={busy} onClick={() => void act(() => window.mine.share.stop(s.screen))} className={quiet}>
        Stop sharing
      </button>
    </Row>
  )
}

function SharePaired({ name, url, host, screens, auto }: { name: string; url: string; host: string; screens: SharedScreen[]; auto: Record<string, ShareAuto> }) {
  const [sure, setSure] = useState(false)
  const on = screens.filter((s) => s.on)
  return (
    <>
      <Row label={`Sharing through ${name}`} detail={<span className="font-mono text-[11px]">{host}</span>}>
        <a href={url} target="_blank" rel="noreferrer" className={quiet}>
          Open <ExternalLink className="size-3" />
        </a>
        {sure ? (
          <>
            <button type="button" onClick={() => setSure(false)} className={quiet}>
              Keep it
            </button>
            <button
              type="button"
              onClick={() => {
                setSure(false)
                void window.mine.share.forget()
              }}
              className={solid}
            >
              Forget it
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setSure(true)} className={quiet}>
            Forget it
          </button>
        )}
      </Row>
      {on.length ? on.map((s) => <SharedRow key={s.share} s={s} every={auto[s.screen]?.every} />) : <p className="text-[0.8125rem] text-muted-foreground">No screens are shared. Say “share this screen” on one.</p>}
    </>
  )
}

function SharePairForm() {
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const pair = async (e: FormEvent) => {
    e.preventDefault()
    if (!address.trim()) return
    setBusy(true)
    const r = await window.mine.share.pair(address)
    setBusy(false)
    if (r.ok) setAddress('')
  }
  return (
    <>
      <Row label="No share yet" detail="A share is a small service of yours that shows a copy of a screen at a link.">
        <a href={SHARE_DEPLOY_URL} target="_blank" rel="noreferrer" className={solid}>
          Set up a share <ExternalLink className="size-3" />
        </a>
      </Row>
      <form onSubmit={pair} className="flex flex-col gap-1.5 rounded-xl border border-rule bg-surface px-4 py-3">
        <label htmlFor="share-address" className="text-[0.9375rem] font-semibold">
          Already have one?
        </label>
        <p className="text-[0.8125rem] leading-snug text-muted-foreground">Its address, then approve this computer in your browser.</p>
        <div className="mt-1 flex gap-2">
          <input
            id="share-address"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="share.example.workers.dev"
            className="h-9 min-w-0 flex-1 rounded-[calc(var(--radius)*0.6)] border border-rule bg-paper px-3 font-mono text-[12.5px] outline-none placeholder:text-neutral focus-visible:border-bloom-deep"
          />
          <button type="submit" disabled={!address.trim() || busy} className={solid}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : 'Pair'}
          </button>
        </div>
      </form>
    </>
  )
}

function SharingSection() {
  const share = useShare()
  return (
    <Section
      id="sharing"
      title="Sharing"
      about="Show someone a screen without them installing anything. A share of your own keeps a frozen copy of the screen, its widgets and the data they show, at a link only you hand out."
    >
      {share?.paired ? (
        <SharePaired {...share.paired} screens={share.screens} auto={share.auto ?? {}} />
      ) : share?.pairing ? (
        <Row
          label={`Waiting for you in ${share.pairing.name}`}
          detail={
            <>
              Check your browser shows <span className="font-mono text-[12px] font-semibold text-ink">{share.pairing.code}</span>, then approve this computer.
            </>
          }
        >
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
          <button type="button" onClick={() => void window.mine.share.cancel()} className={quiet}>
            Cancel
          </button>
        </Row>
      ) : (
        <SharePairForm />
      )}
      {share?.error && <p className="text-[0.8125rem] text-signal">{share.error}</p>}
    </Section>
  )
}

// --- phone ----------------------------------------------------------------------------------

function PhoneSection() {
  const mobile = useMobile()
  return (
    <Section
      id="phone"
      title="Phone"
      about="mine on your Android phone, joined to this computer over your own network. Ask your agent for a page, and it shows there straight away."
    >
      <PhonePart state={mobile} toggle={(on, change) => <Switch on={on} label="Let your phone find this computer" onChange={change} />} />
    </Section>
  )
}

// --- permissions ---------------------------------------------------------------------------

function byFolder(rules: PermissionRule[]) {
  const groups = new Map<string, PermissionRule[]>()
  for (const r of rules) {
    const key = [...groups.keys()].find((f) => sameFolder(f, r.folder)) ?? r.folder
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups.entries()]
}

function PermissionsSection({
  rules,
  workdir,
  onStopAllowAll,
  onForget,
}: {
  rules: PermissionRule[]
  workdir: string
  onStopAllowAll: () => void
  onForget: (folder?: string) => void
}) {
  const allowingAll = rules.some((r) => r.tool === ALL && sameFolder(r.folder, workdir))
  const groups = byFolder(rules)
  return (
    <Section id="permissions" title="Permissions" about="Agents ask before running commands, editing files or fetching pages. Here’s what you’ve said they can always do.">
      {allowingAll && (
        <Row label="Allowing everything here" detail="Agents don’t ask before anything in the working folder.">
          <ShieldCheck className="size-4 text-bloom-deep" aria-hidden="true" />
          <button type="button" onClick={onStopAllowAll} className={quiet}>
            Make them ask again
          </button>
        </Row>
      )}
      {groups.length === 0 && <p className="text-[0.875rem] text-muted-foreground">Nothing yet. Agents ask before anything beyond reading files.</p>}
      {groups.map(([folder, list]) => (
        <Row
          key={folder}
          label={list.length === 1 ? '1 thing always allowed' : `${list.length} things always allowed`}
          detail={
            <>
              <span className="block font-mono text-[11px]">{folder}</span>
              <span className="mt-1.5 flex flex-wrap gap-1">
                {list.map((r) => (
                  <span key={`${r.tool}${r.prefix ?? ''}${r.domain ?? ''}`} className="rounded-full bg-paper-2 px-2 py-0.5 font-mono text-[10.5px] text-ink">
                    {describeRule(r).replace(/`/g, '')}
                  </span>
                ))}
              </span>
            </>
          }
        >
          <button type="button" onClick={() => onForget(folder)} className={quiet}>
            Forget
          </button>
        </Row>
      ))}
      {groups.length > 1 && (
        <button type="button" onClick={() => onForget()} className={cn(quiet, 'self-start')}>
          Forget them all
        </button>
      )}
    </Section>
  )
}

// --- standing approvals ----------------------------------------------------------------------

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/**
 * Kinds of change through a connection the person OKed once, from an ask card
 * or a job's up-front ask, and every call they let through. Revoking is a click
 * here or the revoke-standing-approval command; nothing here makes one.
 */
function ApprovalsSection() {
  const [state, setState] = useState<GrantsState | null>(null)
  useEffect(() => {
    void window.mine.grants.list().then(setState)
    return window.mine.grants.onChange(setState)
  }, [])
  const grants = state?.grants ?? []
  const log = state?.log ?? []
  const revoke = (id?: string) => void window.mine.grants.revoke(id).then(setState)
  return (
    <Section
      id="approvals"
      title="Standing approvals"
      about="Changes in your connected accounts you’ve OKed once, so agents don’t ask each time: a connection, a verb and a path pattern, for one job or until you revoke it. Deletes always ask."
    >
      {grants.length === 0 && <p className="text-[0.875rem] text-muted-foreground">None. Every change in your connected accounts asks you first.</p>}
      {grants.map((g) => (
        <Row
          key={g.id}
          label={grantLabel(g)}
          detail={
            <>
              {g.job ? `For the job “${g.jobTitle ?? g.job}”${g.live ? '' : ', which has ended'}` : 'Until you revoke it'}
              {` · OKed ${when(g.createdAt)} · used ${g.uses === 1 ? 'once' : `${g.uses} times`}`}
              {g.lastUsed ? `, last ${when(g.lastUsed)}` : ''}
            </>
          }
        >
          <button type="button" onClick={() => revoke(g.id)} className={quiet}>
            Revoke
          </button>
        </Row>
      ))}
      {grants.length > 1 && (
        <button type="button" onClick={() => revoke()} className={cn(quiet, 'self-start')}>
          Revoke them all
        </button>
      )}
      {log.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer font-mono text-[10.5px] text-neutral uppercase">What they let through ({log.length})</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {log.map((u) => (
              <li key={`${u.at}${u.path}`} className="text-[0.8125rem] leading-snug">
                <span className="font-mono text-[11px] text-neutral">{when(u.at)}</span>{' '}
                <span className="font-mono text-[12px] break-all">
                  {u.method} {u.path}
                </span>
                {u.jobTitle || u.job ? <span className="text-muted-foreground"> · job “{u.jobTitle ?? u.job}”</span> : null}
                {u.files.length > 0 && <span className="block text-muted-foreground">{u.files.join(', ')}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  )
}

// --- export all ---------------------------------------------------------------------------

/** Everything in one zip, and bringing one back. Each button answers with a line to show, or null if the person cancelled. */
function BackupSection({ onExport, onImport }: { onExport: () => Promise<string | null>; onImport: () => Promise<string | null> }) {
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [said, setSaid] = useState<{ text: string; error?: boolean } | null>(null)
  const run = (which: 'export' | 'import', fn: () => Promise<string | null>) => {
    setBusy(which)
    setSaid(null)
    void fn()
      .then((text) => text && setSaid({ text }), (err: Error) => setSaid({ text: err.message, error: true }))
      .finally(() => setBusy(null))
  }
  return (
    <Section
      id="backup"
      title="Export all"
      about="Every screen and group, your widgets, commands and themes, connections and their syncs, collections, your data and conversations, in one zip. Keep it as a backup or bring it into mine on another computer."
    >
      <Row
        label="Export everything"
        detail="Tokens and secret fields stay out, so connections need signing in to again after an import. The zip holds your data and conversations, so keep it somewhere private."
      >
        <button type="button" disabled={!!busy} onClick={() => run('export', onExport)} className={solid}>
          {busy === 'export' ? <Loader2 className="size-3.5 animate-spin" /> : <Archive className="size-3.5" />}
          Export all
        </button>
      </Row>
      <Row label="Import a zip" detail="Adds what isn’t here already and leaves what is. Widgets, commands and syncs from it wait for your Approve.">
        <button type="button" disabled={!!busy} onClick={() => run('import', onImport)} className={quiet}>
          {busy === 'import' ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
          Import
        </button>
      </Row>
      {said && (
        <p role="status" className={cn('text-[0.875rem] leading-snug whitespace-pre-line', said.error ? 'text-ink' : 'text-muted-foreground')}>
          {said.text}
        </p>
      )}
    </Section>
  )
}

// --- about and updates ---------------------------------------------------------------------

const since = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

function updateDetail(u: UpdateState | null): string {
  if (!u || u.state === 'idle') return 'mine checks the latest release on GitHub for a new version.'
  if (u.state === 'off') return u.reason
  if (u.state === 'checking') return 'Checking for a new version…'
  if (u.state === 'current') return `You’re on the latest version. Checked ${since(u.checkedAt)}.`
  if (u.state === 'available' && u.manual) return `Version ${u.version} is out. This Mac can’t update mine by itself yet, so download it from GitHub and drag it into Applications.`
  if (u.state === 'available') return `Version ${u.version} is out. Getting it ready…`
  if (u.state === 'downloading') return `Downloading version ${u.version}: ${u.percent}%`
  if (u.state === 'ready') return `Version ${u.version} is ready. It installs next time mine restarts.`
  return u.message
}

function UpdateActions({ u, onCheck, onInstall, onDownload }: { u: UpdateState | null; onCheck: () => void; onInstall: () => void; onDownload: () => void }) {
  if (u?.state === 'off') return null
  if (u?.state === 'ready')
    return (
      <button type="button" onClick={onInstall} className={solid}>
        <RotateCw className="size-3.5" />
        Restart and update
      </button>
    )
  if (u?.state === 'available' && u.manual)
    return (
      <button type="button" onClick={onDownload} className={solid}>
        <Download className="size-3.5" />
        Download {u.version}
      </button>
    )
  const busy = u?.state === 'checking' || u?.state === 'downloading' || u?.state === 'available'
  return (
    <button type="button" onClick={onCheck} disabled={busy} className={quiet}>
      <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
      {u?.state === 'error' ? 'Try again' : 'Check now'}
    </button>
  )
}

// --- shortcuts -------------------------------------------------------------------------------

function ShortcutsSection() {
  return (
    <Section id="shortcuts" title="Shortcuts" about="Keys for getting around mine without the mouse. Space and letters go to mine only when you’re not typing in something else.">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[repeat(2,minmax(0,1fr))] lg:items-start">
        {SHORTCUT_GROUPS.map((g) => (
          <div key={g.title} className="rounded-xl border border-rule bg-surface px-4 py-3">
            <h4 className="font-mono text-[10.5px] text-neutral uppercase">{g.title}</h4>
            <dl className="mt-2 flex flex-col">
              {g.items.map((s) => (
                <div key={s.label} className="flex items-baseline justify-between gap-4 border-t border-rule/50 py-1.5 first:border-t-0">
                  <dt className="min-w-0 text-[0.875rem]">{s.label}</dt>
                  <dd>
                    <kbd className="rounded-md border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap">{entryText(s)}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </Section>
  )
}

function AboutSection({
  update,
  autoUpdate,
  onAutoUpdate,
  onCheck,
  onInstall,
  onDownload,
}: {
  update: UpdateState | null
  autoUpdate: boolean
  onAutoUpdate: (on: boolean) => void
  onCheck: () => void
  onInstall: () => void
  onDownload: () => void
}) {
  return (
    <Section id="about" title="About" about="Your settings, screens and conversations are kept on this computer.">
      <Row label={`mine ${__MINE_VERSION__}`} detail={updateDetail(update)}>
        <UpdateActions u={update} onCheck={onCheck} onInstall={onInstall} onDownload={onDownload} />
      </Row>
      {update?.state !== 'off' && (
        <Row
          label="Update automatically"
          detail={autoUpdate ? 'Every few hours mine looks for a new release and gets it ready in the background.' : 'mine only looks for a new version when you check.'}
        >
          <Switch on={autoUpdate} label="Update automatically" onChange={onAutoUpdate} />
        </Row>
      )}
    </Section>
  )
}

// --- the page ------------------------------------------------------------------------------

function SectionNav({ current, onGo }: { current: SettingsSection; onGo: (s: SettingsSection) => void }) {
  return (
    <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto pb-1 md:sticky md:top-8 md:flex-col md:overflow-visible md:pb-0">
      {(Object.entries(SETTINGS_SECTIONS) as [SettingsSection, string][]).map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => onGo(id)}
          aria-current={id === current ? 'true' : undefined}
          className={cn(
            'shrink-0 rounded-full px-3 py-1.5 text-left text-[0.875rem] font-medium whitespace-nowrap transition-colors hover:bg-paper-2 hover:text-ink md:rounded-lg',
            id === current ? 'bg-card text-ink shadow-[var(--raise)]' : 'text-muted-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </nav>
  )
}

export type SettingsPageProps = {
  /** Which section to bring into view; `n` changes each time it's asked for. */
  at: { section: SettingsSection; n: number } | null
  backTo: string | null
  onBack: () => void
  harnesses: HarnessInfo[]
  harness: HarnessId | null
  workdir: string
  onHarness: (id: HarnessId) => void
  onRescan: () => Promise<void>
  onWorkdir: () => void
  onExplore: () => void
  computers: ComputersState | null
  /** Work on that computer (null: this one), in the folder last used there. */
  onComputer: (id: string | null) => void
  onRemoveComputer: (c: ComputerInfo) => void
  addingComputer: boolean
  onAddingComputer: (open: boolean) => void
  /** The working folder as the person reads it: devbox:~/code. */
  folderLabel: string
  decisions: { provider: string | null; model?: string }
  onDecisions: () => void
  speech: SpeechStatus | null
  handsFree: boolean
  onHandsFree: (on: boolean) => void
  /** Take um, uh and the like out of what's said. */
  dropFillers: boolean
  onDropFillers: (on: boolean) => void
  /** Words the speech model gets wrong, and what the person meant. */
  speechWords: SpeechWord[]
  onSpeechWords: (words: SpeechWord[]) => void
  /** Offer a picture copied to the clipboard for the next message. */
  clipboardImages: boolean
  keepFiles: boolean
  onKeepFiles: (on: boolean) => void
  onClipboardImages: (on: boolean) => void
  /** The webcams there are, by name, and the one chosen ("" for the system default). */
  cameras: string[]
  camera: string
  onCamera: (name: string) => void
  /** The microphones there are, by name, and the one chosen ("" for the system default). */
  microphones: string[]
  microphone: string
  onMicrophone: (name: string) => void
  mode: ThemePref
  look: string | null
  onMode: (m: ThemePref) => void
  onThemes: () => void
  onResetLook: () => void
  connections: ConnectionsState | null
  usage: EventsState | null
  onConnect: () => void
  onDescribe: () => void
  rules: PermissionRule[]
  onStopAllowAll: () => void
  onForget: (folder?: string) => void
  update: UpdateState | null
  autoUpdate: boolean
  onAutoUpdate: (on: boolean) => void
  onCheckUpdate: () => void
  onInstallUpdate: () => void
  onDownloadUpdate: () => void
  onExportAll: () => Promise<string | null>
  onImportAll: () => Promise<string | null>
}

/** The section at the top of the view, as the page scrolls. */
function useCurrentSection(scroller: RefObject<HTMLDivElement | null>) {
  const [current, setCurrent] = useState<SettingsSection>('agent')
  useEffect(() => {
    const root = scroller.current
    if (!root) return
    const pick = () => {
      const top = root.getBoundingClientRect().top + 96
      const ids = Object.keys(SETTINGS_SECTIONS) as SettingsSection[]
      const atEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 4
      const passed = ids.filter((id) => (root.querySelector(`#settings-${id}`)?.getBoundingClientRect().top ?? Infinity) <= top)
      setCurrent(atEnd ? ids[ids.length - 1] : (passed[passed.length - 1] ?? ids[0]))
    }
    pick()
    root.addEventListener('scroll', pick, { passive: true })
    return () => root.removeEventListener('scroll', pick)
  }, [scroller])
  return current
}

export function SettingsPage(p: SettingsPageProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const current = useCurrentSection(scroller)
  const go = (s: SettingsSection) => scroller.current?.querySelector(`#settings-${s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  useEffect(() => {
    if (p.at) go(p.at.section)
  }, [p.at])

  return (
    <div ref={scroller} className="scroll-soft h-full overflow-y-auto">
      <div className="mx-auto max-w-[56rem] px-6 pt-8 pb-36">
        <button
          type="button"
          onClick={p.onBack}
          className="-ml-1 inline-flex items-center gap-1.5 rounded-full px-1 py-0.5 font-mono text-[10.5px] text-neutral uppercase transition-colors hover:text-ink"
        >
          <ArrowLeft className="size-3.5" /> {p.backTo ? `Back to ${p.backTo}` : 'Back'}
        </button>
        <h2 className="mt-3 font-display text-[clamp(2rem,1.5rem+1.8vw,2.75rem)] leading-[1.02] font-semibold tracking-[-0.04em]">Settings</h2>
        <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-10">
          <div>
            <SectionNav current={current} onGo={go} />
          </div>
          <div className="min-w-0">
            <AgentSection
              harnesses={p.harnesses}
              current={p.harness}
              workdir={p.folderLabel}
              onHarness={p.onHarness}
              onRescan={p.onRescan}
              onWorkdir={p.onWorkdir}
              onExplore={p.onExplore}
            />
            <ComputersSection
              state={p.computers}
              connections={p.connections?.connections ?? []}
              workdir={p.workdir}
              adding={p.addingComputer}
              onAdding={p.onAddingComputer}
              onUse={p.onComputer}
              onRemove={p.onRemoveComputer}
            />
            <PhoneSection />
            <InstantSection provider={p.decisions.provider} model={p.decisions.model} onChange={p.onDecisions} />
            <VoiceSection status={p.speech} handsFree={p.handsFree} onHandsFree={p.onHandsFree}>
              <VoiceWords dropFillers={p.dropFillers} onDropFillers={p.onDropFillers} words={p.speechWords} onWords={p.onSpeechWords} handsFree={p.handsFree} ready={p.speech?.state === 'ready'} />
            </VoiceSection>
            <Section id="clipboard" title="Clipboard" about="Pictures stay on this computer until you send them.">
              <Row
                label="Offer pictures you copy"
                detail={
                  p.clipboardImages
                    ? 'Take a snip or copy an image, and mine asks once whether to add it to your next message.'
                    : 'Paste a picture into the message box to add it.'
                }
              >
                <Switch on={p.clipboardImages} label="Offer pictures you copy" onChange={p.onClipboardImages} />
              </Row>
            </Section>
            <MicrophoneSection microphones={p.microphones} microphone={p.microphone} onMicrophone={p.onMicrophone} />
            <CameraSection cameras={p.cameras} camera={p.camera} onCamera={p.onCamera} />
            <AppearanceSection mode={p.mode} look={p.look} onMode={p.onMode} onThemes={p.onThemes} onReset={p.onResetLook} />
            <ConnectionsSection state={p.connections} onConnect={p.onConnect} onDescribe={p.onDescribe} />
            <SecretsSection keepFiles={p.keepFiles} onKeepFiles={p.onKeepFiles} />
            <SharingSection />
            <UsageSection state={p.usage} connections={p.connections} />
            <PermissionsSection rules={p.rules} workdir={p.workdir} onStopAllowAll={p.onStopAllowAll} onForget={p.onForget} />
            <ApprovalsSection />
            <BackupSection onExport={p.onExportAll} onImport={p.onImportAll} />
            <ShortcutsSection />
            <AboutSection
              update={p.update}
              autoUpdate={p.autoUpdate}
              onAutoUpdate={p.onAutoUpdate}
              onCheck={p.onCheckUpdate}
              onInstall={p.onInstallUpdate}
              onDownload={p.onDownloadUpdate}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
