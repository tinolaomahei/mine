// A logo for every connection, so the person can see at a glance which service
// it is before trusting it with an account. mine's own services ship theirs;
// for one an agent designs, mine fetches it once, from the logo's address or
// the service's website, and keeps it as a small image with the connection.

const MAX_IMAGE = 300_000
const MAX_PAGE = 1_500_000
const TIMEOUT = 8000
const IMAGE = /^image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/

export const isLogo = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= MAX_IMAGE * 1.4 && /^data:image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/.test(s)

function https(raw: string, base?: URL) {
  try {
    const u = new URL(raw, base)
    return u.protocol === 'https:' ? u : null
  } catch {
    return null
  }
}

/** What an image really is, from its first bytes; servers often say octet-stream for an .ico. */
function sniff(buf: Buffer, said: string) {
  const type = said.split(';')[0].trim().toLowerCase()
  if (IMAGE.test(type)) return type
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf.subarray(0, 4).toString() === 'GIF8') return 'image/gif'
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
  if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(buf.subarray(0, 300).toString())) return 'image/svg+xml'
  return null
}

async function get(url: URL) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT), headers: { accept: 'image/*,text/html;q=0.8,*/*;q=0.5' } })
  if (!r.ok) return null
  const buf = Buffer.from(await r.arrayBuffer())
  return buf.length > MAX_PAGE ? null : { buf, said: r.headers.get('content-type') ?? '', at: new URL(r.url) }
}

/** The icons a web page names, the larger kinds first. */
function iconsIn(html: string, base: URL): URL[] {
  const found: { url: URL; rank: number }[] = []
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1].toLowerCase() ?? ''
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    const url = href && rel.includes('icon') ? https(href, base) : null
    if (url) found.push({ url, rank: rel.includes('apple-touch-icon') ? 0 : /\.svg(\?|$)/i.test(url.pathname) ? 1 : 2 })
  }
  return found.sort((a, b) => a.rank - b.rank).map((x) => x.url)
}

const asData = (type: string, buf: Buffer) => `data:${type};base64,${buf.toString('base64')}`

/** Fetch a logo from its own address, or find one on a website. */
export async function fetchLogo(raw: string): Promise<string> {
  const start = https(String(raw ?? '').trim())
  if (!start) throw new Error('logo must be an https address: the logo itself, or the service’s website.')
  const page = await get(start).catch(() => null)
  const tries: URL[] = []
  if (page) {
    const type = sniff(page.buf, page.said)
    if (type && page.buf.length <= MAX_IMAGE) return asData(type, page.buf)
    if (/text\/html/i.test(page.said)) tries.push(...iconsIn(page.buf.toString('utf8'), page.at))
  }
  tries.push(new URL('/favicon.ico', page?.at ?? start))
  for (const u of tries.slice(0, 5)) {
    const got = await get(u).catch(() => null)
    const type = got && got.buf.length <= MAX_IMAGE ? sniff(got.buf, got.said) : null
    if (got && type) return asData(type, got.buf)
  }
  throw new Error(`mine couldn’t find a logo at ${start.href}. Give the address of the logo itself (png, svg or ico), or the service’s own website.`)
}
