import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { validDestination, type Computer } from '@shared/computers'
import { which } from '../harness/resolve'

// Reaching another computer with the OpenSSH already on this one (built into
// Windows 10 and later, macOS and Linux). mine keeps no passwords or keys:
// the person's own keys, ssh-agent and ~/.ssh/config (aliases, ProxyJump,
// Tailscale) do the signing in, exactly as `ssh` in a terminal would.
//
// Nothing here goes through a local shell: ssh is started with an argument
// list. On the far side, every script is fed to `sh -s` on stdin, and every
// value in it is single-quoted, so what the person says is never read as code.

export function sshPath(): string | null {
  return which('ssh') ?? (process.platform === 'win32' && existsSync('C:\\Windows\\System32\\OpenSSH\\ssh.exe') ? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' : null)
}

const keygenPath = () => which('ssh-keygen') ?? (process.platform === 'win32' && existsSync('C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe') ? 'C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe' : null)

/** A value for a POSIX shell, quoted so nothing in it is special. */
export function sq(s: string): string {
  if (s.includes('\0')) throw new Error('That has a character no command can take.')
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/** A heredoc delimiter that doesn't appear in the text. */
export function delimiter(text: string): string {
  for (;;) {
    const d = `MINE_${randomBytes(8).toString('hex')}`
    if (!text.includes(d)) return d
  }
}

/** Tests point ssh at a config of their own (like MINE_USER_DATA), so they never touch the person's. */
const configArgs = () => (process.env.MINE_SSH_CONFIG ? ['-F', process.env.MINE_SSH_CONFIG] : [])

/** The options every connection gets: never ask for anything, never hang, forward nothing it wasn't asked to. */
export function baseArgs(c: Computer, extra: string[] = []): string[] {
  if (!validDestination(c.destination)) throw new Error(`${c.destination} isn’t an address ssh can use.`)
  return [
    ...configArgs(),
    '-T',
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=12',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'ForwardAgent=no',
    '-o', 'ForwardX11=no',
    '-o', 'LogLevel=ERROR',
    ...(c.port ? ['-p', String(c.port)] : []),
    ...extra,
    c.destination,
  ]
}

/**
 * Set up a remote shell for mine's scripts: the PATH the person's login shell
 * has (where agents are usually installed), plus the usual install folders.
 */
export const PREAMBLE = `
__lp=$("\${SHELL:-/bin/sh}" -lc env 2>/dev/null </dev/null | sed -n 's/^PATH=//p' | tail -n 1)
[ -n "$__lp" ] && PATH="$__lp:$PATH"
for __d in "$HOME/.local/bin" "$HOME/.claude/local" "$HOME/.npm-global/bin" "$HOME/.bun/bin" "$HOME/.volta/bin" "$HOME/.cargo/bin" /usr/local/bin /opt/homebrew/bin; do
  case ":$PATH:" in *":$__d:"*) ;; *) [ -d "$__d" ] && PATH="$PATH:$__d" ;; esac
done
for __d in "$HOME"/.nvm/versions/node/*/bin; do [ -d "$__d" ] && PATH="$PATH:$__d"; done
export PATH
`

/** What went wrong reaching a computer, in words, with what to do about it. */
export function explain(stderr: string, code: number | null): { message: string; hint?: string; untrusted?: boolean; changed?: boolean } {
  const s = stderr.trim()
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key for .* has changed|host key .*mismatch/i.test(s))
    return {
      message: 'Its host key has changed since this computer last connected.',
      hint: 'That can mean the machine was rebuilt, or that something is in the way. If you know it was rebuilt, remove its old line from known_hosts (ssh-keygen -R <host>) and try again.',
      changed: true,
    }
  if (/Host key verification failed|No .* host key is known/i.test(s)) return { message: 'This computer hasn’t connected to it before.', untrusted: true }
  if (/Permission denied/i.test(s))
    return {
      message: 'It turned down the sign-in.',
      hint: 'mine signs in with your SSH keys, never a password. Put your public key on it (ssh-copy-id, or add it to ~/.ssh/authorized_keys) and check `ssh <destination>` works in a terminal without asking anything.',
    }
  if (/Could not resolve hostname|Name or service not known|nodename nor servname/i.test(s)) return { message: 'There’s no computer by that name.', hint: 'Check the address, or the Host entry in ~/.ssh/config.' }
  if (/Connection refused/i.test(s)) return { message: 'It refused the connection.', hint: 'Is an SSH server running on it, on that port?' }
  if (/timed out|Operation timed out|No route to host|Network is unreachable/i.test(s)) return { message: 'It didn’t answer.', hint: 'Is it switched on and reachable from this network?' }
  const last = s.split(/\r?\n/).filter(Boolean).slice(-3).join('\n')
  return { message: last || (code === null ? 'The connection stopped.' : `ssh stopped with code ${code}.`) }
}

// --- one long-lived shell per computer, for quick calls (files, checks) ---------

type Pending = { resolve: (r: ExecResult) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
export type ExecResult = { code: number; stdout: Buffer; stderr: string }

export class RemoteError extends Error {
  constructor(
    message: string,
    public hint?: string,
    public untrusted = false,
  ) {
    super(message)
  }
}

const IDLE = 5 * 60_000

class Session {
  private child: ChildProcess | undefined
  private ready: Promise<string> | undefined
  private pending = new Map<string, Pending>()
  private buf = ''
  private stderr = ''
  private idle: NodeJS.Timeout | undefined
  os = ''

  constructor(private c: Computer) {}

  private start(): Promise<string> {
    const ssh = sshPath()
    if (!ssh) return Promise.reject(new RemoteError('This computer has no ssh.', 'Install OpenSSH: on Windows it’s an optional feature called OpenSSH Client.'))
    const child = spawn(ssh, [...baseArgs(this.c, ['-o', 'ClearAllForwardings=yes']), 'sh', '-s'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    this.buf = ''
    this.stderr = ''
    child.stdin!.on('error', () => {})
    child.stdout!.setEncoding('utf8')
    child.stderr!.setEncoding('utf8')
    child.stderr!.on('data', (d: string) => (this.stderr = (this.stderr + d).slice(-4000)))
    const ready = new Promise<string>((ok, fail) => {
      child.stdout!.on('data', (d: string) => {
        this.buf += d
        let nl: number
        while ((nl = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, nl).replace(/\r$/, '')
          this.buf = this.buf.slice(nl + 1)
          if (line.startsWith('MINE-READY ')) {
            this.os = line.slice(11).trim()
            ok(this.os)
          } else if (line.startsWith('MINE-END ')) this.settle(line)
        }
      })
      child.on('error', (err) => fail(new RemoteError(`Couldn’t start ssh: ${err.message}`)))
      child.on('close', (code) => {
        const why = explain(this.stderr, code)
        const err = new RemoteError(why.message, why.hint, !!why.untrusted)
        fail(err)
        for (const p of this.pending.values()) {
          clearTimeout(p.timer)
          p.reject(err)
        }
        this.pending.clear()
        if (this.child === child) {
          this.child = undefined
          this.ready = undefined
        }
      })
    })
    child.stdin!.write(
      `${PREAMBLE}
__mt=$(mktemp -d 2>/dev/null || mktemp -d -t mine) || exit 90
trap 'rm -rf "$__mt"' EXIT
if printf YQ== | base64 -d >/dev/null 2>&1; then __b64d='base64 -d'; else __b64d='base64 -D'; fi
printf 'MINE-READY %s\\n' "$(uname -s)"
`,
    )
    // a connection that neither gets going nor fails (a login shell waiting on something) gives up
    const timer = setTimeout(() => {
      if (this.child === child) {
        this.stderr ||= 'It connected but never got going. Check that logging in there doesn’t wait for anything (a prompt in your shell profile).'
        child.kill()
      }
    }, 30_000)
    void ready.then(
      () => clearTimeout(timer),
      () => clearTimeout(timer),
    )
    return ready
  }

  private settle(line: string) {
    const [, id, code, out = '', err = ''] = line.split(' ')
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    clearTimeout(p.timer)
    p.resolve({ code: Number(code), stdout: Buffer.from(out, 'base64'), stderr: Buffer.from(err, 'base64').toString('utf8') })
  }

  /** Run a script there. Its stdin is empty unless the script brings its own (a heredoc). */
  async exec(script: string, timeout = 20_000): Promise<ExecResult> {
    if (!this.ready) this.ready = this.start()
    await this.ready
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.close(), IDLE)
    const id = randomBytes(6).toString('hex')
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new RemoteError('It took too long to answer.'))
        // whatever it's stuck on would hold up everything after it
        this.close()
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.child!.stdin!.write(
        // a subshell, so a script's own `exit` ends only the script
        `__r() (
${script}
)
__r </dev/null >"$__mt/o" 2>"$__mt/e"; __c=$?
printf 'MINE-END %s %s ' ${id} "$__c"; base64 <"$__mt/o" | tr -d '\\n'; printf ' '; base64 <"$__mt/e" | tr -d '\\n'; printf '\\n'
`,
      )
    })
  }

  close() {
    clearTimeout(this.idle)
    const child = this.child
    this.child = undefined
    this.ready = undefined
    if (child) {
      child.stdin?.end()
      child.kill()
    }
  }
}

const sessions = new Map<string, Session>()

/** The computer's shell, started on first use and closed after a while unused. */
export function session(c: Computer): Session {
  const key = `${c.id}\0${c.destination}\0${c.port ?? ''}`
  for (const [k, s] of sessions) if (k.startsWith(`${c.id}\0`) && k !== key) (s.close(), sessions.delete(k))
  let s = sessions.get(key)
  if (!s) sessions.set(key, (s = new Session(c)))
  return s
}

export function closeSession(id: string) {
  for (const [k, s] of sessions)
    if (k.startsWith(`${id}\0`)) {
      s.close()
      sessions.delete(k)
    }
}

export function closeAllSessions() {
  for (const s of sessions.values()) s.close()
  sessions.clear()
}

/** Run a script and get its stdout as text, or throw with what it printed to stderr. */
export async function run(c: Computer, script: string, timeout?: number): Promise<string> {
  const r = await session(c).exec(script, timeout)
  if (r.code !== 0) throw new RemoteError(r.stderr.trim().split(/\r?\n/).slice(-3).join('\n') || `It stopped with code ${r.code}.`)
  return r.stdout.toString('utf8')
}

// --- host keys ----------------------------------------------------------------------

function execOut(file: string, args: string[], timeout = 20_000): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) =>
      done({ code: !err ? 0 : typeof err.code === 'number' ? err.code : null, stdout: String(stdout), stderr: String(stderr) }),
    )
  })
}

/** ssh's own view of a destination, after ~/.ssh/config: hostname, port, user, known_hosts files. */
async function effective(c: Computer): Promise<Record<string, string>> {
  const ssh = sshPath()
  if (!ssh) return {}
  const r = await execOut(ssh, [...configArgs(), '-G', ...(c.port ? ['-p', String(c.port)] : []), c.destination], 8000)
  const out: Record<string, string> = {}
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.match(/^(\S+)\s+(.*)$/)
    if (m && !(m[1] in out)) out[m[1].toLowerCase()] = m[2]
  }
  return out
}

const keyFile = (p: string) => p.replace(/^~(?=[\\/]|$)/, homedir()).replace(/^%d(?=[\\/])/, homedir())
const quotedOpt = (p: string) => `"${p.replace(/\\/g, '/')}"`

/**
 * Connect once without checking the host key, into a file of mine's own, to
 * read what key the computer shows. Nothing is trusted by this: the person
 * compares the fingerprint and clicks Trust, and only then does it go in
 * their known_hosts.
 */
export async function scanHostKey(c: Computer): Promise<{ fingerprints: string[]; lines: string }> {
  const ssh = sshPath()
  const keygen = keygenPath()
  if (!ssh || !keygen) throw new RemoteError('This computer has no ssh.')
  const dir = mkdtempSync(join(tmpdir(), 'mine-hostkey-'))
  const file = join(dir, 'known_hosts')
  try {
    await execOut(
      ssh,
      [
        ...configArgs(),
        '-o', 'BatchMode=yes',
        '-o', 'StrictHostKeyChecking=no',
        '-o', `UserKnownHostsFile=${quotedOpt(file)}`,
        '-o', 'ConnectTimeout=12',
        '-o', 'ClearAllForwardings=yes',
        '-o', 'ForwardAgent=no',
        '-o', 'LogLevel=ERROR',
        ...(c.port ? ['-p', String(c.port)] : []),
        c.destination,
        'exit',
      ],
      25_000,
    )
    if (!existsSync(file)) throw new RemoteError('It didn’t show a host key.', 'Check the address and that an SSH server is running on it.')
    const lines = readFileSync(file, 'utf8')
    const fp = await execOut(keygen, ['-l', '-f', file])
    const fingerprints = fp.stdout
      .split(/\r?\n/)
      .map((l) => l.match(/^(\d+)\s+(\S+)\s+.*\((\w+)\)\s*$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => `${m[3]} ${m[2]}`)
    if (!fingerprints.length) throw new RemoteError('Couldn’t read its host key.')
    return { fingerprints, lines }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The person checked the fingerprint and clicked Trust: add the keys where ssh will look for them. */
export async function trustHostKey(c: Computer, expected: string[]): Promise<void> {
  const seen = await scanHostKey(c)
  // the key must still be the one they saw, or nothing is added
  if (seen.fingerprints.slice().sort().join('\n') !== expected.slice().sort().join('\n'))
    throw new RemoteError('Its host key changed while you were looking at it, so it wasn’t trusted.', 'Check again before trusting it.')
  const cfg = await effective(c)
  const first = (cfg.userknownhostsfile ?? '~/.ssh/known_hosts').split(/\s+/)[0].replace(/^"|"$/g, '')
  const target = keyFile(first)
  mkdirSync(dirname(target), { recursive: true })
  const text = seen.lines.endsWith('\n') ? seen.lines : seen.lines + '\n'
  const before = existsSync(target) ? readFileSync(target, 'utf8') : ''
  appendFileSync(target, (before && !before.endsWith('\n') ? '\n' : '') + text, { mode: 0o600 })
}
