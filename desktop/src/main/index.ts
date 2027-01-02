import { isAbsolute, join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, powerMonitor, session, shell, type MenuItemConstructorOptions } from 'electron'
import type { AgentEvent, Answer, DetachedInfo, HarnessId, RunRequest, Settings } from '@shared/ipc'
import { JOBS_GUIDE, WORKER_GUIDE, type JobAction } from '@shared/jobs'
import { heardKey } from '@shared/speech-tidy'
import { detectHarnesses } from './harness/detect'
import { agentPid, attachThere, cancelAgent, cancelAll, runAgent, stopTool } from './harness/run'
import { checkpoint, controlJob, isWorker, jobAlive, jobsBrief, jobsReport, reportItem, startJob, stopJobsForQuit, wireJobs, workerJob, workerLog } from './jobs'
import { cancelSignIn, onSignIn, signIn, signInCode, signInState } from './harness/login'
import { detachedRun, detachedRuns, retryAway, setAlone } from './remote/detached'
import { getSettings, setSettings } from './settings'
import {
  endDictation,
  feedSpeech,
  onHandsFree,
  onSpeechStatus,
  prepareSpeech,
  removeSpeechModel,
  setSpeechLanguage,
  speechLanguage,
  speechModels,
  speechStatus,
  startDictation,
  startListening,
  stopListening,
  stopSpeech,
  transcribe,
  useSpeechModel,
} from './speech/service'
import { agentContext, frameColors, watchTheme } from './theme'
import { forgetDecisionKeys, wireDecisions } from './decisions'
import { wireVault } from './vault'
import { wireShare } from './share'
import { wireConversations } from './conversations'
import { wireConversationExport } from './conversation-export'
import { wireAttachments } from './attachments'
import { wireFiles } from './files'
import { stopTerminals, wireTerminal } from './terminal'
import { wireScreenshot } from './screenshot'
import { wireClipboardWatch } from './clipboard-watch'
import { mediaAllowed, takeStill, wireCamera } from './camera'
import { runCommand, sendToAgent, wireCommands } from './commands'
import { reloadWidgets, registerWidgetScheme, widgets, wireWidgets } from './widgets'
import { wireScreens } from './screens'
import { wireTeam } from './team'
import { uiBrief, uiContext, widgetDetail, wireUi } from './ui-context'
import { namesBrief } from './voice-names'
import { listThemes, wireThemes } from './themes'
import { askPermission, dropPermissions, isAsking, wirePermissions } from './permissions'
import { addGrantsForJob, checkJobGrants, connectionsPipe, dataBrief, hiddenSources, pinRun, runScreenOf, screenFor, showingScreen, stopUsingVault, unpinRun, useVaultForSecrets, wireAppCalls, wireConnections, type GrantOffer } from './connections'
import { addGrant, addJobWideGrant, wireGrants } from './connections/grants'
import { wireUpdates } from './updates'
import { fixDevShortcut } from './dev-shortcut'
import { wireCollections } from './collections'
import { wireBackup } from './backup'
import { emit, eventsPipe, stopEvents, wireEvents } from './events'
import { wireBus } from './bus'
import { reactionRunId, wireReactions } from './reactions'
import { lookChanged, mobileChanged, mobileDataChanged, mobilePipe, openOnPhone, stopMobile, tellPhone, wireMobile } from './mobile'
import { adapter } from './harness/registry'
import { collectionText, dataCall, dataDir } from './data-store'
import { sweepFiles } from './data-files'
import { mkdirSync, statSync, watch } from 'node:fs'
import { computerOf, isRemote, locationOf, parseLocation } from '@shared/computers'
import { getComputer, remoteFolder, remoteFolderThere, remoteHarnesses, wireComputers } from './remote/computers'
import { closeAllSessions } from './remote/ssh'
import { kitChange, wireKits } from './remote/kit'
import { stopBridge } from './mcp/bridge'


// One place on disk for settings and the speech model, however we're launched.
app.setName('mine')
// Windows groups taskbar buttons by app ID; without one a dev run is filed under
// electron.exe and wears Electron's icon. The packaged ID matches electron-builder's appId.
const APP_ID = app.isPackaged ? 'computer.mine.desktop' : 'computer.mine.desktop.dev'
if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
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

  // opens filling the screen (maximised, so the taskbar and window controls stay)
  win.once('ready-to-show', () => {
    win?.maximize()
    win?.show()
  })

  // Ctrl+W goes to the window (closing a tab in the explorer, else the window)
  // instead of straight to the default menu's Close.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.shift && !input.alt && input.key.toLowerCase() === 'w') {
      e.preventDefault()
      win?.webContents.send('shortcut', 'close-tab')
    }
    // Ctrl+= (and Ctrl++) zooms in. The default menu's zoom-in listens for
    // "Plus", which a keyboard's =/+ key doesn't send without Shift, so zoom out
    // worked and zoom in didn't. Same step as the menu's: half a level.
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.alt && (input.key === '=' || input.key === '+')) {
      e.preventDefault()
      const page = win?.webContents
      if (page) page.setZoomLevel(Math.min(page.getZoomLevel() + 0.5, 5))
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
function ask(tool: string, input: unknown, runId?: string, outside?: string, who?: string, extra: { once?: boolean; grant?: GrantOffer } = {}) {
  const run = runs.get(runId ?? '')
  const s = getSettings()
  // an agent on another computer changing something through its kit: an account elsewhere, never covered by "allow all"
  const there = run && computerOf(run.folder)
  if (!outside && there) outside = kitChange(there, tool)
  // a job's worker asks in the approvals tray, under its job and screen
  const job = jobOfRun(runId)
  return askPermission({ tool, input, runId, outside, ...extra, ...(job ? { job } : {}), folder: run?.folder ?? s.workdir, agent: who ?? run?.agent ?? (s.harness ? adapter(s.harness).name : 'The agent') })
}

/** The job a run works for, if it's one of a job's workers. */
const jobOfRun = (runId?: string) => {
  const id = runId ? workerJob(runId) : undefined
  return id ? jobAlive(id) : undefined
}

/**
 * Start an agent run with everything it's told: a conversation's, or a job's
 * worker (`worker`: what that worker is told about its job, instead of the
 * jobs brief a conversation's agent gets).
 */
function launchRun(req: RunRequest, send: (ev: AgentEvent) => void, opts: { worker?: string; agent?: string } = {}): Promise<void> {
  const settings = getSettings()
  // a conversation keeps its own agent and folder, while they're still there
  const harness = req.harness && isHarness(req.harness) ? req.harness : settings.harness
  const workdir = req.workdir && (isFolder(req.workdir) || (isRemote(req.workdir) && !!getComputer(computerOf(req.workdir)!))) ? req.workdir : settings.workdir
  if (!harness) throw new Error('Pick a harness first.')
  // one of the person's own agents asks for things under its own name
  const as = typeof req.as === 'string' && req.as.trim() ? `${req.as.trim().slice(0, 60)} (${adapter(harness).name})` : undefined
  runs.set(req.runId, { folder: workdir, agent: opts.agent ?? as ?? adapter(harness).name })
  // it works on its conversation's screen, whichever one the person moves to
  const screen = pinRun(req.runId, req.screen)
  emit('agent.run', { harness, on: isRemote(workdir) ? 'ssh' : 'this' })
  // what's syncing changes between runs, so each run is told afresh
  let brief = ''
  try {
    brief = dataBrief(screen)
  } catch {
    /* no brief is better than no run */
  }
  // and what's on the screen, with the widget the person selected: Pi reads files where Claude Code has tools
  const seen = (files: boolean) => {
    try {
      return uiBrief(showingScreen() ?? screen, files ? dataDir(app.getPath('userData')) : undefined, screen)
    } catch {
      return ''
    }
  }
  // jobs: a worker hears about its own; a conversation's agent hears what's really going on with all of them
  let jobs = ''
  try {
    jobs = opts.worker ? `${WORKER_GUIDE}\n\n${opts.worker}` : [JOBS_GUIDE, jobsBrief()].filter(Boolean).join('\n\n')
  } catch {
    /* as above */
  }
  // the names in their world, so a misheard one can be read from context
  let names = ''
  try {
    names = namesBrief(workdir)
  } catch {
    /* as above */
  }
  const toldClaude = [brief, seen(false), names, jobs].filter(Boolean).join('\n\n')
  const toldPi = [brief, seen(true), names].filter(Boolean).join('\n\n')
  const run = toldClaude
    ? { claude: { ...ctx.claude, systemPrompt: `${ctx.claude.systemPrompt}\n\n${toldClaude}` }, pi: { systemPrompt: `${ctx.pi.systemPrompt}\n\n${toldPi}` } }
    : ctx
  // on another computer: told where it is, with mine's tools reached through the bridge
  const remote = isRemote(workdir)
    ? {
        ctx: (name: string) => {
          const r = ctx.remote(name)
          // Pi there reaches neither mine's tools nor its files, so it only hears what the screen holds
          const add = (p: string, t: string) => (t ? `${p}\n\n${t}` : p)
          return { claude: { mcpConfig: '', systemPrompt: add(r.claude.systemPrompt, toldClaude) }, pi: { systemPrompt: add(r.pi.systemPrompt, brief) } }
        },
        mcp: ctx.mcp,
        env: {},
      }
    : undefined
  return runAgent(harness, workdir, run, req, send, remote).finally(() => {
    // whatever it was still asking the person about no longer matters
    runs.delete(req.runId)
    unpinRun(req.runId)
    dropPermissions(req.runId)
  })
}

function wireIpc() {
  // the agents on whichever computer the working folder is on
  ipcMain.handle('harness:detect', async () => {
    const s = getSettings()
    const id = computerOf(s.workdir)
    if (id && getComputer(id)) {
      const there = await remoteHarnesses(id, true)
      if (there.some((h) => h.found)) return there
      // it isn't answering (or has no agents): carry on here rather than strand the person on another computer
      const back = s.folders?.this && isFolder(s.folders.this) ? s.folders.this : app.getPath('home')
      win?.webContents.send('settings:changed', setSettings({ workdir: back }))
      win?.webContents.send('computers:fell-back', getComputer(id)!.name)
    }
    return detectHarnesses(true)
  })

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
      title: 'Which folder should this channel work in?',
      defaultPath: typeof from === 'string' && from ? from : getSettings().workdir,
      properties: ['openDirectory', 'createDirectory'],
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle('settings:use-workdir', async (_e, folder: string): Promise<Answer<Settings>> => {
    if (isRemote(folder)) {
      const id = computerOf(folder)!
      if (!getComputer(id)) return { ok: false, error: `mine doesn’t know the computer ${id} any more.` }
      if (!(await remoteFolderThere(folder))) return { ok: false, error: `${folder} isn’t there any more.` }
      return { ok: true, value: getSettings().workdir === folder ? getSettings() : setSettings({ workdir: folder }) }
    }
    const there = typeof folder === 'string' && !!folder && !!statSync(folder, { throwIfNoEntry: false })?.isDirectory()
    if (!there) return { ok: false, error: `${folder} isn’t there any more.` }
    return { ok: true, value: getSettings().workdir === folder ? getSettings() : setSettings({ workdir: folder }) }
  })
  ipcMain.handle('settings:copy-workdir', () => {
    // a folder on another computer copies as its path there, which is what a terminal on it wants
    const { workdir } = getSettings()
    const path = isRemote(workdir) ? parseLocation(workdir).path : workdir
    clipboard.writeText(path)
    return path
  })

  ipcMain.handle('speech:status', () => speechStatus())
  ipcMain.handle('speech:prepare', () => prepareSpeech())
  ipcMain.handle('speech:transcribe', (_e, samples: Float32Array) => transcribe(samples))
  onSpeechStatus((s) => win?.webContents.send('speech:status', s))
  ipcMain.handle('speech:models', () => speechModels())
  ipcMain.handle('speech:use', (_e, id: string) => useSpeechModel(String(id)))
  ipcMain.handle('speech:remove', (_e, id: string) => removeSpeechModel(String(id)))
  ipcMain.handle('speech:language', () => speechLanguage())
  ipcMain.handle('speech:set-language', (_e, code: string) => setSpeechLanguage(typeof code === 'string' ? code : ''))
  ipcMain.handle('speech:begin', () => startDictation())
  ipcMain.handle('speech:end', () => endDictation())
  ipcMain.handle('speech:listen', (_e, on: boolean) => (on ? startListening() : stopListening()))
  ipcMain.on('speech:feed', (_e, samples: Float32Array) => feedSpeech(samples))
  onHandsFree({
    onVoice: (s) => win?.webContents.send('speech:voice', s),
    onHeard: (h) => win?.webContents.send('speech:heard', h),
    onHearing: (text) => win?.webContents.send('speech:hearing', text),
  })

  ipcMain.handle('agent:run', (e, req: RunRequest) => {
    void launchRun(req, (ev) => {
      if (!e.sender.isDestroyed()) e.sender.send('agent:event', ev)
    })
  })
  ipcMain.handle('agent:detached', (): DetachedInfo[] =>
    detachedRuns().map((r) => ({ runId: r.runId, conversationId: r.conversationId, computer: r.computer, alone: r.alone, startedAt: r.startedAt })),
  )
  ipcMain.handle('agent:attach', (e, runId: string) => {
    const rec = detachedRun(String(runId))
    if (!rec) return
    runs.set(rec.runId, { folder: locationOf(rec.computer, rec.dir), agent: rec.agent })
    attachThere(rec.runId, (ev) => {
      if (!e.sender.isDestroyed()) e.sender.send('agent:event', ev)
      if (ev.type === 'done' || ev.type === 'error') {
        runs.delete(rec.runId)
        dropPermissions(rec.runId)
      }
    }, { ctx: () => ctx, mcp: ctx.mcp, env: {} })
  })
  // "keep going on your own": only ever from the window, where the command refuses agents (App.tsx)
  ipcMain.handle('agent:alone', async (_e, runId: string, on: boolean): Promise<Answer<boolean>> => {
    try {
      await setAlone(String(runId), on === true)
      return { ok: true, value: on === true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })
  ipcMain.handle('agent:cancel', (_e, runId: string) => cancelAgent(runId))
  ipcMain.handle('agent:stop-tool', (_e, runId: string, toolId: string) => stopTool(runId, toolId))
  // signing an agent back in when its login ran out (main/harness/login.ts)
  onSignIn((s) => win?.webContents.send('agent:sign-in', s))
  ipcMain.handle('agent:sign-in', (_e, harness: string): Promise<Answer> | Answer =>
    isHarness(String(harness)) ? signIn(harness as HarnessId) : { ok: false, error: `Unknown agent: ${harness}` },
  )
  ipcMain.handle('agent:sign-in-code', (_e, code: string) => signInCode(code))
  ipcMain.handle('agent:sign-in-cancel', () => cancelSignIn())
  ipcMain.handle('agent:sign-in-state', () => signInState())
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
    timers.set(
      collection,
      setTimeout(() => {
        win?.webContents.send('data:changed', collection)
        mobileDataChanged(collection)
      }, 60),
    )
  })
  // kept files (data-files.ts) no document mentions any more, cleared once things have settled
  setTimeout(() => {
    try {
      sweepFiles(dir, (c) => collectionText(dir, c))
    } catch (err) {
      console.error('Sweeping kept files failed:', err)
    }
  }, 60_000)
}

app.whenReady().then(() => {
  fixDevShortcut(APP_ID)
  // The microphone and camera are the only permissions, and only the window gets them; widgets get the camera's frames from it (camera.ts).
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => {
    cb(mediaAllowed(permission, details as { requestingUrl?: string }))
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media')

  nativeTheme.themeSource = getSettings().theme
  watchTheme(() => win, lookChanged)
  wireData()
  wireFiles()
  wireTerminal(() => win)
  wireScreenshot()
  wireClipboardWatch(() => win)
  wireCamera(() => win)
  wireWidgets(() => win)
  wireScreens(() => win)
  wireTeam()
  wireUi()
  // a standing approval is only ever made from the person's click on an ask card
  wirePermissions(() => win, (offer, kind) =>
    kind === 'job-all' && offer.job
      ? addJobWideGrant(offer.job).id
      : addGrant({ connection: offer.connection, name: offer.name, method: offer.method, pattern: offer.pattern, ...(kind === 'job' && offer.job ? { job: offer.job } : {}) }).id,
  )
  wireGrants(() => win, { alive: jobAlive })
  wireThemes(() => win)
  wireConnections(() => win)
  // secrets in the person's vault (spec/mine-vault.md): pairing forgets every copy here
  wireVault(() => win, {
    paired: () => {
      useVaultForSecrets()
      forgetDecisionKeys()
    },
    forgotten: () => stopUsingVault(),
  })
  wireShare(() => win)
  wireAppCalls(ask)
  wireUpdates(() => win)
  wireCollections(() => win)
  wireBackup(() => win)
  wireEvents(() => win)
  // events between phone pages, widgets, commands and agents, and what mine does about them (bus.ts, reactions.ts)
  wireBus(() => win)
  wireReactions({
    command: (name, params) => runCommand(name, params, '', 'agent'),
    // the same call an agent would make, on the channel the reaction was made in: a change still asks the person
    request: async (step, title, screen) => {
      const run = reactionRunId()
      pinRun(run, screen ?? undefined)
      try {
        const who = `Your reaction “${title}”`
        const { do: _do, method, ...call } = step
        const text = await connectionsPipe((tool, input, runId, outside, _who, extra) => ask(tool, input, runId, outside, who, extra), () => undefined).connectionCall({
          ...call,
          ...(method !== undefined ? { verb: method } : {}),
          run,
        })
        try {
          return JSON.parse(text)
        } catch {
          return text
        }
      } finally {
        unpinRun(run)
      }
    },
    ask: sendToAgent,
    open: openOnPhone,
    approval: async (title, on, steps) => (await ask('save_reaction', { title, on, steps }, undefined, 'mine', 'Your agent', { once: true })).allow,
    changed: mobileChanged,
    done: tellPhone,
  })
  // the person's phone, over the local network (mobile/index.ts)
  wireMobile(() => win)
  wireComputers(() => win)
  wireKits(() => win)
  // the laptop opened again: runs on other computers that went out of reach are tried straight away
  powerMonitor.on('resume', retryAway)
  powerMonitor.on('unlock-screen', retryAway)
  emit('app.opened', { version: app.getVersion(), os: ['win32', 'darwin', 'linux'].includes(process.platform) ? process.platform : 'other', arch: ['x64', 'arm64'].includes(process.arch) ? process.arch : 'other' })
  const showWidget = (name: string, props: unknown, run?: string) => win?.webContents.send('widgets:show', { name, props, run })
  const pipe = wireCommands(() => win, {
    showWidget,
    pipe: {
      widgets: () => widgets(),
      reloadWidgets: () => reloadWidgets(),
      themes: () => listThemes(),
      show: (req) => showWidget(String(req.name ?? ''), req.props ?? {}, req.run ? String(req.run) : undefined),
      // a widget an agent just made goes on the person's screen, waiting for their OK there
      place: (req) => win?.webContents.send('widgets:place', { name: String(req.name ?? '') }),
      // what the person sees right now: the screen in view, its widgets and the one they selected,
      // and the conversation's own screen when that's another one (ui-context.ts)
      uiContext: (req) => uiContext(showingScreen() ?? screenFor(req), runScreenOf(req)),
      widgetDetail: (req) => widgetDetail(String(req.name ?? ''), screenFor(req), typeof req.file === 'string' && req.file ? req.file : undefined),
      // an agent asking the person before it does something; only their click answers
      permission: (req) => ask(String(req.tool ?? ''), req.input, req.run ? String(req.run) : undefined),
      // an agent's camera_still: a still from the webcam, only after the person says yes ("allow all" never covers it)
      cameraStill: async (req) => {
        const runId = req.run ? String(req.run) : undefined
        const run = runs.get(runId ?? '')
        if (run && computerOf(run.folder)) throw new Error('The camera only reaches agents on this computer for now.')
        const collection = typeof req.collection === 'string' && req.collection ? req.collection : undefined
        const ok = await ask('camera_still', collection ? { collection } : {}, runId, 'camera')
        if (!ok.allow) throw new Error(ok.message ?? 'The person said no to the camera.')
        return takeStill(collection)
      },
      // an agent's add_voice_words: more ways the speech model wrote one of the person's words.
      // Swaps rewrite what they say, so it's always their click, never "allow all"
      addVoiceWords: async (req) => {
        const meant = String(req.meant ?? '').trim().slice(0, 60)
        const was = getSettings().speechWords ?? []
        const word = was.find((w) => w.meant.trim().toLowerCase() === meant.toLowerCase())
        const have = new Set([...(word?.heard ?? []), word?.meant ?? meant].map(heardKey))
        const heard = [...new Set((Array.isArray(req.heard) ? req.heard : []).map((h) => String(h).trim().slice(0, 60)).filter((h) => heardKey(h)))]
          .filter((h) => !have.has(heardKey(h)))
          .slice(0, 20)
        if (!meant) throw new Error('Say which word they meant.')
        if (!heard.length) return { meant, added: [], new: !word }
        const ok = await ask('add_voice_words', { word: meant, heard }, req.run ? String(req.run) : undefined, undefined, undefined, { once: true })
        if (!ok.allow) throw new Error(ok.message ?? 'The person said no.')
        const now = getSettings().speechWords ?? []
        const i = now.findIndex((w) => w.meant.trim().toLowerCase() === meant.toLowerCase())
        const next = i < 0 ? [...now, { meant, heard }] : now.map((w, j) => (j === i ? { ...w, heard: [...w.heard, ...heard] } : w))
        win?.webContents.send('settings:changed', setSettings({ speechWords: next }))
        return { meant: i < 0 ? meant : now[i].meant, added: heard, new: i < 0 }
      },
      // the tools the person uses every day (see main/connections)
      ...connectionsPipe(ask, jobOfRun),
      // usage events: what mine sends, and where (see main/events)
      ...eventsPipe(),
      // phone pages, reactions and events (see main/mobile)
      ...mobilePipe(screenFor),
      // jobs: long work mine keeps going on its own (main/jobs.ts). A conversation's agent starts and steers them;
      // a worker reports on its own item, tied to it by its run
      jobStart: async (req) => {
        if (isWorker(req.run)) throw new Error('A job’s worker can’t start other jobs.')
        const screen = screenFor(req)
        // standing approvals it needs: checked, then OKed once by the person before it starts
        const wants = checkJobGrants(req.approvals, screen)
        let approvals: 'none' | 'granted' | 'declined' = 'none'
        if (wants.length) {
          const title = String(req.title ?? '').trim().slice(0, 120) || 'a job'
          const r = await ask('connection_approvals', { job: title, rules: wants.map((w) => `${w.name}: ${w.method} ${w.pattern}`) }, req.run ? String(req.run) : undefined, 'connections', undefined, { once: true })
          approvals = r.allow ? 'granted' : 'declined'
        }
        const job = startJob({ ...req, screen })
        if (approvals === 'granted') addGrantsForJob(wants, job.id)
        return { ...job, approvals }
      },
      jobs: (req) => jobsReport(typeof req.id === 'string' && req.id ? req.id : undefined),
      jobControl: (req) => {
        const id = typeof req.id === 'string' && req.id ? req.id : undefined
        if (isWorker(req.run) && (!id || id === workerJob(req.run))) throw new Error('A worker doesn’t steer its own job: report with job_item instead.')
        return controlJob(id, String(req.action ?? '') as JobAction, typeof req.item === 'string' && req.item ? req.item : undefined)
      },
      jobCheckpoint: (req) => checkpoint(req.run, req),
      jobItem: (req) => reportItem(req.run, req),
      jobLog: (req) => workerLog(req.run, req.text),
      // set_workdir from an agent on another computer: a folder there
      remoteWorkdir: async (req) => {
        const c = getComputer(String(req.computer ?? ''))
        if (!c) throw new Error('mine doesn’t know that computer any more.')
        const loc = await remoteFolder(c, String(req.path ?? ''), String(req.from ?? getSettings().workdir))
        setSettings({ workdir: loc })
        return loc
      },
    },
  })
  ctx = agentContext(pipe)

  // jobs belong to mine, not to a conversation: a worker per item, started the way a conversation's agent is
  wireJobs(() => win, {
    start: ({ runId, harness, folder, screen, prompt, agent, job }, send) =>
      launchRun({ runId, prompt, harness: harness as HarnessId, workdir: folder, screen }, send, {
        agent,
        worker: `Your job is “${job.title}” (${job.id}). Its folder is ${folder}.`,
      }),
    cancel: cancelAgent,
    pid: agentPid,
    asking: isAsking,
    ask: (tool, input, folder, agent) => askPermission({ tool, input, folder, agent }),
  })

  wireIpc()
  wireDecisions()
  wireConversations()
  wireConversationExport(() => win)
  wireAttachments(() => win)
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  // jobs stay as they are on disk, so their workers' ends aren't taken for crashes
  stopJobsForQuit()
  cancelAll()
  cancelSignIn()
  closeAllSessions()
  stopTerminals()
  stopBridge()
  stopMobile()
  stopSpeech()
  void stopEvents()
})
