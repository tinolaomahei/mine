import { EVENT_NAME, isPattern, type BusEvent } from './bus'
import { checkText } from './expr'
import type { Attachment } from './ipc'

// Phone pages: screens an agent makes for the mine app on the person's phone
// (../../android). A page is data, never code: a tree of the primitives below,
// drawn by the app with native controls. mine checks it, sends it over, and it
// shows straight away, with nothing to rebuild or install. The format and the
// link are written down in ../../spec/mine-mobile.md.

/** Goes up when the app needs to know something new to draw a page. */
export const MOBILE_VERSION = 1
export const MOBILE_PORT = 47610

export const PAGE_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/
const COLLECTION = /^[a-z0-9][a-z0-9_-]{0,47}$/
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/
const PAGE_MAX = 256 * 1024
const DEPTH_MAX = 24
const NODES_MAX = 1000

export type MobileNode = { type: string; [prop: string]: unknown }
export type MobileAction = { do: string; [prop: string]: unknown }
export type MobilePage = {
  title: string
  icon?: string
  data?: string[]
  state?: Record<string, unknown>
  on?: Record<string, MobileAction[]>
  center?: boolean
  scroll?: boolean
  full?: boolean
  awake?: boolean
  body: MobileNode
}

// --- what there is to build with -------------------------------------------------

type Kind = 'text' | 'number' | 'flag' | 'color' | 'icon' | 'node' | 'nodes' | 'actions' | 'key' | 'size' | 'any' | readonly string[]
type Props = Record<string, Kind>

const COMMON: Props = {
  if: 'text', grow: 'number', width: 'size', height: 'size', pad: 'number', color: 'color',
  scale: 'text', scaleX: 'text', scaleY: 'text', moveX: 'text', moveY: 'text', turn: 'text', opacity: 'text',
}
const BOX: Props = {
  children: 'nodes',
  gap: 'number',
  align: ['start', 'center', 'end', 'stretch'],
  justify: ['start', 'center', 'end', 'between'],
  fill: 'color',
  round: 'number',
  tap: 'actions',
  press: 'actions',
  lit: 'color',
}

export const NODES: Record<string, { what: string; props: Props; needs?: string[] }> = {
  column: { what: 'children top to bottom', props: BOX, needs: ['children'] },
  row: { what: 'children side by side; give one grow: 1 to take the space left', props: { ...BOX, wrap: 'flag' }, needs: ['children'] },
  grid: { what: 'children in equal columns', props: { children: 'nodes', columns: 'number', gap: 'number' }, needs: ['children'] },
  card: { what: 'a raised panel, children top to bottom', props: BOX, needs: ['children'] },
  text: {
    what: 'words',
    props: { text: 'text', size: ['display', 'title', 'heading', 'body', 'small', 'label'], weight: ['normal', 'medium', 'bold'], align: ['start', 'center', 'end'], lines: 'number', strike: 'flag' },
    needs: ['text'],
  },
  button: {
    what: 'a button; tap runs actions, hold runs others on a long press',
    props: {
      text: 'text',
      icon: 'icon',
      look: ['solid', 'accent', 'outline', 'quiet', 'danger'],
      size: ['small', 'normal', 'large', 'huge'],
      shape: ['pill', 'tile', 'circle'],
      disabled: 'flag',
      tap: 'actions',
      hold: 'actions',
    },
    needs: ['tap'],
  },
  icon: { what: 'a Lucide icon', props: { name: 'icon', size: 'number' }, needs: ['name'] },
  image: { what: 'a picture kept with save_file (src "/_files/…")', props: { src: 'text', fit: ['cover', 'contain'], round: 'number', label: 'text' }, needs: ['src'] },
  input: {
    what: 'a text box tied to a state key; submit runs on the keyboard’s Done',
    props: { bind: 'key', placeholder: 'text', label: 'text', kind: ['text', 'number', 'email', 'url', 'password'], lines: 'number', submit: 'actions' },
    needs: ['bind'],
  },
  toggle: { what: 'a switch', props: { label: 'text', detail: 'text', bind: 'key', value: 'text', change: 'actions' } },
  slider: { what: 'a slider; change runs when it’s let go', props: { label: 'text', bind: 'key', value: 'text', min: 'number', max: 'number', step: 'number', change: 'actions' } },
  choice: { what: 'pick one of a few', props: { options: 'any', bind: 'key', value: 'text', change: 'actions' }, needs: ['options'] },
  list: {
    what: 'one item node per document in a collection (or per entry in an array, or that many times for a number), top to bottom, or side by side with across; inside it, item is the document and index its place',
    props: { from: 'any', where: 'any', sort: 'text', desc: 'flag', limit: 'number', across: 'flag', item: 'node', empty: 'text', gap: 'number' },
    needs: ['from', 'item'],
  },
  progress: { what: 'a bar, value 0 to 1', props: { value: 'text', label: 'text' }, needs: ['value'] },
  stat: { what: 'a big value with a small label', props: { label: 'text', value: 'text', detail: 'text' }, needs: ['value'] },
  badge: { what: 'a small pill of text', props: { text: 'text' }, needs: ['text'] },
  divider: { what: 'a hairline', props: {} },
  spacer: { what: 'empty space; grow: 1 pushes things apart', props: { size: 'number' } },
}

export const ACTIONS: Record<string, { what: string; props: Props; needs?: string[] }> = {
  emit: { what: 'send an event to mine, with any data', props: { event: 'text', data: 'any', keep: 'flag' }, needs: ['event'] },
  set: { what: 'change a state key', props: { key: 'key', value: 'any' }, needs: ['key'] },
  put: { what: 'add or replace a document in a collection the page lists', props: { collection: 'text', doc: 'any' }, needs: ['collection', 'doc'] },
  patch: { what: 'change some fields of a document', props: { collection: 'text', id: 'text', fields: 'any' }, needs: ['collection', 'id', 'fields'] },
  remove: { what: 'delete a document', props: { collection: 'text', id: 'text' }, needs: ['collection', 'id'] },
  open: { what: 'go to another page', props: { page: 'text' }, needs: ['page'] },
  back: { what: 'go back', props: {} },
  toast: { what: 'show a short message', props: { text: 'text' }, needs: ['text'] },
  buzz: { what: 'a short vibration', props: { strength: ['light', 'medium', 'strong'] } },
  link: { what: 'open an https address in the phone’s browser', props: { url: 'text' }, needs: ['url'] },
}

/** mine's colours, by what they're for, as the phone knows them: page name → theme token. */
export const COLORS = {
  page: 'background',
  surface: 'surface',
  subtle: 'subtle',
  border: 'border',
  ink: 'text',
  muted: 'text-muted',
  faint: 'text-subtle',
  solid: 'solid',
  'on-solid': 'on-solid',
  accent: 'accent',
  'on-accent': 'on-accent',
  'accent-strong': 'accent-strong',
  'accent-wash': 'accent-wash',
  danger: 'danger',
  success: 'success',
  'on-success': 'on-success',
} as const

const ROOTS = ['state', 'data', 'item', 'index', 'value', 'event', 'clock']

// --- checking one ------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const hasFill = (v: unknown) => typeof v === 'string' && v.includes('{{')

/**
 * Every mistake in a page, each with where it is, and the icons it uses. Strict
 * on purpose: what passes here draws on the phone, so an agent finds out now.
 */
export function checkPage(page: unknown): { errors: string[]; icons: string[] } {
  const errors: string[] = []
  const icons = new Set<string>()
  const say = (at: string, what: string) => {
    if (errors.length < 30) errors.push(`${at}: ${what}`)
  }
  if (!isObj(page)) return { errors: ['A page is a JSON object.'], icons: [] }
  const known = ['title', 'icon', 'data', 'state', 'on', 'center', 'scroll', 'full', 'awake', 'body']
  for (const k of Object.keys(page)) if (!known.includes(k)) say(k, `a page has no ${k}; it has ${known.join(', ')}`)
  if (typeof page.title !== 'string' || !page.title.trim()) say('title', 'give the page a title')
  if (page.icon !== undefined) {
    if (typeof page.icon !== 'string' || hasFill(page.icon)) say('icon', 'a Lucide icon’s name')
    else icons.add(page.icon)
  }
  for (const k of ['center', 'scroll', 'full', 'awake']) if (page[k] !== undefined && typeof page[k] !== 'boolean') say(k, 'true or false')
  const data = Array.isArray(page.data) ? page.data.map(String) : []
  if (page.data !== undefined && !Array.isArray(page.data)) say('data', 'a list of collection names')
  for (const c of data) if (!COLLECTION.test(c)) say('data', `“${c}” isn’t a collection name`)
  const state = isObj(page.state) ? page.state : {}
  if (page.state !== undefined && !isObj(page.state)) say('state', 'an object of starting values')
  for (const k of Object.keys(state)) if (!KEY.test(k)) say(`state.${k}`, 'a key is letters, digits and _')

  let count = 0
  const text = (v: string, at: string) => {
    const wrong = checkText(v, ROOTS)
    if (wrong) say(at, `in “${v.slice(0, 80)}”, ${wrong}`)
    // what it reads has to be there; event.data and item.state are somebody else's
    for (const m of v.matchAll(/\{\{(.*?)\}\}/gs)) {
      const bare = m[1].replace(/'[^']*'|"[^"]*"/g, '')
      for (const d of bare.matchAll(/(?<![.\w])data\.([A-Za-z0-9_]+)/g)) if (!data.includes(d[1])) say(at, `it reads data.${d[1]}, which isn’t in the page’s data`)
      for (const d of bare.matchAll(/(?<![.\w])state\.([A-Za-z0-9_]+)/g)) if (!Object.hasOwn(state, d[1])) say(at, `it reads state.${d[1]}, which isn’t in the page’s state`)
    }
  }
  const deep = (v: unknown, at: string, depth = 0): void => {
    if (depth > 12) return say(at, 'nested too deep')
    if (typeof v === 'string') text(v, at)
    else if (Array.isArray(v)) v.forEach((x, i) => deep(x, `${at}[${i}]`, depth + 1))
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) deep(x, `${at}.${k}`, depth + 1)
  }
  const prop = (v: unknown, kind: Kind, at: string, depth: number) => {
    if (Array.isArray(kind)) {
      if (!kind.includes(String(v))) say(at, `one of ${kind.join(', ')}`)
      return
    }
    switch (kind as string) {
      case 'text':
        if (typeof v === 'string') text(v, at)
        else if (typeof v !== 'number' && typeof v !== 'boolean') say(at, 'text, a number or true/false')
        return
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < -1e9 || v > 1e9) say(at, 'a number')
        return
      case 'size':
        if (v !== 'fill' && (typeof v !== 'number' || v < 0 || v > 4000)) say(at, 'a number of dp, or "fill"')
        return
      case 'flag':
        if (typeof v === 'string' && hasFill(v)) text(v, at)
        else if (typeof v !== 'boolean') say(at, 'true, false or a {{ }}')
        return
      case 'color':
        if (typeof v !== 'string') say(at, 'a colour name')
        else if (hasFill(v)) text(v, at)
        else if (!Object.hasOwn(COLORS, v) && !/^#[0-9a-f]{6}$/i.test(v)) say(at, `a colour: ${Object.keys(COLORS).join(', ')}, or #rrggbb`)
        return
      case 'icon':
        if (typeof v !== 'string' || hasFill(v)) say(at, 'a Lucide icon’s name, as it is (show one of two with if)')
        else icons.add(v)
        return
      case 'key':
        if (typeof v !== 'string' || !Object.hasOwn(state, v)) say(at, 'a key that’s in the page’s state')
        return
      case 'any':
        deep(v, at)
        return
      case 'node':
        node(v, at, depth + 1)
        return
      case 'nodes':
        if (!Array.isArray(v)) say(at, 'a list of nodes')
        else v.forEach((n, i) => node(n, `${at}[${i}]`, depth + 1))
        return
      case 'actions':
        actions(v, at)
    }
  }
  const actions = (v: unknown, at: string) => {
    if (!Array.isArray(v)) return say(at, 'a list of actions, like [{ "do": "emit", "event": "lights.toggle" }]')
    v.forEach((a, i) => {
      const here = `${at}[${i}]`
      const def = isObj(a) && Object.hasOwn(ACTIONS, String(a.do)) ? ACTIONS[String(a.do)] : null
      if (!isObj(a) || !def) return say(here, `do is one of ${Object.keys(ACTIONS).join(', ')}`)
      for (const [k, x] of Object.entries(a)) {
        if (k === 'do') continue
        const kind = k === 'if' ? 'text' : Object.hasOwn(def.props, k) ? def.props[k] : null
        if (!kind) say(here, `${String(a.do)} has no ${k}; it has ${['if', ...Object.keys(def.props)].join(', ')}`)
        else prop(x, kind, `${here}.${k}`, 0)
      }
      for (const k of def.needs ?? []) if (a[k] === undefined) say(here, `${String(a.do)} needs ${k}`)
      if (a.do === 'emit' && typeof a.event === 'string' && !EVENT_NAME.test(a.event)) say(`${here}.event`, 'an event’s name is lowercase words joined with dots, like lights.toggle')
      if (a.collection !== undefined && !data.includes(String(a.collection))) say(`${here}.collection`, `“${String(a.collection)}” isn’t in the page’s data`)
      if (a.do === 'open' && !PAGE_NAME.test(String(a.page))) say(`${here}.page`, 'a page’s name, as it was saved')
      if (a.do === 'link' && typeof a.url === 'string' && !/^(https:\/\/|\{\{)/i.test(a.url)) say(`${here}.url`, 'an https address')
    })
  }
  const node = (n: unknown, at: string, depth: number) => {
    if (++count > NODES_MAX) return count === NODES_MAX + 1 ? say(at, `more than ${NODES_MAX} nodes`) : undefined
    if (depth > DEPTH_MAX) return say(at, 'nested too deep')
    const def = isObj(n) && Object.hasOwn(NODES, String(n.type)) ? NODES[String(n.type)] : null
    if (!isObj(n) || !def) return say(at, `${isObj(n) && n.type ? `there’s no “${String(n.type)}”; ` : ''}type is one of ${Object.keys(NODES).join(', ')}`)
    for (const [k, v] of Object.entries(n)) {
      if (k === 'type') continue
      const kind = Object.hasOwn(def.props, k) ? def.props[k] : Object.hasOwn(COMMON, k) ? COMMON[k] : null
      if (!kind) say(at, `a ${String(n.type)} has no ${k}; it has ${[...Object.keys(def.props), ...Object.keys(COMMON)].join(', ')}`)
      else prop(v, kind, `${at}.${k}`, depth)
    }
    for (const k of def.needs ?? []) if (n[k] === undefined) say(at, `a ${String(n.type)} needs ${k}`)
    if (n.type === 'button' && n.text === undefined && n.icon === undefined) say(at, 'a button needs text or an icon')
    if (n.type === 'list' && typeof n.from === 'string' && !hasFill(n.from) && !data.includes(n.from)) say(`${at}.from`, `“${n.from}” isn’t in the page’s data`)
  }
  node(page.body, 'body', 0)
  if (page.on !== undefined) {
    if (!isObj(page.on)) say('on', 'an object of event name to actions')
    else
      for (const [k, v] of Object.entries(page.on)) {
        if (!isPattern(k)) say(`on.${k}`, 'an event’s name, or lights.* for all under it')
        actions(v, `on.${k}`)
      }
  }
  if (JSON.stringify(page).length > PAGE_MAX) say('page', 'over 256 KB')
  return { errors, icons: [...icons] }
}

// --- reactions: what mine does about an event --------------------------------------

export type ReactionStep = { do: string; [prop: string]: unknown }
export type Reaction = { id: string; title: string; on: string; when?: string; do: ReactionStep[] }

/** approve: it acts beyond mine's own data, so the person OKs it first. */
export const STEPS: Record<string, { what: string; needs: string[]; has: string[]; approve?: true }> = {
  run: { what: 'run a mine command, with params', needs: ['command'], has: ['params'], approve: true },
  request: {
    what: 'call one of the person’s connections, like connection_call: { connection, path, method?, query?, body? }, or { connection, tool, args }. Its answer is result',
    needs: ['connection'],
    has: ['path', 'method', 'query', 'body', 'tool', 'args', 'command'],
    approve: true,
  },
  ask: { what: 'say something to the agent, as if the person had', needs: ['text'], has: [], approve: true },
  notify: { what: 'show a notification on this computer', needs: ['title'], has: ['text'] },
  put: { what: 'add or replace a document', needs: ['collection', 'doc'], has: [] },
  patch: { what: 'change some fields of a document', needs: ['collection', 'id', 'fields'], has: [] },
  remove: { what: 'delete a document', needs: ['collection', 'id'], has: [] },
  emit: { what: 'send another event, which widgets and phone pages can hear', needs: ['event'], has: ['data'] },
  open: { what: 'open a page on the phone', needs: ['page'], has: [] },
}

export const needsApproval = (r: Pick<Reaction, 'do'>) => r.do.some((s) => STEPS[s.do]?.approve)

export function checkReaction(raw: unknown): string[] {
  const errors: string[] = []
  if (!isObj(raw)) return ['A reaction is a JSON object.']
  if (!PAGE_NAME.test(String(raw.id ?? ''))) errors.push('id: lowercase-with-dashes, like toggle-lights')
  if (typeof raw.title !== 'string' || !raw.title.trim()) errors.push('title: say what it does, for the person')
  if (!isPattern(raw.on)) errors.push('on: an event’s name like lights.toggle, or lights.*')
  const roots = ['event', 'result']
  const deep = (v: unknown, at: string): void => {
    if (typeof v === 'string') {
      const wrong = checkText(v, roots)
      if (wrong) errors.push(`${at}: ${wrong}`)
    } else if (Array.isArray(v)) v.forEach((x, i) => deep(x, `${at}[${i}]`))
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) deep(x, `${at}.${k}`)
  }
  if (raw.when !== undefined) deep(raw.when, 'when')
  if (!Array.isArray(raw.do) || !raw.do.length || raw.do.length > 20) return [...errors, 'do: a list of 1 to 20 steps']
  raw.do.forEach((s, i) => {
    const at = `do[${i}]`
    const def = isObj(s) && Object.hasOwn(STEPS, String(s.do)) ? STEPS[String(s.do)] : null
    if (!isObj(s) || !def) return errors.push(`${at}: do is one of ${Object.keys(STEPS).join(', ')}`)
    for (const k of def.needs) if (s[k] === undefined) errors.push(`${at}: ${String(s.do)} needs ${k}`)
    for (const k of Object.keys(s)) if (k !== 'do' && !def.needs.includes(k) && !def.has.includes(k)) errors.push(`${at}: ${String(s.do)} has no ${k}; it has ${[...def.needs, ...def.has].join(', ')}`)
    // the thing it acts through is fixed: what the person OKs can't be changed by what an event carries
    for (const k of ['command', 'connection', 'method', 'tool', 'collection', 'event', 'page']) if (hasFill(s[k])) errors.push(`${at}.${k}: can’t be filled in from an event; write it out`)
    if (s.collection !== undefined && !COLLECTION.test(String(s.collection))) errors.push(`${at}.collection: not a collection name`)
    if (s.do === 'emit' && !EVENT_NAME.test(String(s.event))) errors.push(`${at}.event: lowercase words joined with dots`)
    deep(s, at)
  })
  return errors
}

/** A step in plain words, for the card the person approves it on. */
export function describeStep(s: ReactionStep): string {
  const more = (v: unknown) => (v === undefined || (isObj(v) && !Object.keys(v).length) ? '' : ` ${JSON.stringify(v)}`)
  switch (s.do) {
    case 'run':
      return `Run the command ${String(s.command)}${more(s.params)}`
    case 'request':
      return s.tool ? `Call ${String(s.tool)} on ${String(s.connection)}${more(s.args)}` : s.command ? `Run ${String(s.command)}${more(s.args)} through ${String(s.connection)}` : `${String(s.method ?? 'GET')} ${String(s.path ?? '')} on ${String(s.connection)}${more(s.query)}${more(s.body)}`
    case 'ask':
      return `Tell the agent: ${String(s.text)}`
    case 'notify':
      return `Show a notification: ${String(s.title)}`
    case 'put':
      return `Add to ${String(s.collection)}`
    case 'patch':
      return `Change ${String(s.id)} in ${String(s.collection)}`
    case 'remove':
      return `Delete ${String(s.id)} from ${String(s.collection)}`
    case 'emit':
      return `Send the event ${String(s.event)}`
    case 'open':
      return `Open ${String(s.page)} on the phone`
  }
  return s.do
}

// --- what the window shows ------------------------------------------------------------

export type Phone = { id: string; name: string; model: string; pairedAt: number; lastSeen: number; connected: boolean }
/** Something the person shared from their phone, waiting for them to say what to do with it. */
export type PhoneFile = { id: string; from: string; file: Attachment }
export type ReactionInfo = Reaction & { needsOk: boolean; steps: string[]; lastRun?: number; lastError?: string }
export type MobileState = {
  /** Whether phones on this network can find this computer. */
  on: boolean
  name: string
  /** Where to connect by hand: 192.168.1.20:47610. */
  addresses: string[]
  error?: string
  /** A phone asking to connect. Only the person's click lets it in. */
  asking: { id: string; name: string; model: string; code: string } | null
  phones: Phone[]
  files: PhoneFile[]
  pages: { name: string; title: string; icon?: string; error?: string }[]
  reactions: ReactionInfo[]
  recent: BusEvent[]
}

const listOf = (o: Record<string, { what: string; props: Props; needs?: string[] }>) =>
  Object.entries(o)
    .map(([k, d]) => {
      const props = Object.entries(d.props).map(([p, kind]) => `${p}${d.needs?.includes(p) ? '*' : ''}${Array.isArray(kind) ? `(${kind.join('|')})` : ''}`)
      return `- ${k}: ${d.what}.${props.length ? ` ${props.join(', ')}` : ''}`
    })
    .join('\n')

export const MOBILE_GUIDE = `A phone page is a native screen in the mine app on the person's Android phone. You describe it as JSON; mine checks it and sends it over the local network, and it shows at once: no build, no install, no loading. It's data, not code, so it needs no approval. Saving a page again under the same name changes it in place, keeping what the person had typed.

A page: { title, icon?, data?: ["todos"], state?: { count: 0 }, center?: true, scroll?: false, full?: true, awake?: true, on?: { "lights.changed": [actions] }, body: node }
- data: collections it reads or changes. They stay in step with mine both ways, and are kept on the phone so the page opens full.
- state: the page's own values, with what they start as. Gone when the app closes; keep lasting things in data.
- center: put the content in the middle of the screen. Pages scroll by default; scroll: false makes the body fill the screen exactly, so grow shares out the height (a remote control, a big pad of buttons). awake keeps the screen on.
- full: the page has the whole screen, edge to edge: no title, no margins, no status bar. Its body’s fill covers everything. Give it its own way out (a back action); the phone’s back gesture works too.

Nodes, each { "type": …, …props } (* is required):
${listOf(NODES)}
Every node also takes: if (shows only when it's true), grow (share of the space left in a row or column), width and height (dp, or "fill"), pad, color.
Motion, on every node: scale, scaleX, scaleY (1 is its own size), moveX, moveY (dp), turn (degrees) and opacity (0 to 1), each a number or a {{ }}. They change how it's drawn, never the layout, so they're cheap enough to change every frame. Move things with clock, the seconds since the page opened: "scale": "{{ 1 + 0.1 * sin(clock * 3) }}". To play something once when it happens, keep the moment in state ({ "do": "set", "key": "at", "value": "{{ clock }}" }) and fade from it: "opacity": "{{ max(0, 1 - (clock - state.at) * 4) }}". Read clock only in these props where you can; anywhere else it redraws that part every frame.
Touch, on column, row and card: press runs as the finger lands, tap when it lifts, and lit is the fill while it's held. Use press for what has to feel instant.
Colours: ${Object.keys(COLORS).join(', ')}, or #rrggbb. Prefer the names: they follow mine's theme in light and dark. Icons are Lucide names ("lightbulb", "play").

Actions, in tap, hold, change, submit and on. Each { "do": …, …props }, run in order, and each takes if:
${listOf(ACTIONS)}

Values: any text can hold {{ }}: {{ state.count + 1 }}, {{ count(where(data.todos, 'done', false)) }} left, {{ item.done ? 'Done' : 'To do' }}. On its own it keeps its type (a number stays a number). It reads state, data.<collection> (an array; data['my-list'] if its name has a dash), item and index in a list, clock, value in change (the new value), and event.data in on. There's + - * / % == != < > && || ! ? : and count, sum(list, 'field'), avg, min, max, where(list, 'field', value), first, last, round, floor, ceil, abs, fixed(n, places), upper, lower, text, number, join(list, ', ', 'field'), contains, date(time), time(time), sin, cos (radians), pow(n, power), noise(n) (0 to 1, looks random, always the same for the same n).

Events join the phone and the computer. emit on a page sends one; mine hands it to everything listening: reactions (save_reaction: run a command, call a service, tell the agent, change data), widgets (mine.events.on, with "events" in widget.json) and other phones' pages. Going the other way, emit_event, a reaction's emit, a command's or a widget's mine.events.emit reach the page that's open, in its on. When a reaction finishes, the page that set it off gets "<event>.done" with event.data.ok, event.data.result and event.data.error, so it can say how it went. Make names up as you need them: lowercase words joined with dots. If the phone isn't connected an event waits a few seconds, then the person is told it didn't go; keep: true makes it wait as long as it takes.

A button in the middle that does something on the computer:
save_mobile_page { "name": "lights", "title": "Lights", "icon": "lightbulb", "center": true, "body": { "type": "button", "icon": "lightbulb", "text": "Lights", "size": "huge", "shape": "circle", "look": "accent", "tap": [{ "do": "buzz" }, { "do": "emit", "event": "lights.toggle" }] } }
save_reaction { "id": "toggle-lights", "title": "Toggle the lights", "on": "lights.toggle", "do": [{ "do": "run", "command": "toggle-lights" }] }

Five buttons from a list: { "type": "list", "from": ["One","Two","Three","Four","Five"], "item": { "type": "button", "text": "{{ item }}", "width": "fill", "tap": [{ "do": "emit", "event": "pad.pressed", "data": { "button": "{{ index + 1 }}" } }] } }

Design for a thumb: few things on a page, big targets, the main action in the middle or at the bottom. Calm, like the rest of mine: one accent at most. Don't repeat the title in the body; the app shows it at the top.`
