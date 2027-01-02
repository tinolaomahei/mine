import type { HarnessId } from './ipc'

// Who and where the person talks in mine: agents they've made, and the channels
// of each workspace. A workspace is a group of Screens (spacesOf in menu.ts),
// and each screen is a channel of it, with its own board of widgets, folder,
// theme and connections. Everything here is plain data on this computer
// (userData/team.json), and names the screen it was made on rather than the
// group, so moving a screen to another workspace takes what's on it along. A
// channel, and the direct messages with one agent, is each a single lasting
// conversation, kept with the rest of them under the id it's given here.

/** Someone the person made: a name, a role and how to behave, run by one of the agent CLIs on this computer. */
export type TeamAgent = {
  id: string
  name: string
  /** What @ finds them by. Unique, lowercase. */
  handle: string
  /** What they do, in a few words. */
  role?: string
  /** How they should work and speak. */
  instructions?: string
  /** The agent CLI that runs them. Unset: whichever mine is using. */
  harness?: HarnessId
  /** The colour of their picture, as a hue in degrees. */
  hue: number
  /** A screen of the workspace they're in. Unset: every workspace. */
  workspace?: string
  createdAt: number
  updatedAt: number
}

export type Channel = {
  id: string
  /** The screen it works on. */
  workspace: string
  /** The screen's own name, for its main channel (kept in step in App.tsx). */
  name: string
  /** The screen's own conversation: the channel the person sees by the screen's name. Others on it came before screens were channels. */
  main?: true
  topic?: string
  /** Who's in it. The first answers when nobody is @mentioned; with no one here, mine does. */
  agents: string[]
  /** The conversation that is this channel. */
  conversation: string
  createdAt: number
}

/** The lasting conversation with one agent in one workspace, and the screen it works on. */
export type DirectMessages = { workspace: string; agent: string; conversation: string }

export type Team = { agents: TeamAgent[]; channels: Channel[]; dms: DirectMessages[] }

export const NO_TEAM: Team = { agents: [], channels: [], dms: [] }

/** mine itself: always there, in every workspace, with no instructions of its own. */
export const MINE = 'mine'
export const MINE_AGENT: TeamAgent = { id: MINE, name: 'mine', handle: 'mine', role: 'Your everyday agent', hue: 0, createdAt: 0, updatedAt: 0 }

/** Handles that already mean something after an "@" (renderer lib/mentions.ts). */
const TAKEN = new Set([MINE, 'screenshot', 'camera'])

export const LIMITS = { name: 40, role: 80, instructions: 8000, topic: 200, agents: 100, channels: 1000, dms: 2000 } as const

/** The colours an agent's picture can be. */
export const HUES = [15, 55, 95, 150, 195, 240, 290, 335] as const

const ID = /^[A-Za-z0-9_-]{1,64}$/
const CONVERSATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HARNESSES: readonly string[] = ['pi', 'claude', 'codex', 'gemini', 'opencode', 'goose', 'cursor'] satisfies HarnessId[]

/** "Front End" → "front-end". */
export const channelName = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.name)

/** A name that isn't one of `taken`, with a number after it if it has to. */
export function unused(name: string, taken: Set<string>) {
  if (!taken.has(name)) return name
  for (let k = 2; ; k++) if (!taken.has(`${name}-${k}`)) return `${name}-${k}`
}

/** What @ finds an agent called this by, different from everyone else's. */
export function handleFor(name: string, others: TeamAgent[]) {
  const plain = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, LIMITS.name)
  return unused(plain || 'agent', new Set([...TAKEN, ...others.map((a) => a.handle)]))
}

/** What mine used to call the first channel of every screen, and say it was for. */
const FIRST = { name: 'general', topic: 'Anything and everything in this workspace' }
/** As long as a screen's name can be. */
const SCREEN_NAME = 60

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** A team from anywhere (the window, a file, a backup), made safe: known shapes only, every id and handle once. */
export function cleanTeam(raw: unknown): Team {
  const t = (raw ?? {}) as Record<string, unknown>
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []).map((x) => (x ?? {}) as Record<string, unknown>)

  const agents: TeamAgent[] = []
  for (const a of list(t.agents, LIMITS.agents)) {
    const name = text(a.name, LIMITS.name)
    if (typeof a.id !== 'string' || !ID.test(a.id) || a.id === MINE || !name || agents.some((x) => x.id === a.id)) continue
    const role = text(a.role, LIMITS.role)
    const instructions = text(a.instructions, LIMITS.instructions)
    agents.push({
      id: a.id,
      name,
      handle: handleFor(text(a.handle, LIMITS.name) || name, agents),
      ...(role ? { role } : {}),
      ...(instructions ? { instructions } : {}),
      ...(typeof a.harness === 'string' && HARNESSES.includes(a.harness) ? { harness: a.harness as HarnessId } : {}),
      hue: Math.max(0, Math.min(360, Math.round(Number(a.hue)) || 0)),
      ...(typeof a.workspace === 'string' && ID.test(a.workspace) ? { workspace: a.workspace } : {}),
      createdAt: Number(a.createdAt) || Date.now(),
      updatedAt: Number(a.updatedAt) || Date.now(),
    })
  }

  const ids = new Set<string>()
  const used = new Set<string>()
  const channels: Channel[] = []
  for (const c of list(t.channels, LIMITS.channels)) {
    const main = c.main === true && !channels.some((x) => x.main && x.workspace === c.workspace)
    const name = main ? text(c.name, SCREEN_NAME) : channelName(text(c.name, LIMITS.name))
    if (typeof c.id !== 'string' || !ID.test(c.id) || ids.has(c.id) || !name) continue
    if (typeof c.workspace !== 'string' || !ID.test(c.workspace)) continue
    if (typeof c.conversation !== 'string' || !CONVERSATION.test(c.conversation) || used.has(c.conversation)) continue
    ids.add(c.id)
    used.add(c.conversation)
    const topic = text(c.topic, LIMITS.topic)
    channels.push({
      id: c.id,
      workspace: c.workspace,
      name,
      ...(main ? { main } : {}),
      ...(topic ? { topic } : {}),
      agents: Array.isArray(c.agents) ? [...new Set(c.agents.filter((x): x is string => typeof x === 'string' && ID.test(x)))].slice(0, LIMITS.agents) : [],
      conversation: c.conversation,
      createdAt: Number(c.createdAt) || Date.now(),
    })
  }

  // from before screens were channels: a screen's #general is its own conversation
  for (const c of channels) {
    if (c.name !== FIRST.name || c.main || channels.some((x) => x.main && x.workspace === c.workspace)) continue
    c.main = true
    if (c.topic === FIRST.topic) delete c.topic
  }

  const dms: DirectMessages[] = []
  for (const d of list(t.dms, LIMITS.dms)) {
    if (typeof d.workspace !== 'string' || !ID.test(d.workspace) || typeof d.agent !== 'string' || !ID.test(d.agent)) continue
    if (typeof d.conversation !== 'string' || !CONVERSATION.test(d.conversation) || used.has(d.conversation)) continue
    if (dms.some((x) => x.workspace === d.workspace && x.agent === d.agent)) continue
    used.add(d.conversation)
    dms.push({ workspace: d.workspace, agent: d.agent, conversation: d.conversation })
  }
  return { agents, channels, dms }
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The agents a message calls on, in the order it names them: "@nova", or
 * spoken, where there's no "@" to say, at its start ("Nova, …", "ask Nova to …").
 * What the person quoted ("> …") calls on nobody.
 */
export function calledIn(message: string, agents: TeamAgent[]): TeamAgent[] {
  const own = message.replace(/^>.*$/gm, '')
  const out: TeamAgent[] = []
  for (const m of own.matchAll(/(?:^|[\s(])@([a-z][a-z0-9-]*)/gi)) {
    const handle = m[1].toLowerCase().replace(/-+$/, '')
    const a = agents.find((x) => x.handle === handle)
    if (a && !out.includes(a)) out.push(a)
  }
  if (out.length) return out
  const spoken = agents.find((a) => {
    const name = escaped(a.name)
    return new RegExp(`^\\s*(?:(?:hey|hi|ok|okay)[ ,]+${name}(?![\\p{L}\\p{N}])|(?:ask|tell)\\s+${name}\\s+(?:to|about|if|whether|for|what|how|why)\\b|${name}\\s*[,:])`, 'iu').test(own)
  })
  return spoken ? [spoken] : []
}
