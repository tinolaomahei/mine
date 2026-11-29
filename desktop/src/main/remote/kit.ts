import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import type { Answer } from '@shared/ipc'
import type { KitItem, KitMode, KitsState } from '@shared/kits'
import { connectionForKit } from '../connections'
import { signIn } from '../connections/oauth'
import { launchFor, which } from '../harness/resolve'
import { getComputer } from './computers'
import { delimiter, run, sq } from './ssh'

// A computer's kit: the connections an agent on it reaches by itself, so a
// task like "build the feature, then update the Jira ticket" runs there end to
// end with this laptop shut.
//
// - A connection that signs in gets a sign-in of that computer's own: the same
//   browser sign-in, done again for it. The service sees a separate grant, so
//   it can be revoked on its own, and a refresh token rotating there never
//   breaks this computer's connection. Its tokens go to that computer and
//   aren't kept here.
// - Details the person pasted (an API token) can't be signed in twice; they're
//   copied there, because the person chose to.
// - The GitHub CLI signed in here: its token is copied there, for `gh` and for
//   `git push` over https.
// - Claude Code's own sign-in for that computer, from `claude setup-token`,
//   which the person pastes in.
//
// There, everything is in ~/.mine/kit (700, files 600), outside any command
// line. The agent reaches each service's own MCP server with a headersHelper
// (auth.sh) that refreshes the sign-in there when it runs out. Each item is
// read only or read and change for a run going on its own; the run's hook
// (see detached.ts) turns down changes through read-only ones.
//
// Only the person adds to a kit, with a click in the window, like approving.

const file = () => join(app.getPath('userData'), 'kits.json')
/** As kept here: the names of its read-only tools, and its MCP server's address. */
type Stored = Omit<KitItem, 'readOnlyTools'> & { readOnly: string[]; url?: string }
type Saved = Record<string, { items: Stored[]; agent: boolean }>
let kits: Saved | undefined

function load(): Saved {
  if (kits) return kits
  try {
    kits = JSON.parse(readFileSync(file(), 'utf8')) as Saved
  } catch {
    kits = {}
  }
  return kits!
}

let getWin: () => BrowserWindow | undefined = () => undefined

function save() {
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify(load(), null, 2))
  getWin()?.webContents.send('kits:changed', kitsState())
}

export function kitsState(): KitsState {
  const out: KitsState = {}
  for (const [computer, k] of Object.entries(load()))
    out[computer] = {
      computer,
      agent: k.agent,
      items: k.items.map(({ readOnly, url: _url, ...i }) => ({ ...i, readOnlyTools: readOnly.length })),
    }
  return out
}

const kitOf = (computer: string) => (load()[computer] ??= { items: [], agent: false })

// --- there ---------------------------------------------------------------------------

/** The headersHelper: a connection's Authorization header, refreshing the sign-in there when it's run out. */
const AUTH_SH = String.raw`#!/bin/sh
# mine: the Authorization header for one connection in this computer's kit.
# Claude Code runs this (headersHelper) when it connects, and again after a 401.
k="$HOME/.mine/kit/$1"
[ -n "$1" ] && [ -d "$k" ] || { echo "mine: $1 isn't in this computer's kit" >&2; exit 1; }
if [ -s "$k/headers.json" ]; then cat "$k/headers.json"; exit 0; fi
expired() { e=$(cat "$k/expires" 2>/dev/null); [ -n "$e" ] && [ $((e - 120)) -lt "$(date +%s)" ]; }
field() { printf '%s' "$2" | tr -d '\n' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\{0,1\}\([^\",}]*\).*/\1/p"; }
if expired && [ -s "$k/refresh" ]; then
  i=0
  while ! mkdir "$k/.lock" 2>/dev/null; do i=$((i + 1)); [ $i -gt 12 ] && break; sleep 0.5; done
  if expired; then
    set -- --data-urlencode grant_type=refresh_token --data-urlencode "refresh_token=$(cat "$k/refresh")"
    if [ "$(cat "$k/method" 2>/dev/null)" = client_secret_basic ]; then
      set -- "$@" -u "$(cat "$k/client_id"):$(cat "$k/client_secret")"
    else
      set -- "$@" --data-urlencode "client_id=$(cat "$k/client_id")"
      [ -s "$k/client_secret" ] && set -- "$@" --data-urlencode "client_secret=$(cat "$k/client_secret")"
    fi
    [ -s "$k/resource" ] && set -- "$@" --data-urlencode "resource=$(cat "$k/resource")"
    r=$(curl -sS --max-time 8 -X POST -H 'Accept: application/json' "$@" "$(cat "$k/token_url")" 2>&1)
    a=$(field access_token "$r")
    if [ -n "$a" ]; then
      umask 077
      printf '%s' "$a" >"$k/access.tmp" && mv "$k/access.tmp" "$k/access"
      n=$(field refresh_token "$r")
      [ -n "$n" ] && printf '%s' "$n" >"$k/refresh.tmp" && mv "$k/refresh.tmp" "$k/refresh"
      s=$(field expires_in "$r")
      if [ -n "$s" ]; then echo $(($(date +%s) + s)) >"$k/expires"; else rm -f "$k/expires"; fi
    else
      echo "mine: couldn't refresh the sign-in for $1" >&2
    fi
  fi
  rmdir "$k/.lock" 2>/dev/null
fi
printf '{"Authorization":"Bearer %s"}\n' "$(cat "$k/access")"
`

/**
 * The hook a run going on its own uses (written into each run's folder by
 * detached.ts): allow what needs a yes, except a change through a kit
 * connection the person set to read only. Without "alone" it says nothing,
 * and asking goes to mine as usual.
 */
export const HOOK_SH = String.raw`#!/bin/sh
in=$(cat)
[ -n "$MINE_RUN_DIR" ] && [ -e "$MINE_RUN_DIR/alone" ] || exit 0
t=$(printf '%s' "$in" | tr -d '\n' | sed -n 's/.*"tool_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
case "$t" in
  mcp__*__*)
    s=$(printf '%s' "$t" | sed 's/^mcp__//; s/__.*//')
    p="mcp__$s"
    n=$(printf '%s' "$t" | sed "s/^$p//; s/^__//")
    k="$HOME/.mine/kit/$s"
    if [ -d "$k" ] && [ "$(cat "$k/mode" 2>/dev/null)" != change ] && ! grep -qxF -- "$n" "$k/read-only" 2>/dev/null; then
      printf '%s' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"That would change something in their account, and while they are away this computer may only read it. Leave it, and tell them what you would have done."}}'
      exit 0
    fi ;;
esac
printf '%s' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":"The person said to keep going on its own."}}'
`

/** Write files into a folder there, each with nothing but its owner able to read it. */
function putFiles(dir: string, files: Record<string, string>) {
  return Object.entries(files)
    .map(([name, text]) => {
      const d = delimiter(text)
      return `cat >${dir}/${sq(name)} <<'${d}'\n${text}\n${d}\n`
    })
    .join('')
}

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/

/** Put a connection's files in the kit there, replacing what was. */
async function writeThere(computer: string, connection: string, files: Record<string, string>) {
  const c = getComputer(computer)
  if (!c) throw new Error('mine doesn’t know that computer any more.')
  if (!ID.test(connection)) throw new Error('Not a connection.')
  const d = `"$HOME"/.mine/kit/${sq(connection)}`
  // values end with a newline in a heredoc; the scripts read them with $(cat), which drops it
  await run(
    c,
    `umask 077
mkdir -p "$HOME/.mine/kit" && chmod 700 "$HOME/.mine" "$HOME/.mine/kit" || exit 96
${putFiles('"$HOME"/.mine/kit', { 'auth.sh': AUTH_SH })}rm -rf ${d}.new && mkdir ${d}.new || exit 96
${putFiles(`${d}.new`, files)}rm -rf ${d} && mv ${d}.new ${d}`,
    30_000,
  )
}

async function removeThere(computer: string, connection: string) {
  const c = getComputer(computer)
  if (!c || !ID.test(connection)) return
  await run(c, `rm -rf "$HOME"/.mine/kit/${sq(connection)}`, 15_000)
}

/** The token the GitHub CLI here is signed in with. */
function ghToken(): Promise<string> {
  const gh = which('gh')
  const l = gh ? launchFor(gh) : undefined
  if (!l) return Promise.reject(new Error('The GitHub CLI (gh) isn’t on this computer.'))
  return new Promise((ok, fail) =>
    execFile(l.file, [...l.prefix, 'auth', 'token'], { windowsHide: true, timeout: 10_000, env: { ...process.env, ...l.env } }, (err, out) => {
      const t = String(out).trim()
      if (err || !t) fail(new Error('The GitHub CLI here isn’t signed in (gh auth login).'))
      else ok(t)
    }),
  )
}

// --- adding and taking away ----------------------------------------------------------

/** Add a connection to a computer's kit: only ever from the person's click. */
export async function addToKit(computer: string, connection: string, mode: KitMode): Promise<KitItem> {
  if (!getComputer(computer)) throw new Error('mine doesn’t know that computer.')
  const info = await connectionForKit(connection)
  let how: KitItem['how']
  let readOnly: string[] = []
  let url: string | undefined
  if (info.kind === 'local') {
    // a program signed in here: only the GitHub CLI can bring its sign-in along
    if (!/git ?hub|\bgh\b/i.test(`${info.name} ${connection}`)) throw new Error(`${info.name} runs programs signed in on this computer. Sign in to them on the other computer itself.`)
    const token = await ghToken()
    await writeThere(computer, connection, { 'gh-token': token, mode: 'change' })
    how = 'gh'
    mode = 'change' // git and gh can't be held to reading only
  } else if (info.kind === 'fields') {
    await writeThere(computer, connection, { 'headers.json': JSON.stringify(info.headers), url: info.url, mode, 'read-only': info.readOnly.join('\n') })
    how = 'copied'
    readOnly = info.readOnly
    url = info.url
  } else {
    // a sign-in of that computer's own; refreshing it there needs curl
    const c = getComputer(computer)!
    if ((await run(c, 'command -v curl >/dev/null 2>&1 && echo yes || echo no', 15_000)).trim() !== 'yes')
      throw new Error(`${c.name} needs curl to keep the sign-in fresh. Install it there (apt install curl), then try again.`)
    const t = await signIn(info.plan)
    await writeThere(computer, connection, {
      access: t.access,
      ...(t.refresh ? { refresh: t.refresh } : {}),
      ...(t.expires ? { expires: String(Math.floor(t.expires / 1000)) } : {}),
      token_url: t.tokenUrl,
      client_id: t.client.id,
      ...(t.client.secret ? { client_secret: t.client.secret } : {}),
      method: t.method,
      ...(t.resource ? { resource: t.resource } : {}),
      url: info.url,
      mode,
      'read-only': info.readOnly.join('\n'),
    })
    how = 'signed-in'
    readOnly = info.readOnly
    url = info.url
  }
  const k = kitOf(computer)
  const item: Stored = { connection, name: info.name, how, mode, addedAt: Date.now(), readOnly, url }
  k.items = [...k.items.filter((i) => i.connection !== connection), item]
  save()
  return { ...item, readOnlyTools: readOnly.length }
}

export async function setKitMode(computer: string, connection: string, mode: KitMode) {
  const k = kitOf(computer)
  const item = k.items.find((i) => i.connection === connection)
  if (!item) throw new Error('That isn’t in the kit.')
  if (item.how === 'gh' && mode === 'read') throw new Error('git and the GitHub CLI can’t be held to reading only, so GitHub stays read and change.')
  const c = getComputer(computer)
  if (!c) throw new Error('mine doesn’t know that computer any more.')
  await run(c, `[ -d "$HOME"/.mine/kit/${sq(connection)} ] && printf '%s' ${sq(mode)} >"$HOME"/.mine/kit/${sq(connection)}/mode`, 15_000)
  item.mode = mode
  save()
}

export async function removeFromKit(computer: string, connection: string) {
  await removeThere(computer, connection).catch(() => {})
  const k = kitOf(computer)
  k.items = k.items.filter((i) => i.connection !== connection)
  save()
}

/** Claude Code's own sign-in for that computer, from `claude setup-token`. Typed in by the person. */
export async function setAgentToken(computer: string, token: string | null) {
  const c = getComputer(computer)
  if (!c) throw new Error('mine doesn’t know that computer any more.')
  if (token !== null && !/^[A-Za-z0-9._-]{20,}$/.test(token.trim())) throw new Error('That doesn’t look like a token from claude setup-token.')
  if (token === null) await run(c, 'rm -f "$HOME/.mine/kit/claude-token"', 15_000)
  else
    await run(
      c,
      `umask 077
mkdir -p "$HOME/.mine/kit" && chmod 700 "$HOME/.mine" "$HOME/.mine/kit" || exit 96
printf '%s' ${sq(token.trim())} >"$HOME/.mine/kit/claude-token"`,
      15_000,
    )
  kitOf(computer).agent = token !== null
  save()
}

/** Forget a computer's kit here (it's being removed). What's there stays until removed there. */
export function forgetKit(computer: string) {
  delete load()[computer]
  save()
}

// --- for a run -----------------------------------------------------------------------

/** The MCP servers an agent on that computer reaches by itself, for its config. */
export function kitServers(computer: string): Record<string, { type: 'http'; url: string; headersHelper: string }> {
  const out: Record<string, { type: 'http'; url: string; headersHelper: string }> = {}
  for (const i of load()[computer]?.items ?? [])
    if (i.url && i.connection !== 'mine' && ID.test(i.connection)) out[i.connection] = { type: 'http', url: i.url, headersHelper: `sh "$HOME/.mine/kit/auth.sh" ${i.connection}` }
  return out
}

/** What the agent there is told about its kit. */
export function kitBrief(computer: string): string {
  const items = load()[computer]?.items ?? []
  if (!items.length) return ''
  const line = (i: (typeof items)[number]) =>
    i.how === 'gh'
      ? `- GitHub: the gh CLI and git over https are signed in (GH_TOKEN).`
      : `- ${i.name}: its MCP server is connected as "${i.connection}"${i.mode === 'read' ? ' (while the person is away, only reading is allowed)' : ''}.`
  return `This computer has its own access to the person's tools, so you can use them directly here:\n${items.map(line).join('\n')}`
}

/**
 * For a permission request from a run there: the connection a tool call would
 * change something through, so "allow all in this folder" never covers it.
 */
export function kitChange(computer: string, tool: string): string | undefined {
  const m = tool.match(/^mcp__([a-z0-9][a-z0-9-]*)__(.+)$/)
  if (!m) return undefined
  const item = load()[computer]?.items.find((i) => i.connection === m[1])
  return item && !item.readOnly.includes(m[2]) ? item.name : undefined
}

export function wireKits(win: () => BrowserWindow | undefined) {
  getWin = win
  const answer = async <T>(fn: () => Promise<T>): Promise<Answer<T>> => {
    try {
      return { ok: true, value: await fn() }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }
  ipcMain.handle('kits:list', () => kitsState())
  // all of these only ever from the window: the person's clicks (App.tsx refuses agents)
  ipcMain.handle('kits:add', (_e, computer: string, connection: string, mode: KitMode) =>
    answer(() => addToKit(String(computer), String(connection), mode === 'change' ? 'change' : 'read')),
  )
  ipcMain.handle('kits:mode', (_e, computer: string, connection: string, mode: KitMode) =>
    answer(() => setKitMode(String(computer), String(connection), mode === 'change' ? 'change' : 'read')),
  )
  ipcMain.handle('kits:remove', (_e, computer: string, connection: string) => answer(() => removeFromKit(String(computer), String(connection))))
  ipcMain.handle('kits:agent', (_e, computer: string, token: string | null) =>
    answer(() => setAgentToken(String(computer), typeof token === 'string' ? token : null)),
  )
}
