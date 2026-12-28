import { useState, type ClipboardEvent, type DragEvent } from 'react'
import type { Attachment } from '@shared/ipc'

// Files, pictures and folders on their way into a message: dropped on the
// conversation, pasted into the box, or chosen with the paperclip.

const nameOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** A picture saved with an older conversation, which kept only its path. */
export const pictureAt = (path: string): Attachment => ({ path, name: nameOf(path), kind: 'image' })

export function sizeText(n?: number) {
  if (n === undefined) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}

/** What the agent is told about something on the message. `at`: its path where the agent runs. */
export function tellAgent(f: Attachment, at: string) {
  if (f.kind === 'image') return `[picture] The person added a picture to this message. It's at ${at}. Read it to see it.`
  if (f.kind === 'folder') return `[folder] The person added a folder to this message. It's at ${at}. Look in it for what you need.`
  return `[file] The person added a file to this message: ${f.name}${f.size !== undefined ? ` (${sizeText(f.size)})` : ''}. It's at ${at}. Read it.`
}

/** What was dropped or pasted, ready for a message. Anything with no path of its own is kept first. */
export async function takeFiles(list: File[]): Promise<{ files: Attachment[]; error?: string }> {
  const paths: string[] = []
  const loose: File[] = []
  for (const f of list) {
    const p = window.mine.attachments.pathOf(f)
    if (p) paths.push(p)
    else loose.push(f)
  }
  const got = paths.length ? await window.mine.attachments.describe(paths) : { files: [] as Attachment[] }
  const files = [...got.files]
  let error = 'error' in got ? got.error : undefined
  for (const f of loose) {
    try {
      const r = await window.mine.attachments.save(f.name || 'picture.png', new Uint8Array(await f.arrayBuffer()))
      if (r.ok) files.push(r.value)
      else error = r.error
    } catch {
      error = `mine couldn’t read ${f.name || 'that'}.`
    }
  }
  return { files, error }
}

/** Pasting files or a picture into the message box adds them, rather than nothing. Text pastes as text. */
export function pasteFiles(e: ClipboardEvent<HTMLTextAreaElement>, to?: { onPaste: () => void; onFiles: (files: File[]) => void }) {
  if (!to || e.clipboardData.getData('text/plain')) return
  const files = [...e.clipboardData.files]
  const onDisk = files.filter((f) => window.mine.attachments.pathOf(f))
  if (onDisk.length) {
    e.preventDefault()
    to.onFiles(onDisk)
  } else if (files.some((f) => f.type.startsWith('image/'))) {
    e.preventDefault()
    to.onPaste()
  }
}

/** Somewhere files can be dropped: whether some are over it now, and the handlers it needs. */
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false)
  const has = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  return {
    over,
    zone: {
      onDragEnter: (e: DragEvent) => {
        if (!has(e)) return
        e.preventDefault()
        setOver(true)
      },
      onDragOver: (e: DragEvent) => {
        if (!has(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setOver(true)
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      },
      onDrop: (e: DragEvent) => {
        setOver(false)
        if (!has(e)) return
        e.preventDefault()
        const files = [...e.dataTransfer.files]
        if (files.length) onFiles(files)
      },
    },
  }
}
