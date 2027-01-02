import { File, Folder, Paperclip } from 'lucide-react'
import type { Attachment } from '@shared/ipc'
import { sizeText } from '@/lib/attachments'
import { keysFor } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { ShareFile } from './ShareFile'

/** The paperclip beside the message box: choose files to go with the message. */
export function AttachButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Add files to your message"
      title={`Add files (${keysFor('attach')}), or drop them here`}
      className={cn('grid size-9 shrink-0 place-items-center rounded-full text-neutral transition-colors hover:bg-paper-2 hover:text-ink', className)}
    >
      <Paperclip className="size-4" aria-hidden="true" />
    </button>
  )
}

/** A file or folder by name, with its size. */
export function FileLabel({ file }: { file: Attachment }) {
  const Icon = file.kind === 'folder' ? Folder : File
  return (
    <>
      <Icon className="size-4 shrink-0 text-bloom-deep" aria-hidden="true" />
      <span className="min-w-0 truncate text-[0.8125rem] font-medium">{file.name}</span>
      <span className="shrink-0 font-mono text-[10px] text-neutral">{file.kind === 'folder' ? 'folder' : sizeText(file.size)}</span>
    </>
  )
}

/** The files and folders on a message already sent. A click opens one in mine's files. */
export function SentFiles({ files, onOpen }: { files: Attachment[]; onOpen?: (f: Attachment) => void }) {
  if (!files.length) return null
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Files on this message">
      {files.map((f) => (
        <li key={f.path} className="flex max-w-full min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onOpen?.(f)}
            title={`Open ${f.path}`}
            className="flex h-9 max-w-[18rem] min-w-0 items-center gap-2 rounded-lg border border-rule bg-surface px-2.5 text-ink transition-colors hover:border-ink"
          >
            <FileLabel file={f} />
          </button>
          {f.stored && <ShareFile file={{ key: f.stored, name: f.name }} />}
        </li>
      ))}
    </ul>
  )
}

/** Over the conversation while files are dragged across it. It covers widgets too, which would swallow the drop. */
export function DropHint() {
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-paper/85 p-4 backdrop-blur-[2px]">
      <div className="pointer-events-none grid size-full place-items-center rounded-2xl border-2 border-dashed border-bloom-deep bg-bloom-wash/40 text-center">
        <div className="flex flex-col items-center gap-2 px-4">
          <Paperclip className="size-6 text-bloom-deep" aria-hidden="true" />
          <p className="text-[1.0625rem] font-semibold">Drop to add to your message</p>
          <p className="text-[0.8125rem] text-muted-foreground">Pictures, files or folders</p>
        </div>
      </div>
    </div>
  )
}
