import { spawn, type ChildProcess } from 'node:child_process'
import type { Answer, HarnessId, SignInState } from '@shared/ipc'
import { detectHarnesses } from './detect'
import { killTree } from './procs'
import { adapter } from './registry'
import { launchFor } from './resolve'

// Signing an agent back in when its login runs out. Claude Code's /login only
// works in its own terminal, but `claude auth login` runs without one: it opens
// the browser, prints the page's address in case it didn't, and takes a pasted
// code on stdin when the browser can't hand one back by itself. mine runs that,
// and shows the person what it says.

/** How each agent signs in without a terminal. */
const LOGIN: Partial<Record<HarnessId, string[]>> = { claude: ['auth', 'login'] }

let child: ChildProcess | undefined
let now: SignInState = { state: 'idle' }
let tell: (s: SignInState) => void = () => {}

const set = (s: SignInState) => {
  now = s
  tell(s)
}

export const signInState = () => now
export const onSignIn = (cb: (s: SignInState) => void) => void (tell = cb)

/** Start signing in. One at a time: starting again starts over. */
export async function signIn(harness: HarnessId): Promise<Answer> {
  const argv = LOGIN[harness]
  const a = adapter(harness)
  if (!argv) return { ok: false, error: `mine can’t sign ${a.name} in. Sign in from a terminal.` }
  const info = (await detectHarnesses()).find((h) => h.id === harness)
  const launched = info?.path ? launchFor(info.path) : undefined
  if (!info?.found || !launched) return { ok: false, error: `${a.name} isn’t installed on this computer any more.` }

  cancelSignIn()
  const proc = spawn(launched.file, [...launched.prefix, ...argv], {
    env: { ...process.env, ...launched.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child = proc
  set({ state: 'waiting', harness })

  let said = ''
  const read = (chunk: string) => {
    if (child !== proc) return
    said = (said + chunk).slice(-4000)
    const url = said.match(/https:\/\/\S+/)?.[0]
    const asks = /paste (the )?code/i.test(said)
    if (now.state === 'waiting' && (url !== now.url || asks !== !!now.asks)) set({ state: 'waiting', harness, url, asks })
  }
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', read)
  proc.stderr.setEncoding('utf8')
  proc.stderr.on('data', read)
  proc.stdin.on('error', () => {})
  proc.on('error', (err) => {
    if (child !== proc) return
    child = undefined
    set({ state: 'failed', harness, message: `Couldn’t start ${a.name}: ${err.message}` })
  })
  proc.on('close', (code) => {
    if (child !== proc) return
    child = undefined
    if (code === 0) return set({ state: 'done', harness })
    // what it said last, without the address and prompt it printed at the start
    const tail = said
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^https:\/\//.test(l) && !/paste code|opening browser|didn.t open/i.test(l))
      .slice(-3)
      .join('\n')
    set({ state: 'failed', harness, message: tail || `Signing in didn’t finish (${a.name} exited with code ${code}).` })
  })
  return { ok: true, value: undefined }
}

/** The code from the sign-in page. It goes only to the agent's own sign-in, never anywhere else. */
export function signInCode(code: string): Answer {
  const c = String(code ?? '').trim()
  if (!child || now.state !== 'waiting') return { ok: false, error: 'Nothing is waiting for a code.' }
  if (!c || c.length > 4000 || /[\r\n]/.test(c)) return { ok: false, error: 'That doesn’t look like a sign-in code.' }
  child.stdin?.write(`${c}\n`)
  return { ok: true, value: undefined }
}

export function cancelSignIn() {
  const proc = child
  child = undefined
  if (proc?.pid) killTree(proc.pid)
  if (now.state !== 'idle') set({ state: 'idle' })
}
