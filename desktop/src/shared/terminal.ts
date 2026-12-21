// The terminal drawer: the person's own shells, run in mine's window.
// Only the person types into one. Agents can open, switch and close the
// drawer with commands, never write to a shell (that would be a way round
// approving the exact program a local source runs).

export type ShellKind = 'pwsh' | 'powershell' | 'cmd' | 'gitbash' | 'wsl' | 'zsh' | 'bash' | 'fish' | 'nu' | 'sh' | 'ssh'

/** A shell mine found on this computer, or one of the person's other computers over ssh. */
export type ShellInfo = {
  /** Fixed: pwsh, powershell, cmd, gitbash, wsl:Ubuntu, zsh, ssh:devbox… */
  id: string
  name: string
  kind: ShellKind
}

/** A terminal app of its own (Rio, Windows Terminal) that a folder can be opened in. */
export type OutsideTerminal = { id: string; name: string }

export type TerminalsInfo = {
  shells: ShellInfo[]
  outside: OutsideTerminal[]
  /** The shell a new tab opens with: the person's pick, or the best one here. */
  preferred: string
}

export type TerminalStarted = { id: string; shell: ShellInfo; cwd: string }

export type TerminalExit = { id: string; code: number }
