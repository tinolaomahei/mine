import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, shell } from 'electron'

/**
 * Run from source on Windows, Electron makes an "Electron" Start menu shortcut with our
 * app ID so notifications work. The taskbar takes its icon from that shortcut, not the
 * window, so mine ends up wearing Electron's. Put ours on it, and touch no other shortcut.
 */
export function fixDevShortcut(appId: string, folder = join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs')) {
  if (process.platform !== 'win32' || app.isPackaged) return
  const link = join(folder, 'Electron.lnk')
  const icon = join(__dirname, '../../build/icon.ico')
  if (!existsSync(link) || !existsSync(icon)) return
  try {
    const now = shell.readShortcutLink(link)
    if (now.appUserModelId !== appId || now.icon === icon) return
    shell.writeShortcutLink(link, 'update', { ...now, icon, iconIndex: 0 })
  } catch {
    // only an icon: never stop mine from opening
  }
}
