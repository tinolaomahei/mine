import { useState } from 'react'
import { ShieldQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAbilities } from '@/lib/abilities'
import { siteHosts } from '@shared/mcp-apps'
import type { WidgetInfo } from '@shared/widgets'
import { confirmFirst } from './ConfirmDialog'

const appHost = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

// what a widget can reach, said plainly, for the person deciding
const reach = (widget: WidgetInfo) =>
  `${sandbox(widget)}${widget.camera ? ' It can see your camera’s live video while it shows.' : ''}${widget.microphone ? ' It can hear your microphone while it shows.' : ''}${
    widget.folders?.length ? ` It can see and play the videos, pictures and sound in ${widget.folders.join(', ')}, and the folders inside, but not change them.` : ''
  }${widget.events?.length ? ` It can send and hear these events, which your reactions and phone pages may act on: ${widget.events.join(', ')}.` : ''}`
const sandbox = (widget: WidgetInfo) =>
  widget.app
    ? `An app from ${appHost(widget.app.server)}. It shows what its ${widget.app.tool} tool answers through your connection there, and anything it asks for that might change something in your account asks you first. ${
        siteHosts(widget.app.sites).length
          ? `It runs in a sandbox that can reach ${siteHosts(widget.app.sites).join(', ')} and nowhere else. Approving it lets it load from there.`
          : 'It runs in a sandbox with no internet.'
      }`
    : widget.data.length
      ? `It runs in a sandbox with no internet. It can read and change your ${widget.data.join(', ')} data.`
      : 'It runs in a sandbox with no internet and no access to your data.'

// Approving and deleting, shared by the card and the panel around a screen tile
function useDecide(item: 'command' | 'widget', name: string) {
  const { widgets } = useAbilities()
  const [busy, setBusy] = useState(false)
  const widget = item === 'widget' ? widgets.find((w) => w.name === name) : undefined
  const what = widget?.title && widget.title !== name ? widget.title : name

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }
  const approve = () => act(() => (item === 'command' ? window.mine.commands.approve(name) : window.mine.widgets.approve(name)))
  const remove = async () => {
    const sure = await confirmFirst({
      title: `Delete ${what}?`,
      body: `Its files come off this computer. You’d need your agent to make the ${item} again.`,
      yes: 'Delete',
    })
    if (!sure) return
    await act(() => (item === 'command' ? window.mine.commands.remove(name) : window.mine.widgets.remove(name)))
    if (item === 'widget') void window.mine.collections.forget({ kind: 'widget', id: name })
  }
  return { busy, what, approve, remove }
}

/**
 * A widget waiting on a screen: a panel behind its tile, wider than the tile
 * when the tile is small, with the ask, what it can reach and the buttons
 * below the tile. The tile sits in the panel's window, so nothing about the
 * approval has to fit inside the widget. It reaches only 8px above and beside
 * the tile, inside the screen's padding, so a widget in the top row keeps it.
 */
export function ApprovalPanel({ widget, width, height, side }: { widget: WidgetInfo; width: number; height: number; side: 'left' | 'right' }) {
  const { busy, what, approve, remove } = useDecide('widget', widget.name)
  return (
    <section
      aria-label={`Approve the widget ${what}`}
      className="absolute -top-2 rounded-2xl border border-bloom-deep/35 bg-surface shadow-[0_18px_40px_-22px_rgb(0_0_0/0.4)]"
      // the accent's wash over the surface: a frame that reads apart from the widget, and stays opaque even if a theme's wash isn't
      style={{ width: Math.max(width + 16, 304), [side]: -8, backgroundImage: 'linear-gradient(var(--bloom-wash), var(--bloom-wash))' }}
    >
      {/* the tile shows through here */}
      <div style={{ height: height + 16 }} aria-hidden="true" />
      <div className="px-3.5 pb-3">
        <p className="flex items-center gap-1.5 font-mono text-[10.5px] text-neutral uppercase">
          <ShieldQuestion className="size-3.5 shrink-0 text-bloom-deep" aria-hidden="true" />
          Needs your OK
        </p>
        <p className="mt-1 text-[0.9375rem] font-semibold">
          A new widget: <span className="font-mono text-[0.875rem] font-medium">{what}</span>
        </p>
        <p className="mt-0.5 font-serif text-[0.9375rem] leading-snug text-muted-foreground">
          {reach(widget)}
          {widget.description ? ` ${widget.description}` : ''}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Button size="sm" disabled={busy} className="h-7 rounded-full px-3.5" onClick={approve}>
            Approve
          </Button>
          <Button variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-muted-foreground" onClick={() => void window.mine.widgets.reveal(widget.name)}>
            Open its folder
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} className="h-7 rounded-full px-2.5 text-neutral" onClick={remove}>
            Delete
          </Button>
        </div>
      </div>
    </section>
  )
}

/**
 * Something an agent made, waiting for the person's OK. Nothing it contains
 * runs until they approve; any later change to it asks again. On a screen,
 * ApprovalPanel does this job around the tile instead.
 */
export function Approval({ item, name }: { item: 'command' | 'widget'; name: string }) {
  const { commands, widgets } = useAbilities()
  const [reading, setReading] = useState(false)
  const { busy, approve, remove } = useDecide(item, name)

  const pending = item === 'command' ? commands?.pending.find((p) => p.name === name) : undefined
  const widget = item === 'widget' ? widgets.find((w) => w.name === name) : undefined
  const live = item === 'command' ? commands?.commands.find((c) => c.name === name) : widget?.approved ? widget : undefined
  const waiting = item === 'command' ? !!pending : !!widget && !widget.approved && !widget.error

  if (!waiting)
    return (
      <p className="flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
        <span className="h-px flex-1 bg-rule" />
        {live ? `${item} “${'title' in live ? live.title : name}” approved` : `${item} ${name} removed`}
        <span className="h-px flex-1 bg-rule" />
      </p>
    )

  return (
    <section aria-label={`Approve the ${item} ${name}`} className="rounded-xl border-[1.5px] border-rule bg-surface px-4 py-3.5">
      <p className="flex items-center gap-1.5 font-mono text-[10.5px] text-neutral uppercase">
        <ShieldQuestion className="size-3.5 text-bloom-deep" aria-hidden="true" /> Needs your OK
      </p>
      <p className="mt-1.5 text-[1.0625rem] font-semibold">
        {item === 'command' ? 'A new command: ' : 'A new widget: '}
        <span className="font-mono text-[0.9375rem] font-medium">{widget?.title && widget.title !== name ? widget.title : name}</span>
      </p>
      <p className="mt-1 font-serif text-[1rem] leading-snug text-muted-foreground">
        {item === 'command' ? 'It runs code on this computer, with your access to files and programs. Approve it only if you asked for it.' : widget && reach(widget)}
        {widget?.description ? ` ${widget.description}` : ''}
      </p>

      {reading && pending && (
        <pre className="scroll-soft mt-3 max-h-72 overflow-auto rounded-lg bg-code-bg px-3.5 py-3 font-mono text-[11.5px] leading-relaxed text-code-fg select-text">
          {pending.source}
        </pre>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" disabled={busy} className="h-8 rounded-full px-4" onClick={approve}>
          Approve
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 rounded-full px-3 text-muted-foreground"
          onClick={() => (item === 'command' ? setReading((r) => !r) : void window.mine.widgets.reveal(name))}
        >
          {item === 'command' ? (reading ? 'Hide the code' : 'Read the code') : 'Open its folder'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          className="h-8 rounded-full px-3 text-neutral"
          onClick={remove}
        >
          Delete
        </Button>
      </div>
    </section>
  )
}
