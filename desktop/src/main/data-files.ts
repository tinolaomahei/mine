import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { join, resolve, sep } from 'node:path'

// Files that belong to a collection's documents (a card's picture, an avatar, a
// screenshot), kept on disk in userData/files/<collection>/ instead of as base64
// inside the collection's JSON. Each is named by a hash of its bytes, so the same
// image saved twice is one file. A document keeps the file's src
// ("/_files/<collection>/<name>"), and a widget that declares the collection
// loads it like any of its own files (widgets.ts). Only images, video and audio
// are kept, checked by their bytes, not their name.

export const filesDir = (userDir: string) => join(userDir, 'files')

/** The same names as data-store's collections (kept here so neither imports the other). */
const COLLECTION = /^[a-z0-9][a-z0-9_-]{0,47}$/
const MAX_FILE = 25 * 1024 * 1024
const NAME = /^[a-f0-9]{32}\.[a-z0-9]{2,5}$/

export const FILE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}

const at = (b: Buffer, offset: number, s: string) => b.subarray(offset, offset + s.length).toString('latin1') === s

/** What kind of file the bytes are, or null if mine doesn't keep that kind. */
export function sniff(b: Buffer): string | null {
  if (at(b, 0, '\x89PNG\r\n\x1a\n')) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a')) return 'gif'
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return 'webp'
  if (at(b, 0, 'RIFF') && at(b, 8, 'WAVE')) return 'wav'
  if (at(b, 4, 'ftyp')) return at(b, 8, 'avif') || at(b, 8, 'avis') ? 'avif' : 'mp4'
  if (at(b, 0, '\x1a\x45\xdf\xa3')) return 'webm'
  if (at(b, 0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3'
  if (at(b, 0, 'OggS')) return 'ogg'
  if (at(b, 0, '\x00\x00\x01\x00')) return 'ico'
  const head = b.subarray(0, 1024).toString('utf8').trimStart().toLowerCase()
  if ((head.startsWith('<svg') || head.startsWith('<?xml')) && head.includes('<svg')) return 'svg'
  return null
}

function dirOf(userDir: string, collection: string) {
  if (!COLLECTION.test(collection)) throw new Error(`"${collection}" isn't a collection name. Use lowercase letters, digits, - and _.`)
  return join(filesDir(userDir), collection)
}

export type SavedFile = { src: string; type: string; bytes: number }

/** Keep some bytes for a collection. Returns the src a document keeps and a widget loads. */
export function saveFile(userDir: string, collection: string, raw: Uint8Array): SavedFile {
  const bytes = Buffer.from(raw)
  if (!bytes.length) throw new Error('That file is empty.')
  if (bytes.length > MAX_FILE) throw new Error('That file is over 25 MB.')
  const ext = sniff(bytes)
  if (!ext) throw new Error('mine only keeps images, video and audio (png, jpg, gif, webp, avif, svg, ico, mp4, webm, mp3, wav, ogg).')
  const dir = dirOf(userDir, collection)
  const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`
  const file = join(dir, name)
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, bytes)
    renameSync(tmp, file)
  }
  return { src: `/_files/${collection}/${name}`, type: FILE_TYPES[ext], bytes: bytes.length }
}

/** Where a kept file is on disk, from its collection and name, or null. */
export function filePath(userDir: string, collection: string, name: string): string | null {
  if (!COLLECTION.test(collection) || !NAME.test(name)) return null
  const file = join(filesDir(userDir), collection, name)
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null
}

/** A copy of a file on this computer. Never one of mine's own. */
export function saveLocalFile(userDir: string, collection: string, path: string): SavedFile {
  const full = resolve(path)
  const mine = resolve(userDir)
  if (full === mine || full.toLowerCase().startsWith((mine + sep).toLowerCase())) throw new Error('That file is one of mine’s own.')
  const st = statSync(full, { throwIfNoEntry: false })
  if (!st?.isFile()) throw new Error(`There's no file at ${path}.`)
  if (st.size > MAX_FILE) throw new Error('That file is over 25 MB.')
  return saveFile(userDir, collection, readFileSync(full))
}

/** True for addresses on this computer or a private network, which mine won't fetch for anyone. */
function privateAddress(ip: string) {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224
  }
  const v6 = ip.toLowerCase()
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')
}

async function publicUrl(raw: string) {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`“${raw.slice(0, 120)}” isn’t a web address.`)
  }
  if (url.protocol !== 'https:') throw new Error('mine only downloads files over https.')
  if (url.username || url.password) throw new Error('mine won’t send a name or password in an address.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address)
  if (!ips.length || ips.some(privateAddress)) throw new Error(`mine won’t download from ${host}: it’s on this computer or a private network.`)
  return url
}

/** Download a file from the web and keep it for a collection. Public https only, and no one's details are sent. */
export async function downloadFile(userDir: string, collection: string, raw: string): Promise<SavedFile> {
  dirOf(userDir, collection)
  let url = await publicUrl(raw)
  for (let hop = 0; hop < 6; hop++) {
    const r = await fetch(url, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'mine' } })
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      url = await publicUrl(new URL(r.headers.get('location')!, url).toString())
      continue
    }
    if (!r.ok) throw new Error(`${url.host} answered ${r.status}.`)
    if (Number(r.headers.get('content-length') ?? 0) > MAX_FILE) throw new Error('That file is over 25 MB.')
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.length
      if (total > MAX_FILE) throw new Error('That file is over 25 MB.')
      chunks.push(Buffer.from(chunk))
    }
    return saveFile(userDir, collection, Buffer.concat(chunks))
  }
  throw new Error('That address redirects too many times.')
}

/** Every file a collection keeps, gone with it. */
export function dropFiles(userDir: string, collection: string) {
  rmSync(dirOf(userDir, collection), { recursive: true, force: true })
}

/**
 * Files no document in their collection mentions any more, removed. Only ones
 * older than a day, so a file saved just before its document is put is kept.
 */
export function sweepFiles(userDir: string, collectionText: (collection: string) => string | null) {
  let removed = 0
  const day = Date.now() - 24 * 60 * 60 * 1000
  let collections: string[] = []
  try {
    collections = readdirSync(filesDir(userDir)).filter((c) => COLLECTION.test(c))
  } catch {
    return 0 // none yet
  }
  for (const c of collections) {
    const text = collectionText(c)
    const dir = join(filesDir(userDir), c)
    for (const name of readdirSync(dir)) {
      const file = join(dir, name)
      const st = statSync(file, { throwIfNoEntry: false })
      if (!st?.isFile() || st.mtimeMs > day) continue
      if (text && text.includes(name)) continue
      rmSync(file, { force: true })
      removed++
    }
  }
  return removed
}
