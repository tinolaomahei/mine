import { join } from 'node:path'
import { utilityProcess, type UtilityProcess } from 'electron'
import type { HeardSpeech, SpeechModel, SpeechStatus, VoiceState } from '@shared/ipc'
import { getSettings, setSettings } from '../settings'
import {
  MODELS,
  bytesToGet,
  chosenModel,
  describe,
  downloadModel,
  findModel,
  languageFor,
  modelReady,
  recognizerConfig,
  removeModel,
  vadPath,
  type ModelDef,
} from './model'

type Pending = { resolve: (text: string) => void; reject: (err: Error) => void }

let listeners: ((s: SpeechStatus) => void)[] = []
/** Downloads under way, by model, and the last one that failed. */
const downloads = new Map<string, { bytes: number; received: number }>()
const failed = new Map<string, string>()

type Hands = { onVoice: (s: VoiceState) => void; onHeard: (h: HeardSpeech) => void; onHearing: (text: string) => void }
let hands: Hands | undefined
let listening = false
let dictating = false

let worker: UtilityProcess | undefined
let loaded: Promise<void> | undefined
const pending = new Map<number, Pending>()
let nextId = 1

function statusOf(m: ModelDef): SpeechStatus {
  const d = downloads.get(m.id)
  if (d) return { state: 'downloading', model: m.label, bytes: d.bytes, received: d.received }
  const err = failed.get(m.id)
  if (err) return { state: 'error', model: m.label, message: err }
  const bytes = bytesToGet(m)
  if (!bytes) return { state: 'ready', model: m.label, streaming: m.engine === 'online' }
  return { state: 'missing', model: m.label, bytes }
}

/** The model in use changed state (a download's progress, say). */
function changed(m: ModelDef) {
  if (m.id === chosenModel().id) announce()
}

/** Tell the window where the model in use stands, which also has it look at the list again. */
function announce() {
  const s = speechStatus()
  for (const l of listeners) l(s)
}

export function onSpeechStatus(l: (s: SpeechStatus) => void) {
  listeners.push(l)
  return () => {
    listeners = listeners.filter((x) => x !== l)
  }
}

export function speechStatus(): SpeechStatus {
  return statusOf(chosenModel())
}

function download(m: ModelDef) {
  if (downloads.has(m.id)) return
  failed.delete(m.id)
  const bytes = bytesToGet(m)
  downloads.set(m.id, { bytes, received: 0 })
  changed(m)
  void downloadModel(m, (received) => {
    downloads.set(m.id, { bytes, received })
    changed(m)
  })
    .then(() => {
      downloads.delete(m.id)
      announce()
      if (m.id === chosenModel().id) void ensureWorker().catch(() => {})
    })
    .catch((err: Error) => {
      downloads.delete(m.id)
      failed.set(m.id, err.message)
      announce()
    })
}

export async function prepareSpeech(): Promise<SpeechStatus> {
  const m = chosenModel()
  if (statusOf(m).state === 'ready') void ensureWorker().catch(() => {})
  else download(m)
  return statusOf(m)
}

/** Every model mine can use, and where each stands on this computer. */
export function speechModels(): SpeechModel[] {
  const chosen = chosenModel()
  return MODELS.map((m) => describe(m, chosen))
}

export function speechLanguage() {
  return getSettings().speechLanguage ?? ''
}

/** Use this model from now on, downloading it if it isn't here yet. */
export async function useSpeechModel(id: string): Promise<SpeechStatus> {
  const m = findModel(id)
  if (!m) throw new Error('There’s no speech model like that.')
  if (m.id !== chosenModel().id) {
    setSettings({ speechModel: m.id })
    await restart()
  }
  return prepareSpeech()
}

/** The language to listen for ('' lets a model that can tell work it out). */
export async function setSpeechLanguage(code: string) {
  if (code === speechLanguage()) return
  setSettings({ speechLanguage: code })
  await restart()
}

/** Delete a downloaded model. The one in use stays. */
export function removeSpeechModel(id: string): SpeechModel[] {
  const m = findModel(id)
  if (!m) throw new Error('There’s no speech model like that.')
  if (m.id === chosenModel().id) throw new Error('That’s the speech model in use. Choose another one first.')
  if (downloads.has(m.id)) throw new Error('That one is still downloading.')
  removeModel(m)
  failed.delete(m.id)
  announce()
  return speechModels()
}

/** A different model or language: start the engine again, listening again if it was. */
async function restart() {
  const was = listening
  const w = worker
  if (w) {
    await new Promise<void>((resolve) => {
      w.once('exit', () => resolve())
      w.kill()
    })
  }
  announce()
  if (was && speechStatus().state === 'ready') await startListening().catch(() => {})
}

function ensureWorker(): Promise<void> {
  if (loaded) return loaded
  const m = chosenModel()
  loaded = new Promise<void>((resolve, reject) => {
    const w = utilityProcess.fork(join(__dirname, 'speech.js'), [], { serviceName: 'mine speech' })
    worker = w
    w.on('message', (m: { type: string; id?: number; text?: string; message?: string; state?: VoiceState; seconds?: number }) => {
      if (m.type === 'loaded') resolve()
      else if (m.type === 'voice' && m.state) hands?.onVoice(m.state)
      else if (m.type === 'heard' && m.text) hands?.onHeard({ text: m.text, seconds: m.seconds ?? 0 })
      else if (m.type === 'hearing' && m.text && (listening || dictating)) hands?.onHearing(m.text)
      else if (m.type === 'error' && !m.id && listening) hands?.onVoice('quiet')
      else if (m.type === 'result' && m.id) {
        pending.get(m.id)?.resolve(m.text ?? '')
        pending.delete(m.id)
      } else if (m.type === 'error') {
        const err = new Error(m.message ?? 'Speech failed')
        if (m.id) {
          pending.get(m.id)?.reject(err)
          pending.delete(m.id)
        } else reject(err)
      }
    })
    w.on('exit', () => {
      if (worker === w) {
        worker = undefined
        loaded = undefined
      }
      listening = false
      dictating = false
      for (const p of pending.values()) p.reject(new Error('Speech engine stopped'))
      pending.clear()
      reject(new Error('Speech engine stopped'))
    })
    w.postMessage({ type: 'load', engine: m.engine, config: recognizerConfig(m), language: languageFor(m) })
  })
  return loaded
}

function ask(msg: object): Promise<string> {
  const id = nextId++
  return new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    worker!.postMessage({ ...msg, id })
  })
}

async function ready() {
  if (speechStatus().state !== 'ready') throw new Error('The speech model isn’t downloaded yet.')
  await ensureWorker()
}

export async function transcribe(samples: Float32Array): Promise<string> {
  await ready()
  return ask({ type: 'transcribe', samples })
}

export function onHandsFree(h: Hands) {
  hands = h
}

export async function startListening() {
  await ready()
  worker!.postMessage({ type: 'listen', vad: vadPath() })
  listening = true
}

export function stopListening() {
  listening = false
  worker?.postMessage({ type: 'unlisten' })
}

/** Tap to talk with a streaming model: what's fed from now is one stream, its words so far coming back as onHearing. */
export async function startDictation() {
  await ready()
  if (!modelReady(chosenModel()) || chosenModel().engine !== 'online') throw new Error('This speech model doesn’t stream.')
  worker!.postMessage({ type: 'begin' })
  dictating = true
}

/** The end of tap to talk: the final words. */
export async function endDictation(): Promise<string> {
  if (!dictating || !worker) return ''
  dictating = false
  return ask({ type: 'end' })
}

export function feedSpeech(samples: Float32Array) {
  if (listening || dictating) worker?.postMessage({ type: 'feed', samples })
}

export function stopSpeech() {
  worker?.kill()
}
