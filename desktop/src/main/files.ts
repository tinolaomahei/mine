import { openSync, readSync, closeSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { ipcMain, shell } from 'electron'
import type { FileEntry, FileFound, FileListing, FilePreview, FileSaved } from '@shared/commands'
import { isRemote } from '@shared/computers'
import * as remote from './remote/files'

// Reading a file for the preview in a file view: text (capped), images as
// data URLs, and anything binary or huge just described.

const TEXT_MAX = 256 * 1024
const IMAGE_MAX = 10 * 1024 * 1024
const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
}

export function previewFile(path: string): FilePreview {
  const st = statSync(path)
  if (st.isDirectory()) return { kind: 'error', path, message: 'That’s a folder.' }
  const ext = extname(path).toLowerCase()
  if (IMAGES[ext]) return previewBytes(path, st.size, st.mtimeMs, st.size > IMAGE_MAX ? undefined : readFileSync(path))
  const n = Math.min(st.size, TEXT_MAX)
  const buf = Buffer.alloc(n)
  const fd = openSync(path, 'r')
  try {
    readSync(fd, buf, 0, n, 0)
  } finally {
    closeSync(fd)
  }
  return previewBytes(path, st.size, st.mtimeMs, buf)
}

/** How many bytes a preview needs: all of an image (if it isn't huge), the start of anything else. */
export const previewLimit = (path: string, size?: number) => {
  const image = !!IMAGES[extname(path).toLowerCase()]
  return image ? (size !== undefined && size > IMAGE_MAX ? 0 : IMAGE_MAX) : TEXT_MAX
}

/** A preview from a file's first bytes (all of them, for an image). No bytes: too big to show. */
export function previewBytes(path: string, size: number, modified: number, buf: Buffer | undefined): FilePreview {
  const ext = extname(path).toLowerCase()
  const base = { path, size, modified }
  if (!buf) return { kind: 'binary', ...base }
  if (IMAGES[ext]) return { kind: 'image', ...base, src: `data:${IMAGES[ext]};base64,${buf.toString('base64')}` }
  // a NUL byte early on means it isn't text
  if (buf.subarray(0, 8192).includes(0)) return { kind: 'binary', ...base }
  let text = buf.toString('utf8')
  const bom = text.charCodeAt(0) === 0xfeff
  if (size > TEXT_MAX) text = text.slice(0, text.lastIndexOf('\n') > 0 ? text.lastIndexOf('\n') : text.length)
  return { kind: 'text', ...base, text: text.replace(/^﻿/, ''), truncated: size > TEXT_MAX, ext, bom }
}

const LIST_MAX = 3000

/** One folder's contents, folders first, for the explorer's tree. */
export function listDir(path: string): FileListing {
  const all = readdirSync(path, { withFileTypes: true })
  const entries: FileEntry[] = []
  for (const d of all.slice(0, LIST_MAX)) {
    const full = join(path, d.name)
    let isDir = d.isDirectory()
    let size: number | undefined
    let modified: number | undefined
    try {
      const st = statSync(full)
      isDir = st.isDirectory()
      size = isDir ? undefined : st.size
      modified = st.mtimeMs
    } catch {
      /* broken link or no access: list it anyway */
    }
    entries.push({ name: d.name, path: full, kind: isDir ? 'dir' : 'file', size, modified })
  }
  entries.sort((a, b) =>
    a.kind !== b.kind ? (a.kind === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  )
  const parent = dirname(path)
  return { path, parent: parent !== path ? parent : undefined, entries, more: Math.max(0, all.length - LIST_MAX) }
}

// ---- finding a file by name ----------------------------------------------------------

/** Folders a search never goes into: dependencies, version control, build output. */
const SKIP = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'out', 'build', '.next', '.nuxt', '.cache', '.turbo', 'coverage', '__pycache__', '.venv', 'venv', 'target', '.gradle', '.idea', '.vs'])
const FIND_MAX = 8

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const stem = (name: string) => name.replace(/\.[^.]+$/, '')

/** How well a name fits what was asked for, 0 for not at all. Spoken names ("package json") match written ones (package.json). */
export function nameScore(name: string, query: string): number {
  const n = name.toLowerCase()
  const q = query.toLowerCase().trim()
  if (!q) return 0
  if (n === q) return 100
  if (stem(n) === q) return 92
  const cn = compact(n)
  const cq = compact(q)
  if (!cq) return 0
  if (cn === cq) return 88
  if (compact(stem(n)) === cq) return 84
  if (cn.startsWith(cq)) return 64
  if (cn.includes(cq)) return 54
  const words = q.split(/[^a-z0-9]+/).filter(Boolean)
  if (words.length > 1 && words.every((w) => cn.includes(w))) return 44
  return 0
}

type Lister = (dir: string) => Promise<{ entries: { name: string; path: string; dir: boolean }[]; error?: string }>

const listLocal: Lister = async (dir) => {
  try {
    const all = await readdir(dir, { withFileTypes: true })
    // links aren't followed, so a loop of them can't trap the search
    return { entries: all.map((d) => ({ name: d.name, path: join(dir, d.name), dir: d.isDirectory() })) }
  } catch (err) {
    return { entries: [], error: (err as Error).message }
  }
}

const listRemote: Lister = async (dir) => {
  const l = await remote.listDir(dir)
  return { entries: l.entries.map((e) => ({ name: e.name, path: e.path, dir: e.kind === 'dir' })), error: l.error }
}

/**
 * Find files and folders by name under root, a level at a time so the nearest
 * come first. Stops after a few seconds (longer on another computer, where
 * each folder is a round trip) and returns the best it has.
 */
export async function findFiles(root: string, query: string): Promise<FileFound> {
  const far = isRemote(root)
  const list = far ? listRemote : listLocal
  const deadline = Date.now() + (far ? 12_000 : 4_000)
  const width = far ? 4 : 24
  const found: { entry: FileEntry; score: number; depth: number }[] = []
  let level = [root]
  let depth = 0
  let searched = 0
  const first = await list(root)
  if (first.error) return { matches: [], searched: 0, error: first.error }
  const seen = new Map([[root, first]])
  while (level.length && Date.now() < deadline) {
    const next: string[] = []
    for (let i = 0; i < level.length && Date.now() < deadline; i += width) {
      const batch = level.slice(i, i + width)
      const listed = await Promise.all(batch.map((d) => seen.get(d) ?? list(d)))
      for (const l of listed)
        for (const e of l.entries) {
          searched++
          const score = nameScore(e.name, query) - (e.dir ? 6 : 0)
          if (score > 0) found.push({ entry: { name: e.name, path: e.path, kind: e.dir ? 'dir' : 'file' }, score, depth })
          if (e.dir && !SKIP.has(e.name)) next.push(e.path)
        }
    }
    seen.clear()
    // on another computer each folder is a round trip: an exact name found near the top will do
    if (far && found.some((f) => f.score >= 88)) break
    level = next
    depth++
  }
  found.sort((a, b) => b.score - a.score || a.depth - b.depth || a.entry.path.length - b.entry.path.length)
  return { matches: found.slice(0, FIND_MAX).map((f) => f.entry), searched }
}

/**
 * Save text to a file. Refuses if the file changed on disk since `expected`
 * (its modified time when opened), unless forced. 'new' makes the file and
 * never replaces one that's there.
 */
export function saveFile(path: string, text: string, expected?: number | 'new', force = false): FileSaved {
  try {
    if (expected === 'new') {
      writeFileSync(path, text, { encoding: 'utf8', flag: 'wx' })
      return { ok: true, modified: statSync(path).mtimeMs }
    }
    const st = statSync(path, { throwIfNoEntry: false })
    if (st?.isDirectory()) return { ok: false, error: 'That’s a folder.' }
    if (st && expected && !force && Math.abs(st.mtimeMs - expected) > 1)
      return { ok: false, conflict: true, error: 'It changed on disk since you opened it.' }
    writeFileSync(path, text, 'utf8')
    return { ok: true, modified: statSync(path).mtimeMs }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EEXIST') return { ok: false, exists: true, error: `${basename(path)} is already there. Pick another name.` }
    if (code === 'ENOENT') return { ok: false, error: 'That folder isn’t there any more.' }
    return { ok: false, error: code === 'EPERM' || code === 'EACCES' ? 'mine isn’t allowed to write that file.' : (err as Error).message }
  }
}

export function wireFiles() {
  ipcMain.handle('files:write', (_e, path: string, text: string, expected?: number | 'new', force?: boolean) => {
    if (isRemote(path)) return remote.saveFile(String(path), String(text), expected, force === true)
    return saveFile(String(path), String(text), expected, force === true)
  })
  ipcMain.handle('files:list', async (_e, path: string) => {
    if (isRemote(path)) return remote.listDir(String(path))
    try {
      return listDir(String(path))
    } catch (err) {
      return { path, entries: [], error: (err as NodeJS.ErrnoException).code === 'EPERM' ? 'mine isn’t allowed to read that folder.' : (err as Error).message }
    }
  })
  ipcMain.handle('files:find', async (_e, root: string, query: string) => {
    try {
      return await findFiles(String(root), String(query))
    } catch (err) {
      return { matches: [], searched: 0, error: (err as Error).message }
    }
  })
  ipcMain.handle('files:read', async (_e, path: string) => {
    if (isRemote(path)) return remote.previewFile(String(path))
    try {
      return previewFile(String(path))
    } catch (err) {
      return { kind: 'error', path, message: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'That file isn’t there any more.' : (err as Error).message }
    }
  })
  // a file on another computer has no app here to open it in
  ipcMain.handle('files:open', (_e, path: string) => (isRemote(path) ? 'That file is on another computer.' : shell.openPath(String(path))))
}
