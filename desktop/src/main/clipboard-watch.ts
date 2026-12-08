import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, clipboard, ipcMain, nativeImage, type BrowserWindow } from 'electron'
import type { Answer, ClipboardImage } from '@shared/ipc'
import { getSettings } from './settings'
import { screenshotDir, tidyScreenshots } from './screenshot'

// A picture copied to the clipboard (a snip, a copied image) is offered to the
// person once: "Add this to your message?" Electron has no clipboard event, so
// mine looks when its window comes forward and every so often while it's on
// screen, never while it's hidden. Each picture is offered only once, even
// across restarts: what's been seen is kept as a fingerprint, never the picture.
// Nothing leaves this computer; a picture is only saved (to the temp folder,
// like @screenshot) once it's offered, and only goes to an agent if the person
// adds it to a message.

// how often to look: reading a big picture takes tens of milliseconds, and a
// snip usually brings mine forward anyway (which looks straight away)
const FOCUSED = 2500
const VISIBLE = 4000

const seenFile = () => join(app.getPath('userData'), 'clipboard-seen.json')
let seen: string | null | undefined

function lastSeen(): string | null {
  if (seen !== undefined) return seen
  try {
    seen = (JSON.parse(readFileSync(seenFile(), 'utf8')) as { last?: string }).last ?? null
  } catch {
    seen = null
  }
  return seen
}

function markSeen(sig: string) {
  seen = sig
  try {
    writeFileSync(seenFile(), JSON.stringify({ last: sig }))
  } catch {
    /* it'll be offered again after a restart, that's all */
  }
}

/** The clipboard's picture as PNG bytes, with a fingerprint of them. */
async function readPicture(): Promise<{ png: Buffer; sig: string } | null> {
  if (!(await clipboard.has('image/png'))) return null
  for (const item of await clipboard.read()) {
    if (!item.types.includes('image/png')) continue
    const png = Buffer.from(await ((await item.getType('image/png')) as Blob).arrayBuffer())
    if (png.length) return { png, sig: createHash('sha1').update(png).digest('hex') }
  }
  return null
}

/** Keep the picture where an agent can read it. */
function keep(png: Buffer): ClipboardImage {
  const img = nativeImage.createFromBuffer(png)
  if (img.isEmpty()) throw new Error('That isn’t a picture mine can read.')
  const dir = screenshotDir()
  mkdirSync(dir, { recursive: true })
  tidyScreenshots()
  const path = join(dir, `clipboard-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
  writeFileSync(path, png)
  const { width, height } = img.getSize()
  return { path, width, height }
}

export function wireClipboardWatch(getWin: () => BrowserWindow | undefined) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let first = true
  let looking = false

  const look = async () => {
    const win = getWin()
    if (looking || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
    if (getSettings().clipboardImages === false) return
    looking = true
    try {
      const got = await readPicture()
      if (!got) return
      // the very first time mine looks, whatever's already there was copied before it was asked to watch
      if (first && lastSeen() === null) {
        first = false
        return markSeen(got.sig)
      }
      first = false
      if (got.sig === lastSeen()) return
      markSeen(got.sig)
      if (!win.isDestroyed()) win.webContents.send('clipboard:image', keep(got.png))
    } catch {
      /* the clipboard was busy, or the picture couldn't be kept: nothing to offer */
    } finally {
      looking = false
    }
  }

  const schedule = () => {
    clearTimeout(timer)
    const win = getWin()
    const every = win && !win.isDestroyed() && win.isFocused() ? FOCUSED : VISIBLE
    timer = setTimeout(() => void look().finally(schedule), every)
  }

  app.on('browser-window-focus', () => void look().finally(schedule))
  schedule()

  // a picture pasted straight into the message box: kept like any other, and marked seen so it isn't offered too
  ipcMain.handle('clipboard:takeImage', async (): Promise<Answer<ClipboardImage>> => {
    try {
      const got = await readPicture()
      if (!got) return { ok: false, error: 'There’s no picture on the clipboard.' }
      markSeen(got.sig)
      return { ok: true, value: keep(got.png) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
}
