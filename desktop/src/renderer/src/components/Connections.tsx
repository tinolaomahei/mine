import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, ExternalLink, KeyRound, Loader2, PencilLine, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { commandLine, isCommandCall, isToolCall, stepDone, stepsLeft, writesOf, type CommandCall, type Connection, type ConnectionsState, type Field, type ServiceInfo, type SourceInfo, type Step } from '@shared/connections'
import type { Answer } from '@shared/ipc'
import { setupLeft, useLogos } from '@/lib/useConnections'
import { useVault } from '@/lib/useVault'
import { cn } from '@/lib/utils'
import { confirmFirst, type ConfirmAsk } from './ConfirmDialog'

// Connecting the tools the person uses: each connection is a checklist of
// exactly what to do (sign in, or make a token and paste it), and the sources
// that then keep data flowing into their widgets. What they paste goes
// straight to mine's main process; it never comes back to this window.

const WIDGET_FOR: Record<string, string> = { work: 'Work', agenda: 'Agenda', messages: 'Messages' }

export const disconnectAsk = (c: Connection): ConfirmAsk => ({
  title: `Disconnect ${c.name}?`,
  body: `mine forgets its sign-in or token, stops its syncs and takes what it synced out of your widgets. To use ${c.name} again you’d go through its checklist again.`,
  yes: 'Disconnect',
})

export const stopSyncAsk = (s: SourceInfo, connection: string): ConfirmAsk => ({
  title: `Stop syncing ${s.title}?`,
  body: `What it brought in comes out of your widgets. ${connection} stays connected.`,
  yes: 'Stop syncing',
})

/** Disconnect a tool, once the person says so. */
export async function disconnect(c: Connection, timeout?: number) {
  if (!(await confirmFirst({ ...disconnectAsk(c), timeout }))) return false
  const r = await window.mine.connections.remove(c.id)
  if (!r.ok) throw new Error(r.error)
  void window.mine.collections.forget({ kind: 'connection', id: c.id })
  return true
}

/** Which screen the connections show for (null: all of them, as in Settings), and every screen's name. */
export type Scope = { screen: string | null; names: Record<string, string> }
export const ScopeContext = createContext<Scope>({ screen: null, names: {} })

const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
const othersOf = (c: Connection, scope: Scope) => c.screens.filter((s) => s !== scope.screen && scope.names[s]).map((s) => scope.names[s])

/** Where a connection is, in words, for its card. */
export function whereItIs(c: Connection, scope: Scope) {
  const others = othersOf(c, scope)
  if (scope.screen) return others.length ? `Also on ${listed(others)}` : ''
  return others.length ? `On ${listed(others)}` : 'Not on any screen'
}

/**
 * Take a tool off the screen in use, once the person says so. When no other
 * screen uses it, that's disconnecting it.
 */
export async function takeOff(c: Connection, scope: Scope, timeout?: number) {
  const others = othersOf(c, scope)
  if (!scope.screen || !c.screens.includes(scope.screen) || !others.length) return disconnect(c, timeout)
  const here = scope.names[scope.screen] ?? 'this screen'
  const ask: ConfirmAsk = {
    title: `Take ${c.name} off ${here}?`,
    body: `It stays connected on ${listed(others)}. What it syncs stops showing on ${here}.`,
    yes: 'Take it off',
    timeout,
  }
  if (!(await confirmFirst(ask))) return false
  const r = await window.mine.connections.detach(c.id, scope.screen)
  if (!r.ok) throw new Error(r.error)
  return true
}

/** Readable text on a brand colour. */
function textOn(hex?: string) {
  const m = hex?.match(/^#([0-9a-f]{6})$/i)
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#141414' : '#ffffff'
}

/**
 * A service's mark: its real logo on a light tile, like an app icon (light in
 * dark mode too, so black logos like GitHub's and Notion's still show). A
 * connection mine doesn't know shows its initial on its own colour.
 */
export function Mark({ name, colour, logo, className }: { name: string; colour?: string; logo?: string; className?: string }) {
  if (logo)
    return (
      <span
        aria-hidden="true"
        className={cn('grid size-9 shrink-0 place-items-center overflow-hidden rounded-[calc(var(--radius)*0.75)] bg-[#fff] ring-1 ring-rule/80', className)}
      >
        <img src={logo} alt="" draggable={false} className={logo.startsWith('data:image/png') ? 'size-full object-contain p-[3px]' : 'size-[58%] object-contain'} />
      </span>
    )
  const bg = colour ?? 'var(--solid)'
  return (
    <span
      aria-hidden="true"
      className={cn('grid size-9 shrink-0 place-items-center rounded-[calc(var(--radius)*0.75)] font-display text-[15px] font-semibold', className)}
      style={{ background: bg, color: colour ? textOn(colour) : 'var(--on-solid)' }}
    >
      {name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase()}
    </span>
  )
}

const ago = (t?: number) => {
  if (!t) return 'not yet'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(t).toLocaleDateString()
}

/** Where the person's details are ever sent, in their words. */
function whereTo(c: Connection) {
  if (c.way.kind === 'local') return []
  if (c.way.kind === 'mcp') return [new URL(c.way.url).host]
  return c.way.hosts
    .map((h) => {
      if (!h.includes('{{')) return h
      const k = h.match(/\{\{\s*([^}\s]+)\s*\}\}/)?.[1]
      const v = k ? c.fields[k] : ''
      try {
        return v ? new URL(v).host : `your ${k}`
      } catch {
        return `your ${k}`
      }
    })
    .filter(Boolean)
}

function useAction() {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (key: string, p: Promise<Answer<unknown>>) => {
    setBusy(key)
    setError(null)
    const r = await p
    setBusy(null)
    if (!r.ok) setError(r.error)
    else if (r.value && typeof r.value === 'object' && 'ok' in r.value && !(r.value as { ok: boolean }).ok) setError((r.value as { error?: string }).error ?? 'That didn’t work.')
    return r
  }
  return { busy, error, setError, run }
}

const btn = 'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors disabled:opacity-60'
const primary = cn(btn, 'bg-solid text-on-solid hover:bg-solid-hover')
const quiet = cn(btn, 'border border-rule hover:bg-paper-2')

// --- steps ------------------------------------------------------------------------------

/** A secret, with a vault: the person adds it in the vault's own page, never here. */
function VaultFieldStep({ c, field, vault }: { c: Connection; field: Field; vault: string }) {
  const has = c.secrets.includes(field.key)
  const { busy, error, run } = useAction()
  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2 text-[0.8125rem]">
        {has && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <KeyRound className="size-3.5" /> In your vault
          </span>
        )}
        {c.status === 'connecting' ? (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Add it in {vault}, in your browser
          </span>
        ) : (
          <button type="button" onClick={() => void run('vault', window.mine.connections.vaultConnect(c.id))} disabled={busy === 'vault'} className={has ? quiet : primary}>
            {has ? 'Change it in your vault' : 'Add it in your vault'}
            <ExternalLink className="size-3" />
          </button>
        )}
      </div>
      {error && <p className="text-[0.8125rem] text-signal">{error}</p>}
    </div>
  )
}

function FieldStep({ c, field }: { c: Connection; field: Field }) {
  const vault = useVault()?.paired
  const has = field.secret ? c.secrets.includes(field.key) : !!c.fields[field.key]
  const [editing, setEditing] = useState(!has)
  const [value, setValue] = useState('')
  const { busy, error, run } = useAction()
  useEffect(() => setEditing(!has), [has])
  if (field.secret && vault) return <VaultFieldStep c={c} field={field} vault={vault.name} />
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!value.trim()) return
    const r = await run('save', window.mine.connections.setField(c.id, field.key, value))
    if (r.ok) setValue('')
  }
  if (has && !editing)
    return (
      <div className="mt-1.5 flex items-center gap-2 text-[0.8125rem]">
        {field.secret ? (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <KeyRound className="size-3.5" /> Saved, encrypted
          </span>
        ) : (
          <span className="truncate font-mono text-[12px]">{c.fields[field.key]}</span>
        )}
        <button type="button" onClick={() => setEditing(true)} className="font-semibold text-bloom-deep hover:underline">
          Change
        </button>
      </div>
    )
  return (
    <form onSubmit={save} className="mt-2 flex flex-col gap-1.5">
      <div className="flex gap-2">
        <input
          aria-label={field.label}
          type={field.secret ? 'password' : 'text'}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={field.placeholder ?? (field.secret ? 'Paste it here' : '')}
          className="h-9 min-w-0 flex-1 rounded-[calc(var(--radius)*0.6)] border border-rule bg-paper px-3 font-mono text-[12.5px] outline-none placeholder:text-neutral focus-visible:border-bloom-deep"
        />
        <button type="submit" disabled={!value.trim() || busy === 'save'} className={primary}>
          {busy === 'save' ? <Loader2 className="size-3.5 animate-spin" /> : 'Save'}
        </button>
        {has && (
          <button type="button" onClick={() => setEditing(false)} className={quiet}>
            Keep
          </button>
        )}
      </div>
      {error && <p className="text-[0.8125rem] text-signal">{error}</p>}
    </form>
  )
}

function StepRow({ c, step, n, onAction, closed }: { c: Connection; step: Step; n: number; onAction: ReturnType<typeof useAction>; closed?: string }) {
  const done = stepDone(c, step)
  const vault = useVault()?.paired
  const field = step.kind === 'field' ? (c.way.auth === 'fields' ? c.way.fields.find((f) => f.key === step.field) : undefined) : undefined
  const { busy, run } = onAction
  const toggle = () => void window.mine.connections.tick(c.id, step.id, !done)

  return (
    <li className="flex gap-3">
      {step.kind === 'confirm' ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={step.label}
          onClick={toggle}
          className={cn(
            'mt-0.5 grid size-5.5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold transition-colors',
            done ? 'border-bloom-deep bg-bloom-deep text-paper' : 'border-rule hover:border-bloom-deep',
          )}
        >
          {done ? <Check className="size-3" strokeWidth={3} /> : n}
        </button>
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            'mt-0.5 grid size-5.5 shrink-0 place-items-center rounded-full border font-mono text-[10.5px]',
            done ? 'border-bloom-deep bg-bloom-deep text-paper' : 'border-rule text-muted-foreground',
          )}
        >
          {done ? <Check className="size-3" strokeWidth={3} /> : n}
        </span>
      )}
      <div className="min-w-0 flex-1 pb-1">
        <p className={cn('text-[0.9375rem] leading-snug', done && step.kind !== 'field' && 'text-muted-foreground')}>
          <span className="sr-only">{done ? 'Done: ' : ''}</span>
          {step.label}
        </p>
        {step.detail && <p className="mt-0.5 font-serif text-[0.875rem] leading-snug text-muted-foreground">{step.detail}</p>}
        {step.kind === 'link' && step.url && (
          <a
            href={step.url}
            target="_blank"
            rel="noreferrer"
            onClick={() => !done && toggle()}
            className="mt-1.5 inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-bloom-deep hover:underline"
          >
            Open {new URL(step.url).host}
            <ExternalLink className="size-3" />
          </a>
        )}
        {field && <FieldStep c={c} field={field} />}
        {step.kind === 'signin' && c.status !== 'connected' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {c.status === 'connecting' && vault ? (
              <span className="inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Finish signing in through {vault.name}, in your browser
              </span>
            ) : c.status === 'connecting' ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Finish signing in in your browser
                </span>
                <button type="button" onClick={() => void window.mine.connections.cancelSignIn()} className={quiet}>
                  Cancel
                </button>
              </>
            ) : closed && !vault ? (
              <p className="text-[0.8125rem] leading-snug text-muted-foreground">{closed}</p>
            ) : (
              <button type="button" onClick={() => void run('signin', window.mine.connections.signIn(c.id))} disabled={busy === 'signin'} className={primary}>
                {vault ? 'Sign in through your vault' : step.label}
                {vault && <ExternalLink className="size-3" />}
              </button>
            )}
          </div>
        )}
        {step.kind === 'test' && c.status !== 'connected' && (
          <button
            type="button"
            onClick={() => void run('test', window.mine.connections.test(c.id))}
            disabled={busy === 'test' || stepsLeft(c) > 1}
            className={cn(quiet, 'mt-2')}
          >
            {busy === 'test' ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Check it
          </button>
        )}
      </div>
    </li>
  )
}

// --- sources ---------------------------------------------------------------------------

function CallShown({ call }: { call: Exclude<SourceInfo['call'], CommandCall> }) {
  const text = isToolCall(call) ? `${call.tool}${call.args && Object.keys(call.args).length ? ` ${JSON.stringify(call.args)}` : ''}` : `GET ${call.path || '(the address)'}`
  return (
    <p className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground" title={text}>
      {text}
    </p>
  )
}

function CommandShown({ call }: { call: CommandCall }) {
  return (
    <div className="mt-2">
      <pre className="scroll-soft max-h-32 overflow-auto rounded-lg bg-code-bg px-3 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-code-fg select-text">
        {commandLine(call)}
      </pre>
      <details className="mt-1.5 text-[0.75rem] text-muted-foreground">
        <summary className="cursor-pointer break-words select-none">
          {call.command} with {call.args.length} {call.args.length === 1 ? 'argument' : 'arguments'}, in {call.cwd ?? 'your home folder'}, read as {call.format ?? 'json'}
        </summary>
        <ol className="mt-1 flex flex-col gap-0.5 pl-1">
          {call.args.map((a, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-5 shrink-0 text-right font-mono text-[10.5px] text-neutral">{i + 1}</span>
              <code className="font-mono text-[11.5px] break-all text-ink">{a === '' ? '(empty)' : a}</code>
            </li>
          ))}
        </ol>
      </details>
    </div>
  )
}

function SourceRow({ s, c }: { s: SourceInfo; c: Connection }) {
  const { busy, error, run } = useAction()
  const where = WIDGET_FOR[s.into] ? `the ${WIDGET_FOR[s.into]} widget` : `the “${s.into}” collection`
  const local = isCommandCall(s.call)
  if (!s.approved)
    return (
      <div role="group" aria-label={`${s.title}, waiting for your OK`} className="min-w-0 rounded-lg border border-bloom-deep/40 bg-bloom-wash/40 p-3">
        <p className="text-[0.875rem] font-semibold">{s.title}</p>
        <p className="mt-0.5 font-serif text-[0.875rem] leading-snug">
          {s.by === 'agent' ? 'Your agent wants' : s.by === 'import' ? 'A collection you imported wants' : 'This wants'} to {local ? 'run a program on this computer' : `read ${c.name}`} every {s.every} minutes and show what it
          finds in {where}. {s.what}
        </p>
        {isCommandCall(s.call) ? <CommandShown call={s.call} /> : <CallShown call={s.call} />}
        {!!s.pick?.files?.length && (
          <p className="mt-1.5 text-[0.8125rem] text-muted-foreground">
            It also downloads the pictures, video or sound its {s.pick.files.join(', ')} {s.pick.files.length === 1 ? 'field points' : 'fields point'} to on the web, and keeps them with {where}.
          </p>
        )}
        {s.readOnly === false && <p className="mt-1.5 text-[0.8125rem] font-semibold text-signal">{c.name} says this tool can change things in your account.</p>}
        {s.readOnly === null && !local && <p className="mt-1.5 text-[0.8125rem] text-muted-foreground">{c.name} doesn’t say whether this only reads. Only approve it if you’re happy for it to run on its own.</p>}
        {local && (
          <p className="mt-1.5 text-[0.8125rem] leading-snug text-muted-foreground">
            It runs with the same access you have, on its own, every {s.every} minutes. Only approve it if you know what this command does.
          </p>
        )}
        <div className="mt-2.5 flex gap-2">
          <button type="button" onClick={() => void run('ok', window.mine.connections.approveSource(s.id))} className={primary}>
            <ShieldCheck className="size-3.5" /> Approve
          </button>
          <button type="button" onClick={() => void run('rm', window.mine.connections.removeSource(s.id))} className={quiet}>
            No thanks
          </button>
        </div>
        {error && <p className="mt-1.5 text-[0.8125rem] text-signal">{error}</p>}
      </div>
    )
  return (
    <div className="flex items-start gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="text-[0.875rem] font-semibold">{s.title}</p>
        <p className="mt-0.5 font-mono text-[10.5px] text-neutral uppercase">
          {WIDGET_FOR[s.into] ?? s.into} · every {s.every} min · {s.lastRun ? `synced ${ago(s.lastRun)}` : 'not synced yet'}
          {s.count != null && !s.lastError ? ` · ${s.count} ${s.count === 1 ? 'item' : 'items'}` : ''}
        </p>
        {(s.lastError || error) && <p className="mt-1 text-[0.8125rem] text-signal">{error ?? s.lastError}</p>}
      </div>
      <button
        type="button"
        aria-label={`Sync ${s.title} now`}
        onClick={() => void run('sync', window.mine.connections.sync(c.id))}
        className="grid size-7 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
      >
        <RefreshCw className={cn('size-3.5', busy === 'sync' && 'animate-spin')} />
      </button>
      <button
        type="button"
        aria-label={`Stop syncing ${s.title}`}
        onClick={async () => {
          if (await confirmFirst(stopSyncAsk(s, c.name))) void run('rm', window.mine.connections.removeSource(s.id))
        }}
        className="grid size-7 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}

// --- one connection ---------------------------------------------------------------------

/** Where a connection is at, off to the right of its row: a big green tick once it's connected. */
function Status({ c, waiting }: { c: Connection; waiting: number }) {
  const left = stepsLeft(c)
  const pill = 'rounded-full px-2.5 py-1 font-mono text-[10.5px] whitespace-nowrap uppercase'
  if (c.status === 'connected')
    return (
      <span className="flex shrink-0 items-center gap-2">
        {waiting > 0 && <span className={cn(pill, 'bg-bloom-wash text-ink')}>{waiting === 1 ? '1 sync to OK' : `${waiting} syncs to OK`}</span>}
        <span role="img" aria-label="Connected" className="grid size-10 place-items-center rounded-full bg-ok text-on-ok shadow-[0_4px_12px_-4px_var(--ok)]">
          <Check className="size-6" strokeWidth={3} />
        </span>
      </span>
    )
  if (c.status === 'connecting') return <span className={cn(pill, 'bg-paper-2 text-muted-foreground')}>Signing in</span>
  if (c.status === 'broken') return <span className={cn(pill, 'bg-signal/10 text-signal')}>Needs you</span>
  return <span className={cn(pill, 'bg-paper-2 text-muted-foreground')}>{left === 1 ? '1 step to go' : `${left} steps to go`}</span>
}

/** A logo for any connection: mine's own services ship theirs, and the rest bring one. */
export const logoOf = (c: Connection, logos: Record<string, string>) => (c.service ? logos[c.service] : undefined) ?? c.logo

/**
 * One connection, as a row that opens: its logo, name and account, and where
 * it's at off to the right. Open, it has the steps, its syncs, and a way to
 * take it off.
 */
export function ConnectionCard({ c, service, sources }: { c: Connection; service?: ServiceInfo; sources: SourceInfo[] }) {
  const action = useAction()
  const logos = useLogos()
  const scope = useContext(ScopeContext)
  const where = whereItIs(c, scope)
  const shared = !!scope.screen && c.screens.includes(scope.screen) && c.screens.length > 1
  const [open, setOpen] = useState(false)
  const body = `connection-${c.id}`
  const mine = sources.filter((s) => s.connection === c.id)
  const offered = (c.wayIndex != null ? service?.sources?.[c.wayIndex] ?? [] : []).filter((d) => !mine.some((s) => s.title === d.title))
  const otherWays = (service?.ways ?? []).filter((w) => w.index !== c.wayIndex)
  // signing in isn't open until mine is registered with the service
  const wayNow = service?.ways.find((w) => w.index === c.wayIndex)
  const goTo = whereTo(c)
  const writes = writesOf(c.way)
  const waiting = mine.filter((s) => !s.approved).length
  const connected = c.status === 'connected'

  return (
    <article aria-label={`${c.name} connection`} className="min-w-0 rounded-xl border border-rule bg-surface">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={body}
        className="flex w-full items-center gap-3 rounded-xl p-3.5 text-left transition-colors hover:bg-paper-2/50"
      >
        <Mark name={c.name} colour={c.colour} logo={logoOf(c, logos)} className="size-11" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[1.0625rem] font-semibold tracking-[-0.015em]">{c.name}</span>
          <span className="block truncate text-[0.8125rem] text-muted-foreground">
            {connected ? (c.account ?? 'Ready') : c.why ?? (c.way.auth === 'oauth' ? 'Sign in to connect it.' : 'Paste what it needs to connect.')}
          </span>
          {where && <span className="block truncate font-mono text-[10px] text-neutral uppercase">{where}</span>}
        </span>
        <Status c={c} waiting={waiting} />
        <ChevronDown className={cn('size-4 shrink-0 text-neutral transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
      </button>

      {open && (
        <div id={body} className="border-t border-rule/60">
          {connected && (mine.length > 0 || offered.length > 0) && (
            <div className="px-4 pt-3.5 pb-1">
              <h4 className="mb-1.5 font-mono text-[10px] text-neutral uppercase">{waiting ? 'Waiting for your OK' : 'Syncing'}</h4>
              <div className="flex flex-col gap-2">
                {mine.map((s) => (
                  <SourceRow key={s.id} s={s} c={c} />
                ))}
                {offered.map((d) => (
                  <div key={d.title} className="flex items-center gap-3 py-1">
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.875rem] font-semibold">{d.title}</p>
                      <p className="text-[0.8125rem] text-muted-foreground">
                        {d.what} {WIDGET_FOR[d.into] ? `Shows in the ${WIDGET_FOR[d.into]} widget.` : ''}
                      </p>
                    </div>
                    <button type="button" onClick={() => void action.run('add', window.mine.connections.addSource(c.id, d.title))} className={quiet}>
                      Sync it
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="px-4 pt-3.5 pb-4">
            {c.why && connected && <p className="mb-3 font-serif text-[0.9375rem] leading-snug text-muted-foreground">{c.why}</p>}
            {!connected && (
              <ol className="mb-3 flex flex-col gap-3">
                {c.steps.map((s, i) => (
                  <StepRow key={s.id} c={c} step={s} n={i + 1} onAction={action} closed={wayNow?.ready === false ? wayNow.why : undefined} />
                ))}
              </ol>
            )}
            {(action.error || c.error) && <p className="mb-3 text-[0.8125rem] leading-snug text-signal">{action.error ?? c.error}</p>}
            <p className="flex items-start gap-1.5 text-[0.75rem] leading-snug text-muted-foreground">
              <ShieldCheck className="mt-px size-3.5 shrink-0" />
              {c.way.kind === 'local'
                ? 'Each sync runs a program on this computer, with your access. You see and approve the exact command first, and again if it ever changes.'
                : c.way.auth === 'oauth'
                ? `You sign in on ${c.name}’s own page. mine keeps the access it gives encrypted on this computer, and only uses it with ${goTo.join(', ')}.`
                : `What you paste is kept encrypted on this computer and only ever sent to ${goTo.join(', ')}. Agents never see it.`}
            </p>
            {writes.length > 0 && (
              <p className="mt-1.5 flex items-start gap-1.5 text-[0.75rem] leading-snug text-muted-foreground">
                <PencilLine className="mt-px size-3.5 shrink-0" />
                {`Agents can also change things in ${c.name} through it (${writes.join(', ')}). mine asks you before every change, and “allow all” never covers one. Syncs only read.`}
              </p>
            )}
            {otherWays.length > 0 && !connected && (
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem]">
                <span className="text-muted-foreground">Or:</span>
                {otherWays.map((w) => (
                  <button
                    key={w.index}
                    type="button"
                    disabled={!w.ready}
                    title={w.why}
                    onClick={() => void action.run('way', window.mine.connections.useWay(c.id, w.index))}
                    className="font-semibold text-bloom-deep hover:underline disabled:font-normal disabled:text-neutral disabled:no-underline"
                  >
                    {w.label}
                    {!w.ready && ' (not open yet)'}
                  </button>
                ))}
              </p>
            )}
            <div className="mt-3.5 flex justify-end">
              <button
                type="button"
                onClick={() => void takeOff(c, scope)}
                aria-label={shared ? `Take ${c.name} off ${scope.names[scope.screen!] ?? 'this screen'}` : `Disconnect ${c.name}`}
                className={cn(quiet, 'text-muted-foreground hover:text-signal')}
              >
                <X className="size-3.5" />
                {shared ? 'Take off this screen' : 'Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  )
}

/** Everything still to set up, then what's connected. */
export function SetupChecklist({ state, columns }: { state: ConnectionsState; columns?: boolean }) {
  const order = (c: Connection) => (c.status === 'connected' ? (state.sources.some((s) => s.connection === c.id && !s.approved) ? 1 : 2) : 0)
  const list = [...state.connections].sort((a, b) => order(a) - order(b) || a.createdAt - b.createdAt)
  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-3', columns && 'lg:grid-cols-[repeat(2,minmax(0,1fr))] lg:items-start')}>
      {list.map((c) => (
        <ConnectionCard key={c.id} c={c} service={state.services.find((s) => s.id === c.service)} sources={state.sources} />
      ))}
    </div>
  )
}

// --- the empty screen --------------------------------------------------------------------

const EXAMPLES = [
  'I’m a developer. We plan in Jira, review on GitHub and talk in Slack.',
  'I run a small studio: Figma, Notion and Google Calendar.',
  'Product manager. Linear for work, Notion for docs, Outlook for meetings.',
]

/**
 * An empty screen: tell mine about your day, and it works out what to connect.
 * The same page, with a way back, is "Your tools" for a screen that has widgets.
 */
export function ScreenStart({
  name,
  state,
  inputRef,
  onTell,
  onBrowse,
  onConnect,
  onBack,
}: {
  name: string
  state: ConnectionsState | null
  inputRef?: RefObject<HTMLTextAreaElement | null>
  onTell: (text: string) => void
  onBrowse: () => void
  onConnect: () => void
  /** On the tools page: back to the screen it came from. */
  onBack?: () => void
}) {
  const [text, setText] = useState('')
  const local = useRef<HTMLTextAreaElement>(null)
  const ref = inputRef ?? local
  const send = () => {
    if (!text.trim()) return
    onTell(text.trim())
    setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }
  const has = !!state?.connections.length
  const done = has && setupLeft(state).total === 0

  return (
    <div className="scroll-soft h-full overflow-y-auto">
      <div className={cn('mx-auto max-w-[44rem] px-6 pb-36', onBack ? 'pt-8' : 'pt-[clamp(2rem,9vh,6rem)]')}>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="-ml-1 inline-flex items-center gap-1.5 rounded-full px-1 py-0.5 font-mono text-[10.5px] text-neutral uppercase transition-colors hover:text-ink"
          >
            <ArrowLeft className="size-3.5" /> Back to {name}
          </button>
        ) : (
          <p className="font-mono text-[10.5px] text-neutral uppercase">Setting up {name}</p>
        )}
        <h2 className="mt-3 font-display text-[clamp(2rem,1.5rem+1.8vw,2.75rem)] leading-[1.02] font-semibold tracking-[-0.04em]">
          {done ? 'Your tools are connected.' : has ? 'Here’s what to connect.' : 'Tell mine about your day.'}
        </h2>
        <p className="mt-3 max-w-[36rem] font-serif text-[1.0625rem] leading-snug text-muted-foreground">
          {done
            ? 'Their data keeps flowing into your widgets. Tell mine about anything else you use, or ask for a widget built around what’s here.'
            : has
              ? `Work through each one below. When a tool’s connected, mine fills ${onBack ? name : 'this screen'} with widgets that use your real data.`
              : 'What do you do, and which tools does your team use? mine works out what to connect, shows you exactly what to do for each one, then fills this screen with widgets that use your real data.'}
        </p>

        <div className="mt-6 rounded-xl border border-rule bg-surface p-2 focus-within:border-bloom-deep/60">
          <label htmlFor="screen-start" className="sr-only">
            What you do day to day, and the tools you use
          </label>
          <textarea
            id="screen-start"
            ref={ref}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={has ? 'Anything else you use? “We also track bugs in Sentry.”' : EXAMPLES[0]}
            className="block w-full resize-none bg-transparent px-2.5 py-2 text-[1rem] leading-snug outline-none placeholder:text-neutral"
          />
          <div className="flex items-center justify-between gap-3 px-1.5 pb-0.5">
            <span className="font-mono text-[10px] text-neutral">Enter to send · your agent reads this</span>
            <button type="button" onClick={send} disabled={!text.trim()} className={cn(primary, 'h-9 pr-3')}>
              Tell mine
              <ArrowUp className="size-3.5" />
            </button>
          </div>
        </div>

        {!has && (
          <div className="mt-3 flex flex-wrap gap-2" aria-label="Examples">
            {EXAMPLES.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => {
                  setText(e)
                  ref.current?.focus()
                }}
                className="rounded-full border border-rule px-3 py-1.5 text-left text-[0.8125rem] text-muted-foreground transition-colors hover:border-bloom-deep/50 hover:text-ink"
              >
                {e}
              </button>
            ))}
          </div>
        )}

        {has && state ? (
          <div className="mt-8">
            <SetupChecklist state={state} />
          </div>
        ) : (
          <ol className="mt-10 grid gap-5 border-t border-rule/70 pt-6 sm:grid-cols-3">
            {[
              ['Describe your day', 'The work you do and the tools you do it in. Plain words are fine.'],
              ['Connect your tools', 'A checklist for each one. Signing in is a click for most; some need a token you paste.'],
              ['Pick your widgets', 'mine’s own, or new ones your agent builds around your data. Then arrange them.'],
            ].map(([t, d], i) => (
              <li key={t}>
                <span className="font-mono text-[10.5px] text-bloom-deep">0{i + 1}</span>
                <p className="mt-1 font-semibold">{t}</p>
                <p className="mt-0.5 font-serif text-[0.9375rem] leading-snug text-muted-foreground">{d}</p>
              </li>
            ))}
          </ol>
        )}

        <p className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-[0.875rem]">
          <button type="button" onClick={onConnect} className="font-semibold text-bloom-deep hover:underline">
            Connect a tool yourself
          </button>
          <button type="button" onClick={onBrowse} className="font-semibold text-bloom-deep hover:underline">
            Browse widgets
          </button>
        </p>
      </div>
    </div>
  )
}

// --- the marketplace shelf --------------------------------------------------------------

const GROUPS: ServiceInfo['group'][] = ['Work', 'Code', 'Docs', 'Messages', 'Calendar', 'Design', 'Business', 'Analytics', 'Automation']

export function ServiceShelf({ state, elsewhere = [], onAdded }: { state: ConnectionsState; elsewhere?: Connection[]; onAdded?: (id: string) => void }) {
  const { error, run } = useAction()
  const logos = useLogos()
  const scope = useContext(ScopeContext)
  const grid = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3'
  return (
    <>
      {state.connections.length > 0 && (
        <section aria-labelledby="conn-yours" className="mt-10">
          <h2 id="conn-yours" className="mb-3 font-mono text-[10.5px] text-neutral uppercase">
            Your connections
          </h2>
          <SetupChecklist state={state} columns />
        </section>
      )}
      {error && <p className="mt-4 text-[0.875rem] text-signal">{error}</p>}
      {GROUPS.map((g) => {
        const list = state.services.filter((s) => s.group === g)
        if (!list.length) return null
        return (
          <section key={g} aria-labelledby={`conn-${g}`} className="mt-10">
            <h2 id={`conn-${g}`} className="mb-3 font-mono text-[10.5px] text-neutral uppercase">
              {g}
            </h2>
            <div className={grid}>
              {list.map((s) => {
                const c = state.connections.find((x) => x.service === s.id)
                const reuse = scope.screen ? elsewhere.filter((x) => x.service === s.id && x.status === 'connected') : []
                const signIn = s.ways.find((w) => w.auth === 'oauth')
                return (
                  <article key={s.id} aria-label={s.name} className="flex flex-col rounded-xl border border-rule bg-surface p-4">
                    <div className="flex items-center gap-3">
                      <Mark name={s.name} colour={s.colour} logo={logos[s.id]} />
                      <div className="min-w-0">
                        <h3 className="truncate font-display text-[1rem] font-semibold tracking-[-0.015em]">{s.name}</h3>
                        <p className="truncate text-[0.8125rem] text-muted-foreground">{s.what}</p>
                      </div>
                    </div>
                    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Ways to connect">
                      {s.ways.map((w) => (
                        <li
                          key={w.index}
                          title={w.why}
                          className={cn('rounded-full px-2 py-0.5 font-mono text-[10px]', w.ready ? 'bg-paper-2 text-ink' : 'bg-paper-2/60 text-neutral line-through decoration-neutral/60')}
                        >
                          {w.auth === 'oauth' ? (w.kind === 'mcp' ? 'Sign in · MCP' : 'Sign in') : w.kind === 'mcp' ? 'Token · MCP' : w.label.includes('address') || w.label.includes('link') ? 'Calendar link' : 'API token'}
                        </li>
                      ))}
                    </ul>
                    {signIn && !signIn.ready && <p className="mt-2 text-[0.75rem] leading-snug text-muted-foreground">{signIn.why}</p>}
                    <div className="mt-auto flex flex-wrap gap-2 pt-3">
                      {c ? (
                        <span className={cn('inline-flex h-8 items-center gap-1.5 text-[0.8125rem] font-semibold', c.status === 'connected' ? 'text-bloom-deep' : 'text-muted-foreground')}>
                          {c.status === 'connected' ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
                          {c.status === 'connected' ? 'Connected' : 'On your list'}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={!s.ways.some((w) => w.ready)}
                          onClick={async () => {
                            const r = await run('add', window.mine.connections.add(s.id, undefined, scope.screen))
                            if (r.ok) onAdded?.(r.value as string)
                          }}
                          className={quiet}
                        >
                          {reuse.length ? 'Connect another account' : 'Connect'}
                        </button>
                      )}
                      {!c &&
                        reuse.map((x) => (
                          <button
                            key={x.id}
                            type="button"
                            title={`${x.account ?? x.name}, ${whereItIs(x, { ...scope, screen: null }).toLowerCase()}`}
                            onClick={() => void run('attach', window.mine.connections.attach(x.id, scope.screen!))}
                            className={cn(quiet, 'max-w-full')}
                          >
                            <span className="truncate">Use {x.account ?? x.name}</span>
                          </button>
                        ))}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )
      })}
    </>
  )
}

/**
 * A slim note at the top of a screen that has widgets but tools still to
 * connect. It sits in the page, above the widgets, and moves nothing.
 */
export function SetupNotice({ state, onOpen, onLater }: { state: ConnectionsState; onOpen: () => void; onLater: () => void }) {
  const logos = useLogos()
  const left = setupLeft(state)
  if (!left.total) return null
  const todo = state.connections.filter((c) => c.status !== 'connected')
  const what = [
    left.connections ? `${left.connections} ${left.connections === 1 ? 'tool' : 'tools'} to connect` : '',
    left.sources ? `${left.sources} ${left.sources === 1 ? 'sync' : 'syncs'} waiting for your OK` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="px-5 pt-5">
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-rule bg-surface px-4 py-2.5">
        {todo.length > 0 && (
          <span className="flex -space-x-1.5" aria-hidden="true">
            {todo.slice(0, 4).map((c) => (
              <Mark key={c.id} name={c.name} colour={c.colour} logo={logoOf(c, logos)} className="size-7 ring-2 ring-surface" />
            ))}
          </span>
        )}
        <p className="min-w-0 flex-1 text-[0.875rem]">
          <span className="font-semibold">{what}.</span>{' '}
          <span className="text-muted-foreground">
            {todo.length ? `${todo.map((c) => c.name).join(', ')} ${todo.length === 1 ? 'isn’t' : 'aren’t'} feeding your widgets yet.` : 'Your widgets fill in once you OK them.'}
          </span>
        </p>
        <div className="flex items-center gap-1">
          <button type="button" onClick={onLater} className="h-8 rounded-full px-3 text-[0.8125rem] font-semibold text-muted-foreground hover:bg-paper-2 hover:text-ink">
            Later
          </button>
          <button type="button" onClick={onOpen} className={primary}>
            Continue setup <ArrowRight className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  )
}
