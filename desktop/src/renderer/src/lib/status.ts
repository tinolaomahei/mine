import { useSyncExternalStore } from 'react'

/**
 * What mine tells the person about what it's doing. Every message shows in the folder bar at the top for a moment,
 * then the folder comes back. One at a time: a new one replaces the last.
 */
export type StatusMessage = {
  key: number
  text: string
  tone?: 'error'
  /** One thing they can do about it, like Undo. */
  action?: { label: string; run: () => void }
  ms: number
}

let current: StatusMessage | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

const later = (ms: number) => {
  clearTimeout(timer)
  timer = setTimeout(dismiss, ms)
}

export function announce(text: string, opts: { tone?: 'error'; action?: StatusMessage['action']; ms?: number } = {}) {
  const ms = opts.ms ?? (opts.tone === 'error' ? 10000 : opts.action ? 7000 : 4000)
  current = { key: Date.now() + Math.random(), text, tone: opts.tone, action: opts.action, ms }
  later(ms)
  emit()
}

export function dismiss() {
  clearTimeout(timer)
  if (!current) return
  current = null
  emit()
}

/** Keep the message up while the pointer is on it; let go and it leaves shortly after. */
export function hold(on: boolean) {
  if (!current) return
  if (on) clearTimeout(timer)
  else later(2500)
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const useStatus = () => useSyncExternalStore(subscribe, () => current)
