import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import type { KeptFile, KeptFiles } from '@shared/ipc'
import { getSettings } from '../settings'
import { vaultKeepsFiles, vaultOn, vaultRequest, vaultSharesFiles } from '../vault'
import { filesIn } from './store'
import { dropLink, listLinks, makeLink } from './vault-files'

// Copies of the files on messages, kept in the person's vault so a message
// still has them once they're moved or deleted here. A copy goes up in the
// background after the message is sent and never holds the message up. What's
// waiting is on disk, so it carries on after a restart or a dropped line.
//
// A copy's key is this computer's own folder and the file's hash: the same
// file is only kept once, and a computer only ever deletes what it put there.

type Waiting = { key: string; path: string; size: number; changed: number }
type Saved = { computer: string; up: Waiting[]; gone: string[] }

/** Anything bigger stays only on this computer. */
export const KEEP_MAX = 500 * 1024 * 1024
const KEY = /^attachments\/[0-9a-f]{12}\/[0-9a-f]{64}(\.[a-z0-9]{1,10})?$/
const AGAIN = 5 * 60_000

const file = () => join(app.getPath('userData'), 'kept-files.json')
const store = () => filesIn({ kind: 'vault' })

let saved: Saved | undefined
let lastError: string | undefined
let working = false
let timer: NodeJS.Timeout | undefined

function state(): Saved {
  if (!saved) {
    try {
      const s = JSON.parse(readFileSync(file(), 'utf8')) as Saved
      if (/^[0-9a-f]{12}$/.test(s.computer) && Array.isArray(s.up) && Array.isArray(s.gone)) saved = s
    } catch {
      /* not made yet */
    }
    saved ??= { computer: randomBytes(6).toString('hex'), up: [], gone: [] }
  }
  return saved
}

function write() {
  const tmp = `${file()}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(state()))
  renameSync(tmp, file())
}

const wanted = () => getSettings().keepFiles !== false

export async function keptState(): Promise<KeptFiles> {
  const s = state()
  return { can: await vaultKeepsFiles(), waiting: s.up.length, ...(lastError ? { error: lastError } : {}) }
}

async function hashOf(path: string) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/** Keep a copy of a file. Answers its key straight after reading it; the copying happens behind. null if it isn't being kept. */
export async function keep(path: string): Promise<string | null> {
  // null from the vault is "can't reach it just now": it waits
  if (!wanted() || !vaultOn() || (await vaultKeepsFiles()) === false) return null
  const st = statSync(path)
  if (!st.isFile() || st.size > KEEP_MAX) return null
  const s = state()
  const ext = extname(path).toLowerCase()
  const key = `attachments/${s.computer}/${await hashOf(path)}${/^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''}`
  s.gone = s.gone.filter((k) => k !== key)
  if (!s.up.some((w) => w.key === key)) s.up.push({ key, path, size: st.size, changed: st.mtimeMs })
  write()
  void work()
  return key
}

/** Delete copies nothing points to any more. Another computer's are left alone. */
export function letGo(keys: string[]) {
  const s = state()
  const mine = keys.filter((k) => KEY.test(k) && k.startsWith(`attachments/${s.computer}/`))
  if (!mine.length) return
  s.up = s.up.filter((w) => !mine.includes(w.key))
  s.gone = [...new Set([...s.gone, ...mine])]
  write()
  void work()
}

/** The person turned it off: nothing more goes up. What's there stays until its conversation is deleted. */
export function stopKeeping() {
  state().up = []
  lastError = undefined
  write()
}

// ---- the Files page ----

/** Every copy in the vault, newest first, and the ones still on their way. */
export async function allKept(): Promise<{ files: KeptFile[]; shares: boolean }> {
  const files: KeptFile[] = []
  let next: string | undefined
  do {
    const page = await store().list('attachments/', next)
    for (const o of page.objects) if (KEY.test(o.key)) files.push({ key: o.key, size: o.size, at: Date.parse(o.changed) || 0 })
    next = page.next
  } while (next)
  const shares = await vaultSharesFiles()
  if (shares) {
    const links = new Map((await listLinks(vaultRequest)).map((l) => [l.key, l]))
    for (const f of files) {
      const l = links.get(f.key)
      if (l) f.link = { url: l.url, expires: l.expires }
    }
  }
  const there = new Set(files.map((f) => f.key))
  for (const w of state().up) if (!there.has(w.key)) files.push({ key: w.key, size: w.size, at: Date.now(), waiting: true })
  return { files: files.sort((a, b) => b.at - a.at), shares }
}

const checked = (key: string) => {
  if (!KEY.test(key)) throw new Error('That isn’t a file mine kept.')
  return key
}

/** Only ever from the person's click in the window (attachments.ts). */
export async function shareKept(key: string, name: string, days: number) {
  const l = await makeLink(vaultRequest, checked(key), name, days)
  return { url: l.url, expires: l.expires }
}

export const unshareKept = (key: string) => dropLink(vaultRequest, checked(key))

/** The person deletes one themselves, whichever computer it came from. */
export async function removeKept(key: string) {
  await store().remove(checked(key))
  const s = state()
  s.up = s.up.filter((w) => w.key !== key)
  write()
}

/** Whether trying later could go better: no line, or the vault having a moment. */
const later = (err: unknown) => {
  const status = (err as { status?: number }).status
  return !status || status >= 500 || status === 429 || status === 401
}

async function send(w: Waiting) {
  let st
  try {
    st = statSync(w.path)
  } catch {
    return // gone before it could be copied
  }
  // changed since the message: what's there now isn't what was sent
  if (st.size !== w.size || st.mtimeMs !== w.changed) return
  try {
    await store().put(w.key, w.path, 'application/octet-stream')
  } catch (err) {
    // the same file is there already
    if ((err as { status?: number }).status !== 409) throw err
  }
}

/** Work through what's waiting, one at a time. */
export async function work() {
  if (working) return
  working = true
  clearTimeout(timer)
  const s = state()
  try {
    while (s.gone.length || s.up.length) {
      if (!vaultOn()) return
      const can = await vaultKeepsFiles()
      if (can === null) throw new Error('mine can’t reach your vault just now.')
      if (!can) return
      const key = s.gone[0]
      const w = key ? undefined : s.up[0]
      try {
        if (key) await store().remove(key)
        else if (w) await send(w)
        lastError = undefined
      } catch (err) {
        if (later(err)) {
          // one that can't go shouldn't hold up the rest next time
          if (w) s.up = [...s.up.filter((x) => x !== w), w]
          throw err
        }
        // refused for good: say so, and get on with the rest
        lastError = (err as Error).message
      }
      if (key) s.gone = s.gone.filter((k) => k !== key)
      else s.up = s.up.filter((x) => x !== w)
      write()
    }
  } catch (err) {
    lastError = (err as Error).message
    timer = setTimeout(() => void work(), AGAIN)
    timer.unref()
  } finally {
    working = false
  }
}

const coming = new Map<string, Promise<string>>()

/** Bring a copy back, into a folder here. Answers where it is. */
export function bringBack(key: string, name: string, dir: string): Promise<string> {
  if (!KEY.test(key)) return Promise.reject(new Error('That isn’t a file mine kept.'))
  const own = join(dir, `kept-${key.split('/')[2].slice(0, 64)}`)
  const path = join(own, name)
  if (existsSync(path)) return Promise.resolve(path)
  const had = coming.get(path)
  if (had) return had
  const get = (async () => {
    const tmp = `${path}.part`
    try {
      const res = await store().get(key)
      if (!res.body) throw new Error('Your vault sent nothing back.')
      mkdirSync(own, { recursive: true })
      await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(tmp))
      renameSync(tmp, path)
      return path
    } catch (err) {
      rmSync(tmp, { force: true })
      throw err
    } finally {
      coming.delete(path)
    }
  })()
  coming.set(path, get)
  return get
}
