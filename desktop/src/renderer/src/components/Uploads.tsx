import { useEffect, useState } from 'react'
import { File, FileImage, Loader2, RotateCw, Search, Trash2 } from 'lucide-react'
import type { Attachment, KeptFile } from '@shared/ipc'
import { useCommands, type AppCommand } from '@/lib/abilities'
import { sizeText } from '@/lib/attachments'
import { confirmFirst } from './ConfirmDialog'
import { ShareFile, until } from './ShareFile'

// The Files page: every file from the person's messages that's in their vault
// (main/storage/kept.ts), by name, to open, share with a link, or delete.

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i
const nameOf = (f: KeptFile) => f.name || `A file from another computer${f.key.match(/\.[a-z0-9]+$/)?.[0] ?? ''}`
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function Uploads({ onOpen, onConversation, onSettings }: { onOpen: (f: Attachment) => void; onConversation: (id: string) => void; onSettings: () => void }) {
  const [files, setFiles] = useState<KeptFile[] | null>(null)
  const [shares, setShares] = useState(false)
  const [can, setCan] = useState<boolean | null>(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [sharing, setSharing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setBusy(true)
    const k = await window.mine.attachments.kept()
    setCan(k.can)
    if (k.can !== false) {
      const r = await window.mine.uploads.list()
      setError(r.ok ? (k.error ?? '') : r.error)
      if (r.ok) {
        setFiles(r.value.files)
        setShares(r.value.shares)
      }
    }
    setBusy(false)
  }
  useEffect(() => void load(), [])
  // one on its way up shows when it's there
  const waiting = files?.some((f) => f.waiting)
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => void load(), 4000)
    return () => clearInterval(t)
  }, [waiting])

  const setLink = (key: string, link: KeptFile['link'] | null) => setFiles((fs) => fs?.map((f) => (f.key === key ? { ...f, link: link ?? undefined } : f)) ?? fs)
  const remove = async (f: KeptFile) => {
    const sure = await confirmFirst({
      title: `Delete “${nameOf(f)}”?`,
      body: `It goes from your vault${f.link ? ', and its link stops working' : ''}. A copy on your computer stays where it is. You can’t undo this.`,
      yes: 'Delete',
    })
    if (!sure) return false
    const r = await window.mine.uploads.remove(f.key)
    if (!r.ok) {
      setError(r.error)
      return false
    }
    setFiles((fs) => fs?.filter((x) => x.key !== f.key) ?? fs)
    return true
  }
  const open = (f: KeptFile) => onOpen({ path: f.path || nameOf(f), name: nameOf(f), kind: 'file', size: f.size, stored: f.key })

  const there = (files ?? []).filter((f) => !f.waiting)
  const pick = (list: KeptFile[], description: string) => ({
    file: { description, required: true, options: list.slice(0, 100).map((f) => ({ value: f.key, description: nameOf(f) })) },
  })
  const find = (key: string) => {
    const f = there.find((x) => x.key === key)
    if (!f) throw new Error('That file isn’t there any more.')
    return f
  }
  const shared = there.filter((f) => f.link)
  useCommands([
    ...(there.length
      ? ([
          {
            name: 'open-uploaded-file',
            title: 'Open one of your files',
            description: 'Open one of the files on the Files page.',
            examples: ['open the blueprint', 'show me that document', 'open the first file'],
            where: ['uploads'],
            params: pick(there, 'Which file'),
            canUndo: false,
            run: ({ file }: Record<string, string>) => {
              open(find(file))
              return { quiet: true }
            },
          },
          {
            name: 'delete-uploaded-file',
            title: 'Delete one of your files',
            description: 'Delete a file from the person’s vault for good, after they say yes to it. The one on their computer stays.',
            examples: ['delete the blueprint from my vault', 'remove that upload', 'get rid of this file'],
            where: ['uploads'],
            params: pick(there, 'Which file'),
            canUndo: false,
            run: async ({ file }: Record<string, string>) => ((await remove(find(file))) ? { say: 'Deleted it' } : { quiet: true }),
          },
        ] satisfies AppCommand[])
      : []),
    ...(there.length && shares
      ? ([
          {
            name: 'share-uploaded-file',
            title: 'Share one of your files',
            description: 'Bring up the choices for sharing a file with a link. The person makes the link themselves, by clicking how long it lasts.',
            examples: ['share the blueprint', 'get a link for that file', 'I want to send this to someone'],
            where: ['uploads'],
            params: pick(there, 'Which file'),
            canUndo: false,
            run: ({ file }: Record<string, string>) => {
              setQuery('')
              setSharing(find(file).key)
              return { say: 'Choose how long the link should work' }
            },
          },
        ] satisfies AppCommand[])
      : []),
    ...(shared.length
      ? ([
          {
            name: 'stop-sharing-file',
            title: 'Stop sharing a file',
            description: 'Turn off the link to a shared file, so it opens for nobody.',
            examples: ['stop sharing the blueprint', 'turn off that link', 'unshare this file'],
            where: ['uploads'],
            params: pick(shared, 'Which shared file'),
            canUndo: false,
            run: async ({ file }: Record<string, string>) => {
              const r = await window.mine.uploads.unshare(find(file).key)
              if (!r.ok) throw new Error(r.error)
              setLink(file, null)
              return { say: 'The link is off' }
            },
          },
        ] satisfies AppCommand[])
      : []),
  ])

  const q = query.trim().toLowerCase()
  const shown = (files ?? []).filter((f) => !q || nameOf(f).toLowerCase().includes(q) || f.conversation?.title.toLowerCase().includes(q))
  return (
    <div className="scroll-soft h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-5 py-8">
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-[1.5rem] font-semibold tracking-[-0.01em]">Files</h1>
            <p className="mt-0.5 text-[0.875rem] text-muted-foreground">Files and pictures from your messages, kept in your vault. Only you can see them, unless you share a link.</p>
          </div>
          <button type="button" onClick={() => void load()} disabled={busy} aria-label="Look again" title="Look again" className="grid size-8 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />}
          </button>
        </header>
        {error && (
          <p role="alert" className="text-[0.875rem] text-signal">
            {error}
          </p>
        )}
        {can === false ? (
          <div className="flex flex-col items-start gap-3 rounded-xl border border-rule bg-surface px-4 py-4">
            <p className="text-[0.9375rem]">This needs a vault that keeps files.</p>
            <button type="button" onClick={onSettings} className="inline-flex h-8 items-center rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid hover:bg-solid-hover">
              Open Settings
            </button>
          </div>
        ) : files === null ? null : files.length === 0 ? (
          <p className="py-10 text-center text-[0.9375rem] text-muted-foreground">Nothing yet. Add a file to a message and it shows here.</p>
        ) : (
          <>
            {files.length > 6 && (
              <label className="flex items-center gap-2 rounded-xl border border-rule bg-surface px-3.5">
                <Search className="size-3.5 shrink-0 text-neutral" aria-hidden="true" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a file" aria-label="Find a file" spellCheck={false} className="h-10 min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none select-text placeholder:text-neutral" />
              </label>
            )}
            {!shown.length && <p className="py-6 text-center text-[0.875rem] text-muted-foreground">No file matches “{query.trim()}”.</p>}
            <ul className="flex flex-col gap-1.5">
              {shown.map((f) => {
                const name = nameOf(f)
                const Icon = IMAGE.test(f.key) ? FileImage : File
                return (
                  <li key={f.key} className="flex items-center gap-2 rounded-xl border border-rule bg-surface py-2 pr-2 pl-3.5">
                    <Icon className="size-4 shrink-0 text-bloom-deep" aria-hidden="true" />
                    <div className="min-w-0 flex-1 pl-1">
                      <button type="button" disabled={f.waiting} onClick={() => open(f)} title={`Open ${name}`} className="block max-w-full truncate text-left text-[0.9375rem] font-medium hover:underline disabled:no-underline">
                        {name}
                      </button>
                      <p className="flex min-w-0 gap-1.5 text-[0.75rem] text-neutral">
                        <span className="shrink-0">{f.waiting ? 'Uploading…' : `${sizeText(f.size)} · ${when(f.at)}`}</span>
                        {f.link && <span className="shrink-0 text-bloom-deep">· Shared until {until(f.link.expires)}</span>}
                        {f.conversation && (
                          <button type="button" onClick={() => onConversation(f.conversation!.id)} title="Go to the conversation" className="min-w-0 truncate hover:text-ink hover:underline">
                            · {f.conversation.title}
                          </button>
                        )}
                      </p>
                    </div>
                    {!f.waiting && (
                      <>
                        {shares && <ShareFile file={{ key: f.key, name }} link={f.link ?? null} onChange={(l) => setLink(f.key, l)} open={sharing === f.key} onOpenChange={(o) => setSharing(o ? f.key : null)} />}
                        <button type="button" onClick={() => void remove(f)} aria-label={`Delete ${name}`} title="Delete" className="grid size-8 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink">
                          <Trash2 className="size-4" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
            {!shares && <p className="text-[0.8125rem] text-muted-foreground">Your vault can’t make links yet. Update it, then restart mine.</p>}
          </>
        )}
      </div>
    </div>
  )
}
