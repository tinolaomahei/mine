import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import type { AgentEvent, HarnessId, RunRequest } from '@shared/ipc'
import { parseLocation, type Computer } from '@shared/computers'
import { detectHarnesses } from './detect'
import { parserFor, type Parsed } from './parse'
import { killCommand, killTree, pickProcess } from './procs'
import { adapter, type AgentContext } from './registry'
import { launchFor } from './resolve'
import { grantRun, type McpSpawn } from '../mcp/bridge'
import { computerFor, getComputer, remoteAgentPath, remoteHarnesses } from '../remote/computers'
import { killRemoteProcess, REMOTE_MCP, remotePort, remoteProcs } from '../remote/run'
import { kitBrief, kitServers } from '../remote/kit'
import { detachedRun, follow, followedPid, launch, register, RUN_FILE, runToken, stopFollowingAll, stopRemoteRun, unregister, type Launch } from '../remote/detached'

// Runs one prompt through the chosen harness and streams events back. The
// folder is a location: a folder here, or ssh://<computer>/<path> for one on
// another computer. There the agent runs on its own and keeps going when this
// computer sleeps or mine quits; mine follows it, and finds it again after a
// restart (see main/remote/detached.ts).

type ToolCall = { name: string; input?: unknown; done: boolean }
type Run = { child?: ChildProcess; tools: Map<string, ToolCall>; remote?: { computer: Computer } }

/** For a run on another computer: what to tell it, and how to start mine's MCP server for it here. */
export type RemoteContext = { ctx: (name: string) => AgentContext; mcp: McpSpawn; env: Record<string, string> }

const running = new Map<string, Run>()
const cancelled = new Set<string>()

// Tool output can be huge (a full file read, a build log). The window only
// needs enough to see what happened.
const MAX_OUTPUT = 6000
const clip = (s: string | undefined) =>
  s === undefined ? undefined : s.length > MAX_OUTPUT ? s.slice(0, MAX_OUTPUT) + `
… ${s.length - MAX_OUTPUT} more characters` : s

/** Turns an agent's output, as it arrives, into events for the window. */
function reader(harness: HarnessId, run: Run, send: (e: Omit<AgentEvent, 'runId'> & Record<string, unknown>) => void) {
  const parse = parserFor(adapter(harness).format)
  let buffer = ''
  const state = { failed: false }
  const track = (p: Parsed) => {
    if (p.type === 'tool') {
      const prev = run.tools.get(p.id)
      run.tools.set(p.id, { name: p.name, input: p.input ?? prev?.input, done: prev?.done ?? false })
    } else if (p.type === 'tool-end') {
      const t = run.tools.get(p.id)
      if (t) t.done = true
    }
  }
  const feed = (chunk: string) => {
    if (!parse) return send({ type: 'delta', text: chunk })
    buffer += chunk
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 1)
      for (const p of parse(line)) {
        track(p)
        if (p.type === 'final') send({ type: 'delta', text: p.text })
        else if (p.type === 'tool-end') send({ ...p, output: clip(p.output) })
        else if (p.type === 'tool-output') send({ ...p, text: clip(p.text) ?? '' })
        else if (p.type === 'task') send({ ...p, said: clip(p.said), report: clip(p.report) })
        else {
          if (p.type === 'error') state.failed = true
          send(p)
        }
      }
    }
  }
  return { feed, state }
}

export async function runAgent(
  harness: HarnessId,
  cwd: string,
  ctx: AgentContext,
  req: RunRequest,
  emit: (e: AgentEvent) => void,
  remote?: RemoteContext,
): Promise<void> {
  const send = (e: Omit<AgentEvent, 'runId'> & Record<string, unknown>) => emit({ runId: req.runId, ...e } as AgentEvent)
  const a = adapter(harness)
  const where = parseLocation(cwd)
  if (where.computer) return runThere(harness, cwd, req, emit, remote)

  const info = (await detectHarnesses()).find((h) => h.id === harness)
  const launched = info?.path ? launchFor(info.path) : undefined
  if (!info?.found || !launched) {
    send({ type: 'error', message: `${a.name} isn’t installed on this computer any more.` })
    return
  }

  let sessionRef = req.sessionRef
  if (!sessionRef && a.presetSession) {
    sessionRef = randomUUID()
    send({ type: 'session', ref: sessionRef })
  }

  const { argv, stdin } = a.args({ prompt: req.prompt, sessionRef, ctx })
  const child = spawn(launched.file, [...launched.prefix, ...argv], {
    cwd,
    // MINE_RUN_ID reaches mine's MCP server, so a permission request can be tied to this run
    env: { ...process.env, ...launched.env, NO_COLOR: '1', FORCE_COLOR: '0', MINE_RUN_ID: req.runId },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const run: Run = { child, tools: new Map() }
  running.set(req.runId, run)
  const { feed, state } = reader(harness, run, send)

  child.stdin.on('error', () => {})
  if (stdin !== undefined) child.stdin.write(stdin)
  child.stdin.end()

  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', feed)
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000)
  })

  await new Promise<void>((done) => {
    child.on('error', (err) => {
      state.failed = true
      send({ type: 'error', message: `Couldn’t start ${a.name}: ${err.message}` })
      done()
    })
    child.on('close', (code, signal) => {
      running.delete(req.runId)
      if (state.failed) return done()
      if (cancelled.delete(req.runId) || signal) send({ type: 'error', message: 'Stopped.' })
      else if (code !== 0) {
        const tail = stderr.trim().split(/\r?\n/).slice(-6).join('\n')
        send({ type: 'error', message: tail || `${a.name} exited with code ${code}.` })
      } else send({ type: 'done' })
      done()
    })
  })
}

// --- on another computer ---------------------------------------------------------------

/** Start the agent there, on its own, then follow it until it ends. */
async function runThere(harness: HarnessId, cwd: string, req: RunRequest, emit: (e: AgentEvent) => void, remote?: RemoteContext): Promise<void> {
  const send = (e: Omit<AgentEvent, 'runId'> & Record<string, unknown>) => emit({ runId: req.runId, ...e } as AgentEvent)
  const a = adapter(harness)
  let computer: Computer
  try {
    computer = computerFor(cwd)
  } catch (err) {
    send({ type: 'error', message: (err as Error).message })
    return
  }
  let file = remoteAgentPath(computer.id, a.commands)
  if (!file) file = (await remoteHarnesses(computer.id, true).catch(() => [])).find((h) => h.id === harness && h.found)?.path
  if (!file) {
    send({ type: 'error', message: `${a.name} isn’t installed on ${computer.name}, or mine can’t reach it right now.` })
    return
  }

  let sessionRef = req.sessionRef
  if (!sessionRef && a.presetSession) {
    sessionRef = randomUUID()
    send({ type: 'session', ref: sessionRef })
  }

  // Claude Code reaches mine's tools through a port ssh forwards back here, with a token of its own
  const told = remote?.ctx(computer.name)
  // and its kit: the person's tools that computer reaches by itself, laptop or not (main/remote/kit.ts)
  const kit = kitBrief(computer.id)
  const withKit = (p: string) => (kit ? `${p}\n\n${kit}` : p)
  const ctx: AgentContext = {
    claude: { mcpConfig: REMOTE_MCP, systemPrompt: withKit(told?.claude.systemPrompt ?? '') },
    pi: { systemPrompt: withKit(told?.pi.systemPrompt ?? '') },
  }
  const withTools = a.id === 'claude' && !!remote
  const token = randomBytes(24).toString('base64url')
  const rp = remotePort()
  const { argv, stdin } = a.args({ prompt: req.prompt, sessionRef, ctx })
  const args = withTools
    ? [...argv.map((x) => (x === REMOTE_MCP ? RUN_FILE.mcp : x)), '--settings', RUN_FILE.settings]
    : argv.filter((x, i) => x !== REMOTE_MCP && argv[i + 1] !== REMOTE_MCP && x !== 'mcp__mine__permission_prompt' && argv[i + 1] !== 'mcp__mine__permission_prompt')

  const run: Run = { tools: new Map(), remote: { computer } }
  running.set(req.runId, run)
  const job: Launch = {
    runId: req.runId,
    conversationId: req.conversationId,
    computer,
    dir: parseLocation(cwd).path,
    file,
    argv: args,
    stdin,
    harness,
    agent: a.name,
    alone: req.alone,
    mcp: withTools
      ? {
          token,
          remotePort: rp,
          json: JSON.stringify({
            mcpServers: { ...kitServers(computer.id), mine: { type: 'http', url: `http://127.0.0.1:${rp}/mcp`, headers: { Authorization: `Bearer ${token}` } } },
          }),
        }
      : undefined,
  }
  // follow first, so mine's tools are forwarded before the agent's first call to them
  register(job)
  let ready = () => {}
  const following = new Promise<void>((r) => (ready = r))
  const followed = followThere(req.runId, emit, remote, 'start', () => ready())
  await Promise.race([following, new Promise((r) => setTimeout(r, 15_000))])
  try {
    await launch(job)
  } catch (err) {
    unregister(req.runId)
    running.delete(req.runId)
    send({ type: 'error', message: `Couldn’t start ${a.name} on ${computer.name}: ${(err as Error).message}` })
    return
  }
  await followed
}

/**
 * Follow a run there until it ends. `from`: 'start' carries on from where it
 * is, 'replay' reads it all again (after mine restarts, to rebuild it).
 */
async function followThere(
  runId: string,
  emit: (e: AgentEvent) => void,
  remote: RemoteContext | undefined,
  from: 'start' | 'replay',
  ready?: () => void,
): Promise<void> {
  const send = (e: Omit<AgentEvent, 'runId'> & Record<string, unknown>) => emit({ runId, ...e } as AgentEvent)
  const rec = detachedRun(runId)
  if (!rec) return void send({ type: 'error', message: 'mine has no record of that run any more.' })
  const computer = getComputer(rec.computer)
  const run: Run = running.get(runId) ?? { tools: new Map(), remote: computer && { computer } }
  running.set(runId, run)
  const { feed, state } = reader(rec.harness as HarnessId, run, send)
  const token = runToken(runId)
  let grant: Awaited<ReturnType<typeof grantRun>> | undefined
  const where = computer ? `ssh://${computer.id}${rec.dir.startsWith('/') ? rec.dir : `/${rec.dir}`}` : ''

  await new Promise<void>((done) =>
    follow(
      runId,
      {
        data: feed,
        away: (away) => {
          send({ type: 'away', away, computer: computer?.name ?? rec.computer })
          // Stop was pressed while it was out of reach: now it's back, stop it
          if (!away && cancelled.has(runId)) void stopRemoteRun(runId)
        },
        forward: async () => {
          if (!token || !remote) return undefined
          grant ??= await grantRun(runId, { ...remote.env, MINE_COMPUTER: rec.computer, MINE_LOCATION: where }, () => remote.mcp, token).catch(() => undefined)
          return grant?.port
        },
        end: ({ code, err, gone }) => {
          running.delete(runId)
          grant?.close()
          if (!state.failed) {
            if (cancelled.delete(runId)) send({ type: 'error', message: 'Stopped.' })
            else if (gone) send({ type: 'error', message: err })
            else if (code !== 0) {
              const tail = err.trim().split(/\r?\n/).slice(-6).join('\n')
              send({ type: 'error', message: tail || `${rec.agent} exited with code ${code}.` })
            } else send({ type: 'done' })
          }
          done()
        },
        ready,
      },
      from === 'replay' ? 0 : undefined,
      from === 'start',
    ),
  )
}

/** After mine restarts: pick a run on another computer back up, reading it again from the start. */
export function attachThere(runId: string, emit: (e: AgentEvent) => void, remote?: RemoteContext) {
  if (running.has(runId) && !running.get(runId)?.child) return
  void followThere(runId, emit, remote, 'replay')
}

export function cancelAgent(runId: string) {
  const run = running.get(runId)
  if (!run) return
  cancelled.add(runId)
  if (run.remote) {
    // ended there; its runner writes how it ended, which the follower reads. Out of reach, it's stopped once it's back.
    void stopRemoteRun(runId)
    return
  }
  // the whole tree: harnesses spawn their own tools
  if (run.child?.pid) killTree(run.child.pid)
}

/** The agent's process for a run here, while it's going (the job watchdog checks it's still there). */
export const agentPid = (runId: string) => running.get(runId)?.child?.pid

/** The command a tool call runs, if it runs one. */
function commandOf(t: ToolCall): string | undefined {
  const input = t.input as Record<string, unknown> | undefined
  const cmd = input?.command ?? input?.cmd ?? input?.script
  if (typeof cmd === 'string') return cmd
  if (Array.isArray(cmd)) return cmd.join(' ')
  return undefined
}

/** Stop one running command; the agent sees it fail and keeps going. */
export async function stopTool(runId: string, toolId: string): Promise<boolean> {
  const run = running.get(runId)
  const tool = run?.tools.get(toolId)
  if (!run || !tool || tool.done) return false
  const command = commandOf(tool)
  if (command === undefined) return false
  if (run.remote) {
    const root = followedPid(runId)
    if (root === undefined) return false
    const pid = pickProcess(await remoteProcs(run.remote.computer), root, command)
    if (pid === undefined) return false
    await killRemoteProcess(run.remote.computer, pid)
    return true
  }
  return run.child?.pid ? killCommand(run.child.pid, command) : false
}

/** mine is quitting: stop agents here. Ones on other computers keep going, and are picked up next time. */
export function cancelAll() {
  for (const [id, run] of running) if (!run.remote) cancelAgent(id)
  stopFollowingAll()
}
