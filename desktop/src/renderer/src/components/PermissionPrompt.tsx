import { useState } from 'react'
import { Check, MessageCircleQuestion, ShieldQuestion } from 'lucide-react'
import { QUESTION_TOOL, questionsOf, type PermissionAsk, type PermissionChoice, type Question } from '@shared/permissions'
import { cn } from '@/lib/utils'

// An agent asking before it does something. It waits for the person: Allow
// this once, always allow this kind of thing in this folder, or say no.
// Answering is only ever a click, never a command or anything an agent can do.
// An agent's question (AskUserQuestion) comes the same way and is answered here too.

const field = (input: unknown, k: string) => {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>)[k] : undefined
  return typeof v === 'string' ? v : undefined
}

const lines = (s: string, n: number) => {
  const all = s.split(/\r?\n/)
  return all.length <= n ? s : `${all.slice(0, n).join('\n')}\n… ${all.length - n} more lines`
}

/** What it wants to do, in words, and the detail to show. */
function describe(a: PermissionAsk): { verb: string; detail?: string; code?: string; note?: string } {
  const i = a.input
  const path = field(i, 'file_path') ?? field(i, 'notebook_path') ?? field(i, 'path')
  const short = path?.startsWith(a.folder) ? path.slice(a.folder.length).replace(/^[\\/]/, '') || path : path
  switch (a.tool) {
    case 'Bash':
    case 'PowerShell':
      return { verb: 'run a command', code: field(i, 'command'), note: field(i, 'description') }
    case 'Edit':
    case 'MultiEdit': {
      const old = field(i, 'old_string')
      const now = field(i, 'new_string')
      const diff = old !== undefined && now !== undefined ? `${lines(old, 6).replace(/^/gm, '- ')}\n${lines(now, 6).replace(/^/gm, '+ ')}` : undefined
      return { verb: 'edit a file', detail: short, code: diff }
    }
    case 'Write': {
      const content = field(i, 'content') ?? ''
      return { verb: 'write a file', detail: short, note: `${content.split(/\r?\n/).length} lines` }
    }
    case 'NotebookEdit':
      return { verb: 'edit a notebook', detail: short }
    case 'WebFetch':
      return { verb: 'fetch a web page', detail: field(i, 'url'), note: field(i, 'prompt') }
    case 'WebSearch':
      return { verb: 'search the web', detail: field(i, 'query') }
    case 'camera_still': {
      const c = field(i, 'collection')
      return {
        verb: c ? `take a still with your camera and keep it in ${c}` : 'take a still with your camera',
        note: 'It sees whatever is in front of your camera right now. “Allow all” doesn’t cover the camera.',
      }
    }
    case 'add_voice_words': {
      const heard = (i as { heard?: unknown })?.heard
      return {
        verb: `put back “${field(i, 'word') ?? ''}” when the speech model writes`,
        code: Array.isArray(heard) ? heard.map((h) => `“${String(h)}”`).join('\n') : undefined,
        note: 'Every time you say one of these, it’s swapped before your message goes. You can forget the word in Settings, Voice.',
      }
    }
    case 'save_reaction': {
      // what mine will do on its own whenever an event happens, from a phone page or anywhere else
      const steps = (i as { steps?: unknown })?.steps
      return {
        verb: `set up “${field(i, 'title') ?? ''}”, whenever this happens`,
        detail: field(i, 'on'),
        code: Array.isArray(steps) ? steps.map((s, n) => `${n + 1}. ${String(s)}`).join('\n') : undefined,
        note: 'It runs each time without asking, until you delete it in Settings, Phone. Any change to it asks again.',
      }
    }
    case 'connection_approvals': {
      // a job asking up front for the kinds of change its workers will make
      const rules = (i as { rules?: unknown })?.rules
      return {
        verb: `make these changes without asking each time, while the job “${field(i, 'job') ?? ''}” runs`,
        code: Array.isArray(rules) ? rules.map(String).join('\n') : undefined,
        note: 'Calls that fit go through on their own and are logged in Settings, under Standing approvals. Anything else, and every delete, still asks.',
      }
    }
    default:
      // a tool in one of the person's connected accounts: "Linear: create_issue"
      if (a.outside)
        return {
          verb: `${a.tool.slice(a.outside.length + 2).replace(/_/g, ' ')} in your ${a.outside} account`,
          note: 'This acts on your account there, not in this folder, so “allow all” doesn’t cover it.',
          code: (() => {
            try {
              return lines(JSON.stringify(i, null, 2), 12)
            } catch {
              return undefined
            }
          })(),
        }
      return {
        verb: a.tool.startsWith('mcp__') ? `use ${a.tool.split('__').slice(1).join(' ')}` : `use ${a.tool}`,
        code: (() => {
          try {
            return lines(JSON.stringify(i, null, 2), 12)
          } catch {
            return undefined
          }
        })(),
      }
  }
}

const OTHER = '\u0000other'

/**
 * An agent's question (AskUserQuestion): pick an option for each, or write
 * your own under Other, then Send. Skip tells the agent you'd rather not say.
 */
function QuestionPrompt({ ask, compact }: { ask: PermissionAsk; compact?: boolean }) {
  const questions = questionsOf(ask.input)
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<'send' | 'skip' | null>(null)
  // several questions go one at a time, so the card stays short
  const [at, setAt] = useState(0)
  const many = questions.length > 1
  const shown = many ? [questions[Math.min(at, questions.length - 1)]] : questions

  const answerOf = (q: Question) =>
    (picked[q.question] ?? [])
      .map((l) => (l === OTHER ? (other[q.question] ?? '').trim() : l))
      .filter(Boolean)
      .join(', ')
  const ready = questions.every((q) => answerOf(q))
  const last = at >= questions.length - 1

  // after a single-choice pick, move on to the next question still unanswered
  const advance = (from: number, done: Record<string, string[]>) => {
    if (!many) return
    const left = (i: number) => !(done[questions[i].question] ?? []).length
    const next = questions.findIndex((_, i) => i > from && left(i))
    const wrap = next < 0 ? questions.findIndex((_, i) => i < from && left(i)) : next
    if (wrap >= 0) setTimeout(() => setAt(wrap), 180)
  }
  const toggle = (q: Question, label: string) => {
    const now = picked[q.question] ?? []
    const value = !q.multiSelect ? [label] : now.includes(label) ? now.filter((l) => l !== label) : [...now, label]
    const done = { ...picked, [q.question]: value }
    setPicked(done)
    if (!q.multiSelect && label !== OTHER) advance(questions.indexOf(q), done)
  }

  const send = () => {
    if (!ready || busy) return
    setBusy('send')
    void window.mine.permissions.reply(ask.id, Object.fromEntries(questions.map((q) => [q.question, answerOf(q)])))
  }
  const enter = () => (ready || !many ? send() : setAt((i) => Math.min(i + 1, questions.length - 1)))
  const skip = () => {
    setBusy('skip')
    void window.mine.permissions.answer(ask.id, 'deny')
  }

  return (
    <section
      role="alertdialog"
      aria-label={`${ask.agent} has ${questions.length === 1 ? 'a question' : `${questions.length} questions`}`}
      className={cn('permission-ask rounded-xl border border-bloom-deep/40 bg-surface', compact ? 'p-3' : 'p-3.5')}
    >
      <p className="flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
        <MessageCircleQuestion className="size-3.5 text-bloom-deep" aria-hidden="true" />
        {ask.agent} asks
        {many && <span className="ml-auto normal-case">{Math.min(at, questions.length - 1) + 1} of {questions.length}</span>}
      </p>
      {many && (
        <div role="tablist" aria-label="Questions" className="mt-2 flex flex-wrap gap-1">
          {questions.map((q, i) => {
            const done = !!answerOf(q)
            const here = i === Math.min(at, questions.length - 1)
            return (
              <button
                key={q.question}
                type="button"
                role="tab"
                aria-selected={here}
                title={done ? `${q.question}: ${answerOf(q)}` : q.question}
                onClick={() => setAt(i)}
                className={cn(
                  'flex h-6 max-w-[12rem] items-center gap-1 rounded-full border px-2 font-mono text-[10.5px] uppercase transition-colors',
                  here ? 'border-bloom-deep bg-bloom-wash text-ink' : 'border-rule text-neutral hover:border-bloom-deep/50 hover:bg-paper-2',
                )}
              >
                {done ? <Check className="size-3 shrink-0 text-bloom-deep" aria-hidden="true" /> : <span className="shrink-0">{i + 1}</span>}
                <span className="truncate">{q.header || `Question ${i + 1}`}</span>
              </button>
            )
          })}
        </div>
      )}
      <div className={cn('scroll-soft flex max-h-[min(50vh,26rem)] flex-col gap-4 overflow-y-auto', many ? 'mt-3' : 'mt-1.5')}>
        {shown.map((q) => {
          const chosen = picked[q.question] ?? []
          const choice = (label: string, description?: string, value = label) => {
            const on = chosen.includes(value)
            return (
              <button
                key={value}
                type="button"
                role={q.multiSelect ? 'checkbox' : 'radio'}
                aria-checked={on}
                disabled={!!busy}
                onClick={() => toggle(q, value)}
                className={cn(
                  'flex w-full flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60',
                  on ? 'border-bloom-deep bg-bloom-wash' : 'border-rule hover:border-bloom-deep/50 hover:bg-paper-2',
                )}
              >
                <span className="text-[0.875rem] font-semibold">{label}</span>
                {description && <span className="mt-0.5 font-serif text-[0.875rem] leading-snug text-muted-foreground">{description}</span>}
              </button>
            )
          }
          return (
            <fieldset key={q.question} className="min-w-0">
              <legend className="text-[0.9375rem] leading-snug font-semibold">
                {q.header && <span className="mr-2 rounded-full bg-paper-2 px-2 py-0.5 align-[2px] font-mono text-[10px] font-normal text-neutral uppercase">{q.header}</span>}
                {q.question}
              </legend>
              {q.multiSelect && <p className="mt-0.5 font-mono text-[10.5px] text-neutral">Choose any that apply</p>}
              <div role={q.multiSelect ? 'group' : 'radiogroup'} className="mt-2 flex flex-col gap-1.5">
                {q.options.map((o) => choice(o.label, o.description))}
                {choice('Other', 'Something else, in your own words', OTHER)}
                {chosen.includes(OTHER) && (
                  <input
                    autoFocus
                    disabled={!!busy}
                    value={other[q.question] ?? ''}
                    onChange={(e) => setOther((o) => ({ ...o, [q.question]: e.target.value }))}
                    onKeyDown={(e) => e.key === 'Enter' && enter()}
                    placeholder="Your answer"
                    aria-label={`Your answer to: ${q.question}`}
                    className="h-9 rounded-lg border border-rule bg-surface px-3 text-[0.875rem] outline-none focus:border-bloom-deep"
                  />
                )}
              </div>
            </fieldset>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {many && (
          <>
            <button
              type="button"
              disabled={at === 0 || !!busy}
              onClick={() => setAt((i) => Math.max(i - 1, 0))}
              className="h-8 rounded-full border border-rule px-3 text-[0.8125rem] font-semibold transition-colors hover:bg-paper-2 disabled:opacity-40"
            >
              Back
            </button>
            {!last && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => setAt((i) => Math.min(i + 1, questions.length - 1))}
                className="h-8 rounded-full border border-rule px-3 text-[0.8125rem] font-semibold transition-colors hover:bg-paper-2 disabled:opacity-60"
              >
                Next
              </button>
            )}
          </>
        )}
        <button
          type="button"
          disabled={!ready || !!busy}
          onClick={send}
          title={ready ? undefined : 'Answer every question to send'}
          className="h-8 rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid transition-colors hover:bg-solid-hover disabled:opacity-60"
        >
          {busy === 'send' ? 'Sent' : 'Send'}
        </button>
        <button
          type="button"
          disabled={!!busy}
          onClick={skip}
          className="h-8 rounded-full px-3 text-[0.8125rem] font-semibold text-muted-foreground transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-60"
        >
          {busy === 'skip' ? 'Skipped' : 'Skip'}
        </button>
      </div>
    </section>
  )
}

export function PermissionPrompt({ ask, compact }: { ask: PermissionAsk; compact?: boolean }) {
  // a question wants answers, not leave
  if (ask.tool === QUESTION_TOOL) return <QuestionPrompt ask={ask} compact={compact} />
  return <Permission ask={ask} compact={compact} />
}

function Permission({ ask, compact }: { ask: PermissionAsk; compact?: boolean }) {
  const [busy, setBusy] = useState<PermissionChoice | null>(null)
  const d = describe(ask)
  const answer = (c: PermissionChoice) => {
    setBusy(c)
    void window.mine.permissions.answer(ask.id, c)
  }
  const folder = ask.folder.split(/[\\/]/).filter(Boolean).pop() ?? ask.folder

  return (
    <section
      role="alertdialog"
      aria-label={`${ask.agent} wants to ${d.verb}`}
      className={cn('permission-ask rounded-xl border border-bloom-deep/40 bg-surface', compact ? 'p-3' : 'p-3.5')}
    >
      <p className="flex items-center gap-2 font-mono text-[10.5px] text-neutral uppercase">
        <ShieldQuestion className="size-3.5 text-bloom-deep" aria-hidden="true" />
        Needs your OK
        {ask.job && <span className="ml-auto min-w-0 truncate normal-case">job · {ask.job.title}</span>}
      </p>
      <p className="mt-1.5 text-[0.9375rem] leading-snug">
        <span className="font-semibold">{ask.agent}</span> wants to {d.verb}
        {d.detail && (
          <>
            {': '}
            <span className="font-mono text-[0.8125rem] break-all">{d.detail}</span>
          </>
        )}
      </p>
      {d.code && (
        <pre className="scroll-soft mt-2 max-h-40 overflow-auto rounded-lg bg-code-bg px-3 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-code-fg select-text">
          {d.code}
        </pre>
      )}
      {d.note && <p className="mt-1.5 line-clamp-2 font-serif text-[0.9375rem] text-muted-foreground">{d.note}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={!!busy}
          onClick={() => answer('allow')}
          className="h-8 rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid transition-colors hover:bg-solid-hover disabled:opacity-60"
        >
          {busy === 'allow' ? 'Allowed' : 'Allow'}
        </button>
        {ask.always && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => answer('always')}
            title={`From now on, ${ask.agent} can do this in ${ask.folder} without asking.`}
            className="h-8 max-w-full truncate rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold transition-colors hover:bg-paper-2 disabled:opacity-60"
          >
            Always allow {ask.always.replace(/`/g, '')} in {folder}
          </button>
        )}
        {ask.grant && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => answer('grant')}
            title={`From now on, ${ask.grant.method} calls to paths like ${ask.grant.pattern} on ${ask.grant.name} go through without asking, from any agent, until you revoke it in Settings. Each one is logged there.`}
            className="h-8 max-w-full truncate rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold transition-colors hover:bg-paper-2 disabled:opacity-60"
          >
            Always allow {ask.grant.method} {ask.grant.pattern}
          </button>
        )}
        {ask.grant?.job && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => answer('grant-job')}
            title={`While the job “${ask.grant.jobTitle ?? ask.grant.job}” runs, its ${ask.grant.method} calls to paths like ${ask.grant.pattern} go through without asking. Each one is logged in Settings.`}
            className="h-8 max-w-full truncate rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold transition-colors hover:bg-paper-2 disabled:opacity-60"
          >
            Allow this kind for this job
          </button>
        )}
        {ask.grant?.job && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => answer('grant-job-all')}
            title={`While the job “${ask.grant.jobTitle ?? ask.grant.job}” runs, every change it makes in your connected accounts goes through without asking, on any connection. Deletes still ask. Each one is logged in Settings, under Standing approvals, and it ends when the job does.`}
            className="h-8 max-w-full truncate rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold transition-colors hover:border-bloom-deep/50 hover:bg-bloom-wash disabled:opacity-60"
          >
            Allow all changes for this job
          </button>
        )}
        {!ask.outside && (
        <button
          type="button"
          disabled={!!busy}
          onClick={() => answer('all')}
          title={`${ask.agent} won’t ask again in ${ask.folder} for anything: commands, edits, web pages. Anything else waiting there goes through too. Turn it off from the title bar or Settings.`}
          className="h-8 rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold transition-colors hover:border-bloom-deep/50 hover:bg-bloom-wash disabled:opacity-60"
        >
          Allow all in {folder}
        </button>
        )}
        <button
          type="button"
          disabled={!!busy}
          onClick={() => answer('deny')}
          className="h-8 rounded-full px-3 text-[0.8125rem] font-semibold text-muted-foreground transition-colors hover:bg-signal/10 hover:text-signal disabled:opacity-60"
        >
          Deny
        </button>
      </div>
    </section>
  )
}
