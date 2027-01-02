import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { LayoutDashboard, PanelLeftOpen, Plug, Plus, Store, X } from 'lucide-react'
import { arrangeMenu, canDrop, groupsOf, screenOrder, spacesOf, without, type Space } from '@shared/menu'
import type { CommandListItem, CommandParam, CommandsState, Place as InView } from '@shared/commands'
import { decisionProvider, type RouteResult } from '@shared/decisions'
import { speechEdits, tidySpeech } from '@shared/speech-tidy'
import { rememberEdits } from '@/lib/spokenEdits'
import { useVault } from './lib/useVault'
import { canSignIn, type Attachment, type ClipboardImage, type ConversationLabel, type ConversationSummary, type HarnessId, type HarnessInfo, type Settings, type SignInState, type SpeechModel, type ThemePref } from '@shared/ipc'
import { ALL, describeRule, sameFolder, type PermissionAsk, type PermissionRule } from '@shared/permissions'
import { GRID, isMenuIcon, kindOf, MENU_ICONS, type MenuGroup, type MenuNode, type Screen, type ScreenKind, type ScreenItem, type WidgetInfo } from '@shared/widgets'
import type { Collection, CollectionKind, ImportResult } from '@shared/collections'
import type { BackupCounts } from '@shared/backup'
import { grantLabel, type Connection, type GrantsState } from '@shared/connections'
import { computerOf, isRemote, showLocation, type ComputerInfo, type ComputersState } from '@shared/computers'
import type { KitMode, KitsState } from '@shared/kits'
import { FINISHED, ITEM_ENDED, jobStateText, type JobAction, type JobSettings, type JobView } from '@shared/jobs'
import { calledIn, LIMITS, MINE, MINE_AGENT, type Channel, type TeamAgent } from '@shared/team'
import type { Theme } from '@shared/theme'
import { sameLook, themeOf, type ThemeInfo } from '@shared/themes'
import { ChatDock, clampPanel, DockComposer, PANEL, type DockState } from '@/components/ChatDock'
import { Conversation, copyText, pickedText, startReading } from '@/components/Conversation'
import { ConversationMenu } from '@/components/ConversationMenu'
import { DropHint } from '@/components/Attachments'
import { QueueStrip } from '@/components/QueueStrip'
import { takeFiles, useFileDrop } from '@/lib/attachments'
import { isEcho, stopReading, useReading } from '@/lib/readAloud'
import { Marketplace, type MarketFilter, type MarketKind } from '@/components/Marketplace'
import { ThemeShelf } from '@/components/ThemeShelf'
import { ScopeContext, ScreenStart, ServiceShelf, SetupNotice, stopSyncAsk, takeOff as takeToolOff, whereItIs, type Scope } from '@/components/Connections'
import { CollectionsShelf, ExportSummary, countOf, itemsOf, type Thing } from '@/components/Collections'
import { ConfirmHost, confirmFirst, confirmShowing, type ConfirmAsk } from '@/components/ConfirmDialog'
import { ShareHost, showSharePlan } from '@/components/ShareDialog'
import { useShare } from '@/lib/useShare'
import { useMobile } from '@/lib/useMobile'
import { PhoneAsking, PhoneFiles } from '@/components/Phone'
import { SHARE_EVERY, type ShareEvery } from '@shared/share'
import { useCollections } from '@/lib/useCollections'
import { answerCaptures, listCameras, listMicrophones } from '@/lib/camera'
import { scopeTo, setupLeft, useConnections } from '@/lib/useConnections'
import { useNavigation, type Place } from '@/lib/useNavigation'
import { keysFor, MAC, shortcutOf, type ShortcutId } from '@/lib/shortcuts'
import { ScreenGrid } from '@/components/ScreenGrid'
import { SETTINGS_SECTIONS, SettingsPage, type SettingsSection } from '@/components/Settings'
import { ScreenSettings } from '@/components/ScreenSettings'
import { ScreenSwitcher, type Stage } from '@/components/ScreenSwitcher'
import { Uploads } from '@/components/Uploads'
import { ScreenDock } from '@/components/ScreenDock'
import { ICON_NAMES } from '@/lib/menuIcons'
import { clampBox, rowsUsed, settle, whereIs } from '@/lib/grid'
import { useScreens } from '@/lib/useScreens'
import { cn } from '@/lib/utils'
import { DecisionsSetup } from '@/components/DecisionsSetup'
import { Explorer, type ExplorerHandle } from '@/components/Explorer'
import { FileTabs, STRIP, type FileTab } from '@/components/FileTabs'
import { QuickOpen } from '@/components/QuickOpen'
import { TerminalDrawer, type TerminalHandle } from '@/components/Terminal'
import { guessHarness, HarnessPicker } from '@/components/HarnessPicker'
import { PermissionPrompt } from '@/components/PermissionPrompt'
import { ApprovalsTray, type AskGroup } from '@/components/ApprovalsTray'
import { History } from '@/components/History'
import { activityOf, type Activity } from '@/components/Conversations'
import { AgentDialog, ChannelDialog, WorkspaceDialog } from '@/components/TeamDialogs'
import { PlaceHeader, PlaceIntro, WorkspaceRail, WorkspaceSidebar, type ChatRow } from '@/components/Workspace'
import { ThemeWatch } from '@/components/ThemeWatch'
import { announce, useStatus } from '@/lib/status'
import { fileQueryFrom } from '@/lib/findQuery'
import { baseName } from '@/components/FilePreview'
import { TitleBar } from '@/components/TitleBar'
import { FolderBar } from '@/components/FolderBar'
import { PictureTray } from '@/components/PictureTray'
import { SignInCard } from '@/components/SignIn'
import { ContextMeter, useSlashMenu, type Slash } from '@/components/SlashMenu'
import { findMentions, isQuoting, pointsAtFile } from '@/lib/mentions'
import { areaOf, WIDGET_AREA } from '@/lib/commandAreas'
import { AbilitiesContext, CommandShelfContext, hushed, useAppCommands, type Abilities, type AppCommand, type AppOutcome, type PutCommands, type RunFrom } from '@/lib/abilities'
import { stopIntent } from '@/lib/intent'
import { useConversation, type Cast } from '@/lib/useConversation'
import { useTeam, type AgentFields, type ChannelFields } from '@/lib/useTeam'
import { useSpeech } from '@/lib/useSpeech'
import { languageName, useSpeechModels } from '@/lib/useSpeechModels'
import { useUpdates } from '@/lib/useUpdates'
import { useUsageEvents } from '@/lib/useUsageEvents'
import { setAllSaid } from '@/lib/saidOpen'

function typingInto(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

const MODES: Record<ThemePref, string> = { light: 'light mode', dark: 'dark mode', system: 'the system’s light or dark setting' }

/** Shown on the empty conversation until the person has had one. The last builds something, which is mine's point. */
const FIRST_TRIES = ['What can you do?', 'Give mine a warmer look', 'Make me a widget that counts down to Friday']

type ChatState = 'full' | DockState

/** What the tab strip calls whatever is behind the files. */
const STAGE_NAMES: Record<Stage['kind'], string> = { screen: 'Board', 'screen-settings': 'Workspace settings', market: 'Marketplace', setup: 'Your tools', uploads: 'Files', settings: 'Settings' }

/** A remembered conversation state, read safely. The panel was once a window in the corner. */
const asChat = (v: string): ChatState => (v === 'full' || v === 'button' ? v : v === 'panel' || v === 'window' ? 'panel' : 'full')

/** A half-written message: each conversation keeps its own. */
type Draft = { text: string; files: Attachment[] }
const NO_DRAFT: Draft = { text: '', files: [] }

/** The code in a reply, block by block. */
const codeIn = (md: string) => [...md.matchAll(/^[ \t]*(```+|~~~+)[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm)].map((m) => m[2].replace(/\n$/, ''))

const clipped = (s: string, n = 80) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}

/** Small things remembered between launches (where you were, how the conversation sat). */
function remembered<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}
function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable: nothing to keep */
  }
}

const ARRANGE = {
  bigger: 'Bigger',
  smaller: 'Smaller',
  wider: 'Wider',
  narrower: 'Narrower',
  taller: 'Taller',
  shorter: 'Shorter',
  left: 'To the left edge',
  right: 'To the right edge',
  top: 'To the top',
  bottom: 'To the bottom',
} as const

/** A widget moved or resized the way someone asked, keeping to the grid and its smallest size. */
function arranged(it: ScreenItem, how: keyof typeof ARRANGE, min: { w: number; h: number }, all: ScreenItem[]): ScreenItem {
  const n = { ...it }
  const others = all.filter((i) => i.id !== it.id)
  if (how === 'bigger') (n.w += 2), (n.h += 1)
  else if (how === 'smaller') (n.w -= 2), (n.h -= 1)
  else if (how === 'wider') n.w += 2
  else if (how === 'narrower') n.w -= 2
  else if (how === 'taller') n.h += 1
  else if (how === 'shorter') n.h -= 1
  else if (how === 'left') n.x = 0
  else if (how === 'right') n.x = GRID.cols - n.w
  else if (how === 'top') n.y = 0
  else if (how === 'bottom') n.y = rowsUsed(others)
  if (n.x + n.w > GRID.cols) n.x = GRID.cols - n.w
  return clampBox(n, min)
}

/** How long a delete an agent asked for waits on the person: its call gives up at 15 seconds. */
const AGENT_WAIT = 14_000

/** Ask before deleting. An agent's question closes as a no before its call gives up. */
const many = (k: number, one: string) => (k ? `${k} ${one}${k === 1 ? '' : 's'}` : '')

/** What a backup holds, as words: "4 screens in 2 groups, 7 widgets". */
function backupParts(c: BackupCounts): string[] {
  return [
    c.screens ? `${many(c.screens, 'workspace')}${c.groups ? ` in ${many(c.groups, 'group')}` : ''}` : many(c.groups, 'group'),
    many(c.widgets, 'widget'),
    many(c.commands, 'command'),
    many(c.themes, 'theme'),
    c.connections ? `${many(c.connections, 'connection')}${c.syncs ? ` with ${many(c.syncs, 'sync')}` : ''}` : many(c.syncs, 'sync'),
    many(c.collections, 'collection'),
    c.data ? `${c.data} data ${c.data === 1 ? 'collection' : 'collections'}` : '',
    many(c.files, 'file'),
    many(c.conversations, 'conversation'),
  ].filter(Boolean)
}

const sure = (q: ConfirmAsk, from?: RunFrom) => confirmFirst({ ...q, timeout: from === 'agent' ? AGENT_WAIT : undefined })

/** The person kept it: a command says so, and an agent hears that nothing was deleted. */
function kept(what: string, from?: RunFrom): AppOutcome {
  if (from === 'agent') throw new Error(`The person didn’t say yes, so ${what} wasn’t deleted.`)
  return { say: `Kept ${what}`, quiet: true }
}

const forgetIn = (kind: CollectionKind, id: string) => void window.mine.collections.forget({ kind, id })

function needsYou(w: ImportResult['waiting']) {
  const lines: string[] = []
  if (w.widgets) lines.push(`${countOf('widget', w.widgets)} ${w.widgets === 1 ? 'needs' : 'need'} your OK before ${w.widgets === 1 ? 'it runs' : 'they run'}. You’ll see the Approve button where it shows up.`)
  if (w.sources) lines.push(`${w.sources === 1 ? '1 sync needs' : `${w.sources} syncs need`} your OK in your tools.`)
  if (w.connections) lines.push(`${countOf('connection', w.connections)} ${w.connections === 1 ? 'needs' : 'need'} you to sign in or paste a token. Nothing you typed in comes with a collection.`)
  return lines
}

export default function App() {
  const [harnesses, setHarnesses] = useState<HarnessInfo[] | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  // what's being written in each conversation, by its id: the words and what's going with them
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => remembered<Record<string, Draft>>('mine.drafts', {}))
  const draftsRef = useRef(drafts)
  /** The conversation on screen (kept current below, once it exists). */
  const draftFor = useRef('')
  const changeDraft = (id: string, fn: (d: Draft) => Draft) => {
    const { [id]: was = NO_DRAFT, ...rest } = draftsRef.current
    const d = fn(was)
    draftsRef.current = d.text || d.files.length ? { ...rest, [id]: d } : rest
    setDrafts(draftsRef.current)
  }
  const setDraft = (to: string | ((s: string) => string)) =>
    changeDraft(draftFor.current, (d) => ({ ...d, text: typeof to === 'function' ? to(d.text) : to }))
  const setFiles = (to: Attachment[] | ((f: Attachment[]) => Attachment[]), id = draftFor.current) =>
    changeDraft(id, (d) => ({ ...d, files: typeof to === 'function' ? to(d.files) : to }))
  useEffect(() => {
    // the latest forty are plenty
    const t = setTimeout(() => remember('mine.drafts', Object.fromEntries(Object.entries(drafts).slice(-40))), 400)
    return () => clearTimeout(t)
  }, [drafts])
  const drafted = useRef((id: string) => !!draftsRef.current[id])
  // a picture just copied to the clipboard, offered once
  const [offer, setOffer] = useState<ClipboardImage | null>(null)
  const voiceRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const harness = harnesses?.find((h) => h.id === settings?.harness && h.found)
  const found = useMemo(() => (harnesses ?? []).filter((h) => h.found), [harnesses])
  // the screen a new conversation belongs to: the one in use (kept current below, once screens are known)
  const screenNow = useRef<string | null>(null)
  // the workspace a screen is in (kept current below, once screens are known)
  const spaceIdOf = useRef((screen: string) => screen)
  // the person's agents, and each workspace's channels
  const team = useTeam(spaceIdOf)
  // who answers a message in a conversation (kept current below, once workspaces are known)
  const castFor = useRef((_id: string, _text: string): (Cast | null)[] => [])
  const convo = useConversation(harness, settings?.workdir, screenNow, drafted, castFor)
  // the conversation the person was last in is up, so what mine has to say can go in it
  const [arrived, setArrived] = useState(false)
  draftFor.current = convo.id
  const { text: draft, files } = drafts[convo.id] ?? NO_DRAFT
  // finding words in a conversation: which one, and what to look for to begin with
  const [finding, setFinding] = useState<{ id: string; q: string } | null>(null)
  const find = finding?.id === convo.id ? finding : null
  // what mine is telling the person: it shows in the folder bar at the top (see lib/status.ts)
  const status = useStatus()
  const say = (text: string) => {
    if (hushed()) return
    announce(text)
  }

  // 'first' during onboarding, 'edit' when opened from settings
  const [setup, setSetup] = useState<null | 'first' | 'edit'>(null)
  useEffect(() => {
    if (harness && settings && !settings.decisions && setup === null) setSetup('first')
  }, [harness, settings, setup])
  const decisionsOn = !!settings?.decisions && settings.decisions.provider !== 'off'
  // When instant commands can't run, say so in the thread (once, until they work again) rather than quietly handing everything to the agent.
  const decisionsWarned = useRef(false)
  const warnDecisions = (why: string) => {
    if (decisionsWarned.current) return
    decisionsWarned.current = true
    convo.note(`Instant commands aren’t working: ${why.replace(/\.?\s*$/, '.')} Say “decisions settings” to fix it. Until then, everything goes to the agent.`)
  }
  // Pairing a vault forgets the decisions key on this computer: point out when the vault doesn't have it yet.
  const vault = useVault()
  const vaultUrl = vault?.paired?.url
  useEffect(() => {
    if (!vaultUrl || !decisionsOn || !arrived) return
    void window.mine.decisions.status().then((s) => {
      const p = s.settings?.provider
      if (p && p !== 'off' && !s.keys[p]) warnDecisions(`your ${decisionProvider(p).name} key isn’t in your vault yet`)
    })
  }, [vaultUrl, decisionsOn, arrived])
  const setAndKeep = async (patch: Partial<Settings>) => setSettings(await window.mine.settings.set(patch))
  const [cameras, setCameras] = useState<string[]>([])
  const [microphones, setMicrophones] = useState<string[]>([])
  const speechModels = useSpeechModels()

  // ---- what the person and agents have added: commands, widgets ---------------

  const [commands, setCommands] = useState<CommandsState | null>(null)
  const [widgets, setWidgets] = useState<WidgetInfo[]>([])
  useEffect(() => {
    void window.mine.commands.list().then(setCommands)
    void window.mine.widgets.list().then(setWidgets)
    const a = window.mine.commands.onChange(setCommands)
    const b = window.mine.widgets.onChange(setWidgets)
    return () => (a(), b())
  }, [])
  // errors the person's widgets hit while running, by widget id, so they can go to the agent
  const [widgetErrors, setWidgetErrors] = useState<Record<string, string>>({})
  const widgetError = useCallback(
    (id: string, error: string | null) =>
      setWidgetErrors((e) => {
        if ((e[id] ?? null) === error) return e
        const next = { ...e }
        if (error) next[id] = error
        else delete next[id]
        return next
      }),
    [],
  )
  // straight to the agent, past the decisions model (set once the conversation exists, below)
  const toAgentRef = useRef((_text: string) => {})
  const fixWidget = (id: string, error?: string) => {
    const w = widgets.find((x) => x.id === id)
    const problem = error ?? widgetErrors[id] ?? w?.error
    if (!w || !problem) return false
    toAgentRef.current(
      `My “${w.title}” widget (${w.id}, in ${w.dir}) isn’t working. It shows this error:\n\n${problem}\n\nCan you work out why and fix it, then show it to me so I can approve the change.`,
    )
    return true
  }
  const fixWidgetRef = useRef(fixWidget)
  fixWidgetRef.current = fixWidget
  // a command an agent made and that isn't approved yet gets a card in the conversation
  useEffect(() => {
    if (!arrived) return
    for (const p of commands?.pending ?? []) convo.askApproval('command', p.name)
  }, [commands, convo.askApproval, arrived])
  // (widgets ask where they're shown, in place of the widget)

  // ---- past conversations ------------------------------------------------------

  const [historyOpen, setHistoryOpen] = useState(false)
  // what the list of past conversations looks for when it opens
  const [historyFor, setHistoryFor] = useState('')
  // the file explorer. It stays on the page (out of sight) while files are open, so
  // their tabs and unsaved text survive going back to the screen. fresh: it opened
  // for one file rather than to browse, so closing the last tab goes back too.
  const [explorer, setExplorer] = useState<{ root: string; file?: string; asked: number; fresh: boolean } | null>(null)
  const [filesShown, setFilesShown] = useState(false)
  const [fileTabs, setFileTabs] = useState<{ tabs: FileTab[]; active?: string }>({ tabs: [] })
  const fileTabsRef = useRef(fileTabs)
  fileTabsRef.current = fileTabs
  const [quickOpen, setQuickOpen] = useState(false)
  // a find-file search under way: what's being looked for
  const [searching, setSearching] = useState<string | undefined>()

  // ---- other computers agents can work on, over SSH (main/remote) ------------------

  const [computers, setComputers] = useState<ComputersState | null>(null)
  const [addingComputer, setAddingComputer] = useState(false)
  const [kits, setKits] = useState<KitsState>({})
  useEffect(() => {
    void window.mine.kits.list().then(setKits)
    return window.mine.kits.onChange(setKits)
  }, [])
  useEffect(() => {
    void window.mine.computers.list().then(setComputers)
    const a = window.mine.computers.onChange(setComputers)
    const b = window.mine.computers.onFellBack((name) => say(`${name} isn’t answering, or has no agents yet, so mine is working on this computer.`))
    return () => (a(), b())
  }, [])
  const computerList = computers?.computers ?? []
  // long work mine keeps going on its own (main/jobs.ts), and its settings
  const [jobList, setJobList] = useState<JobView[]>([])
  const [jobPrefs, setJobPrefs] = useState<JobSettings | null>(null)
  useEffect(() => {
    void window.mine.jobs.list().then(setJobList)
    void window.mine.jobs.settings().then(setJobPrefs)
    return window.mine.jobs.onChange(setJobList)
  }, [])
  /** A job in a line, honest about when its worker was last heard from. */
  const jobLine = (j: JobView) => {
    const at = j.items.find((i) => i.state === 'running') ?? j.items.find((i) => i.state === 'pending')
    const heard = j.heartbeat ? `, last heard from ${Math.max(0, Math.round((Date.now() - j.heartbeat) / 60_000))} min ago` : ''
    const done = j.items.filter((i) => i.state === 'done').length
    return `${j.title}: ${jobStateText(j)}${j.state === 'running' ? heard : ''}${at && !FINISHED.includes(j.state) ? `, on ${at.title}` : ''} (${done} of ${j.items.length} done)`
  }
  /** Pausing, resuming, cancelling, retrying and skipping: only the ones that fit a job there is. */
  const jobCommands = (): AppCommand[] => {
    const pick = (fits: (j: JobView) => boolean) => {
      const options = jobList.filter(fits).map((j) => ({ value: j.id, description: `${j.title} (${jobStateText(j)})` }))
      return options.length ? { about: 'job' as const, description: 'Which job (the latest that fits, if not said)', options } : undefined
    }
    const items = (fits: (j: JobView, i: JobView['items'][number]) => boolean) =>
      jobList.flatMap((j) => j.items.filter((i) => fits(j, i)).map((i) => ({ value: `${j.id}/${i.id}`, description: `${i.title}${i.key ? ` [${i.key}]` : ''} in ${j.title} (${i.state})` })))
    const control = async (job: string | undefined, action: JobAction, item?: string) => {
      const [id, it] = item ? item.split('/') : [job, undefined]
      const r = await window.mine.jobs.control(id || null, action, it)
      if (!r.ok) throw new Error(r.error)
      return { say: r.value }
    }
    const live = (j: JobView) => !FINISHED.includes(j.state)
    const out: AppCommand[] = []
    const pausable = pick((j) => ['queued', 'running', 'stalled'].includes(j.state))
    if (pausable)
      out.push({
        name: 'pause-job',
        title: 'Pause a job',
        description: 'Pause one of mine’s jobs: its worker stops, its place is kept at the last checkpoint, and it stays paused until the person resumes it.',
        examples: ['pause the job', 'hold the ticket work for now', 'stop the background job for a bit'],
        params: { job: pausable },
        canUndo: false,
        run: ({ job }: Record<string, string>) => control(job, 'pause'),
      })
    const resumable = pick((j) => ['paused', 'stalled'].includes(j.state))
    if (resumable)
      out.push({
        name: 'resume-job',
        title: 'Resume a job',
        description: 'Carry on with a paused or stalled job from its last checkpoint.',
        examples: ['resume the job', 'carry on with the tickets', 'start the job again'],
        params: { job: resumable },
        canUndo: false,
        run: ({ job }: Record<string, string>) => control(job, 'resume'),
      })
    const cancellable = pick(live)
    if (cancellable)
      out.push({
        name: 'cancel-job',
        title: 'Cancel a job',
        description: 'Cancel one of mine’s jobs for good, after the person says yes: its worker stops, it never resumes, and its cleanup runs.',
        examples: ['cancel the job', 'stop the ticket work for good', 'call off the background job'],
        params: { job: cancellable },
        canUndo: false,
        run: async ({ job }: Record<string, string>, _said: string, from?: RunFrom) => {
          const j = jobList.find((x) => x.id === job) ?? jobList.filter(live)[0]
          if (!j) throw new Error('There’s no job going.')
          if (!(await sure({ title: `Cancel “${j.title}”?`, body: 'Its worker stops and it won’t resume. What it already did stays.', yes: 'Cancel the job', no: 'Keep it going' }, from))) {
            if (from === 'agent') throw new Error(`The person didn’t say yes, so “${j.title}” keeps going.`)
            return { say: `“${j.title}” keeps going`, quiet: true }
          }
          return control(j.id, 'cancel')
        },
      })
    const retryable = items((j, i) => i.state === 'failed' || i.state === 'waiting' || (i.state === 'running' && j.state !== 'cancelled') || (i.state === 'pending' && j.state === 'stalled'))
    if (retryable.length)
      out.push({
        name: 'retry-job-item',
        title: 'Retry a job’s item',
        description: 'Start an item of a job again from its last checkpoint: one that failed, is waiting on a person, or is stuck. The job carries on afterwards.',
        examples: ['retry the current item', 'try that ticket again', 'retry the failed one'],
        params: { item: { description: 'Which item (the current one, if not said)', options: retryable } },
        canUndo: false,
        run: ({ item }: Record<string, string>) => control(undefined, 'retry', item),
      })
    const skippable = items((j, i) => live(j) && !ITEM_ENDED.includes(i.state))
    if (skippable.length)
      out.push({
        name: 'skip-job-item',
        title: 'Skip a job’s item',
        description: 'Skip an item of a running job (the current one, unless another is named), and move on to the next.',
        examples: ['skip this ticket', 'skip the current item', 'move on to the next one'],
        params: { item: { description: 'Which item (the current one, if not said)', options: skippable } },
        canUndo: false,
        run: ({ item }: Record<string, string>) => control(undefined, 'skip', item),
      })
    return out
  }
  /** A folder as the person reads it: devbox:~/code for one on another computer. */
  const where = (loc: string) =>
    showLocation(
      loc,
      Object.fromEntries(computerList.map((c) => [c.id, c.name])),
      Object.fromEntries(computerList.flatMap((c) => (c.status.state === 'ok' ? [[c.id, c.status.home]] : []))),
    )
  const computerName = (id: string | null) => (id ? (computerList.find((c) => c.id === id)?.name ?? id) : 'this computer')
  // each computer has its own agents: look again whenever the folder moves to another one
  const lastComputer = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!settings) return
    const on = computerOf(settings.workdir)
    if (lastComputer.current === undefined) return void (lastComputer.current = on)
    if (on === lastComputer.current) return
    lastComputer.current = on
    void window.mine.harness.detect().then(setHarnesses)
  }, [settings?.workdir])

  /** Work on another computer (null: this one), in the folder last used there, with an agent it has. */
  const workOn = async (id: string | null): Promise<string> => {
    if (!settings) throw new Error('mine isn’t ready yet.')
    if (id === computerOf(settings.workdir)) return `Already working on ${computerName(id)}.`
    let folder: string | undefined
    if (id) {
      const c = computerList.find((x) => x.id === id)
      if (!c) throw new Error('mine doesn’t know that computer.')
      say(`Connecting to ${c.name}…`)
      const st = await window.mine.computers.check(id)
      if (st.state === 'untrusted') {
        openSettings('computers')
        throw new Error(`${c.name} is new to this computer. Check its fingerprint in Settings, Computers, first.`)
      }
      if (st.state !== 'ok') throw new Error(`Couldn’t reach ${c.name}: ${st.state === 'error' ? st.message : 'it didn’t answer.'}`)
      if (!st.agents.length) throw new Error(`${c.name} has no agents yet. Install one there (Claude Code, Codex, Pi…), then try again.`)
      const last = settings.folders?.[id]
      const home = await window.mine.computers.home(id)
      folder = last ?? (home.ok ? home.value : undefined)
      let r = folder ? await window.mine.settings.useWorkdir(folder) : null
      if (!r?.ok && home.ok) r = await window.mine.settings.useWorkdir(home.value)
      if (!r?.ok) throw new Error(r ? r.error : `Couldn’t find a folder on ${c.name}.`)
      setSettings(r.value)
      folder = r.value.workdir
    } else {
      const last = settings.folders?.this
      const r = last ? await window.mine.settings.useWorkdir(last) : null
      const s = r?.ok ? r.value : await window.mine.settings.pickWorkdir()
      if (isRemote(s.workdir)) throw new Error('Pick a folder on this computer to work in.')
      setSettings(s)
      folder = s.workdir
    }
    lastComputer.current = computerOf(folder)
    const list = await window.mine.harness.detect()
    setHarnesses(list)
    const now = (await window.mine.settings.get()).harness
    if (!list.some((h) => h.id === now && h.found)) {
      const next = guessHarness(list)
      if (next) await setAndKeep({ harness: next.id })
    }
    return `Working on ${computerName(id)}, in ${where(folder)}`
  }
  const removeComputer = async (c: ComputerInfo, from?: RunFrom) => {
    const yes = await sure(
      {
        title: `Remove ${c.name}?`,
        body: 'mine stops working on it. Nothing on it changes, and its host key stays in your known_hosts.',
        yes: 'Remove',
      },
      from,
    )
    if (!yes) return false
    if (computerOf(settings?.workdir) === c.id) await workOn(null).catch(() => {})
    await window.mine.computers.remove(c.id)
    return true
  }
  /**
   * "Keep going on your own" for the run on screen, on another computer: what
   * needs a yes is allowed without asking. It's the person's blanket OK, so an
   * agent can never turn it on (see CLAUDE.md on permissions).
   */
  const keepGoingAlone = async (on: boolean, from?: RunFrom): Promise<string> => {
    if (from === 'agent' && on) throw new Error('Only the person can let an agent keep going on its own.')
    if (!convo.runningThere) throw new Error('Nothing’s running on another computer in this conversation.')
    await convo.setAlone(on)
    return on ? 'It’ll keep going on its own. Anything that needs a yes is allowed until you say otherwise.' : 'It’ll ask you again before doing things.'
  }

  /** Choosing a folder: the system picker here, or the explorer as a picker on another computer. */
  const chooseWorkdir = async () => {
    if (!settings) return
    if (isRemote(settings.workdir)) return openFiles({ root: settings.workdir })
    setSettings(await window.mine.settings.pickWorkdir())
  }
  const explorerRef = useRef<ExplorerHandle>(null)
  const terminalRef = useRef<TerminalHandle>(null)
  const [terminalOpen, setTerminalOpen] = useState(false)
  /** The explorer once it's on the page (it may have only just been opened), or null if it doesn't come. */
  const explorerReady = async () => {
    for (let i = 0; i < 60 && !explorerRef.current; i++) await new Promise((r) => setTimeout(r, 16))
    return explorerRef.current
  }
  const explorerOpen = useRef(false)
  explorerOpen.current = !!explorer && filesShown
  /** The explorer has the keys: it's open and what has focus is in it (or nothing is), not the chat over it. */
  const explorerKeys = () => {
    if (!explorerOpen.current || chatRef.current === 'full') return false
    const a = document.activeElement
    return !a || a === document.body || !!a.closest('[data-explorer]')
  }
  // Ctrl+W: close a tab in the explorer, otherwise close the window as before
  useEffect(
    () =>
      window.mine.onShortcut((name) => {
        if (name !== 'close-tab') return
        // in a shell, Ctrl+W is the shell's (delete a word)
        if (terminalRef.current?.ctrlW()) return
        // with the explorer open, never the window, even from the chat over it
        if (explorerOpen.current) explorerRef.current?.closeTab()
        else window.close()
      }),
    [],
  )
  // ---- workspaces, the marketplace, and where the conversation sits ---------------
  // A workspace is a group of Screens (spacesOf in shared/menu.ts), and each
  // screen is a channel of it: a conversation with a board of widgets, a folder,
  // a theme and connections. The conversation fills the window; when the board
  // shows, it steps aside: a panel down the right side, or a button in the corner.

  const screensApi = useScreens()
  const screens = useMemo(() => screensApi.screens ?? [], [screensApi.screens])
  const menuGroups = useMemo(() => groupsOf(screensApi.menu), [screensApi.menu])
  const spacesSeen = useRef<{ screens: Screen[] | null; menu: MenuNode[] | null; spaces: Space[] }>({ screens: null, menu: null, spaces: [] })
  /** Every workspace as it is now, even between renders. */
  const spacesNow = () => {
    const [all, menu] = [screensApi.latest.current, screensApi.latestMenu.current]
    if (spacesSeen.current.screens !== all || spacesSeen.current.menu !== menu) spacesSeen.current = { screens: all, menu, spaces: spacesOf(all, menu) }
    return spacesSeen.current.spaces
  }
  const spaceWith = (screen: string | null | undefined) => (screen ? spacesNow().find((w) => w.screens.includes(screen)) : undefined)
  spaceIdOf.current = (screen) => spaceWith(screen)?.id ?? screen
  const spaces = spacesNow()
  /** A screen by name, and the workspace it's a channel of: two workspaces can each have a "General". */
  const nameIn = (s: Screen) => {
    const w = spaceWith(s.id)
    return w?.group ? `${s.name} in ${w.name}` : s.name
  }
  const screenOptions = screens.map((s) => ({ value: s.id, description: nameIn(s) }))
  const [chat, setChatState] = useState<ChatState>(() => asChat(remembered<string>('mine.chat.v2', 'full')))
  const [panelWidth, setPanelWidth] = useState(() => clampPanel(remembered<number>('mine.panel', PANEL.width)))
  useEffect(() => remember('mine.panel', panelWidth), [panelWidth])
  // mine opens in the workspace it was last in, whatever page was over it
  const [stage, setStage] = useState<Stage | null>(() => {
    const was = remembered<Stage | null>('mine.stage', null)
    const id = was?.kind === 'screen' || was?.kind === 'screen-settings' ? was.id : remembered<string | null>('mine.workspace', null)
    return id ? { kind: 'screen', id } : null
  })
  const [market, setMarket] = useState<MarketFilter>('all')
  const [marketKind, setMarketKind] = useState<MarketKind>('widgets')
  // the glass dock along the bottom of a screen, and whether it's tucked away
  const [dockHidden, setDockHidden] = useState(() => remembered<boolean>('mine.screenDock.hidden', false))
  useEffect(() => remember('mine.screenDock.hidden', dockHidden), [dockHidden])
  // bumped to reload every widget on the screen showing
  const [reloadAll, setReloadAll] = useState(0)

  // themes in the marketplace, and the look on screen now
  const [themes, setThemes] = useState<ThemeInfo[]>([])
  const themesReady = useRef(false)
  const [look, setLook] = useState<Theme | null>(null)
  useEffect(() => {
    void window.mine.themes.list().then((t) => {
      themesReady.current = true
      setThemes(t)
    })
    void window.mine.theme.get().then((t) => setLook(t.theme))
    const a = window.mine.themes.onChange(setThemes)
    const b = window.mine.theme.onChange((t) => setLook(t.theme))
    return () => (a(), b())
  }, [])
  const yourThemes = themes.filter((t) => t.source === 'yours')
  const yourWidgets = widgets.filter((w) => w.source === 'yours')

  // the tools the person uses every day, and what's left to connect
  const allConns = useConnections()
  const update = useUpdates()
  const usage = useUsageEvents()
  const sharing = useShare()
  const mobile = useMobile()
  const shareScreen = async (id: string) => {
    if (!sharing?.paired) {
      openSettings('sharing')
      return false
    }
    const r = await window.mine.share.prepare(id)
    if (!r.ok) throw new Error(r.error)
    showSharePlan(r.value)
    return true
  }
  const sharedCommands = (): AppCommand[] => {
    const on = sharing?.screens.filter((s) => s.on) ?? []
    if (!on.length) return []
    const screen = { about: 'screen' as const, description: 'Which shared screen', required: true, options: on.map((s) => ({ value: s.screen, description: s.name })) }
    const named = (id: string) => on.find((s) => s.screen === id)?.name ?? 'That screen'
    return [
      {
        name: 'stop-sharing-screen',
        title: 'Stop sharing a screen',
        description: 'Turn off the link to a shared screen. It stops working straight away; sharing the screen again later makes a new link.',
        examples: ['stop sharing this screen', 'turn off the link to the work screen', 'unshare that screen', 'take the shared screen down'],
        params: { screen },
        canUndo: false,
        run: async ({ screen: id }: Record<string, string>) => {
          const r = await window.mine.share.stop(id)
          if (!r.ok) throw new Error(r.error)
          return { say: `${named(id)} isn’t shared any more` }
        },
      },
      {
        name: 'new-share-link',
        title: 'Give a shared screen a new link',
        description: 'Give a shared screen a new link and turn the old one off, so only people given the new link can see it. The new link is copied.',
        examples: ['new link for this screen', 'change the share link', 'the link leaked, make a new one', 'rotate the shared screen’s link'],
        params: { screen },
        canUndo: false,
        run: async ({ screen: id }: Record<string, string>) => {
          const r = await window.mine.share.relink(id)
          if (!r.ok) throw new Error(r.error)
          return { say: `${named(id)} has a new link, and it’s copied. The old one no longer works.` }
        },
      },
      {
        name: 'copy-share-link',
        title: 'Copy a shared screen’s link',
        description: 'Copy the link to a shared screen, to paste wherever the person wants to hand it out.',
        examples: ['copy the link to this screen', 'copy the share link', 'give me the shared screen’s link'],
        params: { screen },
        canUndo: false,
        run: async ({ screen: id }: Record<string, string>) => {
          const r = await window.mine.share.copy(id)
          if (!r.ok) throw new Error(r.error)
          return { say: `Copied ${r.value}` }
        },
      },
      {
        name: 'auto-update-shared-screen',
        title: 'Keep a shared screen up to date',
        description:
          'Choose how often mine pushes a shared screen’s changes to its link on its own while mine is open, or turn that off. Each update is checked for tokens first. Only the person can turn it on; anyone can turn it off.',
        examples: ['keep the shared screen up to date every hour', 'update the share every day', 'stop auto updating the shared screen', 'refresh the shared link every 15 minutes'],
        params: {
          screen,
          every: {
            description: 'How often',
            required: true,
            options: [
              ...(Object.keys(SHARE_EVERY) as ShareEvery[]).map((k) => ({ value: k, description: SHARE_EVERY[k].label })),
              { value: 'off', description: 'Off: only when the person updates it' },
            ],
          },
        },
        canUndo: false,
        run: async ({ screen: id, every }: Record<string, string>, _said: string, from?: RunFrom) => {
          const off = every === 'off'
          if (!off && from === 'agent') throw new Error('Only the person can make a shared screen update itself. Suggest it to them instead.')
          const r = await window.mine.share.auto(id, off ? null : (every as ShareEvery))
          if (!r.ok) throw new Error(r.error)
          return { say: off ? `${named(id)} updates only when you update it` : `${named(id)} updates ${SHARE_EVERY[every as ShareEvery].label.toLowerCase()} while mine is open` }
        },
      },
    ]
  }
  const updateWaiting = update?.state === 'ready' || (update?.state === 'available' && update.manual)
  // "Later" on a screen's setup notice, until something new needs doing
  const [later, setLater] = useState(false)
  const startRef = useRef<HTMLTextAreaElement>(null)
  const docked = useRef<DockState>(remembered<string>('mine.dock.v2', 'panel') === 'button' ? 'button' : 'panel')
  const chatRef = useRef(chat)
  chatRef.current = chat
  const lastScreen = useRef<string | null>(stage?.kind === 'screen' || stage?.kind === 'screen-settings' ? stage.id : null)
  const dockInputRef = useRef<HTMLTextAreaElement>(null)
  /** The person was talking when they opened a page like Settings, so leaving it goes back to that. */
  const fromTalk = useRef(false)
  const stageRef = useRef(stage)
  stageRef.current = stage

  useEffect(() => remember('mine.chat.v2', chat), [chat])
  // a new picture on the clipboard: bring the message box up to offer it
  const offerArrived = useRef<(img: ClipboardImage) => void>(() => {})
  offerArrived.current = (img) => {
    setOffer(img)
    if (chatRef.current === 'button') setChat('panel')
  }
  useEffect(() => window.mine.context.onClipboardImage((img) => offerArrived.current(img)), [])
  useEffect(() => {
    remember('mine.stage', stage)
    if (stage?.kind === 'screen' || stage?.kind === 'screen-settings') {
      lastScreen.current = stage.id
      remember('mine.workspace', stage.id)
      visited.current = [stage.id, ...visited.current.filter((id) => id !== stage.id)].slice(0, 100)
      remember('mine.visited', visited.current)
    }
  }, [stage])
  // the screens the person's been on, latest first: going to a workspace goes to the one they were last on there
  const visited = useRef<string[]>(remembered('mine.visited', []))
  const latestOf = (ids: string[]) => visited.current.find((id) => ids.includes(id)) ?? ids[0]

  // each screen has its own connections: the ones in view are the screen in use's
  const here = stage?.kind === 'screen' || stage?.kind === 'screen-settings' ? stage.id : (lastScreen.current ?? screens[0]?.id ?? null)
  const conns = useMemo(() => scopeTo(allConns, here), [allConns, here])
  const left = setupLeft(conns)
  const elsewhere = useMemo(() => (here ? (allConns?.connections ?? []).filter((c) => !c.screens.includes(here)) : []), [allConns, here])
  const scope: Scope = useMemo(() => ({ screen: here, names: Object.fromEntries(screens.map((s) => [s.id, s.name])) }), [here, screens])
  const everywhere: Scope = useMemo(() => ({ ...scope, screen: null }), [scope])
  useEffect(() => void window.mine.connections.showing(here), [here])
  screenNow.current = here

  // a screen that's gone (deleted, or never saved) falls back to another one
  useEffect(() => {
    if (!screensApi.screens || (stage?.kind !== 'screen' && stage?.kind !== 'screen-settings') || screens.some((s) => s.id === stage.id)) return
    setStage(screens[0] ? { kind: 'screen', id: screens[0].id } : null)
  }, [screensApi.screens, stage])

  /** Full screen, a panel down the right side, or a button in the corner. The change morphs. */
  const setChat = useCallback((to: ChatState) => {
    if (to === chatRef.current) return
    if (to !== 'full') {
      docked.current = to
      remember('mine.dock.v2', to)
      // something has to show behind it
      setStage((s) => s ?? (lastScreen.current ? { kind: 'screen', id: lastScreen.current } : null))
    }
    const go = () => flushSync(() => setChatState(to))
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // the orb and the window morph into each other themselves (ChatDock)
    const docking = to !== 'full' && chatRef.current !== 'full'
    if (document.startViewTransition && !calm && !docking) {
      // the button grows into the window (and back) differently from full ⇄ window: see globals.css
      const root = document.documentElement
      const morph = to === 'button' ? 'orb-close' : chatRef.current === 'button' ? 'orb-open' : 'panel'
      root.dataset.morph = morph
      // a quick second change skips the first one's animation; that's fine
      const t = document.startViewTransition(go)
      t.ready.catch(() => {})
      t.finished.catch(() => {}).finally(() => {
        if (root.dataset.morph === morph) delete root.dataset.morph
      })
    } else go()
  }, [])

  /** Back to the screen. Open files keep their tabs; with none, the explorer goes. */
  const hideFiles = useCallback(() => {
    setFilesShown(false)
    if (!fileTabsRef.current.tabs.length) setExplorer(null)
  }, [])
  /** Bring the files forward, at a folder or with a file open, moving a full conversation aside. */
  const openFiles = useCallback(
    (to: { root: string; file?: string }, fresh = false) => {
      const shown = explorerOpen.current
      setExplorer((e) => ({ ...to, asked: (e?.asked ?? 0) + 1, fresh: fresh && (!shown || !!e?.fresh) }))
      setFilesShown(true)
      if (chatRef.current === 'full') setChat(docked.current)
    },
    [setChat],
  )
  /** A new, empty file in front, wherever the person is. It goes in the folder they're looking at, else the working folder. */
  const newFile = async (name?: string) => {
    if (!settings) throw new Error('mine isn’t ready yet.')
    const looking = explorerOpen.current && chatRef.current !== 'full'
    if (!looking) openFiles({ root: settings.workdir }, true)
    const view = await explorerReady()
    view?.newFile(name, looking ? undefined : settings.workdir)
  }
  const goToFile = async (path: string) => {
    if (!settings) return
    openFiles({ root: explorerOpen.current && explorer ? explorer.root : settings.workdir }, true)
    ;(await explorerReady())?.openFile(path)
  }
  /** Bring one of the open files to the front. */
  const showFile = (path: string) => {
    setFilesShown(true)
    if (chatRef.current === 'full') setChat(docked.current)
    explorerRef.current?.openFile(path)
  }
  const toggleFiles = () => {
    if (explorerOpen.current && chatRef.current !== 'full') hideFiles()
    else if (settings) openFiles({ root: settings.workdir })
  }
  /** Back, as the person sees it: from their files to the screen, else to the last place. */
  const goBack = () => (explorerOpen.current && chatRef.current !== 'full' ? (hideFiles(), true) : !!navRef.current.back())

  /** Bring a screen or the marketplace into view, moving the conversation aside if it's full. */
  const showStage = useCallback(
    // keepFiles: mine brought it up rather than the person, so files they're in stay in front
    (to: Stage, keepFiles = false) => {
      if (to.kind === 'screen') fromTalk.current = false
      else if (chatRef.current === 'full') fromTalk.current = true
      else if (stageRef.current?.kind === 'screen') fromTalk.current = false
      setStage(to)
      if (!keepFiles || chatRef.current === 'full') hideFiles()
      if (chatRef.current === 'full') setChat(docked.current)
    },
    [setChat],
  )
  const openScreen = useCallback((id: string, keepFiles = false) => showStage({ kind: 'screen', id }, keepFiles), [showStage])
  /** To a screen's conversation, filling the window (conversationFor says which). Its board is openScreen; goToScreen picks by what kind of channel it is. */
  const openWorkspace = useCallback(
    (id: string) => {
      fromTalk.current = false
      hideFiles()
      setStage({ kind: 'screen', id })
      setChat('full')
    },
    [hideFiles, setChat],
  )
  /** The person going to a channel: to its board or its conversation, whichever it is. */
  const goToScreen = (id: string) => {
    const s = screensApi.latest.current.find((x) => x.id === id)
    if (s && kindOf(s) === 'board') openScreen(id)
    else openWorkspace(id)
  }
  /** The person going to a workspace: to the channel they were last in there. */
  const openSpace = (id: string) => {
    const w = spacesNow().find((x) => x.id === id)
    if (w) goToScreen(latestOf(w.screens))
  }
  /** Asked for by name: the channel, or its other side when they're already in it. */
  const switchScreen = (id: string) => (chatRef.current === 'full' && id === screenNow.current ? openScreen(id) : goToScreen(id))
  /** The conversation, filling the window, in the workspace the person's in. */
  const showChat = () => {
    hideFiles()
    if (screenNow.current) setStage({ kind: 'screen', id: screenNow.current })
    setChat('full')
  }
  /** The board of the channel the person's in. beside: keep the conversation open next to it. */
  const showBoard = (beside = false) => {
    if (!screenNow.current) return
    if (beside) docked.current = 'panel'
    openScreen(screenNow.current)
  }
  /** Make a workspace, with a first channel to talk in, and go to it. */
  const makeWorkspace = (name: string, icon?: string | null) => {
    const g = screensApi.newGroup(name)
    if (icon) screensApi.setGroup(g.id, { icon })
    const s = screensApi.create('General')
    screensApi.moveInMenu(s.id, { target: g.id, where: 'into' })
    screensApi.setKind(s.id, 'talk')
    openWorkspace(s.id)
    return g
  }
  const newWorkspace = () => setEditing({ kind: 'workspace' })
  /**
   * Make a channel in the workspace the person's in: a screen of its own, which
   * starts with the folder, theme and connections of the one they're on. A
   * workspace that was a lone screen becomes a group of the two.
   */
  const makeChannel = (name: string, fields: ChannelFields = {}, kind: ScreenKind = 'talk') => {
    const before = screensApi.menu
    const from = screensApi.latest.current.find((s) => s.id === hereRef.current)
    const w = spaceWith(from?.id)
    const s = screensApi.create(name)
    screensApi.setKind(s.id, kind)
    if (from) {
      screensApi.setDefaults(s.id, { folder: from.folder, theme: from.theme })
      for (const c of allConns?.connections ?? []) if (c.screens.includes(from.id)) void window.mine.connections.attach(c.id, s.id)
      if (w) screensApi.moveInMenu(s.id, { target: w.id, where: 'into' }, from.name)
    }
    const c = team.ensure(s.id, s.name)
    team.setChannel(c.id, { topic: fields.topic, agents: fields.agents })
    const undo = () => {
      if (hereRef.current === s.id && from) goToScreen(from.id)
      screensApi.remove(s.id)
      team.dropScreen(s.id, from?.id)
      void window.mine.connections.forgetScreen(s.id)
      screensApi.setMenu(before)
    }
    return { c, undo }
  }
  const openScreenSettings = (id: string) => showStage({ kind: 'screen-settings', id })

  // a usage event when a screen comes into view: only how many widgets it has
  const shownScreen = stage?.kind === 'screen' ? stage.id : null
  useEffect(() => {
    if (shownScreen) window.mine.events.emit('screen.opened', { widgets: screens.find((s) => s.id === shownScreen)?.items.length ?? 0 })
  }, [shownScreen])

  // ---- back and forward through where the person's been ------------------------------

  const place = useMemo(() => (stage ? { stage, market: marketKind } : null), [stage, marketKind])
  const goTo = (p: Place) => {
    if (p.stage.kind === 'market') setMarketKind(p.market)
    if (p.stage.kind === 'screen') goToScreen(p.stage.id)
    else showStage(p.stage)
  }
  const stillThere = (p: Place) => (p.stage.kind === 'screen' || p.stage.kind === 'screen-settings' ? screens.some((s) => s.id === (p.stage as { id: string }).id) : true)
  const nav = useNavigation(place, goTo, stillThere)
  const navRef = useRef(nav)
  navRef.current = nav
  useEffect(() => {
    // a mouse's own back and forward buttons
    const onMouse = (e: MouseEvent) => {
      if ((e.button !== 3 && e.button !== 4) || confirmShowing() || explorerOpen.current) return
      e.preventDefault()
      if (e.button === 3) navRef.current.back()
      else navRef.current.forward()
    }
    window.addEventListener('mouseup', onMouse)
    return () => window.removeEventListener('mouseup', onMouse)
  }, [])
  const currentScreen = stage?.kind === 'screen' ? screens.find((s) => s.id === stage.id) : undefined
  /** Where a widget goes when no screen is named: the one showing, else the last one used. */
  const targetScreen = () => currentScreen ?? screens.find((s) => s.id === lastScreen.current) ?? screens[0] ?? null
  // the conversation open belongs to another screen than the one in view (and that screen's still there)
  const convoElsewhere = currentScreen && convo.screen && convo.screen !== currentScreen.id && !team.placeOf(convo.id) ? screens.find((s) => s.id === convo.screen) : undefined
  /** Move the open conversation to the screen in view. Only the person's choice: it changes which tools its agent has. */
  const moveConvoHere = () => {
    if (!currentScreen) throw new Error('Open the screen to move it to first.')
    if (!convo.screen || convo.screen === currentScreen.id) return `This conversation already works on ${currentScreen.name}.`
    convo.moveTo(currentScreen.id, currentScreen.name)
    return `This conversation works on ${currentScreen.name} now.`
  }
  const widgetById = (id: string) => widgets.find((w) => w.id === id) ?? widgets.find((w) => w.name === id && w.source === 'yours')

  // the widget the person selected on the screen in view: agents are told it's what "this" means (main/ui-context.ts)
  const [picked, setPicked] = useState<{ screen: string; item: string } | null>(null)
  const pickedItem = picked && currentScreen?.id === picked.screen ? currentScreen.items.find((i) => i.id === picked.item) : undefined
  const pickedWidget = pickedItem ? widgetById(pickedItem.widget) : undefined
  // leaving the screen, or taking the widget off it, lets go of it
  useEffect(() => {
    if (picked && !pickedItem) setPicked(null)
  }, [picked, pickedItem])
  useEffect(() => {
    if (!picked) return
    void window.mine.screens.select(picked.screen, picked.item)
    return () => void window.mine.screens.select(picked.screen, null)
  }, [picked?.screen, picked?.item])
  const unpick = () => {
    // a widget keeping focus would pick itself again as the window comes back
    if (document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur()
    setPicked(null)
  }

  /** Widgets the person folded away in the conversation; every showing of one folds together. */
  const [chatHidden, setChatHidden] = useState<ReadonlySet<string>>(() => new Set())
  const hideInChat = useCallback(
    (id: string, hidden: boolean) =>
      setChatHidden((s) => {
        if (s.has(id) === hidden) return s
        const next = new Set(s)
        if (hidden) next.add(id)
        else next.delete(id)
        return next
      }),
    [],
  )

  /**
   * Put a widget on a screen (a new one if there are none). Unapproved only
   * when an agent just made it: it shows its approval card there, and nothing
   * of it runs until the person clicks Approve.
   */
  const addToScreen = (widget: string, screen?: string | null, props?: Record<string, unknown>, unapproved = false) => {
    const w = widgetById(widget)
    if (!w) throw new Error('There’s no widget like that.')
    if (!w.approved && !unapproved) throw new Error(`${w.title} needs your OK first.`)
    const target = screen === undefined ? targetScreen() : screen ? screens.find((s) => s.id === screen) : null
    const dest = target ?? screensApi.create()
    const item = screensApi.addWidget(dest.id, w, props)
    return { screen: dest, item: item!, widget: w }
  }

  /** The tools page: the whole checklist, in place of the screen, with a way back. */
  const openTools = () => showStage({ kind: 'setup' })

  /** Settings, in place of the screen, opened at one section. */
  const [settingsAt, setSettingsAt] = useState<{ section: SettingsSection; n: number } | null>(null)
  const openSettings = (section: SettingsSection = 'agent') => {
    setSettingsAt({ section, n: Date.now() })
    showStage({ kind: 'settings' })
  }
  const openSettingsRef = useRef(openSettings)
  openSettingsRef.current = openSettings

  /**
   * Show the connection checklist. On an empty screen it's the screen itself.
   * Asked for (a command, the title bar), it's the tools page. When an agent
   * adds something while a busy screen shows, the screen's notice says so and
   * nothing jumps.
   */
  const revealSetupRef = useRef((_asked: boolean) => {})
  revealSetupRef.current = (asked) => {
    // an agent added a tool: the files the person's in stay in front
    setLater(false)
    if (chatRef.current === 'full') setChat('panel')
    if (stage?.kind === 'setup' || (stage?.kind === 'market' && marketKind === 'connections')) return
    if (!screens.length) return openScreen(screensApi.create().id, !asked)
    const s = targetScreen()
    if (s && !s.items.length) return openScreen(s.id, !asked)
    if (asked || stage?.kind !== 'screen') showStage({ kind: 'setup' }, !asked)
  }

  // when an agent puts a tool on the list, or wants a sync approved, the person sees it
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!conns) return
    const items = [
      ...conns.connections.map((c) => ({ key: `c:${c.id}`, by: c.by })),
      ...conns.sources.filter((s) => !s.approved).map((s) => ({ key: `s:${s.id}`, by: s.by })),
    ]
    const before = seen.current
    seen.current = new Set(items.map((i) => i.key))
    if (before && items.some((i) => !before.has(i.key) && i.by === 'agent')) revealSetupRef.current(false)
  }, [conns])

  /** From an empty screen: what the person does, straight to their agent. */
  const tellMine = (text: string) => {
    if (chatRef.current !== 'panel') setChat('panel')
    void convo.send(text, 'text')
  }

  const removeFromScreen = (screenId: string, itemId: string) => {
    const s = screens.find((x) => x.id === screenId)
    const gone = screensApi.removeItem(screenId, itemId)
    if (!s || !gone) return null
    const title = widgetById(gone.widget)?.title ?? 'That widget'
    say(`Took ${title} off ${s.name}.`)
    const undo = () => screensApi.setItems(screenId, [...(screensApi.latest.current.find((x) => x.id === screenId)?.items ?? []), gone])
    return { gone, title, undo }
  }

  // ---- deleting things: the person says so first ---------------------------------

  /** Take a widget off a screen, once the person says so. null if they kept it. */
  const takeOff = async (screenId: string, itemId: string, from?: RunFrom) => {
    const s = screens.find((x) => x.id === screenId)
    const it = s?.items.find((i) => i.id === itemId)
    if (!s || !it) return null
    const title = widgetById(it.widget)?.title ?? 'that widget'
    const yes = await sure({ title: `Take ${title} off ${s.name}?`, body: 'Its data stays, and you can add it back from the marketplace.', yes: 'Take it off' }, from)
    return yes ? removeFromScreen(screenId, itemId) : null
  }

  const screenAsk = (s: Screen, last = ''): ConfirmAsk => ({
    title: `Delete #${s.name}?`,
    body: !s.items.length
      ? `What was said in it stays in past conversations.${last}`
      : s.items.length === 1
        ? `The widget on its board goes with it. Its data stays, and so does what was said, in past conversations.${last}`
        : `The ${s.items.length} widgets on its board go with it. Their data stays, and so does what was said, in past conversations.${last}`,
    yes: 'Delete',
  })

  /** Take a screen away, and everything that's on it. heir: the screen that keeps its agents. Returns a way to put it back. */
  const dropScreen = (s: Screen, heir?: string) => {
    const on = (allConns?.connections ?? []).filter((c) => c.screens.includes(s.id)).map((c) => c.id)
    const back = screensApi.remove(s.id)
    const regroup = team.dropScreen(s.id, heir)
    void window.mine.connections.forgetScreen(s.id)
    forgetIn('screen', s.id)
    return () => {
      back()
      regroup()
      for (const id of on) void window.mine.connections.attach(id, s.id)
    }
  }

  /** Delete a screen, once the person says so. null if they kept it. */
  const deleteScreen = async (id: string, from?: RunFrom) => {
    const s = screens.find((x) => x.id === id)
    if (!s) throw new Error('There’s no channel like that.')
    const others = (spaceWith(s.id)?.screens ?? []).filter((x) => x !== s.id)
    if (!(await sure(screenAsk(s, others.length ? '' : ' It’s the only channel in its workspace, so the agents only in there go too.'), from))) return null
    const before = screensApi.latestMenu.current
    const heir = others.length ? latestOf(others) : undefined
    // stay in the workspace
    if (hereRef.current === s.id && heir) goToScreen(heir)
    const back = dropScreen(s, heir)
    const undo = () => {
      back()
      screensApi.setMenu(before)
    }
    return { s, undo }
  }

  /** Delete a workspace and every channel in it, once the person says so. null if they kept it. */
  const deleteSpace = async (id: string, from?: RunFrom) => {
    const w = spacesNow().find((x) => x.id === id)
    if (!w) throw new Error('There’s no workspace like that.')
    const gone = w.screens.flatMap((x) => screensApi.latest.current.find((s) => s.id === x) ?? [])
    const yes = await sure(
      {
        title: `Delete ${w.name}?`,
        body: `${gone.length === 1 ? `Its channel, #${gone[0].name},` : `All ${gone.length} of its channels (${gone.map((s) => `#${s.name}`).join(', ')}),`} with their boards, and the agents only in it, go with it. Widgets’ data stays, and so does what was said, in past conversations.`,
        yes: 'Delete it all',
      },
      from,
    )
    if (!yes) return null
    const before = screensApi.latestMenu.current
    const next = spacesNow().find((x) => x.id !== id)
    if (w.screens.includes(hereRef.current ?? '') && next) goToScreen(latestOf(next.screens))
    const backs = gone.map((s, i) => dropScreen(s, gone[i + 1]?.id))
    screensApi.setMenu(without(screensApi.latestMenu.current, id))
    const undo = () => {
      for (const back of backs.reverse()) back()
      screensApi.setMenu(before)
    }
    return { w, undo }
  }

  /** A copy of a screen, with the same connections so its widgets show the same data, opened. */
  const duplicateScreen = (id: string) => {
    const copy = screensApi.duplicate(id)
    if (!copy) throw new Error('There’s no channel like that.')
    for (const c of allConns?.connections ?? []) if (c.screens.includes(id)) void window.mine.connections.attach(c.id, copy.id)
    goToScreen(copy.id)
    const undo = () => {
      screensApi.remove(copy.id)
      void window.mine.connections.forgetScreen(copy.id)
    }
    return { copy, undo }
  }

  // ---- a screen's own folder and theme, switched to when it opens --------------------

  const goToFolder = async (name: string, folder: string) => {
    if (folder === settings?.workdir) return null
    const r = await window.mine.settings.useWorkdir(folder)
    if (r.ok) return (setSettings(r.value), null)
    return `${name}’s folder isn’t there any more, so mine stayed where it was.`
  }
  const switchTheme = async (name: string, id: string) => {
    const t = themes.find((x) => x.id === id)
    if (!t || t.error) return `${name}’s theme isn’t in your themes any more.`
    if (look && sameLook(themeOf(t), look)) return null
    return window.mine.themes.apply(t.id)
  }
  const applyScreen = async (s: Pick<Screen, 'name' | 'folder' | 'theme'>) => {
    const notes = [s.folder && (await goToFolder(s.name, s.folder)), s.theme && (await switchTheme(s.name, s.theme))].filter(Boolean)
    if (notes.length) say(notes.join(' '))
  }
  // each workspace remembers the conversation the person was last in there, by its id
  // (only when the conversation changes, not the workspace, so a switch never claims the one being left)
  const screenConvs = useRef<Record<string, string>>(remembered('mine.screenConvs', {}))
  const hereRef = useRef(here)
  hereRef.current = here
  const claim = (workspace: string, id: string) => {
    if (screenConvs.current[workspace] === id) return
    screenConvs.current = { ...screenConvs.current, [workspace]: id }
    remember('mine.screenConvs', screenConvs.current)
  }
  useEffect(() => {
    const at = hereRef.current
    if (!at || !convo.id || !convo.turns.length || (convo.screen && convo.screen !== at)) return
    // a conversation in another folder isn't this workspace's, even when it's carried on here
    const folder = screens.find((s) => s.id === at)?.folder
    if (folder && settings?.workdir && !sameFolder(folder, settings.workdir)) return
    claim(at, convo.id)
  }, [convo.id, convo.turns.length])

  /**
   * Put a channel or direct messages on screen, beginning it if nothing has
   * been said there yet. False when it's empty, so it takes the workspace's folder.
   */
  const enter = async (id: string, named: string, s: Screen) => {
    claim(s.id, id)
    if (id === convo.at()) return true
    const there = convo.has(id) || !!(await window.mine.conversations.get(id))
    // they've gone to another workspace meanwhile
    if (hereRef.current !== s.id) return true
    if (there) return openConversation(id, s.id)
    convo.start({ id, named, screen: s.id })
    return false
  }

  /**
   * Going to a screen goes to its conversation: the one last had there if it's
   * still around, else its own channel. The one left keeps going in the
   * background.
   */
  const conversationFor = async (s: Screen) => {
    const first = team.ensure(s.id, s.name)
    const had = screenConvs.current[s.id]
    const spot = had ? team.placeOf(had) : null
    if (had && spot?.workspace === s.id) return enter(had, spot.name, s)
    if (had && !spot) {
      const known = convo.live.find((c) => c.id === had) ?? (past.length ? past : await window.mine.conversations.list()).find((c) => c.id === had)
      // one that works in another folder than the workspace's isn't picked up, nor one that belongs to another
      const fits = !!known && (!s.folder || !known.workdir || sameFolder(s.folder, known.workdir)) && (!known.screen || known.screen === s.id)
      if (hereRef.current !== s.id) return true
      if (fits && (await openConversation(had, s.id))) return true
    }
    return enter(first.conversation, `#${first.name}`, s)
  }

  /** Go to a channel or someone's direct messages in the workspace the person's in. */
  const visit = async (id: string, named: string) => {
    const s = screensApi.latest.current.find((x) => x.id === hereRef.current)
    if (!s) return
    if (!(await enter(id, named, s)) && s.folder) {
      const problem = await goToFolder(s.name, s.folder)
      if (problem) say(problem)
    }
  }
  const openChannel = (c: Channel) => {
    if (c.workspace !== hereRef.current) {
      claim(c.workspace, c.conversation)
      return openWorkspace(c.workspace)
    }
    showChat()
    void visit(c.conversation, `#${c.name}`)
  }
  /** Go to a screen's own conversation, whatever was last open there. */
  const openTalk = (screen: string) => {
    const s = screensApi.latest.current.find((x) => x.id === screen)
    if (s) openChannel(team.ensure(s.id, s.name))
  }
  /** Go to a channel: its board with its own conversation beside it, or just the conversation. */
  const openHome = (screen: string) => {
    const s = screensApi.latest.current.find((x) => x.id === screen)
    if (!s) return
    if (kindOf(s) === 'talk') return openTalk(s.id)
    const c = team.ensure(s.id, s.name)
    if (s.id === hereRef.current) void visit(c.conversation, `#${c.name}`)
    else claim(s.id, c.conversation)
    openScreen(s.id)
  }
  /** Make a channel a board or a conversation, and show it that way if it's the one they're in. Nothing on it is lost. */
  const changeKind = (id: string, kind: ScreenKind, show = true) => {
    const s = screensApi.latest.current.find((x) => x.id === id)
    if (!s) throw new Error('There’s no channel like that.')
    screensApi.setKind(id, kind)
    if (show && id === hereRef.current) openHome(id)
    return () => screensApi.setKind(id, s.kind)
  }
  const openAgent = (a: TeamAgent) => {
    if (!hereRef.current) return
    const d = team.dmWith(hereRef.current, a.id)
    // they're with one of the workspace's screens, and work there
    if (d.workspace !== hereRef.current) {
      claim(d.workspace, d.conversation)
      return openWorkspace(d.workspace)
    }
    showChat()
    void visit(d.conversation, a.name)
  }
  /** What was on screen is gone: to the channel it was in. */
  const land = async () => {
    const s = screensApi.latest.current.find((x) => x.id === hereRef.current)
    if (!s) return false
    const c = team.ensure(s.id, s.name)
    await visit(c.conversation, `#${c.name}`)
    return true
  }
  const newChat = () => {
    showChat()
    convo.reset()
    focusTextBox()
  }

  /** A conversation that belongs to another screen takes the person there. */
  const goHome = (id: string, workspace?: string | null) => {
    const to = team.placeOf(id)?.workspace ?? workspace
    const s = to && to !== hereRef.current ? screensApi.latest.current.find((x) => x.id === to) : undefined
    if (!s) return
    claim(s.id, id)
    team.ensure(s.id, s.name)
    appliedFor.current = s.id
    hereRef.current = s.id
    setStage({ kind: 'screen', id: s.id })
    if (s.theme) void applyScreen({ name: s.name, theme: s.theme })
  }

  // who answers a message: the agents it names, else whoever's direct messages these are, else the channel's first
  castFor.current = (id, text) => {
    const spot = team.placeOf(id)
    const at = spot?.workspace ?? convo.live.find((c) => c.id === id)?.screen ?? hereRef.current
    if (!at) return []
    const around = team.agentsOf(at)
    const called = calledIn(text, [MINE_AGENT, ...around])
    const usual = spot?.agent ?? around.find((a) => a.id === spot?.channel?.agents.find((x) => around.some((y) => y.id === x)))
    return (called.length ? called : usual ? [usual] : []).map((a) => (a.id === MINE ? null : castOf(a, id, at)))
  }
  const castOf = (a: TeamAgent, conversation: string, workspace: string): Cast => {
    const spot = team.placeOf(conversation)
    const runs = a.harness && harnesses?.find((h) => h.id === a.harness && h.found)
    const others = team.agentsOf(workspace).filter((x) => x.id !== a.id)
    const where = spot?.channel ? `the channel #${spot.channel.name}${spot.channel.topic ? ` (${spot.channel.topic})` : ''}` : spot?.agent?.id === a.id ? 'direct messages with the person' : 'a chat'
    return {
      id: a.id,
      name: a.name,
      hue: a.hue,
      ...(runs ? { harness: { id: runs.id, name: runs.name } } : {}),
      updatedAt: a.updatedAt,
      brief: [
        `You are ${a.name}, one of the person's own agents in mine, their desktop app.${a.role ? ` Your role: ${a.role}.` : ''} You're in ${where}, in their workspace "${spaceWith(workspace)?.name ?? ''}". Speak as ${a.name}, without introducing yourself.`,
        others.length ? `Also there: mine, ${others.map((x) => `${x.name}${x.role ? ` (${x.role})` : ''}`).join(', ')}. Only the person can bring one of them in, by writing @ and their name; suggest it when it would help.` : '',
        a.instructions ? `How the person wants you to work:\n${a.instructions}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    }
  }

  /**
   * A conversation from another folder, now on a screen with a folder of its
   * own: ask once whether it moves there. It keeps its folder unless they say so.
   */
  const askedToMove = useRef(new Set<string>())
  const offerScreenFolder = async (c: { id: string; workdir?: string; said: boolean }) => {
    const s = screens.find((x) => x.id === hereRef.current)
    if (!s?.folder || !c.said || !c.workdir || c.workdir.startsWith('ssh://') || sameFolder(s.folder, c.workdir)) return
    const key = `${c.id} ${s.id}`
    if (askedToMove.current.has(key)) return
    askedToMove.current.add(key)
    const yes = await sure({
      title: `Move this conversation to ${s.name}’s folder?`,
      body: `It works in ${c.workdir}. ${s.name} works in ${s.folder}. If it moves, its agent carries on there from your next message.`,
      yes: 'Move it',
      no: 'Keep its folder',
    })
    if (yes && convo.at() === c.id && hereRef.current === s.id) await applyScreen({ name: s.name, folder: s.folder })
  }
  const appliedFor = useRef<string | null>(null)
  useEffect(() => {
    if ((stage?.kind !== 'screen' && stage?.kind !== 'screen-settings') || !settings || !harnesses || !team.team || !look || !themesReady.current || appliedFor.current === stage.id) return
    const s = screens.find((x) => x.id === stage.id)
    if (!s) return
    appliedFor.current = s.id
    void (async () => {
      const was = convo.at()
      // a conversation picked up again carries on in its own folder
      const resumed = await conversationFor(s)
      setArrived(true)
      if (hereRef.current !== s.id) return
      await applyScreen(resumed ? { ...s, folder: undefined } : s)
      // still the one on screen when it was already this workspace's
      if (resumed && convo.at() === was) void offerScreenFolder({ id: convo.id, workdir: convo.workdir, said: convo.turns.length > 0 })
    })()
  }, [stage, settings, harnesses, team.team, look, themes, screens])

  /** Set what a screen switches to, and switch now if it's the screen in use. */
  const setScreenFolder = async (s: Screen, folder: string | null) => {
    screensApi.setDefaults(s.id, { folder })
    if (folder && lastScreen.current === s.id) await applyScreen({ name: s.name, folder })
  }
  const setScreenTheme = async (s: Screen, theme: string | null) => {
    screensApi.setDefaults(s.id, { theme })
    if (theme && lastScreen.current === s.id) await applyScreen({ name: s.name, theme })
  }
  const chooseScreenFolder = async (s: Screen) => {
    const folder = await window.mine.settings.pickFolder(s.folder ?? settings?.workdir)
    if (folder) await setScreenFolder(s, folder)
    return folder
  }

  const deleteTheme = async (t: ThemeInfo, from?: RunFrom) => {
    const yes = await sure({ title: `Delete ${t.name}?`, body: 'It comes out of your themes. The look on screen now stays as it is.', yes: 'Delete' }, from)
    if (!yes) return false
    await window.mine.themes.remove(t.id)
    forgetIn('theme', t.id)
    return true
  }

  /** Delete one of the person's widgets, and take it off every screen it's on. */
  const deleteWidget = async (w: WidgetInfo, from?: RunFrom) => {
    if (w.source !== 'yours') return false
    const on = screens.filter((s) => s.items.some((i) => i.widget === w.id))
    const yes = await sure(
      {
        title: `Delete ${w.title}?`,
        body: on.length
          ? `Its files go, and it comes off ${on.map((s) => s.name).join(', ')}. The data it kept stays. You can’t undo this.`
          : 'Its files go. The data it kept stays. You can’t undo this.',
        yes: 'Delete',
      },
      from,
    )
    if (!yes) return false
    for (const s of on) screensApi.setItems(s.id, s.items.filter((i) => i.widget !== w.id))
    await window.mine.widgets.remove(w.name)
    forgetIn('widget', w.id)
    return true
  }

  /** Forget what agents may always do, in one folder or everywhere. */
  const forgetAllowed = async (folder: string | undefined, from?: RunFrom) => {
    const yes = await sure(
      folder
        ? { title: 'Forget what’s allowed here?', body: `Agents will ask again before doing these things in ${folder}.`, yes: 'Forget' }
        : { title: 'Forget everything you’ve allowed?', body: 'Agents will ask again before running commands, editing files or fetching pages, in every folder.', yes: 'Forget' },
      from,
    )
    if (!yes) return null
    const left = await window.mine.permissions.forget(folder)
    setRules(left)
    return left
  }

  // ---- collections: sets of things that export as one file -----------------------

  const collections = useCollections()
  const [imported, setImported] = useState<ImportResult | null>(null)
  const things: Thing[] = useMemo(
    () => [
      ...screens.map((s) => ({ kind: 'screen' as const, id: s.id, name: s.name })),
      ...widgets.filter((w) => !w.error).map((w) => ({ kind: 'widget' as const, id: w.id, name: w.title, mine: w.source === 'native' })),
      ...themes.filter((t) => !t.error).map((t) => ({ kind: 'theme' as const, id: t.id, name: t.name, mine: t.source === 'native' })),
      ...(allConns?.connections ?? []).map((c) => ({ kind: 'connection' as const, id: c.id, name: c.account ? `${c.name} (${c.account})` : c.name })),
    ],
    [screens, widgets, themes, allConns],
  )
  const openCollections = () => {
    setMarketKind('collections')
    showStage({ kind: 'market' })
  }
  const collectionOf = (id: string) => {
    const c = collections.find((x) => x.id === id)
    if (!c) throw new Error('There’s no collection like that.')
    return c
  }
  const thingOf = (value: string) => {
    const at = value.indexOf(':')
    const t = things.find((x) => x.kind === value.slice(0, at) && x.id === value.slice(at + 1))
    if (!t) throw new Error('There’s nothing like that to put in a collection.')
    return t
  }

  const newCollection = async (name?: string) => {
    const r = await window.mine.collections.create(name?.trim() || 'New collection')
    if (!r.ok) throw new Error(r.error)
    return r.value
  }

  /** Show the person what goes in the file (it may be published), then save it where they pick. null if they didn't. */
  const exportCollection = async (c: Collection, from?: RunFrom) => {
    const p = await window.mine.collections.preview(c.id, screensApi.latest.current)
    if (!p.ok) throw new Error(p.error)
    const yes = await sure({ title: `Export ${c.name}?`, body: <ExportSummary preview={p.value} />, yes: 'Choose where to save' }, from)
    if (!yes) return null
    const r = await window.mine.collections.exportTo(c.id, screensApi.latest.current)
    if (!r.ok) throw new Error(r.error)
    return r.value
  }

  const brought = (got: ImportResult) => {
    screensApi.addScreens(got.screens)
    setImported(got)
    openCollections()
    return got
  }

  const importCollection = async () => {
    const r = await window.mine.collections.importFrom()
    if (!r.ok) throw new Error(r.error)
    return r.value ? brought(r.value) : null
  }

  /** From a published mine.json. An agent asking needs the person's yes, since the link isn't theirs to pick. */
  const importLink = async (url: string, from?: RunFrom) => {
    if (from === 'agent') {
      const yes = await sure(
        {
          title: `Import the collection at ${url.trim().slice(0, 80)}?`,
          body: 'Its widgets and syncs wait for your OK before they run, and its connections start at their checklist.',
          yes: 'Import',
        },
        from,
      )
      if (!yes) return null
    }
    const r = await window.mine.collections.importLink(url)
    if (!r.ok) throw new Error(r.error)
    return brought(r.value)
  }

  /** Export all: everything in one zip where the person picks. A line saying what went in, or null if they cancelled. */
  const exportAll = async () => {
    const r = await window.mine.backup.exportAll(screensApi.latest.current, arrangeMenu(screensApi.latest.current, screensApi.latestMenu.current))
    if (!r.ok) throw new Error(r.error)
    if (!r.value) return null
    const c = r.value.counts
    const what = backupParts(c)
    return [`Saved ${what.length ? what.join(', ') : 'everything'} to ${r.value.path}.`, ...r.value.notes].join('\n')
  }

  /** Bring in a zip from Export all: what isn't here is added. A line saying what came in, or null if they cancelled. */
  const importAll = async () => {
    const r = await window.mine.backup.importAll(screensApi.latest.current, arrangeMenu(screensApi.latest.current, screensApi.latestMenu.current))
    if (!r.ok) throw new Error(r.error)
    if (!r.value) return null
    const got = r.value
    screensApi.restore(got.screens, got.menu)
    const what = backupParts(got.counts)
    const w = got.waiting
    const ok = [many(w.widgets, 'widget'), many(w.commands, 'command'), many(w.sources, 'sync')].filter(Boolean)
    return [
      what.length ? `Brought in ${what.join(', ')}.` : 'Everything in that zip is here already.',
      ok.length ? `Waiting for your Approve: ${ok.join(', ')}.` : '',
      w.connections ? `${many(w.connections, 'connection')} ${w.connections === 1 ? 'needs' : 'need'} signing in to again.` : '',
      ...got.notes,
    ]
      .filter(Boolean)
      .join('\n')
  }

  /** What deleting a collection's contents would delete, and what stays because it's used elsewhere. */
  const contentsOf = (c: Collection) => {
    const ids = (k: CollectionKind) => new Set(c.items.filter((i) => i.kind === k).map((i) => i.id))
    const gone = screens.filter((s) => ids('screen').has(s.id))
    const left = screens.filter((s) => !ids('screen').has(s.id))
    const named = new Set([...ids('widget'), ...gone.flatMap((s) => s.items.map((i) => i.widget))])
    const yours = widgets.filter((w) => w.source === 'yours' && named.has(w.id))
    const stillOn = (w: WidgetInfo) => left.find((s) => s.items.some((i) => i.widget === w.id))
    return {
      screens: gone,
      widgets: yours.filter((w) => !stillOn(w)),
      themes: themes.filter((t) => t.source === 'yours' && ids('theme').has(t.id)),
      connections: (allConns?.connections ?? []).filter((x) => ids('connection').has(x.id)),
      staying: yours.flatMap((w) => (stillOn(w) ? [`${w.title} stays, it’s still on ${stillOn(w)!.name}.`] : [])),
      mine: c.items.some((i) => i.id.endsWith('.native')),
    }
  }

  const deleteContents = async (got: ReturnType<typeof contentsOf>) => {
    for (const s of got.screens) {
      screensApi.remove(s.id)
      void window.mine.connections.forgetScreen(s.id)
      forgetIn('screen', s.id)
    }
    for (const w of got.widgets) {
      await window.mine.widgets.remove(w.name)
      forgetIn('widget', w.id)
    }
    for (const t of got.themes) {
      await window.mine.themes.remove(t.id)
      forgetIn('theme', t.id)
    }
    for (const x of got.connections) {
      await window.mine.connections.remove(x.id)
      forgetIn('connection', x.id)
    }
  }

  /** Delete a collection, and if the person ticks it, everything in it. null if they kept it. */
  const deleteCollection = async (c: Collection, from?: RunFrom, everything?: boolean) => {
    const got = contentsOf(c)
    const lines = [
      ['Screens', got.screens.map((s) => s.name)],
      ['Widgets', got.widgets.map((w) => w.title)],
      ['Themes', got.themes.map((t) => t.name)],
      ['Connections', got.connections.map((x: Connection) => x.name)],
    ] as const
    const total = lines.reduce((n, [, l]) => n + l.length, 0)
    const detail = (
      <>
        {lines.map(([label, l]) => (l.length ? <span key={label} className="block">{`${label}: ${l.join(', ')}`}</span> : null))}
        {got.staying.map((s) => (
          <span key={s} className="mt-1 block">{s}</span>
        ))}
        {got.mine && <span className="mt-1 block">mine’s own widgets and themes stay.</span>}
      </>
    )
    const a = await sure(
      {
        title: `Delete ${c.name}?`,
        body: total ? 'The collection goes. What’s in it stays, unless you tick the box.' : 'The collection goes. Nothing of yours is in it, so nothing else is deleted.',
        yes: 'Delete',
        also: total ? { label: 'Also delete everything in it', detail, checked: everything } : undefined,
      },
      from,
    )
    if (!a) return null
    await window.mine.collections.remove(c.id)
    if (a.also) await deleteContents(got)
    return { all: a.also }
  }

  const importNotice = imported && (
    <div role="status" className="mt-5 rounded-xl border border-bloom-deep/40 bg-bloom-wash/40 p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            Imported {imported.collection.name}
            {imported.from && <span className="font-normal text-muted-foreground"> from {imported.from}</span>}
          </p>
          <div className="mt-1 flex flex-col gap-1 font-serif text-[0.9375rem] leading-snug">
            {(needsYou(imported.waiting).length ? needsYou(imported.waiting) : ['Everything in it is ready to use.']).map((l) => (
              <p key={l}>{l}</p>
            ))}
            {imported.notes.map((n) => (
              <p key={n} className="text-muted-foreground">
                {n}
              </p>
            ))}
          </div>
          {(imported.waiting.sources > 0 || imported.waiting.connections > 0) && (
            <button
              type="button"
              onClick={() => revealSetupRef.current(true)}
              className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-full bg-solid px-3.5 text-[0.8125rem] font-semibold text-on-solid hover:bg-solid-hover"
            >
              <Plug className="size-3.5" />
              Open my tools
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setImported(null)}
          aria-label="Dismiss"
          className="grid size-7 shrink-0 place-items-center rounded-full text-neutral hover:bg-paper-2 hover:text-ink"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  )

  // ---- an agent asking before it does something ---------------------------------
  // Only the person's click answers (see PermissionPrompt). If the conversation is
  // tucked away as a button, it opens so the request can be seen.

  const [asks, setAsks] = useState<PermissionAsk[]>([])
  useEffect(() => {
    void window.mine.permissions.list().then(setAsks)
    const a = window.mine.permissions.onAsk((ask) => {
      setAsks((l) => [...l.filter((x) => x.id !== ask.id), ask])
      // a job's asks wait in the approvals tray, so the conversation stays put
      if (chatRef.current === 'button' && !ask.job) setChat('panel')
    })
    const b = window.mine.permissions.onDrop((id) => setAsks((l) => l.filter((x) => x.id !== id)))
    return () => (a(), b())
  }, [setChat])
  // runs waiting on the person, so the conversation list can say so
  const asking = useMemo(() => new Set(asks.flatMap((a) => (a.runId ? [a.runId] : []))), [asks])
  // the prompts shown are this conversation's, and any that belong to none open; the others wait in their own,
  // and a job's never show in a conversation: everything waiting is in the approvals tray
  const shownAsks = useMemo(() => {
    const elsewhere = new Set(convo.live.flatMap((c) => (c.id !== convo.id && c.runId ? [c.runId] : [])))
    return asks.filter((a) => !a.job && (!a.runId || !elsewhere.has(a.runId)))
  }, [asks, convo.live, convo.id])
  // the approvals tray in the title bar: everything waiting, by job and conversation, this one first
  const [trayOpen, setTrayOpen] = useState(false)
  const askGroups = useMemo<AskGroup[]>(() => {
    const byRun = new Map(convo.live.flatMap((c) => (c.runId ? [[c.runId, c] as const] : [])))
    const groups = new Map<string, AskGroup>()
    for (const a of asks) {
      const c = a.runId ? byRun.get(a.runId) : undefined
      const key = a.job ? `job:${a.job.id}` : c ? `convo:${c.id}` : 'other'
      let g = groups.get(key)
      if (!g) {
        g = a.job
          ? { key, kind: 'job', label: a.job.title, screen: screens.find((x) => x.id === a.job?.screen)?.name, asks: [] }
          : c
            ? { key, kind: 'conversation', label: c.id === convo.id ? `${c.title || 'This conversation'} (this one)` : c.title || 'A conversation', asks: [] }
            : { key, kind: 'other', label: 'Other requests', asks: [] }
        groups.set(key, g)
      }
      g.asks.push(a)
    }
    const here = convo.live.find((c) => c.id === convo.id)
    return [...groups.values()].sort((x, y) => Number(y.key === `convo:${here?.id}`) - Number(x.key === `convo:${here?.id}`))
  }, [asks, convo.live, convo.id, screens])
  // a job that starts waiting on the person says so once; its asks don't pop up anywhere
  const heardJobs = useRef(new Set<string>())
  useEffect(() => {
    const waiting = new Set(asks.flatMap((a) => (a.job ? [a.job.id] : [])))
    for (const a of asks)
      if (a.job && !heardJobs.current.has(a.job.id)) {
        heardJobs.current.add(a.job.id)
        say(`The job “${a.job.title}” needs your OK. It’s in the approvals at the top.`)
      }
    for (const id of heardJobs.current) if (!waiting.has(id)) heardJobs.current.delete(id)
  }, [asks])
  useEffect(() => {
    if (!asks.length) setTrayOpen(false)
  }, [asks.length])
  // a conversation in the background that finishes, fails or needs the person says so
  const heard = useRef(new Map<string, string>())
  useEffect(() => {
    const next = new Map<string, string>()
    for (const c of convo.live) {
      const what = c.runId && asking.has(c.runId) ? 'needs-you' : c.unread ? (c.failed ? 'failed' : 'done') : ''
      next.set(c.id, what)
      if (!what || c.id === convo.id || heard.current.get(c.id) === what) continue
      say(what === 'needs-you' ? `“${c.title}” needs you.` : what === 'failed' ? `“${c.title}” stopped with a problem.` : `“${c.title}” is finished.`)
    }
    heard.current = next
  }, [convo.live, asking, convo.id])
  // the sidebar: the workspace's channels, agents and chats, unless the person hid it
  const [rail, setRailState] = useState(() => remembered<boolean>('mine.sidebar', true))
  const setRail = (on: boolean) => {
    setRailState(on)
    remember('mine.sidebar', on)
  }
  const [rules, setRules] = useState<PermissionRule[]>([])
  useEffect(() => {
    void window.mine.permissions.rules().then(setRules)
    return window.mine.permissions.onRules(setRules)
  }, [])
  // kinds of change in connected accounts the person OKed once (main/connections/grants.ts)
  const [grants, setGrants] = useState<GrantsState | null>(null)
  useEffect(() => {
    void window.mine.grants.list().then(setGrants)
    return window.mine.grants.onChange(setGrants)
  }, [])
  // the person chose "Allow all" for the folder agents are working in
  const allowingAll = !!settings && rules.some((r) => r.tool === ALL && sameFolder(r.folder, settings.workdir))
  const stopAllowingAll = async () => {
    if (!settings) return
    await window.mine.permissions.stopAll(settings.workdir)
    say('Agents will ask again before doing things here.')
  }

  const [past, setPast] = useState<ConversationSummary[]>([])
  // the ones a command can name
  const recent = useMemo(() => past.filter((c, i) => i < 20 || c.pinned), [past])
  // goes up when one's renamed or pinned, so the lists look again
  const [labelled, setLabelled] = useState(0)
  const labelConversation = async (id: string, l: ConversationLabel) => {
    await convo.label(id, l)
    setLabelled((n) => n + 1)
  }
  /** Save a conversation as a file, where the person picks. */
  const exportConversation = async (id: string, format: 'markdown' | 'pdf') => {
    const rec = convo.record(id) ?? (await window.mine.conversations.get(id))?.record
    if (!rec || !rec.turns.length) throw new Error('There’s nothing in that conversation to save yet.')
    const { asMarkdown, asPage } = await import('@/lib/exportConversation')
    const r = await window.mine.conversations.export(rec.title, format, format === 'pdf' ? asPage(rec) : asMarkdown(rec))
    if (!r.ok) throw new Error(r.error)
    return r.value
  }
  const reading = useReading()
  const [readReplies, setReadRepliesState] = useState(() => remembered<boolean>('mine.readReplies', false))
  const setReadReplies = (on: boolean) => {
    setReadRepliesState(on)
    remember('mine.readReplies', on)
    if (!on) stopReading()
  }
  // a reply that finishes while its conversation is on screen is read out, when the person asked for that
  const replying = useRef<string | null>(null)
  useEffect(() => {
    const was = replying.current
    const running = convo.turns.find((t) => t.kind === 'agent' && t.state === 'running')
    replying.current = running?.id ?? null
    if (!readReplies || !was || was === running?.id) return
    const t = convo.turns.find((x) => x.id === was)
    if (t?.kind === 'agent' && t.state === 'done' && t.text.trim()) startReading(t.id, t.text)
  }, [convo.turns, readReplies])
  /** The "…" beside a conversation. */
  const conversationMenu = (c: { id: string; title: string; pinned?: boolean }, className?: string) => (
    <ConversationMenu
      title={c.title}
      pinned={!!c.pinned}
      className={className}
      acts={{
        onRename: (name) => {
          const channel = team.placeOf(c.id)?.channel
          if (channel) changeChannel(channel.id, { name })
          else void labelConversation(c.id, { title: name })
        },
        onPin: (on) => void labelConversation(c.id, { pinned: on }),
        onExport: (format) =>
          void exportConversation(c.id, format).then(
            (path) => path && say(`Saved to ${path}`),
            (e: Error) => say(e.message),
          ),
        ...(c.id === convo.id
          ? { onFind: () => setFinding({ id: c.id, q: '' }), reading: { on: readReplies, set: setReadReplies } }
          : {}),
      }}
    />
  )
  const thisConversation = convo.live.find((c) => c.id === convo.id)
  // null until the list has loaded, so the first-run suggestions never flash for someone with history
  const [hasHistory, setHasHistory] = useState<boolean | null>(null)
  useEffect(() => {
    void window.mine.conversations.list().then((l) => {
      setPast(l)
      setHasHistory((h) => h || l.length > 0)
    })
  }, [])
  useEffect(() => {
    const t = setTimeout(
      () =>
        void window.mine.conversations.list().then((l) => {
          setPast(l)
          setHasHistory((h) => h || l.length > 0)
        }),
      1200,
    )
    return () => clearTimeout(t)
  }, [convo.id, convo.turns.length, convo.live.length, labelled])

  /** Settings follow the conversation on screen: its folder and its agent. */
  const follow = async (to: { workdir?: string; harness?: HarnessId } | null) => {
    if (!to || !settings) return
    const patch: Partial<Settings> = {}
    if (to.workdir && to.workdir !== settings.workdir) patch.workdir = to.workdir
    if (to.harness && to.harness !== settings.harness && harnesses?.some((h) => h.id === to.harness && h.found)) patch.harness = to.harness
    if (Object.keys(patch).length) await setAndKeep(patch)
  }

  /** Reopen a conversation, back in its own folder with its own agent. Ones still open just come to the front. */
  const openConversation = async (id: string, /** Only while they're still in this workspace. */ still?: string) => {
    if (!settings) return false
    if (id === convo.at()) return true
    const to = convo.switchTo(id)
    if (to) {
      goHome(id, convo.live.find((c) => c.id === id)?.screen)
      await follow(to)
      setSetup((s) => (s === 'edit' ? null : s))
      void offerScreenFolder({ id, workdir: to.workdir, said: convo.live.some((c) => c.id === id && !c.empty) })
      return true
    }
    const got = await window.mine.conversations.get(id)
    if (still && hereRef.current !== still) return true
    if (!got) {
      say('That conversation couldn’t be opened.')
      return false
    }
    const { record, workdirExists } = got
    const agent = harnesses?.find((h) => h.id === record.harness && h.found)
    convo.open(record, { workdirExists, agent: agent && { id: agent.id, name: agent.name } })
    goHome(id, record.screen)
    await follow({ workdir: workdirExists ? record.workdir : undefined, harness: agent?.id })
    setSetup((s) => (s === 'edit' ? null : s))
    if (workdirExists) void offerScreenFolder({ id, workdir: record.workdir, said: record.turns.length > 0 })
    if (!workdirExists && record.workdir) say(`Its folder is gone, so this carries on in ${settings.workdir}.`)
    else if (record.harness && !agent) say(`${record.harness} isn’t installed, so ${harness?.name} picks this up.`)
    return true
  }

  /** Close an open conversation; it stays in past conversations. */
  const closeConversation = async (id: string) => {
    const wasHere = id === convo.at()
    const r = convo.close(id)
    if (!r) {
      say('Its agent is still working. Stop it first.')
      return false
    }
    if (!convo.live.some((c) => c.id === id && !c.empty)) changeDraft(id, () => NO_DRAFT)
    if (!wasHere || !(await land())) await follow(r.to)
    return true
  }

  const rescan = useCallback(async () => setHarnesses(await window.mine.harness.detect()), [])
  const pick = useCallback(async (id: HarnessId) => {
    // the picker says so: picking also starts the voice download, so it's ready by the first message
    void window.mine.speech.status().then((s) => {
      if (s.state === 'missing') void window.mine.speech.prepare()
    })
    setSettings(await window.mine.settings.set({ harness: id }))
  }, [])

  // speech is created further down (it routes through the commands defined here)
  const speechRef = useRef<Pick<ReturnType<typeof useSpeech>, 'cancel' | 'toggle' | 'mic'> | null>(null)

  // ---- channels and agents: the person's own, kept on this computer (lib/useTeam.ts) ----

  // the dialog that's open. into: a channel the new agent joins
  const [editing, setEditing] = useState<{ kind: 'agent' | 'channel' | 'workspace'; id?: string; into?: string } | null>(null)
  const hereScreen = screens.find((s) => s.id === here)
  const hereSpace = spaces.find((w) => !!here && w.screens.includes(here))
  const screensHere = (hereSpace?.screens ?? []).flatMap((id) => screens.find((s) => s.id === id) ?? [])
  /** Channels that were made on a screen before every screen was one. */
  const extrasOn = (screen: string) => team.channelsOf(screen).filter((c) => !c.main)
  const extras = screens.flatMap((s) => extrasOn(s.id).map((c) => ({ c, s })))
  const agentsHere = here ? team.agentsOf(here) : []
  const spot = team.placeOf(convo.id)
  // who's in the channel that's open, the one who answers first
  const members = (spot?.channel?.agents ?? []).flatMap((id) => agentsHere.find((a) => a.id === id) ?? [])
  const answers = (spot?.agent ?? members[0])?.name ?? 'mine'

  // a screen's own channel goes by the screen's name, wherever it's renamed
  useEffect(() => {
    for (const c of team.team?.channels ?? []) {
      const name = c.main && screens.find((s) => s.id === c.workspace)?.name
      if (!name || name === c.name) continue
      team.nameMain(c.id, name)
      void labelConversation(c.conversation, { title: `#${name}` })
    }
  }, [screens, team.team])

  const changeChannel = (id: string, to: ChannelFields) => {
    const was = team.channel(id)
    if (was?.main && to.name?.trim()) screensApi.rename(was.workspace, to.name)
    team.setChannel(id, to)
    const now = team.channel(id)
    if (was && now && was.name !== now.name) void labelConversation(now.conversation, { title: `#${now.name}` })
  }
  const changeAgent = (id: string, to: AgentFields) => {
    const was = team.agent(id)
    team.setAgent(id, to)
    const now = team.agent(id)
    if (was && now && was.name !== now.name)
      for (const d of team.team?.dms ?? []) if (d.agent === id) void labelConversation(d.conversation, { title: now.name })
  }
  /** Delete a channel, once the person says so. null if they kept it. */
  const deleteChannel = async (id: string, from?: RunFrom) => {
    const c = team.channel(id)
    if (!c) throw new Error('There’s no channel like that.')
    if (c.main) {
      const r = await deleteScreen(c.workspace, from)
      return r && { c, undo: r.undo }
    }
    if (!(await sure({ title: `Delete #${c.name}?`, body: 'What was said in it stays in your past conversations.', yes: 'Delete' }, from))) return null
    const undo = team.removeChannel(id)
    if (convo.at() === c.conversation) await land()
    return { c, undo }
  }
  /** Delete an agent, once the person says so. null if they kept them. */
  const deleteAgent = async (id: string, from?: RunFrom) => {
    const a = id === MINE ? undefined : team.agent(id)
    if (!a) throw new Error('There’s no agent like that.')
    if (!(await sure({ title: `Delete ${a.name}?`, body: 'They leave every channel. What they said stays in your past conversations.', yes: 'Delete' }, from))) return null
    return { a, undo: team.removeAgent(id) }
  }

  const teamCommands = (): AppCommand[] => {
    if (!here) return []
    const clip = (s: string | undefined, n: number) => s?.trim().slice(0, n) || undefined
    const which = (a: TeamAgent) => ({ value: a.id, description: `${a.name}${a.role ? `: ${a.role}` : ''}` })
    const agentParam = { about: 'teammate' as const, description: 'Which of the person’s agents', required: true, options: agentsHere.map(which) }
    // a screen stands for its own channel, which it may not have needed yet
    const channelOptions = screensHere.flatMap((s) => {
      const on = team.channelsOf(s.id)
      const topic = on.find((c) => c.main)?.topic
      return [
        { value: s.id, description: `#${s.name}${topic ? `: ${topic}` : ''}` },
        ...on.filter((c) => !c.main).map((c) => ({ value: c.id, description: `#${c.name}${c.topic ? `: ${c.topic}` : ''}` })),
      ]
    })
    const channelParam = { about: 'channel' as const, description: 'Which channel (the one that’s open, if not said)', options: channelOptions }
    const runsOn = { description: 'The agent CLI that runs them (whichever mine is using, if not said)', options: [{ value: 'any', description: 'Whichever mine is using' }, ...found.map((h) => ({ value: h.id, description: h.name }))] }
    const agentOf = (id?: string) => {
      const a = agentsHere.find((x) => x.id === id)
      if (!a) throw new Error('There’s no agent like that here.')
      return a
    }
    const channelOf = (id?: string) => {
      const s = id ? screensHere.find((x) => x.id === id) : spot ? undefined : hereScreen
      const c = s ? team.ensure(s.id, s.name) : id ? team.channel(id) : spot?.channel
      if (!c) throw new Error('Say which channel.')
      return c
    }
    const cli = (v: string | undefined) => (v && v !== 'any' ? found.find((h) => h.id === v)?.id : undefined)
    return [
      {
        name: 'create-agent',
        title: 'New agent',
        description:
          'Make a new agent of the person’s own in this workspace: a name, a role and how they should work. They can be messaged directly, put in channels, and called into any conversation with an @. Without a name, it opens the form to fill in.',
        examples: ['make a new agent', 'create an agent called Nova who reviews my code', 'add an agent', 'I want a researcher agent'],
        params: {
          name: { description: 'What to call them', text: true },
          role: { description: 'What they do, in a few words', text: true },
          instructions: { description: 'How they should work and talk', text: true },
          harness: runsOn,
        },
        canUndo: true,
        run: ({ name, role, instructions, harness: on }: Record<string, string>, _said: string, from?: RunFrom) => {
          const called = clip(name, LIMITS.name)
          if (!called) {
            if (from === 'agent') throw new Error('Say what to call them.')
            setEditing({ kind: 'agent' })
            return { quiet: true }
          }
          const a = team.createAgent({ name: called, role: clip(role, LIMITS.role), instructions: clip(instructions, LIMITS.instructions), harness: cli(on), workspace: here })
          return { say: `Made ${a.name}. Call them in with @${a.handle}`, undo: () => void team.removeAgent(a.id) }
        },
      },
      {
        name: 'message-agent',
        title: 'Message an agent',
        description: 'Open the direct messages with mine or one of the person’s own agents in this workspace.',
        examples: ['message Nova', 'open my DMs with the reviewer', 'talk to mine directly', 'go to the researcher'],
        params: { agent: { ...agentParam, description: 'Who to message', options: [MINE_AGENT, ...agentsHere].map(which) } },
        canUndo: false,
        run: ({ agent }: Record<string, string>) => {
          openAgent(agent === MINE ? MINE_AGENT : agentOf(agent))
          return { quiet: true }
        },
      },
      ...(agentsHere.length
        ? [
            {
              name: 'edit-agent',
              title: 'Change an agent',
              description: 'Change one of the person’s own agents: their name, role, how they work, or what runs them. With only the agent, it opens the form.',
              examples: ['edit Nova', 'change the reviewer’s instructions', 'rename Nova to Sol', 'run the writer on Codex'],
              params: {
                agent: agentParam,
                name: { description: 'A new name', text: true },
                role: { description: 'A new role, in a few words', text: true },
                instructions: { description: 'New instructions, in place of the old ones', text: true },
                harness: runsOn,
              },
              canUndo: true,
              run: ({ agent, name, role, instructions, harness: on }: Record<string, string>, _said: string, from?: RunFrom) => {
                const a = agentOf(agent)
                const to: AgentFields = {
                  ...(clip(name, LIMITS.name) ? { name: clip(name, LIMITS.name) } : {}),
                  ...(clip(role, LIMITS.role) ? { role: clip(role, LIMITS.role) } : {}),
                  ...(clip(instructions, LIMITS.instructions) ? { instructions: clip(instructions, LIMITS.instructions) } : {}),
                  ...(on ? { harness: cli(on) } : {}),
                }
                if (!Object.keys(to).length) {
                  if (from === 'agent') throw new Error('Say what to change about them.')
                  setEditing({ kind: 'agent', id: a.id })
                  return { quiet: true }
                }
                changeAgent(a.id, to)
                return { say: `Changed ${to.name ?? a.name}`, undo: () => changeAgent(a.id, { name: a.name, role: a.role, instructions: a.instructions, harness: a.harness }) }
              },
            } satisfies AppCommand,
            {
              name: 'delete-agent',
              title: 'Delete an agent',
              description: 'Delete one of the person’s own agents, after they say yes to it. What the agent said stays in past conversations.',
              examples: ['delete Nova', 'get rid of the writer agent', 'remove that agent'],
              params: { agent: agentParam },
              canUndo: true,
              run: async ({ agent }: Record<string, string>, _said: string, from?: RunFrom) => {
                const r = await deleteAgent(agentOf(agent).id, from)
                return r ? { say: `Deleted ${r.a.name}`, undo: r.undo } : kept(agentOf(agent).name, from)
              },
            } satisfies AppCommand,
            {
              name: 'add-to-channel',
              title: 'Add an agent to a channel',
              description: 'Put one of the person’s own agents in a channel. The first one in it answers there unless someone else is @mentioned.',
              examples: ['add Nova to this channel', 'put the reviewer in releases', 'bring the writer into general'],
              params: { agent: agentParam, channel: channelParam },
              canUndo: true,
              run: ({ agent, channel }: Record<string, string>) => {
                const a = agentOf(agent)
                const c = channelOf(channel)
                if (c.agents.includes(a.id)) return { say: `${a.name} is already in #${c.name}` }
                changeChannel(c.id, { agents: [...c.agents, a.id] })
                return { say: `${a.name} is in #${c.name}`, undo: () => changeChannel(c.id, { agents: c.agents }) }
              },
            } satisfies AppCommand,
            {
              name: 'remove-from-channel',
              title: 'Take an agent out of a channel',
              description: 'Take one of the person’s own agents out of a channel. They can still be called in with an @.',
              examples: ['take Nova out of this channel', 'remove the reviewer from releases', 'kick the writer out of general'],
              params: { agent: agentParam, channel: channelParam },
              canUndo: true,
              run: ({ agent, channel }: Record<string, string>) => {
                const a = agentOf(agent)
                const c = channelOf(channel)
                if (!c.agents.includes(a.id)) return { say: `${a.name} isn’t in #${c.name}` }
                changeChannel(c.id, { agents: c.agents.filter((x) => x !== a.id) })
                return { say: `${a.name} is out of #${c.name}`, undo: () => changeChannel(c.id, { agents: c.agents }) }
              },
            } satisfies AppCommand,
          ]
        : []),
      {
        name: 'create-channel',
        title: 'New channel',
        description: 'Make a new channel in this workspace: a conversation about one thing, or a screen (a board of widgets with a conversation beside it). It starts with the folder, theme and connections of the channel the person is in. Without a name, it opens the form to fill in.',
        examples: ['make a channel called releases', 'new channel', 'create a channel for bugs', 'new screen for my dashboard'],
        params: {
          name: { description: 'What to call it', text: true },
          topic: { description: 'What it’s for (optional)', text: true },
          kind: {
            description: 'What it opens as (a conversation, if not said)',
            options: [
              { value: 'talk', description: 'A conversation' },
              { value: 'board', description: 'A screen: a board of widgets, with the conversation beside it' },
            ],
          },
          agent: { about: 'teammate', description: 'One of the person’s agents to put in it (optional)', options: agentsHere.map(which) },
        },
        canUndo: true,
        run: ({ name, topic, kind, agent }: Record<string, string>, _said: string, from?: RunFrom) => {
          const called = clip(name, LIMITS.name)
          if (!called) {
            if (from === 'agent') throw new Error('Say what to call it.')
            setEditing({ kind: 'channel' })
            return { quiet: true }
          }
          const { c, undo } = makeChannel(called, { topic: clip(topic, LIMITS.topic), agents: agentsHere.some((a) => a.id === agent) ? [agent] : [] }, kind === 'board' ? 'board' : 'talk')
          // an agent making one doesn't take the person out of what they're reading
          if (from !== 'agent') openHome(c.workspace)
          return { say: `Made #${c.name}`, undo }
        },
      },
      {
        name: 'set-channel-kind',
        title: 'Make a channel a board or a conversation',
        description: 'Choose what a channel opens as: a screen (its board of widgets, with the conversation beside it) or a conversation. It keeps its widgets and what was said either way.',
        examples: ['make this channel a board', 'turn this into a conversation channel', 'make releases a screen', 'switch this channel to a conversation'],
        params: {
          kind: {
            description: 'What it opens as',
            required: true,
            options: [
              { value: 'board', description: 'A screen: its board of widgets' },
              { value: 'talk', description: 'A conversation' },
            ],
          },
          channel: { ...channelParam, options: screensHere.map((s) => ({ value: s.id, description: `#${s.name}` })) },
        },
        canUndo: true,
        run: ({ kind, channel }: Record<string, string>, _said: string, from?: RunFrom) => {
          if (kind !== 'board' && kind !== 'talk') throw new Error('Say a board or a conversation.')
          const s = channel ? screensHere.find((x) => x.id === channel) : hereScreen
          if (!s) throw new Error('There’s no channel like that here.')
          // an agent changing it doesn't move what the person is looking at
          const undo = changeKind(s.id, kind, from !== 'agent')
          return { say: `#${s.name} is a ${kind === 'board' ? 'board' : 'conversation'} now`, undo }
        },
      },
      {
        name: 'edit-channel',
        title: 'Change what a channel is for',
        description: 'Set what a channel is for. With only the channel, it opens the form, with its name and who’s in it.',
        examples: ['edit this channel', 'set the channel’s topic', 'who’s in this channel', 'this channel is for release notes'],
        params: { channel: channelParam, topic: { description: 'What it’s for', text: true } },
        canUndo: true,
        run: ({ channel, topic }: Record<string, string>, _said: string, from?: RunFrom) => {
          const c = channelOf(channel)
          const to = clip(topic, LIMITS.topic)
          if (!to) {
            if (from === 'agent') throw new Error('Say what it’s for.')
            setEditing({ kind: 'channel', id: c.id })
            return { quiet: true }
          }
          changeChannel(c.id, { topic: to })
          return { say: `Changed #${c.name}`, undo: () => changeChannel(c.id, { topic: c.topic ?? '' }) }
        },
      },
      {
        name: 'show-board',
        title: 'Show the board',
        description: 'Show this channel’s board of widgets, with the conversation in a panel beside it.',
        examples: ['show the board', 'show my widgets', 'open the board', 'go to this channel’s dashboard'],
        params: {},
        canUndo: false,
        run: () => {
          showBoard(true)
          return { quiet: true }
        },
      },
    ]
  }

  // ---- mine's own features, as commands ----------------------------------------
  // Everything you can click in mine can also be said, and run by an agent.
  // New features belong in this list too.

  // commands the parts of mine add while they're showing (useCommands)
  const [shelf, setShelf] = useState<Record<string, AppCommand[]>>({})
  const putCommands = useCallback<PutCommands>(
    (id, cmds) =>
      setShelf((s) => {
        if (!cmds && !(id in s)) return s
        const next = { ...s }
        if (cmds) next[id] = cmds
        else delete next[id]
        return next
      }),
    [],
  )

  /** Every conversation a command can name: the open ones, then the latest past ones. */
  const titled = (c: { id: string; title: string }) => {
    const p = team.placeOf(c.id)
    const s = p && p.workspace !== here ? screens.find((x) => x.id === p.workspace) : undefined
    // a screen's own channel already goes by its name
    const name = s && (p?.channel?.main ? spaceWith(s.id)?.name : nameIn(s))
    return name ? `${c.title} in ${name}` : c.title
  }
  const conversationOptions = [
    ...convo.live.filter((c) => !c.empty).map((c) => ({ value: c.id, description: c.id === convo.id ? `${c.title} (this one)` : titled(c) })),
    ...recent.filter((c) => !convo.live.some((l) => l.id === c.id)).map((c) => ({ value: c.id, description: titled(c) })),
  ]

  const appCommands: AppCommand[] = [
    ...teamCommands(),
    {
      name: 'new-conversation',
      title: 'New conversation',
      description: 'Start a new, empty chat in this channel. The current one stays in the sidebar and keeps going if its agent is working.',
      examples: ['new conversation', 'start over', 'start a fresh chat', 'clear this'],
      params: {},
      canUndo: false,
      run: () => {
        convo.reset()
        return { say: 'Started a new conversation.', quiet: true }
      },
    },
    {
      name: 'copy-reply',
      title: 'Copy a message',
      description: 'Copy the agent’s latest reply in the conversation on screen, or the person’s own latest message, to paste somewhere else.',
      examples: ['copy that', 'copy the reply', 'copy the last message', 'copy what I said'],
      params: {
        which: {
          description: 'Whose message (the reply, if not said)',
          options: [
            { value: 'reply', description: 'The agent’s latest reply' },
            { value: 'mine', description: 'What the person last said or typed' },
          ],
        },
      },
      canUndo: false,
      run: async ({ which }: Record<string, string>) => {
        const mine = which === 'mine'
        const t = [...convo.turns].reverse().find((x) => (mine ? x.kind === 'user' : x.kind === 'agent' && x.state !== 'running') && 'text' in x && !!x.text.trim())
        if (t?.kind !== 'user' && t?.kind !== 'agent') throw new Error(mine ? 'You haven’t said anything here yet.' : 'There’s no finished reply to copy yet.')
        await copyText(t.text)
        return { say: mine ? 'Copied your message.' : 'Copied the reply.', quiet: true }
      },
    },
    ...(() => {
      const last = [...convo.turns].reverse().find((t) => t.kind === 'agent' && t.state !== 'running')
      const blocks = last?.kind === 'agent' ? codeIn(last.text) : []
      if (!blocks.length) return []
      return [
        {
          name: 'copy-code',
          title: 'Copy the code',
          description: 'Copy a block of code from the agent’s latest reply (the last one, if not said).',
          examples: ['copy the code', 'copy that snippet', 'copy the first code block'],
          where: ['conversation'],
          params: {
            block: { description: 'Which block of code', options: blocks.map((b, i) => ({ value: String(i), description: `${i + 1} of ${blocks.length}: ${clipped(b, 60)}` })) },
          },
          canUndo: false,
          run: async ({ block }: Record<string, string>) => {
            const code = blocks[block ? Number(block) : blocks.length - 1]
            if (code === undefined) throw new Error('There’s no block of code like that.')
            await copyText(code)
            return { say: 'Copied the code.', quiet: true }
          },
        } satisfies AppCommand,
      ]
    })(),
    {
      name: 'attach-files',
      title: 'Add files to the message',
      description:
        'Let the person choose pictures, files or a folder to go with their next message, so the agent can open them. They can also drop them on the conversation. Only the person can do this.',
      examples: ['attach a file', 'add a photo to my message', 'I want to send you a file', 'attach a folder'],
      params: {
        what: {
          description: 'Files (which includes pictures), or a whole folder',
          options: [
            { value: 'files', description: 'Files or pictures' },
            { value: 'folder', description: 'A folder' },
          ],
        },
      },
      canUndo: false,
      run: ({ what }, _said, from) => {
        if (from === 'agent') throw new Error('Only the person adds files to their message. Ask them to drop them on the conversation.')
        void pickFiles(what === 'folder')
        return { quiet: true }
      },
    },
    {
      name: 'find-in-conversation',
      title: 'Find in the conversation',
      description: 'Find words in the conversation on screen, marking each place they are. To look through past conversations, use search-conversations.',
      examples: ['find in this conversation', 'search this chat', 'where did we talk about the logo in here'],
      where: ['conversation'],
      params: { words: { description: 'What to look for (optional)', text: true } },
      canUndo: false,
      run: ({ words }) => {
        if (!convo.turns.length) throw new Error('There’s nothing in this conversation yet.')
        if (chatRef.current === 'button') setChat('panel')
        setFinding({ id: convo.id, q: words ?? '' })
        return { quiet: true }
      },
    },
    {
      name: 'search-conversations',
      title: 'Search past conversations',
      description: 'Look through what was said in every past conversation and list the ones with those words.',
      examples: ['search my conversations for invoices', 'which chat did we talk about pricing in', 'find the conversation where we fixed the login'],
      params: { words: { description: 'What to look for', text: true } },
      canUndo: false,
      run: ({ words }) => {
        setHistoryFor(words ?? '')
        setHistoryOpen(true)
        return { quiet: true }
      },
    },
    {
      name: 'branch-conversation',
      title: 'Branch the conversation',
      description:
        'Carry on from one point of this conversation in a new one, leaving this one as it is. From the latest reply unless they say otherwise; from something the person said, their words come back in the message box to change.',
      examples: ['branch this conversation', 'try this another way in a new chat', 'fork the chat from here', 'go back to when I asked about the logo and branch'],
      where: ['conversation'],
      params: {
        from: {
          description: 'Where to branch from',
          options: [
            { value: 'reply', description: 'The latest reply' },
            ...convo.turns
              .filter((t) => t.kind === 'user')
              .slice(-10)
              .reverse()
              .map((t) => ({ value: t.id, description: `When the person said: ${clipped((t as { text: string }).text)}` })),
          ],
        },
      },
      canUndo: false,
      run: ({ from }: Record<string, string>) => {
        const reply = [...convo.turns].reverse().find((t) => t.kind === 'agent' && t.state !== 'running')
        const at = !from || from === 'reply' ? reply?.id : from
        if (!at || !branchFrom(at)) throw new Error('There’s no finished message to branch from yet.')
        return { say: 'This is the branch. The other conversation is as you left it.', quiet: true }
      },
    },
    {
      name: 'quote-selection',
      title: 'Quote what’s selected',
      description: 'Put the text the person selected in a message into the message box as a quote, to ask about just that part.',
      examples: ['quote that', 'ask about the part I selected', 'quote what I highlighted'],
      where: ['conversation'],
      params: {},
      canUndo: false,
      run: () => {
        const picked = pickedText()
        if (!picked) throw new Error('Select some words in a message first.')
        quote(picked.text)
        return { quiet: true }
      },
    },
    {
      name: 'rename-conversation',
      title: 'Rename a conversation',
      description: 'Give a conversation a name (this one, if they don’t say which). An empty name goes back to its first message.',
      examples: ['call this conversation website redesign', 'rename this chat', 'rename the conversation about the logo'],
      params: {
        name: { description: 'What to call it', text: true, required: true },
        conversation: { about: 'conversation', description: 'Which conversation (this one, if not said)', options: conversationOptions },
      },
      canUndo: true,
      run: async ({ name, conversation }: Record<string, string>) => {
        const id = conversation || convo.id
        const was = convo.record(id)?.named ?? (await window.mine.conversations.get(id))?.record.named ?? null
        await labelConversation(id, { title: name ?? '' })
        return { say: name?.trim() ? `Called it ${name.trim()}` : 'It goes by its first message again', undo: () => labelConversation(id, { title: was }) }
      },
    },
    {
      name: 'pin-conversation',
      title: 'Pin or unpin a conversation',
      description: 'Keep a conversation at the top of the lists, or let it go again (this one, if they don’t say which).',
      examples: ['pin this conversation', 'keep this chat at the top', 'unpin this', 'pin the conversation about the logo'],
      params: {
        pin: { description: 'Pin or unpin', options: [{ value: 'pin', description: 'Pin it' }, { value: 'unpin', description: 'Unpin it' }] },
        conversation: { about: 'conversation', description: 'Which conversation (this one, if not said)', options: conversationOptions },
      },
      canUndo: true,
      run: async ({ pin, conversation }: Record<string, string>) => {
        const id = conversation || convo.id
        const on = pin !== 'unpin'
        await labelConversation(id, { pinned: on })
        return { say: on ? 'Pinned it' : 'Unpinned it', undo: () => labelConversation(id, { pinned: !on }) }
      },
    },
    {
      name: 'export-conversation',
      title: 'Save a conversation as a file',
      description: 'Save a conversation as Markdown or a PDF, where the person picks (this one, if they don’t say which).',
      examples: ['export this conversation', 'save this chat as a PDF', 'download the conversation as markdown'],
      params: {
        format: { description: 'Which kind of file (Markdown, if not said)', options: [{ value: 'markdown', description: 'Markdown' }, { value: 'pdf', description: 'PDF' }] },
        conversation: { about: 'conversation', description: 'Which conversation (this one, if not said)', options: conversationOptions },
      },
      canUndo: false,
      run: async ({ format, conversation }: Record<string, string>, _said, from) => {
        const saving = exportConversation(conversation || convo.id, format === 'pdf' ? 'pdf' : 'markdown')
        // an agent's call gives up long before the person has picked a place
        if (from === 'agent') {
          void saving.then((path) => path && say(`Saved to ${path}`), (e: Error) => say(e.message))
          return { say: 'The person is choosing where to save it.', quiet: true }
        }
        const path = await saving
        return { say: path ? `Saved to ${path}` : 'Didn’t save it.', quiet: true }
      },
    },
    {
      name: 'read-aloud',
      title: 'Read the reply aloud',
      description: 'Read the agent’s latest reply out loud, with this computer’s own voice.',
      examples: ['read that to me', 'read it aloud', 'say that out loud', 'read me the reply'],
      params: {},
      canUndo: false,
      run: () => {
        const t = [...convo.turns].reverse().find((x) => x.kind === 'agent' && x.state !== 'running' && !!x.text.trim())
        if (t?.kind !== 'agent') throw new Error('There’s no finished reply to read yet.')
        startReading(t.id, t.text)
        return { quiet: true }
      },
    },
    ...(reading !== null
      ? [
          {
            name: 'stop-reading',
            title: 'Stop reading',
            description: 'Stop reading the reply out loud. The agent carries on if it’s working.',
            examples: ['stop reading', 'be quiet', 'shush', 'that’s enough, stop talking'],
            params: {},
            canUndo: false,
            run: () => {
              stopReading()
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'read-replies-aloud',
      title: 'Read every reply aloud',
      description: 'Whether mine reads each reply out loud when it finishes, in the conversation on screen.',
      examples: ['read all your replies out loud', 'talk back to me', 'stop reading replies aloud', 'turn off the reading'],
      params: { state: { description: 'On or off', options: [{ value: 'on', description: 'Read each reply' }, { value: 'off', description: 'Stay quiet' }] } },
      canUndo: true,
      run: ({ state }: Record<string, string>) => {
        const was = readReplies
        setReadReplies(state !== 'off')
        return { say: state !== 'off' ? 'I’ll read replies out loud' : 'I’ll keep quiet', undo: () => setReadReplies(was) }
      },
    },
    ...(convo.queue.length
      ? [
          {
            name: 'change-queued-message',
            title: 'Change a message that’s waiting',
            description: 'Do something with a message waiting for the agent to finish: drop it, move it, or put it back in the message box to edit. The last one, if they don’t say which.',
            examples: ['drop the queued message', 'send that one first', 'move the last message up', 'let me edit the one that’s waiting', 'clear the queue'],
            where: ['conversation'],
            params: {
              do: {
                description: 'What to do with it',
                required: true,
                options: [
                  { value: 'drop', description: 'Drop it' },
                  { value: 'edit', description: 'Put it back in the message box to change' },
                  { value: 'first', description: 'Send it first' },
                  { value: 'sooner', description: 'Move it one sooner' },
                  { value: 'later', description: 'Move it one later' },
                  { value: 'clear', description: 'Drop every waiting message' },
                ],
              },
              message: { description: 'Which waiting message', options: convo.queue.map((q) => ({ value: q.id, description: clipped(q.text) })) },
            },
            canUndo: false,
            run: ({ do: what, message }: Record<string, string>) => {
              const q = message ? convo.queue.find((x) => x.id === message) : convo.queue.at(-1)
              if (what === 'clear') {
                convo.queue.forEach((x) => convo.dropQueued(x.id))
                return { say: 'Nothing’s waiting now.', quiet: true }
              }
              if (!q) throw new Error('That message isn’t waiting any more.')
              if (what === 'edit') editQueued(q.id)
              else if (what === 'first') convo.moveQueued(q.id, -convo.queue.length)
              else if (what === 'sooner') convo.moveQueued(q.id, -1)
              else if (what === 'later') convo.moveQueued(q.id, 1)
              else if (what === 'drop') convo.dropQueued(q.id)
              else throw new Error('Say whether to drop, edit or move it.')
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(convo.queue.length && !convo.running
      ? [
          {
            name: 'send-queued-message',
            title: 'Send the next waiting message',
            description: 'Send the first message that’s on hold since the last reply was stopped or failed. The rest follow as each reply finishes.',
            examples: ['send the next one', 'carry on with the queue', 'send what’s waiting'],
            where: ['conversation'],
            params: {},
            canUndo: false,
            run: () => {
              convo.sendQueued()
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'edit-last-message',
      title: 'Edit my last message',
      description: 'Put what the person last said or typed back in the message box, to change it and send it again.',
      examples: ['edit my last message', 'let me change what I said', 'fix my message', 'put that back in the box'],
      params: {},
      canUndo: false,
      run: () => {
        const t = [...convo.turns].reverse().find((x) => x.kind === 'user')
        if (t?.kind !== 'user') throw new Error('You haven’t said anything here yet.')
        editMessage(t.text, t.files)
        return { say: 'It’s back in the message box.', quiet: true }
      },
    },
    {
      name: 'try-again',
      title: 'Try again',
      description: 'Ask the agent again what the person last asked, for a fresh reply. Only once the latest reply has finished.',
      examples: ['try again', 'ask that again', 'regenerate that', 'have another go'],
      params: {},
      canUndo: false,
      run: () => {
        const last = [...convo.turns].reverse().find((x) => x.kind === 'agent')
        if (last?.kind !== 'agent') throw new Error('There’s no reply to try again yet.')
        if (convo.turns.some((x) => x.kind === 'agent' && x.state === 'running')) throw new Error('It’s still working on a reply.')
        convo.retry(last.id)
        return { say: 'Asking again.', quiet: true }
      },
    },
    {
      name: 'set-appearance',
      title: 'Light or dark',
      description: 'Switch mine to light mode, dark mode, or following the computer’s own setting.',
      examples: ['dark mode', 'switch to light mode', 'make it dark', 'follow the system theme'],
      params: {
        mode: {
          description: 'Which mode',
          options: [
            { value: 'light', description: 'Light mode' },
            { value: 'dark', description: 'Dark mode' },
            { value: 'system', description: 'Follow the computer’s own light or dark setting' },
          ],
        },
      },
      canUndo: true,
      run: async ({ mode: m }) => {
        const to = m as ThemePref
        if (!(to in MODES)) throw new Error('Mode is light, dark or system.')
        const was = settings?.theme ?? 'system'
        if (to === was) return { say: `Already on ${MODES[to]}.` }
        await setAndKeep({ theme: to })
        return { say: to === 'system' ? 'Following the system’s light or dark setting' : `Switched to ${MODES[to]}`, undo: () => setAndKeep({ theme: was }) }
      },
    },
    {
      name: 'undo-theme',
      title: 'Undo the last theme change',
      description: 'Undo the last change to mine’s look: its colours, fonts or theme.',
      examples: ['undo that theme change', 'put the colours back', 'go back to the previous look'],
      params: {},
      canUndo: false,
      run: async () => ({ say: (await window.mine.theme.undo()) ? 'Undid the last theme change' : 'There was no theme change to undo' }),
    },
    {
      name: 'reset-theme',
      title: 'Reset the look',
      description: 'Put mine back to its own original look (Bloom), dropping any custom theme or branding.',
      examples: ['reset the theme', 'back to the default look', 'remove the branding'],
      params: {},
      canUndo: true,
      run: async () => {
        await window.mine.theme.reset()
        return { say: 'Back to mine’s own look', undo: () => void window.mine.theme.undo() }
      },
    },
    ...(found.length > 1
      ? [
          {
            name: 'switch-agent',
            title: 'Switch agent',
            description: 'Change which agent mine hands work to.',
            examples: found.slice(0, 3).map((h) => `switch to ${h.name}`),
            params: {
              agent: { about: 'agent', description: 'Which agent to use', options: found.map((h) => ({ value: h.id, description: `${h.name} by ${h.vendor}` })) },
            },
            canUndo: true,
            run: async ({ agent }: Record<string, string>) => {
              const to = found.find((h) => h.id === agent)
              if (!to) throw new Error(`${agent} isn’t installed.`)
              const was = settings?.harness
              if (to.id === was) return { say: `Already using ${to.name}.` }
              await setAndKeep({ harness: to.id })
              return { say: `Switched to ${to.name}`, undo: was ? () => setAndKeep({ harness: was }) : undefined }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'stop-agent',
      title: 'Stop',
      description: 'Stop what the agent in this conversation is doing right now. Agents in other open conversations carry on.',
      examples: ['stop', 'cancel that', 'never mind, stop'],
      params: {},
      canUndo: false,
      run: () => {
        if (!convo.running) return { say: 'Nothing’s running.', quiet: true }
        convo.stop()
        return { say: 'Stopping it.', quiet: true }
      },
    },
    ...(harness && canSignIn(harness.id)
      ? [
          {
            name: 'sign-in-agent',
            title: `Sign in to ${harness.name}`,
            description: `Sign in to ${harness.name} again in the browser, for when its login has run out or expired. Same as typing /login.`,
            examples: [`sign in to ${harness.name}`, 'log in again', 'my login expired', 'fix the authentication error'],
            params: {},
            canUndo: false,
            run: async () => ({ say: await startSignIn(), quiet: true }),
          } satisfies AppCommand,
          {
            name: 'compact-conversation',
            where: ['conversation'],
            title: 'Compact the conversation',
            description: `Have ${harness.name} summarise this conversation so far to free up its context. It also does this by itself when the context is nearly full. Same as typing /compact.`,
            examples: ['compact the conversation', 'free up some context', 'summarise and compact', 'the context is full'],
            params: {},
            canUndo: false,
            run: () => {
              if (!convo.context) return { say: 'There’s nothing to compact yet.', quiet: true }
              void convo.send('/compact', 'text')
              return { say: convo.running ? 'It compacts once this finishes.' : 'Compacting the conversation.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(recent.some((c) => c.id !== convo.id)
      ? [
          {
            name: 'open-latest-conversation',
            title: 'Open the latest conversation',
            description: 'Go back to the most recent past conversation and carry on with it.',
            examples: ['open my last conversation', 'go back to the last chat', 'reopen the previous conversation', 'carry on where I was'],
            params: {},
            canUndo: false,
            run: async () => {
              const last = recent.find((c) => c.id !== convo.id)!
              if (!(await openConversation(last.id))) throw new Error('That conversation couldn’t be opened.')
              return { say: `Opened ${last.title}.`, quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(convo.live.length > 1
      ? [
          {
            name: 'switch-conversation',
            title: 'Switch conversation',
            description:
              'Bring one of the open conversations to the front. The others keep going in the background; nothing stops.',
            examples: ['switch to the other conversation', 'go to the chat about the logo', 'show me the one that’s working', 'back to my other chat'],
            params: {
              conversation: { about: 'conversation',
                description: 'Which open conversation',
                options: convo.live
                  .filter((c) => c.id !== convo.id)
                  .map((c) => ({ value: c.id, description: `${c.title}${c.runId ? ' (working)' : c.unread ? ' (finished)' : ''}` })),
              },
            },
            canUndo: false,
            run: async ({ conversation }: Record<string, string>) => {
              if (!(await openConversation(conversation))) throw new Error('That conversation couldn’t be opened.')
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(convo.live.some((c) => !c.runId && (convo.live.length > 1 || !c.empty))
      ? [
          {
            name: 'close-conversation',
            where: ['conversation', 'history'],
            title: 'Close a conversation',
            description: 'Close one of the open conversations. It stays in past conversations to reopen later. One whose agent is working has to stop first.',
            examples: ['close this conversation', 'close the other chat', 'put that conversation away'],
            params: {
              conversation: { about: 'conversation',
                description: 'Which open conversation',
                options: convo.live
                  .filter((c) => !c.runId)
                  .map((c) => ({ value: c.id, description: c.id === convo.id ? `${c.title} (this one)` : c.title })),
              },
            },
            canUndo: false,
            run: async ({ conversation }: Record<string, string>) => {
              if (!(await closeConversation(conversation))) throw new Error('Its agent is still working. Stop it first.')
              return { say: 'Closed it.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(convo.live.some((c) => c.runId && c.id !== convo.id)
      ? [
          {
            name: 'stop-conversation',
            title: 'Stop another conversation’s agent',
            description: 'Stop the agent working in one of the other open conversations, without switching to it.',
            examples: ['stop the other agent', 'stop the background chat', 'cancel the one about the logo'],
            params: {
              conversation: { about: 'conversation',
                description: 'Which working conversation',
                options: convo.live.filter((c) => c.runId && c.id !== convo.id).map((c) => ({ value: c.id, description: c.title })),
              },
            },
            canUndo: false,
            run: ({ conversation }: Record<string, string>) => {
              convo.stopIn(conversation)
              return { say: 'Stopping it.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'show-conversation-list',
      title: 'Show or hide the sidebar',
      description: 'Show or hide the sidebar: this workspace’s channels, agents and chats, with what each agent is doing.',
      examples: ['show the sidebar', 'hide the sidebar', 'show my channels', 'hide the list of chats'],
      params: { show: { description: 'Show it or hide it', options: [{ value: 'show', description: 'Show it' }, { value: 'hide', description: 'Hide it' }] } },
      canUndo: false,
      run: ({ show }: Record<string, string>) => {
        setRail(show ? show !== 'hide' : !rail)
        return { quiet: true }
      },
    },
    {
      name: 'show-conversations',
      title: 'Past conversations',
      description: 'Show the list of past conversations to pick from.',
      examples: ['show my conversations', 'show past chats', 'what have we talked about before'],
      params: {},
      canUndo: false,
      run: () => {
        setHistoryOpen(true)
        return { quiet: true }
      },
    },
    ...(recent.filter((c) => c.id !== convo.id).length
      ? [
          {
            name: 'open-conversation',
            title: 'Open a past conversation',
            description: 'Go back to one of the past conversations and carry on with it.',
            examples: ['open the conversation about the logo', 'go back to yesterday’s chat', 'continue where we left off'],
            params: {
              conversation: { about: 'conversation',
                description: 'Which past conversation',
                options: recent.filter((c) => c.id !== convo.id).map((c) => ({ value: c.id, description: titled(c) })),
              },
            },
            canUndo: false,
            run: async ({ conversation }: Record<string, string>) => {
              const ok = await openConversation(conversation)
              if (!ok) throw new Error('That conversation couldn’t be opened.')
              return { say: 'Opened it.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'show-jobs',
      title: 'Show jobs',
      description:
        'Show the long jobs mine keeps going on its own, whether or not a conversation is open: each one’s state (queued, running, stalled, paused, waiting on a person, done, failed), current item and step, when its worker was last heard from, restarts and recent log, with buttons to pause, resume, retry, skip and cancel. Answers whether anything is running.',
      examples: ['is anything running', 'show my jobs', 'how are the tickets going', 'what are the background jobs doing'],
      params: {},
      canUndo: false,
      run: () => {
        const going = jobList.filter((j) => !FINISHED.includes(j.state))
        return { say: going.length ? going.map(jobLine).join('\n') : 'No jobs are going.', view: { type: 'widget', name: 'jobs.native' } }
      },
    },
    ...jobCommands(),
    {
      name: 'set-job-concurrency',
      title: 'Heavy jobs at once',
      description: 'How many heavy jobs mine runs at the same time across different repos; the rest wait their turn in the queue. Jobs in the same repo always run one at a time.',
      examples: ['run two jobs at once', 'only one job at a time', 'let three jobs run together'],
      params: {
        count: {
          description: 'How many at once',
          required: true,
          options: ['1', '2', '3', '4'].map((n) => ({ value: n, description: n === '1' ? 'One at a time' : `${n} at once` })),
        },
      },
      canUndo: true,
      run: async ({ count }: Record<string, string>) => {
        const was = jobPrefs?.concurrency ?? 4
        setJobPrefs(await window.mine.jobs.settings({ concurrency: Number(count) }))
        return {
          say: Number(count) === 1 ? 'One heavy job at a time' : `${count} heavy jobs at once`,
          undo: async () => setJobPrefs(await window.mine.jobs.settings({ concurrency: was })),
        }
      },
    },
    {
      name: 'job-watchdog',
      title: 'Job watchdog',
      description: 'How long a job’s worker may go without being heard from before mine checks on it, and restarts it from its checkpoint if it’s gone.',
      examples: ['check on quiet jobs after five minutes', 'give jobs half an hour before checking', 'set the job watchdog to ten minutes'],
      params: {
        minutes: {
          description: 'Minutes of quiet',
          required: true,
          options: ['5', '10', '20', '30', '60'].map((n) => ({ value: n, description: `${n} minutes` })),
        },
      },
      canUndo: true,
      run: async ({ minutes }: Record<string, string>) => {
        const was = jobPrefs?.watchdogMinutes ?? 10
        setJobPrefs(await window.mine.jobs.settings({ watchdogMinutes: Number(minutes) }))
        return { say: `mine checks on a job after ${minutes} quiet minutes`, undo: async () => setJobPrefs(await window.mine.jobs.settings({ watchdogMinutes: was })) }
      },
    },
    {
      name: 'jobs-after-restart',
      title: 'Jobs after a restart',
      description: 'What happens to jobs that were running when mine (or the computer) restarted: carry on by themselves from their checkpoints, or wait paused until the person resumes them.',
      examples: ['carry on with jobs after a restart', 'don’t resume jobs by themselves', 'ask me before resuming jobs'],
      params: {
        then: {
          description: 'After a restart',
          required: true,
          options: [
            { value: 'resume', description: 'Carry on by themselves' },
            { value: 'ask', description: 'Wait for me to resume them' },
          ],
        },
      },
      canUndo: true,
      run: async ({ then }: Record<string, string>) => {
        const was = jobPrefs?.onStart ?? 'resume'
        setJobPrefs(await window.mine.jobs.settings({ onStart: then === 'ask' ? 'ask' : 'resume' }))
        return {
          say: then === 'ask' ? 'After a restart, jobs wait for you to resume them' : 'After a restart, jobs carry on by themselves',
          undo: async () => setJobPrefs(await window.mine.jobs.settings({ onStart: was })),
        }
      },
    },
    {
      name: 'choose-folder',
      title: 'Choose a folder',
      description: 'Open the folder picker to choose which folder the agents work in.',
      examples: ['choose a folder', 'change the working folder', 'pick a different project'],
      params: {},
      canUndo: false,
      run: async () => {
        if (settings && isRemote(settings.workdir)) {
          openFiles({ root: settings.workdir })
          return { say: `Pick a folder on ${computerName(computerOf(settings.workdir))}, then Work here.`, quiet: true }
        }
        const s = await window.mine.settings.pickWorkdir()
        setSettings(s)
        return { say: `Working in ${s.workdir}` }
      },
    },
    ...(computerList.length
      ? [
          {
            name: 'switch-computer',
            title: 'Work on another computer',
            description:
              'Move the agents to another computer mine reaches over SSH (or back to this one). They work there in the folder last used on it; mine itself, its data and connections stay here.',
            examples: ['work on the dev box', 'switch to my cloud server', 'go back to this computer', 'run the agent on the home server'],
            params: {
              computer: { about: 'computer',
                description: 'Which computer',
                required: true,
                options: [{ value: 'this', description: 'This computer, where mine runs' }, ...computerList.map((c) => ({ value: c.id, description: `${c.name} (${c.destination})` }))],
              },
            },
            canUndo: true,
            run: async ({ computer }: Record<string, string>) => {
              const was = computerOf(settings?.workdir)
              const said = await workOn(computer === 'this' ? null : computer)
              return { say: said, undo: () => void workOn(was).catch((e: Error) => say(e.message)) }
            },
          } satisfies AppCommand,
          {
            name: 'check-computer',
            title: 'Check a computer',
            description: 'Connect to one of the other computers again to see that mine can reach it and which agents it has.',
            examples: ['is the dev box up', 'check my server', 'can you reach the home server', 'which agents are on the cloud box'],
            params: {
              computer: { about: 'computer', description: 'Which computer (the one in use, if not said)', options: computerList.map((c) => ({ value: c.id, description: c.name })) },
            },
            canUndo: false,
            run: async ({ computer }: Record<string, string>) => {
              const id = computer || computerOf(settings?.workdir) || computerList[0]?.id
              const c = computerList.find((x) => x.id === id)
              if (!c) throw new Error('Which computer?')
              const st = await window.mine.computers.check(c.id)
              if (st.state === 'ok') return { say: `${c.name} is up. ${st.agents.length ? `It has ${st.agents.join(', ')}.` : 'It has no agents yet.'}` }
              if (st.state === 'untrusted') {
                openSettings('computers')
                return { say: `${c.name} is new to this computer. Check its fingerprint in Settings.` }
              }
              throw new Error(`Couldn’t reach ${c.name}: ${st.state === 'error' ? st.message : 'it didn’t answer.'}`)
            },
          } satisfies AppCommand,
          {
            name: 'remove-computer',
            title: 'Remove a computer',
            description: 'Stop working on one of the other computers and take it off mine’s list. Nothing on it changes.',
            examples: ['remove the dev box', 'forget my old server', 'take the home server off the list'],
            params: {
              computer: { about: 'computer', description: 'Which computer', required: true, options: computerList.map((c) => ({ value: c.id, description: c.name })) },
            },
            canUndo: false,
            run: async ({ computer }: Record<string, string>, _said: string, from?: RunFrom) => {
              const c = computerList.find((x) => x.id === computer)
              if (!c) throw new Error('mine doesn’t know that computer.')
              return (await removeComputer(c, from)) ? { say: `Removed ${c.name}.` } : { say: 'Left it as it was.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'keep-going-alone',
      where: ['conversation'],
      title: 'Keep going on your own',
      description:
        'Let the agent working on another computer carry on without asking: anything that needs a yes (running commands, editing files) is allowed, so it doesn’t stall while the laptop is closed. Or turn that off so it asks again. Only the person can turn it on.',
      examples: ['keep going on your own', 'don’t wait for me, just finish it', 'carry on while I’m away', 'ask me again before doing things'],
      params: {
        state: {
          description: 'On or off',
          required: true,
          options: [
            { value: 'on', description: 'Keep going without asking' },
            { value: 'off', description: 'Ask again before doing things' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }: Record<string, string>, _said: string, from?: RunFrom) => {
        const on = state !== 'off'
        const said = await keepGoingAlone(on, from)
        return { say: said, undo: () => void keepGoingAlone(!on).catch((e: Error) => say(e.message)) }
      },
    },
    ...(computerList.length
      ? [
          {
            name: 'add-to-kit',
            title: 'Give a computer one of my tools',
            description:
              'Put one of the person’s connected tools (Jira, Linear, GitHub…) in another computer’s kit, so an agent there reaches it by itself with the laptop shut. Opens a sign-in for that computer. Only the person can do this.',
            examples: ['give the dev box access to Jira', 'let my server use Linear', 'add GitHub to the cloud box’s kit', 'the agent on the dev box needs Notion'],
            params: {
              computer: { about: 'computer', description: 'Which computer', required: true, options: computerList.map((c) => ({ value: c.id, description: c.name })) },
              connection: { about: 'connection',
                description: 'Which tool',
                required: true,
                options: (allConns?.connections ?? []).filter((c) => c.status === 'connected').map((c) => ({ value: c.id, description: c.name })),
              },
              mode: {
                description: 'What a run going on its own may do with it',
                options: [
                  { value: 'read', description: 'Only read' },
                  { value: 'change', description: 'Read and change things' },
                ],
              },
            },
            canUndo: false,
            run: async ({ computer, connection, mode }: Record<string, string>, _said: string, from?: RunFrom) => {
              if (from === 'agent') throw new Error('Only the person can give another computer their tools. Suggest it to them instead.')
              say('Sign in in your browser, for that computer.')
              const r = await window.mine.kits.add(computer, connection, mode === 'change' ? 'change' : 'read')
              if (!r.ok) throw new Error(r.error)
              return { say: `${computerName(computer)} can use ${r.value.name} now, ${r.value.mode === 'change' ? 'reading and changing' : 'only reading'} while you’re away.` }
            },
          } satisfies AppCommand,
          {
            name: 'set-kit-mode',
            title: 'Let a computer change things, or only read',
            description: 'For a tool in another computer’s kit: whether a run going on its own there may change things in that account, or only read. Only the person can allow changes.',
            examples: ['let the dev box update Jira tickets', 'the server can only read Linear', 'don’t let the cloud box change anything in Notion'],
            params: {
              computer: { about: 'computer', description: 'Which computer', required: true, options: computerList.map((c) => ({ value: c.id, description: c.name })) },
              connection: { about: 'connection',
                description: 'Which tool in its kit',
                required: true,
                options: Object.values(kits).flatMap((k) => k.items.map((i) => ({ value: i.connection, description: `${i.name} on ${computerName(k.computer)}` }))),
              },
              mode: {
                description: 'Read only, or read and change',
                required: true,
                options: [
                  { value: 'read', description: 'Only read' },
                  { value: 'change', description: 'Read and change things' },
                ],
              },
            },
            canUndo: false,
            run: async ({ computer, connection, mode }: Record<string, string>, _said: string, from?: RunFrom) => {
              const m: KitMode = mode === 'change' ? 'change' : 'read'
              if (from === 'agent' && m === 'change') throw new Error('Only the person can let another computer change things in their accounts.')
              const r = await window.mine.kits.mode(computer, connection, m)
              if (!r.ok) throw new Error(r.error)
              return { say: m === 'change' ? 'It can change things there now.' : 'It can only read there now.' }
            },
          } satisfies AppCommand,
          {
            name: 'remove-from-kit',
            title: 'Take a tool off a computer',
            description: 'Take one of the person’s tools out of another computer’s kit: its sign-in there is deleted.',
            examples: ['take Jira off the dev box', 'the server doesn’t need Linear any more', 'remove GitHub from the cloud box'],
            params: {
              computer: { about: 'computer', description: 'Which computer', required: true, options: computerList.map((c) => ({ value: c.id, description: c.name })) },
              connection: { about: 'connection',
                description: 'Which tool',
                required: true,
                options: Object.values(kits).flatMap((k) => k.items.map((i) => ({ value: i.connection, description: `${i.name} on ${computerName(k.computer)}` }))),
              },
            },
            canUndo: false,
            run: async ({ computer, connection }: Record<string, string>) => {
              const r = await window.mine.kits.remove(computer, connection)
              if (!r.ok) throw new Error(r.error)
              return { say: `Taken off ${computerName(computer)}. Revoke it in the service’s connected apps too, if you like.` }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'add-computer',
      title: 'Add a computer',
      description:
        'Add another computer for agents to work on, reached over SSH: a machine at home, a friend’s, or a Linux server in the cloud. Opens the form in Settings, where the person types its address.',
      examples: ['add a computer', 'connect to my server over ssh', 'work on a remote machine', 'set up my cloud box'],
      params: {},
      canUndo: false,
      run: () => {
        setAddingComputer(true)
        openSettings('computers')
        return { quiet: true }
      },
    },
    {
      name: 'copy-folder',
      title: 'Copy the folder path',
      description: 'Copy the full path of the working folder, the one shown in the middle of the title bar.',
      examples: ['copy the folder path', 'copy the working directory', 'copy where we’re working'],
      params: {},
      canUndo: false,
      run: async () => {
        return { say: `Copied ${await window.mine.settings.copyWorkdir()}` }
      },
    },
    {
      name: 'go-back',
      title: 'Go back',
      description: 'Go back to the last place the person was in mine: a screen, a screen’s settings, a marketplace tab, Settings or the tools page.',
      examples: ['go back', 'back', 'take me back', 'previous page'],
      params: {},
      canUndo: false,
      run: () => {
        if (!goBack()) throw new Error('There’s nowhere further back.')
        return { quiet: true }
      },
    },
    {
      name: 'go-forward',
      title: 'Go forward',
      description: 'Go forward again, after going back.',
      examples: ['go forward', 'forward', 'next page', 'undo going back'],
      params: {},
      canUndo: false,
      run: () => {
        if (!navRef.current.forward()) throw new Error('There’s nowhere further forward.')
        return { quiet: true }
      },
    },
    {
      name: 'switch-input',
      title: 'Type or talk',
      description: 'Switch between typing and talking to mine.',
      examples: ['let me type', 'switch to the keyboard', 'go back to voice'],
      params: {
        way: {
          description: 'How the person wants to talk to mine',
          options: [
            { value: 'type', description: 'Typing in a text box' },
            { value: 'voice', description: 'Speaking into the microphone' },
          ],
        },
      },
      canUndo: false,
      run: ({ way }) => {
        const s = speechRef.current
        if (way === 'type') {
          if (s?.mic === 'listening' && !settings?.handsFree) void s.cancel()
          typeToMine()
        } else if (!settings?.handsFree && s?.mic !== 'listening') void s?.toggle()
        return { quiet: true }
      },
    },
    {
      name: 'show-spoken-words',
      title: 'Show what I said',
      description:
        'Show or hide the words of everything the person said in the conversation. Spoken messages sit behind a waveform until opened; clicking one opens just that one.',
      examples: ['show what I said', 'show the words of my messages', 'hide my spoken messages', 'collapse what I said'],
      where: ['conversation'],
      params: {
        state: {
          description: 'Show or hide',
          options: [
            { value: 'show', description: 'Show the words of every spoken message' },
            { value: 'hide', description: 'Put every spoken message back behind its waveform' },
          ],
        },
      },
      canUndo: true,
      run: ({ state }) => {
        const was = setAllSaid(state !== 'hide')
        return { quiet: true, undo: () => void setAllSaid(was) }
      },
    },
    {
      name: 'hands-free',
      title: 'Always listening',
      description:
        'Keep the microphone on so mine picks up whatever the person says as soon as they speak, with no Space or mic button. It all stays on this computer. Off goes back to tap to talk.',
      examples: ['always listen to me', 'turn on hands-free', 'stop listening all the time', 'go back to tap to talk'],
      params: {
        state: {
          description: 'On or off',
          options: [
            { value: 'on', description: 'Always listening' },
            { value: 'off', description: 'Tap to talk' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }) => {
        const on = state !== 'off'
        const was = !!settings?.handsFree
        await setAndKeep({ handsFree: on })
        return { say: on ? 'Listening for your voice' : 'Back to tap to talk', undo: () => void setAndKeep({ handsFree: was }) }
      },
    },
    {
      name: 'drop-filler-words',
      title: 'Filler words',
      description: 'Whether mine takes um, uh, erm and hmm out of what the person says before it’s sent. On unless turned off.',
      examples: ['take the ums out', 'remove filler words', 'keep my ums in', 'stop removing filler words'],
      params: {
        state: {
          description: 'On or off',
          options: [
            { value: 'on', description: 'Take filler words out' },
            { value: 'off', description: 'Leave what was said as it is' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }) => {
        const on = state !== 'off'
        const was = settings?.dropFillers !== false
        await setAndKeep({ dropFillers: on })
        return { say: on ? 'I’ll take the ums out' : 'Your words go as they’re said', undo: () => void setAndKeep({ dropFillers: was }) }
      },
    },
    ...(settings?.speechWords?.length
      ? [
          {
            name: 'remove-voice-word',
            title: 'Forget a voice word',
            description:
              'Forget one of the person’s voice words (a word or name they taught mine by saying it, with the ways the speech model wrote it), so it’s no longer put back. Words are taught in Settings, Voice.',
            examples: ['forget the word Inugo', 'remove that voice word', 'stop correcting that name'],
            params: {
              word: {
                description: 'Which word',
                options: settings.speechWords.map((w, i) => ({ value: String(i), description: `“${w.meant}” (${w.heard.length} ways it was heard)` })),
              },
            },
            canUndo: true,
            run: async ({ word }: Record<string, string>) => {
              const was = settings?.speechWords ?? []
              const gone = was[Number(word)]
              if (!gone) throw new Error('There’s no voice word like that.')
              await setAndKeep({ speechWords: was.filter((_, i) => i !== Number(word)) })
              return { say: `Forgot “${gone.meant}”`, undo: () => void setAndKeep({ speechWords: was }) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...speechModelCommands(speechModels.models, speechModels.language),
    {
      name: 'add-clipboard-picture',
      title: 'Add the clipboard picture',
      description:
        'Add the picture on the clipboard (a snip or a copied image) to the person’s next message, so the agent sees it. It shows above the message box until they send. Only the person can do this.',
      examples: ['add it', 'yes add the picture', 'add my screenshot to the message', 'attach what I copied'],
      params: {},
      canUndo: true,
      run: async (_p, _said, from) => {
        if (from === 'agent') throw new Error('Only the person adds what’s on their clipboard to a message.')
        let path = offer?.path
        if (!path) {
          const r = await window.mine.context.takeClipboardImage()
          if (!r.ok) throw new Error(r.error)
          path = r.value.path
        }
        const to = convo.id
        const [added] = await addPaths([path])
        if (!added) throw new Error('That picture isn’t there any more. Copy it again.')
        setOffer(null)
        return { say: 'The picture goes with your next message', undo: () => setFiles((fs) => fs.filter((f) => f.path !== added.path), to) }
      },
    },
    ...(offer
      ? [
          {
            name: 'dismiss-clipboard-picture',
            title: 'Not now',
            description: 'Put away the offer to add the picture just copied to the clipboard. It isn’t offered again.',
            examples: ['not now', 'no thanks', 'don’t add it', 'dismiss the picture'],
            params: {},
            canUndo: false,
            run: () => {
              setOffer(null)
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(files.length
      ? [
          {
            name: 'remove-attachments',
            title: 'Take files off the message',
            description: 'Take a picture, file or folder added to the next message off it again, or all of them if they don’t say which.',
            examples: ['remove the picture', 'take the screenshot off', 'don’t send that file', 'clear the attachments'],
            params: { file: { description: 'Which one (all of them, if not said)', options: files.map((f) => ({ value: f.path, description: f.name })) } },
            canUndo: true,
            run: ({ file }: Record<string, string>) => {
              const was = files
              const to = convo.id
              setFiles((fs) => (file ? fs.filter((f) => f.path !== file) : []))
              return { say: file ? 'Took it off the message' : 'Your message goes without them', undo: () => setFiles(was, to) }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'offer-clipboard-pictures',
      title: 'Offer clipboard pictures',
      description:
        'Whether mine offers a picture as soon as it’s copied to the clipboard (a snip, a copied image), asking to add it to the next message. Each picture is offered once. Off means only pasting adds one.',
      examples: ['stop offering my screenshots', 'turn off clipboard pictures', 'offer pictures I copy', 'ask me when I take a snip'],
      params: {
        state: {
          description: 'On or off',
          options: [
            { value: 'on', description: 'Offer new clipboard pictures' },
            { value: 'off', description: 'Only when pasted' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }, _said, from) => {
        const on = state !== 'off'
        if (on && from === 'agent') throw new Error('Only the person turns on clipboard pictures. Suggest it to them instead.')
        const was = settings?.clipboardImages !== false
        await setAndKeep({ clipboardImages: on })
        if (!on) setOffer(null)
        return {
          say: on ? 'I’ll offer pictures you copy' : 'Pictures you copy stay put. Paste one to add it.',
          undo: () => void setAndKeep({ clipboardImages: was }),
        }
      },
    },
    {
      name: 'show-uploaded-files',
      title: 'Files',
      description: 'Open the Files page: every file and picture from the person’s messages that’s kept in their vault, to open, share with a link, or delete.',
      examples: ['show my uploaded files', 'where are my attachments', 'open the files page', 'what have I uploaded'],
      params: {},
      canUndo: false,
      run: () => {
        showStage({ kind: 'uploads' })
        return { quiet: true }
      },
    },
    {
      name: 'keep-files-in-vault',
      title: 'Keep files in your vault',
      description:
        'Whether the files and pictures on the person’s messages are copied to their own vault, so they still open once they’re gone from this computer. It needs a vault that keeps files. Off leaves the copies already there.',
      examples: ['keep my attachments in my vault', 'stop uploading my files', 'back up the files I attach', 'don’t copy attachments to the vault'],
      params: {
        state: {
          description: 'On or off',
          options: [
            { value: 'on', description: 'Copy each file to the vault' },
            { value: 'off', description: 'Files stay only on this computer' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }, _said, from) => {
        const on = state !== 'off'
        if (on && from === 'agent') throw new Error('Only the person turns on copying files to their vault. Suggest it to them instead.')
        const was = settings?.keepFiles !== false
        const can = on ? (await window.mine.attachments.kept()).can : true
        if (can === false) throw new Error('That needs a vault that keeps files. Set one up in Settings, Secrets.')
        await setKeepFiles(on)
        return { say: on ? 'Files you add are copied to your vault' : 'New files stay only on this computer', undo: () => void setKeepFiles(was) }
      },
    },
    ...(cameras.length
      ? [
          {
            name: 'choose-camera',
            title: 'Choose the camera',
            description: 'Pick which webcam mine uses: for the live video in widgets that show the camera, and for stills agents or @camera take.',
            examples: ['use my other camera', 'switch to the external webcam', 'change the camera', 'use the default camera'],
            params: {
              camera: {
                description: 'Which camera',
                options: [{ value: 'default', description: 'Whatever the system uses by default' }, ...cameras.map((c) => ({ value: c, description: c }))],
              },
            },
            canUndo: true,
            run: async ({ camera }: Record<string, string>) => {
              if (camera !== 'default' && !cameras.includes(camera)) throw new Error('There’s no camera like that.')
              const was = settings?.camera ?? ''
              await setAndKeep({ camera: camera === 'default' ? '' : camera })
              return { say: camera === 'default' ? 'Using the default camera' : `Using ${camera}`, undo: () => void setAndKeep({ camera: was }) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(microphones.length
      ? [
          {
            name: 'choose-microphone',
            title: 'Choose the microphone',
            description: 'Pick which microphone mine uses: for talking to mine, and for widgets that hear the mic (recording video with sound).',
            examples: ['use my other microphone', 'switch to the headset mic', 'change the mic', 'use the default microphone'],
            params: {
              microphone: {
                description: 'Which microphone',
                options: [{ value: 'default', description: 'Whatever the system uses by default' }, ...microphones.map((m) => ({ value: m, description: m }))],
              },
            },
            canUndo: true,
            run: async ({ microphone }: Record<string, string>) => {
              if (microphone !== 'default' && !microphones.includes(microphone)) throw new Error('There’s no microphone like that.')
              const was = settings?.microphone ?? ''
              await setAndKeep({ microphone: microphone === 'default' ? '' : microphone })
              return { say: microphone === 'default' ? 'Using the default microphone' : `Using ${microphone}`, undo: () => void setAndKeep({ microphone: was }) }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'open-settings',
      title: 'Settings',
      description:
        'Open mine’s settings: the agent and working folder, instant commands, voice, light or dark and the theme, connected tools, what agents can do without asking, and the version.',
      examples: ['open settings', 'show my connections in settings', 'where do I change the agent', 'show me the keyboard shortcuts'],
      params: {
        section: {
          description: 'Which part of the settings',
          options: (Object.entries(SETTINGS_SECTIONS) as [SettingsSection, string][]).map(([value, description]) => ({ value, description })),
        },
      },
      canUndo: false,
      run: ({ section }) => {
        openSettings(section && section in SETTINGS_SECTIONS ? (section as SettingsSection) : 'agent')
        return { quiet: true }
      },
    },
    {
      name: 'connect-phone',
      title: 'Connect your phone',
      description:
        'Turn phones on or off. On lets the mine app on the person’s Android phone find this computer on their network and ask to connect, and shows where to look. Off means nothing on the network can reach mine.',
      examples: ['connect my phone', 'pair my phone', 'let my phone find this computer', 'turn phones off'],
      params: {
        state: {
          description: 'On (if not said) or off',
          options: [
            { value: 'on', description: 'Let the phone find this computer' },
            { value: 'off', description: 'Nothing on the network can reach mine' },
          ],
        },
      },
      canUndo: false,
      run: async ({ state }, _said, from) => {
        const on = state !== 'off'
        // it opens mine to the network, so it's the person's say
        if (on && !mobile?.on && from === 'agent') throw new Error('Only the person can turn phones on. Ask them to say “connect my phone”, or to do it in Settings, Phone.')
        if (on !== !!mobile?.on) {
          const r = await window.mine.mobile.turn(on)
          if (!r.ok) throw new Error(r.error)
        }
        if (on) openSettings('phone')
        return { say: on ? 'Open mine on your phone and pick this computer' : 'Phones are off' }
      },
    },
    ...(mobile?.phones.length
      ? [
          {
            name: 'forget-phone',
            title: 'Forget a phone',
            description: 'Disconnect one of the person’s phones and forget it. It has to ask again, and be let in, to come back.',
            examples: ['forget my phone', 'disconnect my old phone', 'remove that phone'],
            params: { phone: { description: 'Which phone', options: mobile.phones.map((p) => ({ value: p.id, description: p.name })) } },
            canUndo: false,
            run: async ({ phone }: Record<string, string>) => {
              const p = mobile.phones.find((x) => x.id === phone) ?? (mobile.phones.length === 1 ? mobile.phones[0] : undefined)
              if (!p) throw new Error('Which phone?')
              const r = await window.mine.mobile.forget(p.id)
              if (!r.ok) throw new Error(r.error)
              return { say: `Forgot ${p.name}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(mobile?.pages.some((p) => !p.error)
      ? [
          {
            name: 'open-phone-page',
            title: 'Open a page on your phone',
            description: 'Show one of the person’s phone pages on their connected phone.',
            examples: ['open the lights page on my phone', 'show that on my phone', 'put my to-dos up on the phone'],
            params: { page: { description: 'Which page', options: mobile.pages.filter((p) => !p.error).map((p) => ({ value: p.name, description: p.title })) } },
            canUndo: false,
            run: async ({ page }: Record<string, string>) => {
              const p = mobile.pages.find((x) => x.name === page)
              if (!p) throw new Error('Which page?')
              const r = await window.mine.mobile.open(p.name)
              if (!r.ok) throw new Error(r.error)
              if (!r.value) throw new Error('No phone is connected. Open mine on your phone first.')
              return { say: `${p.title} is open on your phone` }
            },
          } satisfies AppCommand,
          {
            name: 'delete-phone-page',
            title: 'Delete a phone page',
            description: 'Take one of the person’s pages off their phone for good. Its data stays.',
            examples: ['delete the lights page from my phone', 'remove that phone page'],
            params: { page: { description: 'Which page', options: mobile.pages.map((p) => ({ value: p.name, description: p.title })) } },
            canUndo: false,
            run: async ({ page }: Record<string, string>, _said: string, from?: RunFrom) => {
              const p = mobile.pages.find((x) => x.name === page)
              if (!p) throw new Error('Which page?')
              if (!(await sure({ title: `Delete ${p.title} from your phone?`, body: 'The data it shows stays.', yes: 'Delete' }, from))) return { quiet: true }
              const r = await window.mine.mobile.removePage(p.name)
              if (!r.ok) throw new Error(r.error)
              return { say: `Deleted ${p.title}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(mobile?.reactions.length
      ? [
          {
            name: 'delete-phone-reaction',
            title: 'Delete a reaction',
            description: 'Delete something mine does when an event happens, like a tap on a phone page.',
            examples: ['stop that phone button doing anything', 'delete the lights reaction', 'remove that reaction'],
            params: { reaction: { description: 'Which reaction', options: mobile.reactions.map((r) => ({ value: r.id, description: `${r.title} (when ${r.on} happens)` })) } },
            canUndo: false,
            run: async ({ reaction }: Record<string, string>) => {
              const x = mobile.reactions.find((r) => r.id === reaction)
              if (!x) throw new Error('Which reaction?')
              const r = await window.mine.mobile.removeReaction(x.id)
              if (!r.ok) throw new Error(r.error)
              return { say: `Deleted “${x.title}”` }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'usage-events',
      title: 'Share usage events',
      description:
        'Pause or resume sending mine’s usage events (widgets added, commands run, never what was said) to the analytics tools the person has said yes to. Only the person can resume.',
      examples: ['stop sharing usage', 'pause analytics', 'turn usage events back on', 'stop sending events to PostHog'],
      params: {
        state: {
          description: 'On or off',
          options: [
            { value: 'on', description: 'Send to the places already approved' },
            { value: 'off', description: 'Send nothing anywhere' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }, _said, from) => {
        const pause = state === 'off'
        // sharing is the person's say: an agent can stop it, never start it
        if (!pause && from === 'agent') throw new Error('Only the person can turn usage events back on, in Settings.')
        const was = !!usage?.paused
        await window.mine.events.pause(pause)
        return { say: pause ? 'Usage events are paused' : 'Sharing usage events again', undo: () => void window.mine.events.pause(was) }
      },
    },
    ...((usage?.routes ?? []).some((r) => r.approved)
      ? [
          {
            name: 'stop-usage-route',
            title: 'Stop sending usage events somewhere',
            description: 'Stop sending mine’s usage events to one place the person said yes to. Sharing with it again needs their OK in Settings.',
            examples: ['stop sending events to PostHog', 'stop sharing usage with that project', 'remove the analytics route'],
            params: {
              route: {
                description: 'Where to stop sending',
                options: (usage?.routes ?? []).filter((r) => r.approved).map((r) => ({ value: r.id, description: r.name })),
              },
            },
            canUndo: false,
            run: async ({ route }) => {
              const r = usage?.routes.find((x) => x.id === route)
              if (!r) throw new Error('mine isn’t sending anywhere like that.')
              const a = await window.mine.events.removeRoute(r.id)
              if (!a.ok) throw new Error(a.error)
              return { say: `Stopped sending to ${r.name}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'new-anonymous-id',
      title: 'New anonymous id',
      description: 'Give mine a new anonymous id for usage events, so what it sends from now on can’t be tied to what it sent before.',
      examples: ['reset my analytics id', 'new anonymous id', 'forget my usage id'],
      params: {},
      canUndo: false,
      run: async () => {
        await window.mine.events.newId()
        return { say: 'mine has a new anonymous id' }
      },
    },
    {
      name: 'find-agents',
      title: 'Search for agents again',
      description: 'Look for agent CLIs installed on this computer again, after installing a new one.',
      examples: ['search for agents again', 'I just installed Codex', 'find my agents'],
      params: {},
      canUndo: false,
      run: async () => {
        const list = await window.mine.harness.detect()
        setHarnesses(list)
        const names = list.filter((h) => h.found).map((h) => h.name)
        return { say: names.length ? `Found ${names.join(', ')}` : 'No agents found on this computer.' }
      },
    },
    {
      name: 'check-for-updates',
      title: 'Check for updates',
      description:
        'Look for a newer version of mine in the latest GitHub release. On Windows and Linux it downloads in the background and installs when mine restarts.',
      examples: ['check for updates', 'is there a new version of mine', 'update mine'],
      params: {},
      canUndo: false,
      run: async () => {
        const u = await window.mine.updates.check()
        openSettings('about')
        if (u.state === 'off') return { say: u.reason }
        if (u.state === 'error') return { say: u.message }
        if (u.state === 'current') return { say: 'mine is up to date.' }
        if (u.state === 'available' || u.state === 'downloading' || u.state === 'ready') return { say: `Version ${u.version} is out.` }
        return { quiet: true }
      },
    },
    ...(update?.state === 'ready'
      ? [
          {
            name: 'restart-to-update',
            title: 'Restart and update',
            description: `Restart mine now to install version ${update.version}, which is downloaded and ready.`,
            examples: ['restart and update', 'install the update now', 'update and restart'],
            params: {},
            canUndo: false,
            run: async () => {
              await window.mine.updates.install()
              return { say: 'Restarting to update.' }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'automatic-updates',
      title: 'Update automatically',
      description: 'Turn automatic updates on or off. On, mine looks for a new release every few hours and gets it ready to install when it restarts.',
      examples: ['turn off automatic updates', 'stop checking for updates', 'update mine automatically'],
      params: {
        state: {
          description: 'On or off',
          options: [
            { value: 'on', description: 'Check for and download new versions automatically' },
            { value: 'off', description: 'Only check when asked' },
          ],
        },
      },
      canUndo: true,
      run: async ({ state }) => {
        const was = settings?.autoUpdate !== false
        await setAndKeep({ autoUpdate: state !== 'off' })
        return { say: state === 'off' ? 'Automatic updates are off' : 'mine will update itself', undo: () => void setAndKeep({ autoUpdate: was }) }
      },
    },
    {
      name: 'decisions-settings',
      title: 'Instant commands settings',
      description: 'Open the settings for the decisions model that makes commands instant: provider, API key, model.',
      examples: ['change the decisions provider', 'update my API key', 'open the instant commands settings'],
      params: {},
      canUndo: false,
      run: () => {
        setSetup('edit')
        return { quiet: true }
      },
    },
    {
      name: 'open-explorer',
      title: 'File explorer',
      description: 'Open the full-screen file explorer on the working folder: folders on the left, file contents on the right.',
      examples: ['open the file explorer', 'browse the files', 'show the explorer full screen'],
      params: {},
      canUndo: false,
      run: () => {
        if (!settings) throw new Error('mine isn’t ready yet.')
        openFiles({ root: settings.workdir })
        return { quiet: true }
      },
    },
    {
      name: 'new-file',
      title: 'New file',
      description:
        'Start a new, empty file or note in a tab, ready to type in. It’s saved in the working folder (or the folder showing in the file explorer) once the person saves it. Use for a quick note too.',
      examples: ['new file', 'create a new file', 'take a note', 'start a note called groceries'],
      params: { name: { description: 'What to call it (optional). Without an extension it’s a Markdown note.', text: true } },
      canUndo: false,
      run: async ({ name }) => {
        await newFile(name)
        return { quiet: true }
      },
    },
    {
      name: 'go-to-file',
      title: 'Go to a file',
      description: 'Open the box that goes to a file by typing part of its name, with the files opened lately. When the person says which file, use find-file.',
      examples: ['go to a file', 'open a file', 'quick open', 'show my recent files'],
      params: {},
      canUndo: false,
      run: () => {
        setQuickOpen(true)
        return { quiet: true }
      },
    },
    ...(fileTabs.tabs.length
      ? [
          {
            name: 'switch-file',
            title: 'Switch to an open file',
            description: 'Bring one of the files open in tabs to the front.',
            examples: [`go to the ${fileTabs.tabs[0].name} tab`, 'switch to my note', 'back to the file I had open'],
            params: { file: { description: 'Which open file', required: true, options: fileTabs.tabs.map((t) => ({ value: t.path, description: t.parent ? `${t.name} in ${t.parent}` : t.name })) } },
            canUndo: false,
            run: ({ file }: Record<string, string>) => {
              if (!fileTabs.tabs.some((t) => t.path === file)) throw new Error('That file isn’t open.')
              showFile(file)
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'find-file',
      title: 'Find a file',
      description:
        'Find a file or folder by its name in the working folder: opens the file explorer, shows the search, opens each folder down to it and opens the file. Use whenever the person asks to find, locate or look for a file by name.',
      examples: ['find App.tsx', 'find the file called package json', 'where is the readme', 'look for settings dot ts', 'locate the commands file'],
      params: { name: { description: 'The file’s name, or part of it', text: true } },
      canUndo: false,
      run: async ({ name }, said, from) => {
        if (!settings) throw new Error('mine isn’t ready yet.')
        // in the explorer's folder if it's open, otherwise the working folder
        const root = explorerOpen.current && explorer ? explorer.root : settings.workdir
        openFiles({ root }, true)
        const query = (name || fileQueryFrom(said ?? '')).trim()
        if (!query) return { say: 'Which file? Say “find” and its name.', quiet: true }
        const folder = baseName(root) || where(root)
        if (!hushed()) announce(`Searching for ${query} in ${folder}…`, { ms: 60_000 })
        setSearching(query)
        try {
          const [found, view] = await Promise.all([window.mine.files.find(root, query), explorerReady()])
          if (found.error) throw new Error(found.error)
          const best = found.matches[0]
          if (!best) {
            const none = `Nothing called ${query} in ${folder}`
            if (!hushed()) announce(none, { tone: 'error', ms: 6000 })
            // the bar has said it; an agent hears it back
            return { say: from === 'agent' ? none : undefined, quiet: true }
          }
          if (view) await view.reveal(best.path)
          const inside = best.path.slice(root.replace(/[\\/]+$/, '').length + 1).split(/[\\/]/).slice(0, -1).join('/')
          const others = found.matches.length - 1
          return {
            say: `Found ${best.name} ${inside ? `in ${inside}` : `at the top of ${folder}`}${others ? `, and ${others} more like it` : ''}`,
            quiet: true,
          }
        } finally {
          setSearching(undefined)
        }
      },
    },
    {
      name: 'terminal-here',
      where: ['explorer'],
      title: 'Open a terminal here',
      description: 'Open a terminal tab in the folder showing in the file explorer.',
      examples: ['open a terminal here', 'terminal in this folder', 'open powershell here'],
      params: {},
      canUndo: false,
      run: () => {
        const folder = explorerRef.current?.folder() ?? explorer?.root
        if (!folder) throw new Error('The file explorer isn’t open.')
        terminalRef.current?.open(undefined, folder)
        return { quiet: true }
      },
    },
    {
      name: 'close-explorer',
      where: ['explorer'],
      title: 'Close the file explorer',
      description: 'Go from the files back to the screen. Open files stay in their tabs.',
      examples: ['close the explorer', 'exit full screen', 'hide the files'],
      params: {},
      canUndo: false,
      run: () => {
        hideFiles()
        return { quiet: true }
      },
    },
    {
      name: 'save-file',
      where: ['explorer'],
      title: 'Save the file',
      description: 'Save the file open in the file explorer. A new file needs a name; without one, mine asks for it.',
      examples: ['save the file', 'save this', 'save my changes', 'save this as meeting notes'],
      params: { name: { description: 'For a new file: what to call it. Without an extension it’s a Markdown note.', text: true } },
      canUndo: false,
      run: async ({ name }) => {
        if (!explorerRef.current) throw new Error('The file explorer isn’t open.')
        const r = await explorerRef.current.save(name)
        if (r === 'naming') return { say: 'What should it be called?', quiet: true }
        if (r === 'nothing') throw new Error('There was nothing to save, or it couldn’t be saved.')
        return { say: 'Saved.', quiet: true }
      },
    },
    {
      name: 'close-file',
      where: ['explorer'],
      title: 'Close the file',
      description: 'Close the file tab that’s open in the file explorer.',
      examples: ['close this file', 'close the tab', 'close this tab'],
      params: {},
      canUndo: false,
      run: () => {
        if (!explorerRef.current) throw new Error('The file explorer isn’t open.')
        explorerRef.current.closeTab()
        return { quiet: true }
      },
    },
    {
      name: 'markdown-view',
      where: ['explorer'],
      title: 'Markdown preview or edit',
      description: 'Switch the Markdown file open in the explorer between its rendered preview and editing its text.',
      examples: ['show the preview', 'edit the markdown', 'switch to source', 'show it rendered'],
      params: {
        mode: {
          description: 'Which view',
          options: [
            { value: 'preview', description: 'The rendered preview' },
            { value: 'edit', description: 'The text, to edit' },
          ],
        },
      },
      canUndo: false,
      run: ({ mode }) => {
        if (!explorerRef.current) throw new Error('The file explorer isn’t open.')
        if (!explorerRef.current.setMarkdownMode(mode === 'edit' ? 'edit' : 'preview')) throw new Error('The open file isn’t Markdown.')
        return { quiet: true }
      },
    },
    {
      name: 'show-conversation',
      title: 'Conversation size',
      description:
        'Change how the conversation shows: full screen, as a panel down the right side beside the screen of widgets, or tucked away as a button in the corner.',
      examples: ['minimise the chat', 'open the chat panel', 'make the conversation full screen', 'hide the conversation', 'put the chat in the sidebar'],
      params: {
        size: {
          description: 'How the conversation shows',
          options: [
            { value: 'full', description: 'Full screen, covering the screen of widgets' },
            { value: 'panel', description: 'A panel down the right side, with the screen beside it' },
            { value: 'button', description: 'Just a button in the corner, out of the way' },
          ],
        },
      },
      canUndo: false,
      run: ({ size }) => {
        if (size !== 'full' && size !== 'panel' && size !== 'button') throw new Error('Size is full, panel or button.')
        setChat(size)
        return { quiet: true }
      },
    },
    ...(screens.length
      ? [
          {
            name: 'open-screen',
            title: 'Open a channel or workspace',
            description:
              'Go to one of the person’s channels (also called screens), or to one of their workspaces, at the channel they were last in there. Asked for the channel they’re already in, it shows its board of widgets.',
            examples: [`open ${screens[0].name.toLowerCase()}`, 'go to my work workspace', 'switch workspace', 'open the releases channel'],
            params: {
              screen: {
                about: 'screen',
                description: 'Which channel or workspace',
                required: true,
                options: [
                  ...screenOptions,
                  ...spaces.filter((w) => w.group).map((w) => ({ value: w.id, description: `The workspace ${w.name}` })),
                  ...extras.map(({ c, s }) => ({ value: c.id, description: `#${c.name}, on ${nameIn(s)}` })),
                ],
              },
            },
            canUndo: false,
            run: ({ screen }: Record<string, string>) => {
              const c = extras.find((x) => x.c.id === screen)?.c
              if (c) openChannel(c)
              else if (spaces.some((w) => w.group && w.id === screen)) openSpace(screen)
              else if (screens.some((x) => x.id === screen)) switchScreen(screen)
              else throw new Error('There’s no channel or workspace like that.')
              return { quiet: true }
            },
          } satisfies AppCommand,
          {
            name: 'rename-screen',
            title: 'Rename a channel',
            description: 'Give a channel (a screen) a new name.',
            examples: ['rename this channel to Work', 'call this channel Mornings'],
            params: {
              name: { description: 'The new name', text: true, required: true },
              screen: { about: 'screen', description: 'Which channel (the one showing, if not said)', options: screenOptions },
            },
            canUndo: true,
            run: ({ name, screen }: Record<string, string>) => {
              const s = screens.find((x) => x.id === screen) ?? targetScreen()
              if (!s) throw new Error('There’s no screen to rename.')
              if (!name?.trim()) throw new Error('Say what to call it.')
              const was = s.name
              screensApi.rename(s.id, name)
              return { say: `Renamed ${was} to ${name.trim()}`, undo: () => screensApi.rename(s.id, was) }
            },
          } satisfies AppCommand,
          {
            name: 'screen-settings',
            title: 'Channel settings',
            description: 'Open one channel’s settings: its name, its connections, and the working folder and theme mine switches to when it opens.',
            examples: ['open this channel’s settings', 'channel settings', 'set up the work screen', 'change this screen’s defaults'],
            params: { screen: { about: 'screen', description: 'Which channel (the one showing, if not said)', options: screenOptions } },
            canUndo: false,
            run: ({ screen }: Record<string, string>) => {
              const s = screens.find((x) => x.id === screen) ?? targetScreen()
              if (!s) throw new Error('There’s no channel like that.')
              openScreenSettings(s.id)
              return { quiet: true }
            },
          } satisfies AppCommand,
          {
            name: 'set-screen-folder',
            where: ['screen', 'screen-settings'],
            title: 'Set a channel’s folder',
            description: 'Choose the working folder mine switches to whenever a channel (a screen) opens, or clear it so it keeps whatever folder mine is in.',
            examples: ['work in this folder whenever I open this screen', 'pick a folder for the work screen', 'this screen doesn’t need a folder', 'set the screen’s working directory'],
            params: {
              folder: {
                description: 'Which folder',
                required: true,
                options: [
                  { value: 'current', description: 'The folder mine is working in now' },
                  { value: 'choose', description: 'Pick one with the folder picker' },
                  { value: 'none', description: 'None: opening the screen keeps whatever folder mine is in' },
                ],
              },
              screen: { about: 'screen', description: 'Which channel (the one showing, if not said)', options: screenOptions },
            },
            canUndo: true,
            run: async ({ folder, screen }: Record<string, string>) => {
              const s = screens.find((x) => x.id === screen) ?? targetScreen()
              if (!s) throw new Error('There’s no channel like that.')
              const undo = () => screensApi.setDefaults(s.id, { folder: s.folder ?? null })
              if (folder === 'none') return (await setScreenFolder(s, null), { say: `${s.name} keeps whatever folder mine is in`, undo })
              const to = folder === 'choose' ? await chooseScreenFolder(s) : settings?.workdir
              if (!to) return { say: 'Left it as it was.', quiet: true }
              if (folder !== 'choose') await setScreenFolder(s, to)
              return { say: `${s.name} works in ${to}`, undo }
            },
          } satisfies AppCommand,
          {
            name: 'set-screen-theme',
            where: ['screen', 'screen-settings'],
            title: 'Set a channel’s theme',
            description: 'Choose the theme mine switches to whenever a channel (a screen) opens, or none so it keeps the current theme.',
            examples: ['use harbour on this screen', 'give the work screen its own theme', 'this screen doesn’t need a theme', 'set the screen’s theme'],
            params: {
              theme: {
                description: 'Which theme',
                required: true,
                options: [
                  { value: 'none', description: 'None: opening the screen keeps the current theme' },
                  ...themes.filter((t) => !t.error).map((t) => ({ value: t.id, description: t.name })),
                ],
              },
              screen: { about: 'screen', description: 'Which channel (the one showing, if not said)', options: screenOptions },
            },
            canUndo: true,
            run: async ({ theme, screen }: Record<string, string>) => {
              const s = screens.find((x) => x.id === screen) ?? targetScreen()
              if (!s) throw new Error('There’s no channel like that.')
              const t = themes.find((x) => x.id === theme && !x.error)
              if (theme !== 'none' && !t) throw new Error('There’s no theme like that.')
              await setScreenTheme(s, t?.id ?? null)
              return { say: t ? `${s.name} uses ${t.name}` : `${s.name} keeps the current theme`, undo: () => screensApi.setDefaults(s.id, { theme: s.theme ?? null }) }
            },
          } satisfies AppCommand,
          ...(convoElsewhere
            ? [
                {
                  name: 'move-conversation-here',
                  where: ['screen'],
                  title: 'Move this conversation to this channel',
                  description: `Make the open conversation, which belongs to ${convoElsewhere.name}, work on the screen in view instead: from its next message its agent uses this screen's connections, and what it makes goes here. Only the person can move a conversation.`,
                  examples: ['move this conversation here', 'use this screen for this conversation', 'make this conversation work on this screen', 'switch the chat to this screen'],
                  params: {},
                  canUndo: true,
                  run: (_p: Record<string, string>, _said: string, from?: RunFrom) => {
                    if (from === 'agent') throw new Error('Only the person can move a conversation to another screen. Suggest it to them instead.')
                    const back = convoElsewhere
                    return { say: moveConvoHere(), undo: () => convo.moveTo(back.id, back.name) }
                  },
                } satisfies AppCommand,
              ]
            : []),
          {
            name: 'duplicate-screen',
            title: 'Duplicate a channel',
            description:
              'Make a copy of a channel (a screen) beside it, with the same widgets in the same places, the same connections, folder, theme and icon, and open it. Widgets that keep their own state (a note) start fresh on the copy.',
            examples: ['duplicate this channel', 'make a copy of the work channel', 'clone this screen', 'copy this screen'],
            params: { screen: { about: 'screen', description: 'Which channel (the one showing, if not said)', options: screenOptions } },
            canUndo: true,
            run: ({ screen }: Record<string, string>) => {
              const s = screens.find((x) => x.id === screen) ?? targetScreen()
              if (!s) throw new Error('There’s no channel like that.')
              const { copy, undo } = duplicateScreen(s.id)
              return { say: `Made ${copy.name}`, undo }
            },
          } satisfies AppCommand,
          {
            name: 'delete-screen',
            title: 'Delete a channel',
            description: 'Delete one of the person’s channels (screens), with its board, after they say yes to it. Data and past conversations stay.',
            examples: ['delete this channel', 'get rid of the bugs channel', 'remove that screen'],
            params: {
              screen: { about: 'screen', description: 'Which channel (the one that’s open, if not said)', options: [...screenOptions, ...extras.map(({ c, s }) => ({ value: c.id, description: `#${c.name}, on ${nameIn(s)}` }))] },
            },
            canUndo: true,
            run: async ({ screen }: Record<string, string>, _said: string, from?: RunFrom) => {
              const c = extras.find((x) => x.c.id === (screen ?? spot?.channel?.id))?.c
              if (c) {
                const r = await deleteChannel(c.id, from)
                return r ? { say: `Deleted #${c.name}`, undo: r.undo } : kept(`#${c.name}`, from)
              }
              const id = screen ?? here ?? ''
              const r = await deleteScreen(id, from)
              if (!r) return kept(screens.find((x) => x.id === id)?.name ?? 'the channel', from)
              return { say: `Deleted #${r.s.name}`, undo: r.undo }
            },
          } satisfies AppCommand,
          {
            name: 'delete-workspace',
            title: 'Delete a workspace',
            description: 'Delete a whole workspace: every channel in it, their boards, and the agents only in it, after the person says yes to it. Data and past conversations stay.',
            examples: ['delete this workspace', 'get rid of the whole Work workspace', 'remove that workspace and everything in it'],
            params: { workspace: { description: 'Which workspace', required: true, options: spaces.map((w) => ({ value: w.id, description: w.name })) } },
            canUndo: true,
            run: async ({ workspace }: Record<string, string>, _said: string, from?: RunFrom) => {
              const r = await deleteSpace(workspace, from)
              return r ? { say: `Deleted ${r.w.name}`, undo: r.undo } : kept(spaces.find((w) => w.id === workspace)?.name ?? 'the workspace', from)
            },
          } satisfies AppCommand,
          {
            name: 'share-screen',
            where: ['screen', 'screen-settings'],
            title: 'Share a screen',
            description:
              'Show what would go up to the person’s share for one screen (its widgets, the collections they show with document counts, and their files), so they can share a frozen copy of it at a link. Nothing goes up until the person clicks Share. Only the person can share a screen.',
            examples: ['share this screen', 'send the work screen to my share', 'make a link to this screen', 'update the shared copy of this screen'],
            params: { screen: { about: 'screen', description: 'Which channel (the one showing, if not said)', options: screenOptions } },
            canUndo: false,
            run: async ({ screen }: Record<string, string>, _said: string, from?: RunFrom) => {
              if (from === 'agent') throw new Error('Only the person can share a screen. Suggest it to them instead.')
              const s = screens.find((x) => x.id === screen) ?? targetScreen()
              if (!s) throw new Error('There’s no channel like that.')
              return (await shareScreen(s.id)) ? { quiet: true } : { say: 'Pair a share first, in Settings.' }
            },
          } satisfies AppCommand,
          ...sharedCommands(),
        ]
      : []),
    {
      name: 'new-screen',
      title: 'New workspace',
      description: 'Make a new workspace: a place for one part of the person’s work, with channels and agents of its own. It starts with one channel, and they go to it. Without a name, it opens the form to fill in.',
      examples: ['make a new workspace', 'create a workspace called Work', 'start a new workspace', 'I need a workspace for my music'],
      params: { name: { description: 'What to call it (optional)', text: true } },
      canUndo: false,
      run: ({ name }: Record<string, string>, _said: string, from?: RunFrom) => {
        if (!name?.trim()) {
          if (from === 'agent') throw new Error('Say what to call it.')
          newWorkspace()
          return { quiet: true }
        }
        return { say: `Made ${makeWorkspace(name).name}`, quiet: true }
      },
    },
    {
      name: 'new-screen-group',
      title: 'New group of channels',
      description: 'Make a named group of channels (screens). Inside a workspace it’s a section of its sidebar; at the top level it’s a workspace itself. It can start with a channel in it.',
      examples: ['make a group called Clients', 'group these channels', 'new section in this workspace', 'put this channel in a new group'],
      params: {
        name: { description: 'What to call it', text: true },
        screen: { about: 'screen', description: 'A channel to put in it (optional)', options: [{ value: 'this', description: 'The channel showing now' }, ...screenOptions] },
        inside: { description: 'The workspace or group to make it in (optional; the top level if not said)', options: menuGroups.map(({ group }) => ({ value: group.id, description: group.name })) },
      },
      canUndo: true,
      run: ({ name, screen, inside }: Record<string, string>) => {
        const before = screensApi.menu
        const g = screensApi.newGroup(name ?? '', menuGroups.some((x) => x.group.id === inside) ? inside : null)
        const s = screen === 'this' ? targetScreen() : screens.find((x) => x.id === screen)
        if (s) screensApi.moveInMenu(s.id, { target: g.id, where: 'into' })
        return { say: s ? `Made ${g.name} with ${s.name} in it` : `Made ${g.name}`, undo: () => screensApi.setMenu(before) }
      },
    },
    ...(menuGroups.length
      ? [
          {
            name: 'move-to-group',
            title: 'Move a channel to another workspace',
            description: 'Move a channel (a screen), or a whole group of them, into another workspace or group, or out to the top level as a workspace of its own. Its conversation, board and connections go with it.',
            examples: ['move this channel to the Work workspace', 'put the journal channel in Personal', 'make this channel its own workspace', 'put the clients group inside Work'],
            params: {
              item: {
                description: 'What to move',
                required: true,
                options: [
                  { value: 'this', description: 'The channel showing now' },
                  ...screens.map((s) => ({ value: s.id, description: `The channel ${nameIn(s)}` })),
                  ...menuGroups.map(({ group }) => ({ value: group.id, description: `The group ${group.name}` })),
                ],
              },
              group: {
                description: 'Where it goes',
                required: true,
                options: [{ value: 'top', description: 'The top level, in no group' }, ...menuGroups.map(({ group }) => ({ value: group.id, description: group.name }))],
              },
            },
            canUndo: true,
            run: ({ item, group }: Record<string, string>) => {
              const id = item === 'this' ? targetScreen()?.id : item
              const what = screens.find((s) => s.id === id)?.name ?? menuGroups.find((x) => x.group.id === id)?.group.name
              if (!id || !what) throw new Error('There’s nothing like that in the menu.')
              const to = menuGroups.find((x) => x.group.id === group)?.group
              if (group !== 'top' && !to) throw new Error('There’s no group like that.')
              const before = screensApi.menu
              const drop = to ? ({ target: to.id, where: 'into' } as const) : ({ target: null, where: 'end' } as const)
              if (!canDrop(before, id, drop)) throw new Error(to ? `${what} can’t go in ${to.name}.` : `${what} can’t move there.`)
              screensApi.moveInMenu(id, drop)
              return { say: to ? `Moved ${what} into ${to.name}` : `Moved ${what} to the top`, undo: () => screensApi.setMenu(before) }
            },
          } satisfies AppCommand,
          {
            name: 'rename-screen-group',
            title: 'Rename a workspace',
            description: 'Give a workspace, or a group of channels inside one, a new name.',
            examples: ['rename the Work workspace to Clients', 'call this workspace Personal', 'rename the group'],
            params: {
              group: { about: 'group', description: 'Which group', required: true, options: menuGroups.map(({ group }) => ({ value: group.id, description: group.name })) },
              name: { description: 'The new name', text: true, required: true },
            },
            canUndo: true,
            run: ({ group, name }: Record<string, string>) => {
              const g = menuGroups.find((x) => x.group.id === group)?.group
              if (!g) throw new Error('There’s no group like that.')
              if (!name?.trim()) throw new Error('Say what to call it.')
              screensApi.setGroup(g.id, { name })
              return { say: `Renamed ${g.name} to ${name.trim()}`, undo: () => screensApi.setGroup(g.id, { name: g.name }) }
            },
          } satisfies AppCommand,
          {
            name: 'ungroup-screens',
            title: 'Ungroup',
            description: 'Take a group away and leave its channels where it was. Ungrouping a whole workspace makes each of its channels a workspace of its own.',
            examples: ['ungroup Work', 'remove the Personal group but keep its channels', 'split this workspace up'],
            params: { group: { about: 'group', description: 'Which group', required: true, options: menuGroups.map(({ group }) => ({ value: group.id, description: group.name })) } },
            canUndo: true,
            run: ({ group }: Record<string, string>) => {
              const g = menuGroups.find((x) => x.group.id === group)?.group
              if (!g) throw new Error('There’s no group like that.')
              return { say: `Ungrouped ${g.name}`, undo: screensApi.removeGroup(g.id) }
            },
          } satisfies AppCommand,
          {
            name: 'open-screen-group',
            title: 'Open or close a group',
            description: 'Show or hide the channels in one of the groups, in the sidebar and the list of all workspaces.',
            examples: ['collapse the Work group', 'expand Personal', 'close all the groups'],
            params: {
              group: { about: 'group', description: 'Which group', required: true, options: [{ value: 'all', description: 'Every group' }, ...menuGroups.map(({ group }) => ({ value: group.id, description: group.name }))] },
              open: { description: 'Open or closed', required: true, options: [{ value: 'open', description: 'Show what’s in it' }, { value: 'closed', description: 'Fold it away' }] },
            },
            canUndo: false,
            run: ({ group, open }: Record<string, string>) => {
              const list = group === 'all' ? menuGroups.map((x) => x.group) : menuGroups.filter((x) => x.group.id === group).map((x) => x.group)
              if (!list.length) throw new Error('There’s no group like that.')
              for (const g of list) screensApi.setGroup(g.id, { open: open !== 'closed' })
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(screens.length > 1 || menuGroups.length
      ? [
          {
            name: 'reorder-screens',
            title: 'Move a channel or workspace up or down',
            description: 'Move a channel, a group or a workspace up or down among its neighbours, or to the top or bottom of them.',
            examples: ['move this channel up', 'put the Work workspace at the top', 'move journal to the bottom', 'move this channel down one'],
            params: {
              item: {
                description: 'What to move',
                required: true,
                options: [
                  { value: 'this', description: 'The channel showing now' },
                  ...screens.map((s) => ({ value: s.id, description: `The channel ${nameIn(s)}` })),
                  ...menuGroups.map(({ group }) => ({ value: group.id, description: `The group ${group.name}` })),
                ],
              },
              way: {
                description: 'Which way',
                required: true,
                options: [
                  { value: 'up', description: 'Up one' },
                  { value: 'down', description: 'Down one' },
                  { value: 'top', description: 'To the top' },
                  { value: 'bottom', description: 'To the bottom' },
                ],
              },
            },
            canUndo: true,
            run: ({ item, way }: Record<string, string>) => {
              const id = item === 'this' ? targetScreen()?.id : item
              if (!id || (way !== 'up' && way !== 'down' && way !== 'top' && way !== 'bottom')) throw new Error('Say what to move, and up, down, top or bottom.')
              const what = screens.find((s) => s.id === id)?.name ?? menuGroups.find((x) => x.group.id === id)?.group.name
              if (!what) throw new Error('There’s nothing like that in the menu.')
              const before = screensApi.menu
              screensApi.shiftInMenu(id, way)
              return { say: `Moved ${what} ${way === 'top' || way === 'bottom' ? `to the ${way}` : way}`, undo: () => screensApi.setMenu(before) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(screens.length || menuGroups.length
      ? [
          {
            name: 'set-menu-icon',
            title: 'Change a channel’s or workspace’s icon',
            description: 'Choose the icon a channel, a group or a workspace wears, or go back to the plain one.',
            examples: ['give this channel a rocket icon', 'use a briefcase for the Work workspace', 'change the icon', 'put a calendar icon on my planning channel'],
            params: {
              item: {
                description: 'Which channel, group or workspace',
                options: [
                  { value: 'this', description: 'The channel showing now' },
                  ...screens.map((s) => ({ value: s.id, description: `The channel ${nameIn(s)}` })),
                  ...menuGroups.map(({ group }) => ({ value: group.id, description: `The group ${group.name}` })),
                ],
              },
              icon: {
                description: 'Which icon',
                required: true,
                options: [{ value: 'plain', description: 'The plain one: a screen or a folder' }, ...MENU_ICONS.map((k) => ({ value: k, description: ICON_NAMES[k] }))],
              },
            },
            canUndo: true,
            run: ({ item, icon }: Record<string, string>) => {
              const to = icon === 'plain' ? null : isMenuIcon(icon) ? icon : undefined
              if (to === undefined) throw new Error('There’s no icon like that.')
              const g = menuGroups.find((x) => x.group.id === item)?.group
              if (g) {
                screensApi.setGroup(g.id, { icon: to })
                return { say: `${g.name} wears ${to ? ICON_NAMES[to] : 'the plain icon'}`, undo: () => screensApi.setGroup(g.id, { icon: g.icon ?? null }) }
              }
              const s = screens.find((x) => x.id === item) ?? targetScreen()
              if (!s) throw new Error('There’s no workspace like that.')
              screensApi.setIcon(s.id, to)
              return { say: `${s.name} wears ${to ? ICON_NAMES[to] : 'the plain icon'}`, undo: () => screensApi.setIcon(s.id, s.icon ?? null) }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'screen-dock',
      where: ['screen'],
      title: 'Show or hide the dock',
      description: 'Show or tuck away the glass dock along the bottom of a screen, with its actions: add widgets, reload them, sync, and settings.',
      examples: ['hide the dock', 'show the dock', 'bring back the bottom bar', 'tuck the toolbar away'],
      params: { show: { description: 'Show or hide it', required: true, options: [{ value: 'show', description: 'Show it' }, { value: 'hide', description: 'Tuck it away' }] } },
      canUndo: false,
      run: ({ show }: Record<string, string>) => {
        setDockHidden(show === 'hide')
        return { quiet: true }
      },
    },
    ...(currentScreen?.items.length
      ? [
          {
            name: 'reload-widgets',
            where: ['screen'],
            title: 'Reload the widgets',
            description: 'Reload every widget on the screen showing, as if it had just opened.',
            examples: ['refresh the widgets', 'reload this screen', 'refresh my screen', 'reload everything'],
            params: {},
            canUndo: false,
            run: () => {
              setReloadAll((n) => n + 1)
              return { say: 'Reloaded the widgets' }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(themes.some((t) => !t.error)
      ? [
          {
            name: 'apply-theme',
            title: 'Use a theme',
            description: 'Change mine’s whole look to one of the themes in the marketplace: mine’s own or the person’s.',
            examples: [`switch to the ${themes.find((t) => t.source === 'native' && t.name !== 'Bloom')?.name ?? 'Bloom'} theme`, 'use my brand theme', 'change the theme', 'go back to bloom'],
            params: {
              theme: { about: 'theme',
                description: 'Which theme',
                options: themes.filter((t) => !t.error).map((t) => ({ value: t.id, description: `${t.name}: ${t.description.split(/(?<=\.)\s/)[0]}` })),
              },
            },
            canUndo: true,
            run: async ({ theme }: Record<string, string>) => {
              const t = themes.find((x) => x.id === theme)
              if (!t) throw new Error('There’s no theme like that.')
              const err = await window.mine.themes.apply(t.id)
              if (err) throw new Error(err)
              return { say: `Now using ${t.name}`, undo: () => void window.mine.theme.undo() }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'save-theme',
      title: 'Keep this look',
      description: 'Save the look mine has now as one of the person’s themes in the marketplace, to come back to later.',
      examples: ['save this theme', 'keep this look', 'add this theme to my themes'],
      params: { name: { description: 'What to call it (optional)', text: true } },
      canUndo: false,
      run: async ({ name }) => {
        const r = await window.mine.themes.saveCurrent(name)
        if (r.error) throw new Error(r.error)
        return { say: 'Saved to your themes' }
      },
    },
    ...(yourThemes.length
      ? [
          {
            name: 'remove-theme',
            title: 'Remove one of my themes',
            description: 'Delete one of the person’s own themes from the marketplace, after they say yes to it. It doesn’t change the look on screen.',
            examples: ['remove that theme', 'delete my old theme', 'get rid of that theme'],
            params: { theme: { about: 'theme', description: 'Which of their themes', options: yourThemes.map((t) => ({ value: t.id, description: t.name })) } },
            canUndo: false,
            run: async ({ theme }: Record<string, string>, _said: string, from?: RunFrom) => {
              const t = yourThemes.find((x) => x.id === theme)
              if (!t) throw new Error('That isn’t one of your themes.')
              if (!(await deleteTheme(t, from))) return kept(t.name, from)
              return { say: `Deleted ${t.name}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(yourWidgets.length
      ? [
          {
            name: 'remove-widget',
            title: 'Delete one of my widgets',
            description: 'Delete one of the person’s own widgets, after they say yes to it. It comes off every screen it’s on; the data it kept stays.',
            examples: ['delete that widget', 'remove my reading widget', 'get rid of that widget', 'uninstall a widget'],
            params: { widget: { about: 'widget', description: 'Which of their widgets', options: yourWidgets.map((w) => ({ value: w.id, description: w.title })) } },
            canUndo: false,
            run: async ({ widget }: Record<string, string>, _said: string, from?: RunFrom) => {
              const w = yourWidgets.find((x) => x.id === widget)
              if (!w) throw new Error('That isn’t one of your widgets.')
              if (!(await deleteWidget(w, from))) return kept(w.title, from)
              return { say: `Deleted ${w.title}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'set-up-screen',
      title: 'Set up a screen around my day',
      description:
        'Open a blank screen where the person tells mine what they do day to day and which tools they use, so mine can work out what to connect and which widgets to add.',
      examples: ['help me set up my screen', 'set mine up for my work', 'what should I connect', 'start setting up'],
      params: {},
      canUndo: false,
      run: () => {
        const blank = screens.find((s) => !s.items.length) ?? screensApi.create()
        openScreen(blank.id)
        setTimeout(() => startRef.current?.focus(), 350)
        return { quiet: true }
      },
    },
    {
      name: 'show-connections',
      title: 'My tools',
      description:
        'Show the checklist of the tools the person is connecting to mine: what’s connected, the steps left for each, and syncs waiting for their OK.',
      examples: ['show my connections', 'what do I still need to connect', 'show the setup checklist', 'my tools'],
      params: {},
      canUndo: false,
      run: () => {
        revealSetupRef.current(true)
        if (!conns?.connections.length) {
          setMarketKind('connections')
          showStage({ kind: 'market' })
        }
        return { quiet: true }
      },
    },
    ...(conns?.services.length
      ? [
          {
            name: 'connect-tool',
            title: 'Connect a tool',
            description:
              'Put one of the tools the person uses (Jira, GitHub, Google Calendar, Slack...) on their connection checklist and show them the steps. The person signs in or pastes any token themselves.',
            examples: ['connect Jira', 'I want to connect my Google Calendar', 'add GitHub', 'hook up Linear'],
            params: {
              service: { description: 'Which tool', options: conns.services.map((s) => ({ value: s.id, description: `${s.name}: ${s.what}` })) },
            },
            canUndo: true,
            run: async ({ service }: Record<string, string>) => {
              const s = conns.services.find((x) => x.id === service)
              if (!s) throw new Error('mine doesn’t know that tool yet. Ask your agent to connect it.')
              const existed = conns.connections.some((c) => c.service === s.id)
              const r = await window.mine.connections.add(s.id, undefined, here)
              if (!r.ok) throw new Error(r.error)
              revealSetupRef.current(true)
              return existed
                ? { say: `${s.name} is already on your list` }
                : { say: `Added ${s.name} to your checklist`, undo: () => void window.mine.connections.remove(r.value) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(conns?.connections.some((c) => c.way.auth === 'oauth' && c.status !== 'connected')
      ? [
          {
            name: 'sign-in-to-tool',
            title: 'Sign in to a tool',
            description: 'Start signing in to one of the person’s tools on that tool’s own page in the browser, for the ones on their checklist that connect by signing in.',
            examples: ['sign in to Linear', 'log in to Jira', 'connect my Notion account'],
            params: {
              connection: { about: 'connection',
                description: 'Which tool',
                options: conns.connections.filter((c) => c.way.auth === 'oauth' && c.status !== 'connected').map((c) => ({ value: c.id, description: c.name })),
              },
            },
            canUndo: false,
            run: ({ connection }: Record<string, string>) => {
              const c = conns.connections.find((x) => x.id === connection)
              if (!c) throw new Error('That isn’t on your list.')
              void window.mine.connections.signIn(c.id)
              revealSetupRef.current(true)
              return { say: `Opening ${c.name} in your browser` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(conns?.connections.length
      ? [
          {
            name: 'disconnect-tool',
            title: 'Disconnect a tool',
            description:
              'Take one of the person’s tools off the screen in use, after they say yes to it. If another screen uses it, it stays connected there. If not, mine forgets its sign-in or token, stops its syncs, and takes what it synced out of their widgets.',
            examples: ['disconnect Jira', 'remove the GitHub connection', 'take Slack off this screen', 'forget my calendar'],
            params: { connection: { about: 'connection', description: 'Which tool', options: conns.connections.map((c) => ({ value: c.id, description: c.account ? `${c.name} (${c.account})` : c.name })) } },
            canUndo: false,
            run: async ({ connection }: Record<string, string>, _said: string, from?: RunFrom) => {
              const c = conns.connections.find((x) => x.id === connection)
              if (!c) throw new Error('That isn’t connected here.')
              const stays = c.screens.length > 1
              if (!(await takeToolOff(c, scope, from === 'agent' ? AGENT_WAIT : undefined))) return kept(c.name, from)
              return { say: stays ? `Took ${c.name} off ${scope.names[here ?? ''] ?? 'this screen'}` : `Disconnected ${c.name}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(here && elsewhere.length
      ? [
          {
            name: 'use-connection-here',
            where: ['screen', 'screen-settings'],
            title: 'Use a connection on this screen',
            description:
              'Use one of the person’s connections from another screen on the screen in use as well, signed in as the same account, so its data shows here too. For a different account, connect the tool again instead.',
            examples: ['use my Jira from the other screen here', 'add the Acme GitHub to this screen', 'share Slack with this screen'],
            params: {
              connection: { about: 'connection',
                description: 'Which connection',
                options: elsewhere.map((c) => ({ value: c.id, description: `${c.name}${c.account ? ` (${c.account})` : ''}, ${whereItIs(c, everywhere).toLowerCase()}` })),
              },
            },
            canUndo: true,
            run: async ({ connection }: Record<string, string>) => {
              const c = elsewhere.find((x) => x.id === connection)
              if (!c || !here) throw new Error('There’s no connection like that on another screen.')
              const r = await window.mine.connections.attach(c.id, here)
              if (!r.ok) throw new Error(r.error)
              return { say: `${c.name} is on ${scope.names[here] ?? 'this screen'} now`, undo: () => void window.mine.connections.detach(c.id, here) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(conns?.sources.some((s) => s.approved)
      ? [
          {
            name: 'sync-now',
            title: 'Sync my tools now',
            description: 'Fetch fresh data now from the person’s connected tools (all of them, or one) instead of waiting for the next sync.',
            examples: ['sync now', 'refresh my Jira issues', 'update my calendar'],
            params: {
              connection: { about: 'connection',
                description: 'Which tool',
                options: [
                  { value: 'all', description: 'All of them' },
                  ...conns.connections.filter((c) => c.status === 'connected').map((c) => ({ value: c.id, description: c.name })),
                ],
              },
            },
            canUndo: false,
            run: async ({ connection }: Record<string, string>) => {
              const r = await window.mine.connections.sync(connection && connection !== 'all' ? connection : undefined)
              if (!r.ok) throw new Error(r.error)
              return { say: r.value ? `Synced ${r.value} ${r.value === 1 ? 'source' : 'sources'}` : 'Nothing to sync yet' }
            },
          } satisfies AppCommand,
          {
            name: 'stop-syncing',
            title: 'Stop a sync',
            description:
              'Stop one of the syncs that pulls data from a connected tool, after the person says yes to it, and take what it brought in out of the widgets. The tool stays connected.',
            examples: ['stop syncing my GitHub issues', 'turn off the calendar sync', 'stop pulling Jira issues'],
            params: { source: { about: 'source', description: 'Which sync', options: conns.sources.map((s) => ({ value: s.id, description: s.title })) } },
            canUndo: false,
            run: async ({ source }: Record<string, string>, _said: string, from?: RunFrom) => {
              const s = conns.sources.find((x) => x.id === source)
              if (!s) throw new Error('There’s no sync like that.')
              const owner = conns.connections.find((x) => x.id === s.connection)?.name ?? 'The tool'
              if (!(await sure(stopSyncAsk(s, owner), from))) return kept(s.title, from)
              const r = await window.mine.connections.removeSource(s.id)
              if (!r.ok) throw new Error(r.error)
              return { say: `Stopped ${s.title}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'new-collection',
      title: 'New collection',
      description:
        'Make a new collection: a set of the person’s screens, widgets, themes and connections that exports as one file and imports on another computer. Then show it.',
      examples: ['make a new collection', 'start a collection called work', 'new collection', 'create a collection'],
      params: { name: { description: 'What to call it (optional)', text: true } },
      canUndo: false,
      run: async ({ name }) => {
        const c = await newCollection(name)
        openCollections()
        return { say: `Made ${c.name}` }
      },
    },
    {
      name: 'import-collection',
      title: 'Import a collection',
      description:
        'Bring in a collection from a file the person picks: its screens, widgets, themes and connections. Widgets and syncs from it wait for their OK, and connections need them to sign in.',
      examples: ['import a collection', 'open a collection file', 'bring in my setup from a file', 'load a collection'],
      params: {},
      canUndo: false,
      run: async () => {
        const r = await importCollection()
        if (!r) return { say: 'Nothing imported', quiet: true }
        return { say: `Imported ${r.collection.name}` }
      },
    },
    {
      name: 'export-all',
      title: 'Export all',
      description:
        'Save everything in mine to one zip where the person picks: every screen and group, their widgets, commands and themes, connections and their syncs, collections, data and conversations. Tokens and secret fields stay out. Use it for a backup or to move to another computer.',
      examples: ['export everything', 'back up mine', 'export all my screens and data to a zip', 'make a backup'],
      params: {},
      canUndo: false,
      run: async () => {
        const said = await exportAll()
        return said ? { say: said.split('\n')[0] } : { say: 'Nothing saved', quiet: true }
      },
    },
    {
      name: 'import-all',
      title: 'Import a backup',
      description:
        'Bring in a zip made with Export all, from a file the person picks. What isn’t here already is added; widgets, commands and syncs from it wait for their Approve, and connections need signing in to again.',
      examples: ['import my backup', 'restore mine from a zip', 'bring in everything from my export', 'import all'],
      params: {},
      canUndo: false,
      run: async () => {
        const said = await importAll()
        return said ? { say: said.split('\n').slice(0, 3).join(' ') } : { say: 'Nothing imported', quiet: true }
      },
    },
    {
      name: 'import-collection-link',
      title: 'Import a collection from a link',
      description:
        'Bring in a collection someone published as a mine.json file, from its web address or just their site (example.com looks for example.com/mine.json). Widgets and syncs from it wait for the person’s OK, and connections need them to sign in.',
      examples: ['import example.com/mine.json', 'import the collection from example.com', 'bring in the team setup from this link', 'load my setup from my website'],
      params: { url: { description: 'The web address of the mine.json file, or the site that has one', text: true, required: true } },
      canUndo: false,
      run: async ({ url }: Record<string, string>, _said: string, from?: RunFrom) => {
        const r = await importLink(url, from)
        if (!r) return { say: 'Nothing imported', quiet: true }
        return { say: `Imported ${r.collection.name} from ${r.from}` }
      },
    },
    ...(collections.length
      ? ((): AppCommand[] => {
          const which: CommandParam = { about: 'collection', description: 'Which collection', options: collections.map((c) => ({ value: c.id, description: c.name })) }
          const inside = collections.flatMap((c) => itemsOf(c, things)).filter((t, i, all) => all.findIndex((x) => x.kind === t.kind && x.id === t.id) === i)
          return [
            {
              name: 'export-collection',
              title: 'Export a collection',
              description:
                'Save one of the person’s collections as a mine.json file, wherever they pick, to import on another computer, share with a team or publish on their website. It shows them what goes in it first. No tokens or typed-in values go in it.',
              examples: ['export my work collection', 'save this collection to a file', 'export the collection', 'make a mine.json for my website'],
              params: { collection: which },
              canUndo: false,
              run: async ({ collection }: Record<string, string>, _said: string, from?: RunFrom) => {
                const c = collectionOf(collection)
                const path = await exportCollection(c, from)
                return path ? { say: `Saved ${c.name} to ${path}` } : { say: 'Nothing saved', quiet: true }
              },
            } satisfies AppCommand,
            {
              name: 'rename-collection',
              title: 'Rename a collection',
              description: 'Give one of the person’s collections a new name.',
              examples: ['rename the collection to Work', 'call my collection Mornings'],
              params: { collection: which, name: { description: 'The new name', text: true, required: true } },
              canUndo: true,
              run: async ({ collection, name }: Record<string, string>) => {
                const c = collectionOf(collection)
                if (!name?.trim()) throw new Error('Say what to call it.')
                const r = await window.mine.collections.rename(c.id, name)
                if (!r.ok) throw new Error(r.error)
                return { say: `Renamed ${c.name} to ${name.trim()}`, undo: () => void window.mine.collections.rename(c.id, c.name) }
              },
            } satisfies AppCommand,
            {
              name: 'add-to-collection',
              title: 'Add to a collection',
              description: 'Put one of the person’s screens, widgets, themes or connections in a collection, so it goes with it when it’s exported.',
              examples: ['add this screen to my work collection', 'put the jira connection in the collection', 'add my theme to the collection'],
              params: {
                collection: which,
                thing: { description: 'What to add', options: things.map((t) => ({ value: `${t.kind}:${t.id}`, description: `${t.name} (${t.kind})` })) },
              },
              canUndo: true,
              run: async ({ collection, thing }: Record<string, string>) => {
                const c = collectionOf(collection)
                const t = thingOf(thing)
                const r = await window.mine.collections.add(c.id, [{ kind: t.kind, id: t.id }])
                if (!r.ok) throw new Error(r.error)
                return { say: `Added ${t.name} to ${c.name}`, undo: () => void window.mine.collections.drop(c.id, { kind: t.kind, id: t.id }) }
              },
            } satisfies AppCommand,
            ...(inside.length
              ? [
                  {
                    name: 'remove-from-collection',
                    title: 'Take something out of a collection',
                    description: 'Take a screen, widget, theme or connection out of one of the person’s collections. The thing itself stays.',
                    examples: ['take the theme out of the collection', 'remove this screen from my work collection'],
                    params: {
                      collection: which,
                      thing: { description: 'What to take out', options: inside.map((t) => ({ value: `${t.kind}:${t.id}`, description: `${t.name} (${t.kind})` })) },
                    },
                    canUndo: true,
                    run: async ({ collection, thing }: Record<string, string>) => {
                      const c = collectionOf(collection)
                      const t = thingOf(thing)
                      const r = await window.mine.collections.drop(c.id, { kind: t.kind, id: t.id })
                      if (!r.ok) throw new Error(r.error)
                      return { say: `Took ${t.name} out of ${c.name}`, undo: () => void window.mine.collections.add(c.id, [{ kind: t.kind, id: t.id }]) }
                    },
                  } satisfies AppCommand,
                ]
              : []),
            {
              name: 'delete-collection',
              title: 'Delete a collection',
              description:
                'Delete one of the person’s collections, after they say yes to it. They choose whether everything in it (screens, their widgets, themes, connections) is deleted too, or stays.',
              examples: ['delete my work collection', 'delete the collection and everything in it', 'get rid of that collection'],
              params: {
                collection: which,
                contents: {
                  description: 'What happens to what’s in it (the person confirms)',
                  options: [
                    { value: 'keep', description: 'It stays; only the collection goes' },
                    { value: 'everything', description: 'Delete everything in it too' },
                  ],
                },
              },
              canUndo: false,
              run: async ({ collection, contents }: Record<string, string>, _said: string, from?: RunFrom) => {
                const c = collectionOf(collection)
                const r = await deleteCollection(c, from, contents === 'everything')
                if (!r) return kept(c.name, from)
                return { say: r.all ? `Deleted ${c.name} and everything in it` : `Deleted ${c.name}` }
              },
            } satisfies AppCommand,
          ]
        })()
      : []),
    {
      name: 'open-marketplace',
      title: 'Widget marketplace',
      description:
        'Show the marketplace: widgets (mine’s own and the person’s, running on sample data to try before adding to a screen), themes (whole looks for mine), or connections (tools like Jira or Google Calendar to connect).',
      examples: ['show the widget marketplace', 'browse widgets', 'show me the themes', 'what tools can I connect'],
      params: {
        what: {
          description: 'Widgets, themes or connections',
          options: [
            { value: 'widgets', description: 'Widgets: cards to put on a screen' },
            { value: 'themes', description: 'Themes: whole looks for mine, colours and fonts' },
            { value: 'connections', description: 'Connections: the tools the person uses, to join to mine' },
            { value: 'collections', description: 'Collections: the person’s sets of screens, widgets, themes and connections, to export and import' },
          ],
        },
        show: {
          description: 'Which widgets',
          options: [
            { value: 'all', description: 'All of them' },
            { value: 'native', description: 'The ones that come with mine' },
            { value: 'yours', description: 'The person’s own, made by their agent' },
          ],
        },
      },
      canUndo: false,
      run: ({ show, what }) => {
        setMarket(show === 'native' || show === 'yours' ? show : 'all')
        setMarketKind(what === 'themes' || what === 'connections' || what === 'collections' ? what : 'widgets')
        showStage({ kind: 'market' })
        return { quiet: true }
      },
    },
    ...(widgets.some((w) => w.source === 'yours' && (w.error || widgetErrors[w.id]))
      ? [
          {
            name: 'fix-widget',
            title: 'Fix a broken widget',
            description: 'Hand a widget that’s showing an error to the agent, with the error, so it can work out what’s wrong and fix it.',
            examples: ['fix that widget', 'the widget’s broken, sort it out', 'get the agent to fix the error', 'why is that widget erroring'],
            params: {
              widget: { about: 'widget',
                description: 'Which widget',
                options: widgets
                  .filter((w) => w.source === 'yours' && (w.error || widgetErrors[w.id]))
                  .map((w) => ({ value: w.id, description: `${w.title}: ${(widgetErrors[w.id] ?? w.error ?? '').slice(0, 120)}` })),
              },
            },
            canUndo: false,
            run: ({ widget }: Record<string, string>) => {
              if (!fixWidget(widget)) throw new Error('That widget isn’t showing an error any more.')
              return { say: 'Asked the agent to fix it.', quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(currentScreen?.items.length
      ? [
          {
            name: 'select-widget',
            where: ['screen'],
            title: 'Select a widget',
            description:
              'Select one of the widgets on the screen in view, or let go of the selected one. The agent is told which widget is selected, with its data and where that comes from, so the person can ask about "this" or have it changed.',
            examples: ['select the pull requests widget', 'I want to ask about the calendar', 'focus on this chart', 'deselect the widget'],
            params: {
              widget: { about: 'placed',
                description: 'Which widget on this screen, or none',
                options: [
                  ...currentScreen.items.map((i) => ({ value: i.id, description: widgetById(i.widget)?.title ?? i.widget })),
                  { value: 'none', description: 'None: let go of the selected widget' },
                ],
              },
            },
            canUndo: false,
            run: ({ widget }: Record<string, string>) => {
              if (widget === 'none') {
                unpick()
                return { say: 'Nothing selected' }
              }
              const it = currentScreen.items.find((i) => i.id === widget)
              if (!it) throw new Error('That widget isn’t on this screen.')
              setPicked({ screen: currentScreen.id, item: it.id })
              return { say: `Selected ${widgetById(it.widget)?.title ?? it.widget}` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(widgets.some((w) => w.approved && !w.error)
      ? [
          {
            name: 'add-widget',
            title: 'Add a widget to a screen',
            description: 'Put a widget on the screen that’s showing (or the last one used), at the first free spot, and show it.',
            examples: ['add the clock to this screen', 'put my to-dos on the screen', 'pin the habits widget here'],
            params: {
              widget: { about: 'widget',
                description: 'Which widget',
                options: widgets
                  .filter((w) => w.approved && !w.error)
                  .map((w) => ({ value: w.id, description: `${w.title}: ${w.description.split(/(?<=\.)\s/)[0]}` })),
              },
            },
            canUndo: true,
            run: ({ widget }: Record<string, string>) => {
              const { screen, item, widget: w } = addToScreen(widget)
              openScreen(screen.id)
              return { say: `Added ${w.title} to ${screen.name}`, undo: () => void screensApi.removeItem(screen.id, item.id) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(widgets.some((w) => w.approved && !w.error)
      ? [
          {
            name: 'hide-widget-in-chat',
            where: ['conversation'],
            title: 'Hide or show a widget in the conversation',
            description: 'Fold a widget shown in the conversation down to its name, or open it out again. It stays on any screen it’s on.',
            examples: ['hide that widget', 'collapse the clock in the chat', 'show the to-dos widget again', 'fold away the weather card'],
            params: {
              widget: { about: 'widget',
                description: 'Which widget',
                options: widgets
                  .filter((w) => w.approved && !w.error)
                  .map((w) => ({ value: w.id, description: `${w.title}${chatHidden.has(w.id) ? ' (hidden)' : ''}` })),
              },
              show: { description: 'Hide it or show it', options: [{ value: 'hide', description: 'Hide it' }, { value: 'show', description: 'Show it again' }] },
            },
            canUndo: true,
            run: ({ widget, show }: Record<string, string>) => {
              const w = widgetById(widget)
              if (!w) throw new Error('There’s no widget like that.')
              const hide = show !== 'show'
              hideInChat(w.id, hide)
              return { say: `${hide ? 'Hid' : 'Showed'} ${w.title}`, quiet: true, undo: () => hideInChat(w.id, !hide) }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(currentScreen?.items.length
      ? (() => {
          const s = currentScreen
          const items = s.items.map((i) => ({ value: i.id, description: `${widgetById(i.widget)?.title ?? i.widget} (${whereIs(i, s.items)})` }))
          return [
            {
              name: 'remove-from-screen',
              where: ['screen'],
              title: 'Take a widget off the screen',
              description: `Take a widget off the ${s.name} screen, after the person says yes to it. Its data stays.`,
              examples: ['take the clock off', 'remove the notes from this screen', 'get rid of that widget'],
              params: { item: { about: 'placed', description: 'Which widget on the screen', options: items } } as AppCommand['params'],
              canUndo: true,
              run: async ({ item }: Record<string, string>, _said: string, from?: RunFrom) => {
                const it = s.items.find((i) => i.id === item)
                if (!it) throw new Error('That widget isn’t on this screen.')
                const r = await takeOff(s.id, item, from)
                if (!r) return kept(widgetById(it.widget)?.title ?? 'the widget', from)
                return { say: `Took ${r.title} off ${s.name}`, undo: r.undo }
              },
            } satisfies AppCommand,
            {
              name: 'arrange-widget',
              where: ['screen'],
              title: 'Move or resize a widget',
              description: `Make a widget on the ${s.name} screen bigger or smaller, or move it to an edge. Others slide out of the way.`,
              examples: ['make the clock bigger', 'move the notes to the right', 'make the to-dos taller', 'put the timer at the top'],
              params: {
                item: { about: 'placed', description: 'Which widget on the screen', options: items },
                how: { description: 'What to do with it', options: Object.entries(ARRANGE).map(([value, description]) => ({ value, description })) },
              } as AppCommand['params'],
              canUndo: true,
              run: ({ item, how }: Record<string, string>) => {
                const it = s.items.find((i) => i.id === item)
                if (!it) throw new Error('That widget isn’t on this screen.')
                if (!(how in ARRANGE)) throw new Error('Say bigger, smaller, wider, narrower, taller, shorter, or an edge.')
                const way = how as keyof typeof ARRANGE
                const min = widgetById(it.widget)?.minSize ?? { w: 1, h: 1 }
                const before = s.items
                screensApi.setItems(s.id, settle(before.map((i) => (i.id === it.id ? arranged(it, way, min, before) : i)), it.id))
                return { say: `${ARRANGE[way]}: ${widgetById(it.widget)?.title ?? 'done'}`, undo: () => screensApi.setItems(s.id, before) }
              },
            } satisfies AppCommand,
          ]
        })()
      : []),
    {
      name: 'allowed-actions',
      title: 'What agents can do without asking',
      description: 'List what the person has always allowed agents to do without asking (commands, edits, sites), by folder.',
      examples: ['what have I always allowed', 'show allowed commands', 'what can the agent do without asking'],
      params: {},
      canUndo: false,
      run: async () => {
        const rules = await window.mine.permissions.rules()
        if (!rules.length) return { say: 'Nothing yet. Agents ask before anything beyond reading files.' }
        return {
          say: `${rules.length} always allowed`,
          view: { type: 'list', items: rules.map((r) => ({ label: describeRule(r).replace(/`/g, ''), value: r.folder })) },
        }
      },
    },
    {
      name: 'show-approvals',
      title: 'Show what’s waiting on you',
      description:
        'Open the approvals tray in the title bar: everything agents and jobs are waiting on the person to OK, grouped by job and conversation, with the screen each job was started from. Only opens it; the person approves by clicking.',
      examples: ['what needs my approval', 'show the approvals', 'what is the job waiting on', 'open the approvals tray'],
      params: {},
      canUndo: false,
      run: async () => {
        if (!asks.length) return { say: 'Nothing is waiting on you.' }
        setTrayOpen(true)
        return { say: `${asks.length} waiting on you.` }
      },
    },
    {
      name: 'standing-approvals',
      title: 'Standing approvals',
      description: 'List the changes in connected accounts (Jira, GitHub…) the person OKed once so agents don’t ask each time, and what they let through. Opens them in Settings.',
      examples: ['what changes can agents make without asking', 'show my standing approvals', 'what did the job attach without asking'],
      params: {},
      canUndo: false,
      run: async () => {
        const g = await window.mine.grants.list()
        openSettings('approvals')
        if (!g.grants.length) return { say: 'None. Every change in your connected accounts asks you first.' }
        return {
          say: `${g.grants.length} standing ${g.grants.length === 1 ? 'approval' : 'approvals'}`,
          view: {
            type: 'list',
            items: g.grants.map((x) => ({ label: grantLabel(x), value: x.job ? `job “${x.jobTitle ?? x.job}”${x.live ? '' : ' (ended)'}` : `used ${x.uses}×` })),
          },
        }
      },
    },
    ...(grants?.grants.length
      ? [
          {
            name: 'revoke-standing-approval',
            title: 'Revoke a standing approval',
            description: 'Stop letting agents make a kind of change in a connected account without asking. The next such call asks the person again.',
            examples: ['revoke the Jira attachments approval', 'make agents ask before attaching files', 'revoke all standing approvals'],
            params: {
              which: {
                description: 'Which standing approval',
                options: [
                  ...grants.grants.map((x) => ({ value: x.id, description: `${grantLabel(x)}${x.job ? ` (job “${x.jobTitle ?? x.job}”)` : ''}` })),
                  { value: 'all', description: 'Every standing approval' },
                ],
              },
            },
            canUndo: false,
            run: async ({ which }: Record<string, string>) => {
              const left = await window.mine.grants.revoke(which === 'all' ? undefined : which)
              return { say: which === 'all' ? 'Agents will ask before every change again.' : `Revoked. ${left.grants.length} left.` }
            },
          } satisfies AppCommand,
        ]
      : []),
    ...(allowingAll
      ? [
          {
            name: 'stop-allowing-all',
            title: 'Make agents ask again',
            description: 'Turn off “allow all” for this folder, so agents ask before running commands, editing files or fetching pages. Anything always allowed on its own stays.',
            examples: ['stop allowing everything', 'make the agent ask first', 'turn off allow all'],
            params: {},
            canUndo: false,
            run: async () => {
              await stopAllowingAll()
              return { quiet: true }
            },
          } satisfies AppCommand,
        ]
      : []),
    {
      name: 'forget-allowed',
      title: 'Forget what’s always allowed',
      description: 'Forget what the person always allowed agents to do, after they say yes to it, so agents ask again. In the current folder, or everywhere.',
      examples: ['forget what I always allowed', 'make the agent ask again', 'reset permissions'],
      params: {
        where: {
          description: 'Where to forget it',
          options: [
            { value: 'here', description: 'Only in the folder agents are working in now' },
            { value: 'everywhere', description: 'In every folder' },
          ],
        },
      },
      canUndo: false,
      run: async ({ where }, _said, from) => {
        const left = await forgetAllowed(where === 'everywhere' ? undefined : settings?.workdir, from)
        if (!left) return kept('what you’ve allowed', from)
        return { say: where === 'everywhere' ? 'Agents will ask again for everything.' : `Agents will ask again in this folder. ${left.length} kept elsewhere.` }
      },
    },
    {
      name: 'list-commands',
      title: 'What mine can do',
      description: 'List everything mine can do instantly: its own commands, the person’s commands and widgets.',
      examples: ['what can you do', 'what commands are there', 'show me the commands'],
      params: {},
      canUndo: false,
      run: () => {
        const all = [...(commands?.app ?? []), ...(commands?.commands ?? [])]
        const items: CommandListItem[] = [
          ...all.map((c) => ({
            name: c.name,
            title: c.title,
            description: c.description,
            examples: c.examples,
            area: areaOf(c.name, c.title),
            kind: 'command' as const,
            added: c.source === 'yours',
          })),
          ...widgets
            .filter((w) => w.approved)
            .map((w) => ({
              name: w.id,
              title: w.title,
              description: w.description,
              examples: w.examples,
              area: WIDGET_AREA,
              kind: 'widget' as const,
              added: w.source === 'yours',
            })),
        ]
        const added = items.filter((i) => i.added).length
        return { say: `${items.length} things, instantly${added ? `, ${added} of them added` : ''}`, view: { type: 'commands', items } }
      },
    },
  ]
  // what the parts showing add, after mine's own; a name already taken keeps the first
  const taken = new Set(appCommands.map((c) => c.name))
  const added = Object.values(shelf).flat().filter((c) => !taken.has(c.name) && (taken.add(c.name), true))
  const appCommand = useAppCommands([...appCommands, ...added])

  // ---- routing: everything said or typed ---------------------------------------

  /** Run a command the decisions model picked. False means the agent should have it. */
  const runPicked = async (r: Extract<RouteResult, { kind: 'command' }>, said: string, via: 'voice' | 'text') => {
    const meta = `${r.provider} · ${r.ms} ms${r.steps && r.steps > 1 ? ` in ${r.steps} steps` : ''} · ${Math.round(r.confidence * 100)}% sure`
    await runShown(r.name, r.params, said, via, meta, 'instant')
    return true
  }

  /**
   * Several things said at once, run in the order said. The words show once,
   * above the first part that shows anything. One that fails stops the rest.
   */
  const runMany = async (r: Extract<RouteResult, { kind: 'many' }>, said: string, via: 'voice' | 'text') => {
    const meta = (i: number) =>
      `${r.provider} · ${r.ms} ms${r.steps && r.steps > 1 ? ` in ${r.steps} steps` : ''} · ${Math.round(r.confidence * 100)}% sure · ${i + 1} of ${r.parts.length}`
    let shown = false
    for (const [i, part] of r.parts.entries()) {
      if (part.kind === 'widget') {
        convo.addLocal(said, via, { text: part.title, meta: meta(i), view: { type: 'widget', name: part.name } }, shown)
        shown = true
        continue
      }
      const out = await runShown(part.name, part.params, said, via, meta(i), 'instant', shown)
      shown ||= out.shown
      if (!out.ok) break
      // let what it changed (a new conversation, a screen) settle before the next
      await new Promise((go) => requestAnimationFrame(go))
    }
  }

  /** Run a command now and show how it went in the conversation, with its Undo. */
  const runShown = async (
    name: string,
    params: Record<string, string>,
    said: string,
    via: 'voice' | 'text',
    meta: string,
    by: 'instant' | 'person',
    again?: boolean,
  ): Promise<{ ok: boolean; shown: boolean }> => {
    const app = appCommand(name)
    if (app) {
      const t0 = performance.now()
      try {
        const out = await app.run(params, said)
        window.mine.events.emit('command.run', { command: app.name, by, ok: true, ms: Math.round(performance.now() - t0) })
        if (out.quiet) {
          if (out.say) say(out.say)
          return { ok: true, shown: false }
        }
        convo.addLocal(said, via, { text: out.say ?? app.title, meta, undo: out.undo, view: out.view }, again)
        return { ok: true, shown: true }
      } catch (err) {
        window.mine.events.emit('command.run', { command: app.name, by, ok: false, ms: Math.round(performance.now() - t0) })
        convo.addLocal(said, via, { text: app.title, meta, error: (err as Error).message }, again)
        return { ok: false, shown: true }
      }
    }
    const info = commands?.commands.find((c) => c.name === name)
    const res = await window.mine.commands.run(name, params, said)
    if (!res.ok) {
      convo.addLocal(said, via, { text: info?.title ?? name, meta, error: res.error }, again)
      return { ok: false, shown: true }
    }
    convo.addLocal(
      said,
      via,
      {
        text: res.say ?? info?.title ?? name,
        meta: `${meta} · ran in ${res.ms} ms`,
        view: res.view,
        command: res.canUndo ? { name, undoState: res.undoState } : undefined,
      },
      again,
    )
    return { ok: true, shown: true }
  }

  /**
   * A row clicked in the commands list. One that needs nothing runs straight
   * away; one that needs choices goes the way saying it would, so the decisions
   * model fills them in or asks. A widget shows in the conversation.
   */
  const performRef = useRef((_kind: 'command' | 'widget', _name: string) => {})
  performRef.current = (kind, name) => {
    if (kind === 'widget') {
      const w = widgetById(name)
      if (!w) return say('That widget isn’t here any more.')
      convo.addLocal(w.title, 'text', { text: w.title, meta: 'clicked', view: { type: 'widget', name: w.id } })
      return
    }
    const info = appCommand(name) ?? commands?.commands.find((c) => c.name === name)
    if (!info) return say('That command isn’t here any more.')
    const needs = Object.values(info.params).some((p) => !p.text || p.required)
    if (needs) return void routeRef.current(info.examples[0] ?? info.title, 'text')
    void runShown(name, {}, info.title, 'text', 'clicked', 'person')
  }

  // ---- signing the agent back in, when its login runs out ----------------------
  const [signIn, setSignIn] = useState<SignInState>({ state: 'idle' })
  /** The reply that failed for want of a login, to ask again once signed in. */
  const [signInRetry, setSignInRetry] = useState<string | null>(null)
  useEffect(() => {
    void window.mine.agent.signInState().then(setSignIn)
    return window.mine.agent.onSignIn(setSignIn)
  }, [])
  const startSignIn = async (retry?: string) => {
    if (!harness || !canSignIn(harness.id)) throw new Error(`mine can’t sign ${harness?.name ?? 'this agent'} in. Sign in from a terminal.`)
    if (convo.remote) throw new Error(`This conversation runs on another computer. Sign in there: run claude auth login in its terminal.`)
    setSignInRetry(retry ?? null)
    if (chatRef.current === 'button') setChat('panel')
    const r = await window.mine.agent.signIn(harness.id)
    if (!r.ok) throw new Error(r.error)
    return `Signing in to ${harness.name}: finish in your browser.`
  }
  const signInCard =
    signIn.state !== 'idle' && harness
      ? (compact: boolean) => (
          <SignInCard
            state={signIn}
            agent={found.find((h) => h.id === signIn.harness)?.name ?? harness.name}
            compact={compact}
            onAgain={() => void startSignIn(signInRetry ?? undefined).catch((e: Error) => say(e.message))}
            onRetry={
              signInRetry
                ? () => {
                    void window.mine.agent.cancelSignIn()
                    convo.retry(signInRetry)
                    setSignInRetry(null)
                  }
                : undefined
            }
            onClose={() => {
              void window.mine.agent.cancelSignIn()
              setSignInRetry(null)
            }}
          />
        )
      : null
  /** From a reply that failed because the login ran out: sign in, then offer to ask again. */
  const signInFrom = (turnId: string) => void startSignIn(turnId).catch((e: Error) => say(e.message))
  /** Slash commands mine answers itself: the agent's own only work in its terminal. */
  const OUR_SLASH: Record<string, () => void> = {
    login: () => void startSignIn().then(say, (e: Error) => say(e.message)),
    clear: () => (convo.reset(), say('Started a new conversation.')),
  }

  // Everything said or typed goes through the fast intent layer first.
  // "Stop" is caught on the spot; commands and widgets run instantly through the
  // decisions model; everything else goes to the agent (or waits its turn).
  const callsAgent = (text: string) => /(?:^|[\s(])@mine\b/i.test(text) || calledIn(text, agentsHere).length > 0
  const route = async (raw: string, via: 'voice' | 'text') => {
    const text = raw.trim()
    const added = draftsRef.current[draftFor.current]?.files ?? []
    if (!text && !added.length) return
    const quoting = isQuoting(text)
    // a message with files or a quote on it is for the agent, whatever it says
    if ((added.length || quoting) && !text.startsWith('/')) {
      setFiles([])
      setOffer(null)
      window.mine.events.emit('message.sent', { via, to: 'agent' })
      if (convo.running) say('Got it. That’s next.')
      return void convo.send(text, via, added)
    }
    if (convo.running) {
      const intent = stopIntent(text, convo.runningTools)
      if (intent.kind === 'all') {
        convo.stop()
        return say('Stopping everything.')
      }
      if (intent.kind === 'tool') {
        const ok = await convo.stopTool(intent.id)
        return say(ok ? 'Stopped that command. The agent keeps going.' : 'That one already finished.')
      }
    }
    // a slash command is for the agent as typed, except the few that only work in its own terminal
    if (text.startsWith('/')) {
      const name = text.slice(1).split(/\s/)[0].toLowerCase()
      const ours = OUR_SLASH[name]
      if (ours) return void ours()
      window.mine.events.emit('message.sent', { via, to: 'agent' })
      if (convo.running) say('Got it. That’s next.')
      return void convo.send(text, via)
    }
    // a message that @mentions context, a file or one of their agents is for the agent
    if (decisionsOn && settings && harness && !findMentions(text).length && !pointsAtFile(text) && !callsAgent(text)) {
      const r = await window.mine.decisions.route(text, {
        workdir: settings.workdir,
        appearance: settings.theme,
        harness: settings.harness,
        harnesses: found.map((h) => ({ id: h.id, name: h.name })),
        running: convo.running,
        here: placesNow(),
      })
      if (r.kind === 'agent' && r.error) warnDecisions(r.error)
      else decisionsWarned.current = false
      if (r.kind === 'command' && (await runPicked(r, text, via))) return void window.mine.events.emit('message.sent', { via, to: 'instant' })
      if (r.kind === 'many') {
        window.mine.events.emit('message.sent', { via, to: 'instant' })
        return void (await runMany(r, text, via))
      }
      if (r.kind === 'widget') {
        window.mine.events.emit('message.sent', { via, to: 'instant' })
        convo.addLocal(text, via, {
          text: r.title,
          meta: `${r.provider} · ${r.ms} ms · ${Math.round(r.confidence * 100)}% sure`,
          view: { type: 'widget', name: r.name },
        })
        return
      }
    }
    if (convo.running) say('Got it. That’s next.')
    window.mine.events.emit('message.sent', { via, to: 'agent' })
    void convo.send(text, via)
  }
  const routeRef = useRef(route)
  routeRef.current = route
  toAgentRef.current = (text) => {
    if (convo.running) say('Got it. That’s next.')
    window.mine.events.emit('message.sent', { via: 'text', to: 'agent' })
    void convo.send(text, 'text')
  }
  const onSpoken = (text: string) => {
    // always listening, it hears itself reading: that's not the person. "Stop" is, and so is anything it didn't say
    if (settings?.handsFree) {
      if (reading !== null && /^\W*(stop|quiet|be quiet|shush|enough|that’?'?s enough)\b/i.test(text)) return void stopReading()
      if (isEcho(text)) return
    }
    stopReading()
    // the person's fixes for misheard words, and the ums out, before anything sees it
    const tidy = tidySpeech(text, { words: settings?.speechWords, dropFillers: settings?.dropFillers })
    // tapped to talk with something already typed: it's one message, as it read in the box
    const typed = tidy && !settings?.handsFree ? (draftsRef.current[draftFor.current]?.text.trim() ?? '') : ''
    if (typed) {
      setDraft('')
      return void route(`${typed} ${tidy}`, 'voice')
    }
    // the message shows these edits happening as it lands
    rememberEdits(tidy, tidy ? speechEdits(text, tidy) : null)
    if (tidy) void route(tidy, 'voice')
  }
  const speech = useSpeech(voiceRef, onSpoken, !!settings?.handsFree, settings?.microphone ?? '')
  speechRef.current = speech
  // tapping to talk: mine stops talking
  useEffect(() => {
    if (speech.mic === 'listening') stopReading()
  }, [speech.mic])

  // typing "/" lists the agent's slash commands, and mine's own few
  const slashOurs = useMemo<Slash[]>(
    () => [
      ...(harness && canSignIn(harness.id) ? [{ name: 'login', about: `Sign in to ${harness.name} again`, mine: true }] : []),
      { name: 'clear', about: 'Start a new conversation', mine: true },
    ],
    [harness?.id],
  )
  const people: Slash[] = [MINE_AGENT, ...agentsHere].map((a) => ({ name: a.handle, about: [a.name.toLowerCase() === a.handle ? '' : a.name, a.role].filter(Boolean).join(': ') || 'Agent' }))
  const slashMenu = useSlashMenu({ people, draft, setDraft, agentCommands: convo.commands, ours: slashOurs, run: (t) => void route(t, 'text'), folder: convo.workdir ?? settings?.workdir })
  const meter = <ContextMeter context={convo.context} compacting={convo.compacting} />

  // commands and agents asking the window to do things
  useEffect(() => {
    const a = window.mine.commands.onEffect((e) => {
      if (e.type === 'new-conversation') convo.reset()
      else if (e.type === 'stop-agent') convo.stop()
      else if (e.type === 'send-to-agent' && e.text.trim()) void convo.send(e.text, 'text')
    })
    const b = window.mine.widgets.onShow(({ name, props, run }) => convo.showView({ type: 'widget', name, props }, run))
    // a job notification clicked: show the jobs where the person is
    const c = window.mine.jobs.onOpen(() => convo.showView({ type: 'widget', name: 'jobs.native' }))
    return () => (a(), b(), c())
  }, [convo.reset, convo.stop, convo.send, convo.showView])

  // an agent's new widget: onto the screen straight away, once the list has it
  const toPlace = useRef<string[]>([])
  const placeRef = useRef(() => {})
  placeRef.current = () => {
    toPlace.current = toPlace.current.filter((name) => {
      if (!widgetById(name)) return true
      try {
        const { screen } = addToScreen(name, undefined, undefined, true)
        // the conversation stays beside it
        if (chatRef.current === 'full') docked.current = 'panel'
        openScreen(screen.id, true)
      } catch {
        // gone again before it landed
      }
      return false
    })
  }
  useEffect(
    () =>
      window.mine.widgets.onPlace(({ name }) => {
        toPlace.current.push(name)
        placeRef.current()
      }),
    [],
  )
  useEffect(() => placeRef.current(), [widgets])

  // from a widget in the conversation: pin it, then show where it went
  const addRef = useRef((_w: string, _p?: Record<string, unknown>) => {})
  addRef.current = (widget, props) => {
    try {
      const { screen, widget: w } = addToScreen(widget, undefined, props)
      if (chatRef.current === 'full') docked.current = 'panel'
      openScreen(screen.id)
      say(`Added ${w.title} to ${screen.name}.`)
    } catch (err) {
      say((err as Error).message)
    }
  }

  const abilities: Abilities = useMemo(
    () => ({
      commands,
      widgets,
      run: async (name, params) => {
        const r = await window.mine.commands.run(name, params)
        return r.ok ? { say: r.say, view: r.view } : { error: r.error }
      },
      ask: (text) => void routeRef.current(text, 'text'),
      perform: (kind, name) => performRef.current(kind, name),
      openExplorer: (root, file) => openFiles({ root, file }, !!file),
      addToScreen: (widget, props) => addRef.current(widget, props),
      screen: here,
      widgetError,
      fixWidget: (id, error) => void fixWidgetRef.current(id, error),
      chatHidden,
      hideInChat,
    }),
    [commands, widgets, here, widgetError, chatHidden, hideInChat],
  )

  useEffect(() => {
    // settings after the agents: finding none on another computer that's away moves mine back to this one
    void window.mine.harness.detect().then(async (h) => {
      const s = await window.mine.settings.get()
      setHarnesses(h)
      setSettings(s)
    })
    // an agent can change settings (e.g. light/dark) from outside the window
    return window.mine.settings.onChange(setSettings)
  }, [])

  // the webcams there are (for choose-camera and Settings), and stills main asks for on an agent's behalf
  useEffect(() => {
    const look = () => {
      void listCameras().then(setCameras, () => setCameras([]))
      void listMicrophones().then(setMicrophones, () => setMicrophones([]))
    }
    look()
    navigator.mediaDevices.addEventListener('devicechange', look)
    const off = answerCaptures()
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', look)
      off()
    }
  }, [])

  const sendDraft = () => {
    if (!draft.trim() && !files.length) return
    void route(draft, 'text')
    setDraft('')
  }
  /** The clipboard's offered picture goes with the next message. */
  const addOffered = () => {
    if (!offer) return
    void addPaths([offer.path])
    setOffer(null)
  }
  /** A picture pasted into the message box. */
  const pasteTakesPicture = async () => {
    const r = await window.mine.context.takeClipboardImage()
    if (!r.ok) return say(r.error)
    await addPaths([r.value.path])
    setOffer(null)
  }
  /** Put files on the message in a conversation, and bring its box up to show them. */
  const addTo = (id: string, got: { files: Attachment[]; error?: string }) => {
    if (got.files.length) {
      setFiles((fs) => [...fs, ...got.files.filter((f) => !fs.some((x) => x.path === f.path))], id)
      typeToMine()
    }
    if (got.error) say(got.error)
    return got.files
  }
  const addPaths = async (paths: string[]) => {
    const id = draftFor.current
    return addTo(id, await window.mine.attachments.describe(paths))
  }
  /** Dropped on the conversation, or pasted. */
  const addDropped = async (list: File[]) => {
    const id = draftFor.current
    addTo(id, await takeFiles(list))
  }
  const pickFiles = async (folder = false) => {
    const id = draftFor.current
    addTo(id, await window.mine.attachments.pick(folder))
  }
  const fullDrop = useFileDrop((list) => void addDropped(list))
  /** Open something that's on a message in mine's files. */
  const openAttachment = async (f: Attachment) => {
    if (f.kind === 'folder') return openFiles({ root: f.path }, true)
    const r = await window.mine.attachments.here([f])
    if (!r.ok) return say(r.error)
    const path = r.value[0]
    openFiles({ root: path.replace(/[\\/][^\\/]*$/, '') || path, file: path }, true)
  }
  /** Whether files on messages are copied to the person's vault too. */
  const setKeepFiles = async (on: boolean) => {
    await setAndKeep({ keepFiles: on })
    if (!on) await window.mine.attachments.stopKeeping()
  }
  const quote = (text: string) => {
    const lines = text.split(/\r?\n/).map((l) => `> ${l}`.trimEnd())
    setDraft((d) => `${d.trim() ? `${d.trimEnd()}\n\n` : ''}${lines.join('\n')}\n\n`)
    typeToMine()
  }
  /** Carry on from a message in a new conversation. */
  const branchFrom = (turnId: string) => {
    const b = convo.branch(turnId)
    if (!b) return false
    if (b.said) changeDraft(b.id, () => b.said!)
    typeToMine()
    return true
  }
  /** A waiting message, back in the message box. What was being written stays, after it. */
  const editQueued = (id: string) => {
    const q = convo.queue.find((x) => x.id === id)
    if (!q) return
    convo.dropQueued(id)
    changeDraft(draftFor.current, (d) => ({ text: d.text.trim() ? `${q.text}\n\n${d.text}` : q.text, files: [...(q.files ?? []), ...d.files] }))
    typeToMine()
  }
  const queueStrip = (className?: string) =>
    convo.queue.length > 0 && (
      <QueueStrip
        queue={convo.queue}
        held={!convo.running}
        onMove={convo.moveQueued}
        onEdit={editQueued}
        onDrop={convo.dropQueued}
        onSend={convo.sendQueued}
        className={className}
      />
    )
  const pictureTray = (className?: string) => ({
    any: files.length > 0,
    onPaste: () => void pasteTakesPicture(),
    onFiles: (list: File[]) => void addDropped(list),
    onPick: () => void pickFiles(),
    tray: (
      <PictureTray
        offer={offer}
        attached={files}
        onAdd={addOffered}
        onDismiss={() => setOffer(null)}
        onRemove={(p) => setFiles((fs) => fs.filter((f) => f.path !== p))}
        className={className}
      />
    ),
  })

  /** The text box in front of the person now: the window's, or the full conversation's. */
  const focusTextBox = () => setTimeout(() => (chatRef.current === 'full' ? inputRef : dockInputRef).current?.focus(), 60)
  /** Bring the conversation up (as the window, if it's the orb) and put the cursor in it. */
  const typeToMine = () => {
    if (chatRef.current === 'button') setChat('panel')
    focusTextBox()
  }
  /** Put something the person said back in the message box, to change and send again. */
  const editMessage = (text: string, had: Attachment[] = []) => {
    changeDraft(draftFor.current, () => ({ text, files: had }))
    typeToMine()
  }
  const openLatest = async () => {
    const last = recent.find((c) => c.id !== convo.id)
    if (!last) return say('There’s no other conversation yet.')
    if (!(await openConversation(last.id))) return say('That conversation couldn’t be opened.')
    typeToMine()
  }
  const shortcutRef = useRef((_hit: ShortcutId | number) => {})
  shortcutRef.current = (hit) => {
    if (typeof hit === 'number') return spaces[hit - 1] && openSpace(spaces[hit - 1].id)
    const c = chatRef.current
    const acts: Record<ShortcutId, () => unknown> = {
      'new-conversation': () => (convo.reset(), typeToMine()),
      'latest-conversation': () => void openLatest(),
      'past-conversations': () => setHistoryOpen(true),
      type: typeToMine,
      attach: () => void pickFiles(),
      find: () => setFinding({ id: convo.id, q: '' }),
      'toggle-conversation': () => {
        setChat(c === 'full' ? docked.current : c === 'button' ? 'panel' : 'button')
        if (c === 'button') focusTextBox()
      },
      'full-conversation': () => {
        setChat(c === 'full' ? (docked.current === 'button' ? 'panel' : docked.current) : 'full')
        focusTextBox()
      },
      back: goBack,
      forward: () => navRef.current.forward(),
      'new-screen': newWorkspace,
      marketplace: () => showStage({ kind: 'market' }),
      settings: () => openSettingsRef.current(),
      shortcuts: () => openSettingsRef.current('shortcuts'),
      'choose-folder': () => void window.mine.settings.pickWorkdir().then(setSettings),
      'new-file': () => void newFile(),
      'go-to-file': () => setQuickOpen(true),
      explorer: toggleFiles,
      terminal: () => terminalRef.current?.toggle(),
      'new-terminal': () => terminalRef.current?.newTab(),
    }
    if (!inAppRef.current && hit !== 'settings' && hit !== 'shortcuts') return
    acts[hit]()
  }

  // Space talks, Esc stops (listening first, then whatever's running, from
  // anywhere, even mid-typing), and any letter typed outside a text box goes
  // into the message.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // a question about deleting something has the keys to itself
      if (confirmShowing()) return
      // and so does the form for an agent or a channel
      if (editing) return
      // a shell has the keys to itself: Esc, Space, Ctrl+K and the rest are its own
      if ((e.target as HTMLElement | null)?.closest?.('[data-terminal-pane]')) return
      // a menu or popover closing on Esc has already used it
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
        if (stopReading()) {
          e.preventDefault()
        } else if (speech.mic === 'listening') {
          e.preventDefault()
          void speech.cancel()
        } else if (convo.running) {
          e.preventDefault()
          convo.stop()
          say('Stopped.')
        } else if (inAppRef.current && !explorerKeys()) {
          // nothing to stop: the panel tucks away. Filling the window, the conversation stays
          if (chatRef.current !== 'panel') return
          e.preventDefault()
          setChat('button')
          ;(document.activeElement as HTMLElement | null)?.blur()
        } else if (explorerKeys() && !(e.target as HTMLElement | null)?.closest?.('.cm-editor')) {
          // in the files but not in the text: back to the screen
          e.preventDefault()
          hideFiles()
        }
        return
      }
      if (!harness || setup) return
      // in the files, what the editor and the tree use themselves is theirs
      const inFiles = explorerKeys()
      if (inFiles && e.defaultPrevented) return
      // the shortcuts in lib/shortcuts.ts, which Settings lists too
      const hit = shortcutOf(e)
      // finding is for the conversation, while it shows and has something in it
      if (hit === 'find' && (inFiles || chatRef.current === 'button' || !convo.turns.length)) return
      if (hit !== null && !e.isComposing) {
        e.preventDefault()
        shortcutRef.current(inFiles && hit === 'new-conversation' ? 'new-file' : hit)
        return
      }
      if (inFiles) return
      if (typingInto(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      const onButton = (e.target as HTMLElement | null)?.closest('button, [role="combobox"], [role="radio"]')
      if (e.key === ' ' && !onButton) {
        e.preventDefault()
        void speech.toggle()
      } else if (e.key === 'Enter' && !onButton && speech.mic === 'listening') {
        e.preventDefault()
        void speech.toggle()
      } else if (e.key.length === 1 && e.key !== ' ' && speech.mic !== 'listening') {
        e.preventDefault()
        setDraft((d) => d + e.key)
        typeToMine()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [harness, setup, speech, editing, setChat, convo.running, convo.stop, convo.turns.length])

  const ready = harnesses !== null && settings !== null
  const empty = convo.turns.length === 0
  const inApp = ready && !!harness && !setup && screensApi.screens !== null && team.team !== null
  // there's always a workspace to be in
  useEffect(() => {
    if (!inApp || stage) return
    const all = screensApi.latest.current
    setStage({ kind: 'screen', id: (all.find((s) => s.id === lastScreen.current) ?? all[0] ?? screensApi.create('Home')).id })
  }, [inApp, stage])
  const inAppRef = useRef(inApp)
  // the folder bar only shows in the app; before that (setting up), messages stay by the composer
  const flash = !inApp && status ? status.text : null
  inAppRef.current = inApp
  const full = chat === 'full' || !inApp
  // the screen is behind something: the conversation or the files
  const covered = full || filesShown
  // the tab strip, above the screen and the files alike
  const strip = !full && !!explorer && (filesShown || fileTabs.tabs.length > 0)
  /** What the person is looking at, front first: the decisions model is offered only the commands for these. */
  const placesNow = (): InView[] => {
    const out: InView[] = []
    if (historyOpen) out.push('history')
    // a full conversation hides the explorer (and the screen) behind it
    if (full) return [...out, 'conversation']
    if (explorer && filesShown) out.push('explorer')
    else if (stage) out.push(stage.kind)
    if (chat === 'panel') out.push('conversation')
    return out
  }
  const chatTitle = spot?.name ?? (thisConversation && !thisConversation.empty ? thisConversation.title : 'New chat')
  const voiceNeeds = () => {
    const v = speech.status
    if (!v || v.state === 'ready' || convo.running) return null
    if (v.state === 'downloading') return `Getting your voice ready (${v.model}) · ${Math.floor((v.received / v.bytes) * 100)}%`
    if (v.state === 'error') return `${v.message} Tap the mic to try again.`
    return `Tap the mic to set up your voice: ${v.model} downloads once (${Math.round(v.bytes / 1e6)} MB) and runs on this computer`
  }
  const note = speech.note ?? flash ?? voiceNeeds()
  // whose name is by the message box: whoever's speaking, else whoever answers here
  const speaking = convo.turns.find((t) => t.kind === 'agent' && t.state === 'running')
  const answering = (speaking?.kind === 'agent' ? speaking.who?.name : (spot?.agent ?? members[0])?.id === MINE ? undefined : (spot?.agent ?? members[0])?.name) ?? harness?.name ?? 'mine'

  // ---- the workspaces down the side, and what's in this one ----
  const activityIn = (id: string): Activity => {
    const c = convo.live.find((x) => x.id === id)
    return c ? activityOf(c, asking) : 'idle'
  }
  /** The most pressing thing going on in some screens' conversations. */
  const activityOn = (ids: string[]): Activity => {
    const all = convo.live.filter((c) => ids.includes(team.placeOf(c.id)?.workspace ?? c.screen ?? '')).map((c) => activityOf(c, asking))
    return (['needs-you', 'failed', 'working', 'done'] as const).find((a) => all.includes(a)) ?? 'idle'
  }
  // this workspace's chats: everything said here that isn't in a channel or direct messages
  const chats = (): ChatRow[] => {
    const inHere = (screen?: string | null) => !!screen && !!hereSpace?.screens.includes(screen)
    const open = new Set(convo.live.map((c) => c.id))
    const rows = [
      ...convo.live
        .filter((c) => inHere(c.screen ?? here) && (!c.empty || c.id === convo.id || !!drafts[c.id]))
        .map((c) => ({ id: c.id, title: c.empty ? 'New chat' : c.title, pinned: c.pinned, empty: c.empty, at: past.find((p) => p.id === c.id)?.updatedAt ?? c.createdAt })),
      ...past.filter((c) => !open.has(c.id) && inHere(c.screen)).map((c) => ({ id: c.id, title: c.title, pinned: !!c.pinned, empty: false, at: c.updatedAt })),
    ].filter((c) => !team.placeOf(c.id))
    return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at).filter((c, i) => i < 15 || c.id === convo.id)
  }
  const openTab = (kind: MarketKind) => {
    setMarketKind(kind)
    showStage({ kind: 'market' })
  }
  const editPlace = spot?.channel
    ? () => setEditing({ kind: 'channel', id: spot.channel!.id })
    : spot?.agent && spot.agent.id !== MINE
      ? () => setEditing({ kind: 'agent', id: spot.agent!.id })
      : undefined
  const editedAgent = editing?.kind === 'agent' && editing.id ? team.agent(editing.id) : undefined
  const editedSpace = editing?.kind === 'workspace' && editing.id ? menuGroups.find((x) => x.group.id === editing.id)?.group : undefined
  const editedChannel = editing?.kind === 'channel' && editing.id ? team.channel(editing.id) : undefined

  // one from before every screen was a channel is only ever a conversation
  const editedOn = editedChannel?.main ? screens.find((s) => s.id === editedChannel.workspace) : undefined
  const editedKind = editedOn && kindOf(editedOn)

  // what sits behind the conversation: a screen, the marketplace, or a way to start
  const backTo = screens.find((s) => s.id === lastScreen.current) ?? screens[0]
  /** Out of a page like Settings, back to the workspace: to the conversation, if that's where they came from. */
  const leave = (id = backTo?.id) => (!id ? setStage(null) : fromTalk.current ? openWorkspace(id) : openScreen(id))
  const editingScreen = stage?.kind === 'screen-settings' ? screens.find((s) => s.id === stage.id) : undefined
  const stageView =
    editingScreen && settings ? (
      <ScreenSettings
        screen={editingScreen}
        themes={themes}
        workdir={settings.workdir}
        onBack={() => leave(editingScreen.id)}
        onRename={(name) => screensApi.rename(editingScreen.id, name)}
        onChooseFolder={() => void chooseScreenFolder(editingScreen)}
        onFolder={(folder) => void setScreenFolder(editingScreen, folder)}
        onTheme={(theme) => void setScreenTheme(editingScreen, theme)}
        connections={conns?.connections ?? []}
        elsewhere={elsewhere}
        names={scope.names}
        onAddConnection={(c) => void window.mine.connections.attach(c.id, editingScreen.id).then((r) => r.ok && say(`${c.name} is on ${editingScreen.name} now.`))}
        onRemoveConnection={(c) => void takeToolOff(c, scope)}
        onConnect={() => {
          setMarketKind('connections')
          showStage({ kind: 'market' })
        }}
        onShare={() => void shareScreen(editingScreen.id).catch((e: Error) => say(e.message))}
        onPairShare={() => openSettings('sharing')}
        onDelete={() => void deleteScreen(editingScreen.id).then((r) => r && say(`Deleted ${r.s.name}.`))}
      />
    ) : stage?.kind === 'settings' && settings ? (
      <ScopeContext.Provider value={everywhere}>
      <SettingsPage
        at={settingsAt}
        backTo={backTo?.name ?? null}
        onBack={() => leave()}
        harnesses={harnesses ?? []}
        harness={settings.harness}
        workdir={settings.workdir}
        onHarness={pick}
        onRescan={rescan}
        onWorkdir={() => void chooseWorkdir()}
        onExplore={() => openFiles({ root: settings.workdir })}
        computers={computers}
        onComputer={(id) => void workOn(id).then(say, (e: Error) => say(e.message))}
        onRemoveComputer={(c) => void removeComputer(c)}
        addingComputer={addingComputer}
        onAddingComputer={setAddingComputer}
        folderLabel={where(settings.workdir)}
        decisions={{
          provider: !settings.decisions ? null : settings.decisions.provider === 'off' ? 'off' : decisionProvider(settings.decisions.provider).name,
          model: settings.decisions?.model,
        }}
        onDecisions={() => setSetup('edit')}
        speech={speech.status}
        handsFree={!!settings.handsFree}
        onHandsFree={(on) => void setAndKeep({ handsFree: on })}
        dropFillers={settings.dropFillers !== false}
        onDropFillers={(on) => void setAndKeep({ dropFillers: on })}
        speechWords={settings.speechWords ?? []}
        onSpeechWords={(speechWords) => void setAndKeep({ speechWords })}
        clipboardImages={settings.clipboardImages !== false}
        onClipboardImages={(on) => (void setAndKeep({ clipboardImages: on }), on || setOffer(null))}
        keepFiles={settings.keepFiles !== false}
        onKeepFiles={(on) => void setKeepFiles(on)}
        cameras={cameras}
        camera={settings.camera ?? ''}
        onCamera={(camera) => void setAndKeep({ camera })}
        microphones={microphones}
        microphone={settings.microphone ?? ''}
        onMicrophone={(microphone) => void setAndKeep({ microphone })}
        mode={settings.theme}
        look={look?.name ?? null}
        onMode={(theme) => void setAndKeep({ theme })}
        onThemes={() => {
          setMarketKind('themes')
          showStage({ kind: 'market' })
        }}
        onResetLook={() => void window.mine.theme.reset()}
        connections={allConns}
        usage={usage}
        onConnect={() => {
          setMarketKind('connections')
          showStage({ kind: 'market' })
        }}
        onDescribe={() => {
          const blank = screens.find((s) => !s.items.length) ?? screensApi.create()
          openScreen(blank.id)
          setTimeout(() => startRef.current?.focus(), 350)
        }}
        rules={rules}
        onStopAllowAll={() => void stopAllowingAll()}
        onForget={(folder) => void forgetAllowed(folder)}
        update={update}
        autoUpdate={settings.autoUpdate !== false}
        onAutoUpdate={(on) => void setAndKeep({ autoUpdate: on })}
        onCheckUpdate={() => void window.mine.updates.check()}
        onInstallUpdate={() => void window.mine.updates.install()}
        onDownloadUpdate={() => void window.mine.updates.openRelease()}
        onExportAll={exportAll}
        onImportAll={importAll}
      />
      </ScopeContext.Provider>
    ) : stage?.kind === 'uploads' ? (
      <Uploads
        onOpen={(f) => void openAttachment(f)}
        onConversation={(id) => void openConversation(id).then((ok) => (ok ? typeToMine() : say('That conversation couldn’t be opened.')))}
        onSettings={() => openSettings('secrets')}
      />
    ) : stage?.kind === 'setup' ? (
      <ScreenStart
        name={backTo?.name ?? 'your workspace'}
        state={conns}
        onTell={tellMine}
        onBack={() => leave()}
        onBrowse={() => {
          setMarketKind('widgets')
          showStage({ kind: 'market' })
        }}
        onConnect={() => {
          setMarketKind('connections')
          showStage({ kind: 'market' })
        }}
      />
    ) : stage?.kind === 'market' ? (
      <Marketplace
        widgets={widgets}
        screens={screens}
        target={targetScreen()}
        onDelete={(w) => void deleteWidget(w)}
        filter={market}
        onFilter={setMarket}
        kind={marketKind}
        onKind={setMarketKind}
        themeCounts={{ all: themes.length, native: themes.length - yourThemes.length, yours: yourThemes.length }}
        themes={
          <ThemeShelf
            themes={themes}
            current={look}
            filter={market}
            onApply={async (t) => {
              const err = await window.mine.themes.apply(t.id)
              if (err) say(err)
            }}
            onSaveCurrent={async () => {
              const r = await window.mine.themes.saveCurrent()
              say(r.error ? r.error : 'Saved to your themes.')
            }}
            onRemove={(t) => void deleteTheme(t)}
          />
        }
        connections={conns ? <ServiceShelf state={conns} elsewhere={elsewhere} /> : null}
        collections={
          <CollectionsShelf
            collections={collections}
            things={things}
            notice={importNotice}
            onNew={async () => {
              try {
                return (await newCollection()).id
              } catch (err) {
                say((err as Error).message)
                return null
              }
            }}
            onImport={() => void importCollection().catch((err: Error) => say(err.message))}
            onImportLink={(url) => importLink(url).then(() => undefined)}
            onRename={(c, name) => void window.mine.collections.rename(c.id, name)}
            onToggle={(c, t, on) => void (on ? window.mine.collections.add(c.id, [{ kind: t.kind, id: t.id }]) : window.mine.collections.drop(c.id, { kind: t.kind, id: t.id }))}
            onExport={(c) =>
              void exportCollection(c).then(
                (path) => path && say(`Saved ${c.name} to ${path}`),
                (err: Error) => say(err.message),
              )
            }
            onDelete={(c) => void deleteCollection(c).then((r) => r && say(r.all ? `Deleted ${c.name} and everything in it.` : `Deleted ${c.name}.`))}
            onOpen={(t) => t.kind === 'screen' && openScreen(t.id)}
          />
        }
        onAdd={(widget, screen) => {
          try {
            return addToScreen(widget, screen).screen.id
          } catch (err) {
            say((err as Error).message)
            return null
          }
        }}
        onOpenScreen={openScreen}
      />
    ) : currentScreen ? (
      <ScreenGrid
        key={currentScreen.id}
        screen={currentScreen}
        onItems={(items) => screensApi.setItems(currentScreen.id, items)}
        onRemoveItem={(id) => void takeOff(currentScreen.id, id)}
        onBrowse={() => showStage({ kind: 'market' })}
        reloadAll={reloadAll}
        room={dockHidden ? 24 : 100}
        selected={pickedItem?.id ?? null}
        onSelect={(id) => (id ? setPicked({ screen: currentScreen.id, item: id }) : unpick())}
        notice={conns && !later ? <SetupNotice state={conns} onOpen={openTools} onLater={() => setLater(true)} /> : null}
        intro={
          <ScreenStart
            name={currentScreen.name}
            state={conns}
            inputRef={startRef}
            onTell={tellMine}
            onBrowse={() => {
              setMarketKind('widgets')
              showStage({ kind: 'market' })
            }}
            onConnect={() => {
              setMarketKind('connections')
              showStage({ kind: 'market' })
            }}
          />
        }
      />
    ) : (
      <div className="grid h-full place-items-center px-6">
        <div className="flex max-w-[28rem] flex-col items-center text-center">
          <LayoutDashboard className="size-7 text-bloom-deep" strokeWidth={1.5} aria-hidden="true" />
          <h2 className="mt-4 font-display text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]">No workspaces yet.</h2>
          <p className="mt-2 font-serif text-[1.0625rem] text-muted-foreground">
            A workspace is one part of your work, with its own channels and agents.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={newWorkspace}
              className="flex h-10 items-center gap-2 rounded-full bg-solid px-4 text-sm font-semibold text-on-solid transition-colors hover:bg-solid-hover"
            >
              <Plus className="size-4" />
              New workspace
            </button>
            <button
              type="button"
              onClick={() => showStage({ kind: 'market' })}
              className="flex h-10 items-center gap-2 rounded-full border border-rule px-4 text-sm font-semibold transition-colors hover:bg-paper-2"
            >
              <Store className="size-4" />
              Browse widgets
            </button>
          </div>
        </div>
      </div>
    )

  return (
    <AbilitiesContext.Provider value={abilities}>
      <CommandShelfContext.Provider value={putCommands}>
      <ScopeContext.Provider value={scope}>
      <div className="flex h-full flex-col">
        <ThemeWatch />
        <PhoneAsking asking={mobile?.asking ?? null} />
        <PhoneFiles files={mobile?.files ?? []} onAdd={(files) => addTo(draftFor.current, { files })} />
        <ConfirmHost />
        <ShareHost />
        {editing?.kind === 'agent' && hereScreen && harness && (
          <AgentDialog
            key={editing.id ?? 'new'}
            agent={editedAgent}
            workspace={{ id: hereScreen.id, name: hereSpace?.name ?? hereScreen.name }}
            harnesses={found}
            current={harness.name}
            onSave={(fields) => {
              setEditing(null)
              if (editedAgent) return changeAgent(editedAgent.id, fields)
              const a = team.createAgent(fields)
              const into = editing.into && team.channel(editing.into)
              if (!into) return openAgent(a)
              // made from a channel: they join it, and the person stays there
              changeChannel(into.id, { agents: [...into.agents, a.id] })
              say(`${a.name} is in #${into.name}.`)
            }}
            onDelete={
              editedAgent &&
              (() => {
                setEditing(null)
                void deleteAgent(editedAgent.id).then((r) => r && say(`Deleted ${r.a.name}.`))
              })
            }
            onClose={() => setEditing(null)}
          />
        )}
        {editing?.kind === 'channel' && here && (
          <ChannelDialog
            key={editing.id ?? 'new'}
            channel={editedChannel}
            agents={agentsHere}
            onSave={(fields, kind) => {
              setEditing(null)
              if (!editedChannel) return openHome(makeChannel(fields.name, fields, kind).c.workspace)
              changeChannel(editedChannel.id, fields)
              if (editedKind && kind !== editedKind) changeKind(editedChannel.workspace, kind)
            }}
            kind={editedChannel ? editedKind : 'talk'}
            onSettings={
              editedChannel?.main &&
              (() => {
                setEditing(null)
                openScreenSettings(editedChannel.workspace)
              })
            }
            onDelete={
              editedChannel &&
              (() => {
                setEditing(null)
                void deleteChannel(editedChannel.id).then((r) => r && say(`Deleted #${r.c.name}.`))
              })
            }
            onClose={() => setEditing(null)}
          />
        )}
        {editing?.kind === 'workspace' && (
          <WorkspaceDialog
            key={editing.id ?? 'new'}
            group={editedSpace}
            onSave={(name, icon) => {
              setEditing(null)
              if (editedSpace) screensApi.setGroup(editedSpace.id, { name, icon })
              else makeWorkspace(name, icon)
            }}
            onDelete={
              editedSpace && spaces.some((w) => w.id === editedSpace.id)
                ? () => {
                    setEditing(null)
                    void deleteSpace(editedSpace.id).then((r) => r && say(`Deleted ${r.w.name}.`))
                  }
                : undefined
            }
            onClose={() => setEditing(null)}
          />
        )}
        {quickOpen && settings && inApp && (
          <QuickOpen
            root={filesShown && explorer ? explorer.root : settings.workdir}
            onPick={(path) => void goToFile(path)}
            onNew={(name) => void newFile(name)}
            onClose={() => setQuickOpen(false)}
          />
        )}
        <TitleBar
          theme={settings?.theme ?? 'system'}
          onTheme={async (theme) => setSettings(await window.mine.settings.set({ theme }))}
          onSettings={
            inApp ? () => (stage?.kind === 'settings' && !covered ? leave() : openSettings()) : undefined
          }
          settingsOpen={stage?.kind === 'settings' && !covered}
          updateWaiting={updateWaiting}
          nav={inApp ? { canBack: nav.canBack || (filesShown && !full), canForward: nav.canForward, onBack: () => void goBack(), onForward: () => void nav.forward() } : undefined}
          folder={
            inApp && settings ? (
              <FolderBar
                folder={settings.workdir}
                message={status}
                computers={computerList}
                onComputer={(id) => void workOn(id).then(say, (e: Error) => say(e.message))}
                onAddComputer={() => {
                  setAddingComputer(true)
                  openSettings('computers')
                }}
                onChoose={() => void chooseWorkdir()}
                onBrowse={() => openFiles({ root: settings.workdir })}
                onNewFile={() => void newFile()}
                onGoToFile={() => setQuickOpen(true)}
                onCopy={() => void window.mine.settings.copyWorkdir().then(() => say('Copied the folder path.'))}
              />
            ) : undefined
          }
          approvals={inApp ? <ApprovalsTray groups={askGroups} open={trayOpen} onOpen={setTrayOpen} /> : undefined}
          onNewFile={inApp ? () => void newFile() : undefined}
          onFiles={inApp ? toggleFiles : undefined}
          filesOpen={filesShown && !full}
          onTerminal={inApp ? () => (chat === 'full' ? (setChat(docked.current), terminalRef.current?.open()) : terminalRef.current?.toggle()) : undefined}
          terminalOpen={terminalOpen && !full}
          onStopAllowAll={allowingAll ? () => void stopAllowingAll() : undefined}
          history={
            harness && settings ? (
              <History
                harnesses={harnesses ?? []}
                current={convo.id}
                live={convo.live}
                asking={asking}
                open={historyOpen}
                onOpenChange={(o) => {
                  setHistoryOpen(o)
                  if (!o) setHistoryFor('')
                }}
                startWith={historyFor}
                version={labelled}
                menu={conversationMenu}
                onOpen={(id, words) =>
                  void openConversation(id).then((ok) => {
                    if (!ok || !words) return
                    if (chatRef.current === 'button') setChat('panel')
                    setFinding({ id, q: words })
                  })
                }
                onDelete={(id) => {
                  const wasHere = id === convo.at()
                  void convo.close(id, true)
                  setPast((l) => l.filter((c) => c.id !== id))
                  changeDraft(id, () => NO_DRAFT)
                  if (wasHere) void land()
                }}
              />
            ) : null
          }
        />

        {!ready ? (
          <div className="flex-1" />
        ) : !harness ? (
          <HarnessPicker
            harnesses={harnesses}
            onPick={pick}
            onRescan={rescan}
            voiceBytes={speech.status?.state === 'missing' ? speech.status.bytes : undefined}
          />
        ) : setup ? (
          <DecisionsSetup
            harness={harness.name}
            onBack={setup === 'edit' ? () => setSetup(null) : undefined}
            onDone={async () => {
              setSettings(await window.mine.settings.get())
              setSetup(null)
            }}
          />
        ) : (
          <div className="flex min-h-0 flex-1 bg-frame">
            {inApp && (
              <WorkspaceRail
                spaces={spaces}
                current={hereSpace?.id ?? null}
                activity={(w) => activityOn(w.screens)}
                keys={(n) => (n > 9 ? null : `${MAC ? '⌘' : 'Ctrl+'}${n}`)}
                onOpen={openSpace}
                onNew={newWorkspace}
                all={
                  <>
                    {!rail && (
                      <button
                        type="button"
                        onClick={() => setRail(true)}
                        aria-label="Show the sidebar"
                        title="Show the sidebar"
                        className="mb-1 grid size-10 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-paper-3 hover:text-ink"
                      >
                        <PanelLeftOpen className="size-[1.125rem]" />
                      </button>
                    )}
                    <ScreenSwitcher
                      screens={screens}
                      menu={screensApi.menu}
                      stage={stage}
                      showing={!full}
                      onOpen={goToScreen}
                      onCreate={newWorkspace}
                      onScreenSettings={openScreenSettings}
                      onDuplicate={(id) => duplicateScreen(id).copy.id}
                      onMarket={() => showStage({ kind: 'market' })}
                      onSettings={() => openSettings()}
                      onMove={screensApi.moveInMenu}
                      onShift={screensApi.shiftInMenu}
                      onNewGroup={() => screensApi.newGroup('New group').id}
                      onGroup={screensApi.setGroup}
                      onRemoveGroup={(id) => {
                        const g = menuGroups.find((x) => x.group.id === id)?.group
                        screensApi.removeGroup(id)
                        if (g) say(`Ungrouped ${g.name}. Its channels stay.`)
                      }}
                      onIcon={screensApi.setIcon}
                      onRename={screensApi.rename}
                    />
                  </>
                }
              />
            )}
            {inApp && rail && hereScreen && hereSpace && (
              <div className="hidden shrink-0 md:flex">
                <WorkspaceSidebar
                  key={hereSpace.id}
                  workspace={hereSpace}
                  here={hereScreen}
                  screens={screens}
                  view={full ? 'talk' : filesShown ? 'other' : stage?.kind === 'screen' ? 'board' : stage?.kind === 'setup' ? 'tools' : stage?.kind === 'market' ? 'market' : stage?.kind === 'uploads' ? 'uploads' : 'other'}
                  current={convo.id}
                  channelsOf={team.channelsOf}
                  agents={agentsHere}
                  dmOf={(agent) => team.dmIn(hereScreen.id, agent)?.conversation}
                  chats={chats()}
                  activity={activityIn}
                  activityOn={activityOn}
                  drafts={new Set(Object.keys(drafts))}
                  toolsLeft={left.total}
                  onKind={() => void changeKind(hereScreen.id, kindOf(hereScreen) === 'board' ? 'talk' : 'board')}
                  onTools={() => (conns?.connections.length ? openTools() : openTab('connections'))}
                  onMarket={() => openTab('widgets')}
                  onUploads={() => showStage({ kind: 'uploads' })}
                  onPast={() => setHistoryOpen(true)}
                  onChannel={openChannel}
                  onScreen={openHome}
                  onScreenBoard={openScreen}
                  onScreenTalk={openTalk}
                  onEditScreen={(s) => setEditing({ kind: 'channel', id: team.ensure(s.id, s.name).id })}
                  onGroup={(g: MenuGroup) => {
                    const inside = screenOrder(g.items)
                    if (!inside.length || (hereScreen && inside.includes(hereScreen.id))) return screensApi.setGroup(g.id, { open: g.open === false })
                    screensApi.setGroup(g.id, { open: true })
                    goToScreen(latestOf(inside))
                  }}
                  onFold={(g: MenuGroup) => screensApi.setGroup(g.id, { open: g.open === false })}
                  onEditGroup={(g: MenuGroup) => setEditing({ kind: 'workspace', id: g.id })}
                  onEditSpace={() => setEditing(hereSpace.group ? { kind: 'workspace', id: hereSpace.id } : { kind: 'channel', id: team.ensure(hereScreen.id, hereScreen.name).id })}
                  onNewChannel={() => setEditing({ kind: 'channel' })}
                  onEditChannel={(c) => setEditing({ kind: 'channel', id: c.id })}
                  onAgent={openAgent}
                  onNewAgent={() => setEditing({ kind: 'agent' })}
                  onEditAgent={(a) => setEditing({ kind: 'agent', id: a.id })}
                  onChat={(id) => {
                    showChat()
                    void openConversation(id)
                  }}
                  onNewChat={newChat}
                  onStop={convo.stopIn}
                  onHide={() => setRail(false)}
                  onSettings={() => openScreenSettings(hereScreen.id)}
                  onDuplicate={() => void duplicateScreen(hereScreen.id)}
                  onShare={sharing?.paired ? () => void shareScreen(hereScreen.id).catch((e: Error) => say(e.message)) : undefined}
                  menu={(c) => conversationMenu(c, 'size-7')}
                />
              </div>
            )}
          <div className={cn('relative min-h-0 min-w-0 flex-1 overflow-hidden bg-board', !rail && 'rounded-tl-xl')}>
            {/* the screen stays alive behind a full conversation, so widgets keep their state */}
            {(stage || !full) && inApp && (
              // with the panel open, the screen makes room for it rather than sitting under it
              <div
                className={cn('stage-pane absolute inset-y-0 left-0', full && 'invisible')}
                style={{ right: !full && chat === 'panel' ? panelWidth : 0, top: strip ? STRIP : 0 }}
                inert={covered}
              >
                {stageView}
                {currentScreen && (
                  <ScreenDock
                    name={currentScreen.name}
                    hidden={dockHidden}
                    onHidden={setDockHidden}
                    onAddWidget={() => {
                      setMarketKind('widgets')
                      showStage({ kind: 'market' })
                    }}
                    onNewFile={() => void newFile()}
                    newFileKeys={keysFor('new-file')}
                    onReload={() => setReloadAll((n) => n + 1)}
                    onSync={
                      conns?.sources.some((x) => x.approved)
                        ? async () => {
                            const r = await window.mine.connections.sync()
                            say(!r.ok ? r.error : r.value ? `Synced ${r.value} ${r.value === 1 ? 'source' : 'sources'}` : 'Nothing to sync yet')
                          }
                        : undefined
                    }
                    onScreenSettings={() => openScreenSettings(currentScreen.id)}
                    onShare={sharing?.paired ? () => void shareScreen(currentScreen.id).catch((e: Error) => say(e.message)) : undefined}
                    onSettings={() => openSettings()}
                    settingsKeys={keysFor('settings')}
                  />
                )}
              </div>
            )}
            {/* the explorer fills the stage; the orb, the panel and full screen sit over it as on a screen */}
            {strip && (
              <FileTabs
                screen={currentScreen?.name ?? STAGE_NAMES[stage?.kind ?? 'screen']}
                tabs={fileTabs.tabs}
                active={fileTabs.active}
                filesShown={filesShown}
                onScreen={hideFiles}
                onOpen={showFile}
                onClose={(path) => {
                  // unsaved: bring it forward to ask
                  if (explorerRef.current?.closeTab(path)) setFilesShown(true)
                }}
                onNew={() => void newFile()}
                right={chat === 'panel' ? panelWidth : 0}
              />
            )}
            {explorer && (
              <Explorer
                ref={explorerRef}
                root={explorer.root}
                file={explorer.file}
                asked={explorer.asked}
                onClose={hideFiles}
                onTabs={(tabs, active) => setFileTabs({ tabs, active })}
                onEmpty={() => {
                  setFileTabs({ tabs: [] })
                  if (!explorer.fresh && filesShown) return
                  setFilesShown(false)
                  setExplorer(null)
                }}
                computer={isRemote(explorer.root) ? computerName(computerOf(explorer.root)) : undefined}
                workdir={settings?.workdir}
                hidden={full || !filesShown}
                searching={searching}
                style={{ right: !full && chat === 'panel' ? panelWidth : 0, top: strip ? STRIP : 0 }}
                onTerminal={(folder) => terminalRef.current?.open(undefined, folder)}
                onWorkHere={async (folder) => {
                  const r = await window.mine.settings.useWorkdir(folder)
                  if (!r.ok) return say(r.error)
                  setSettings(r.value)
                  hideFiles()
                  say(`Now working in ${where(folder)}`)
                }}
              />
            )}
            {inApp && (
              <TerminalDrawer
                ref={terminalRef}
                workdir={settings?.workdir}
                covered={full}
                style={{ right: !full && chat === 'panel' ? panelWidth : 0 }}
                onOpenChange={(o) => {
                  setTerminalOpen(o)
                  // opened from a command over a full-screen conversation: show the screen it's on
                  if (o && chatRef.current === 'full') setChat(docked.current)
                }}
                say={say}
              />
            )}
            {!full && (
              <ChatDock
                state={chat as DockState}
                onState={setChat}
                width={panelWidth}
                onWidth={setPanelWidth}
                onFull={() => setChat('full')}
                turns={convo.turns}
                title={chatTitle}
                harness={harness.name}
                running={convo.running}
                mic={speech.look}
                flash={flash}
                voiceRef={voiceRef}
                onFiles={(list) => void addDropped(list)}
                menu={thisConversation && !empty ? conversationMenu(thisConversation, 'size-8') : undefined}
                conversation={
                  <Conversation
                    compact
                    turns={convo.turns}
                    harness={harness.name}
                    onStopTool={(id) => void convo.stopTool(id)}
                    onUndo={(id) => void convo.undoLocal(id)}
                    onHand={(id) => void convo.handToAgent(id)}
                    onSetView={convo.setView}
                    onAlone={(on) => void keepGoingAlone(on).then(say, (e: Error) => say(e.message))}
                    onSignIn={signInFrom}
                    onEdit={editMessage}
                    onRetry={convo.retry}
                    onBranch={branchFrom}
                    onQuote={quote}
                    onOpenFile={openAttachment}
                    find={find}
                    onFindClose={() => setFinding(null)}
                  />
                }
                composer={
                  <>
                    {(shownAsks.length > 0 || signInCard) && (
                      <div className="scroll-soft flex max-h-[60%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-rule/70 px-2.5 pt-2.5">
                        {signInCard?.(true)}
                        {shownAsks.map((a) => (
                          <PermissionPrompt key={a.id} ask={a} compact />
                        ))}
                      </div>
                    )}
                    {pickedItem && (
                      <div className="flex shrink-0 items-center gap-2 border-t border-rule/70 px-3 py-2 text-[0.8125rem] text-muted-foreground">
                        <span className="font-mono text-[10.5px] text-neutral uppercase">Selected</span>
                        <span className="flex h-6 min-w-0 items-center gap-1 rounded-full border border-bloom-deep/40 bg-bloom-wash pr-0.5 pl-2.5 text-ink">
                          <span className="truncate">{pickedWidget?.title ?? pickedItem.widget}</span>
                          <button
                            type="button"
                            onClick={unpick}
                            aria-label={`Let go of ${pickedWidget?.title ?? 'that widget'}`}
                            title="Let go of it"
                            className="grid size-5 shrink-0 place-items-center rounded-full text-neutral hover:bg-surface hover:text-ink"
                          >
                            <X className="size-3" />
                          </button>
                        </span>
                      </div>
                    )}
                    {convoElsewhere && currentScreen && (
                      <div className="flex shrink-0 flex-col items-start gap-1.5 border-t border-rule/70 px-4 py-2.5 text-[0.8125rem] leading-snug text-muted-foreground">
                        <p className="min-w-0">
                          This conversation belongs to <span className="font-medium text-ink">{convoElsewhere.name}</span>, so it works with that channel’s tools.
                        </p>
                        <button
                          type="button"
                          onClick={() => say(moveConvoHere())}
                          title={`Move it to ${currentScreen.name}`}
                          className="flex h-7 max-w-full min-w-0 items-center rounded-full border border-bloom-deep/40 bg-bloom-wash px-3 text-[0.75rem] font-semibold text-ink hover:border-bloom-deep"
                        >
                          <span className="truncate">Move it to {currentScreen.name}</span>
                        </button>
                      </div>
                    )}
                    <DockComposer
                    slash={slashMenu}
                    meter={meter}
                    ref={dockInputRef}
                    draft={draft}
                    setDraft={setDraft}
                    running={convo.running}
                    harness={answering}
                    mic={speech.look}
                    note={note}
                    words={speech.words}
                    onSaid={speech.mic === 'listening' ? () => void speech.toggle() : undefined}
                    placeholder={spot ? `Message ${spot.name}` : undefined}
                    voiceRef={voiceRef}
                    onSend={sendDraft}
                    onStop={convo.stop}
                    onMic={() => void speech.toggle()}
                    pictures={pictureTray('px-0.5 pb-2')}
                    queue={queueStrip('mb-2')}
                  />
                  </>
                }
              />
            )}
            {full && (
              <main {...fullDrop.zone} className="absolute inset-0 flex min-w-0 flex-col bg-paper" style={{ viewTransitionName: 'mine-chat' }}>
                {fullDrop.over && <DropHint />}
                <PlaceHeader
                  place={spot}
                  title={chatTitle}
                  workspace={hereSpace?.name ?? 'mine'}
                  screen={hereScreen?.name ?? 'mine'}
                  members={members}
                  onEdit={editPlace}
                  hasBoard={!!hereScreen && (kindOf(hereScreen) === 'board' || hereScreen.items.length > 0)}
                  onBoard={() => {
                    // a conversation with no widgets yet: asking for a board makes it one
                    if (hereScreen && !hereScreen.items.length) screensApi.setKind(hereScreen.id, 'board')
                    showBoard(true)
                  }}
                  menu={thisConversation && !empty ? conversationMenu(thisConversation, 'size-8') : undefined}
                />
                {empty ? (
                  <PlaceIntro
                    place={spot}
                    workspace={hereSpace?.name ?? 'mine'}
                    answers={answers}
                    tries={hasHistory === false ? FIRST_TRIES : []}
                    onTry={(t) => void route(t, 'text')}
                    onNewAgent={() => setEditing({ kind: 'agent', into: spot?.channel?.id })}
                    onEdit={editPlace}
                  />
                ) : (
                  <Conversation
                    key={convo.id}
                    turns={convo.turns}
                    harness={harness.name}
                    onStopTool={(id) => void convo.stopTool(id)}
                    onUndo={(id) => void convo.undoLocal(id)}
                    onHand={(id) => void convo.handToAgent(id)}
                    onSetView={convo.setView}
                    onAlone={(on) => void keepGoingAlone(on).then(say, (e: Error) => say(e.message))}
                    onSignIn={signInFrom}
                    onEdit={editMessage}
                    onRetry={convo.retry}
                    onBranch={branchFrom}
                    onQuote={quote}
                    onOpenFile={openAttachment}
                    find={find}
                    onFindClose={() => setFinding(null)}
                  />
                )}
                {(shownAsks.length > 0 || signInCard) && (
                  <div className="scroll-soft flex max-h-[55%] w-full max-w-[62rem] shrink-0 flex-col gap-2 overflow-y-auto px-5 pb-2">
                    {signInCard?.(false)}
                    {shownAsks.map((a) => (
                      <PermissionPrompt key={a.id} ask={a} />
                    ))}
                  </div>
                )}
                <DockComposer
                  ref={inputRef}
                  wide
                  placeholder={`Message ${spot?.name ?? (answers === 'mine' ? 'mine' : answers)}`}
                  slash={slashMenu}
                  meter={meter}
                  draft={draft}
                  setDraft={setDraft}
                  running={convo.running}
                  harness={answering}
                  mic={speech.look}
                  note={note}
                  words={speech.words}
                  onSaid={speech.mic === 'listening' ? () => void speech.toggle() : undefined}
                  voiceRef={voiceRef}
                  onSend={sendDraft}
                  onStop={convo.stop}
                  onMic={() => void speech.toggle()}
                  handsFree={{ on: !!settings?.handsFree, set: (on) => void setAndKeep({ handsFree: on }) }}
                  pictures={pictureTray('px-0.5 pb-2')}
                  queue={queueStrip('mb-2')}
                />
              </main>
            )}
          </div>
          </div>
        )}
      </div>
      </ScopeContext.Provider>
      </CommandShelfContext.Provider>
    </AbilitiesContext.Provider>
  )
}

/** Choosing the speech model and its language, and deleting ones not in use. */
function speechModelCommands(models: SpeechModel[], language: string): AppCommand[] {
  if (!models.length) return []
  const chosen = models.find((m) => m.chosen)
  const spare = models.filter((m) => m.downloaded && !m.chosen)
  const cmds: AppCommand[] = [
    {
      name: 'choose-speech-model',
      title: 'Choose the speech model',
      description:
        'Pick which model turns the person’s voice into text, on this computer. Streaming ones show the words as they’re said; the others write it down when the person stops. One that isn’t downloaded yet downloads from Hugging Face.',
      examples: ['use Nemotron for my voice', 'switch the speech model to Cohere', 'use the streaming speech model', 'go back to Parakeet'],
      params: {
        model: {
          description: 'Which speech model',
          options: models.map((m) => ({ value: m.id, description: `${m.label}: ${m.about}${m.downloaded ? '' : ' (downloads first)'}` })),
        },
      },
      canUndo: true,
      run: async ({ model }: Record<string, string>) => {
        const m = models.find((x) => x.id === model)
        if (!m) throw new Error('There’s no speech model like that.')
        const was = chosen?.id
        const s = await window.mine.speech.use(m.id)
        return {
          say: s.state === 'downloading' ? `Downloading ${m.label}` : `Using ${m.label}`,
          undo: was ? () => void window.mine.speech.use(was) : undefined,
        }
      },
    },
  ]
  if (chosen)
    cmds.push({
      name: 'choose-speech-language',
      title: 'Choose the language to listen for',
      description: `Tell the speech model (${chosen.label}) which language the person speaks${chosen.detects ? ', or let it work it out' : ''}.`,
      examples: ['I’m speaking German', 'listen for French', 'set the voice language to English', 'work out the language yourself'],
      params: {
        language: {
          description: 'Which language',
          options: [
            ...(chosen.detects ? [{ value: 'auto', description: 'Work it out from what it hears' }] : []),
            ...chosen.languages.map((l) => ({ value: l, description: languageName(l) })),
          ],
        },
      },
      canUndo: true,
      run: async ({ language: code }: Record<string, string>) => {
        const next = code === 'auto' ? '' : code
        if (next && !chosen.languages.includes(next)) throw new Error(`${chosen.label} doesn’t know that language.`)
        const was = language
        await window.mine.speech.setLanguage(next)
        return { say: next ? `Listening for ${languageName(next)}` : 'Working out the language', undo: () => void window.mine.speech.setLanguage(was) }
      },
    })
  if (spare.length)
    cmds.push({
      name: 'delete-speech-model',
      title: 'Delete a speech model',
      description: 'Delete a downloaded speech model that isn’t in use, to free the space. It can be downloaded again.',
      examples: ['delete the Parakeet model', 'remove the speech models I’m not using', 'free up space from Cohere', 'delete Kroko'],
      params: {
        model: { description: 'Which downloaded model', options: spare.map((m) => ({ value: m.id, description: m.label })) },
      },
      canUndo: false,
      run: async ({ model }: Record<string, string>) => {
        const m = spare.find((x) => x.id === model)
        if (!m) throw new Error('That one isn’t downloaded, or it’s in use.')
        await window.mine.speech.remove(m.id)
        return { say: `Deleted ${m.label}` }
      },
    })
  return cmds
}
