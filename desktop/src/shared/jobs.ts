// Jobs: long agent work that belongs to mine, not to a conversation. A job is a
// brief and a queue of items ("finish these three tickets one at a time"). mine's
// main process runs a worker agent for each item, keeps the job on disk, restarts
// a worker that dies from its last checkpoint, and only says "running" when it has
// heard from the worker lately (src/main/jobs.ts).

export type JobState =
  /** waiting for a free slot, or for the resources it needs */
  | 'queued'
  | 'running'
  /** it crashed too often in a short time; mine stopped restarting it and told the person */
  | 'stalled'
  /** the person (or an agent) paused it; never resumes on its own */
  | 'paused'
  /** every item is finished, and at least one waits on a person */
  | 'waiting'
  | 'done'
  | 'failed'
  | 'cancelled'

export type ItemState = 'pending' | 'running' | 'done' | 'failed' | 'waiting' | 'skipped'

/** Where a worker had got to: written by the agent at each step boundary. */
export type Checkpoint = {
  /** The step it's on, in a few words: "tests", "PR opened". */
  step: string
  /** What's done so far. */
  done: string
  /** What comes next. */
  next: string
  /** Things outside mine it made or uses: { branch, pr, ci, … }. */
  refs: Record<string, string>
  at: number
}

export type JobItem = {
  id: string
  title: string
  /** An outside key, like a ticket's: "ENG-142". */
  key?: string
  /** What to do for this one, beyond the brief. */
  detail?: string
  state: ItemState
  /** Why it failed, what it waits on, or how it ended. */
  note?: string
  checkpoint?: Checkpoint
  /** Workers started for it, restarts included. */
  attempts: number
  startedAt?: number
  endedAt?: number
}

/** A command run once a job ends, without a shell: { command, args, cwd? }. It asks the person first, like an agent's own shell command. */
export type Cleanup = { command: string; args: string[]; cwd?: string }

export type Job = {
  id: string
  title: string
  /** What the whole job is for, as the person put it. Every worker reads it. */
  brief: string
  items: JobItem[]
  state: JobState
  /** Why it's in that state: what it waits on, why it stalled or failed. */
  reason?: string
  /** How many items may run at once (1 = one at a time). */
  itemsAtOnce: number
  /** Counts against mine's limit on heavy jobs at once. */
  heavy: boolean
  /** What it holds while it runs (a docker stack, a port, a test suite); mine won't start another job that needs one of them. */
  resources: string[]
  cleanup: Cleanup[]
  /** The folder and agent it works with, fixed when it starts. */
  folder: string
  harness: string
  /** The screen it was started from, so its workers use that screen's connections. */
  screen: string | null
  /** Restarts after a crash, for the back-off (times). */
  crashes: number[]
  restarts: number
  createdAt: number
  startedAt?: number
  endedAt?: number
  /** Last time mine heard from any of its workers. */
  heartbeat?: number
}

export type JobLogLine = { seq: number; at: number; job: string; item?: string; kind: JobLogKind; text: string }
export type JobLogKind = 'state' | 'worker' | 'checkpoint' | 'item' | 'note' | 'restart' | 'watchdog' | 'cleanup'

/** What the window and agents see of a job: no secrets in it, but enough to tell what's really going on. */
export type JobView = Job & {
  /** Heard from in the watchdog window. "running" is only ever shown when this is true. */
  live: boolean
  /** Items whose worker is asking the person something right now. */
  asking: string[]
  /** What its workers are doing now, by item: the last tool or step. */
  doing: Record<string, string>
  log: JobLogLine[]
}

export type JobAction = 'pause' | 'resume' | 'cancel' | 'retry' | 'skip'

export type JobSettings = {
  /** Heavy jobs that may run at once, across all repos. Within one repo it's always one at a time. */
  concurrency: number
  /** Minutes without a heartbeat before the watchdog looks at a worker. */
  watchdogMinutes: number
  /** After mine restarts (or the computer does): carry on with jobs that were running, or wait for the person. */
  onStart: 'resume' | 'ask'
}

export const JOB_DEFAULTS: JobSettings = { concurrency: 4, watchdogMinutes: 10, onStart: 'resume' }

/** Crashes this close together stall a job, rather than restarting it again. */
export const CRASH_LIMIT = 3
export const CRASH_WINDOW_MS = 15 * 60_000

export const FINISHED: JobState[] = ['done', 'failed', 'cancelled', 'waiting']
export const ITEM_ENDED: ItemState[] = ['done', 'failed', 'waiting', 'skipped']

/** How a job's state reads to a person, honest about a quiet worker. */
export function jobStateText(j: Pick<JobView, 'state' | 'live' | 'asking'>): string {
  if (j.state === 'running' && j.asking.length) return 'waiting on you'
  if (j.state === 'running' && !j.live) return 'quiet'
  return (
    { queued: 'queued', running: 'running', stalled: 'stalled', paused: 'paused', waiting: 'waiting on a person', done: 'done', failed: 'failed', cancelled: 'cancelled' } as const
  )[j.state]
}

/** What a worker agent is told, on top of everything any agent in mine is told. */
export const WORKER_GUIDE = `You are a worker for a mine job: long work mine keeps going on its own, whether or not anyone is watching a conversation. Nobody reads this chat. mine reads only what you report with its job tools.

- Work on the one item you're given, and only that one. mine runs the next item itself.
- At every step boundary (branch made, code written, tests green, PR opened, CI passed), call job_checkpoint with step, done, next and refs (branch, pr, ci, anything outside mine you made). If you die, the next worker starts from your last checkpoint, so keep it exact.
- Make each step safe to run twice. Before doing a step, check whether it's already done (the branch exists, the PR is open, the commit is pushed) and carry on from there.
- When the item reaches its end state, call job_item with state "done" and a one-line note, then stop. Its end state is the one the brief names (for example "ready for human review"), not merging or shipping unless the brief says so.
- If you're blocked (a missing credential, no access, something only a person can decide), call job_item with state "failed" (can't be done) or "waiting" (a person must act), and say exactly what's needed in note. Then stop. Don't wait in the chat for an answer.
- job_log adds a line to the job's log when something worth knowing happens.
- Don't start other jobs, and don't call job_control on your own job.`

/** For the conversation's agent: how to use jobs. */
export const JOBS_GUIDE = `Long, multi-step work the person hands you ("finish these three tickets one at a time", "upgrade every service") goes in a mine job, not a background sub-agent: job_start with a brief, the items in order, and any resources it holds (a docker stack, a port) and cleanup to run when it ends. mine runs a worker agent per item in its own process, keeps the job on disk, restarts a dead worker from its last checkpoint, moves on to the next item without asking, survives the conversation closing and mine restarting, and tells the person when it stalls, fails, needs them or finishes. Say you've started it and that it carries on without this conversation.
To say what's running, use jobs_status or the jobs section below: never say a job is running unless mine reports it running with a recent heartbeat. job_control pauses, resumes, cancels, retries or skips; the person can do the same by voice.`
