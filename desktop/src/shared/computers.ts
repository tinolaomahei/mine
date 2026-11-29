// Computers mine can work on: this one, and any the person reaches over SSH
// (a box at home, a friend's machine, a small Linux server in the cloud).
//
// A folder on another computer is written as one location string,
// ssh://<computer id><absolute path>, e.g. ssh://devbox/home/tino/code. It
// goes wherever a folder already goes (settings, a screen's folder, a saved
// conversation, a permission rule), so the computer travels with the folder.

export type Computer = {
  /** Short and fixed once made: devbox, home-server. It's what goes in a location. */
  id: string
  /** What the person calls it. */
  name: string
  /** What `ssh` is given: user@host, a host, or an alias from ~/.ssh/config. */
  destination: string
  port?: number
}

/** What mine last found out about reaching a computer. */
export type ComputerStatus =
  | { state: 'unknown' }
  | { state: 'checking' }
  | { state: 'ok'; os: string; home: string; agents: string[]; checkedAt: number }
  /** Its host key isn't one this computer knows yet: the person checks the fingerprint and trusts it. */
  | { state: 'untrusted'; fingerprints: string[] }
  | { state: 'error'; message: string; hint?: string }

export type ComputerInfo = Computer & { status: ComputerStatus }

export type ComputersState = {
  computers: ComputerInfo[]
  /** Where the system's ssh is, or null when this computer has none. */
  ssh: string | null
}

export const COMPUTER_ID = /^[a-z0-9][a-z0-9-]{0,31}$/

/** ssh destinations: user@host, host, an alias, an IPv6 address in brackets. Never something ssh would read as an option. */
export const DESTINATION = /^(?:[A-Za-z0-9._%+-]+@)?(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.%a-z]+\])$/

export const validDestination = (d: string) => DESTINATION.test(d) && !d.startsWith('-') && !d.includes('@-')

const PREFIX = 'ssh://'

export type Location = { computer: null; path: string } | { computer: string; path: string }

export const isRemote = (loc: string | null | undefined): boolean => typeof loc === 'string' && loc.startsWith(PREFIX)

/** Split a location into its computer (null for this one) and its path. */
export function parseLocation(loc: string): Location {
  if (!loc.startsWith(PREFIX)) return { computer: null, path: loc }
  const rest = loc.slice(PREFIX.length)
  const cut = rest.indexOf('/')
  const computer = cut < 0 ? rest : rest.slice(0, cut)
  const path = cut < 0 ? '/' : rest.slice(cut) || '/'
  return { computer, path }
}

export const locationOf = (computer: string | null, path: string) => (computer ? `${PREFIX}${computer}${path.startsWith('/') ? path : `/${path}`}` : path)

/** The computer a location is on, or null for this one. */
export const computerOf = (loc: string | null | undefined) => (loc ? parseLocation(loc).computer : null)

/** A POSIX path's parent, or undefined at the top. */
export function posixParent(path: string): string | undefined {
  if (path === '/' || !path) return undefined
  const trimmed = path.replace(/\/+$/, '')
  const cut = trimmed.lastIndexOf('/')
  return cut <= 0 ? '/' : trimmed.slice(0, cut)
}

export const posixJoin = (dir: string, name: string) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

/** devbox:~/code, for showing a location to the person. Local paths come back as they are. */
export function showLocation(loc: string, names: Record<string, string> = {}, home?: Record<string, string>): string {
  const { computer, path } = parseLocation(loc)
  if (!computer) return loc
  const h = home?.[computer]
  const p = h && (path === h || path.startsWith(h + '/')) ? '~' + path.slice(h.length) : path
  return `${names[computer] ?? computer}:${p}`
}

/** An id from a name: "Dev box" → dev-box, unique among those taken. */
export function computerId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'computer'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}
