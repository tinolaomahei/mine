import { allowedHost, fill } from './api'

// Every request that carries a connection's details leaves through send().
// Today the details come from this computer's secret store; with a vault
// (spec/mine-vault.md) the same request goes to the vault, which fills them in.
//
// Only the parts that come from the connection's own definition are filled:
// its base address and auth headers. The path, query and body a caller gives
// are sent exactly as they are, so a {{token}} an agent writes into a tool's
// arguments stays a literal {{token}} and never becomes the person's token.

export type Outbound = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** From the connection's definition: may hold {{key}} placeholders. */
  base: string
  /** From the caller, never filled: appended to base, or a full https address of its own. */
  path?: string
  query?: Record<string, string>
  /** From the caller, never filled. */
  headers?: Record<string, string>
  /** From the connection's definition: filled, and laid over the caller's headers. */
  auth: Record<string, string>
  /** From the caller, never filled. A Blob is a multipart upload (connections/multipart.ts), its files read from disk as it goes. */
  body?: string | Blob
  redirect: 'manual' | 'error'
  timeout: number
}

/** send() for one connection, its base and auth already chosen. */
export type Sender = (req: Omit<Outbound, 'base' | 'auth'>) => Promise<{ res: Response; url: URL }>

/** What a request may be filled with, and where it may go. */
export type Details = { hosts: string[]; values: Record<string, string> }

/** The address a request goes to, before it's sent. */
export function addressOf(req: Pick<Outbound, 'base' | 'path' | 'query'>, values: Record<string, string>) {
  const path = req.path ?? ''
  const url = new URL(/^https?:\/\//.test(path) ? path : fill(req.base, values).replace(/\/$/, '') + (path && !path.startsWith('/') ? '/' : '') + path)
  for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, v)
  return url
}

/** Never from a caller, whatever the case: who's asking, and what fetch works out itself. */
const NEVER = new Set(['authorization', 'proxy-authorization', 'cookie', 'host', 'content-length', 'transfer-encoding', 'connection'])

/**
 * A caller's headers, without any that would change who's asking: auth and
 * cookies, or any the connection's own auth sets (so "authorization" can't sit
 * beside "Authorization").
 */
export function callerHeaders(headers: Record<string, string> | undefined, auth: Record<string, string>) {
  const own = new Set(Object.keys(auth).map((k) => k.toLowerCase()))
  return Object.fromEntries(Object.entries(headers ?? {}).filter(([k]) => !NEVER.has(k.toLowerCase()) && !own.has(k.toLowerCase())))
}

/** Send one request with a connection's details, only to that connection's hosts. */
export async function send(name: string, details: () => Promise<Details>, req: Outbound): Promise<{ res: Response; url: URL }> {
  const d = await details()
  const url = addressOf(req, d.values)
  if (!allowedHost(url, d.hosts)) throw new Error(`mine only sends ${name}’s details to ${d.hosts.join(', ')}, not ${url.host}.`)
  const auth = Object.fromEntries(Object.entries(req.auth).map(([k, t]) => [k, fill(t, d.values)]))
  const res = await fetch(url, {
    method: req.method,
    headers: { ...callerHeaders(req.headers, req.auth), ...auth },
    body: req.body,
    redirect: req.redirect,
    signal: AbortSignal.timeout(req.timeout),
  })
  return { res, url }
}
