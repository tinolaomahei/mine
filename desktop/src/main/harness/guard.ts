import { app } from 'electron'

// Claude Code runs as the person, so it could reach mine's own folder: the
// encrypted secrets and the key that unlocks them (Local State, via DPAPI or
// libsecret), which includes the approvals signing key, or rewrite approvals,
// permissions and connections. These deny rules keep its file tools, and the
// shell commands Claude Code can read (cat, head, tail, redirects), out of
// mine's data folder. mine's MCP tools still work: they run in their own process.
// It isn't a hard boundary: a script the agent runs can still get there, so
// Bash stays behind the person's OK (main/permissions.ts). Passed inline,
// never as a file, so there's nothing for an agent to edit.

/** A path the way Claude Code's Read and Edit rules want it: //c/Users/... on Windows, //Users/... elsewhere. */
export function rulePath(p: string) {
  const posix = p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`)
  return `/${posix.replace(/\/+$/, '')}`
}

/** The --settings JSON for every Claude Code run on this computer. */
export function claudeSettings(): string {
  const data = rulePath(app.getPath('userData'))
  return JSON.stringify({ permissions: { deny: [`Read(${data}/**)`, `Edit(${data}/**)`] } })
}
