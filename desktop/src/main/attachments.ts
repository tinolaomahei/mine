import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'
import { app, clipboard, dialog, ipcMain, type BrowserWindow } from 'electron'
import type { Answer, Attachment } from '@shared/ipc'
import { namesOfStored } from './conversations'
import { computerFor } from './remote/computers'
import { delimiter, session, sq } from './remote/ssh'
import { screenshotDir } from './screenshot'
import { allKept, bringBack, keep, keptState, removeKept, shareKept, stopKeeping, unshareKept, work } from './storage/kept'

// Files, pictures and folders the person adds to a message. One that's already
// on disk stays where it is and the agent is told its path. One with no path (a
// picture dragged out of a browser, a snip) is kept in the temp folder for a
// month, so it still opens from the message later. An agent on another computer
// gets a copy, in ~/.mine/attachments there. With a vault that keeps files, each
// file is copied there too, and comes back from it if it's gone from here
// (storage/kept.ts).

const dir = join(tmpdir(), 'mine-attachments')
const KEEP = 30 * 24 * 60 * 60 * 1000
const SAVE_MAX = 50 * 1024 * 1024
/** What fits down mine's ssh shell in reasonable time. */
const SEND_MAX = 20 * 1024 * 1024
/** Bigger pictures than this don't preview (main/files.ts), so they show as files. */
const IMAGE_MAX = 10 * 1024 * 1024
const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i
const MANY = 50

function tidy() {
  try {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (Date.now() - statSync(p).mtimeMs > KEEP) rmSync(p, { recursive: true, force: true })
    }
  } catch {
    /* nothing to tidy */
  }
}

/** A name that's safe on any computer. */
const safeName = (name: string) =>
  basename(name.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(-120) || 'file'

/** A folder of its own for each kept file, so it keeps its name. */
function place(name: string) {
  tidy()
  const own = join(dir, randomBytes(6).toString('hex'))
  mkdirSync(own, { recursive: true })
  return join(own, safeName(name))
}

const inside = (folder: string, path: string) => {
  const r = relative(folder, path)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

function describe(path: string): Attachment {
  if (!isAbsolute(path)) throw new Error('mine couldn’t tell where that file is.')
  const data = app.getPath('userData')
  if (inside(data, path) && !inside(join(data, 'widgets'), path)) throw new Error('That’s inside mine’s own folder, which agents can’t read.')
  const st = statSync(path)
  // screenshots are cleared out after a day: one added to a message is kept longer
  if (st.isFile() && inside(screenshotDir(), path)) {
    const kept = place(basename(path))
    copyFileSync(path, kept)
    path = kept
  }
  const name = basename(path) || path
  if (st.isDirectory()) return { path, name, kind: 'folder' }
  return { path, name, kind: IMAGE.test(extname(path)) && st.size <= IMAGE_MAX ? 'image' : 'file', size: st.size }
}

/** Keep something that came with no path of its own, the way a picture dragged from a web page is. */
export function keepBytes(name: string, bytes: Uint8Array): Attachment {
  if (bytes.byteLength > SAVE_MAX) throw new Error('That’s too big to add. Save it to a file first, then add the file.')
  const path = place(name)
  writeFileSync(path, bytes)
  return describe(path)
}

/** Delete something kept that way. Nothing else is ever touched. */
export function dropBytes(path: string) {
  const own = dirname(path)
  if (dirname(own) === dir) rmSync(own, { recursive: true, force: true })
}

function describeAll(paths: string[]): { files: Attachment[]; error?: string } {
  const files: Attachment[] = []
  let error: string | undefined
  for (const p of paths.slice(0, MANY)) {
    try {
      files.push(describe(String(p)))
    } catch (err) {
      error = (err as NodeJS.ErrnoException).code === 'ENOENT' ? `${basename(String(p))} isn’t there any more.` : (err as Error).message
    }
  }
  if (paths.length > MANY) error = `Only the first ${MANY} were added. Drop the folder instead to add everything in it.`
  return { files, error }
}

/** Copy files to the computer a folder is on. Answers their paths there, in the same order. */
async function sendThere(paths: string[], folder: string): Promise<string[]> {
  const c = computerFor(folder)
  const sizes = paths.map((p) => {
    const st = statSync(p)
    if (st.isDirectory()) throw new Error(`${basename(p)} is a folder on this computer. Only files can go to an agent on ${c.name}.`)
    return st.size
  })
  if (sizes.reduce((a, b) => a + b, 0) > SEND_MAX) throw new Error(`That’s more than ${SEND_MAX / 1024 / 1024} MB, too much to copy to ${c.name} with a message.`)
  const out: string[] = []
  for (const p of paths) {
    const b64 = readFileSync(p).toString('base64').replace(/.{1,76}/g, '$&\n')
    const end = delimiter(b64)
    const r = await session(c).exec(
      `a="$HOME/.mine/attachments"
d="$a"/${sq(randomBytes(6).toString('hex'))}
mkdir -p "$d" && chmod 700 "$HOME/.mine" "$a" "$d" || { echo "mine couldn’t make a folder for it there." >&2; exit 96; }
find "$a" -mindepth 1 -maxdepth 1 -type d -mtime +30 -exec rm -rf {} + 2>/dev/null
f="$d"/${sq(safeName(basename(p)))}
$__b64d >"$f" <<'${end}' || { echo "mine couldn’t write it there." >&2; exit 97; }
${b64}${end}
chmod 600 "$f"
printf '%s' "$f"`,
      5 * 60_000,
    )
    if (r.code !== 0) throw new Error(`Couldn’t copy ${basename(p)} to ${c.name}: ${r.stderr.trim() || `code ${r.code}`}`)
    out.push(r.stdout.toString('utf8'))
  }
  return out
}

/** Where a file on a message is now: still at its path, or brought back from the vault. */
async function here(f: Attachment): Promise<string> {
  const path = String(f.path)
  if (!f.stored || existsSync(path)) return path
  const name = safeName(String(f.name))
  try {
    tidy()
    return await bringBack(String(f.stored), name, dir)
  } catch (err) {
    throw new Error((err as { status?: number }).status === 404 ? `${name} isn’t on this computer any more, and your vault has no copy.` : `${name} isn’t on this computer any more, and mine couldn’t get it from your vault: ${(err as Error).message}`)
  }
}

export function wireAttachments(getWin: () => BrowserWindow | undefined) {
  // what was still on its way to the vault when mine closed
  void work()
  ipcMain.handle('attachments:keep', (_e, files: Attachment[]) =>
    Promise.all(
      files.map(async (f) => {
        const had = typeof f.stored === 'string' ? f.stored : null
        try {
          // describe() refuses mine's own folder
          return f.kind === 'folder' ? null : ((await keep(describe(String(f.path)).path)) ?? had)
        } catch {
          return had
        }
      }),
    ),
  )
  ipcMain.handle('attachments:here', async (_e, files: Attachment[]): Promise<Answer<string[]>> => {
    try {
      return { ok: true, value: await Promise.all(files.map(here)) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.handle('attachments:kept', () => keptState())
  const answer = async <T>(fn: () => Promise<T>): Promise<Answer<T>> => {
    try {
      return { ok: true, value: await fn() }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }
  ipcMain.handle('uploads:list', () =>
    answer(async () => {
      const [{ files, shares }, names] = await Promise.all([allKept(), namesOfStored()])
      return { shares, files: files.map((f) => ({ ...f, ...names.get(f.key) })) }
    }),
  )
  // a link lets anyone in: only the window asks for one, from the person's click (Uploads.tsx). Never a command, MCP tool or the pipe
  ipcMain.handle('uploads:share', (_e, key: string, name: string, days: number) =>
    answer(async () => {
      const link = await shareKept(String(key), safeName(String(name)), Number(days))
      clipboard.writeText(link.url)
      return link
    }),
  )
  ipcMain.handle('uploads:copy', (_e, url: string) => clipboard.writeText(String(url)))
  ipcMain.handle('uploads:unshare', (_e, key: string) => answer(() => unshareKept(String(key))))
  ipcMain.handle('uploads:remove', (_e, key: string) => answer(() => removeKept(String(key))))
  ipcMain.handle('attachments:stop-keeping', () => stopKeeping())
  ipcMain.handle('attachments:pick', async (_e, folder?: boolean) => {
    const win = getWin()
    if (!win) return { files: [] }
    const res = await dialog.showOpenDialog(win, {
      title: folder ? 'Add a folder to your message' : 'Add files to your message',
      buttonLabel: 'Add',
      properties: [folder ? 'openDirectory' : 'openFile', 'multiSelections'],
    })
    return res.canceled ? { files: [] } : describeAll(res.filePaths)
  })
  ipcMain.handle('attachments:describe', (_e, paths: string[]) => describeAll(Array.isArray(paths) ? paths : []))
  // something with no path of its own: a picture dragged out of a web page
  ipcMain.handle('attachments:save', (_e, name: string, bytes: Uint8Array): Answer<Attachment> => {
    try {
      return { ok: true, value: keepBytes(String(name), bytes) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.handle('attachments:send', async (_e, paths: string[], folder: string): Promise<Answer<string[]>> => {
    try {
      return { ok: true, value: await sendThere(paths.map(String), String(folder)) }
    } catch (err) {
      const gone = (err as NodeJS.ErrnoException).code === 'ENOENT'
      return { ok: false, error: gone ? 'One of the files isn’t there any more.' : (err as Error).message }
    }
  })
}
