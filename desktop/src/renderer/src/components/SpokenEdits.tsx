import { Fragment, useEffect, useState } from 'react'
import type { SpeechEdit } from '@shared/speech-tidy'

// A spoken message as it lands: first as it was heard, with what's about to change
// lit up, then each edit in turn, left to right. Filler words are struck through and
// fold away; a misheard word is struck, folds away, and the person's word rises in
// its place, glowing for a moment. Then it settles into the message as sent.

/** How long the message shows as heard before the first edit. */
const LOOK_MS = 520
/** What the edits share between them, so a long message doesn't take long. */
const SPREAD_MS = 1100
/** After the last edit starts, the time it takes to finish and its glow to fade. */
const SETTLE_MS = 1500

export function SpokenEdits({ edits, onDone }: { edits: SpeechEdit[]; onDone: () => void }) {
  const changes = edits.filter((e) => e.kind !== 'same').length
  const gap = Math.max(70, Math.min(240, SPREAD_MS / Math.max(1, changes)))
  /** How many edits have started. */
  const [done, setDone] = useState(0)

  useEffect(() => {
    const timers = Array.from({ length: changes }, (_, i) => setTimeout(() => setDone(i + 1), LOOK_MS + i * gap))
    timers.push(setTimeout(onDone, LOOK_MS + (changes - 1) * gap + SETTLE_MS))
    return () => timers.forEach(clearTimeout)
    // plays once, as it lands
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  let n = 0
  const last = edits.length - 1
  return (
    <p className="spoken-edits" aria-label={edits.map((e) => (e.kind === 'same' ? e.text : e.kind === 'swap' ? e.to : '')).filter(Boolean).join(' ')}>
      {edits.map((e, i) => {
        const space = i < last ? ' ' : ''
        if (e.kind === 'same') return <Fragment key={i}>{e.text + space}</Fragment>
        const state = ++n <= done ? 'applied' : 'waiting'
        if (e.kind === 'drop')
          return (
            <span key={i} aria-hidden="true" className="edit-out" data-state={state} data-kind="drop">
              <span>{e.text + space}</span>
            </span>
          )
        return (
          <span key={i} aria-hidden="true" className="edit-swap" data-state={state}>
            {e.from && (
              <span className="edit-out" data-state={state} data-kind="swap">
                <span>{e.from + space}</span>
              </span>
            )}
            <span className="edit-in" data-state={state}>
              <span>
                <span className="edit-new">{e.to}</span>
                {space}
              </span>
            </span>
          </span>
        )
      })}
    </p>
  )
}
