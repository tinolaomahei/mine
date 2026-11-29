import { randomInt } from 'node:crypto'
import type { Computer } from '@shared/computers'
import { run } from './ssh'

// Small pieces for agents on another computer. Starting and following one is
// in detached.ts; these find and stop the commands it runs.

/** Stands in, in an agent's arguments, for mine's MCP config (detached.ts swaps in the file it writes there). */
export const REMOTE_MCP = '\u0001mine-mcp-config'

/** A free-looking port on the other computer's loopback, for mine's tools. */
export const remotePort = () => randomInt(20000, 60000)

/** End one process there and its children (one command an agent is running). */
export async function killRemoteProcess(c: Computer, pid: number) {
  if (!Number.isInteger(pid) || pid <= 1) return
  await run(c, `pkill -TERM -P ${pid} 2>/dev/null; kill -TERM ${pid} 2>/dev/null; true`, 15_000).catch(() => {})
}

/** Every process there, for finding the one behind a tool call. */
export async function remoteProcs(c: Computer): Promise<{ pid: number; ppid: number; cmd: string }[]> {
  const out = await run(c, 'ps -A -o pid=,ppid=,command=', 15_000).catch(() => '')
  return out
    .split('\n')
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }))
}
