import { PLACES, THINGS, type CommandInfo, type CommandParam, type Place } from '@shared/commands'
import type { RouteContext, RouteResult } from '@shared/decisions'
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
//
// Anything uncertain at any step goes to the agent. A wrong instant action is
// worse than a slower right one, so the bar is high.

const ACTION_MIN = 0.72
const THING_MIN = 0.72
const PARAM_MIN = 0.6

const AGENT: Option = {
  value: 'agent',
  description:
    'Anything that needs real work or thought: questions, tasks, files, code, research, writing, restyling or rebranding the app, changing specific colours or fonts, building something new into mine. Choose this whenever unsure, or when the request asks for more than one of the commands below.',
}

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

function actionQuestion(t: Targets, instructions: string): Question {
  return {
    key: 'action',
    kind: 'choice',
    instructions,
    options: [
      AGENT,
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
  ])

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
  const asks: { key: string; param: string; p: CommandParam; options: Option[] }[] = []
  for (const [param, p] of Object.entries(picked.params)) {
    if (param in params) continue
    // free text (a name, say): the agent fills it if it's needed, otherwise it's left out
    if (p.text) {
      if (p.required) return agent()
      continue
    }
    const options = p.dynamic ? await o.options(picked.name, param) : (p.options ?? [])
    if (!options.length) {
      if (p.required) return agent()
      continue
    }
    // nothing to choose between
    if (options.length === 1 && p.required) {
      params[param] = options[0].value
      continue
    }
    asks.push({ key: `p${asks.length}`, param, p, options })
  }
  if (asks.length) {
    const title = picked.title.toLowerCase()
    const answers = await ask(
      asks.map(({ key, p, options }) => ({ key, kind: 'choice' as const, instructions: `The request is to ${title}. ${p.description}?`, options })),
    )
    for (const { key, param, options } of asks) {
      const a = answers[key]
      if (!sure(a, PARAM_MIN) || !options.some((x) => x.value === a.value)) return agent()
      params[param] = a.value
    }
  }
  return { kind: 'command', name: picked.name, title: picked.title, params, confidence, ms, model, provider: o.provider, steps }
}
