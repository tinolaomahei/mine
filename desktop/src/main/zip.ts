import { closeSync, fstatSync, openSync, readSync, writeSync } from 'node:fs'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

// A small zip writer and reader for mine's backups: deflate or store, no zip64,
// no encryption. Writing goes entry by entry to disk; reading checks every name
// and caps what an entry may grow to, so a hostile zip can't write outside the
// backup's own paths or fill the disk.

export type ZipEntry = { name: string; data: Buffer }

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(b: Buffer) {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const LIMIT = 0xfffffff0
/** Already squeezed: deflating these again only costs time. */
const STORED = /\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|m4a|mp3|ogg|opus|wav|woff2?|zip)$/i

/** A safe path inside a zip: forward slashes, no empty, dot or dot-dot parts. */
export const safeName = (name: string) =>
  name.length > 0 && name.length <= 400 && !name.startsWith('/') && !/[\\:\u0000-\u001f]/.test(name) && name.split('/').every((p) => p && p !== '.' && p !== '..')

function dosTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, date }
}

/** Write entries to a new zip file at path. */
export function writeZip(path: string, entries: Iterable<ZipEntry>) {
  const fd = openSync(path, 'w')
  const central: Buffer[] = []
  let offset = 0
  let count = 0
  const { time, date } = dosTime(new Date())
  const put = (b: Buffer) => {
    writeSync(fd, b)
    offset += b.length
  }
  try {
    for (const e of entries) {
      if (!safeName(e.name)) throw new Error(`“${e.name.slice(0, 80)}” can’t go in a zip.`)
      const name = Buffer.from(e.name, 'utf8')
      const crc = crc32(e.data)
      const squeezed = STORED.test(e.name) ? null : deflateRawSync(e.data)
      const deflate = !!squeezed && squeezed.length < e.data.length
      const body = deflate ? squeezed! : e.data
      if (offset + body.length + name.length + 30 > LIMIT || e.data.length > LIMIT) throw new Error('The backup would be over 4 GB, which mine can’t zip yet.')
      const head = Buffer.alloc(30)
      head.writeUInt32LE(0x04034b50, 0)
      head.writeUInt16LE(20, 4)
      head.writeUInt16LE(0x0800, 6) // names are UTF-8
      head.writeUInt16LE(deflate ? 8 : 0, 8)
      head.writeUInt16LE(time, 10)
      head.writeUInt16LE(date, 12)
      head.writeUInt32LE(crc, 14)
      head.writeUInt32LE(body.length, 18)
      head.writeUInt32LE(e.data.length, 22)
      head.writeUInt16LE(name.length, 26)
      const dir = Buffer.alloc(46)
      dir.writeUInt32LE(0x02014b50, 0)
      dir.writeUInt16LE(20, 4)
      dir.writeUInt16LE(20, 6)
      head.copy(dir, 8, 6, 30) // flags through name length are the same
      dir.writeUInt32LE(offset, 42)
      central.push(dir, name)
      put(head)
      put(name)
      put(body)
      count++
      if (count > 0xffff) throw new Error('The backup has too many files to zip.')
    }
    const start = offset
    for (const b of central) put(b)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(count, 8)
    end.writeUInt16LE(count, 10)
    end.writeUInt32LE(offset - start, 12)
    end.writeUInt32LE(start, 16)
    put(end)
  } finally {
    closeSync(fd)
  }
}

function readAt(fd: number, pos: number, len: number) {
  const b = Buffer.alloc(len)
  let got = 0
  while (got < len) {
    const n = readSync(fd, b, got, len - got, pos + got)
    if (!n) break
    got += n
  }
  return b.subarray(0, got)
}

/** Every file in a zip, by name. Throws on anything mine wouldn't have written. */
export function readZip(path: string, caps: { files: number; entry: number; total: number }): Map<string, Buffer> {
  const fd = openSync(path, 'r')
  const bad = () => new Error('That file isn’t a zip mine can read.')
  try {
    const size = fstatSync(fd).size
    const tail = readAt(fd, Math.max(0, size - 22 - 0xffff), Math.min(size, 22 + 0xffff))
    let at = -1
    for (let i = tail.length - 22; i >= 0; i--)
      if (tail.readUInt32LE(i) === 0x06054b50) {
        at = i
        break
      }
    if (at < 0) throw bad()
    const count = tail.readUInt16LE(at + 10)
    const dirSize = tail.readUInt32LE(at + 12)
    const dirAt = tail.readUInt32LE(at + 16)
    if (count > caps.files) throw new Error(`That zip has over ${caps.files} files in it.`)
    if (dirAt + dirSize > size) throw bad()
    const dir = readAt(fd, dirAt, dirSize)
    const out = new Map<string, Buffer>()
    let total = 0
    for (let p = 0, n = 0; n < count; n++) {
      if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) throw bad()
      const flags = dir.readUInt16LE(p + 8)
      const method = dir.readUInt16LE(p + 10)
      const crc = dir.readUInt32LE(p + 16)
      const packed = dir.readUInt32LE(p + 20)
      const full = dir.readUInt32LE(p + 24)
      const nameLen = dir.readUInt16LE(p + 28)
      const extra = dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32)
      const local = dir.readUInt32LE(p + 42)
      const name = dir.subarray(p + 46, p + 46 + nameLen).toString('utf8')
      p += 46 + nameLen + extra
      if (name.endsWith('/')) continue // a folder
      if (flags & 1) throw new Error('That zip is password-protected.')
      if (!safeName(name)) throw new Error(`That zip has a file mine won’t write (“${name.slice(0, 80)}”).`)
      if (method !== 0 && method !== 8) throw new Error(`That zip squeezes ${name.slice(0, 80)} in a way mine can’t read.`)
      if (full > caps.entry) throw new Error(`${name.slice(0, 80)} in that zip is too big.`)
      total += full
      if (total > caps.total) throw new Error('What’s in that zip is too big to bring in.')
      const head = readAt(fd, local, 30)
      if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw bad()
      const bodyAt = local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      const body = readAt(fd, bodyAt, packed)
      const data = method === 8 ? inflateRawSync(body, { maxOutputLength: Math.max(full, 1) }) : body
      if (data.length !== full || crc32(data) !== crc) throw new Error(`${name.slice(0, 80)} in that zip is damaged.`)
      out.set(name, data)
    }
    return out
  } finally {
    closeSync(fd)
  }
}
