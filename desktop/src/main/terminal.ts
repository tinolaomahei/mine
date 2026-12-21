import { execFile, spawn as spawnChild } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { clipboard, ipcMain, type BrowserWindow } from 'electron'
import type { IPty } from 'node-pty'
import type { Answer } from '@shared/ipc'
import { parseLocation, validDestination } from '@shared/computers'
import type { OutsideTerminal, ShellInfo, TerminalExit, TerminalsInfo, TerminalStarted } from '@shared/terminal'
import { which } from './harness/resolve'
import { getSettings, setSettings } from './settings'
import { computersState, getComputer } from './remote/computers'
import { sq, sshPath } from './remote/ssh'

// The terminal drawer's shells. Each runs in a pseudo-terminal (node-pty) and
// the window draws it with xterm.js. A shell is only ever one mine found here
// (picked by its id), started with an argument list in a folder that exists.
// Only the window's keystrokes reach one: no command, MCP tool or pipe writes
// to a shell, so an agent can't use the drawer to run what wasn't approved.

const isWin = process.platform === 'win32'

type Found = ShellInfo & { file: string; args: string[] }

let found: Found[] | undefined
let finding: Promise<Found[]> | undefined

const live = new Map<string, IPty>()
let getWin: () => BrowserWindow | undefined = () => undefined

const exists = (p: string | undefined): p is string => !!p && existsSync(p)
/** It's there, even as a link stat can't follow (an app alias). */
const linked = (p: string) => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** WSL's distributions, as `wsl -l -q` names them (it answers in UTF-16). */
function wslDistros(wsl: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(wsl, ['-l', '-q'], { encoding: 'buffer', timeout: 4000, windowsHide: true }, (err, out) => {
      if (err) return resolve([])
      const text = out.toString('utf16le').replace(/\0/g, '')
      resolve(
        text
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && /^[\w.-]+$/.test(s) && !/^docker-desktop/i.test(s)),
      )
    })
  })
}

async function findShells(): Promise<Found[]> {
  const out: Found[] = []
  if (isWin) {
    const sys = process.env.SystemRoot ?? 'C:\\Windows'
    const pf = process.env.ProgramFiles ?? 'C:\\Program Files'
    const pwsh = which('pwsh') ?? [join(pf, 'PowerShell', '7', 'pwsh.exe'), join(pf, 'PowerShell', '7-preview', 'pwsh.exe')].find(exists)
    if (pwsh) out.push({ id: 'pwsh', name: 'PowerShell', kind: 'pwsh', file: pwsh, args: ['-NoLogo'] })
    const ps = join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (exists(ps)) out.push({ id: 'powershell', name: pwsh ? 'Windows PowerShell' : 'PowerShell', kind: 'powershell', file: ps, args: ['-NoLogo'] })
    const gitBash = [join(pf, 'Git', 'bin', 'bash.exe'), join(process.env['ProgramFiles(x86)'] ?? '', 'Git', 'bin', 'bash.exe'), join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'bin', 'bash.exe')].find(exists)
    if (gitBash) out.push({ id: 'gitbash', name: 'Git Bash', kind: 'gitbash', file: gitBash, args: ['--login', '-i'] })
    const cmd = process.env.ComSpec && exists(process.env.ComSpec) ? process.env.ComSpec : join(sys, 'System32', 'cmd.exe')
    if (exists(cmd)) out.push({ id: 'cmd', name: 'Command Prompt', kind: 'cmd', file: cmd, args: [] })
    const nu = which('nu')
    if (nu) out.push({ id: 'nu', name: 'Nushell', kind: 'nu', file: nu, args: [] })
    const wsl = join(sys, 'System32', 'wsl.exe')
    if (exists(wsl)) for (const d of await wslDistros(wsl)) out.push({ id: `wsl:${d}`, name: d, kind: 'wsl', file: wsl, args: ['-d', d] })
  } else {
    const mine = process.env.SHELL
    const seen = new Set<string>()
    const add = (file: string | undefined, kind: ShellInfo['kind'], name: string, args: string[] = ['-l']) => {
      if (!exists(file) || seen.has(kind)) return
      seen.add(kind)
      out.push({ id: kind, name, kind, file, args })
    }
    const kindOf = (p: string): ShellInfo['kind'] => (/zsh$/.test(p) ? 'zsh' : /fish$/.test(p) ? 'fish' : /bash$/.test(p) ? 'bash' : /nu$/.test(p) ? 'nu' : 'sh')
    const names: Record<string, string> = { zsh: 'zsh', bash: 'bash', fish: 'fish', nu: 'Nushell', sh: 'sh' }
    if (mine) add(mine, kindOf(mine), names[kindOf(mine)], kindOf(mine) === 'nu' ? [] : ['-l'])
    add(['/bin/zsh', '/usr/bin/zsh'].find(exists), 'zsh', 'zsh')
    add(['/bin/bash', '/usr/bin/bash'].find(exists), 'bash', 'bash')
    add(which('fish'), 'fish', 'fish')
    add(which('nu'), 'nu', 'Nushell', [])
    if (!out.length) add('/bin/sh', 'sh', 'sh', [])
  }
  return out
}

async function shells(fresh = false): Promise<Found[]> {
  if (found && !fresh) return found
  finding ??= findShells().then((s) => ((found = s), (finding = undefined), s))
  return finding
}

/** The person's other computers, each a shell over ssh. */
function remoteShells(): ShellInfo[] {
  if (!sshPath()) return []
  return computersState().computers.map((c) => ({ id: `ssh:${c.id}`, name: c.name, kind: 'ssh' as const }))
}

function outsideTerminals(): OutsideTerminal[] {
  const out: OutsideTerminal[] = []
  if (rioPath()) out.push({ id: 'rio', name: 'Rio' })
  if (wtPath()) out.push({ id: 'wt', name: 'Windows Terminal' })
  if (process.platform === 'darwin') {
    out.push({ id: 'terminal', name: 'Terminal' })
    if (existsSync('/Applications/iTerm.app')) out.push({ id: 'iterm', name: 'iTerm' })
  }
  return out
}

/** Windows Terminal is an app alias in WindowsApps: a link that isn't a plain file. */
function wtPath(): string | undefined {
  if (!isWin) return undefined
  const alias = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'wt.exe')
  return which('wt') ?? (linked(alias) ? alias : undefined)
}

function rioPath(): string | undefined {
  if (isWin) return which('rio') ?? [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Rio', 'rio.exe')].find(exists)
  if (process.platform === 'darwin' && existsSync('/Applications/Rio.app/Contents/MacOS/rio')) return '/Applications/Rio.app/Contents/MacOS/rio'
  return which('rio')
}

const best = (list: ShellInfo[]) =>
  (isWin ? ['pwsh', 'powershell', 'gitbash', 'cmd'] : [list[0]?.id]).map((id) => list.find((s) => s.id === id)).find(Boolean)?.id ?? list[0]?.id ?? ''

export async function terminalsInfo(): Promise<TerminalsInfo> {
  const list: ShellInfo[] = [...(await shells()).map(({ id, name, kind }) => ({ id, name, kind })), ...remoteShells()]
  const pick = getSettings().terminalShell
  return { shells: list, outside: outsideTerminals(), preferred: pick && list.some((s) => s.id === pick) ? pick : best(list) }
}

/** What the window may ask for a folder: one that exists here, else home. */
function folderHere(cwd: unknown): string {
  if (typeof cwd === 'string' && cwd && !parseLocation(cwd).computer && isDir(cwd)) return cwd
  const wd = getSettings().workdir
  return wd && !parseLocation(wd).computer && isDir(wd) ? wd : homedir()
}

function send(channel: string, value: unknown) {
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send(channel, value)
}

async function start(shellId: string, cwd: unknown, cols: number, rows: number): Promise<TerminalStarted> {
  const pty = await import('node-pty')
  const size = { cols: Math.max(10, Math.min(500, Math.floor(cols) || 80)), rows: Math.max(4, Math.min(300, Math.floor(rows) || 24)) }
  const env: Record<string, string> = { ...(process.env as Record<string, string>), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'mine' }
  // mine's own Electron settings shouldn't leak into the person's shell
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE

  let shell: ShellInfo
  let file: string
  let args: string[]
  let folder: string
  if (shellId.startsWith('ssh:')) {
    const c = getComputer(shellId.slice(4))
    const ssh = sshPath()
    if (!c || !ssh) throw new Error('That computer isn’t one mine knows.')
    if (!validDestination(c.destination)) throw new Error(`${c.destination} isn’t an address ssh can use.`)
    shell = { id: shellId, name: c.name, kind: 'ssh' }
    // a folder there, if the drawer was opened on one
    const loc = typeof cwd === 'string' ? parseLocation(cwd) : null
    const there = loc?.computer === c.id ? loc.path : null
    // only hosts the person already trusted: mine never says yes to a new key
    args = [
      ...(process.env.MINE_SSH_CONFIG ? ['-F', process.env.MINE_SSH_CONFIG] : []),
      '-t',
      '-o', 'StrictHostKeyChecking=yes',
      '-o', 'ForwardAgent=no',
      '-o', 'ForwardX11=no',
      '-o', 'ServerAliveInterval=15',
      ...(c.port ? ['-p', String(c.port)] : []),
      c.destination,
      ...(there ? [`cd ${sq(there)} 2>/dev/null; exec "\${SHELL:-sh}" -l`] : []),
    ]
    file = ssh
    folder = there ?? '~'
  } else {
    const s = (await shells()).find((x) => x.id === shellId) ?? (await shells(true)).find((x) => x.id === shellId)
    if (!s) throw new Error('That shell isn’t on this computer any more.')
    shell = { id: s.id, name: s.name, kind: s.kind }
    file = s.file
    args = s.args
    folder = folderHere(cwd)
    // WSL starts in its own home unless told where
    if (s.kind === 'wsl') args = [...args, '--cd', folder]
    if (s.kind === 'gitbash') env.CHERE_INVOKING = '1'
  }

  const p = pty.spawn(file, args, { name: 'xterm-256color', cwd: shell.kind === 'ssh' ? homedir() : folder, env, ...size, ...(isWin ? { useConpty: true } : {}) })
  const id = randomUUID()
  live.set(id, p)

  // batch output a little, so a flood of it is a few messages rather than thousands
  let buf = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    timer = undefined
    if (buf) send('terminal:data', { id, data: buf })
    buf = ''
  }
  p.onData((d) => {
    buf += d
    if (buf.length > 64 * 1024) flush()
    else timer ??= setTimeout(flush, 6)
  })
  p.onExit(({ exitCode }) => {
    if (timer) clearTimeout(timer)
    flush()
    live.delete(id)
    send('terminal:exit', { id, code: exitCode } satisfies TerminalExit)
  })
  return { id, shell, cwd: folder }
}

function openOutside(id: string, cwd: unknown): void {
  const folder = folderHere(cwd)
  const go = (file: string, args: string[]) => spawnChild(file, args, { cwd: folder, detached: true, stdio: 'ignore', windowsHide: false }).unref()
  switch (id) {
    case 'rio': {
      const rio = rioPath()
      if (!rio) throw new Error('Rio isn’t on this computer.')
      return go(rio, ['--working-dir', folder])
    }
    case 'wt': {
      const wt = wtPath()
      if (!wt) throw new Error('Windows Terminal isn’t on this computer.')
      return go(wt, ['-d', folder])
    }
    case 'terminal':
      return go('/usr/bin/open', ['-a', 'Terminal', folder])
    case 'iterm':
      return go('/usr/bin/open', ['-a', 'iTerm', folder])
  }
  throw new Error('mine doesn’t know that terminal.')
}

export function stopTerminals() {
  for (const p of live.values()) {
    try {
      p.kill()
    } catch {
      /* already gone */
    }
  }
  live.clear()
}

export function wireTerminal(win: () => BrowserWindow | undefined) {
  getWin = win
  // look early, so the first Ctrl+` opens straight away
  void shells()
  ipcMain.handle('terminal:info', async (_e, fresh?: boolean): Promise<TerminalsInfo> => {
    if (fresh) await shells(true)
    return terminalsInfo()
  })
  ipcMain.handle('terminal:start', async (_e, shell: string, cwd: unknown, cols: number, rows: number): Promise<Answer<TerminalStarted>> => {
    try {
      return { ok: true, value: await start(String(shell), cwd, Number(cols), Number(rows)) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.on('terminal:write', (_e, id: string, data: string) => {
    if (typeof data === 'string') live.get(String(id))?.write(data)
  })
  ipcMain.on('terminal:resize', (_e, id: string, cols: number, rows: number) => {
    const c = Math.floor(Number(cols))
    const r = Math.floor(Number(rows))
    if (c > 0 && r > 0 && c <= 500 && r <= 300) {
      try {
        live.get(String(id))?.resize(c, r)
      } catch {
        /* it ended as it was resized */
      }
    }
  })
  ipcMain.handle('terminal:kill', (_e, id: string) => {
    const p = live.get(String(id))
    if (!p) return
    try {
      p.kill()
    } catch {
      /* already gone */
    }
  })
  ipcMain.handle('terminal:prefer', (_e, shell: string) => {
    setSettings({ terminalShell: String(shell) })
  })
  // the window's own clipboard permission stays off; the drawer copies and pastes through here
  ipcMain.handle('terminal:clip-read', () => clipboard.readText())
  ipcMain.handle('terminal:clip-write', (_e, text: string) => {
    if (typeof text === 'string' && text) clipboard.writeText(text)
  })
  ipcMain.handle('terminal:outside', (_e, id: string, cwd: unknown): Answer => {
    try {
      openOutside(String(id), cwd)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
}
