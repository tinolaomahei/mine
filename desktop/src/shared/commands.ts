// Commands: things mine can do instantly, registered at runtime. Each is one
// JavaScript file in userData/commands. The decisions model picks the command
// and its choice parameters; the file's run() does the work and can show a
// view inside the conversation.

export type CommandParam = {
  description: string
  /** Fixed choices. Missing when the options are worked out at the time (dynamic), or for free text. */
  options?: { value: string; description: string }[]
  dynamic?: boolean
  /** Free text (a name, say). The decisions model can't fill these, so requests needing one go to the agent, which passes it to run_command. */
  text?: boolean
  /** For a text param: the command can't run without it (so a spoken request goes to the agent). Optional text params are just left out. */
  required?: boolean
  /**
   * The kind of thing its options are (a key of THINGS): which screen, which
   * conversation. A request that names one thing can then be asked "what do
   * you want to do with it?", and the thing fills this param.
   */
  about?: Thing
}

/** Things in mine a command can act on, as the decisions model reads them. */
export const THINGS = {
  conversation: 'the conversation',
  screen: 'the channel',
  channel: 'the channel',
  teammate: 'the person’s agent called',
  group: 'the workspace or group',
  widget: 'the widget',
  placed: 'the widget on this screen',
  connection: 'the connection to the person’s tool',
  source: 'the sync',
  collection: 'the collection',
  theme: 'the theme',
  computer: 'the computer',
  agent: 'the agent CLI',
  job: 'the job mine keeps going on its own',
} as const

export type Thing = keyof typeof THINGS

/** The parts of mine the person can be looking at. A command can belong to some of them. */
export type Place = 'conversation' | 'history' | 'screen' | 'screen-settings' | 'settings' | 'market' | 'setup' | 'uploads' | 'explorer'

/** How each place reads to the decisions model. */
export const PLACES: Record<Place, string> = {
  conversation: 'the conversation with the agent',
  history: 'the list of past conversations',
  screen: 'a channel’s board of widgets',
  'screen-settings': 'a channel’s settings',
  settings: 'Settings',
  market: 'the marketplace',
  setup: 'the tools page (connections)',
  uploads: 'the Files page (files from messages, kept in the vault)',
  explorer: 'the file explorer',
}

export type CommandInfo = {
  name: string
  title: string
  description: string
  examples: string[]
  params: Record<string, CommandParam>
  /**
   * Where it makes sense to say it. Missing means anywhere. The decisions model
   * is only offered the commands for what the person is looking at; agents can
   * run any of them.
   */
  where?: Place[]
  canUndo: boolean
  /** 'app' for mine's own features, 'yours' for files in the commands folder. */
  source: 'app' | 'yours'
  file?: string
}

/** What the window registers for each of mine's own features. */
export type AppCommandInfo = Omit<CommandInfo, 'source' | 'file'>

export type CommandsState = {
  dir: string
  /** mine's own features, registered by the window. */
  app: CommandInfo[]
  /** The person's commands, from the commands folder. */
  commands: CommandInfo[]
  /** Files that failed to load, and why. */
  errors: { file: string; message: string }[]
  /** New or changed files waiting for the person's OK. They don't load until then. */
  pending: { name: string; file: string; source: string }[]
}

export type FileEntry = { name: string; path: string; kind: 'dir' | 'file'; size?: number; modified?: number }

/** Something a command shows inside the conversation. */
export type CommandView =
  | {
      type: 'files'
      path: string
      parent?: string
      entries: FileEntry[]
      /** Clicking a folder runs this command with { [param]: folderPath }, in place. */
      open?: { command: string; param: string }
      /** How many entries were left out. */
      more?: number
    }
  | { type: 'table'; columns: string[]; rows: (string | number | null)[][]; caption?: string }
  | { type: 'list'; items: { label: string; value?: string }[] }
  | { type: 'markdown'; text: string }
  /** Static HTML, no scripts. mine's theme variables (var(--ink), var(--bloom)…) are available. */
  | { type: 'html'; html: string; height?: number }
  /** One file's contents: text with line numbers, Markdown rendered, images shown. */
  | { type: 'file'; path: string }
  /** A widget, live and interactive. props reach it as mine.props. */
  | { type: 'widget'; name: string; props?: Record<string, unknown> }
  /** Everything mine can do, grouped by area and searchable. Shown by list-commands. */
  | { type: 'commands'; items: CommandListItem[] }

/** One thing in the commands view: a command or a widget, mine's own or added at runtime. */
export type CommandListItem = {
  name: string
  title: string
  description: string
  examples: string[]
  /** The part of mine it belongs to, e.g. "Screens". */
  area: string
  kind: 'command' | 'widget'
  /** Added at runtime (the person's or an agent's), not part of mine itself. */
  added: boolean
}

/** How saving a file went. A conflict means it changed on disk since it was opened. */
export type FileSaved = { ok: true; modified: number } | { ok: false; conflict?: boolean; /** A new file's name is taken. */ exists?: boolean; error: string }

/** One folder's contents. */
export type FileListing = { path: string; parent?: string; entries: FileEntry[]; more?: number; error?: string }

/** A search for a file by name under a folder: the best matches first, shallowest first among equals. */
export type FileFound = { matches: FileEntry[]; searched: number; error?: string }

/** A file read for preview. */
export type FilePreview =
  | { kind: 'text'; path: string; size: number; modified: number; text: string; truncated: boolean; ext: string; bom?: boolean }
  | { kind: 'image'; path: string; size: number; modified: number; src: string }
  | { kind: 'binary'; path: string; size: number; modified: number }
  | { kind: 'error'; path: string; message: string }

export type CommandResult =
  | { ok: true; say?: string; view?: CommandView; undoState?: unknown; canUndo: boolean; ms: number }
  | { ok: false; error: string }

/** Things a command asks the window itself to do. */
export type CommandEffect = { type: 'new-conversation' } | { type: 'stop-agent' } | { type: 'send-to-agent'; text: string }

export const COMMAND_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/

/** How to write a command. Shown to agents. */
export const COMMAND_GUIDE = `A mine command is one CommonJS file, <name>.js, where name is lowercase-with-dashes. It runs in a Node.js process (require('node:fs') etc. all work) and controls mine through the mine object it's given.

module.exports = {
  title: 'Minimize window',                       // short, shown in the conversation
  description: 'Minimize the mine window.',       // what it does; the decisions model reads this to pick it
  examples: ['minimize the window', 'hide mine'],  // 2-5 ways a person might say it
  params: {                                        // optional. Every param is a choice; nothing free-text
    corner: {
      description: 'Which corner to move the window to',
      options: { 'top-left': 'Top left corner', 'bottom-right': 'Bottom right corner' },
      // or a function for options that depend on the moment, e.g. subfolders:
      // options: async ({ workdir }) => ({ src: 'the src folder', docs: 'the docs folder' }),
    },
  },
  async run({ params, said, workdir, appearance, platform }, mine) {
    await mine.window.minimize()
    return { say: 'Minimized.' }                   // say: one short line for the conversation
  },
  // optional: return { undoState } from run, and mine shows an Undo button that calls this
  // async undo(undoState, ctx, mine) { ... },
}

run() may return { say, view, undoState }. view shows inside the conversation:
- { type: 'files', path, parent, entries: [{ name, path, kind: 'dir'|'file', size, modified }], open: { command: 'show-folder', param: 'path' } }
- { type: 'table', columns: ['A','B'], rows: [['1','2']], caption }
- { type: 'list', items: [{ label, value }] }
- { type: 'file', path }   one file's contents (text, Markdown or image)
- { type: 'markdown', text }
- { type: 'html', html, height }   static HTML and CSS, no scripts; use mine's theme variables, e.g. var(--paper), var(--ink), var(--muted-ink), var(--rule), var(--bloom), var(--bloom-deep), var(--font-ui), var(--font-mono)
Throw an Error with a plain message when something's wrong; the person sees it.

The mine object (every call is async):
- mine.window.<any Electron BrowserWindow method>(...args): minimize, maximize, unmaximize, restore, isMaximized, setFullScreen(bool), setAlwaysOnTop(bool), setSize(w, h), center, setOpacity(0-1), focus, getBounds, setBounds({...})
- mine.workdir.get() / mine.workdir.set(path)   the folder agents work in
- mine.settings.get() / mine.settings.set(patch)
- mine.appearance(mode)   'light' | 'dark' | 'system'
- mine.theme.get() / mine.theme.set(patch) / mine.theme.undo() / mine.theme.reset()
- mine.shell.openPath(path) / mine.shell.openExternal(url) / mine.shell.showItemInFolder(path)
- mine.clipboard.readText() / mine.clipboard.writeText(text)
- mine.notify(title, body)
- mine.events.emit(name, data)   send an event ('lights.changed') to whatever listens: widgets, pages on the person's phone, reactions
- mine.conversation.new() / mine.agent.stop() / mine.agent.send(text)   send hands text to the agent as a message
- mine.exec(commandLine, { cwd })   runs a shell command; resolves { stdout, stderr, code }
- mine.run(command, params)   run any mine command, e.g. mine.run('add-widget', { widget: 'jira-board' }); resolves { say, view }
- mine.options(command, param)   that param's choices right now, [{ value, description }], e.g. which widgets are on the screen for remove-from-screen
mine.run can't run the command calling it, goes at most 3 commands deep, and shares run()'s 15 seconds. Only the outer command's say, view and Undo show.

run() has 15 seconds. Keep it deterministic and quick; it's meant to happen instantly.`
