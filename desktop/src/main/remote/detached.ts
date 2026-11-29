import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { app } from 'electron'
import type { Computer } from '@shared/computers'
import { deleteSecrets, getSecret, setSecret } from '../secrets'
import { getComputer } from './computers'
import { baseArgs, delimiter, PREAMBLE, run, sq, sshPath } from './ssh'
import { HOOK_SH } from './kit'

// An agent on another computer that keeps going when this one sleeps, loses
// its network, or mine quits.
//
// The agent starts there on its own (setsid, nohup), in ~/.mine/runs/<run>/:
// its output goes to `out`, its errors to `err`, and `exit` appears when it
// ends. mine follows `out` over a separate ssh connection from a byte offset,
// which also forwards mine's tools for as long as it's connected. When that
// connection drops, the run carries on there and mine tries again, picking up
// at the byte it had reached; after mine restarts, it reads the run again from
// the start, so the conversation is rebuilt exactly.
//
// What's kept here (remote-runs.json) is where each run is and how far mine
// has read. Each run's token for mine's tools is kept encrypted, with secrets.

/** Stands in, in an agent's arguments, for files the launch script writes in the run's folder there. */
export const RUN_FILE = { mcp: '\u0001mine-run:mcp.json', settings: '\u0001mine-run:settings.json' } as const

export type DetachedRecord = {
  runId: string
  /** The conversation it belongs to, so it can be reopened after mine restarts. */
  conversationId?: string
  computer: string
  /** The folder it works in, there. */
  dir: string
  harness: string
  agent: string
  /** The port on the other computer's loopback that mine's tools are forwarded to (0: none). */
  remotePort: number
  /** How many bytes of its output mine has read. */
  offset: number
  /** "Keep going on your own": what needs a yes is allowed without asking. */
  alone: boolean
  startedAt: number
}

export type Sink = {
  /** More of the agent's own output. */
  data: (text: string) => void
  /** It went out of reach (true) or came back (false). It keeps working either way. */
  away: (away: boolean) => void
  /** It ended there: its exit code and the end of what it wrote to stderr. */
  end: (r: { code: number; err: string; gone?: boolean }) => void
  /** mine's tools for this run: called before each connection, with the remote port to forward (0: none). */
  forward?: () => Promise<number | undefined>
  /** Connected and following (with mine's tools forwarded, if they are). */
  ready?: () => void
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const runDir = (runId: string) => `"$HOME"/.mine/runs/${sq(runId)}`

// --- what's kept here ----------------------------------------------------------------

const file = () => join(app.getPath('userData'), 'remote-runs.json')
let records: Map<string, DetachedRecord> | undefined

function load() {
  if (records) return records
  records = new Map()
  try {
    for (const r of JSON.parse(readFileSync(file(), 'utf8')).runs ?? []) if (ID.test(r?.runId)) records.set(r.runId, r)
  } catch {
    /* none yet */
  }
  return records
}

let saveTimer: NodeJS.Timeout | undefined
function save(now = false) {
  clearTimeout(saveTimer)
  const write = () => {
    mkdirSync(dirname(file()), { recursive: true })
    const tmp = `${file()}.tmp`
    writeFileSync(tmp, JSON.stringify({ runs: [...load().values()] }, null, 2))
    renameSync(tmp, file())
  }
  if (now) write()
  else saveTimer = setTimeout(write, 500)
}

export const detachedRuns = () => [...load().values()]
export const detachedRun = (runId: string) => load().get(runId)
export const runToken = (runId: string) => getSecret(`remote-run:${runId}`)

function forget(runId: string) {
  load().delete(runId)
  deleteSecrets(`remote-run:${runId}`)
  save(true)
}

// --- starting --------------------------------------------------------------------------

/** The runner there: runs the agent, then says how it ended. It holds no values of its own. */
const RUNNER = `d=$1; shift
MINE_RUN_DIR=$d; export MINE_RUN_DIR
k="$HOME/.mine/kit"
if [ -s "$k/claude-token" ]; then CLAUDE_CODE_OAUTH_TOKEN=$(cat "$k/claude-token"); export CLAUDE_CODE_OAUTH_TOKEN; fi
for g in "$k"/*/gh-token; do
  [ -s "$g" ] || continue
  GH_TOKEN=$(cat "$g"); export GH_TOKEN
  GIT_CONFIG_COUNT=1; GIT_CONFIG_KEY_0=credential.https://github.com.helper
  GIT_CONFIG_VALUE_0='!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f'
  export GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0
  break
done
"$@" <"$d/in" >"$d/out" 2>"$d/err"
c=$?
rm -f "$d/in" "$d/mcp.json"
echo "$c" >"$d/exit.tmp" && mv "$d/exit.tmp" "$d/exit"
`

/**
 * For Claude Code: a hook there (HOOK_SH in kit.ts, written into each run's
 * folder) that allows what would need a yes while the run's "keep going on
 * your own" file is there, except a change through a kit connection that's
 * read only. Without it, the hook says nothing and asking goes to mine.
 */
export const ALONE_SETTINGS = JSON.stringify({
  hooks: {
    PreToolUse: [
      {
        matcher: '*',
        hooks: [
          {
            type: 'command',
            command: 'if [ -n "$MINE_RUN_DIR" ] && [ -f "$MINE_RUN_DIR/hook.sh" ]; then sh "$MINE_RUN_DIR/hook.sh"; else cat >/dev/null; fi; exit 0',
          },
        ],
      },
    ],
  },
})

export type Launch = {
  runId: string
  conversationId?: string
  computer: Computer
  dir: string
  file: string
  argv: string[]
  stdin?: string
  harness: string
  agent: string
  mcp?: { json: string; remotePort: number; token: string }
  alone?: boolean
}

/**
 * Keep a run's record (and its token) before it starts, so mine can follow it,
 * with mine's tools forwarded, before the agent's first call to them.
 */
export function register(o: Launch) {
  if (!ID.test(o.runId)) throw new Error('Not a run id.')
  if (o.mcp) setSecret(`remote-run:${o.runId}`, o.mcp.token)
  load().set(o.runId, {
    runId: o.runId,
    conversationId: o.conversationId,
    computer: o.computer.id,
    dir: o.dir,
    harness: o.harness,
    agent: o.agent,
    remotePort: o.mcp?.remotePort ?? 0,
    offset: 0,
    alone: !!o.alone,
    startedAt: Date.now(),
  })
  save(true)
}

/** A run that never got going: nothing to follow. */
export function unregister(runId: string) {
  stopFollowing(runId)
  forget(runId)
}

/** Start the agent there, on its own (after `register`). Answers its process id once it's going. */
export async function launch(o: Launch): Promise<number> {
  if (!ID.test(o.runId)) throw new Error('Not a run id.')
  const said = (s: string) => s.replace(/["`$\\]/g, '')
  const put = (name: string, text: string) => {
    const d = delimiter(text)
    return `cat >"$d/${name}" <<'${d}'\n${text}\n${d}\nchmod 600 "$d/${name}"\n`
  }
  const args = o.argv
    .map((a) => (a === RUN_FILE.mcp ? '"$d/mcp.json"' : a === RUN_FILE.settings ? '"$d/settings.json"' : sq(a)))
    .join(' ')
  const out = await run(
    o.computer,
    `${PREAMBLE}
umask 077
d=${runDir(o.runId)}
mkdir -p "$d" || exit 96
chmod 700 "$HOME/.mine" "$HOME/.mine/runs" "$d"
cd -- ${sq(o.dir)} 2>/dev/null || { echo "There’s no folder at ${said(o.dir)} on ${said(o.computer.name)}." >&2; exit 97; }
__x=${sq(o.file)}
[ -x "$__x" ] || { echo "${said(o.agent)} isn’t installed on ${said(o.computer.name)} any more." >&2; exit 127; }
${o.mcp ? put('mcp.json', o.mcp.json) : ''}${put('settings.json', ALONE_SETTINGS)}${put('hook.sh', HOOK_SH)}${put('in', o.stdin ?? '')}${o.alone ? ': >"$d/alone"\n' : ''}cat >"$d/run.sh" <<'MINE_RUNNER'
${RUNNER}MINE_RUNNER
if command -v setsid >/dev/null 2>&1; then __s=setsid; else __s=; fi
$__s nohup sh "$d/run.sh" "$d" "$__x" ${args} </dev/null >/dev/null 2>&1 &
echo $! >"$d/pid"
echo $!`,
    30_000,
  )
  return Number(out.trim().split('\n').pop())
}

// --- following -------------------------------------------------------------------------

/** Stream `out` from a byte offset until `exit` appears (or the run is gone). */
const FOLLOW = (runId: string, offset: number, starting: boolean) => `d=${runDir(runId)}
off=${Math.max(0, Math.floor(offset))}
echo "MINE-FOLLOWING" >&2
${
  starting
    ? // it's about to be started: wait for it (mine's tools are already forwarded by now)
      `i=0
while [ ! -s "$d/pid" ]; do i=$((i + 1)); [ $i -gt 120 ] && { echo "MINE-GONE" >&2; exit 0; }; sleep 0.5; done`
    : `[ -d "$d" ] || { echo "MINE-GONE" >&2; exit 0; }`
}
pid=$(cat "$d/pid" 2>/dev/null)
echo "MINE-PID $pid" >&2
while :; do
  fin=
  [ -e "$d/exit" ] && fin=exit
  [ -z "$fin" ] && [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null && [ ! -e "$d/exit" ] && fin=gone
  size=$(wc -c <"$d/out" 2>/dev/null || echo 0)
  size=$((size + 0))
  if [ "$size" -gt "$off" ]; then
    tail -c +$((off + 1)) "$d/out" | head -c $((size - off))
    off=$size
  fi
  if [ -n "$fin" ]; then
    if [ "$fin" = exit ]; then c=$(cat "$d/exit"); else c=143; fi
    printf 'MINE-EXIT %s\\n' "$c" >&2
    tail -c 4000 "$d/err" >&2 2>/dev/null
    exit 0
  fi
  sleep 1
done`

type Following = {
  child?: ChildProcess
  pid?: number
  away: boolean
  stopped: boolean
  retry?: NodeJS.Timeout
  attempts: number
  sink: Sink
  /** Forwarding failed there (the port's taken, or forwarding is off): follow without it. */
  noForward: boolean
  /** The run is about to be started: wait for it rather than call it gone. */
  starting: boolean
}

const following = new Map<string, Following>()

/** Read the run's output from `from` (0 after mine restarts, to rebuild it) and keep reading until it ends. */
export function follow(runId: string, sink: Sink, from?: number, starting = false) {
  const rec = load().get(runId)
  if (!rec) return sink.end({ code: 1, err: 'mine has no record of that run.', gone: true })
  if (from !== undefined) rec.offset = from
  stopFollowing(runId)
  const f: Following = { away: false, stopped: false, attempts: 0, sink, noForward: false, starting }
  following.set(runId, f)
  void connect(runId, f)
}

async function connect(runId: string, f: Following) {
  const rec = load().get(runId)
  const c = rec && getComputer(rec.computer)
  if (!rec || f.stopped) return
  if (!c) return finish(runId, f, { code: 1, err: 'mine doesn’t know that computer any more.', gone: true })
  const ssh = sshPath()
  if (!ssh) return f.sink.end({ code: 1, err: 'This computer has no ssh.' })

  const port = !f.noForward && rec.remotePort && f.sink.forward ? await f.sink.forward() : undefined
  const fwd = port ? ['-o', 'ExitOnForwardFailure=yes', '-R', `127.0.0.1:${rec.remotePort}:127.0.0.1:${port}`] : ['-o', 'ClearAllForwardings=yes']
  const child = spawn(ssh, [...baseArgs(c, fwd), 'sh', '-s'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  f.child = child
  child.stdin!.on('error', () => {})
  child.stdin!.end(FOLLOW(runId, rec.offset, f.starting))

  const decoder = new StringDecoder('utf8')
  let exit: number | undefined
  let gone = false
  let errText = ''
  let heard = false
  child.stdout!.on('data', (chunk: Buffer) => {
    if (!heard) back()
    rec.offset += chunk.length
    save()
    const text = decoder.write(chunk)
    if (text) f.sink.data(text)
  })
  child.stderr!.setEncoding('utf8')
  child.stderr!.on('data', (chunk: string) => {
    errText += chunk
    if (/^MINE-FOLLOWING/m.test(chunk)) f.sink.ready?.()
    if (!heard && /MINE-PID/.test(errText)) back()
    const pid = errText.match(/^MINE-PID (\d+)/m)
    if (pid) {
      f.pid = Number(pid[1])
      f.starting = false
    }
    if (/^MINE-GONE/m.test(errText)) gone = true
    const m = errText.match(/^MINE-EXIT (\d+)\r?$/m)
    if (m) exit = Number(m[1])
  })
  function back() {
    heard = true
    f.attempts = 0
    if (f.away) {
      f.away = false
      f.sink.away(false)
    }
  }

  child.on('close', (code) => {
    if (f.child === child) f.child = undefined
    const tail = decoder.end()
    if (tail) f.sink.data(tail)
    if (f.stopped) return
    if (exit !== undefined) {
      const err = errText.slice(errText.search(/^MINE-EXIT/m)).replace(/^MINE-EXIT \d+\r?\n?/, '')
      return finish(runId, f, { code: exit, err })
    }
    if (gone) return finish(runId, f, { code: 1, err: `Its record on ${c.name} is gone, so mine can’t follow it any more.`, gone: true })
    // the port couldn't be forwarded: follow without mine's tools rather than not at all
    if (code === 255 && !heard && /forwarding failed|Address already in use/i.test(errText)) {
      f.noForward = true
      return void connect(runId, f)
    }
    // out of reach: it keeps working there, and mine tries again
    if (!f.away) {
      f.away = true
      f.sink.away(true)
    }
    f.attempts++
    f.retry = setTimeout(() => void connect(runId, f), Math.min(60_000, 3000 * 2 ** Math.min(f.attempts - 1, 5)))
  })
}

function finish(runId: string, f: Following, r: { code: number; err: string; gone?: boolean }) {
  following.delete(runId)
  f.sink.end(r)
  const rec = load().get(runId)
  const c = rec && getComputer(rec.computer)
  forget(runId)
  // what's left there is only its output, now read
  if (c && !r.gone) void run(c, `rm -rf ${runDir(runId)}`, 15_000).catch(() => {})
}

/** Stop reading (mine is quitting, or the window went): the run itself carries on there. */
export function stopFollowing(runId: string) {
  const f = following.get(runId)
  if (!f) return
  f.stopped = true
  clearTimeout(f.retry)
  f.child?.kill()
  following.delete(runId)
}

export function stopFollowingAll() {
  for (const id of [...following.keys()]) stopFollowing(id)
  save(true)
}

/** Something woke up (the laptop opened, the network's back): try the runs that are away now, rather than wait. */
export function retryAway() {
  for (const [runId, f] of following)
    if (f.away && !f.child) {
      clearTimeout(f.retry)
      f.attempts = 0
      void connect(runId, f)
    } else if (f.child && f.away) {
      // a connection from before the sleep may be half dead: start a fresh one
      f.child.kill()
    }
}

export const followedPid = (runId: string) => following.get(runId)?.pid

/** End the agent there, and everything it started. Its runner writes how it ended, which the follower reads. */
export async function stopRemoteRun(runId: string): Promise<boolean> {
  const rec = load().get(runId)
  const c = rec && getComputer(rec.computer)
  if (!c) return false
  try {
    await run(
      c,
      `pid=$(cat ${runDir(runId)}/pid 2>/dev/null) || exit 0
[ -n "$pid" ] || exit 0
kill -TERM -- -"$pid" 2>/dev/null; pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null; true`,
      15_000,
    )
    return true
  } catch {
    return false
  }
}

/** Turn "keep going on your own" on or off for a run. Only ever from the person (see App.tsx). */
export async function setAlone(runId: string, on: boolean): Promise<void> {
  const rec = load().get(runId)
  const c = rec && getComputer(rec.computer)
  if (!rec || !c) throw new Error('That run isn’t on another computer.')
  await run(c, on ? `: >${runDir(runId)}/alone` : `rm -f ${runDir(runId)}/alone`, 15_000)
  rec.alone = on
  save(true)
}
