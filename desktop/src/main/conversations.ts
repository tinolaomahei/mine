import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import type { ConversationHit, ConversationLabel, ConversationRecord, ConversationSummary } from '@shared/ipc'
import { computerOf, isRemote } from '@shared/computers'
import { getComputer } from './remote/computers'
import { letGo } from './storage/kept'

// Saved conversations: one JSON file each in userData/conversations. The list
// is built once from disk and kept in memory after that.

const dir = () => join(app.getPath('userData'), 'conversations')
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fileOf = (id: string) => {
  if (!ID.test(id)) throw new Error('Not a conversation id')
  return join(dir(), `${id}.json`)
}

let index: Map<string, ConversationSummary> | undefined

const summarise = (r: ConversationRecord): ConversationSummary => ({
  id: r.id,
  title: r.title,
  harness: r.harness,
  workdir: r.workdir,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  messages: r.turns.filter((t) => (t as { kind?: string }).kind === 'user').length,
  ...(r.pinned ? { pinned: true } : {}),
  ...(r.screen ? { screen: r.screen } : {}),
})

function read(file: string): ConversationRecord | null {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8')) as ConversationRecord
    return ID.test(r.id) && Array.isArray(r.turns) ? r : null
  } catch {
    return null
  }
}

function load() {
  if (index) return index
  index = new Map()
  mkdirSync(dir(), { recursive: true })
  for (const name of readdirSync(dir())) {
    if (!name.endsWith('.json')) continue
    const r = read(join(dir(), name))
    if (r) index.set(r.id, summarise(r))
  }
  return index
}

function save(r: ConversationRecord) {
  if (!ID.test(r.id) || !Array.isArray(r.turns)) throw new Error('Not a conversation')
  const clean: ConversationRecord = {
    id: r.id,
    title: String(r.title ?? '').slice(0, 200),
    harness: r.harness ?? null,
    workdir: String(r.workdir ?? ''),
    createdAt: Number(r.createdAt) || Date.now(),
    updatedAt: Number(r.updatedAt) || Date.now(),
    sessions: r.sessions ?? {},
    turns: r.turns,
    ...(typeof r.named === 'string' && r.named.trim() ? { named: r.named.trim().slice(0, 200) } : {}),
    ...(r.pinned === true ? { pinned: true } : {}),
    ...(typeof r.screen === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.screen) ? { screen: r.screen } : {}),
  }
  mkdirSync(dir(), { recursive: true })
  const file = fileOf(clean.id)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(clean))
  renameSync(tmp, file)
  load().set(clean.id, summarise(clean))
}

/** A conversation from a backup, kept unless one with its id is here already. Returns whether it came in. */
export function restoreConversation(raw: unknown): boolean {
  const r = (raw ?? {}) as ConversationRecord
  if (typeof r.id !== 'string' || !ID.test(r.id) || !Array.isArray(r.turns) || load().has(r.id)) return false
  save(r)
  return true
}

type Said = { kind?: string; text?: unknown }

/** Rename or pin a saved conversation. When it was last used stays as it was, so it keeps its place in the list. */
function label(id: string, l: ConversationLabel): boolean {
  const r = read(fileOf(id))
  if (!r) return false
  if (l.title !== undefined) {
    const named = String(l.title ?? '').trim()
    const first = (r.turns as Said[]).find((t) => t.kind === 'user')?.text
    r.named = named || undefined
    r.title = named || String(first ?? 'Untitled').replace(/\s+/g, ' ').trim().slice(0, 80)
  }
  if (l.pinned !== undefined) r.pinned = l.pinned === true
  save(r)
  return true
}

// ---- looking through what was said ----

/** What was said in each, read from disk once and again only when it changes. */
const texts = new Map<string, { at: number; text: string }>()

async function textOf(c: ConversationSummary): Promise<string> {
  const had = texts.get(c.id)
  if (had?.at === c.updatedAt) return had.text
  let text = ''
  try {
    const r = JSON.parse(await readFile(fileOf(c.id), 'utf8')) as ConversationRecord
    text = (r.turns as Said[])
      .filter((t) => (t.kind === 'user' || t.kind === 'agent') && typeof t.text === 'string')
      .map((t) => t.text)
      .join('\n\n')
  } catch {
    /* gone or unreadable: nothing to find in it */
  }
  texts.set(c.id, { at: c.updatedAt, text })
  return text
}

async function search(query: string): Promise<ConversationHit[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi')
  const out: ConversationHit[] = []
  for (const c of [...load().values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const text = await textOf(c)
    const at = text.search(re)
    if (at < 0) continue
    const from = Math.max(0, at - 40)
    const snippet = text.slice(from, at + q.length + 90).replace(/\s+/g, ' ').trim()
    out.push({ id: c.id, snippet: (from ? '…' : '') + snippet, count: text.match(re)?.length ?? 1 })
  }
  return out
}

/** The vault's copies of the files on a conversation's messages. */
const storedIn = (r: ConversationRecord | null) =>
  ((r?.turns ?? []) as { files?: { stored?: unknown }[] }[]).flatMap((t) => (Array.isArray(t.files) ? t.files : []).flatMap((f) => (typeof f?.stored === 'string' ? [f.stored] : [])))

/** What each of the vault's copies is called, and the newest conversation it's in. */
export async function namesOfStored(): Promise<Map<string, { name: string; path: string; conversation: { id: string; title: string } }>> {
  const out = new Map<string, { name: string; path: string; conversation: { id: string; title: string } }>()
  for (const c of [...load().values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
    try {
      const text = await readFile(fileOf(c.id), 'utf8')
      if (!text.includes('"stored":"attachments/')) continue
      for (const t of (JSON.parse(text) as ConversationRecord).turns as { files?: { stored?: unknown; name?: unknown; path?: unknown }[] }[])
        for (const f of Array.isArray(t.files) ? t.files : [])
          if (typeof f?.stored === 'string' && !out.has(f.stored)) out.set(f.stored, { name: String(f.name ?? ''), path: String(f.path ?? ''), conversation: { id: c.id, title: c.title } })
    } catch {
      /* gone or unreadable: its files show without a name */
    }
  }
  return out
}

/** Let the vault's copies go with their conversation, except any another conversation (a branch, say) still has. */
async function letFilesGo(keys: string[]) {
  let left = [...new Set(keys)]
  for (const id of [...load().keys()]) {
    if (!left.length) return
    try {
      const text = await readFile(fileOf(id), 'utf8')
      left = left.filter((k) => !text.includes(k))
    } catch (err) {
      // can't tell what it has, so nothing goes
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return
    }
  }
  letGo(left)
}

export function wireConversations() {
  ipcMain.handle('conversations:list', () => [...load().values()].sort((a, b) => b.updatedAt - a.updatedAt))
  ipcMain.handle('conversations:get', (_e, id: string) => {
    const record = read(fileOf(id))
    if (!record) return null
    // a folder on another computer is there while mine still knows the computer; checking would wait on the network
    const there = isRemote(record.workdir) ? !!getComputer(computerOf(record.workdir)!) : !!record.workdir && existsSync(record.workdir)
    return { record, workdirExists: there }
  })
  ipcMain.handle('conversations:save', (_e, r: ConversationRecord) => save(r))
  ipcMain.handle('conversations:label', (_e, id: string, l: ConversationLabel) => label(String(id), l ?? {}))
  ipcMain.handle('conversations:search', (_e, query: string) => search(String(query)))
  ipcMain.handle('conversations:delete', (_e, id: string) => {
    const stored = storedIn(read(fileOf(id)))
    rmSync(fileOf(id), { force: true })
    load().delete(id)
    texts.delete(id)
    void letFilesGo(stored)
  })
}
