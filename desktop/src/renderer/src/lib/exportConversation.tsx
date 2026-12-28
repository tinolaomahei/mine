import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ConversationRecord } from '@shared/ipc'
import type { Turn } from './useConversation'

// A conversation as a file: Markdown, or a page of HTML that main prints to a
// PDF. It has what was said, what was attached (by name) and what mine did, not
// the agent's tool calls.

type Part = { who: string; text: string; files: string[]; note?: boolean }

function partsOf(rec: ConversationRecord): Part[] {
  const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p
  return (rec.turns as Turn[]).flatMap((t): Part[] => {
    if (t.kind === 'user') return [{ who: 'You', text: t.text, files: t.files?.map((f) => f.name) ?? t.images?.map(base) ?? [] }]
    if (t.kind === 'agent') return t.text.trim() || t.error ? [{ who: t.harness, text: t.text.trim() || `(${t.error})`, files: [] }] : []
    if (t.kind === 'action') return [{ who: 'mine', text: t.error ? `${t.text}: ${t.error}` : t.text, files: [], note: true }]
    if (t.kind === 'note') return [{ who: 'mine', text: t.text, files: [], note: true }]
    return []
  })
}

const dateOf = (rec: ConversationRecord) => new Date(rec.createdAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })

export function asMarkdown(rec: ConversationRecord): string {
  const parts = partsOf(rec).map((p) =>
    p.note
      ? `*mine: ${p.text}*`
      : [`## ${p.who}`, p.text, p.files.length ? `Attached: ${p.files.map((f) => `\`${f}\``).join(', ')}` : ''].filter(Boolean).join('\n\n'),
  )
  return [`# ${rec.title}`, `${dateOf(rec)}${rec.workdir ? ` · ${rec.workdir}` : ''}`, ...parts].join('\n\n') + '\n'
}

const CSS = `
@page { margin: 18mm 16mm }
body { font: 11pt/1.55 Georgia, 'Times New Roman', serif; color: #1a1a1a; margin: 0; overflow-wrap: anywhere }
h1.title { font: 600 20pt/1.2 system-ui, sans-serif; margin: 0 0 4pt }
.meta, .who, .note, .files { font: 8.5pt/1.5 system-ui, sans-serif; color: #666 }
.meta { margin: 0 0 20pt }
section { margin: 0 0 16pt }
.who { font-weight: 600; text-transform: uppercase; letter-spacing: .04em; margin: 0 0 3pt; break-after: avoid }
.you { background: #f3f3f1; border-radius: 8pt; padding: 8pt 11pt }
.note { font-style: italic }
h1, h2, h3, h4 { font-family: system-ui, sans-serif; line-height: 1.25; break-after: avoid }
h1 { font-size: 15pt } h2 { font-size: 13pt } h3, h4 { font-size: 11.5pt }
p, ul, ol, pre, table, blockquote { margin: 0 0 7pt }
code { font: 9pt ui-monospace, Consolas, monospace; background: #eee; border-radius: 3pt; padding: 0 2pt }
pre { background: #f5f5f3; border: 1px solid #ddd; border-radius: 6pt; padding: 7pt 9pt; white-space: pre-wrap }
pre code { background: none; padding: 0 }
table { border-collapse: collapse } th, td { border: 1px solid #ccc; padding: 3pt 7pt; text-align: left }
blockquote { border-left: 2pt solid #bbb; padding-left: 9pt; color: #555; margin-left: 0 }
`

export function asPage(rec: ConversationRecord): string {
  const body = renderToStaticMarkup(
    <>
      <h1 className="title">{rec.title}</h1>
      <p className="meta">
        {dateOf(rec)}
        {rec.workdir && ` · ${rec.workdir}`}
      </p>
      {partsOf(rec).map((p, i) =>
        p.note ? (
          <section key={i} className="note">
            mine: {p.text}
          </section>
        ) : (
          <section key={i} className={p.who === 'You' ? 'you' : undefined}>
            <p className="who">{p.who}</p>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{p.text}</ReactMarkdown>
            {p.files.length > 0 && <p className="files">Attached: {p.files.join(', ')}</p>}
          </section>
        ),
      )}
    </>,
  )
  // nothing in what was said may run, or fetch anything, while it's printed
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>${CSS}</style></head><body>${body}</body></html>`
}
