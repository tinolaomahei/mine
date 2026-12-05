import { PLACES, THINGS, type CommandInfo, type CommandParam, type Place } from '@shared/commands'
import type { RouteContext, RoutePart, RouteResult } from '@shared/decisions'
import type { WidgetInfo } from '@shared/widgets'
import { decide, type Answer, type Endpoint, type Question } from './client'

/** What the person has added: their commands and widgets. */
export type Targets = { commands: CommandInfo[]; widgets: WidgetInfo[] }

type Option = { value: string; description: string }

const said = (examples: string[]) => (examples.length ? ` For example: ${examples.map((e) => `“${e}”`).join(', ')}.` : '')

// The fast intent layer, as stacked decisions. Each request asks one small
// thing, and the next is built from its answer:
//
//   1. Which action is it? And, beside it, does it name one particular thing
//      (a screen, a conversation, a widget)?
//   2a. An action: which one of its things, and its other choices, from the
//       real lists right now. Asked even when the request named one, so the
//       answer comes from a question about just that action.
//   2b. No clear action, but a clear thing: what do they want to do with it?
//       Only the actions that work on that kind of thing are offered, and the
//       thing fills their parameter. Then any other choices, as in 2a.
//   2c. Beside 1, how many things does it ask for? Several said in one breath
//       ("start a new conversation, then make it full screen"): which action is
//       the first, the second..., in the order said, then every one's choices
//       in one request. All of them must be clear, or the agent has the lot.
//
// Anything uncertain at any step goes to the agent. A wrong instant action is
// worse than a slower right one, so the bar is high.

const ACTION_MIN = 0.72
const THING_MIN = 0.72
const PARAM_MIN = 0.6
const COUNT_MIN = 0.75
/** The most things run from one request; more goes to the agent. */
const MOST = 4
const ORDINAL = ['first', 'second', 'third', 'fourth']

const AGENT: Option = {
  value: 'agent',
  description:
    'Anything that needs real work or thought: questions, tasks, reading or changing files, code, research, writing, restyling or rebranding the app, changing specific colours or fonts, building something new into mine. Choose this whenever unsure, or when the request asks for more than one of the commands below.',
}

/** The agent, for one part of several: the others being commands is fine. */
const AGENT_PART: Option = { ...AGENT, description: AGENT.description.replace(/, or when the request asks for more than one of the commands below\./, '.') }

/** Values that pick no particular thing. */
const NOT_A_THING = new Set(['all', 'none', 'this'])

/** Only what fits where the person is: a command with no place fits anywhere. Without a place (an older window), everything. */
export const fitsHere = (c: CommandInfo, here?: Place[]) => !here || !c.where?.length || c.where.some((p) => here.includes(p))

/** The commands to offer for this moment. */
export const offered = (ctx: RouteContext, t: Targets): Targets => ({ ...t, commands: t.commands.filter((c) => fitsHere(c, ctx.here)) })

export function routeState(text: string, ctx: RouteContext) {
  return `Request: "${text}"
${ctx.workdir ? `Working folder: ${ctx.workdir}
` : ''}App now: ${ctx.appearance === 'system' ? 'following the system for light/dark' : `${ctx.appearance} mode`}; agent ${
    ctx.harnesses.find((h) => h.id === ctx.harness)?.name ?? 'none'
  }; ${ctx.running ? 'the agent is working' : 'the agent is idle'}.${
    ctx.here?.length ? `
The person is looking at ${ctx.here.map((p) => PLACES[p]).join(', with ')}. “This” and “here” mean what’s in front of them.` : ''
  }`
}

// --- the questions ------------------------------------------------------------------

const commandOption = (c: CommandInfo): Option => ({ value: `c:${c.name}`, description: c.description + said(c.examples) })

function actionQuestion(t: Targets, instructions: string, agent = AGENT): Question {
  return {
    key: 'action',
    kind: 'choice',
    instructions,
    options: [
      agent,
      ...t.commands.map(commandOption),
      ...t.widgets
        .filter((w) => w.approved && !w.error)
        .map((w) => ({ value: `w:${w.id}`, description: `Show the “${w.title}” widget. ${w.description}${said(w.examples)}` })),
    ],
  }
}

/** A thing a command can act on, from its parameters' fixed options. */
type ThingOption = { key: string; kind: keyof typeof THINGS; value: string; description: string }

function thingsOf(t: Targets): ThingOption[] {
  const out = new Map<string, ThingOption>()
  for (const c of t.commands)
    for (const p of Object.values(c.params)) {
      if (!p.about || !p.options) continue
      for (const o of p.options) {
        if (NOT_A_THING.has(o.value)) continue
        const key = `${p.about}:${o.value}`
        if (!out.has(key)) out.set(key, { key, kind: p.about, value: o.value, description: o.description })
      }
    }
  return [...out.values()]
}

const thingName = (x: ThingOption) => `${THINGS[x.kind]} “${x.description}”`

function thingQuestion(things: ThingOption[]): Question {
  return {
    key: 'thing',
    kind: 'choice',
    instructions: 'Does the request name or point at one particular thing in mine? If so, which one?',
    options: [{ value: 'none', description: 'No one thing here, or not sure' }, ...things.map((x) => ({ value: x.key, description: thingName(x) }))],
  }
}

/** Commands that can act on this thing: a parameter about its kind that offers it (or works its options out at the time). */
const actsOn = (c: CommandInfo, x: ThingOption) =>
  Object.values(c.params).some((p) => p.about === x.kind && (p.dynamic || p.options?.some((o) => o.value === x.value)))

function countQuestion(): Question {
  return {
    key: 'count',
    kind: 'choice',
    instructions:
      'How many separate things does the request ask mine to do? Things joined by “and”, “then”, “also” or commas count separately. One thing with details (dark mode, on the second screen) is one.',
    options: [
      { value: '1', description: 'One thing' },
      ...ORDINAL.slice(1).map((_, i) => ({ value: String(i + 2), description: `${['Two', 'Three', 'Four'][i]} separate things` })),
      { value: 'more', description: 'More than four' },
    ],
  }
}

const sure = (a: Answer | undefined, min: number): a is Extract<Answer, { kind: 'choice' }> => a?.kind === 'choice' && a.confidence >= min

// --- the stack ------------------------------------------------------------------------

export type Stack = {
  ep: Endpoint
  provider: string
  timeoutMs: number
  /** A dynamic parameter's options right now. */
  options: (command: string, param: string) => Promise<Option[]>
}

export async function route(text: string, ctx: RouteContext, all: Targets, o: Stack): Promise<RouteResult> {
  const t = offered(ctx, all)
  const state = routeState(text, ctx)
  let ms = 0
  let model = o.ep.model
  let steps = 0
  const ask = async (qs: Question[]) => {
    const d = await decide(o.ep, state, qs, o.timeoutMs)
    ms += d.ms
    model = d.model
    steps++
    return d.answers
  }
  const agent = (): RouteResult => ({ kind: 'agent', ms })

  // 1. which action, and which thing
  const things = thingsOf(t)
  const first = await ask([
    actionQuestion(t, 'The person said this request to mine, a desktop app that hands work to an AI agent. Is it exactly one of the app’s own commands, or should the agent handle it?'),
    ...(things.length ? [thingQuestion(things)] : []),
    countQuestion(),
  ])

  // 2c. several things at once
  const count = first.count
  if (sure(count, COUNT_MIN) && count.value !== '1') {
    const n = Number(count.value)
    if (!(n >= 2 && n <= MOST)) return agent()
    const each = await ask(
      ORDINAL.slice(0, n).map((nth, i) => ({
        ...actionQuestion(
          t,
          `The request asks mine for ${n} separate things, one after another. Which of the app’s commands is the ${nth} thing asked for, in the order said? Only that part, not the others. If that part needs the agent, choose the agent.`,
          AGENT_PART,
        ),
        key: `s${i}`,
      })),
    )
    const parts: { info?: CommandInfo; part: RoutePart; params: Record<string, string> }[] = []
    let least = 1
    for (let i = 0; i < n; i++) {
      const a = each[`s${i}`]
      if (!sure(a, ACTION_MIN) || a.value === 'agent') return agent()
      least = Math.min(least, a.confidence)
      if (a.value.startsWith('w:')) {
        const w = t.widgets.find((x) => x.id === a.value.slice(2))
        if (!w) return agent()
        parts.push({ part: { kind: 'widget', name: w.id, title: w.title }, params: {} })
        continue
      }
      const info = t.commands.find((c) => `c:${c.name}` === a.value)
      if (!info) return agent()
      const params: Record<string, string> = {}
      parts.push({ info, part: { kind: 'command', name: info.name, title: info.title, params }, params })
    }
    // every part's own choices, in one request
    const asks: Ask[] = []
    for (const [i, x] of parts.entries()) {
      if (!x.info) continue
      const more = await choices(x.info, x.params, o, `p${i}_`, `The request asks for several things; one of them, the ${ORDINAL[i]}, is to ${x.info.title.toLowerCase()}.`)
      if (!more) return agent()
      asks.push(...more)
    }
    if (asks.length && !fill(asks, await ask(asks.map(question)))) return agent()
    // the same thing twice is one thing heard twice
    const out: RoutePart[] = []
    for (const { part } of parts) if (!out.some((p) => JSON.stringify(p) === JSON.stringify(part))) out.push(part)
    if (out.length === 1) {
      const [only] = out
      return only.kind === 'widget'
        ? { kind: 'widget', name: only.name, title: only.title, confidence: least, ms, model, provider: o.provider }
        : { kind: 'command', name: only.name, title: only.title, params: only.params, confidence: least, ms, model, provider: o.provider, steps }
    }
    return { kind: 'many', parts: out, confidence: least, ms, model, provider: o.provider, steps }
  }

  let picked: CommandInfo | undefined
  let confidence = 0
  const params: Record<string, string> = {}
  const action = first.action

  if (sure(action, ACTION_MIN) && action.value !== 'agent') {
    if (action.value.startsWith('w:')) {
      const w = t.widgets.find((x) => x.id === action.value.slice(2))
      return w ? { kind: 'widget', name: w.id, title: w.title, confidence: action.confidence, ms, model, provider: o.provider } : agent()
    }
    picked = t.commands.find((c) => `c:${c.name}` === action.value)
    confidence = action.confidence
  } else {
    // 2b. a thing, but no clear action: what to do with it?
    const named = first.thing
    const thing = sure(named, THING_MIN) ? things.find((x) => x.key === named.value) : undefined
    if (!thing) return agent()
    const can = t.commands.filter((c) => actsOn(c, thing))
    if (!can.length) return agent()
    const then = await ask([
      actionQuestion({ commands: can, widgets: [] }, `The request is about ${thingName(thing)}. What does the person want to do with it, or should the agent handle it?`),
    ])
    const next = then.action
    if (!sure(next, ACTION_MIN) || next.value === 'agent') return agent()
    picked = can.find((c) => `c:${c.name}` === next.value)
    if (!picked) return agent()
    confidence = next.confidence
    const slot = Object.entries(picked.params).find(([, p]) => p.about === thing.kind)
    if (slot) params[slot[0]] = thing.value
  }
  if (!picked) return agent()

  // 2a / 3. the action's own choices, from the real lists now
  const asks = await choices(picked, params, o, 'p', `The request is to ${picked.title.toLowerCase()}.`)
  if (!asks) return agent()
  if (asks.length && !fill(asks, await ask(asks.map(question)))) return agent()
  return { kind: 'command', name: picked.name, title: picked.title, params, confidence, ms, model, provider: o.provider, steps }
}

// --- a command's own choices ------------------------------------------------------------

type Ask = { key: string; param: string; p: CommandParam; options: Option[]; about: string; into: Record<string, string> }

/**
 * What still has to be chosen for a command, into `params`. Ones with a single
 * option are filled straight away. Null when it can't be done instantly (a
 * required choice with nothing to choose from, or free text).
 */
async function choices(c: CommandInfo, params: Record<string, string>, o: Stack, prefix: string, about: string): Promise<Ask[] | null> {
  const asks: Ask[] = []
  for (const [param, p] of Object.entries(c.params)) {
    if (param in params) continue
    // free text (a name, say): the agent fills it if it's needed, otherwise it's left out
    if (p.text) {
      if (p.required) return null
      continue
    }
    const options = p.dynamic ? await o.options(c.name, param) : (p.options ?? [])
    if (!options.length) {
      if (p.required) return null
      continue
    }
    // nothing to choose between
    if (options.length === 1 && p.required) {
      params[param] = options[0].value
      continue
    }
    asks.push({ key: `${prefix}${asks.length}`, param, p, options, about, into: params })
  }
  return asks
}

const question = ({ key, p, options, about }: Ask): Question => ({ key, kind: 'choice', instructions: `${about} ${p.description}?`, options })

/** Put the answers in place. False if any is unclear. */
function fill(asks: Ask[], answers: Record<string, Answer>) {
  for (const { key, param, options, into } of asks) {
    const a = answers[key]
    if (!sure(a, PARAM_MIN) || !options.some((x) => x.value === a.value)) return false
    into[param] = a.value
  }
  return true
}
