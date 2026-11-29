// A computer's kit: what an agent there needs to do real work without this
// computer, even with the laptop shut. Each connection in it reaches its
// service from that computer directly, with a sign-in of that computer's own
// (or, for details that can't be signed in twice, a copy the person chose to
// make). See main/remote/kit.ts.

/** What a run going on its own may do with a connection: only look, or change things too. */
export type KitMode = 'read' | 'change'

export type KitItem = {
  connection: string
  name: string
  /** signed-in: a grant of that computer's own. copied: details the person pasted here, copied there. gh: the GitHub CLI's token. */
  how: 'signed-in' | 'copied' | 'gh'
  mode: KitMode
  addedAt: number
  /** How many of its tools only read (the rest change things). */
  readOnlyTools: number
}

export type Kit = {
  computer: string
  items: KitItem[]
  /** Claude Code's own sign-in for that computer (from `claude setup-token`) is there. */
  agent: boolean
}

export type KitsState = Record<string, Kit>
