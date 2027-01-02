import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { ipcMain, shell, type BrowserWindow } from 'electron'
import type { VaultState } from '@shared/vault'
import { deleteSecrets, getSecret, setSecret } from './secrets'
import type { Outbound } from './connections/send'
import type { SignedLink, SignRequest } from './storage/s3'

// mine's side of a vault (spec/mine-vault.md): a service of the person's that
// keeps their tokens and keys, so nothing on this computer, an agent included,
// can read them. mine only holds the vault's address and this computer's
// device token, and sends each call there with placeholders for the secrets.
//
// Rules this file keeps:
// - Pairing, and forgetting the vault, are only ever the person's click in the
//   window. Never a command, an MCP tool or the pipe: a vault mine was pointed
//   at gets every secret entered afterwards.
// - The device token stays in the main process, like every other secret.

type Paired = { url: string; name: string; device: string; token: string }
type Pairing = { url: string; name: string; code: string; stop: boolean }

const KEY = 'vault'
const PAIR_MS = 10 * 60_000
const POLL_MS = 2000

let pairing: Pairing | null = null
let lastError: string | undefined
let getWin: () => BrowserWindow | undefined = () => undefined
let hooks: { paired: () => void; forgotten: () => void } = { paired: () => {}, forgotten: () => {} }

function paired(): Paired | null {
  const s = getSecret(KEY)
  if (!s) return null
  try {
    return JSON.parse(s) as Paired
  } catch {
    return null
  }
}

/** Whether secrets live in a vault rather than on this computer. */
export const vaultOn = () => !!paired()

export function vaultState(): VaultState {
  const p = paired()
  return {
    paired: p ? { name: p.name, url: p.url, host: new URL(p.url).host } : null,
    pairing: pairing ? { name: pairing.name, url: pairing.url, code: pairing.code.slice(0, 6) } : null,
    ...(lastError ? { error: lastError } : {}),
  }
}

const broadcast = () => getWin()?.webContents.send('vault:changed', vaultState())

/** The vault's address, cleaned up: https only, no path. */
function origin(input: string) {
  let v = input.trim()
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`
  const u = new URL(v)
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !local) throw new Error('A vault’s address needs to start with https://.')
  return u.origin
}

async function discover(url: string): Promise<{ name: string; pair: string }> {
  let r: Response
  try {
    r = await fetch(`${url}/.well-known/mine-vault`, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new Error(`mine couldn’t reach ${new URL(url).host}.`)
  }
  const j = (await r.json().catch(() => null)) as { mineVault?: number; name?: string; pair?: string } | null
  if (!r.ok || j?.mineVault !== 1 || typeof j.pair !== 'string') throw new Error(`${new URL(url).host} isn’t a mine vault, or speaks a version mine doesn’t know.`)
  return { name: String(j.name || new URL(url).host).slice(0, 80), pair: j.pair }
}

/** Start pairing: the person approves in the vault's page, in their browser, while mine waits. */
async function startPairing(input: string) {
  if (pairing) pairing.stop = true
  lastError = undefined
  const url = origin(input)
  const meta = await discover(url)
  const code = randomBytes(32).toString('base64url')
  const p: Pairing = { url, name: meta.name, code, stop: false }
  pairing = p
  broadcast()
  const page = new URL(meta.pair, url)
  if (page.origin !== url) throw new Error('That vault’s pairing page is somewhere else. mine won’t follow it.')
  page.searchParams.set('code', code)
  page.searchParams.set('name', hostname())
  await shell.openExternal(page.href)
  void waitForApproval(p)
}

async function waitForApproval(p: Pairing) {
  const until = Date.now() + PAIR_MS
  while (!p.stop && Date.now() < until) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    if (p.stop) return
    try {
      const r = await fetch(`${p.url}/pair/claim`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: p.code }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (r.status === 202) continue
      const j = (await r.json().catch(() => ({}))) as { device?: string; token?: string; error?: string }
      if (r.ok && j.device && j.token) {
        setSecret(KEY, JSON.stringify({ url: p.url, name: p.name, device: j.device, token: j.token } satisfies Paired))
        pairing = null
        hooks.paired()
        broadcast()
        return
      }
      throw new Error(j.error ?? `The vault answered ${r.status}.`)
    } catch (err) {
      // a dropped connection is worth another try; a refusal isn't
      if ((err as Error).name === 'TimeoutError' || (err as Error).name === 'TypeError') continue
      lastError = (err as Error).message
      break
    }
  }
  if (!p.stop && !lastError) lastError = 'Pairing took too long. Try again.'
  if (pairing === p) pairing = null
  broadcast()
}

/** Stop using the vault. Its secrets stay there; this computer forgets how to reach it. */
function forgetVault() {
  if (pairing) pairing.stop = true
  pairing = null
  lastError = undefined
  deleteSecrets(KEY)
  hooks.forgotten()
  broadcast()
}

// --- talking to the vault ------------------------------------------------------------------

/** A request to the vault itself, as this computer. */
async function vaultFetch(path: string, init: RequestInit & { timeout?: number } = {}) {
  const p = paired()
  if (!p) throw new Error('mine isn’t paired with a vault.')
  const { timeout = 20_000, ...rest } = init
  return fetch(`${p.url}${path}`, {
    ...rest,
    headers: { ...(rest.headers as Record<string, string>), authorization: `Bearer ${p.token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
}

class VaultError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

/** The vault's own error, if this is one (it marks them with a vault-error header), not the service's. */
async function vaultError(r: Response): Promise<VaultError | null> {
  if (!r.headers.get('vault-error')) return null
  const j = (await r.json().catch(() => ({}))) as { error?: string }
  if (r.status === 401) return new VaultError('Your vault no longer knows this computer. Pair it again in Settings, Secrets.', 401)
  return new VaultError(j.error ?? `Your vault answered ${r.status}.`, r.status)
}

const conn = (id: string) => `/connections/${encodeURIComponent(id)}`

/** Tell the vault what a connection is: where it may go and how its details are used. */
export async function registerInVault(id: string, definition: object): Promise<{ pending: boolean }> {
  const r = await vaultFetch(conn(id), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(definition) })
  const err = await vaultError(r)
  if (err) throw err
  if (!r.ok) throw new Error(`Your vault answered ${r.status}.`)
  const j = (await r.json().catch(() => ({}))) as { pending?: boolean }
  return { pending: !!j.pending }
}

export type VaultConnection = { status: 'connected' | 'todo' | 'broken'; set: string[]; account?: string }

/** What the vault holds for a connection (never the values), or null if it doesn't know it. */
export async function vaultStatus(id: string): Promise<VaultConnection | null> {
  const r = await vaultFetch(conn(id))
  if (r.status === 404) return null
  const err = await vaultError(r)
  if (err) throw err
  const j = (await r.json()) as Partial<VaultConnection>
  return { status: j.status === 'connected' || j.status === 'broken' ? j.status : 'todo', set: Array.isArray(j.set) ? j.set.map(String) : [], account: j.account ? String(j.account) : undefined }
}

export async function forgetInVault(id: string) {
  const r = await vaultFetch(conn(id), { method: 'DELETE' })
  const err = await vaultError(r)
  if (err && err.status !== 404) throw err
}

/** Register the connection, then open the vault's page for it, where the person adds its secrets or signs in. */
export async function openInVault(id: string, definition: object) {
  const p = paired()
  if (!p) throw new Error('mine isn’t paired with a vault.')
  const { pending } = await registerInVault(id, definition)
  await shell.openExternal(`${p.url}${conn(id)}/connect`)
  return { pending }
}

/**
 * send() through the vault: the same request, with the connection named
 * instead of its details. The vault fills them in and checks the host.
 */
/** What the paired vault says it can do (its /.well-known/mine-vault features), asked once per vault. */
const features = new Map<string, Promise<string[]>>()

function vaultFeatures(): Promise<string[]> {
  const p = paired()
  if (!p) return Promise.resolve([])
  let f = features.get(p.url)
  if (!f) {
    f = fetch(`${p.url}/.well-known/mine-vault`, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
      .then((r) => r.json() as Promise<{ features?: unknown }>)
      .then((j: { features?: unknown }) => (Array.isArray(j?.features) ? j.features.map(String) : []))
      .catch(() => {
        features.delete(p.url)
        return []
      })
    features.set(p.url, f)
  }
  return f
}

/** Refuses, before anything is asked or sent, if the paired vault can't pass files on. */
export async function vaultTakesUploads() {
  if (!(await vaultFeatures()).includes('upload')) throw new Error(`Your vault (${paired()?.name ?? 'the vault'}) can’t pass files on yet. Update it to the latest mine vault, then try again.`)
}

export async function vaultCall(id: string, definition: () => object, fields: Record<string, string>, req: Omit<Outbound, 'base' | 'auth'>): Promise<{ res: Response; url: URL }> {
  const envelope = { connection: id, method: req.method, path: req.path ?? '', query: req.query, headers: req.headers, fields, redirect: req.redirect }
  // files go to /call/upload: the multipart body streams through, and the call rides in the vault-call header
  const upload = req.body instanceof Blob ? req.body : null
  const type = Object.entries(req.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? ''
  const call = () =>
    upload
      ? vaultFetch('/call/upload', {
          method: 'POST',
          headers: {
            'content-type': type,
            'vault-call': Buffer.from(JSON.stringify({ ...envelope, headers: Object.fromEntries(Object.entries(req.headers ?? {}).filter(([k]) => k.toLowerCase() !== 'content-type')) })).toString('base64url'),
          },
          body: upload,
          timeout: req.timeout,
        })
      : vaultFetch('/call', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...envelope, body: req.body ?? null }),
          timeout: req.timeout,
        })
  let res = await call()
  // a connection the vault hasn't heard of yet: tell it, then try again
  if (res.status === 404 && res.headers.get('vault-error')) {
    await registerInVault(id, definition())
    res = await call()
  }
  const err = await vaultError(res)
  if (err) throw err
  return { res, url: new URL(res.headers.get('vault-url') ?? paired()!.url) }
}

/** A link to one file in S3 storage whose keys the vault holds. The file itself never goes through the vault. */
export async function vaultSign(id: string, definition: () => object, request: SignRequest): Promise<SignedLink> {
  const ask = () => vaultFetch('/sign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ connection: id, ...request }) })
  // checked first: an older vault would take the definition but drop how it signs
  if (!(await vaultFeatures()).includes('sign-s3')) throw new Error(`Your vault (${paired()?.name ?? 'the vault'}) can’t sign links to files yet. Update it to the latest mine vault, then try again.`)
  let res = await ask()
  if (res.status === 404 && res.headers.get('vault-error')) {
    await registerInVault(id, definition())
    res = await ask()
  }
  const err = await vaultError(res)
  if (err) throw err
  if (!res.ok) throw new Error(`Your vault answered ${res.status}.`)
  return (await res.json()) as SignedLink
}

/** Whether the paired vault keeps files. null: it couldn't be reached to ask. */
export async function vaultKeepsFiles(): Promise<boolean | null> {
  const p = paired()
  if (!p) return false
  const can = (await vaultFeatures()).includes('files')
  // an answer is remembered, a failure isn't
  return can || (features.has(p.url) ? false : null)
}

/** Whether it can give a file a link to share. */
export const vaultSharesFiles = async () => (await vaultFeatures()).includes('file-links')

/** A request to the vault's own files (storage/vault-files.ts). Throws what the vault says if it refuses. */
export async function vaultRequest(path: string, init: RequestInit & { timeout?: number } = {}) {
  if (!(await vaultFeatures()).includes('files')) throw new Error(`Your vault (${paired()?.name ?? 'the vault'}) doesn’t keep files yet. Turn that on in its settings file, or update it to the latest mine vault.`)
  const res = await vaultFetch(path, init)
  const err = await vaultError(res)
  if (err) throw err
  if (!res.ok) throw new Error(`Your vault answered ${res.status}.`)
  return res
}

// --- wiring ---------------------------------------------------------------------------------

/** paired/forgotten: what the rest of mine does when secrets move to the vault, or back. */
export function wireVault(win: () => BrowserWindow | undefined, on: { paired: () => void; forgotten: () => void }) {
  getWin = win
  hooks = on
  const answer = async (fn: () => unknown) => {
    try {
      return { ok: true, value: await fn() }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }
  // all of these come only from the window, from the person's clicks
  ipcMain.handle('vault:state', () => vaultState())
  ipcMain.handle('vault:pair', (_e, url: string) =>
    answer(async () => {
      try {
        await startPairing(String(url))
      } catch (err) {
        pairing = null
        lastError = (err as Error).message
        broadcast()
        throw err
      }
    }),
  )
  ipcMain.handle('vault:cancel', () =>
    answer(() => {
      if (pairing) pairing.stop = true
      pairing = null
      broadcast()
    }),
  )
  ipcMain.handle('vault:forget', () => answer(() => forgetVault()))
}
