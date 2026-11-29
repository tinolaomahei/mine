import { useEffect, useRef, type RefObject } from 'react'
import { APPS_PROTOCOL, appStyles } from '@shared/mcp-apps'
import type { Theme } from '@shared/theme'
import type { WidgetInfo, WidgetMock, WidgetPlace } from '@shared/widgets'

// mine as an MCP Apps host: the View in the iframe speaks JSON-RPC over
// postMessage, and mine answers. It gets mine's theme as the standard style
// variables, its tool's input and result once it's ready, and its own calls
// (tools, links, a message to the agent) go through mine. Tool calls go to
// main, which checks the widget is approved and asks the person before
// anything that might change something. In a preview it runs on the widget's
// sample result and nothing leaves.

type Rpc = { jsonrpc?: string; id?: number | string; method?: string; params?: Record<string, any>; result?: unknown; error?: unknown }

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)')

export function useMcpAppHost({
  frame,
  widget,
  place,
  sample,
  mock,
  screen,
  reload,
  ask,
  note,
  setHeight,
  setError,
}: {
  frame: RefObject<HTMLIFrameElement | null>
  widget: WidgetInfo | undefined
  place: WidgetPlace
  sample: boolean
  mock: WidgetMock | null
  screen: string | null
  /** Changes whenever the iframe loads afresh. */
  reload: string
  ask: (text: string) => void
  note: RefObject<((text: string) => void) | undefined>
  setHeight: (h: number) => void
  setError: (e: string | null) => void
}) {
  const askRef = useRef(ask)
  askRef.current = ask
  const widgetRef = useRef(widget)
  widgetRef.current = widget
  // whether the View in the frame has finished its handshake; it starts again with each ui/initialize
  const ready = useRef(false)
  const app = widget?.approved ? widget.app : undefined
  // the widget list is read afresh often; only a real change to the app matters here
  const appKey = app ? JSON.stringify(app) : ''
  const fill = place !== 'conversation'

  useEffect(() => {
    const widget = widgetRef.current
    const app = widget?.approved ? widget.app : undefined
    if (!widget || !app || (sample && !mock)) return
    let theme: Theme | null = null
    let live = true
    const themeLoaded = window.mine.theme.get().then((s) => (theme = s.theme))

    const post = (m: object) => frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...m }, '*')
    const notify = (method: string, params: object) => post({ method, params })
    const mode = () => (darkQuery().matches ? 'dark' : 'light')
    const size = () => {
      const r = frame.current?.getBoundingClientRect()
      const width = Math.round(r?.width ?? 0)
      return fill ? { width, height: Math.round(r?.height ?? 0) } : { width, maxHeight: 640 }
    }
    const looks = () => (theme ? { theme: mode(), styles: appStyles(theme, mode()) } : { theme: mode() })
    const context = () => ({
      ...looks(),
      displayMode: 'inline',
      availableDisplayModes: ['inline'],
      containerDimensions: size(),
      locale: navigator.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      userAgent: 'mine',
      platform: 'desktop',
      deviceCapabilities: { touch: false, hover: true },
    })

    const callTool = async (tool: string | null, args?: Record<string, unknown>) => {
      const r = await window.mine.connections.appCall(widget.id, screen, tool, args)
      if (!r.ok) throw new Error(r.error)
      return r.value
    }

    // the tool's own input and result, once the View says it's ready
    const deliver = async () => {
      notify('ui/notifications/tool-input', { arguments: app.args })
      let result: unknown
      if (sample) result = mock?.toolResult ?? { content: [{ type: 'text', text: 'This preview has no sample result.' }] }
      else
        try {
          result = await callTool(null)
          setError(null)
        } catch (err) {
          const message = (err as Error).message
          setError(message)
          result = { content: [{ type: 'text', text: message }], isError: true }
        }
      if (live) notify('ui/notifications/tool-result', result as object)
    }

    const answer = async (m: Rpc): Promise<unknown> => {
      const p = m.params ?? {}
      switch (m.method) {
        case 'ui/initialize':
        case 'initialize':
          ready.current = false
          await themeLoaded.catch(() => null)
          return {
            protocolVersion: APPS_PROTOCOL,
            hostInfo: { name: 'mine', version: '0.1.0' },
            hostCapabilities: { openLinks: {}, serverTools: {}, logging: {} },
            hostContext: context(),
          }
        case 'ping':
          return {}
        case 'tools/call':
          if (sample) {
            note.current?.(`In a preview, “${String(p.name)}” doesn’t run.`)
            throw new Error('In a preview, tools don’t run.')
          }
          return callTool(String(p.name ?? ''), p.arguments && typeof p.arguments === 'object' ? p.arguments : {})
        case 'ui/open-link': {
          if (sample) {
            note.current?.('In a preview, links don’t open.')
            return { isError: true }
          }
          // to the app's own site, or the person's own services like any widget
          return (await window.mine.connections.appOpen(widget.id, String(p.url ?? ''))) ? {} : { isError: true }
        }
        case 'ui/message': {
          const text = (Array.isArray(p.content) ? p.content : [])
            .filter((c: any) => c?.type === 'text')
            .map((c: any) => String(c.text))
            .join('\n')
            .trim()
          if (sample) {
            note.current?.('In a preview, nothing goes to the agent.')
            return { isError: true }
          }
          if (text) askRef.current(text)
          return {}
        }
        case 'ui/request-display-mode':
          return { mode: 'inline' }
        case 'ui/update-model-context':
          return {}
      }
      throw Object.assign(new Error(`mine doesn’t offer ${m.method}.`), { code: -32601 })
    }

    const onMessage = async (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return
      const m = e.data as Rpc
      if (!m || m.jsonrpc !== '2.0' || !m.method) return
      if (m.id === undefined) {
        // notifications
        if (m.method === 'ui/notifications/initialized') {
          ready.current = true
          void deliver()
        } else if (m.method === 'ui/notifications/size-changed') {
          if (!fill && typeof m.params?.height === 'number') setHeight(Math.min(640, Math.max(32, Math.ceil(m.params.height))))
        } else if (m.method === 'notifications/message' && ['error', 'critical', 'alert', 'emergency'].includes(String(m.params?.level))) {
          console.warn(`[${widget.title}]`, m.params?.data)
        }
        return
      }
      try {
        post({ id: m.id, result: await answer(m) })
      } catch (err) {
        post({ id: m.id, error: { code: (err as { code?: number }).code ?? -32000, message: (err as Error).message } })
      }
    }
    window.addEventListener('message', onMessage)

    // mine's look and the box it sits in, as they change
    const changed = (patch: object) => ready.current && notify('ui/notifications/host-context-changed', patch)
    const offTheme = window.mine.theme.onChange((s) => {
      theme = s.theme
      changed(looks())
    })
    const media = darkQuery()
    const onMode = () => changed(looks())
    media.addEventListener('change', onMode)
    const resize = new ResizeObserver(() => changed({ containerDimensions: size() }))
    if (frame.current) resize.observe(frame.current)

    return () => {
      live = false
      window.removeEventListener('message', onMessage)
      offTheme()
      media.removeEventListener('change', onMode)
      resize.disconnect()
    }
  }, [appKey, sample, mock, screen, reload, fill, frame, note, setHeight, setError])
}
