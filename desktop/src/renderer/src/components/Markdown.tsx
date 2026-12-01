import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Agent replies, and what the person types, are Markdown. Raw HTML in them is
// not rendered (react-markdown skips it by default), and links open in the
// system browser.

const components: Components = {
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
