import { useSyncExternalStore } from 'react'

// Which spoken messages show their words. A spoken message sits behind a waveform
// until the person opens it; this is kept in memory, shared by every place a
// conversation shows, and forgotten when mine closes.

const open = new Set<string>()
let all = false
const subs = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => subs.delete(f)
}

/** Whether a spoken message shows its words right now. */
export function useSaidOpen(id: string): [boolean, () => void] {
  useSyncExternalStore(subscribe, () => version)
  const shown = all ? !open.has(id) : open.has(id)
  return [
    shown,
    () => {
      if (open.has(id)) open.delete(id)
      else open.add(id)
      changed()
    },
  ]
}

/** Show or hide the words of every spoken message. */
export function setAllSaid(show: boolean) {
  const was = all
  all = show
  open.clear()
  changed()
  return was
}
