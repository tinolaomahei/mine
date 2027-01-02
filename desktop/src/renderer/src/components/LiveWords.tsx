import { useLayoutEffect, useRef, useState } from 'react'

/** How tall it grows before the oldest lines slide off the top: as tall as the box gets for typing. */
const LINES = 8
const STAGGER_MS = 55

/** One word. Its delay is fixed when it first appears, so later updates never replay it. */
function Word({ text, delay }: { text: string; delay: number }) {
  const [d] = useState(delay)
  return (
    <span className="live-word" style={{ animationDelay: `${d}ms` }}>
      {text}
    </span>
  )
}

/**
 * What the person is saying, as they say it, in the message box (DockComposer)
 * in the same type as what they write there. New words drift in one after
 * another at the end; words already shown never animate again. The box grows
 * with them, and past LINES the text glides up as a new line starts.
 */
export function LiveWords({ text }: { text: string }) {
  const words = text.split(/\s+/).filter(Boolean)
  // Each update is a fresh read of everything said so far, so earlier words
  // often change slightly ("so" becomes "So,"). Words are keyed by position:
  // a word already on screen just takes its new spelling, still, and only
  // words past the end of the last update come in.
  // (Worked out once per text, so a second render of the same text agrees.)
  const seen = useRef({ text: '', count: 0, from: 0 })
  if (seen.current.text !== text) seen.current = { text, count: words.length, from: seen.current.count }
  const from = seen.current.from
  const inner = useRef<HTMLParagraphElement>(null)
  const [height, setHeight] = useState(0)
  const [line, setLine] = useState(0)

  useLayoutEffect(() => {
    const p = inner.current
    if (!p) return
    const measure = () => {
      setHeight(p.scrollHeight)
      setLine(parseFloat(getComputedStyle(p).lineHeight) || 22)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(p)
    return () => ro.disconnect()
  }, [])

  const shown = line ? Math.min(height, line * LINES) : undefined
  const lift = shown !== undefined ? Math.max(0, height - shown) : 0

  return (
    <div className="live-words" style={{ height: shown, ['--lift' as string]: `${-lift}px` }} data-clipped={lift > 0 || undefined}>
      <p ref={inner} className="font-serif text-[1rem] leading-[1.4rem]">
        {words.map((w, i) => (
          <Word key={i} text={w} delay={Math.max(0, i - from) * STAGGER_MS} />
        ))}
      </p>
    </div>
  )
}
