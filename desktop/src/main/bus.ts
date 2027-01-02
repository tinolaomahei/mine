import { randomUUID } from 'node:crypto'
import { ipcMain, type BrowserWindow } from 'electron'
import { EVENT_MAX, EVENT_NAME, type BusEvent, type BusFrom } from '@shared/bus'

// Events that join everything in mine: a page on the phone, a widget, a
// command, an agent or a reaction sends one by name, and whatever listens for
// that name hears it. Nothing is stored beyond the last few, for looking at.

const KEEP = 60

/** How many reactions deep an event is, so two that set each other off stop. */
export type Heard = { depth: number }
type Listener = (ev: BusEvent, how: Heard) => void

const listeners = new Set<Listener>()
const recent: BusEvent[] = []

export function listenToBus(fn: Listener) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const recentEvents = () => [...recent].reverse()

export function sendEvent(name: unknown, data: unknown, from: BusFrom, opts: { depth?: number; id?: string } = {}): BusEvent {
  const n = String(name ?? '')
  if (n.length > 80 || !EVENT_NAME.test(n)) throw new Error(`“${n.slice(0, 80)}” isn’t an event name. Use lowercase words joined with dots, like lights.toggle.`)
  const body = data === undefined || data === null ? {} : data
  if (typeof body !== 'object' || Array.isArray(body)) throw new Error('An event’s data is a JSON object.')
  const text = JSON.stringify(body)
  if (text.length > EVENT_MAX) throw new Error('An event carries up to 64 KB. Put anything bigger in a collection.')
  const ev: BusEvent = { id: opts.id ?? randomUUID(), name: n, data: JSON.parse(text), from, at: Date.now() }
  recent.push(ev)
  if (recent.length > KEEP) recent.shift()
  for (const fn of listeners)
    try {
      fn(ev, { depth: opts.depth ?? 0 })
    } catch (err) {
      console.error('An event listener failed:', err)
    }
  return ev
}

export function wireBus(win: () => BrowserWindow | undefined) {
  // the window hands each on to the widgets that asked for it
  listenToBus((ev) => {
    const w = win()
    if (w && !w.isDestroyed()) w.webContents.send('bus:event', ev)
  })
  // a widget's mine.events.emit, checked against its widget.json by the window
  ipcMain.handle('bus:emit', (_e, name: string, data: unknown, widget: string) => {
    try {
      return { ok: true, value: sendEvent(name, data, { kind: 'widget', id: String(widget) }).id }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
}
