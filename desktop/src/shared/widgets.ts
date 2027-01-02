// Widgets: small interactive cards built from HTML, CSS and JavaScript. mine
// ships some of its own (native, in resources/widgets) and the person's agents
// make more (yours, in userData/widgets/<name>/). Each runs sandboxed and
// offline; the person's only after they approve it. A widget reaches mine only
// through window.mine, and only the data collections it declared. Every widget
// carries sample data (mock.json) so the marketplace can show it working
// without touching anything real.

import type { AppSpec } from './mcp-apps'

export const WIDGET_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/

/** Where a widget is showing. Screens and previews give it a box to fill. */
export type WidgetPlace = 'conversation' | 'screen' | 'preview'

export type GridSize = { w: number; h: number }

export type WidgetInfo = {
  /** How mine refers to it: the folder name for yours, "<name>.native" for mine's own. */
  id: string
  name: string
  source: 'native' | 'yours'
  title: string
  description: string
  examples: string[]
  /** Data collections it may read and change. */
  data: string[]
  /** Its size when first added to a screen, and the smallest it can go, in grid cells. */
  size: GridSize
  minSize: GridSize
  /** Whether it has sample data for previews. */
  mock: boolean
  /** Whether it may see the webcam's live video (widget.json "camera": true, so it's covered by the approval). */
  camera?: boolean
  /** Whether it may hear the microphone (widget.json "microphone": true, covered by the approval). */
  microphone?: boolean
  /** Folders on this computer it may play videos, pictures and sound from (widget.json "folders", so they're covered by the approval). */
  folders?: string[]
  /** Events it may send and hear (widget.json "events", like "lights.*"), covered by the approval. See shared/bus.ts. */
  events?: string[]
  approved: boolean
  dir: string
  /** Set when widget.json or index.html is missing or broken. */
  error?: string
  /** Set for an MCP App: the connection and tool it shows. See shared/mcp-apps.ts. */
  app?: AppSpec
}

/** Sample data a widget is previewed with: its props and a few documents per collection. */
export type WidgetMock = {
  props?: Record<string, unknown>
  data?: Record<string, Record<string, unknown>[]>
  /** An MCP App's sample tool result, given to it in previews instead of calling the tool. */
  toolResult?: unknown
  /** What each of its folders holds in previews, in widget.json's order. A src there is a file in the widget's own folder. */
  folders?: DiskEntry[][]
}

/** A video, picture, sound or folder inside one of a widget's folders (mine.folders.list). */
export type DiskEntry = {
  name: string
  /** Inside the folder, with / between parts; pass a folder's back to list what's in it. */
  path: string
  kind: 'file' | 'folder'
  /** For a file: what it is (video/mp4, image/jpeg, ...), its size, when it last changed, and where the widget loads it. */
  type?: string
  bytes?: number
  modified?: number
  src?: string
}

/** The kinds of file a widget can play from its folders, by extension. */
export const DISK_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
}

export const MAX_FOLDERS = 8

// ---- screens ---------------------------------------------------------------------

/** The grid every screen is laid out on. */
export const GRID = { cols: 12, row: 72, gap: 12 } as const

/** One widget placed on a screen. */
export type ScreenItem = {
  id: string
  widget: string
  x: number
  y: number
  w: number
  h: number
  props?: Record<string, unknown>
}

/** A blank page the person fills with widgets and arranges how they like. */
/** What opening a screen's channel shows: its board of widgets, with the conversation beside it, or the conversation. */
export type ScreenKind = 'board' | 'talk'

export type Screen = {
  id: string
  name: string
  items: ScreenItem[]
  /** The folder mine works in while this screen shows. Unset keeps whatever folder it's in. */
  folder?: string
  /** The theme this screen switches to. Unset keeps the current one. */
  theme?: string
  /** Its icon in the screens menu, one of MENU_ICONS. Unset shows the plain screen icon. */
  icon?: string
  /** Which one the person chose it to be. Unset: whatever it's been used for (kindOf). */
  kind?: ScreenKind
  createdAt: number
  updatedAt: number
}

/** A screen nobody has chosen for is a board once it has widgets. Either way it has both, so changing loses nothing. */
export const kindOf = (s: Screen): ScreenKind => s.kind ?? (s.items.length ? 'board' : 'talk')

/** The icons a screen or a group can wear in the screens menu. The window maps each to a drawing. */
export const MENU_ICONS = [
  'screen',
  'folder',
  'home',
  'briefcase',
  'code',
  'terminal',
  'git',
  'bug',
  'chart',
  'calendar',
  'mail',
  'chat',
  'inbox',
  'users',
  'book',
  'notes',
  'music',
  'camera',
  'palette',
  'globe',
  'rocket',
  'star',
  'heart',
  'zap',
  'coffee',
  'sun',
  'moon',
  'flag',
  'target',
  'wallet',
  'cart',
  'game',
] as const
export type MenuIcon = (typeof MENU_ICONS)[number]
export const isMenuIcon = (v: unknown): v is MenuIcon => typeof v === 'string' && (MENU_ICONS as readonly string[]).includes(v)

/** A named group of screens (and other groups) in the screens menu. */
export type MenuGroup = {
  kind: 'group'
  id: string
  name: string
  icon?: string
  /** Whether it shows what's in it. */
  open?: boolean
  items: MenuNode[]
}
/** One row of the screens menu: a screen, or a group of rows. */
export type MenuNode = { kind: 'screen'; id: string } | MenuGroup

/** How deep groups can sit inside each other. */
export const MENU_DEPTH = 4

export const WIDGET_GUIDE = `A mine widget is a small interactive card built from HTML, CSS and JavaScript. It shows in the conversation, and the person can pin it to a screen (a page of widgets they arrange and resize on a grid) or try it in the widget marketplace. Make one when the person wants to see or work with something in mine (a to-do list, a timer, a tracker, a dashboard of their data).

Files, in widgets/<name>/ (name is lowercase-with-dashes):
- widget.json: { "title": "To-dos", "description": "The person's to-do list; add, tick off and clear items. Documents in \\"todos\\": { text: string, done: boolean }.", "examples": ["show my to-dos", "open my list"], "data": ["todos"], "size": { "w": 4, "h": 4 }, "minSize": { "w": 3, "h": 3 } }
  description and examples let the fast decisions model open it straight away when asked; say what shape its documents have. data lists every collection it reads or changes; it gets no others. Add "camera": true only if it shows the webcam (see mine.camera), and "microphone": true only if it hears the mic (see mine.microphone). Add "folders": ["C:\\\\Users\\\\me\\\\Videos"] (full paths on this computer) only if it plays videos, pictures or sound the person keeps on disk (see mine.folders). size is its starting size on a screen in grid cells (12 columns wide, rows 72px tall); minSize the smallest it works at.
- index.html: the card. Plain HTML with inline <style> and <script>. Other files in the folder load by relative path.
- mock.json: sample data for the marketplace preview, so the person can try it without touching their real data: { "props": {}, "data": { "todos": [ { "id": "1", "text": "Book the dentist", "done": false } ] } }. Make it realistic. Always include it.

How it runs:
- Sandboxed and offline: no network at all (no fetch, no CDNs, no remote images or fonts), no localStorage. Write everything inline. No alert(), no new windows.
- mine.place says where it is: "conversation" (sized to its content, up to about 640px tall), "screen" or "preview" (it must fill its box: html and body are height:100%, the box is whatever size the person made it, so use a flex column, let lists scroll inside, and scale big type with container queries). <html data-place> is set too, for CSS.
- Background is transparent: it sits on mine's card. Don't draw an outer border or card.
- mine's theme is already applied: use var(--paper), var(--paper-2), var(--surface), var(--ink), var(--muted-ink), var(--neutral), var(--rule), var(--bloom), var(--on-bloom), var(--bloom-deep), var(--bloom-wash), var(--solid), var(--on-solid), var(--signal), var(--focus), var(--font-display), var(--font-ui), var(--font-body), var(--font-mono), var(--radius). Light and dark both work if you only use these. Match mine: calm, minimal, no shadows or gradients, roman (not italic) headings, small labels in var(--font-mono).

window.mine (all async except props, place and preview):
- mine.props: what it was opened with. On a screen, props.instance is unique to that placement (key per-placement documents by it).
- mine.place: "conversation" | "screen" | "preview". mine.preview is true while it runs on sample data.
- mine.data.list(collection, where?) / get(collection, id) / put(collection, doc) / patch(collection, id, fields) / remove(collection, id)
  docs are JSON objects; put without an id makes one; createdAt and updatedAt are added
- mine.data.watch(collection, callback): runs callback whenever that collection changes (from anywhere). Returns a stop function. Re-render from the data there.
- Images, video and audio in data: never base64 in documents. The agent's save_file (from a web address or a file) and mine.data.file(collection, blob) (from a paste, drop or file input) keep them on disk and resolve to { src }; store that src in the document and use it as is in <img src>, <video> or <audio>. It loads only in a widget whose data lists that collection. In mock.json, use images in the widget's own folder ("sample.png") instead.
- mine.run(command, params): run a mine command
- mine.ask(text): hand a request to the agent, as if the person said it
- Events, only for a widget whose widget.json lists them ("events": ["lights.*"]; the person's approval names them). They join widgets, pages on the person's phone, commands and reactions:
  - mine.events.on(name, callback): runs callback(data, event) whenever that event happens anywhere. name is one event ("pad.pressed") or all under a prefix ("pad.*"). Returns a stop function.
  - mine.events.emit(name, data?): send one. Names are lowercase words joined with dots. In a preview nothing is sent and nothing is heard.
- mine.open(url): open a link in the browser (an issue, an event). Only https links to the person's connected services open; it answers false otherwise. Call it from a click.
- The webcam, only for a widget whose widget.json has "camera": true (the person's approval names it):
  - mine.camera.stream(constraints?): a live MediaStream from the camera the person chose in mine (mine opens the camera and hands the widget its video; the widget can't open the camera with getUserMedia itself). Show it with video.srcObject = stream (video muted, autoplay, playsinline), then style it however the person wants: object-fit, mirroring with transform: scaleX(-1), CSS filters, or draw frames onto a <canvas>. constraints are video track constraints ({ width, height, frameRate }). Stop it (stream.getTracks().forEach(t => t.stop())) when the widget no longer shows it.
  - mine.camera.still(source?, type?): a still as a Blob (image/png unless type says image/jpeg or image/webp). source is a <video> already playing the stream; without one it opens the camera briefly. Keep it with mine.data.file(collection, blob) and store the src in a document.
  - Ask for the stream from a click or when the widget first shows, and show something calm if it fails (no camera, or it's in use). In a preview (mine.preview) the stream is a moving sample picture, never the real camera.
  - The agent can take stills too (camera_still) and keep them in a collection, so a widget listing that collection shows them.
- The microphone, only for a widget whose widget.json has "microphone": true (the person's approval names it):
  - mine.microphone.stream(constraints?): a live MediaStream with one audio track from the mic the person chose in mine. The widget can't open the mic with getUserMedia itself. constraints: { echoCancellation, noiseSuppression, autoGainControl, channelCount } (booleans, and 1 or 2). Stop its tracks when done.
  - To record video with sound: new MediaRecorder(new MediaStream([...camera.getVideoTracks(), ...mic.getAudioTracks()])) (or a canvas's captureStream() video with the mic's audio). Don't play the mic through a speaker (no <audio> or <video> unmuted with it), or it echoes.
  - In a preview the stream is silence, never the real mic.
- Videos, pictures and sound on disk, only for a widget whose widget.json lists "folders" (up to ${MAX_FOLDERS}; the person's approval names them). Nothing is copied: mine streams the files from where they are, with seeking, so long videos play fine. Read-only.
  - mine.folders.list(folder?, path?): what's in one of its folders (folder is its index in "folders", 0 by default; path a subfolder from an earlier answer). Answers [{ name, path, kind: "file" | "folder", type, bytes, modified, src }], folders first. Only videos (mp4, m4v, mov, webm, mkv, ogv), sound (mp3, m4a, aac, wav, ogg, opus, flac) and pictures (png, jpg, gif, webp, avif) are listed and load; mkv and mov play only if their codecs are ones Chromium plays (H.264, VP8/9, AV1).
  - Use a file's src as is: <video src controls>, <audio>, <img>. A document may keep a src to remember a choice (the last video, a playlist).
  - In mock.json, give "folders": [[ { "name": "Beach.mp4", "path": "Beach.mp4", "kind": "file", "type": "video/mp4", "bytes": 1200000, "modified": 1764800000000 } ]] (one list per folder); a preview's list answers that, and a src there is a file in the widget's own folder (keep any sample small, or leave src out and show a calm placeholder). A preview never reads the real folders.

The person approves a widget before it first shows, and again after any change to its files.`
