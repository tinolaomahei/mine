import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, LayoutDashboard, RotateCw, ShieldQuestion, Wrench } from 'lucide-react'
import type { WidgetMock, WidgetPlace } from '@shared/widgets'
import { eventFits } from '@shared/bus'
import { useAbilities } from '@/lib/abilities'
import { useMcpAppHost } from '@/lib/mcpAppHost'
import { mockStore } from '@/lib/mockStore'
import { cameraFeed, micFeed } from '@/lib/camera'
import { cn } from '@/lib/utils'
import { Approval } from './Approval'

// A live widget, sandboxed and offline, talking to mine only through its
// bridge. In the conversation it sizes itself to its content; on a screen or in
// a preview it fills the box it's given. Previews run on the widget's sample
// data, in memory, so trying one never touches the person's real data.

type Message = {
  mine?: number
  id?: number
  method?: string
  args?: unknown[]
  event?: string
  height?: number
  message?: string
}

export function WidgetFrame({
  id,
  props,
  place = 'conversation',
  sample = false,
  reloadKey = 0,
  onNote,
  className,
}: {
  id: string
  props?: Record<string, unknown>
  place?: WidgetPlace
  /** Run on the widget's sample data instead of the real store. */
  sample?: boolean
  /** Change it to reload the widget. */
  reloadKey?: number
  /** Something to tell the person, e.g. that a preview can't run commands. */
  onNote?: (text: string) => void
  className?: string
}) {
  const { widgets, run, ask, addToScreen, screen, widgetError, fixWidget, chatHidden, hideInChat } = useAbilities()
  // older conversations refer to the person's widgets by folder name
  const w = widgets.find((x) => x.id === id) ?? widgets.find((x) => x.name === id && x.source === 'yours')
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(96)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [mock, setMock] = useState<WidgetMock | null>(sample ? null : {})
  const noteRef = useRef(onNote)
  noteRef.current = onNote
  const fill = place !== 'conversation'

  // a changed widget needs approving again and then loads fresh, so an error from the old one no longer applies
  useEffect(() => setError(null), [w?.id, w?.approved, reloadKey])
  // tell the app, so the error can be handed to the agent (only the person's own widgets, never a preview's)
  const reports = !sample && w?.source === 'yours'
  useEffect(() => {
    if (!reports || !w) return
    widgetError(w.id, error)
    return () => widgetError(w.id, null)
  }, [reports, w?.id, error, widgetError])

  // previews: fetch the sample data once; each preview gets its own copy
  useEffect(() => {
    if (!sample || !w) return
    let live = true
    void window.mine.widgets.mock(w.id).then((m) => live && setMock(m))
    return () => {
      live = false
    }
  }, [sample, w?.id])
  const store = useMemo(() => (sample && mock ? mockStore(mock.data) : null), [sample, mock, nonce, reloadKey])

  const post = (m: unknown) => ref.current?.contentWindow?.postMessage(m, '*')

  useEffect(() => {
    // an MCP App speaks its own protocol (useMcpAppHost, below)
    if (!w?.approved || w.app || (sample && !store)) return
    const allowed = new Set(w.data)
    // the camera feeds this widget has open, so they all stop when it goes
    const feeds = new Set<() => void>()
    let live = true
    const onMessage = async (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return
      const m = e.data as Message
      if (!m?.mine) return
      if (m.event === 'height') return fill ? undefined : setHeight(Math.min(640, Math.max(32, Number(m.height) || 0)))
      if (m.event === 'error') return setError(String(m.message))
      if (!m.id || !m.method) return
      const args = m.args ?? []
      const reply = (ok: boolean, value?: unknown, err?: string) => post({ mine: 1, id: m.id, ok, value, error: err })
      try {
        if (m.method.startsWith('data.')) {
          const op = m.method.slice(5) as 'list' | 'get' | 'put' | 'patch' | 'remove' | 'file'
          const c = String(args[0])
          if (!allowed.has(c)) throw new Error(`This widget didn’t ask for the “${c}” data, so it can’t use it.`)
          if (op === 'file') {
            // kept on disk for the collection; a preview keeps nothing and hands back a data: URL to show
            const raw = args[1]
            const blob = raw instanceof Blob ? raw : raw instanceof ArrayBuffer || ArrayBuffer.isView(raw) ? new Blob([raw as ArrayBuffer]) : null
            if (store) {
              const src = blob ? await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(blob) }) : String(raw ?? '')
              return reply(true, { src, type: blob?.type ?? '', bytes: blob?.size ?? src.length })
            }
            return reply(true, await window.mine.data.call('file', [c, blob ? new Uint8Array(await blob.arrayBuffer()) : raw], screen))
          }
          if (store) {
            const r = store(op, args)
            reply(true, r.value)
            // tell it, the way the real store's watcher would
            if (r.changed) setTimeout(() => post({ mine: 1, event: 'data', collection: r.changed }), 0)
          } else reply(true, await window.mine.data.call(op, args, screen))
        } else if (m.method === 'run') {
          if (sample) {
            noteRef.current?.(`In a preview, “${String(args[0])}” doesn’t run.`)
            return reply(true, { say: 'Preview: nothing ran.' })
          }
          const r = await run(String(args[0]), (args[1] ?? {}) as Record<string, string>)
          if (r.error) throw new Error(r.error)
          reply(true, { say: r.say, view: r.view })
        } else if (m.method === 'events.emit') {
          const name = String(args[0] ?? '')
          if (!w.events?.some((p) => eventFits(p, name))) throw new Error(`This widget didn’t ask for the “${name}” event, so it can’t send it.`)
          if (sample) {
            noteRef.current?.(`In a preview, the event “${name}” isn’t sent.`)
            return reply(true, false)
          }
          const r = await window.mine.bus.emit(name, args[1], w.id)
          if (!r.ok) throw new Error(r.error)
          reply(true, true)
        } else if (m.method === 'open') {
          if (sample) {
            noteRef.current?.('In a preview, links don’t open.')
            return reply(true, false)
          }
          reply(true, await window.mine.connections.open(String(args[0] ?? '')))
        } else if (m.method === 'camera.open') {
          // a preview never gets here: its stream is a sample picture, made in the widget
          if (!w.camera || sample) throw new Error('This widget didn’t ask for the camera, so it can’t use it.')
          const feed = await cameraFeed(args[0])
          if (!live) return feed.stop()
          feeds.add(feed.stop)
          try {
            // the frames go to the widget over their own port; mine keeps the camera, to turn it off
            ref.current?.contentWindow?.postMessage({ mine: 1, id: m.id, ok: true, value: feed.port }, '*', [feed.port])
          } catch (err) {
            feed.stop()
            throw err
          }
        } else if (m.method === 'microphone.open') {
          // a preview never gets here: its stream is silence, made in the widget
          if (!w.microphone || sample) throw new Error('This widget didn’t ask for the microphone, so it can’t use it.')
          const feed = await micFeed(args[0])
          if (!live) return feed.stop()
          feeds.add(feed.stop)
          try {
            ref.current?.contentWindow?.postMessage({ mine: 1, id: m.id, ok: true, value: feed.port }, '*', [feed.port])
          } catch (err) {
            feed.stop()
            throw err
          }
        } else if (m.method === 'folders.list') {
          if (!w.folders?.length) throw new Error('This widget didn’t ask for any folders, so it can’t see any.')
          const index = Number(args[0]) || 0
          const path = String(args[1] ?? '')
          if (sample) {
            // a preview lists its sample entries, and never the real folders
            const all = mock?.folders?.[index] ?? []
            const parent = (p: string) => p.split('/').slice(0, -1).join('/')
            return reply(true, all.filter((e) => parent(String(e.path ?? e.name)) === path.split('/').filter(Boolean).join('/')))
          }
          reply(true, await window.mine.widgets.folder(w.id, index, path))
        } else if (m.method === 'ask') {
          if (sample) {
            noteRef.current?.('In a preview, nothing goes to the agent.')
            return reply(true, false)
          }
          ask(String(args[0] ?? ''))
          reply(true, true)
        } else throw new Error(`Unknown call ${m.method}`)
      } catch (err) {
        reply(false, undefined, (err as Error).message)
      }
    }
    window.addEventListener('message', onMessage)
    const offData = sample ? () => {} : window.mine.data.onChange((c) => allowed.has(c) && post({ mine: 1, event: 'data', collection: c }))
    const offTheme = window.mine.theme.onChange(() => post({ mine: 1, event: 'theme' }))
    const offBus = sample || !w.events?.length ? () => {} : window.mine.bus.onEvent((ev) => w.events!.some((p) => eventFits(p, ev.name)) && post({ mine: 1, event: 'bus', sent: ev }))
    return () => {
      live = false
      for (const stop of feeds) stop()
      window.removeEventListener('message', onMessage)
      offData()
      offTheme()
      offBus()
    }
  }, [w, run, ask, sample, store, mock, fill, screen])

  useMcpAppHost({ frame: ref, widget: w, place, sample, mock, screen, reload: `${nonce}.${reloadKey}`, ask, note: noteRef, setHeight, setError })

  if (!w) return <p className="p-3 text-sm text-muted-foreground">There’s no widget called {id} any more.</p>
  // a way to hand an error to the agent, beside the error itself
  const fix = (problem: string) =>
    !sample &&
    w.source === 'yours' && (
      <button
        type="button"
        onClick={() => fixWidget(w.id, problem)}
        className="ml-2 inline-flex items-center gap-1 rounded-full border border-rule px-2 py-0.5 font-sans text-[11px] text-ink hover:bg-paper-2"
      >
        <Wrench className="size-3" aria-hidden="true" />
        Ask the agent to fix it
      </button>
    )

  if (w.error)
    return (
      <p className="p-3 font-mono text-[11.5px] text-signal">
        Widget {w.title} is broken: {w.error}
        {fix(w.error)}
      </p>
    )
  if (!w.approved)
    // on a screen the ask is a panel around the tile (ApprovalPanel, in ScreenGrid); the tile just holds its place
    return place === 'screen' ? (
      <div className="grid h-full place-items-center p-2 text-center text-neutral">
        <span className="flex min-w-0 flex-col items-center gap-1">
          <ShieldQuestion className="size-4 text-bloom-deep/70" aria-hidden="true" />
          <span className="max-w-full truncate font-mono text-[10.5px] uppercase">{w.title}</span>
        </span>
      </div>
    ) : fill ? (
      <div className="scroll-soft h-full overflow-auto p-3">
        <Approval item="widget" name={w.name} />
      </div>
    ) : (
      <Approval item="widget" name={w.name} />
    )
  if (sample && !mock) return <div className={cn('h-full', className)} aria-busy="true" />

  const hash = encodeURIComponent(
    JSON.stringify({
      p: { ...(sample ? mock?.props : {}), ...props },
      place,
      preview: sample,
    }),
  )
  const iframe = (
    <iframe
      key={`${nonce}.${reloadKey}`}
      ref={ref}
      title={w.title}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      src={`mine-widget://${w.id}${sample ? '.preview' : ''}/index.html#${hash}`}
      style={fill ? undefined : { height }}
      className={cn('block w-full border-0', fill && 'h-full')}
    />
  )

  if (fill)
    return (
      <div className={cn('relative h-full', className)}>
        {iframe}
        {error && (
          <p className="absolute inset-x-0 bottom-0 border-t border-rule/70 bg-surface px-3 py-1.5 font-mono text-[11px] text-signal">
            {error}
            {fix(error)}
          </p>
        )}
      </div>
    )

  // folded away: just its name, and a way to open it out again
  if (chatHidden.has(w.id))
    return (
      <button
        type="button"
        onClick={() => hideInChat(w.id, false)}
        aria-label={`Show ${w.title}`}
        title={`Show ${w.title}`}
        className={cn('inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface px-3 py-1 font-sans text-[12px] text-neutral hover:bg-paper-2 hover:text-ink', className)}
      >
        <Eye className="size-3.5" aria-hidden="true" />
        {w.title}
      </button>
    )

  return (
    <figure className={cn('group/widget relative overflow-hidden rounded-xl border border-rule bg-surface', className)} aria-label={w.title}>
      <div className="absolute top-1.5 right-1.5 z-10 flex gap-0.5 rounded-full bg-surface opacity-0 transition-opacity group-hover/widget:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={() => hideInChat(w.id, true)}
          aria-label={`Hide ${w.title}`}
          title="Hide"
          className="grid size-7 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
        >
          <EyeOff className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => addToScreen(w.id, props)}
          aria-label={`Add ${w.title} to a screen`}
          title="Add to a screen"
          className="grid size-7 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
        >
          <LayoutDashboard className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setError(null)
            setNonce((n) => n + 1)
          }}
          aria-label={`Reload ${w.title}`}
          title={`Reload ${w.title}`}
          className="grid size-7 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
        >
          <RotateCw className="size-3.5" />
        </button>
      </div>
      {iframe}
      {error && (
        <p className="border-t border-rule/70 px-3.5 py-2 font-mono text-[11px] text-signal">
          {error}
          {fix(error)}
        </p>
      )}
    </figure>
  )
}
