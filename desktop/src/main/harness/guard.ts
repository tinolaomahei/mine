import { app } from 'electron'
import { readdirSync, statSync } from 'fs'
import { join } from 'path'

// Claude Code runs as the person, so it could reach mine's own folder: the
// encrypted secrets and the key that unlocks them (Local State, via DPAPI or
// libsecret), which includes the approvals signing key, or rewrite approvals,
// permissions and connections. These deny rules keep its file tools, and the
// shell commands Claude Code can read (cat, head, tail, redirects), out of
// mine's data folder. mine's MCP tools still work: they run in their own process.
// It isn't a hard boundary: a script the agent runs can still get there, so
// Bash stays behind the person's OK (main/permissions.ts). Passed inline,
// never as a file, so there's nothing for an agent to edit.
//
// The one way in is widgets/: an agent may read and edit the person's widgets
// there. Approval is a hash over every file in a widget's folder (widgets.ts),
// so any change it makes waits for the person's Approve before it runs again.
// Deny always beats allow in Claude Code, so instead of denying the whole
// folder, everything else in it is denied by name.

/** Open to agents' file tools. */
const OPEN = new Set(['widgets'])

/** Denied whether or not they're there yet, so one made mid-run is still shut. */
const ALWAYS = [
  'Local State', 'secrets.json', 'approvals.json', 'permissions.json', 'connections.json', 'settings.json',
  'computers.json', 'kits.json', 'remote-runs.json', 'events.json', 'collections.json', 'screens.json', 'team.json',
  'kept-files.json',
  'mcp.json', 'connection-grants.json', 'data', 'files', 'commands', 'conversations', 'themes', 'jobs', 'mobile',
]

/** A path the way Claude Code's Read and Edit rules want it: //c/Users/... on Windows, //Users/... elsewhere. */
export function rulePath(p: string) {
  const posix = p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`)
  return `/${posix.replace(/\/+$/, '')}`
}

/** The --settings JSON for every Claude Code run on this computer. */
export function claudeSettings(): string {
  const root = app.getPath('userData')
  const data = rulePath(root)
  let there: string[] = []
  try {
    there = readdirSync(root)
  } catch {
    /* not made yet: the fixed list still holds */
  }
  const shut = [...new Set([...ALWAYS, ...there])].filter((n) => !OPEN.has(n))
  const deny = shut.flatMap((n) => {
    let dir = true
    try {
      dir = statSync(join(root, n)).isDirectory()
    } catch {
      /* not there yet: shut it either way */
    }
    const p = `${data}/${n}`
    const rules = [`Read(${p})`, `Edit(${p})`]
    return dir ? [...rules, `Read(${p}/**)`, `Edit(${p}/**)`] : rules
  })
  return JSON.stringify({ permissions: { deny } })
}
