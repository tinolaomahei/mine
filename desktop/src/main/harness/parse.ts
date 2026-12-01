import type { OutputFormat } from './registry'

// Each harness speaks its own stream format. A parser turns one line of it into
// the few things mine cares about: text, tool calls (with their input and
// result), a session handle, an end.

import type { TaskStatus } from '@shared/ipc'

export type Parsed =
  | { type: 'session'; ref: string }
  | { type: 'delta'; text: string }
  /** `parent`: the subagent call (its tool call id) this was made inside, if any. */
  | { type: 'tool'; id: string; name: string; input?: unknown; parent?: string }
  | { type: 'tool-output'; id: string; text: string }
  | { type: 'tool-end'; id: string; ok: boolean; output?: string }
  /** A subagent's progress, keyed by the tool call that started it. Fields are only what changed. */
  | { type: 'task'; id: string; status?: TaskStatus; kind?: string; about?: string; doing?: string; said?: string; report?: string; uses?: number }
  | { type: 'commands'; names: string[] }
  | { type: 'context'; used?: number; window?: number }
  | { type: 'compacting'; on: boolean }
  | { type: 'compacted'; trigger: 'auto' | 'manual'; before?: number; after?: number }
  | { type: 'final'; text: string }
  | { type: 'error'; message: string }

export type Parser = (line: string) => Parsed[]

type Json = Record<string, any>

function json(line: string): Json | undefined {
  const t = line.trim()
  if (!t.startsWith('{')) return undefined
  try {
    return JSON.parse(t)
  } catch {
    return undefined
  }
}

/** Tool results arrive as a string or as content blocks; flatten to text. */
function text(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content
      .map((c) => (typeof c === 'string' ? c : c?.type === 'text' ? String(c.text ?? '') : c?.type ? `[${c.type}]` : ''))
      .join('')
  return content == null ? '' : JSON.stringify(content)
}

function taskStatus(s: unknown): TaskStatus {
  if (s === 'completed') return 'done'
  if (s === 'failed') return 'error'
  if (s === 'running' || s === 'pending') return 'running'
  return 'stopped'
}

const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : undefined)

/** What a model call's usage says the thread takes up: everything it was sent, and what it wrote back. */
function contextOf(u: Json | undefined): number | undefined {
  if (!u) return undefined
  const sum = (num(u.input_tokens) ?? 0) + (num(u.cache_read_input_tokens) ?? 0) + (num(u.cache_creation_input_tokens) ?? 0) + (num(u.output_tokens) ?? 0)
  return sum > 0 ? sum : undefined
}

/** Claude Code: `-p --output-format stream-json --verbose --include-partial-messages` */
function claude(): Parser {
  let wrote = false
  let model: string | undefined
  return (line) => {
    const e = json(line)
    if (!e) return []
    if (e.type === 'system' && e.subtype === 'init') {
      model = typeof e.model === 'string' ? e.model : undefined
      const out: Parsed[] = e.session_id ? [{ type: 'session', ref: e.session_id }] : []
      // the ones only its own terminal can run are no use here
      const terminal = new Set<string>(Array.isArray(e.terminal_slash_commands) ? e.terminal_slash_commands : [])
      if (Array.isArray(e.slash_commands))
        out.push({ type: 'commands', names: e.slash_commands.filter((n: unknown): n is string => typeof n === 'string' && !terminal.has(n) && !n.startsWith('__')) })
      return out
    }
    // compacting: Claude Code does it on its own as the context fills, or when sent /compact
    if (e.type === 'system' && e.subtype === 'status') {
      if (e.status === 'compacting') return [{ type: 'compacting', on: true }]
      if (e.compact_result !== undefined) return [{ type: 'compacting', on: false }]
      return []
    }
    if (e.type === 'system' && e.subtype === 'compact_boundary') {
      const m = e.compact_metadata ?? {}
      const after = num(m.post_tokens)
      return [
        { type: 'compacted', trigger: m.trigger === 'manual' ? 'manual' : 'auto', before: num(m.pre_tokens), after },
        ...(after !== undefined ? [{ type: 'context' as const, used: after }] : []),
      ]
    }
    if (e.type === 'system' && typeof e.tool_use_id === 'string') {
      const id = e.tool_use_id
      const uses = typeof e.usage?.tool_uses === 'number' ? e.usage.tool_uses : undefined
      if (e.subtype === 'task_started')
        return [{ type: 'task', id, status: 'running', kind: e.subagent_type ?? e.task_type, about: e.description }]
      if (e.subtype === 'task_progress') return [{ type: 'task', id, doing: e.description, uses }]
      if (e.subtype === 'task_notification')
        return [{ type: 'task', id, status: taskStatus(e.status), report: e.summary, uses }]
      return []
    }
    // a subagent at work: its tool calls (under the call that started it) and what it last said
    if (e.parent_tool_use_id) {
      const parent = String(e.parent_tool_use_id)
      if (e.type === 'assistant') {
        const content: Json[] = e.message?.content ?? []
        const out: Parsed[] = content
          .filter((c) => c.type === 'tool_use')
          .map((c) => ({ type: 'tool', id: c.id, name: c.name, input: c.input, parent }))
        const said = content
          .filter((c) => c.type === 'text' && c.text)
          .map((c) => String(c.text))
          .join('\n\n')
          .trim()
        if (said) out.push({ type: 'task', id: parent, said })
        return out
      }
      if (e.type === 'user')
        return (Array.isArray(e.message?.content) ? e.message.content : [])
          .filter((c: Json) => c.type === 'tool_result')
          .map((c: Json) => ({ type: 'tool-end', id: c.tool_use_id, ok: !c.is_error, output: text(c.content) }))
      return []
    }
    if (e.type === 'stream_event') {
      const ev = e.event ?? {}
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use')
        return [{ type: 'tool', id: ev.content_block.id, name: ev.content_block.name ?? 'tool' }]
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'text' && wrote)
        return [{ type: 'delta', text: '\n\n' }]
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
        wrote = true
        return [{ type: 'delta', text: ev.delta.text }]
      }
      return []
    }
    // the complete assistant message carries each tool call's full input, and how big the thread is now
    if (e.type === 'assistant') {
      const out: Parsed[] = (e.message?.content ?? [])
        .filter((c: Json) => c.type === 'tool_use')
        .map((c: Json) => ({ type: 'tool', id: c.id, name: c.name, input: c.input }))
      // a local command's reply (/context, /cost) is made up, and its usage is all zeros
      const used = e.message?.model === '<synthetic>' ? undefined : contextOf(e.message?.usage)
      if (used !== undefined) out.push({ type: 'context', used })
      return out
    }
    if (e.type === 'user')
      return (Array.isArray(e.message?.content) ? e.message.content : [])
        .filter((c: Json) => c.type === 'tool_result')
        .map((c: Json) => ({ type: 'tool-end', id: c.tool_use_id, ok: !c.is_error, output: text(c.content) }))
    if (e.type === 'result') {
      const usage: Json = e.modelUsage ?? {}
      const window = num(model ? usage[model]?.contextWindow : undefined) ?? Math.max(0, ...Object.values(usage).map((u) => num((u as Json)?.contextWindow) ?? 0))
      const out: Parsed[] = window ? [{ type: 'context', window }] : []
      if (e.is_error) return [...out, { type: 'error', message: String(e.result ?? e.errors?.[0] ?? e.subtype ?? 'Claude Code failed') }]
      return wrote ? out : [...out, { type: 'final', text: String(e.result ?? '') }]
    }
    return []
  }
}

/** Pi: `-p --mode json` */
function pi(): Parser {
  let wrote = false
  return (line) => {
    const e = json(line)
    if (!e) return []
    if (e.type === 'message_update') {
      const m = e.assistantMessageEvent ?? {}
      if (m.type === 'text_start' && wrote) return [{ type: 'delta', text: '\n\n' }]
      if (m.type === 'text_delta' && m.delta) {
        wrote = true
        return [{ type: 'delta', text: String(m.delta) }]
      }
      return []
    }
    if (e.type === 'tool_execution_start') return [{ type: 'tool', id: e.toolCallId, name: e.toolName, input: e.args }]
    if (e.type === 'tool_execution_update') return [{ type: 'tool-output', id: e.toolCallId, text: text(e.partialResult?.content) }]
    if (e.type === 'tool_execution_end')
      return [{ type: 'tool-end', id: e.toolCallId, ok: !e.isError, output: text(e.result?.content) }]
    if (e.type === 'message_end' && e.message?.role === 'assistant' && e.message?.stopReason === 'error')
      return [{ type: 'error', message: String(e.message.errorMessage ?? 'The model returned an error') }]
    return []
  }
}

/** Codex: `exec --json` */
function codex(): Parser {
  return (line) => {
    const e = json(line)
    if (!e) return []
    if (e.type === 'thread.started' && e.thread_id) return [{ type: 'session', ref: e.thread_id }]
    const item = e.item ?? {}
    if (e.type === 'item.started' && item.type === 'command_execution')
      return [{ type: 'tool', id: item.id, name: 'shell', input: { command: item.command } }]
    if (e.type === 'item.completed' && item.type === 'command_execution')
      return [{ type: 'tool-end', id: item.id, ok: item.exit_code === 0, output: item.aggregated_output }]
    if (e.type === 'item.completed' && item.type === 'agent_message' && item.text)
      return [{ type: 'delta', text: String(item.text) + '\n\n' }]
    if (e.type === 'error' || e.type === 'turn.failed')
      return [{ type: 'error', message: String(e.message ?? e.error?.message ?? 'Codex failed') }]
    return []
  }
}

export function parserFor(format: OutputFormat): Parser | undefined {
  if (format === 'claude-stream') return claude()
  if (format === 'pi-json') return pi()
  if (format === 'codex-json') return codex()
  return undefined
}
