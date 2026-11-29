import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// mine's MCP tools for an agent on another computer. Agents here start mine's
// MCP server themselves (stdio). One on another computer can't, so mine serves
// the same server over MCP's Streamable HTTP, on this computer's loopback
// only, and ssh forwards a port on the other computer's loopback to it for the
// length of one run. Each run gets its own token, which the agent reads from a
// file only its own user can read; without it nothing answers.
//
// Behind each session is the very same server agents here run, started here
// with that run's id, so permission requests, approvals and everything else
// work exactly as they do for a local agent.

export type McpSpawn = { command: string; args: string[]; env: NodeJS.ProcessEnv }

type Grant = { runId: string; env: Record<string, string> }
type McpSession = { child: ChildProcess; token: string; waiting: Map<string, (msg: unknown) => void>; buf: string }

const grants = new Map<string, Grant>()
const sessions = new Map<string, McpSession>()
let server: Server | undefined
let port = 0
let spawnOf: (() => McpSpawn) | undefined

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

function tokenOf(req: IncomingMessage): string | undefined {
  const h = String(req.headers.authorization ?? '')
  const m = h.match(/^Bearer\s+([A-Za-z0-9_-]{16,})$/)
  if (!m) return undefined
  for (const t of grants.keys()) if (same(t, m[1])) return t
  return undefined
}

function startSession(token: string, grant: Grant): string {
  const s = spawnOf!()
  const child = spawn(s.command, s.args, {
    env: { ...process.env, ...s.env, ...grant.env, MINE_RUN_ID: grant.runId },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const id = randomBytes(16).toString('hex')
  const sess: McpSession = { child, token, waiting: new Map(), buf: '' }
  child.stdout!.setEncoding('utf8')
  child.stdout!.on('data', (chunk: string) => {
    sess.buf += chunk
    let nl: number
    while ((nl = sess.buf.indexOf('\n')) >= 0) {
      const line = sess.buf.slice(0, nl)
      sess.buf = sess.buf.slice(nl + 1)
      try {
        const msg = JSON.parse(line) as { id?: string | number }
        if (msg.id !== undefined) {
          const key = JSON.stringify(msg.id)
          sess.waiting.get(key)?.(msg)
          sess.waiting.delete(key)
        }
      } catch {
        /* not a message */
      }
    }
  })
  child.stdin!.on('error', () => {})
  child.on('close', () => {
    for (const done of sess.waiting.values()) done(null)
    sessions.delete(id)
  })
  sessions.set(id, sess)
  return id
}

function send(sess: McpSession, msg: { id?: string | number }): Promise<unknown> {
  return new Promise((done) => {
    if (msg.id !== undefined) sess.waiting.set(JSON.stringify(msg.id), done)
    sess.child.stdin!.write(JSON.stringify(msg) + '\n')
    if (msg.id === undefined) done(undefined)
  })
}

const MAX_BODY = 8 * 1024 * 1024

async function handle(req: IncomingMessage, res: ServerResponse) {
  const reply = (code: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(code, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (url.pathname !== '/mcp') return reply(404)
  const token = tokenOf(req)
  if (!token) return reply(401, { error: 'Not allowed.' })
  const sid = String(req.headers['mcp-session-id'] ?? '')
  const sess = sid ? sessions.get(sid) : undefined
  if (sid && (!sess || sess.token !== token)) return reply(404, { error: 'No such session.' })

  // no server-sent stream: every answer comes back on its own request
  if (req.method === 'GET') return reply(405, undefined, { Allow: 'POST, DELETE' })
  if (req.method === 'DELETE') {
    sess?.child.kill()
    return reply(200)
  }
  if (req.method !== 'POST') return reply(405, undefined, { Allow: 'POST, DELETE' })

  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY) return reply(413)
    chunks.push(c as Buffer)
  }
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
  }
  const msgs = (Array.isArray(body) ? body : [body]) as { id?: string | number; method?: string }[]

  let target = sess
  let newId: string | undefined
  if (!target) {
    if (!msgs.some((m) => m?.method === 'initialize')) return reply(400, { error: 'Start with initialize.' })
    newId = startSession(token, grants.get(token)!)
    target = sessions.get(newId)!
  }
  const answers = (await Promise.all(msgs.map((m) => send(target!, m)))).filter((a) => a !== undefined && a !== null)
  const headers: Record<string, string> = newId ? { 'Mcp-Session-Id': newId } : {}
  if (!msgs.some((m) => m?.id !== undefined)) return reply(202, undefined, headers)
  reply(200, Array.isArray(body) ? answers : answers[0], headers)
}

/** Start serving (once). `spawn` is how to start mine's MCP server here. */
export function startBridge(spawnServer: () => McpSpawn): Promise<number> {
  spawnOf = spawnServer
  if (server) return Promise.resolve(port)
  return new Promise((ok, fail) => {
    const srv = createServer((req, res) => {
      handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
    })
    // a permission request waits on the person, however long they take
    srv.requestTimeout = 0
    srv.headersTimeout = 30_000
    srv.on('error', fail)
    srv.listen(0, '127.0.0.1', () => {
      server = srv
      port = (srv.address() as AddressInfo).port
      ok(port)
    })
  })
}

/**
 * Let one run in. Returns its token and the local port; `close` shuts it out
 * again and ends its sessions. A run that outlives mine (on another computer)
 * keeps its token, so it's let in again with the same one.
 */
export async function grantRun(runId: string, env: Record<string, string>, spawnServer: () => McpSpawn, keep?: string) {
  const p = await startBridge(spawnServer)
  const token = keep && /^[A-Za-z0-9_-]{16,}$/.test(keep) ? keep : randomBytes(24).toString('base64url')
  grants.set(token, { runId, env })
  return {
    port: p,
    token,
    close() {
      grants.delete(token)
      for (const [id, s] of sessions)
        if (s.token === token) {
          s.child.kill()
          sessions.delete(id)
        }
    },
  }
}

export function stopBridge() {
  for (const s of sessions.values()) s.child.kill()
  sessions.clear()
  grants.clear()
  server?.close()
  server = undefined
}
