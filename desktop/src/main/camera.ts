import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import type { Answer } from '@shared/ipc'
import { saveFile } from './data-files'
import { SCHEME } from './widgets'

// The webcam. Two ways in:
// - Stills: an agent's camera_still (after the person says yes) or the person's
//   own @camera. The window takes the picture (renderer/src/lib/camera.ts) and
//   it's kept in the temp folder, like a screenshot, cleared after a day, and
//   for a collection if one is named, so widgets can show it.
// - Live video: for a widget whose approved widget.json says "camera": true,
//   the window opens the camera and hands the widget its frames
//   (WidgetFrame.tsx). A widget never opens the camera or mic itself:
//   mediaAllowed below refuses every widget page.

const dir = join(tmpdir(), 'mine-camera')
const DAY = 24 * 60 * 60 * 1000

let getWin: () => BrowserWindow | undefined = () => undefined
const waiting = new Map<string, { ok: (png: Buffer) => void; fail: (err: Error) => void }>()

function tidy() {
  try {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (Date.now() - statSync(p).mtimeMs > DAY) unlinkSync(p)
    }
  } catch {
    /* nothing to tidy */
  }
}

const isPng = (b: Buffer) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

/** Keep a still: in the temp folder for the agent to read, and for a collection if one's named. */
export function keepStill(png: Buffer, collection?: string): { path: string; src?: string } {
  if (!isPng(png)) throw new Error('That isn’t a picture from the camera.')
  mkdirSync(dir, { recursive: true })
  tidy()
  const path = join(dir, `camera-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
  writeFileSync(path, png)
  return { path, ...(collection ? { src: saveFile(app.getPath('userData'), collection, png).src } : {}) }
}

/** Ask the window for a still from the camera the person chose. */
export function takeStill(collection?: string): Promise<{ path: string; src?: string }> {
  const w = getWin()
  if (!w || w.isDestroyed()) return Promise.reject(new Error('mine’s window isn’t open.'))
  const id = randomUUID()
  return new Promise<Buffer>((ok, fail) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      fail(new Error('The camera didn’t answer.'))
    }, 20_000)
    waiting.set(id, {
      ok: (b) => (clearTimeout(timer), ok(b)),
      fail: (e) => (clearTimeout(timer), fail(e)),
    })
    w.webContents.send('camera:capture', id)
  }).then((png) => keepStill(png, collection))
}

/**
 * Whether a page may have the camera or microphone: only mine's window (the
 * mic for speech, the camera for stills and widgets' feeds). Never a widget.
 */
export function mediaAllowed(permission: string, details: { requestingUrl?: string }) {
  if (permission !== 'media') return false
  return !(details.requestingUrl ?? '').toLowerCase().startsWith(`${SCHEME}:`)
}

export function wireCamera(win: () => BrowserWindow | undefined) {
  getWin = win
  // @camera: the window took the picture itself
  ipcMain.handle('camera:save', (_e, png: Uint8Array, collection?: string): Answer<{ path: string; src?: string }> => {
    try {
      return { ok: true, value: keepStill(Buffer.from(png), typeof collection === 'string' && collection ? collection : undefined) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.handle('camera:captured', (_e, id: string, png: Uint8Array | null, error?: string) => {
    const w = waiting.get(String(id))
    if (!w) return
    waiting.delete(String(id))
    if (png) w.ok(Buffer.from(png))
    else w.fail(new Error(error || 'Couldn’t take a still.'))
  })
}
