import { useEffect, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'

// Find words in the conversation on screen. Matches are marked with the CSS
// highlight API, so the messages themselves aren't touched.

const BLOCK = 'p, li, pre, h1, h2, h3, h4, h5, h6, td, th, blockquote, button, div'

/** Every place the words are, including across bold and links but never across paragraphs. */
function rangesOf(root: HTMLElement, query: string): Range[] {
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi')
  const out: Range[] = []
  for (const part of root.querySelectorAll<HTMLElement>('[data-said]')) {
    const nodes: { node: Text; from: number }[] = []
    let text = ''
    let block: Element | null = null
    const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const node = walk.currentNode as Text
      if (node.parentElement?.closest('button')) continue
      const b = node.parentElement?.closest(BLOCK) ?? null
      if (b !== block) text += '\u0000'
      block = b
      nodes.push({ node, from: text.length })
      text += node.data
    }
    const at = (pos: number) => {
      let i = nodes.length - 1
      while (i > 0 && nodes[i].from > pos) i--
      return { node: nodes[i].node, offset: Math.max(0, Math.min(nodes[i].node.data.length, pos - nodes[i].from)) }
    }
    for (const m of text.matchAll(re)) {
      const [a, b] = [at(m.index), at(m.index + m[0].length - 1)]
      const r = document.createRange()
      r.setStart(a.node, a.offset)
      r.setEnd(b.node, Math.min(b.node.data.length, b.offset + 1))
      out.push(r)
    }
  }
  return out
}

const clear = () => {
  CSS.highlights.delete('mine-find')
  CSS.highlights.delete('mine-find-now')
}

export function FindBar({
  list,
  asked,
  stamp,
  onClose,
}: {
  list: RefObject<HTMLElement | null>
  /** What to look for to begin with. A new one each time it's asked for. */
  asked: { q: string }
  /** Changes whenever the conversation does. */
  stamp: unknown
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(asked.q)
  const [ranges, setRanges] = useState<Range[]>([])
  const [at, setAt] = useState(0)
  const q = query.trim()
  const now = ranges.length ? Math.min(at, ranges.length - 1) : -1

  useEffect(() => {
    if (asked.q) setQuery(asked.q)
    setAt(0)
    input.current?.focus()
    input.current?.select()
  }, [asked])
  useEffect(() => {
    setRanges(q && list.current ? rangesOf(list.current, q) : [])
  }, [q, stamp, list])
  useEffect(() => {
    clear()
    if (!ranges.length) return
    CSS.highlights.set('mine-find', new Highlight(...ranges))
    CSS.highlights.set('mine-find-now', new Highlight(ranges[now]))
  }, [ranges, now])
  useEffect(() => clear, [])
  // go to it when the words or the place change, not each time a reply grows
  const went = useRef('')
  useEffect(() => {
    const key = `${q}\n${now}`
    if (now < 0 || went.current === key) return
    went.current = key
    ranges[now].startContainer.parentElement?.scrollIntoView({ block: 'center' })
  }, [q, now, ranges])

  const step = (by: number) => ranges.length && setAt((now + by + ranges.length) % ranges.length)
  const BUTTON = 'grid size-7 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink disabled:opacity-40'
  return (
    <div role="search" className="absolute top-2 right-12 left-3 z-20 ml-auto flex h-10 max-w-[22rem] items-center gap-0.5 rounded-full border border-rule bg-surface pr-1.5 pl-4 shadow-[0_10px_28px_-16px_rgb(0_0_0/0.35)]">
      <input
        ref={input}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
          else if (e.key === 'Escape') onClose()
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
        placeholder="Find in this conversation"
        aria-label="Find in this conversation"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-[0.875rem] outline-none select-text placeholder:text-neutral"
      />
      <span className="shrink-0 px-1 font-mono text-[10.5px] text-neutral" aria-live="polite">
        {q && (ranges.length ? `${now + 1} of ${ranges.length}` : 'none')}
      </span>
      <button type="button" disabled={!ranges.length} onClick={() => step(-1)} aria-label="The one before" title="Before (Shift+Enter)" className={BUTTON}>
        <ChevronUp className="size-4" />
      </button>
      <button type="button" disabled={!ranges.length} onClick={() => step(1)} aria-label="The next one" title="Next (Enter)" className={BUTTON}>
        <ChevronDown className="size-4" />
      </button>
      <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className={BUTTON}>
        <X className="size-3.5" />
      </button>
    </div>
  )
}
