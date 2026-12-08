import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { AlertDialog } from 'radix-ui'
import { Check, Copy, ExternalLink, Loader2 } from 'lucide-react'
import type { PlaceholderWhy, SharePlan, SharePushed } from '@shared/share'

type Step = { kind: 'check' } | { kind: 'sending' } | { kind: 'stopping' } | { kind: 'stopped' } | { kind: 'done'; pushed: SharePushed; copied: boolean } | { kind: 'failed'; error: string }

let current: SharePlan | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))

export function showSharePlan(plan: SharePlan) {
  if (current) void window.mine.share.drop(current.id)
  current = plan
  emit()
}

function closePlan() {
  if (current) void window.mine.share.drop(current.id)
  current = null
  emit()
}

export const sharePlanShowing = () => !!current

const WHY: Record<PlaceholderWhy, string> = {
  app: 'shows as a card with its title, because it reaches other sites',
  folders: 'shows as a card with its title, because it plays files from folders on this computer',
  unapproved: 'shows as a card with its title, because you haven’t approved it',
  missing: 'shows as a card with its title, because mine can’t read it',
}

export function sizeOf(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <div className="font-mono text-[10.5px] text-neutral uppercase">{title}</div>
      <ul className="mt-1.5 flex flex-col gap-1 text-[0.875rem] leading-snug">{children}</ul>
    </div>
  )
}

function Line({ label, detail }: { label: string; detail?: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      {detail && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{detail}</span>}
    </li>
  )
}

function WhatGoesUp({ plan }: { plan: SharePlan }) {
  return (
    <div className="scroll-soft mt-1 min-h-0 overflow-y-auto pr-1">
      <Group title={count(plan.widgets.length, 'widget', 'widgets')}>
        {plan.widgets.map((w) => (
          <Line key={w.id} label={w.placeholder ? `${w.title}, ${WHY[w.placeholder]}` : w.title} />
        ))}
      </Group>
      {plan.collections.length > 0 && (
        <Group title={count(plan.collections.length, 'collection', 'collections')}>
          {plan.collections.map((c) => (
            <Line key={c.name} label={c.name} detail={count(c.docs, 'document', 'documents')} />
          ))}
        </Group>
      )}
      {plan.files.length > 0 && (
        <Group title={count(plan.files.length, 'file', 'files')}>
          {plan.files.map((f) => (
            <Line key={f.path} label={f.path.replace(/^\/_files\//, '')} detail={sizeOf(f.bytes)} />
          ))}
        </Group>
      )}
      {plan.notes.length > 0 && (
        <ul className="mt-4 flex flex-col gap-1 text-[0.8125rem] leading-snug text-muted-foreground">
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {plan.stop.length > 0 && (
        <ul className="mt-4 flex flex-col gap-1 text-[0.8125rem] leading-snug text-signal">
          {plan.stop.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

const btn = 'inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60'
const quiet = `${btn} border border-rule hover:bg-paper-2`
const solid = `${btn} bg-solid text-on-solid hover:bg-solid-hover`

function intro(plan: SharePlan) {
  if (plan.link) {
    if (plan.stop.length) return 'This screen is shared at the link below. It can’t be updated until what’s below is out of it.'
    return 'This screen is already shared at the link below. Anyone with it sees the screen as it was when you last shared it. Updating sends it as it is now, at the same link.'
  }
  if (plan.stop.length) return 'This screen can’t be shared until what’s below is out of it.'
  return `Anyone with the link sees this screen as it is now, at ${plan.host}. It stays like this until you share it again.`
}

function LinkRow({ url, copied, onCopy }: { url: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="mt-3 flex items-center gap-2 rounded-xl border border-rule bg-paper px-3 py-2">
      <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={url}>{url}</span>
      <button type="button" onClick={onCopy} className={quiet}>
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? 'Copied' : 'Copy'}
      </button>
      <a href={url} target="_blank" rel="noreferrer" className={quiet} aria-label="Open the link">
        <ExternalLink className="size-3" />
      </a>
    </div>
  )
}

function DoneBody({ step, onCopy }: { step: Extract<Step, { kind: 'done' }>; onCopy: () => void }) {
  const { pushed } = step
  return (
    <>
      <LinkRow url={pushed.url} copied={step.copied} onCopy={onCopy} />
      <p className="mt-2 text-[0.8125rem] text-muted-foreground">
        {pushed.uploaded ? `${count(pushed.uploaded, 'file', 'files')} went up (${sizeOf(pushed.uploadedBytes)}); the share already had the rest.` : 'The share already had every file.'}
      </p>
    </>
  )
}

function Buttons({ plan, step, onShare, onStop }: { plan: SharePlan; step: Step; onShare: () => void; onStop: () => void }) {
  if (step.kind === 'done' || step.kind === 'stopped') return <AlertDialog.Cancel className={solid}>Done</AlertDialog.Cancel>
  const sending = step.kind === 'sending'
  const stopping = step.kind === 'stopping'
  return (
    <>
      {plan.link && (
        <button type="button" onClick={onStop} disabled={sending || stopping} className={`${quiet} mr-auto text-signal hover:border-signal/50`}>
          {stopping ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {stopping ? 'Stopping' : 'Stop sharing'}
        </button>
      )}
      <AlertDialog.Cancel className={quiet} disabled={stopping}>{plan.stop.length || plan.link ? 'Close' : 'Keep it private'}</AlertDialog.Cancel>
      {!plan.stop.length && (
        <button type="button" onClick={onShare} disabled={sending || stopping} className={solid}>
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {sending ? (plan.link ? 'Updating' : 'Sharing') : `${plan.link ? 'Update' : 'Share'} · ${sizeOf(plan.bytes)}`}
        </button>
      )}
    </>
  )
}

function Card({ plan }: { plan: SharePlan }) {
  const [step, setStep] = useState<Step>({ kind: 'check' })
  const [linkCopied, setLinkCopied] = useState(false)
  const share = async () => {
    setStep({ kind: 'sending' })
    const r = await window.mine.share.push(plan.id)
    if (!r.ok) return setStep({ kind: 'failed', error: r.error })
    const copied = await window.mine.share.copy(plan.screen)
    setStep({ kind: 'done', pushed: r.value, copied: copied.ok })
  }
  const stop = async () => {
    setStep({ kind: 'stopping' })
    const r = await window.mine.share.stop(plan.screen)
    setStep(r.ok ? { kind: 'stopped' } : { kind: 'failed', error: r.error })
  }
  const copy = async () => {
    const r = await window.mine.share.copy(plan.screen)
    if (step.kind === 'done') setStep({ ...step, copied: r.ok })
    else setLinkCopied(r.ok)
  }
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && step.kind !== 'sending' && step.kind !== 'stopping' && closePlan()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[90] bg-ink/25 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-[91] flex max-h-[min(40rem,calc(100vh-4rem))] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-rule bg-surface p-5 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.35)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
          <AlertDialog.Title className="font-display text-[1.25rem] leading-tight font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">
            {step.kind === 'stopped'
              ? `${plan.name} isn’t shared any more`
              : step.kind === 'done'
                ? `${plan.name} is ${plan.link ? 'updated' : 'shared'}`
                : plan.link
                  ? `${plan.name} is shared`
                  : `Share ${plan.name}?`}
          </AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div className="mt-2 font-serif text-[1rem] leading-snug text-muted-foreground">
              {step.kind === 'stopped'
                ? 'The link has stopped working. Sharing the screen again makes a new one.'
                : step.kind === 'done'
                  ? 'The link is copied. Anyone who has it sees the screen.'
                  : intro(plan)}
            </div>
          </AlertDialog.Description>
          {step.kind !== 'done' && step.kind !== 'stopped' && plan.link && <LinkRow url={plan.link} copied={linkCopied} onCopy={() => void copy()} />}
          {step.kind === 'done' ? <DoneBody step={step} onCopy={() => void copy()} /> : step.kind === 'stopped' ? null : <WhatGoesUp plan={plan} />}
          {step.kind === 'failed' && <p className="mt-3 text-[0.8125rem] text-signal">{step.error}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Buttons plan={plan} step={step} onShare={() => void share()} onStop={() => void stop()} />
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

export function ShareHost() {
  const plan = useSyncExternalStore(subscribe, () => current)
  return plan ? <Card key={plan.id} plan={plan} /> : null
}
