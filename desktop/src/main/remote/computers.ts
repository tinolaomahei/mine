import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import type { Answer, HarnessInfo } from '@shared/ipc'
import {
  COMPUTER_ID,
  computerId,
  computerOf,
  locationOf,
  parseLocation,
  validDestination,
  type Computer,
  type ComputerInfo,
  type ComputersState,
  type ComputerStatus,
} from '@shared/computers'
import { ADAPTERS } from '../harness/registry'
import { emit } from '../events'
import { forgetKit } from './kit'
import { closeSession, RemoteError, run, scanHostKey, session, sq, sshPath, trustHostKey } from './ssh'

// The computers mine can work on besides this one, kept in computers.json.
// Only how to reach each is kept (an ssh destination and port); the signing
// in is the person's own ssh setup, so there's nothing secret here.

const file = () => join(app.getPath('userData'), 'computers.json')

let list: Computer[] | undefined
const status = new Map<string, ComputerStatus>()
/** What each computer has installed, from its last check. */
const found = new Map<string, { id: string; path: string; version?: string }[]>()
let getWin: () => BrowserWindow | undefined = () => undefined

function load(): Computer[] {
  if (list) return list
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8'))
    list = (Array.isArray(raw.computers) ? raw.computers : []).filter(
      (c: Computer) => c && COMPUTER_ID.test(c.id) && typeof c.name === 'string' && validDestination(String(c.destination)),
    )
  } catch {
    list = []
  }
  return list!
}

function save(next: Computer[]) {
  list = next
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify({ computers: next }, null, 2))
  changed()
}

export function computersState(): ComputersState {
  return { computers: load().map((c): ComputerInfo => ({ ...c, status: status.get(c.id) ?? { state: 'unknown' } })), ssh: sshPath() }
}

function changed() {
  getWin()?.webContents.send('computers:changed', computersState())
}

export function getComputer(id: string): Computer | undefined {
  return load().find((c) => c.id === id)
}

/** The computer a location is on. Throws if it's one mine doesn't know (any more). */
export function computerFor(loc: string): Computer {
  const id = computerOf(loc)
  const c = id ? getComputer(id) : undefined
  if (!c) throw new RemoteError(`mine doesn’t know the computer ${id} any more.`)
  return c
}

const setStatus = (id: string, s: ComputerStatus) => {
  status.set(id, s)
  changed()
}

const DETECT = (cmds: string[]) => `
printf 'OS\\t%s\\n' "$(uname -s)"
printf 'HOME\\t%s\\n' "$HOME"
for __c in ${cmds.map(sq).join(' ')}; do
  __p=$(command -v "$__c" 2>/dev/null) || __p=
  case "$__p" in /*) ;; *) continue ;; esac
  __v=$("$__p" --version 2>/dev/null </dev/null | head -n 1)
  printf 'AGENT\\t%s\\t%s\\t%s\\n' "$__c" "$__p" "$__v"
done
`

/** Connect, and find out what it is and which agents it has. */
export async function checkComputer(id: string): Promise<ComputerStatus> {
  const c = getComputer(id)
  if (!c) return { state: 'error', message: 'mine doesn’t know that computer.' }
  setStatus(id, { state: 'checking' })
  let s: ComputerStatus
  try {
    const out = await run(c, DETECT([...new Set(ADAPTERS.flatMap((a) => a.commands))]), 45_000)
    let os = ''
    let home = ''
    const agents: { id: string; path: string; version?: string }[] = []
    for (const line of out.split('\n')) {
      const [kind, a, b, v] = line.replace(/\r$/, '').split('\t')
      if (kind === 'OS') os = a
      else if (kind === 'HOME') home = a
      else if (kind === 'AGENT') {
        const m = v?.match(/\d+\.\d+(\.\d+)?/)
        agents.push({ id: a, path: b, version: m ? m[0] : v?.slice(0, 40) || undefined })
      }
    }
    found.set(id, agents)
    const names = ADAPTERS.filter((ad) => ad.commands.some((cmd) => agents.some((x) => x.id === cmd))).map((ad) => ad.name)
    s = { state: 'ok', os, home, agents: names, checkedAt: Date.now() }
  } catch (err) {
    const e = err as RemoteError
    if (e.untrusted) {
      try {
        const { fingerprints } = await scanHostKey(c)
        s = { state: 'untrusted', fingerprints }
      } catch (scanErr) {
        s = { state: 'error', message: (scanErr as Error).message, hint: (scanErr as RemoteError).hint }
      }
    } else s = { state: 'error', message: e.message, hint: e.hint }
  }
  setStatus(id, s)
  return s
}

/** The agents on a computer, shaped like the ones found here. Checks it first if mine hasn't yet. */
export async function remoteHarnesses(id: string, fresh = false): Promise<HarnessInfo[]> {
  if (fresh || !found.has(id)) await checkComputer(id)
  const have = found.get(id) ?? []
  return ADAPTERS.map((a): HarnessInfo => {
    const base = { id: a.id, name: a.name, vendor: a.vendor, blurb: a.blurb, streams: a.format !== 'text' }
    const hit = a.commands.map((cmd) => have.find((x) => x.id === cmd)).find(Boolean)
    return hit ? { ...base, found: true, path: hit.path, version: hit.version } : { ...base, found: false }
  })
}

/** Where an agent's program is on a computer, from its last check. */
export function remoteAgentPath(id: string, commands: string[]): string | undefined {
  const have = found.get(id) ?? []
  return commands.map((cmd) => have.find((x) => x.id === cmd)?.path).find(Boolean)
}

/** The computer's home folder, as a location. */
export async function remoteHome(c: Computer): Promise<string> {
  const s = status.get(c.id)
  if (s?.state === 'ok' && s.home) return locationOf(c.id, s.home)
  const home = (await run(c, 'printf %s "$HOME"')).trim()
  return locationOf(c.id, home || '/')
}

/**
 * Resolve a folder on a computer: ~, a path relative to `from`, or absolute.
 * Returns its location, or throws if there's no folder there.
 */
export async function remoteFolder(c: Computer, input: string, from?: string): Promise<string> {
  let p = input.trim().replace(/^["']|["']$/g, '')
  if (p.startsWith('ssh://')) p = parseLocation(p).path
  const target = p === '~' ? '"$HOME"' : p.startsWith('~/') ? `"$HOME"/${sq(p.slice(2))}` : sq(p || '.')
  const base = from && computerOf(from) === c.id ? sq(parseLocation(from).path) : '"$HOME"'
  const out = await run(c, `cd -- ${base} 2>/dev/null || cd
cd -- ${target} 2>/dev/null || { echo "There is no folder at ${p.replace(/["`$\\]/g, '')} on ${c.name.replace(/["`$\\]/g, '')}." >&2; exit 3; }
pwd`)
  return locationOf(c.id, out.trim().split('\n').pop() || '/')
}

/** Is there a folder at this location? Never throws; a computer that's away counts as there. */
export async function remoteFolderThere(loc: string): Promise<boolean> {
  const id = computerOf(loc)
  const c = id ? getComputer(id) : undefined
  if (!c) return false
  try {
    await run(c, `[ -d ${sq(parseLocation(loc).path)} ]`, 15_000)
    return true
  } catch (err) {
    // only a clear "not there" counts; a computer that's off may come back
    return !/stopped with code 1/.test((err as Error).message)
  }
}

export function wireComputers(win: () => BrowserWindow | undefined) {
  getWin = win
  ipcMain.handle('computers:list', () => computersState())
  ipcMain.handle('computers:add', (_e, input: { name?: string; destination?: string; port?: number }): Answer<ComputersState> => {
    const destination = String(input?.destination ?? '').trim()
    const name = String(input?.name ?? '').trim().slice(0, 60) || destination.replace(/^.*@/, '')
    if (!validDestination(destination)) return { ok: false, error: 'That isn’t an address ssh can use. Try user@host, a host name, or a Host from your ~/.ssh/config.' }
    const port = input?.port ? Number(input.port) : undefined
    if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) return { ok: false, error: 'The port should be a number from 1 to 65535.' }
    const all = load()
    const id = computerId(name, all.map((c) => c.id))
    save([...all, { id, name, destination, ...(port && port !== 22 ? { port } : {}) }])
    emit('computer.added', {})
    void checkComputer(id)
    return { ok: true, value: computersState() }
  })
  ipcMain.handle('computers:rename', (_e, id: string, name: string) => {
    const n = String(name ?? '').trim().slice(0, 60)
    if (n) save(load().map((c) => (c.id === id ? { ...c, name: n } : c)))
    return computersState()
  })
  ipcMain.handle('computers:remove', (_e, id: string) => {
    closeSession(id)
    status.delete(id)
    found.delete(id)
    forgetKit(id)
    save(load().filter((c) => c.id !== id))
    return computersState()
  })
  ipcMain.handle('computers:check', (_e, id: string) => checkComputer(String(id)))
  // only ever from the window: the person compared the fingerprint and clicked Trust
  ipcMain.handle('computers:trust', async (_e, id: string, fingerprints: string[]): Promise<Answer<ComputerStatus>> => {
    const c = getComputer(String(id))
    if (!c || !Array.isArray(fingerprints) || !fingerprints.length) return { ok: false, error: 'Nothing to trust.' }
    try {
      await trustHostKey(c, fingerprints.map(String))
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
    closeSession(c.id)
    return { ok: true, value: await checkComputer(c.id) }
  })
  ipcMain.handle('computers:home', async (_e, id: string): Promise<Answer<string>> => {
    const c = getComputer(String(id))
    if (!c) return { ok: false, error: 'mine doesn’t know that computer.' }
    try {
      return { ok: true, value: await remoteHome(c) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  // warm the connection to whichever computer's in use, so the first message isn't slow
  return { prewarm: (loc: string) => void (computerOf(loc) && getComputer(computerOf(loc)!) && session(getComputer(computerOf(loc)!)!).exec('true').catch(() => {})) }
}
