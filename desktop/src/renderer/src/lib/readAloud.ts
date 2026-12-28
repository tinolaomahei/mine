import { useSyncExternalStore } from 'react'

// Reading replies aloud with the computer's own voices, so nothing leaves it.
// One thing is read at a time, a sentence or so at once (long stretches stall
// some voices). With "always listening" on, the microphone hears it too: isEcho
// tells mine's own voice from the person's.

let now: string | null = null
let run = 0
/** Held on to while it's spoken: some engines never say it ended if it's let go. */
let saying: SpeechSynthesisUtterance | null = null
let last = { words: new Set<string>(), ended: 0 }
const subs = new Set<() => void>()
const set = (id: string | null) => {
  if (now === id) return
  now = id
  subs.forEach((f) => f())
}

/** A reply as it should sound: no code, no symbols, links by their words. */
export function speakable(md: string): string {
  return md
    .replace(/```[\s\S]*?(```|$)/g, '\n(There’s some code here.)\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
    .replace(/^\s*(?:#{1,6}|[-*+]|>)\s+/gm, '')
    .replace(/\|/g, ', ')
    .replace(/[`*_~#]/g, '')
    .trim()
}

/** Sentences, joined up to a comfortable length and split where they're too long. */
function pieces(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\n+/)) {
    let at = ''
    for (const s of line.trim().match(/[^.!?]+[.!?]*\s*|[.!?]+\s*/g) ?? []) {
      if (at && at.length + s.length > 200) {
        out.push(at)
        at = ''
      }
      at += s
      while (at.length > 260) {
        const cut = at.lastIndexOf(' ', 240)
        out.push(at.slice(0, cut > 0 ? cut : 240))
        at = at.slice(cut > 0 ? cut : 240)
      }
    }
    if (at.trim()) out.push(at)
  }
  return out.map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s))
}

const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

export function readAloud(id: string, md: string) {
  if (!('speechSynthesis' in window)) throw new Error('This computer has no voice to read with.')
  const list = pieces(speakable(md))
  if (!list.length) throw new Error('There’s nothing in that to read out.')
  const mine = ++run
  speechSynthesis.cancel()
  last = { words: new Set(list.flatMap(wordsOf)), ended: 0 }
  set(id)
  const next = (i: number) => {
    if (mine !== run) return
    if (i >= list.length) return finish()
    const u = new SpeechSynthesisUtterance(list[i])
    u.onend = () => next(i + 1)
    u.onerror = () => mine === run && finish()
    saying = u
    speechSynthesis.speak(saying)
  }
  next(0)
}

function finish() {
  run++
  saying = null
  last.ended = Date.now()
  set(null)
}

/** Stop reading. False if nothing was being read. */
export function stopReading(): boolean {
  if (now === null) return false
  finish()
  speechSynthesis.cancel()
  return true
}

/** Whether something the open microphone heard is mine's own voice, not the person's. */
export function isEcho(heard: string): boolean {
  const reading = now !== null
  if (!reading && Date.now() - last.ended > 4000) return false
  const words = wordsOf(heard)
  if (!words.length) return reading
  const same = words.filter((w) => last.words.has(w)).length / words.length
  return reading ? same >= 0.7 : words.length >= 4 && same >= 0.85
}

/** The message being read out now, if one is. */
export const useReading = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => now,
  )
