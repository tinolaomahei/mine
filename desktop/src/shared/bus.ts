// Events: small named things that happen ("lights.toggle"), which anything in
// mine can send and anything can listen for: pages on the person's phone,
// widgets, commands, agents and reactions. They're made up as they're needed,
// with whatever data they carry. (shared/events.ts is something else: mine's
// own usage events, a fixed list the person may share.)

export type BusFrom = { kind: 'phone' | 'widget' | 'command' | 'agent' | 'reaction'; id?: string; name?: string }

export type BusEvent = {
  id: string
  name: string
  data: Record<string, unknown>
  from: BusFrom
  at: number
}

export const EVENT_NAME = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$/
export const EVENT_MAX = 64 * 1024

/** A name to listen for: one event, everything under a prefix ("lights.*"), or everything ("*"). */
export const isPattern = (p: unknown): p is string => typeof p === 'string' && p.length <= 80 && (p === '*' || EVENT_NAME.test(p.replace(/\.\*$/, '')))

export const eventFits = (pattern: string, name: string) => pattern === '*' || pattern === name || (pattern.endsWith('.*') && name.startsWith(pattern.slice(0, -1)))
