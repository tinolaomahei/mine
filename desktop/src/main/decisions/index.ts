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
import type { Endpoint } from './client'
import { route, type Targets } from './route'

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
  if (r.kind === 'many') return `${r.parts.map((p) => p.title.toLowerCase()).join(', then ')} (${sure})`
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
      const r = await route(said, SAMPLE, SAMPLE_TARGETS(), {
        ep,
        provider: s.provider,
        timeoutMs: TEST_TIMEOUT_MS,
        options: (name, param) => commandOptions(name, param, said),
      })
      if (key?.trim()) setSecret(keyName(s.provider), key.trim())
      setSettings({ decisions: { provider: s.provider, model: s.model?.trim() || undefined, baseUrl: s.baseUrl?.trim() || undefined } })
      return { ok: true, ms: r.ms ?? 0, model: r.kind === 'agent' ? ep.model : r.model, heard: `“${said}” → ${describe(r)}` }
    } catch (err) {
      const e = err as Error
      return { ok: false, error: e.name === 'TimeoutError' ? 'No answer within 20 seconds.' : e.message }
    }
  })

  ipcMain.handle('decisions:route', async (_e, text: string, ctx: RouteContext): Promise<RouteResult> => {
    const s = getSettings().decisions
    if (!s || s.provider === 'off') return { kind: 'agent' }
    const ep = endpointFor(s)
    if (!ep) return { kind: 'agent', error: `there’s no ${decisionProvider(s.provider).name} key saved` }
    try {
      const t: Targets = { commands: allCommands(), widgets: widgets() }
      return await route(text, ctx, t, {
        ep,
        provider: decisionProvider(s.provider).name,
        timeoutMs: ROUTE_TIMEOUT_MS,
        // choices that depend on the moment (e.g. which subfolder)
        options: (name, param) => commandOptions(name, param, text),
      })
    } catch (err) {
      // never block the person: on any failure the agent takes it, and the window says why
      const e = err as Error
      const name = decisionProvider(s.provider).name
      if (e.name === 'TimeoutError') return { kind: 'agent', error: `${name} didn’t answer within ${ROUTE_TIMEOUT_MS / 1000} seconds` }
      return { kind: 'agent', error: vaultOn() ? `your vault couldn’t reach ${name} (${e.message})` : e.message }
    }
  })
}
