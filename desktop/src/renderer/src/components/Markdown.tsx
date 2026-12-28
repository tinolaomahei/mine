import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Agent replies, and what the person types, are Markdown. Raw HTML in them is
// not rendered (react-markdown skips it by default), and links open in the
// system browser.

/** Code, with a button to copy it. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="group/code relative">
      <pre ref={pre}>{children}</pre>
      <button
        type="button"
        title={copied ? 'Copied' : 'Copy the code'}
        aria-label={copied ? 'Copied' : 'Copy the code'}
        onClick={() => void navigator.clipboard.writeText((pre.current?.textContent ?? '').replace(/\n$/, '')).then(() => setCopied(true))}
        className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-lg bg-[var(--code-bg)] text-[var(--code-fg)] opacity-0 transition-opacity group-hover/code:opacity-70 hover:!opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      </button>
    </div>
  )
}

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
}

type Node = { type: string; value?: string; children?: Node[] }

/** Every newline the person typed is a line break, as in a chat, not just a space. */
function remarkBreaks() {
  const walk = (node: Node) => {
    if (!node.children) return
    node.children = node.children.flatMap((c) => {
      if (c.type !== 'text' || !c.value?.includes('\n')) {
        walk(c)
        return [c]
      }
      return c.value.split(/\r?\n/).flatMap((value, i) => (i ? [{ type: 'break' }, { type: 'text', value }] : [{ type: 'text', value }]))
    })
  }
  return (tree: Node) => walk(tree)
}

const plain = [remarkGfm]
const chat = [remarkGfm, remarkBreaks]

export const Markdown = memo(function Markdown({ text, breaks = false }: { text: string; breaks?: boolean }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={breaks ? chat : plain} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
})
