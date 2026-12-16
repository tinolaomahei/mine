import type { SpeechEdit } from '@shared/speech-tidy'

// What tidying just did to something said, kept for a moment so the message it
// becomes can show the edits happening once, as it lands in the conversation.
// Only in memory: a conversation opened later shows the words as sent.

const WAIT_MS = 15_000

let pending: { text: string; edits: SpeechEdit[]; at: number } | null = null
/** Messages that have played their edits (or are playing them), by turn id. */
const played = new Map<string, SpeechEdit[]>()

/** The message about to be sent, and how it came from what was heard. */
export function rememberEdits(text: string, edits: SpeechEdit[] | null) {
  pending = edits ? { text: text.trim(), edits, at: Date.now() } : null
}

/** The edits for a message that's just been sent, once: the first turn with that text takes them. */
export function editsFor(turnId: string, text: string): SpeechEdit[] | null {
  const had = played.get(turnId)
  if (had) return had.length ? had : null
  if (!pending || pending.text !== text.trim() || Date.now() - pending.at > WAIT_MS) return null
  played.set(turnId, pending.edits)
  pending = null
  return played.get(turnId)!
}

/** The edits have played: from now on it's an ordinary message. */
export function editsDone(turnId: string) {
  played.set(turnId, [])
}
