// Tidies what the speech model wrote down before it's sent: filler words out, and the
// person's own words put back where the model wrote something else. All on this computer, instantly.

/**
 * A word or phrase the person means, and the ways the speech model has written it
 * when they said it (they record these in Settings, Voice, in their own voice).
 */
export type SpeechWord = { meant: string; heard: string[] }

const edge = `[\\p{L}\\p{N}'’]`
const FILLERS = new RegExp(`(?:[,…]\\s*)?(?<!${edge})(?:u+h*m+|u+h+|e+r+m*|h+m+|m{2,})(?!${edge})[,…]?`, 'giu')

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What the model wrote, as it's compared: lower case, without the punctuation around it or between words. */
export const heardKey = (s: string) =>
  s
    .toLowerCase()
    .split(/[\s,.;:!?…"“”]+/)
    .filter(Boolean)
    .join(' ')

/** One pass for every variation, longest first, so one swap's result is never swapped again. */
function swapper(words: SpeechWord[]) {
  const meant = new Map<string, string>()
  for (const w of words) {
    const m = w.meant.trim()
    if (!m) continue
    for (const h of w.heard) {
      const k = heardKey(h)
      if (k && !meant.has(k)) meant.set(k, m)
    }
  }
  if (!meant.size) return null
  const keys = [...meant.keys()].sort((a, b) => b.length - a.length)
  // the model may put a comma or a full stop between the words of a phrase
  const alts = keys.map((k) => k.split(' ').map(escape).join('[\\s,.]+'))
  const re = new RegExp(`(?<!${edge})(?:${alts.join('|')})(?!${edge})`, 'giu')
  return (text: string) => text.replace(re, (m) => meant.get(heardKey(m)) ?? m)
}

function neaten(text: string) {
  return text
    .replace(/[ \t]+([,.;:!?…])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/[,;:]\s*([.!?…])/g, '$1')
    .replace(/([.!?…])[ \t]*[.!?,;:]+/g, '$1')
    .replace(/^[\s,;:.…]+/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export function tidySpeech(text: string, opts: { words?: SpeechWord[]; dropFillers?: boolean }): string {
  let out = text
  if (opts.dropFillers !== false) out = out.replace(FILLERS, '')
  const swap = swapper(opts.words ?? [])
  if (swap) out = swap(out)
  out = neaten(out)
  // "Um, so how long" was capitalised at the start; keep it that way once "um" has gone
  if (/^\p{Lu}/u.test(text.trim()) && out) out = out[0].toUpperCase() + out.slice(1)
  return out
}

/** A stretch of the tidied message, as it came from what was heard: kept, taken out, or swapped for the person's word. */
export type SpeechEdit = { kind: 'same'; text: string } | { kind: 'drop'; text: string } | { kind: 'swap'; from: string; to: string }

/**
 * What tidying did, word by word, for showing it happen: the words of what was heard
 * lined up against the words that are sent. Null when nothing changed but spacing.
 */
export function speechEdits(heard: string, sent: string): SpeechEdit[] | null {
  const a = heard.trim().split(/\s+/).filter(Boolean)
  const b = sent.trim().split(/\s+/).filter(Boolean)
  // a word that only lost a comma or changed case is the same word
  const k = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}'’]/gu, '')
  const ka = a.map(k)
  const kb = b.map(k)
  // longest common run of words, filled from the end
  const n = a.length
  const m = b.length
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = ka[i] && ka[i] === kb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out: SpeechEdit[] = []
  let gone: string[] = []
  let came: string[] = []
  const flush = () => {
    if (gone.length && came.length) out.push({ kind: 'swap', from: gone.join(' '), to: came.join(' ') })
    else if (gone.length) out.push({ kind: 'drop', text: gone.join(' ') })
    else if (came.length) out.push({ kind: 'swap', from: '', to: came.join(' ') })
    gone = []
    came = []
  }
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && ka[i] && ka[i] === kb[j]) {
      flush()
      out.push({ kind: 'same', text: b[j] })
      i++
      j++
    } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) gone.push(a[i++])
    else came.push(b[j++])
  }
  flush()
  return out.some((e) => e.kind !== 'same') ? out : null
}

/** One attempt at saying a word, as the model wrote it, ready to keep as a variation ('' if there were no words). */
export const attempt = (text: string) => neaten(text.replace(FILLERS, '')).replace(/[.!?…,;:]+$/, '').trim()
