import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopCapturer, ipcMain, screen } from 'electron'
import type { Answer } from '@shared/ipc'

// @screenshot: a picture of the screen the pointer is on, saved where the agent
// can read it. It goes in the temp folder, never the project or mine's data, and
// old ones are cleared out after a day.

const dir = join(tmpdir(), 'mine-screenshots')
export const screenshotDir = () => dir
const DAY = 24 * 60 * 60 * 1000

export function tidyScreenshots() {
  try {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (Date.now() - statSync(p).mtimeMs > DAY) unlinkSync(p)
    }
  } catch {
    /* nothing to tidy */
  }
}

// The screen as it is, mine included: mine never hides or moves itself for
// it. If the person wants what's behind mine, they move it out of the way.
export async function takeScreenshot(): Promise<string> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('Couldn’t capture the screen.')
  mkdirSync(dir, { recursive: true })
  tidyScreenshots()
  const file = join(dir, `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
  writeFileSync(file, source.thumbnail.toPNG())
  return file
}

export function wireScreenshot() {
  ipcMain.handle('context:screenshot', async (): Promise<Answer<string>> => {
    try {
      return { ok: true, value: await takeScreenshot() }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
}
