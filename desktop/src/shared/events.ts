// Usage events: what mine itself does (a widget added, a command run), sent
// where the person says, and only after they say so.
//
// Every event mine can send is listed here with the properties it may carry.
// Anything not listed is dropped before an event leaves the main process, so an
// event can never carry what someone said, a file, a folder or a name they
// typed. Where the events go is a route: a destination (PostHog, or any address
// that takes JSON) the person approves with a click. That click is their
// consent, and it's asked again whenever the route changes.

/** What a property may hold. */
export type PropKind =
  /** One of a fixed set of values. */
  | { enum: readonly string[] }
  /** A whole number. */
  | 'count'
  /** Milliseconds. */
  | 'ms'
  /** mine's own name for something (a command, a widget, a service); the person's own are sent as "own". */
  | 'name'
  /** A version number like 0.1.0. */
  | 'version'
  | 'boolean'

export type EventDef = {
  /** What it means, in plain words, for the person deciding whether to share it. */
  what: string
  props: Record<string, PropKind>
}

const VIA = { enum: ['voice', 'text'] } as const
const BY = { enum: ['person', 'agent', 'instant'] } as const

export const EVENTS = {
  'app.opened': {
    what: 'mine started.',
    props: { version: 'version', os: { enum: ['win32', 'darwin', 'linux', 'other'] }, arch: { enum: ['x64', 'arm64', 'other'] } },
  },
  'screen.opened': { what: 'You opened a screen. Only how many widgets it has, not its name.', props: { widgets: 'count' } },
  'screen.created': { what: 'You made a screen.', props: {} },
  'screen.removed': { what: 'You deleted a screen.', props: {} },
  'widget.added': { what: 'A widget went on a screen: which of mine’s own, or “own” for yours.', props: { widget: 'name' } },
  'widget.removed': { what: 'A widget came off a screen.', props: { widget: 'name' } },
  'command.run': {
    what: 'A command ran: which of mine’s own, or “own” for yours, who ran it and whether it worked. Never what was said.',
    props: { command: 'name', by: BY, ok: 'boolean', ms: 'ms' },
  },
  'message.sent': { what: 'You said or typed something, and whether an instant command or the agent took it. Never what you said.', props: { via: VIA, to: { enum: ['instant', 'agent'] } } },
  'agent.run': {
    what: 'An agent started working, which kind (Claude Code, Codex…), and whether on this computer or another one over SSH. Never which computer.',
    props: { harness: 'name', on: { enum: ['this', 'ssh'] } },
  },
  'computer.added': { what: 'You added another computer for agents to work on. Never its name or address.', props: {} },
  'connection.connected': { what: 'A tool you use got connected: which of mine’s services, or “own”. Never your account.', props: { service: 'name', kind: { enum: ['mcp', 'api', 'local'] } } },
  'ability.approved': { what: 'You approved something an agent made.', props: { kind: { enum: ['command', 'widget', 'source', 'route', 'grant', 'reaction', 'phone'] } } },
  'appearance.changed': { what: 'You switched light, dark or system.', props: { mode: { enum: ['light', 'dark', 'system'] } } },
} as const satisfies Record<string, EventDef>

export type EventName = keyof typeof EVENTS
export const EVENT_NAMES = Object.keys(EVENTS) as EventName[]
export const isEventName = (n: unknown): n is EventName => typeof n === 'string' && n in EVENTS

/** mine's own names are short and plain: "open-settings", "clock.native", "github". */
const OWN_NAME = /^[a-z0-9][a-z0-9._-]{0,47}$/

/** Keep only what the catalogue allows. Anything else, or anything odd, is left out. */
export function cleanProps(name: EventName, props: Record<string, unknown> = {}): Record<string, string | number | boolean> {
  const def: EventDef = EVENTS[name]
  const out: Record<string, string | number | boolean> = {}
  for (const [key, kind] of Object.entries(def.props)) {
    const v = props[key]
    if (v == null) continue
    if (kind === 'count' || kind === 'ms') {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = Math.round(v)
    } else if (kind === 'boolean') {
      if (typeof v === 'boolean') out[key] = v
    } else if (kind === 'version') {
      if (typeof v === 'string' && /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v)) out[key] = v
    } else if (kind === 'name') {
      if (typeof v === 'string') out[key] = OWN_NAME.test(v) ? v : 'own'
    } else if (typeof v === 'string' && kind.enum.includes(v)) out[key] = v
  }
  return out
}

/** One event as it's sent. */
export type UsageEvent = { event: EventName; at: number; props: Record<string, string | number | boolean> }

/**
 * How events reach a destination.
 * - posthog: PostHog's batch endpoint (url like https://us.i.posthog.com/batch/), with the project's key.
 * - json: a POST of { events: [...] } to the address, with the connection's own headers.
 */
export type RouteFormat = 'posthog' | 'json'

export type RouteDef = {
  id: string
  /** What the person sees: "PostHog: mine product". */
  name: string
  format: RouteFormat
  /** Where events go. Its host must be one of the connection's own. */
  url: string
  /** The connection whose hosts (and, for json, headers) it uses. mine's own routes have none. */
  connection?: string
  /** PostHog's project key. {{@field}} reads it from the connection. */
  key?: string
  /** Which events, or ["*"] for all of them. */
  events: string[]
}

export type RouteInfo = RouteDef & {
  /** The person said yes to this exact route. Until then it gets nothing. */
  approved: boolean
  /** One of mine's own the person said no to. It stays off until they say yes. */
  declined?: boolean
  by: 'person' | 'agent' | 'mine'
  sent?: number
  lastSent?: number
  lastError?: string
}

export type EventsState = {
  /** Every event mine can send, and what it carries. */
  catalogue: { name: EventName; what: string; props: string[] }[]
  routes: RouteInfo[]
  /** Off: nothing goes anywhere, whatever's approved. */
  paused: boolean
  /** The last few events, as they were (or would have been) sent, so the person can see for themselves. */
  recent: UsageEvent[]
}

export const routeWants = (r: Pick<RouteDef, 'events'>, name: string) => r.events.includes('*') || r.events.includes(name)
