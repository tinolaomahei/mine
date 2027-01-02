// The contract between the main process and the window. Everything the UI can
// ask of the machine goes through these types, and nothing else is exposed.

import type { DecisionsSettings, DecisionsStatus, DecisionsTest, RouteContext, RouteResult } from './decisions'
import type { Theme } from './theme'
import type { ThemeInfo } from './themes'
import type { ConnectionsState, GrantsState } from './connections'
import type { VaultState } from './vault'
import type { SharedScreen, ShareEvery, SharePlan, SharePushed, ShareState } from './share'
import type { AppCommandInfo, CommandEffect, CommandResult, CommandsState, FileFound, FileListing, FilePreview, FileSaved } from './commands'
import type { DiskEntry, MenuNode, Screen, WidgetInfo, WidgetMock } from './widgets'
import type { PermissionAsk, PermissionChoice, PermissionRule } from './permissions'
import type { Collection, CollectionItem, ExportPreview, ImportResult } from './collections'
import type { BackupExport, BackupImport } from './backup'
import type { EventName, EventsState } from './events'
import type { ComputersState, ComputerStatus } from './computers'
import type { KitItem, KitMode, KitsState } from './kits'
import type { JobAction, JobSettings, JobView } from './jobs'
import type { SpeechWord } from './speech-tidy'
import type { Team } from './team'
import type { TerminalExit, TerminalsInfo, TerminalStarted } from './terminal'

/** What a call that can fail answers. */
export type Answer<T = unknown> = { ok: true; value: T } | { ok: false; error: string }

export type HarnessId = 'pi' | 'claude' | 'codex' | 'gemini' | 'opencode' | 'goose' | 'cursor'

export type HarnessInfo = {
  id: HarnessId
  name: string
  vendor: string
  blurb: string
  found: boolean
  path?: string
  version?: string
  /** Output is parsed into a live stream (rather than plain text at the end). */
  streams: boolean
}

export type ThemePref = 'system' | 'light' | 'dark'

export type Settings = {
  harness: HarnessId | null
  /** Follow the OS, or force light or dark. */
  theme: ThemePref
  /** Folder the harness runs in. Agents read and write files relative to it. On another computer it's a location: ssh://<computer>/<path>. */
  workdir: string
  /** The last folder used on each computer ("this" for this one), so switching back lands there. */
  folders?: Record<string, string>
  /** The fast decisions layer. null (or missing) until the person has been asked. */
  decisions?: DecisionsSettings | null
  /** Always listening: the mic stays on and whatever the person says is picked up when they speak. */
  handsFree?: boolean
  /** The speech model in use (an id from Settings, Voice). Unset: Parakeet if it's here, otherwise Nemotron. */
  speechModel?: string
  /** The language to listen for, like 'en'. Unset: the model works it out, or English if it can't. */
  speechLanguage?: string
  /** The person's own words, each with the ways the speech model has written it, put back before anything is sent. */
  speechWords?: SpeechWord[]
  /** Take um, uh and the like out of what's said. On unless turned off. */
  dropFillers?: boolean
  /** Check GitHub for new versions and install them on restart. On unless turned off. */
  autoUpdate?: boolean
  /** The camera's name (as the system labels it) that widgets and stills use. Unset is the system's default. */
  camera?: string
  /** The microphone's name (as the system labels it) that voice and widgets use. Unset is the system's default. */
  microphone?: string
  /** The job engine: heavy jobs at once, the watchdog's patience, and what happens to running jobs after a restart. */
  jobs?: Partial<JobSettings>
  /** Offer a picture copied to the clipboard (a snip) for the next message. On unless turned off. */
  clipboardImages?: boolean
  /** Keep a copy of the files on messages in the person's vault, if it keeps files. On unless turned off. */
  keepFiles?: boolean
  /** The shell a new terminal tab opens with (a ShellInfo id). Unset: the best one here. */
  terminalShell?: string
}

/** A picture from the clipboard, kept as a PNG in the temp folder. */
export type ClipboardImage = { path: string; width: number; height: number }

/** Something going with a message, by its path on this computer. An image is one mine can preview. */
export type Attachment = {
  path: string
  name: string
  kind: 'image' | 'file' | 'folder'
  size?: number
  /** Its copy in the person's vault, for when it's no longer at its path (main/storage/kept.ts). */
  stored?: string
}

/** Copies of messages' files in the vault. can: whether the vault keeps files, null if it couldn't be asked. waiting: how many are still to go up. */
export type KeptFiles = { can: boolean | null; waiting: number; error?: string }

/** One of those copies, for the Files page. What it's called is only known from a conversation on this computer. */
export type KeptFile = {
  key: string
  size: number
  at: number
  name?: string
  path?: string
  conversation?: { id: string; title: string }
  /** Anyone with this can download it, until it ends. */
  link?: { url: string; expires: number }
  /** Not in the vault yet. */
  waiting?: boolean
}

/** What the person calls a conversation (null: back to its first message), and whether it's pinned. */
export type ConversationLabel = { title?: string | null; pinned?: boolean }

/** A past conversation with the words in it, and the first place they are. */
export type ConversationHit = { id: string; snippet: string; count: number }

/** Where mine is with updating itself from the latest GitHub release. */
export type UpdateState =
  | { state: 'off'; reason: string }
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'current'; checkedAt: number }
  /** manual: this copy can't replace itself (an unsigned Mac app), so it's a download. */
  | { state: 'available'; version: string; manual: boolean }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }

export type VoiceState = 'speaking' | 'decoding' | 'quiet'
export type HeardSpeech = { text: string; seconds: number }

/** Where the speech model in use stands. bytes is what's still to download. */
export type SpeechStatus =
  | { state: 'missing'; model: string; bytes: number }
  | { state: 'downloading'; model: string; bytes: number; received: number }
  /** streaming: it writes the words as they're said, rather than once the person stops. */
  | { state: 'ready'; model: string; streaming: boolean }
  | { state: 'error'; model: string; message: string }

/** A speech model mine can use (from Hugging Face), and where it stands on this computer. */
export type SpeechModel = {
  id: string
  label: string
  /** A line on what it's like. */
  about: string
  /** It writes the words as they're said, rather than once the person stops. */
  streaming: boolean
  bytes: number
  /** The languages it understands, as codes like 'en'. */
  languages: string[]
  /** It can tell which language it's hearing; otherwise it's told. */
  detects: boolean
  /** Converted for sherpa-onnx by someone other than its makers or sherpa-onnx's. */
  community: boolean
  /** Where its files come from, e.g. huggingface.co/<repo>. */
  source: string
  downloaded: boolean
  chosen: boolean
}

export type RunRequest = {
  runId: string
  prompt: string
  /** Harness-specific handle for continuing the same conversation. */
  sessionRef?: string
  /** The conversation's own agent and folder, so one in the background keeps them. Defaults to settings. */
  harness?: HarnessId
  workdir?: string
  /** The conversation it's in, so a run on another computer can be found again after mine restarts. */
  conversationId?: string
  /** The screen the conversation belongs to: the run works with its connections, whichever screen is in view. */
  screen?: string | null
  /** The name of the person's agent that's speaking, for when it asks them something. */
  as?: string
  /** On another computer: allow what needs a yes without asking ("keep going on your own"). Only ever the person's choice. */
  alone?: boolean
}

/** A run on another computer that carries on without mine, and what mine knows of it. */
export type DetachedInfo = { runId: string; conversationId?: string; computer: string; alone: boolean; startedAt: number }

/** Where a subagent the agent started has got to. */
export type TaskStatus = 'running' | 'done' | 'error' | 'stopped'

export type AgentEvent = { runId: string } & (
  | { type: 'session'; ref: string }
  | { type: 'delta'; text: string }
  /** A tool call started, or its input became known (same id). `parent`: the subagent call it was made inside. */
  | { type: 'tool'; id: string; name: string; input?: unknown; parent?: string }
  /** Live output so far (replaces earlier output). */
  | { type: 'tool-output'; id: string; text: string }
  | { type: 'tool-end'; id: string; ok: boolean; output?: string }
  /**
   * A subagent, keyed by the tool call that started it, and only what changed:
   * its kind and task, what it's doing now, what it last said, its report.
   */
  | { type: 'task'; id: string; status?: TaskStatus; kind?: string; about?: string; doing?: string; said?: string; report?: string; uses?: number }
  /** The slash commands the agent takes (Claude Code says so as it starts). */
  | { type: 'commands'; names: string[] }
  /** How full its context is, in tokens: what the thread uses now, and how much fits. Fields are only what's known. */
  | { type: 'context'; used?: number; window?: number }
  /** It's summarising the thread so far to free up context. */
  | { type: 'compacting'; on: boolean }
  /** It summarised the thread: on its own as it filled ('auto'), or because it was asked ('manual'). */
  | { type: 'compacted'; trigger: 'auto' | 'manual'; before?: number; after?: number }
  | { type: 'done' }
  | { type: 'error'; message: string }
  /** A run on another computer went out of reach (it keeps working there), or came back. */
  | { type: 'away'; away: boolean; computer: string }
)

/** Signing an agent back in (Claude Code's `claude auth login`), as it goes. */
export type SignInState =
  | { state: 'idle' }
  /** Waiting on the browser. `url`: the sign-in page, if the browser didn't open. `asks`: it wants a code pasted. */
  | { state: 'waiting'; harness: HarnessId; url?: string; asks?: boolean }
  | { state: 'done'; harness: HarnessId }
  | { state: 'failed'; harness: HarnessId; message: string }

/** Agents mine can sign back in without a terminal (main/harness/login.ts). */
export const canSignIn = (harness: HarnessId) => harness === 'claude'

/** An agent's error that signing in again fixes: an expired or missing login. */
export const needsSignIn = (message: string | undefined) =>
  !!message && /failed to authenticate|claude auth login|\/login\b|not logged in|oauth token (has )?expired|invalid api key|please run \/login/i.test(message)

export type ThemeState = {
  theme: Theme
  canUndo: boolean
  /** Set when theme.json is broken; the last good theme stays on screen. */
  error?: string
}

/** A saved conversation. Turns are the window's own shape; main only stores them. */
export type ConversationRecord = {
  id: string
  title: string
  /** The agent it was last talking to. */
  harness: HarnessId | null
  /** The folder it ran in. Claude Code sessions only resume from the same folder. */
  workdir: string
  createdAt: number
  updatedAt: number
  /** Session handles, so reopening continues the same threads: by harness, or "<agent id>@<harness>" for one of the person's agents. */
  sessions: Record<string, string>
  turns: unknown[]
  /** The person's own name for it. Without one, title is its first message. */
  named?: string
  pinned?: boolean
  /** The screen it was started on. Its agent uses that screen's connections. */
  screen?: string
}

export type ConversationSummary = Pick<ConversationRecord, 'id' | 'title' | 'harness' | 'workdir' | 'createdAt' | 'updatedAt'> & {
  messages: number
  pinned?: boolean
  /** The workspace it belongs to. */
  screen?: string
}

export type Unsubscribe = () => void

import type { BusEvent } from './bus'
import type { MobileState } from './mobile'

export interface MineApi {
  platform: 'win32' | 'darwin' | 'linux' | (string & {})
  harness: {
    detect(): Promise<HarnessInfo[]>
  }
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
    pickWorkdir(): Promise<Settings>
    /** Puts the working folder's path on the clipboard and answers it. */
    copyWorkdir(): Promise<string>
    /** The folder picker on its own: answers a folder, or null, and changes nothing. */
    pickFolder(from?: string): Promise<string | null>
    /** Work in a folder, if it's still there. */
    useWorkdir(folder: string): Promise<Answer<Settings>>
    onChange(cb: (s: Settings) => void): Unsubscribe
  }
  conversations: {
    list(): Promise<ConversationSummary[]>
    /** null if it's gone. workdirExists says whether its folder is still there. */
    get(id: string): Promise<{ record: ConversationRecord; workdirExists: boolean } | null>
    save(record: ConversationRecord): Promise<void>
    remove(id: string): Promise<void>
    /** Rename or pin a saved one. false if it isn't saved yet. */
    label(id: string, label: ConversationLabel): Promise<boolean>
    /** Look through what was said in all of them. */
    search(query: string): Promise<ConversationHit[]>
    /** Save one as a file, where the person picks. body: Markdown, or HTML for a PDF. null if they changed their mind. */
    export(title: string, format: 'markdown' | 'pdf', body: string): Promise<Answer<string | null>>
  }
  /** Files, pictures and folders for a message (main/attachments.ts). */
  attachments: {
    /** Let the person choose some. */
    pick(folder?: boolean): Promise<{ files: Attachment[]; error?: string }>
    describe(paths: string[]): Promise<{ files: Attachment[]; error?: string }>
    /** Keep something that has no path (a picture dragged out of a web page). */
    save(name: string, bytes: Uint8Array): Promise<Answer<Attachment>>
    /** Where a dropped or pasted File is on disk, or '' if it isn't. */
    pathOf(file: unknown): string
    /** Copy them to the computer a folder is on. Answers their paths there. */
    send(paths: string[], folder: string): Promise<Answer<string[]>>
    /** Copy them to the person's vault, behind the scenes. Answers each one's copy, or null if it has none. */
    keep(files: Attachment[]): Promise<(string | null)[]>
    /** Where they are on this computer now. One that's gone is brought back from the vault first. */
    here(files: Attachment[]): Promise<Answer<string[]>>
    kept(): Promise<KeptFiles>
    /** Forget what's waiting to go up. */
    stopKeeping(): Promise<void>
  }
  /** The Files page: what's in the person's vault from their messages. */
  uploads: {
    /** shares: whether the vault can make links. */
    list(): Promise<Answer<{ files: KeptFile[]; shares: boolean }>>
    /** Make a link to one and copy it. Only ever from the person's click. */
    share(key: string, name: string, days: number): Promise<Answer<{ url: string; expires: number }>>
    copy(url: string): Promise<void>
    unshare(key: string): Promise<Answer>
    remove(key: string): Promise<Answer>
  }
  commands: {
    list(): Promise<CommandsState>
    /** Run any command by name: mine's own (handled by this window) or the person's. */
    run(name: string, params: Record<string, string>, said?: string): Promise<CommandResult>
    undo(name: string, undoState: unknown): Promise<{ ok: boolean; say?: string; error?: string }>
    approve(name: string): Promise<CommandsState>
    remove(name: string): Promise<void>
    /** Open the commands folder, or show a file in it. */
    reveal(path?: string): Promise<void>
    /** Tell main which of mine's own features exist, so the router and agents can use them. */
    registerApp(infos: AppCommandInfo[]): Promise<void>
    /** Main (for an agent) asking this window to run one of mine's own features. */
    onInvoke(cb: (req: { id: number; name: string; params: Record<string, string>; said: string; nested?: boolean }) => void): Unsubscribe
    invokeDone(id: number, result: CommandResult): Promise<void>
    onChange(cb: (s: CommandsState) => void): Unsubscribe
    onEffect(cb: (e: CommandEffect) => void): Unsubscribe
  }
  widgets: {
    list(): Promise<WidgetInfo[]>
    approve(name: string): Promise<WidgetInfo[]>
    remove(name: string): Promise<WidgetInfo[]>
    reveal(name: string): Promise<void>
    /** Its sample data, for previews in the marketplace. */
    mock(id: string): Promise<WidgetMock>
    /** What's in one of the folders a widget's widget.json names (its mine.folders.list). */
    folder(id: string, index: number, path: string): Promise<DiskEntry[]>
    onChange(cb: (w: WidgetInfo[]) => void): Unsubscribe
    /** An agent or command asking to show a widget. */
    onShow(cb: (req: { name: string; props: Record<string, unknown>; run?: string }) => void): Unsubscribe
    /** An agent's new widget, to put on the person's screen (it waits for their OK there). */
    onPlace(cb: (req: { name: string }) => void): Unsubscribe
  }
  /** Long agent work mine keeps going on its own (main/jobs.ts). */
  jobs: {
    list(): Promise<JobView[]>
    /** Pause, resume, cancel, retry an item or skip one. No id: the latest job that fits. */
    control(id: string | null, action: JobAction, item?: string): Promise<Answer<string>>
    /** Read, or change, the engine's settings. */
    settings(patch?: Partial<JobSettings>): Promise<JobSettings>
    onChange(cb: (jobs: JobView[]) => void): Unsubscribe
    /** The person clicked one of mine's job notifications. */
    onOpen(cb: (id: string) => void): Unsubscribe
  }
  permissions: {
    /** Requests waiting on the person right now. */
    list(): Promise<PermissionAsk[]>
    /** The person's answer. Only ever from a click. */
    answer(id: string, choice: PermissionChoice): Promise<boolean>
    /** The person's answers to an agent's question, keyed by each question's text. Only ever from a click. */
    reply(id: string, answers: Record<string, string>): Promise<boolean>
    /** What's always allowed, by folder. */
    rules(): Promise<PermissionRule[]>
    /** Forget what's always allowed (in one folder, or everywhere). */
    forget(folder?: string): Promise<PermissionRule[]>
    /** Stop allowing everything in a folder (agents ask again; other rules stay). */
    stopAll(folder: string): Promise<PermissionRule[]>
    onRules(cb: (rules: PermissionRule[]) => void): Unsubscribe
    onAsk(cb: (a: PermissionAsk) => void): Unsubscribe
    /** A request was answered or its run ended. */
    onDrop(cb: (id: string) => void): Unsubscribe
  }
  /**
   * Standing approvals: kinds of change through a connection the person OKed
   * once, and the calls they let through. Only an ask card's click makes one;
   * revoking is always safe.
   */
  grants: {
    list(): Promise<GrantsState>
    /** Revoke one, or every one (no id). */
    revoke(id?: string): Promise<GrantsState>
    onChange(cb: (s: GrantsState) => void): Unsubscribe
  }
  themes: {
    /** Every theme in the marketplace: mine's own, then the person's. */
    list(): Promise<ThemeInfo[]>
    /** Make one the current look. Returns an error message, or null. */
    apply(id: string): Promise<string | null>
    /** Keep the look on screen now as one of the person's themes. */
    saveCurrent(name?: string, description?: string): Promise<{ id?: string; error?: string }>
    remove(id: string): Promise<boolean>
    onChange(cb: (t: ThemeInfo[]) => void): Unsubscribe
  }
  /**
   * The tools the person uses every day. Tokens and secret fields go in and
   * never come back out. Each call answers { ok, value } or { ok: false, error }.
   */
  connections: {
    list(): Promise<ConnectionsState>
    onChange(cb: (s: ConnectionsState) => void): Unsubscribe
    /** Each of mine's services' logos, by service id, as data URIs. */
    logos(): Promise<Record<string, string>>
    /** Put one of mine's services on the checklist; answers its connection id. */
    /** On a screen, a tool gets its own connection there, with its own sign-in. */
    add(service: string, way?: number, screen?: string | null): Promise<Answer<string>>
    /** Use a connection on another screen too. */
    attach(id: string, screen: string): Promise<Answer>
    /** Take a connection off one screen; it stays on the others. */
    detach(id: string, screen: string): Promise<Answer>
    forgetScreen(screen: string): Promise<Answer>
    /** The screen in view: agents use its connections. */
    showing(screen: string | null): Promise<void>
    useWay(id: string, way: number): Promise<Answer>
    remove(id: string): Promise<Answer>
    setField(id: string, key: string, value: string): Promise<Answer>
    /** With a vault: open its page to add this connection's secrets or sign in. Only from the person's click. */
    vaultConnect(id: string): Promise<Answer>
    tick(id: string, step: string, done: boolean): Promise<Answer>
    signIn(id: string): Promise<Answer<{ ok: boolean; error?: string; account?: string }>>
    cancelSignIn(): Promise<Answer>
    test(id: string): Promise<Answer<{ ok: boolean; error?: string; account?: string }>>
    /** One of mine's ready-made sources, added by the person. */
    addSource(connection: string, title: string): Promise<Answer<string>>
    /** Only ever from an Approve button the person clicks. */
    approveSource(id: string): Promise<Answer>
    removeSource(id: string): Promise<Answer>
    sync(connection?: string): Promise<Answer<number>>
    /** Open a link in the browser, if it's to one of the person's services. */
    open(url: string): Promise<boolean>
    /**
     * A call from an approved MCP App widget: its own tool when it loads (tool
     * null), or a tool its view asks for. Answers the raw tool result.
     */
    appCall(widget: string, screen: string | null, tool: string | null, args?: Record<string, unknown>): Promise<Answer<unknown>>
    /** Open a link an approved MCP App widget asks for: to its own server's site, or wherever any widget may. */
    appOpen(widget: string, url: string): Promise<boolean>
  }
  /** Export all: everything in mine as one zip the person keeps, and bringing one back. null if they cancelled the file dialog. */
  backup: {
    /** Save everything to a zip where the person picks. Pass the screens and menu as the window has them. */
    exportAll(screens: Screen[], menu: MenuNode[]): Promise<Answer<BackupExport | null>>
    /** Bring in a zip the person picks: what isn't here is added, and what can run waits for Approve. */
    importAll(screens: Screen[], menu: MenuNode[]): Promise<Answer<BackupImport | null>>
  }
  /** Sets of the person's things that move as one file. Each call answers { ok, value } or { ok: false, error }. */
  collections: {
    list(): Promise<Collection[]>
    create(name: string, items?: CollectionItem[]): Promise<Answer<Collection>>
    rename(id: string, name: string): Promise<Answer<Collection[]>>
    add(id: string, items: CollectionItem[]): Promise<Answer<Collection[]>>
    /** Take one thing out of a collection. The thing itself stays. */
    drop(id: string, item: CollectionItem): Promise<Answer<Collection[]>>
    /** Delete the collection. What's in it stays unless the window deletes that too. */
    remove(id: string): Promise<Answer<Collection[]>>
    /** Something was deleted: take it out of every collection. */
    forget(item: CollectionItem): Promise<Answer<Collection[]>>
    /** Save it as a file, where the person picks. The path, or null if they cancelled. */
    exportTo(id: string, screens: Screen[]): Promise<Answer<string | null>>
    /** Bring one in from a file the person picks. null if they cancelled. */
    importFrom(): Promise<Answer<ImportResult | null>>
    /** Bring one in from a published mine.json: a full address, or a site ("example.com") that keeps one at /mine.json. */
    importLink(url: string): Promise<Answer<ImportResult>>
    /** What exporting would write. Fails if the file would carry a token. */
    preview(id: string, screens: Screen[]): Promise<Answer<ExportPreview>>
    onChange(cb: (c: Collection[]) => void): Unsubscribe
  }
  screens: {
    list(): Promise<Screen[]>
    /** Save every screen; returns what was kept. */
    save(screens: Screen[]): Promise<Screen[]>
    /** The menu's order and groups. */
    menu(): Promise<MenuNode[]>
    /** Save the menu; returns what was kept. */
    saveMenu(menu: MenuNode[]): Promise<MenuNode[]>
    /** The widget placement the person selected on a screen (null: none), so agents know what "this" is. */
    select(screen: string, item: string | null): Promise<void>
  }
  /** The person's agents, and each workspace's channels and direct messages. */
  team: {
    get(): Promise<Team>
    /** Save all of it; returns what was kept. */
    save(team: Team): Promise<Team>
    /** It changed from outside the window (a backup came in). */
    onChange(cb: (team: Team) => void): Unsubscribe
  }
  /** Other computers mine works on, over SSH. Trusting a host key is only ever a click. */
  computers: {
    list(): Promise<ComputersState>
    add(input: { name?: string; destination: string; port?: number }): Promise<Answer<ComputersState>>
    rename(id: string, name: string): Promise<ComputersState>
    remove(id: string): Promise<ComputersState>
    check(id: string): Promise<ComputerStatus>
    /** The person compared these fingerprints and clicked Trust. */
    trust(id: string, fingerprints: string[]): Promise<Answer<ComputerStatus>>
    /** Its home folder, as a location. */
    home(id: string): Promise<Answer<string>>
    onChange(cb: (s: ComputersState) => void): Unsubscribe
    /** The working folder was on a computer that didn't answer (or has no agents), so mine moved back to this one. */
    onFellBack(cb: (name: string) => void): Unsubscribe
  }
  /**
   * Each computer's kit: the person's tools an agent there reaches by itself.
   * Adding, changing and removing are only ever the person's clicks.
   */
  kits: {
    list(): Promise<KitsState>
    /** Sign in for that computer (or copy what can't be signed in twice) and put it in the kit. */
    add(computer: string, connection: string, mode: KitMode): Promise<Answer<KitItem>>
    mode(computer: string, connection: string, mode: KitMode): Promise<Answer<void>>
    remove(computer: string, connection: string): Promise<Answer<void>>
    /** Claude Code's own sign-in for that computer (from `claude setup-token`), or null to take it away. */
    agent(computer: string, token: string | null): Promise<Answer<void>>
    onChange(cb: (s: KitsState) => void): Unsubscribe
  }
  /**
   * The terminal drawer's shells. Only the window writes to one, from the
   * person's keystrokes; no command, MCP tool or pipe does.
   */
  terminal: {
    /** The shells here (and on the person's other computers), terminals of their own, and the one to open with. */
    info(fresh?: boolean): Promise<TerminalsInfo>
    start(shell: string, cwd: string | undefined, cols: number, rows: number): Promise<Answer<TerminalStarted>>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): Promise<void>
    /** Open new tabs with this shell from now on. */
    prefer(shell: string): Promise<void>
    /** Open a folder in a terminal app of its own (Rio, Windows Terminal). */
    outside(id: string, cwd: string | undefined): Promise<Answer>
    /** The clipboard's text, for a paste into a shell, and copying what's selected in one. */
    clipRead(): Promise<string>
    clipWrite(text: string): Promise<void>
    onData(cb: (d: { id: string; data: string }) => void): Unsubscribe
    onExit(cb: (e: TerminalExit) => void): Unsubscribe
  }
  files: {
    /** One folder's contents, folders first. Paths may be locations on another computer. */
    list(path: string): Promise<FileListing>
    /** Find files (and folders) by name anywhere under a folder, skipping node_modules, .git and build output. */
    find(root: string, query: string): Promise<FileFound>
    /** Read a file for preview. */
    read(path: string): Promise<FilePreview>
    /** Open it in its default app. */
    open(path: string): Promise<string>
    /** Save text to a file; refuses if it changed on disk since `expected` unless forced. 'new' makes the file, and never replaces one. */
    write(path: string, text: string, expected?: number | 'new', force?: boolean): Promise<FileSaved>
  }
  /** Keys mine takes over from the default menu (Ctrl+W closes a tab, not the window, in the explorer). */
  onShortcut(cb: (name: 'close-tab') => void): Unsubscribe
  data: {
    /** With a screen, what other screens' connections synced stays out of it. */
    call(method: 'collections' | 'list' | 'get' | 'put' | 'patch' | 'remove' | 'file', args: unknown[], screen?: string | null): Promise<unknown>
    onChange(cb: (collection: string) => void): Unsubscribe
  }
  decisions: {
    status(): Promise<DecisionsStatus>
    /** Test with one real request and save only if it works. Omit key to reuse the saved one. */
    save(settings: DecisionsSettings, key?: string): Promise<DecisionsTest>
    route(text: string, ctx: RouteContext): Promise<RouteResult>
    /** With a vault: open its page to add the provider's key. pending: the vault wants a change approved first. */
    vaultConnect(settings: DecisionsSettings): Promise<Answer<{ pending: boolean }>>
  }
  /**
   * Where the person's secrets live (spec/mine-vault.md). Pairing and
   * forgetting the vault are only ever the person's click, never a command.
   */
  vault: {
    state(): Promise<VaultState>
    pair(url: string): Promise<Answer>
    cancel(): Promise<Answer>
    forget(): Promise<Answer>
    onChange(cb: (s: VaultState) => void): Unsubscribe
  }
  /** Events shared by widgets, phone pages, commands, agents and reactions (shared/bus.ts). */
  bus: {
    emit(name: string, data: unknown, widget: string): Promise<Answer<string>>
    onEvent(cb: (ev: BusEvent) => void): () => void
  }
  /** The person's phone and the pages on it (shared/mobile.ts). */
  mobile: {
    state(): Promise<MobileState>
    /** Let phones on this network find this computer. On is only the person's choice. */
    turn(on: boolean): Promise<Answer<MobileState>>
    /** Let in, or turn away, the phone that's asking. Only ever the person's click. */
    decide(id: string, yes: boolean): Promise<Answer<boolean>>
    forget(id: string): Promise<Answer<boolean>>
    /** Open a page on every connected phone; answers how many. */
    open(page: string): Promise<Answer<number>>
    removePage(page: string): Promise<Answer<boolean>>
    /** Only ever the person's click, with the steps they were shown. */
    approveReaction(id: string, steps: string[]): Promise<Answer>
    removeReaction(id: string): Promise<Answer<boolean>>
    /** Copy files the phone sent to Downloads; answers where they are. */
    saveFiles(ids: string[]): Promise<Answer<string[]>>
    /** They've been dealt with. discard deletes them; otherwise they're on a message now. */
    clearFiles(ids: string[], discard: boolean): Promise<Answer>
    onChange(cb: (s: MobileState) => void): () => void
  }
  share: {
    state(): Promise<ShareState>
    refresh(): Promise<Answer<SharedScreen[]>>
    pair(url: string): Promise<Answer>
    cancel(): Promise<Answer>
    forget(): Promise<Answer>
    prepare(screen: string): Promise<Answer<SharePlan>>
    push(plan: string): Promise<Answer<SharePushed>>
    drop(plan: string): Promise<void>
    stop(screen: string): Promise<Answer>
    relink(screen: string): Promise<Answer<string>>
    copy(screen: string): Promise<Answer<string>>
    /** Turns a shared screen's own updates on (an interval) or off (null). On is only the person's click. */
    auto(screen: string, every: ShareEvery | null): Promise<Answer>
    onChange(cb: (s: ShareState) => void): Unsubscribe
  }
  theme: {
    get(): Promise<ThemeState>
    undo(): Promise<boolean>
    reset(): Promise<void>
    onChange(cb: (t: ThemeState) => void): Unsubscribe
  }
  speech: {
    status(): Promise<SpeechStatus>
    prepare(): Promise<SpeechStatus>
    transcribe(samples: Float32Array): Promise<string>
    onStatus(cb: (s: SpeechStatus) => void): Unsubscribe
    /** Every speech model mine can use, and which is in use. */
    models(): Promise<SpeechModel[]>
    /** Use this model from now on, downloading it if it isn't here yet. */
    use(id: string): Promise<SpeechStatus>
    /** Delete a downloaded model (not the one in use). */
    remove(id: string): Promise<SpeechModel[]>
    /** The language to listen for: a code like 'en', or '' to let the model work it out. */
    language(): Promise<string>
    setLanguage(code: string): Promise<void>
    /** Tap to talk with a streaming model: start a stream (feed it the mic), and end it for the final words. */
    begin(): Promise<void>
    end(): Promise<string>
    /** Hands-free: start or stop listening for speech in the audio fed in. */
    listen(on: boolean): Promise<void>
    /** Hands-free, or tap to talk with a streaming model: the next stretch of microphone audio, 16 kHz mono. */
    feed(samples: Float32Array): void
    onVoice(cb: (s: VoiceState) => void): Unsubscribe
    onHeard(cb: (h: HeardSpeech) => void): Unsubscribe
    /** A streaming model's words so far while the person is still talking (hands-free or tap to talk). */
    onHearing(cb: (text: string) => void): Unsubscribe
  }
  updates: {
    state(): Promise<UpdateState>
    check(): Promise<UpdateState>
    /** Quit, install the downloaded version and start again. */
    install(): Promise<void>
    /** The latest release's page on GitHub, in the browser. */
    openRelease(): Promise<void>
    onChange(cb: (s: UpdateState) => void): Unsubscribe
  }
  /**
   * Usage events. The window says what happened; main keeps only what the
   * catalogue allows and sends it only to routes the person approved.
   */
  events: {
    emit(name: EventName, props?: Record<string, string | number | boolean>): void
    state(): Promise<EventsState>
    /** Only ever from a Share button the person clicks. */
    approveRoute(id: string): Promise<Answer>
    removeRoute(id: string): Promise<Answer>
    pause(paused: boolean): Promise<Answer>
    newId(): Promise<Answer>
    /** Send mine's usage to one of the person's PostHog connections. Their click is the approval. */
    routeToPostHog(connection: string): Promise<Answer<string>>
    onChange(cb: (s: EventsState) => void): Unsubscribe
  }
  agent: {
    run(req: RunRequest): Promise<void>
    cancel(runId: string): Promise<void>
    /** Stop one running command and let the agent carry on. False if it couldn't be found. */
    stopTool(runId: string, toolId: string): Promise<boolean>
    onEvent(cb: (e: AgentEvent) => void): Unsubscribe
    /** Runs on other computers still going (or finished while mine was closed), to pick back up. */
    detached(): Promise<DetachedInfo[]>
    /** Pick one back up after a restart: its events arrive again from the start. */
    attach(runId: string): Promise<void>
    /** "Keep going on your own" for a run on another computer. Only ever from the person. */
    alone(runId: string, on: boolean): Promise<Answer<boolean>>
    /** Sign the agent in again in the browser, on this computer. Only Claude Code for now. */
    signIn(harness: HarnessId): Promise<Answer>
    /** The code the sign-in page showed, when the browser couldn't hand it back by itself. */
    signInCode(code: string): Promise<Answer>
    cancelSignIn(): Promise<void>
    signInState(): Promise<SignInState>
    onSignIn(cb: (s: SignInState) => void): Unsubscribe
  }
  /** What @mentions in a message bring in (renderer/src/lib/mentions.ts). */
  context: {
    /** The screen the pointer is on, as a PNG in the temp folder. Answers its path. */
    screenshot(): Promise<Answer<string>>
    /** A new picture on the clipboard, offered once each (main/clipboard-watch.ts). */
    onClipboardImage(cb: (img: ClipboardImage) => void): Unsubscribe
    /** Keep the clipboard's picture now, for a paste into the message box. */
    takeClipboardImage(): Promise<Answer<ClipboardImage>>
  }
  /** The webcam: stills for agents and @camera (main/camera.ts, renderer/src/lib/camera.ts). */
  camera: {
    /** Keep a still (PNG bytes) in the temp folder, and for a collection if one is named. Answers its path (and src). */
    save(png: Uint8Array, collection?: string): Promise<Answer<{ path: string; src?: string }>>
    /** main asking the window for a still, for an agent: answer with captured(). */
    onCapture(cb: (id: string) => void): Unsubscribe
    captured(id: string, png: Uint8Array | null, error?: string): Promise<void>
  }
}
