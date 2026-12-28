// Every keyboard shortcut in one list: the window's key handler matches
// against it, and Settings shows it, so the two can't drift apart. Mod is Ctrl,
// or ⌘ on a Mac. A few follow the platform's own habits (history is ⌘Y on a
// Mac, where ⌘H hides the app).

export const MAC = typeof window !== 'undefined' && window.mine?.platform === 'darwin'

/** A key with modifiers. mod is Ctrl, or ⌘ on a Mac. */
export type Combo = { key: string; mod?: boolean; shift?: boolean; alt?: boolean; /** Ctrl itself, on a Mac where mod is ⌘. */ ctrl?: boolean }

export type ShortcutId =
  | 'new-conversation'
  | 'latest-conversation'
  | 'past-conversations'
  | 'type'
  | 'attach'
  | 'find'
  | 'toggle-conversation'
  | 'full-conversation'
  | 'back'
  | 'forward'
  | 'new-screen'
  | 'marketplace'
  | 'settings'
  | 'shortcuts'
  | 'choose-folder'
  | 'new-file'
  | 'go-to-file'
  | 'explorer'
  | 'terminal'
  | 'new-terminal'

type Entry = {
  label: string
  /** What runs it; missing for keys that are handled where they happen (Space, Esc, Delete). */
  id?: ShortcutId
  combo?: Combo | { win: Combo; mac: Combo }
  /** How to write it, for keys that aren't a single combo. */
  shown?: { win: string; mac: string }
}

export const SHORTCUT_GROUPS: { title: string; items: Entry[] }[] = [
  {
    title: 'Conversation',
    items: [
      { id: 'new-conversation', label: 'New conversation', combo: { key: 'n', mod: true } },
      { id: 'latest-conversation', label: 'Open the latest conversation', combo: { key: 't', mod: true, shift: true } },
      { id: 'past-conversations', label: 'Past conversations', combo: { win: { key: 'h', mod: true }, mac: { key: 'y', mod: true } } },
      { id: 'type', label: 'Type to mine', combo: { key: 'k', mod: true } },
      { id: 'attach', label: 'Add files to your message', combo: { key: 'u', mod: true } },
      { id: 'find', label: 'Find in the conversation', combo: { key: 'f', mod: true } },
      { id: 'toggle-conversation', label: 'Show or hide the conversation', combo: { key: 'j', mod: true } },
      { id: 'full-conversation', label: 'Conversation full screen, or back', combo: { key: 'j', mod: true, shift: true } },
      { label: 'Talk, or stop talking', shown: { win: 'Space', mac: 'Space' } },
      { label: 'Stop the agent, or make the conversation smaller', shown: { win: 'Esc', mac: 'Esc' } },
    ],
  },
  {
    title: 'Getting around',
    items: [
      { id: 'back', label: 'Back', combo: { win: { key: 'ArrowLeft', alt: true }, mac: { key: '[', mod: true } } },
      { id: 'forward', label: 'Forward', combo: { win: { key: 'ArrowRight', alt: true }, mac: { key: ']', mod: true } } },
      { label: 'Go to screen 1 to 9', shown: { win: 'Ctrl+1 … 9', mac: '⌘1 … 9' } },
      { id: 'new-screen', label: 'New screen', combo: { key: 't', mod: true } },
      { id: 'marketplace', label: 'Marketplace', combo: { key: 'm', mod: true, shift: true } },
      { id: 'settings', label: 'Settings', combo: { key: ',', mod: true } },
      { id: 'shortcuts', label: 'These shortcuts', combo: { key: '/', mod: true } },
    ],
  },
  {
    title: 'Files',
    items: [
      { id: 'new-file', label: `New file (${MAC ? '⌘N' : 'Ctrl+N'} too, while you’re in your files)`, combo: { key: 'n', mod: true, shift: true } },
      { id: 'go-to-file', label: 'Go to a file by name', combo: { key: 'p', mod: true } },
      { id: 'choose-folder', label: 'Choose the working folder', combo: { key: 'o', mod: true } },
      { id: 'explorer', label: 'Show or hide your files', combo: { key: 'e', mod: true, shift: true } },
      { id: 'terminal', label: 'Show or hide the terminal', combo: { win: { key: '`', mod: true }, mac: { key: '`', ctrl: true } } },
      { id: 'new-terminal', label: 'New terminal tab', combo: { win: { key: '~', mod: true, shift: true }, mac: { key: '~', shift: true, ctrl: true } } },
      { label: 'Save the file', shown: { win: 'Ctrl+S', mac: '⌘S' } },
      { label: 'Close the file', shown: { win: 'Ctrl+W', mac: '⌘W' } },
      { label: 'Next file', shown: { win: 'Ctrl+Tab', mac: 'Ctrl+Tab' } },
      { label: 'Up a folder in the explorer', shown: { win: 'Alt+↑', mac: '⌥↑' } },
    ],
  },
  {
    title: 'On a screen',
    items: [{ label: 'Take the selected widget off', shown: { win: 'Delete', mac: 'Delete' } }],
  },
]

const comboOf = (e: Entry) => (!e.combo ? null : 'win' in e.combo ? (MAC ? e.combo.mac : e.combo.win) : e.combo)

const NAMES: Record<string, [string, string]> = {
  ArrowLeft: ['←', '←'],
  ArrowRight: ['→', '→'],
  ArrowUp: ['↑', '↑'],
}

/** A combo as the person would read it: "Ctrl+Shift+T" here, "⌘⇧T" on a Mac. */
export function comboText(c: Combo) {
  const key = NAMES[c.key]?.[MAC ? 1 : 0] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key)
  if (MAC) return `${c.ctrl ? '⌃' : ''}${c.mod ? '⌘' : ''}${c.alt ? '⌥' : ''}${c.shift ? '⇧' : ''}${key}`
  return [c.mod && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', key].filter(Boolean).join('+')
}

export const entryText = (e: Entry) => {
  const c = comboOf(e)
  return c ? comboText(c) : (e.shown?.[MAC ? 'mac' : 'win'] ?? '')
}

const ALL = SHORTCUT_GROUPS.flatMap((g) => g.items)

/** The keys for a shortcut, for a tooltip: "Ctrl+J". */
export function keysFor(id: ShortcutId) {
  const e = ALL.find((x) => x.id === id)
  return e ? entryText(e) : ''
}

function matches(e: KeyboardEvent, c: Combo) {
  const mod = MAC ? e.metaKey : e.ctrlKey
  const other = MAC ? e.ctrlKey : e.metaKey
  return !!c.mod === mod && (MAC ? !!c.ctrl === other : !other) && !!c.shift === e.shiftKey && !!c.alt === e.altKey && e.key.toLowerCase() === c.key.toLowerCase()
}

/** Which shortcut a key press is, if any. Screens 1 to 9 come back as their number. */
export function shortcutOf(e: KeyboardEvent): ShortcutId | number | null {
  for (const x of ALL) {
    const c = comboOf(x)
    if (x.id && c && matches(e, c)) return x.id
  }
  const mod = MAC ? e.metaKey : e.ctrlKey
  if (mod && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) return Number(e.key)
  return null
}
