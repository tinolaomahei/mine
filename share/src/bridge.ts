// A shared widget's window.mine, and the page that answers it. Both are
// written here as plain functions so the tests can run them, and sent to
// browsers as their source text (see FRAME_JS and VIEW_JS below), which is
// why each is self-contained and names nothing outside itself.
//
// A widget asks its page (the /s/<id> viewer) over postMessage, as it asks
// mine. The answers come from the frozen collections, filtered with `where`
// exactly as desktop/src/main/data-store.ts does. Anything that would change
// something fails.

export const READ_ONLY = 'This is a shared copy, so it can’t change.'

type Call = (method: string, ...args: unknown[]) => Promise<unknown>
type Doc = Record<string, unknown>

/** window.mine inside a shared widget. */
export function makeMine(call: Call, props: Record<string, unknown>) {
  const refuse = () => Promise.reject(new Error('This is a shared copy, so it can’t change.'))
  return {
    props,
    place: 'share',
    preview: false,
    data: {
      list: (c: string, where?: Record<string, unknown>) => call('data.list', c, where),
      get: (c: string, id: string) => call('data.get', c, id),
      put: refuse,
      patch: refuse,
      remove: refuse,
      file: refuse,
      // nothing changes here, so a watcher runs once, to draw, and never again
      watch(_c: string, fn: () => void) {
        let live = true
        setTimeout(() => {
          if (!live) return
          live = false
          try {
            fn()
          } catch (err) {
            console.error(err)
          }
        }, 0)
        return () => {
          live = false
        }
      },
    },
    run: refuse,
    ask: refuse,
    // nothing happens in a shared copy, so there's nothing to hear
    events: { emit: refuse, on: () => () => {} },
    open: (url: string) => call('open', String(url)),
  }
}

type FrameGlobals = {
  parent: { postMessage(m: unknown, to: string): void }
  location: { hash: string }
  document: { documentElement: { dataset: Record<string, string> } }
  addEventListener(type: string, fn: (e: { source: unknown; data: unknown }) => void): void
  mine: unknown
}

/** The script a shared widget's page loads first: it sets up window.mine. */
export function frameMain(make: typeof makeMine) {
  const g = globalThis as unknown as FrameGlobals
  let n = 0
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const call: Call = (method, ...args) =>
    new Promise((resolve, reject) => {
      const id = ++n
      pending.set(id, { resolve, reject })
      g.parent.postMessage({ mine: 1, id, method, args }, '*')
    })
  let hash: { p?: unknown } = {}
  try {
    hash = JSON.parse(decodeURIComponent(g.location.hash.slice(1)) || '{}') || {}
  } catch {}
  const props = hash.p && typeof hash.p === 'object' ? (hash.p as Record<string, unknown>) : {}
  g.document.documentElement.dataset.place = 'share'
  g.addEventListener('message', (e) => {
    if (e.source !== g.parent) return
    const m = e.data as { mine?: number; id?: number; ok?: boolean; value?: unknown; error?: string } | null
    if (!m || !m.mine || !m.id) return
    const p = pending.get(m.id)
    pending.delete(m.id)
    if (p) m.ok ? p.resolve(m.value) : p.reject(new Error(m.error))
  })
  g.mine = make(call, props)
}

/** What the viewer knows about one widget on the screen. */
export type Asker = {
  /** The collections it declared, each frozen. */
  data: string[]
  /** Where its frame finds /_files/…: /w/<id>/<widget>. */
  base: string
  load: (collection: string) => Promise<unknown>
  open: (url: string) => boolean
}

/** The viewer's answer to a widget's call, from the frozen data alone. */
export function makeAnswer() {
  const isObj = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v)
  const matches = (doc: Doc, where: unknown) => !isObj(where) || Object.entries(where).every(([k, v]) => JSON.stringify(doc[k]) === JSON.stringify(v))
  const docsOf = (raw: unknown): Doc[] => (Array.isArray(raw) ? raw.filter(isObj) : isObj(raw) && isObj(raw.docs) ? Object.values(raw.docs).filter(isObj) : [])
  const rewrite = (v: unknown, base: string): unknown => {
    if (typeof v === 'string') return v.startsWith('/_files/') ? base + v : v
    if (Array.isArray(v)) return v.map((x) => rewrite(x, base))
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rewrite(x, base)]))
    return v
  }
  const readable = async (w: Asker, c: unknown) => {
    if (typeof c !== 'string' || !w.data.includes(c)) throw new Error(`This widget can’t read “${String(c)}”.`)
    return docsOf(await w.load(c))
  }
  return async (w: Asker, method: string, args: unknown[]): Promise<unknown> => {
    const [a, b] = args
    if (method === 'data.list') return (await readable(w, a)).filter((d) => matches(d, b)).map((d) => rewrite(d, w.base))
    if (method === 'data.get') {
      const d = (await readable(w, a)).find((x) => String(x.id) === String(b))
      return d ? rewrite(d, w.base) : null
    }
    if (method === 'open') return typeof a === 'string' && /^https:\/\//i.test(a) ? w.open(a) : false
    if (['data.put', 'data.patch', 'data.remove', 'data.file', 'run', 'ask'].includes(method)) throw new Error('This is a shared copy, so it can’t change.')
    throw new Error(`mine.${method}() isn’t something a shared copy can do.`)
  }
}

type ViewWidget = { title: string; data: Record<string, string>; placeholder?: boolean }
type ViewItem = { id: string; widget: string; x: number; y: number; w: number; h: number; props: Record<string, unknown> }
export type ViewInfo = { id: string; view: string; items: ViewItem[]; widgets: Record<string, ViewWidget> }

type El = {
  className: string
  textContent: string
  style: { gridColumn: string; gridRow: string; setProperty(k: string, v: string): void }
  title: string
  src: string
  contentWindow: unknown
  setAttribute(k: string, v: string): void
  append(...n: El[]): void
}
type ViewGlobals = {
  document: { getElementById(id: string): (El & { textContent: string }) | null; createElement(t: string): El }
  addEventListener(type: string, fn: (e: { source: { postMessage(m: unknown, to: string): void } | null; data: unknown }) => void): void
  fetch: typeof fetch
  open(url: string, target: string, features: string): unknown
}

/** The viewer's own script: lays out the screen and answers its widgets. */
export function viewMain(answer: ReturnType<typeof makeAnswer>) {
  const g = globalThis as unknown as ViewGlobals
  const info = JSON.parse(g.document.getElementById('share')!.textContent) as ViewInfo
  const grid = g.document.getElementById('grid')!
  const loads = new Map<string, Promise<unknown>>()
  const load = (hex: string) => {
    if (!loads.has(hex)) loads.set(hex, g.fetch(`/s/${info.id}/data/${hex}`).then((r) => (r.ok ? r.json() : [])))
    return loads.get(hex)!
  }
  const frames = new Map<unknown, Asker>()
  for (const it of info.items) {
    const w = info.widgets[it.widget]
    const card = g.document.createElement('div')
    card.className = 'card'
    card.style.gridColumn = `${it.x + 1} / span ${it.w}`
    card.style.gridRow = `${it.y + 1} / span ${it.h}`
    card.style.setProperty('--h', String(it.h))
    if (!w || w.placeholder) {
      const p = g.document.createElement('div')
      p.className = 'placeholder'
      const t = g.document.createElement('b')
      t.textContent = w ? w.title : it.widget
      const s = g.document.createElement('span')
      s.textContent = 'This widget only shows in mine.'
      p.append(t, s)
      card.append(p)
      grid.append(card)
      continue
    }
    const f = g.document.createElement('iframe')
    f.setAttribute('sandbox', 'allow-scripts')
    f.setAttribute('referrerpolicy', 'no-referrer')
    f.title = w.title
    f.src = `${info.view}/w/${info.id}/${it.widget}/#${encodeURIComponent(JSON.stringify({ p: it.props, place: 'share' }))}`
    card.append(f)
    grid.append(card)
    frames.set(f.contentWindow, {
      data: Object.keys(w.data),
      base: `/w/${info.id}/${it.widget}`,
      load: (c) => load(w.data[c]),
      open: (url) => {
        g.open(url, '_blank', 'noopener,noreferrer')
        return true
      },
    })
  }
  g.addEventListener('message', (e) => {
    const w = frames.get(e.source)
    const m = e.data as { mine?: number; id?: number; method?: unknown; args?: unknown } | null
    if (!w || !e.source || !m || !m.mine || !m.id || typeof m.method !== 'string') return
    const reply = e.source
    answer(w, m.method, Array.isArray(m.args) ? m.args : []).then(
      (value) => reply.postMessage({ mine: 1, id: m.id, ok: true, value }, '*'),
      (err: Error) => reply.postMessage({ mine: 1, id: m.id, ok: false, error: String((err && err.message) || err) }, '*'),
    )
  })
}

export const FRAME_JS = `(${frameMain.toString()})(${makeMine.toString()})\n`
export const VIEW_JS = `(${viewMain.toString()})((${makeAnswer.toString()})())\n`
