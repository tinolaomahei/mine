import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { Answer } from '@shared/ipc'

// Saving a conversation as a file, where the person picks. The window writes it
// (Markdown, or a page of HTML for a PDF); main saves it. The page is printed in
// a hidden window with no scripts, and its own policy keeps it off the network.

async function pdfOf(html: string): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), 'mine-export-'))
  const page = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, partition: 'mine-export' },
  })
  try {
    const file = join(dir, 'conversation.html')
    writeFileSync(file, html, 'utf8')
    page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    await page.loadFile(file)
    return await page.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
  } finally {
    page.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
}

export function wireConversationExport(getWin: () => BrowserWindow | undefined) {
  /** null: the person closed the dialog without saving. */
  ipcMain.handle('conversations:export', async (_e, title: string, format: 'markdown' | 'pdf', body: string): Promise<Answer<string | null>> => {
    try {
      const win = getWin()
      if (!win) throw new Error('mine’s window isn’t open.')
      const pdf = format === 'pdf'
      // eslint-disable-next-line no-control-regex
      const name = String(title).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Conversation'
      const res = await dialog.showSaveDialog(win, {
        title: 'Save this conversation',
        defaultPath: join(app.getPath('documents'), `${name}.${pdf ? 'pdf' : 'md'}`),
        filters: [pdf ? { name: 'PDF', extensions: ['pdf'] } : { name: 'Markdown', extensions: ['md'] }],
      })
      if (res.canceled || !res.filePath) return { ok: true, value: null }
      writeFileSync(res.filePath, pdf ? await pdfOf(String(body)) : String(body))
      return { ok: true, value: res.filePath }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
}
