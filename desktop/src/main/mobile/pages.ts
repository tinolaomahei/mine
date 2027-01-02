import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { checkPage, PAGE_NAME, type MobilePage } from '@shared/mobile'

// Phone pages on disk, one JSON file each in userData/mobile/pages. Every one
// is checked again when it's read, so what goes to a phone is always a page it
// can draw.

/** page: as the agent wrote it. icons: the drawings it uses, sent along so the phone needs none of its own. hash covers both. */
export type StoredPage = { name: string; page: MobilePage; icons: Record<string, string[]>; hash: string }

const MAX_PAGES = 100
const dir = () => join(app.getPath('userData'), 'mobile', 'pages')
let pages = new Map<string, StoredPage>()
let broken: { name: string; error: string }[] = []

let drawings: Record<string, string[]> | undefined
const allIcons = () => (drawings ??= JSON.parse(readFileSync(join(__dirname, '../../resources/mobile-icons.json'), 'utf8')) as Record<string, string[]>)

/** Names close to one that isn't there, for the agent that guessed. */
function near(name: string) {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)
  return Object.keys(allIcons())
    .filter((n) => words.some((w) => n.split('-').includes(w)))
    .slice(0, 6)
}

function build(name: string, raw: unknown): StoredPage {
  const { errors, icons } = checkPage(raw)
  const drawn: Record<string, string[]> = {}
  for (const i of icons) {
    if (Object.hasOwn(allIcons(), i)) drawn[i] = allIcons()[i]
    else errors.push(`there’s no Lucide icon “${i}”${near(i).length ? `; there’s ${near(i).join(', ')}` : ''}`)
  }
  if (errors.length) throw new Error(`The page isn’t right yet:\n- ${errors.join('\n- ')}`)
  const page = raw as MobilePage
  return { name, page, icons: drawn, hash: createHash('sha256').update(JSON.stringify([page, drawn])).digest('hex').slice(0, 32) }
}

export function loadPages() {
  pages = new Map()
  broken = []
  let files: string[] = []
  try {
    files = readdirSync(dir()).filter((f) => f.endsWith('.json') && PAGE_NAME.test(f.slice(0, -5)))
  } catch {
    /* none yet */
  }
  for (const f of files) {
    const name = f.slice(0, -5)
    try {
      pages.set(name, build(name, JSON.parse(readFileSync(join(dir(), f), 'utf8'))))
    } catch (err) {
      broken.push({ name, error: (err as Error).message })
    }
  }
}

export const allPages = () => [...pages.values()].sort((a, b) => a.page.title.localeCompare(b.page.title))
export const brokenPages = () => broken
export const hasPage = (name: string) => pages.has(name)

/** Every collection some page uses: all a phone may read or change. */
export const pageData = () => new Set(allPages().flatMap((p) => p.page.data ?? []))

export function savePage(name: string, raw: unknown): { fresh: boolean } {
  if (!PAGE_NAME.test(name)) throw new Error('name must be lowercase-with-dashes, like living-room.')
  const was = pages.get(name)
  if (!was && pages.size >= MAX_PAGES) throw new Error(`There are ${MAX_PAGES} pages already. Remove some first.`)
  const p = build(name, raw)
  mkdirSync(dir(), { recursive: true })
  const file = join(dir(), `${name}.json`)
  writeFileSync(`${file}.tmp`, JSON.stringify(p.page, null, 2))
  renameSync(`${file}.tmp`, file)
  pages.set(name, p)
  broken = broken.filter((b) => b.name !== name)
  return { fresh: !was }
}

export function removePage(name: string): boolean {
  if (!PAGE_NAME.test(name)) return false
  const had = pages.delete(name) || broken.some((b) => b.name === name)
  broken = broken.filter((b) => b.name !== name)
  rmSync(join(dir(), `${name}.json`), { force: true })
  return had
}
