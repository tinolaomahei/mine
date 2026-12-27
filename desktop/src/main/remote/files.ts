import type { FileEntry, FileListing, FilePreview, FileSaved } from '@shared/commands'
import { locationOf, parseLocation, posixJoin, posixParent } from '@shared/computers'
import { previewBytes, previewLimit } from '../files'
import { computerFor } from './computers'
import { delimiter, session, sq } from './ssh'

// The explorer on another computer: the same listing, preview and save as on
// this one, done by small scripts over the computer's ssh shell. Paths in and
// out are locations (ssh://devbox/home/tino/x), so the window never needs to
// know which computer a file is on.

const LIST_MAX = 3000
const TAB = '\t'

// GNU stat (Linux) and BSD stat (macOS) take different formats
const STAT = `if stat -c %s / >/dev/null 2>&1; then __st() { stat -L -c '%F${TAB}%s${TAB}%Y${TAB}%n' -- "$@" 2>/dev/null; }; else __st() { stat -L -f '%HT${TAB}%z${TAB}%m${TAB}%N' -- "$@" 2>/dev/null; }; fi`

const words = (err: string, fallback: string) => err.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ') || fallback

export async function listDir(loc: string): Promise<FileListing> {
  const { computer, path } = parseLocation(loc)
  const parent = posixParent(path)
  const out: FileListing = { path: loc, parent: parent ? locationOf(computer, parent) : undefined, entries: [] }
  try {
    const c = computerFor(loc)
    const r = await session(c).exec(
      `${STAT}
cd -- ${sq(path)} 2>/dev/null || { [ -d ${sq(path)} ] && echo "mine isn’t allowed to read that folder." >&2 || echo "There’s no folder there." >&2; exit 3; }
__st * .[!.]* ..?*
true`,
      30_000,
    )
    if (r.code !== 0) return { ...out, error: words(r.stderr, 'Couldn’t read that folder.') }
    const entries: FileEntry[] = []
    let total = 0
    for (const line of r.stdout.toString('utf8').split('\n')) {
      if (!line) continue
      const [kind, size, mtime, ...rest] = line.split(TAB)
      const name = rest.join(TAB)
      if (!name || name === '.' || name === '..') continue
      total++
      if (entries.length >= LIST_MAX) continue
      const isDir = /^directory$/i.test(kind)
      entries.push({ name, path: locationOf(computer, posixJoin(path, name)), kind: isDir ? 'dir' : 'file', size: isDir ? undefined : Number(size) || 0, modified: Number(mtime) * 1000 || undefined })
    }
    entries.sort((a, b) =>
      a.kind !== b.kind ? (a.kind === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    )
    return { ...out, entries, more: Math.max(0, total - entries.length) }
  } catch (err) {
    return { ...out, error: (err as Error).message }
  }
}

export async function previewFile(loc: string): Promise<FilePreview> {
  const { path } = parseLocation(loc)
  try {
    const c = computerFor(loc)
    const limit = previewLimit(path)
    const r = await session(c).exec(
      `p=${sq(path)}
[ -e "$p" ] || { echo "That file isn’t there any more." >&2; exit 2; }
[ -d "$p" ] && { echo "That’s a folder." >&2; exit 5; }
[ -r "$p" ] || { echo "mine isn’t allowed to read that file." >&2; exit 4; }
s=$(stat -L -c %s -- "$p" 2>/dev/null || stat -L -f %z -- "$p")
m=$(stat -L -c %Y -- "$p" 2>/dev/null || stat -L -f %m -- "$p")
printf '%s %s\\n' "$s" "$m"
[ "$s" -gt ${limit} ] && [ ${limit} -gt ${previewLimit('x.txt')} ] && exit 0
head -c ${limit || 1} -- "$p"`,
      60_000,
    )
    if (r.code !== 0) return { kind: 'error', path: loc, message: words(r.stderr, 'Couldn’t read that file.') }
    const nl = r.stdout.indexOf(0x0a)
    const [size, mtime] = r.stdout.subarray(0, nl).toString('utf8').split(' ').map(Number)
    const body = r.stdout.subarray(nl + 1)
    // an image too big to show comes back with no bytes
    const tooBig = previewLimit(path, size) === 0 || (limit > previewLimit('x.txt') && size > limit)
    return previewBytes(loc, size, mtime * 1000, tooBig ? undefined : body)
  } catch (err) {
    return { kind: 'error', path: loc, message: (err as Error).message }
  }
}

/**
 * Save text to a file there. Refuses if it changed since `expected` (its
 * modified time when opened, to the second), unless forced. Writes into the
 * file rather than replacing it, so its permissions and owner stay. 'new'
 * makes the file and never replaces one that's there.
 */
export async function saveFile(loc: string, text: string, expected?: number | 'new', force = false): Promise<FileSaved> {
  const { path } = parseLocation(loc)
  const since = typeof expected === 'number' && expected ? String(Math.floor(expected / 1000)) : ''
  try {
    const c = computerFor(loc)
    const b64 = Buffer.from(text, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\n')
    const end = delimiter(b64)
    const r = await session(c).exec(
      `p=${sq(path)}
[ -d "$p" ] && { echo "That’s a folder." >&2; exit 5; }
${expected === 'new' ? '[ -e "$p" ] && { echo EXISTS; exit 0; }' : ''}
__m() { stat -c %Y -- "$1" 2>/dev/null || stat -f %m -- "$1"; }
if [ -e "$p" ] && [ ${force ? 1 : 0} = 0 ] && [ -n ${sq(since)} ]; then
  [ "$(__m "$p")" = ${sq(since)} ] || { echo CONFLICT; exit 0; }
fi
$__b64d >"$__mt/w" <<'${end}'
${b64}${end}
cat "$__mt/w" >"$p" 2>/dev/null || { echo "mine isn’t allowed to write that file." >&2; exit 6; }
printf 'OK %s\\n' "$(__m "$p")"`,
      60_000,
    )
    if (r.code !== 0) return { ok: false, error: words(r.stderr, 'Couldn’t save it.') }
    const out = r.stdout.toString('utf8').trim()
    if (out === 'EXISTS') return { ok: false, exists: true, error: `${path.split('/').pop()} is already there. Pick another name.` }
    if (out === 'CONFLICT') return { ok: false, conflict: true, error: 'It changed since you opened it.' }
    return { ok: true, modified: Number(out.replace(/^OK /, '')) * 1000 }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
