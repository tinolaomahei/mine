import { ipcMain } from 'electron'
import {
  DECISION_PROVIDERS,
  decisionProvider,
  type DecisionProviderId,
  type DecisionsSettings,
  type DecisionsStatus,
  type DecisionsTest,
  type RouteContext,
  type RouteResult,
} from '@shared/decisions'
import { getSettings, setSettings } from '../settings'
import { canEncrypt, deleteSecrets, getSecret, hasSecret, setSecret } from '../secrets'
import { openInVault, vaultCall, vaultOn, vaultStatus } from '../vault'
import { allCommands, commandOptions } from '../commands'
import { widgets } from '../widgets'
import { decide, type Endpoint } from './client'
import { interpret, PARAM_MIN, routePlan, routeState, type Picked, type Targets } from './route'

// Requests from the window go through here. Keys stay on this side.

const keyName = (id: DecisionProviderId) => `decisions.${id}`

// A fast layer that's slow is worse than none: past this, the agent gets it.
const ROUTE_TIMEOUT_MS = 2500
const TEST_TIMEOUT_MS = 20000

function endpoint(s: DecisionsSettings, key: string): Endpoint {
  if (s.provider === 'off') throw new Error('Decisions are off')
  const p = decisionProvider(s.provider)
  const base = (s.baseUrl?.trim() || p.baseUrl).replace(/\/+$/, '')
  return { url: base + p.path, format: p.format, model: s.model?.trim() || p.defaultModel, key }
}

// --- with a vault (spec/mine-vault.md) ---------------------------------------------------

/** Each provider's key is a connection of its own in the vault. */
const vaultId = (id: DecisionProviderId) => `mine-decisions-${id}`

/** The provider as the vault keeps it: its endpoint the only place the key may go. */
function vaultDefinition(s: DecisionsSettings) {
  const p = decisionProvider(s.provider as DecisionProviderId)
  const url = endpoint(s, '').url
  return {
    name: `${p.name} (instant commands)`,
    base: url,
    hosts: [new URL(url).host],
    auth: 'fields',
    fields: [{ key: 'key', label: `${p.name} API key`, secret: true }],
    headers: { Authorization: 'Bearer {{key}}' },
  }
}

/** Where requests go and with what key: this computer's, or one the vault adds. Null when there's no key here. */
function endpointFor(s: DecisionsSettings, typed?: string): Endpoint | null {
  if (!vaultOn()) {
    const key = typed?.trim() || getSecret(keyName(s.provider as DecisionProviderId))
    return key ? endpoint(s, key) : null
  }
  const id = vaultId(s.provider as DecisionProviderId)
  return {
    ...endpoint(s, ''),
    send: async (body, timeoutMs) =>
      (await vaultCall(id, () => vaultDefinition(s), {}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, redirect: 'error', timeout: timeoutMs })).res,
  }
}

async function status(): Promise<DecisionsStatus> {
  const vault = vaultOn()
  const has = async (id: DecisionProviderId) => (vault ? !!(await vaultStatus(vaultId(id)).catch(() => null))?.set.includes('key') : hasSecret(keyName(id)))
  return {
    settings: getSettings().decisions ?? null,
    keys: Object.fromEntries(await Promise.all(DECISION_PROVIDERS.map(async (p) => [p.id, await has(p.id)]))),
    canEncrypt: canEncrypt(),
    vault,
  }
}

/** Secrets have moved to a vault: forget the keys on this computer. */
export function forgetDecisionKeys() {
  deleteSecrets('decisions.')
}

const SAMPLE: RouteContext = {
  appearance: 'light',
  harness: 'claude',
  harnesses: [
    { id: 'claude', name: 'Claude Code' },
    { id: 'pi', name: 'Pi' },
  ],
  running: false,
}

/** The test asks about light and dark mode, so it works even before the window has registered its commands. */
const SAMPLE_TARGETS = (): Targets => {
  const app = allCommands()
  if (app.some((c) => c.name === 'set-appearance')) return { commands: app, widgets: [] }
  return {
    widgets: [],
    commands: [
      {
        name: 'set-appearance',
        title: 'Light or dark',
        description: 'Switch mine to light mode, dark mode, or following the system setting.',
        examples: ['dark mode', 'switch to light mode'],
        params: {
          mode: {
            description: 'Which mode',
            options: [
              { value: 'light', description: 'Light mode' },
              { value: 'dark', description: 'Dark mode' },
              { value: 'system', description: 'Follow the computer’s setting' },
            ],
          },
        },
        canUndo: true,
        source: 'app',
      },
    ],
  }
}

const describe = (r: RouteResult) => {
  if (r.kind === 'agent') return 'a job for the agent'
  const sure = `${Math.round(r.confidence * 100)}% sure`
  if (r.kind === 'widget') return `show ${r.title} (${sure})`
  const ps = Object.values(r.params)
  return `${r.title.toLowerCase()}${ps.length ? `: ${ps.join(', ')}` : ''} (${sure})`
}

export function wireDecisions() {
  ipcMain.handle('decisions:status', () => status())

  /** The person's click: add the provider's key in the vault's own page. */
  ipcMain.handle('decisions:vault-connect', async (_e, s: DecisionsSettings) => {
    try {
      if (s.provider === 'off') throw new Error('Pick a provider first.')
      return { ok: true, value: await openInVault(vaultId(s.provider), vaultDefinition(s)) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  /** Check the key with one real request, and only save if it works. */
  ipcMain.handle('decisions:save', async (_e, s: DecisionsSettings, key?: string): Promise<DecisionsTest> => {
    if (s.provider === 'off') {
      setSettings({ decisions: { provider: 'off' } })
      return { ok: true, ms: 0, model: '', heard: '' }
    }
    if (vaultOn() && key?.trim()) return { ok: false, error: 'Your keys are kept in your vault. Add it there.' }
    const ep = endpointFor(s, key)
    if (!ep) return { ok: false, error: 'Paste an API key first.' }
    const said = 'switch to dark mode please'
    try {
      const t = SAMPLE_TARGETS()
      const plan = routePlan(SAMPLE, t)
      const d = await decide(ep, routeState(said, SAMPLE), plan.questions, TEST_TIMEOUT_MS)
      const r = interpret(d, SAMPLE, s.provider, plan, t)
      if (key?.trim()) setSecret(keyName(s.provider), key.trim())
      setSettings({ decisions: { provider: s.provider, model: s.model?.trim() || undefined, baseUrl: s.baseUrl?.trim() || undefined } })
      return { ok: true, ms: d.ms, model: d.model, heard: `“${said}” → ${describe(r)}` }
    } catch (err) {
      const e = err as Error
      return { ok: false, error: e.name === 'TimeoutError' ? 'No answer within 20 seconds.' : e.message }
    }
  })

  ipcMain.handle('decisions:route', async (_e, text: string, ctx: RouteContext): Promise<RouteResult> => {
    const s = getSettings().decisions
    if (!s || s.provider === 'off') return { kind: 'agent' }
    const ep = endpointFor(s)
    if (!ep) return { kind: 'agent', error: 'No key saved for the decisions provider.' }
    try {
      const t: Targets = { commands: allCommands(), widgets: widgets() }
      const plan = routePlan(ctx, t)
      const state = routeState(text, ctx)
      const d = await decide(ep, state, plan.questions, ROUTE_TIMEOUT_MS)
      const r = interpret(d, ctx, decisionProvider(s.provider).name, plan, t)
      if (!('picked' in r)) return r
      const { picked, ...result } = r as RouteResult & { picked: Picked }
      if (!picked.missing.length) return result
      // choices that depend on the moment (e.g. which subfolder): one more quick call
      const asks = await Promise.all(
        picked.missing.map(async (param) => ({ param, options: await commandOptions(picked.name, param, text) })),
      )
      const info = t.commands.find((c) => c.name === picked.name)!
      const d2 = await decide(
        ep,
        state,
        asks.map(({ param, options }) => ({
          key: param,
          kind: 'choice' as const,
          instructions: `The request is to ${picked.title.toLowerCase()}. ${info.params[param].description}?`,
          options,
        })),
        ROUTE_TIMEOUT_MS,
      )
      const params = { ...picked.params }
      for (const { param, options } of asks) {
        const a = d2.answers[param]
        if (a?.kind !== 'choice' || a.confidence < PARAM_MIN || !options.some((o) => o.value === a.value)) return { kind: 'agent', ms: d.ms + d2.ms }
        params[param] = a.value
      }
      return { ...result, params, ms: d.ms + d2.ms } as RouteResult
    } catch (err) {
      // never block the person: on any failure the agent takes it
      return { kind: 'agent', error: (err as Error).message }
    }
  })
}
