import { isAbsolute, join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, shell, type MenuItemConstructorOptions } from 'electron'
import type { Answer, HarnessId, RunRequest, Settings } from '@shared/ipc'
import { detectHarnesses } from './harness/detect'
import { cancelAgent, cancelAll, runAgent, stopTool } from './harness/run'
import { getSettings, setSettings } from './settings'
import { feedSpeech, onHandsFree, onSpeechStatus, prepareSpeech, speechStatus, startListening, stopListening, stopSpeech, transcribe } from './speech/service'
import { agentContext, frameColors, watchTheme } from './theme'
import { wireDecisions } from './decisions'
import { wireConversations } from './conversations'
import { wireFiles } from './files'
import { wireCommands } from './commands'
import { reloadWidgets, registerWidgetScheme, widgets, wireWidgets } from './widgets'
import { wireScreens } from './screens'
import { listThemes, wireThemes } from './themes'
import { askPermission, dropPermissions, wirePermissions } from './permissions'
import { connectionsPipe, dataBrief, hiddenSources, wireAppCalls, wireConnections } from './connections'
import { wireUpdates } from './updates'
import { wireCollections } from './collections'
import { emit, eventsPipe, stopEvents, wireEvents } from './events'
import { adapter } from './harness/registry'
import { dataCall, dataDir } from './data-store'
import { mkdirSync, statSync, watch } from 'node:fs'


// One place on disk for settings and the speech model, however we're launched.
app.setName('mine')
app.setPath('userData', process.env.MINE_USER_DATA || join(app.getPath('appData'), 'mine'))
registerWidgetScheme()

let win: BrowserWindow | undefined
let ctx: ReturnType<typeof agentContext>

function createWindow() {
  // the frame is drawn before React loads, so it takes the theme's colours as hex
  const frame = frameColors()
  win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 440,
    minHeight: 560,
    show: false,
    title: 'mine',
    icon: join(__dirname, '../../resources/icon.png'),
    backgroundColor: frame.paper,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 18, y: 18 } }
      : { titleBarOverlay: { color: frame.paper, symbolColor: frame.ink, height: 48 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  win.once('ready-to-show', () => win?.show())

  // Ctrl+W goes to the window (closing a tab in the explorer, else the window)
  // instead of straight to the default menu's Close.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.shift && !input.alt && input.key.toLowerCase() === 'w') {
      e.preventDefault()
      win?.webContents.send('shortcut', 'close-tab')
    }
  })

  // right-click on highlighted text, or in a text box, offers to copy (and paste where it can)
  win.webContents.on('context-menu', (_e, p) => {
    const picked = !!p.selectionText.trim()
    if (!picked && !p.isEditable) return
    const items: MenuItemConstructorOptions[] = p.isEditable
      ? [{ role: 'cut', enabled: picked }, { role: 'copy', enabled: picked }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }]
      : [{ role: 'copy' }]
    Menu.buildFromTemplate(items).popup({ window: win })
  })

  // unsaved edits in the explorer: ask before the window goes
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'question',
      buttons: ['Close without saving', 'Stay'],
      defaultId: 1,
      cancelId: 1,
      title: 'mine',
      message: 'You have unsaved changes.',
      detail: 'Files you edited in the explorer haven’t been saved.',
    })
    if (choice === 0) e.preventDefault()
  })

  // Links open in the real browser; the window itself never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

const isFolder = (p: string) => {
  try {
    return isAbsolute(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}
const isHarness = (id: string): id is HarnessId => {
  try {
    return !!adapter(id as HarnessId)
  } catch {
    return false
  }
}

/** Each run's folder and agent, so a permission request can say where and who. */
const runs = new Map<string, { folder: string; agent: string }>()

/** Ask the person, in the window, whether an agent may do something. Only their click answers. */
function ask(tool: string, input: unknown, runId?: string, outside?: string, who?: string) {
  const run = runs.get(runId ?? '')
  const s = getSettings()
  return askPermission({ tool, input, runId, outside, folder: run?.folder ?? s.workdir, agent: who ?? run?.agent ?? (s.harness ? adapter(s.harness).name : 'The agent') })
}

function wireIpc() {
  ipcMain.handle('harness:detect', () => detectHarnesses(true))

  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => {
    const next = setSettings(patch)
    if (patch.theme) {
      nativeTheme.themeSource = next.theme
      emit('appearance.changed', { mode: next.theme })
    }
    return next
  })
  ipcMain.handle('settings:pick-workdir', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Where should agents work?',
      defaultPath: getSettings().workdir,
      properties: ['openDirectory', 'createDirectory'],
    })
    return res.canceled || !res.filePaths[0] ? getSettings() : setSettings({ workdir: res.filePaths[0] })
  })
  ipcMain.handle('settings:pick-folder', async (_e, from?: string) => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Which folder should this screen work in?',
      defaultPath: typeof from === 'string' && from ? from : getSettings().workdir,
      properties: ['openDirectory', 'createDirectory'],
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle('settings:use-workdir', (_e, folder: string): Answer<Settings> => {
    const there = typeof folder === 'string' && !!folder && !!statSync(folder, { throwIfNoEntry: false })?.isDirectory()
    if (!there) return { ok: false, error: `${folder} isn’t there any more.` }
    return { ok: true, value: getSettings().workdir === folder ? getSettings() : setSettings({ workdir: folder }) }
  })
  ipcMain.handle('settings:copy-workdir', () => {
    const { workdir } = getSettings()
    clipboard.writeText(workdir)
    return workdir
  })

  ipcMain.handle('speech:status', () => speechStatus())
  ipcMain.handle('speech:prepare', () => prepareSpeech())
  ipcMain.handle('speech:transcribe', (_e, samples: Float32Array) => transcribe(samples))
  onSpeechStatus((s) => win?.webContents.send('speech:status', s))
  ipcMain.handle('speech:listen', (_e, on: boolean) => (on ? startListening() : stopListening()))
  ipcMain.on('speech:feed', (_e, samples: Float32Array) => feedSpeech(samples))
  onHandsFree({
    onVoice: (s) => win?.webContents.send('speech:voice', s),
    onHeard: (h) => win?.webContents.send('speech:heard', h),
  })

  ipcMain.handle('agent:run', (e, req: RunRequest) => {
    const settings = getSettings()
    // a conversation keeps its own agent and folder, while they're still there
    const harness = req.harness && isHarness(req.harness) ? req.harness : settings.harness
    const workdir = req.workdir && isFolder(req.workdir) ? req.workdir : settings.workdir
    if (!harness) throw new Error('Pick a harness first.')
    runs.set(req.runId, { folder: workdir, agent: adapter(harness).name })
    emit('agent.run', { harness })
    // what's syncing changes between runs, so each run is told afresh
    let brief = ''
    try {
      brief = dataBrief()
    } catch {
      /* no brief is better than no run */
    }
    const run = brief
      ? { claude: { ...ctx.claude, systemPrompt: `${ctx.claude.systemPrompt}\n\n${brief}` }, pi: { systemPrompt: `${ctx.pi.systemPrompt}\n\n${brief}` } }
      : ctx
    void runAgent(harness, workdir, run, req, (ev) => {
      if (!e.sender.isDestroyed()) e.sender.send('agent:event', ev)
    }).finally(() => {
      // whatever it was still asking the person about no longer matters
      runs.delete(req.runId)
      dropPermissions(req.runId)
    })
  })
  ipcMain.handle('agent:cancel', (_e, runId: string) => cancelAgent(runId))
  ipcMain.handle('agent:stop-tool', (_e, runId: string, toolId: string) => stopTool(runId, toolId))
}

/** The data store, for the window (widgets reach it through here) and change events. */
function wireData() {
  const dir = app.getPath('userData')
  ipcMain.handle('data:call', (_e, method: string, args: unknown[], screen?: string | null) => dataCall(dir, method, args, hiddenSources(typeof screen === 'string' ? screen : null)))
  mkdirSync(dataDir(dir), { recursive: true })
  const timers = new Map<string, NodeJS.Timeout>()
  watch(dataDir(dir), (_e, name) => {
    const f = String(name ?? '')
    if (!f.endsWith('.json')) return
    const collection = f.slice(0, -5)
    clearTimeout(timers.get(collection))
    timers.set(collection, setTimeout(() => win?.webContents.send('data:changed', collection), 60))
  })
}

app.whenReady().then(() => {
  // The microphone is the only permission the window gets.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => {
    cb(permission === 'media' && (details as { mediaTypes?: string[] }).mediaTypes?.every((t) => t === 'audio') !== false)
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media')

  nativeTheme.themeSource = getSettings().theme
  watchTheme(() => win)
  wireData()
  wireFiles()
  wireWidgets(() => win)
  wireScreens(() => win)
  wirePermissions(() => win)
  wireThemes(() => win)
  wireConnections(() => win)
  wireAppCalls(ask)
  wireUpdates(() => win)
  wireCollections(() => win)
  wireEvents(() => win)
  emit('app.opened', { version: app.getVersion(), os: ['win32', 'darwin', 'linux'].includes(process.platform) ? process.platform : 'other', arch: ['x64', 'arm64'].includes(process.arch) ? process.arch : 'other' })
  const showWidget = (name: string, props: unknown, run?: string) => win?.webContents.send('widgets:show', { name, props, run })
  const pipe = wireCommands(() => win, {
    showWidget,
    pipe: {
      widgets: () => widgets(),
      reloadWidgets: () => reloadWidgets(),
      themes: () => listThemes(),
      show: (req) => showWidget(String(req.name ?? ''), req.props ?? {}, req.run ? String(req.run) : undefined),
      // an agent asking the person before it does something; only their click answers
      permission: (req) => ask(String(req.tool ?? ''), req.input, req.run ? String(req.run) : undefined),
      // the tools the person uses every day (see main/connections)
      ...connectionsPipe(ask),
      // usage events: what mine sends, and where (see main/events)
      ...eventsPipe(),
    },
  })
  ctx = agentContext(pipe)

  wireIpc()
  wireDecisions()
  wireConversations()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  cancelAll()
  stopSpeech()
  void stopEvents()
})
