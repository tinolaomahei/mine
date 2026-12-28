// @mentions bring context into a message. Typing "@screenshot" in a message
// attaches a picture of the screen; "@screenshot-5s" waits five seconds first.
// Anything after the first "-" is the mention's parameter, for it to read.
//
// Each mention is registered here with registerMention, and is brought in after
// the message is sent but before the agent starts. What it brings is added to
// the end of the prompt; the message on screen stays as typed.

import { captureStill } from './camera'

export type MentionWork = {
  /** The conversation's folder is on another computer. */
  remote: boolean
  /** Say what's happening, under the agent's name ("Screenshot in 3s"). */
  status: (s: string) => void
  /** The person pressed stop. */
  signal: AbortSignal
}

export type Mention = {
  name: string
  about: string
  /** Example parameters, shown in the menu as @name-param. */
  examples?: string[]
  /**
   * What to add to the prompt, and any images (paths on this computer) to show
   * on the person's message. Throw to stop the message being sent.
   */
  bring: (param: string | undefined, work: MentionWork) => Promise<string | Brought>
}

export type Brought = { text: string; images?: string[] }

const registry = new Map<string, Mention>()

/** Add a mention. Returns a function that takes it away again. */
export function registerMention(m: Mention) {
  registry.set(m.name.toLowerCase(), m)
  return () => {
    if (registry.get(m.name.toLowerCase()) === m) registry.delete(m.name.toLowerCase())
  }
}

export const allMentions = () => [...registry.values()]

const FOUND = /(^|\s)@([a-z][a-z0-9_]*)(?:-(\S+))?(?=\s|$)/gi

/** Something the person quoted ("> …") is what someone else said, so it mentions nothing. */
export const isQuoting = (text: string) => /^>/m.test(text)
const own = (text: string) => text.replace(/^>.*$/gm, '')

/** A file the message points at, "@src/App.tsx" or @"my notes.md". The agent opens it itself. */
export const pointsAtFile = (text: string) => /(^|\s)@(?:"[^"\n]+"|\S*[./\\]\S*[\p{L}\p{N}])/u.test(own(text))

/** The registered mentions in a message, in order. */
export function findMentions(text: string) {
  const out: { mention: Mention; param?: string; raw: string }[] = []
  for (const m of own(text).matchAll(FOUND)) {
    const mention = registry.get(m[2].toLowerCase())
    if (mention) out.push({ mention, param: m[3], raw: `@${m[2]}${m[3] ? `-${m[3]}` : ''}` })
  }
  return out
}

/** Bring in everything a message mentions: text to add to its prompt, and images to show on it. */
export async function bringContext(text: string, work: MentionWork): Promise<Required<Brought>> {
  const parts: string[] = []
  const images: string[] = []
  for (const { mention, param, raw } of findMentions(text)) {
    if (work.signal.aborted) throw new Error('Stopped.')
    const got = await mention.bring(param, work)
    const b = typeof got === 'string' ? { text: got } : got
    if (b.text) parts.push(`[${raw}] ${b.text}`)
    if (b.images) images.push(...b.images)
  }
  work.status('')
  return { text: parts.length ? `\n\n${parts.join('\n\n')}` : '', images }
}

// ---- helpers for mentions ----

/** "5s", "500ms", "2m", or a bare number of seconds, in milliseconds. */
export function duration(s: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)(ms|s|sec|m|min)?$/i.exec(s.trim())
  if (!m) return undefined
  const n = parseFloat(m[1])
  const unit = (m[2] ?? 's').toLowerCase()
  return unit === 'ms' ? n : unit.startsWith('m') ? n * 60_000 : n * 1000
}

/** Wait, counting down out loud each second. Stops early when the person does. */
export async function countdown(ms: number, work: MentionWork, label: (secs: number) => string) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (work.signal.aborted) throw new Error('Stopped.')
    const left = end - Date.now()
    work.status(label(Math.ceil(left / 1000)))
    await new Promise((r) => setTimeout(r, Math.min(left, left % 1000 || 1000)))
  }
  if (work.signal.aborted) throw new Error('Stopped.')
}

// ---- mine's own ----

registerMention({
  name: 'screenshot',
  about: 'A screenshot of the screen your pointer is on',
  examples: ['5s', '10s'],
  bring: async (param, work) => {
    if (work.remote) throw new Error('@screenshot only reaches agents on this computer for now.')
    if (param) {
      const ms = duration(param)
      if (ms === undefined) throw new Error(`@screenshot-${param}: say how long to wait, like @screenshot-5s.`)
      if (ms > 5 * 60_000) throw new Error('@screenshot waits five minutes at most.')
      await countdown(ms, work, (s) => `Screenshot in ${s}s`)
    }
    work.status('Taking a screenshot')
    const r = await window.mine.context.screenshot()
    if (!r.ok) throw new Error(r.error)
    return { text: `A screenshot of the person's screen, taken just now, is at ${r.value}. Read it to see it.`, images: [r.value] }
  },
})

registerMention({
  name: 'camera',
  about: 'A still from your camera',
  examples: ['3s', '10s'],
  bring: async (param, work) => {
    if (work.remote) throw new Error('@camera only reaches agents on this computer for now.')
    if (param) {
      const ms = duration(param)
      if (ms === undefined) throw new Error(`@camera-${param}: say how long to wait, like @camera-3s.`)
      if (ms > 5 * 60_000) throw new Error('@camera waits five minutes at most.')
      await countdown(ms, work, (s) => `Camera in ${s}s`)
    }
    work.status('Taking a still')
    const r = await window.mine.camera.save(await captureStill())
    if (!r.ok) throw new Error(r.error)
    return { text: `A still from the person's camera, taken just now, is at ${r.value.path}. Read it to see it.`, images: [r.value.path] }
  },
})
