import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { app } from 'electron'
import type { SpeechModel } from '@shared/ipc'
import { getSettings } from '../settings'

// The speech models mine can use. Each is an ONNX export for sherpa-onnx on
// Hugging Face, pinned to one revision so the files never change under us, and
// each runs fully on this machine: nothing the person says leaves it.
// Streaming models write the words as they're said; the others once the person
// stops. Silero VAD is shared by all of them, so hands-free listening can tell
// speech from silence.

type File = { name: string; bytes: number }

export type ModelDef = {
  id: string
  label: string
  about: string
  repo: string
  revision: string
  /** online: a streaming transducer. offline: a transducer decoded whole. cohere: Cohere Transcribe, decoded whole. */
  engine: 'online' | 'offline' | 'cohere'
  featureDim: number
  /** It can tell which language it's hearing; otherwise it's told (Settings, Voice). */
  detects: boolean
  languages: string[]
  community?: boolean
  files: File[]
}

const EUROPEAN = ['bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'hr', 'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'uk']
const COHERE = ['en', 'fr', 'de', 'it', 'es', 'pt', 'el', 'nl', 'pl', 'zh', 'ja', 'ko', 'vi', 'ar']

export const MODELS: ModelDef[] = [
  {
    id: 'nemotron-3.5-streaming-160ms-int8',
    label: 'Nemotron 3.5 Streaming',
    about: 'Writes your words as you say them. NVIDIA, 35 languages.',
    repo: 'csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-160ms-int8-2026-06-11',
    revision: 'b3a4dbde84fba1a13cb4270e6730b525ac6a2db6',
    engine: 'online',
    featureDim: 128,
    detects: true,
    languages: [...EUROPEAN, 'ar', 'he', 'hi', 'ja', 'ko', 'no', 'th', 'tr', 'vi', 'zh'],
    files: [
      { name: 'tokens.txt', bytes: 131440 },
      { name: 'decoder.int8.onnx', bytes: 14978075 },
      { name: 'joiner.int8.onnx', bytes: 9504438 },
      { name: 'encoder.int8.onnx', bytes: 657601518 },
    ],
  },
  {
    id: 'kroko-streaming-en',
    label: 'Kroko Streaming',
    about: 'Writes your words as you say them. Small and very quick, English only, less accurate.',
    repo: 'csukuangfj/sherpa-onnx-streaming-zipformer-en-kroko-2025-08-06',
    revision: '572aaf4e2e0c603c3fc2a574d096e755a178faa1',
    engine: 'online',
    featureDim: 80,
    detects: false,
    languages: ['en'],
    files: [
      { name: 'tokens.txt', bytes: 6310 },
      { name: 'decoder.onnx', bytes: 617488 },
      { name: 'joiner.onnx', bytes: 336817 },
      { name: 'encoder.onnx', bytes: 70092599 },
    ],
  },
  {
    id: 'parakeet-tdt-0.6b-v3-int8',
    label: 'Parakeet TDT 0.6B v3',
    about: 'Writes it down when you stop. NVIDIA, 25 European languages.',
    repo: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
    revision: 'ed5d745623472f97cfc2e6c2916ee248798fc5a8',
    engine: 'offline',
    featureDim: 80,
    detects: true,
    languages: EUROPEAN,
    files: [
      { name: 'tokens.txt', bytes: 93939 },
      { name: 'decoder.int8.onnx', bytes: 11845274 },
      { name: 'joiner.int8.onnx', bytes: 6355277 },
      { name: 'encoder.int8.onnx', bytes: 652282294 },
    ],
  },
  {
    id: 'cohere-transcribe-2.0-nano-int8',
    label: 'Cohere Transcribe 2.0 Nano',
    about: 'Writes it down when you stop. Quick and accurate, with punctuation, 14 languages.',
    repo: 'Sporer/sherpa-onnx-cohere-transcribe-2.0-nano-int8',
    revision: '9bff1a1247b6d156ed361deecbebbc644faeba79',
    engine: 'cohere',
    featureDim: 80,
    detects: false,
    languages: COHERE,
    community: true,
    files: [
      { name: 'tokens.txt', bytes: 207432 },
      { name: 'decoder.onnx', bytes: 452998 },
      { name: 'decoder.onnx.data', bytes: 143052800 },
      { name: 'encoder.onnx', bytes: 2434985 },
      { name: 'encoder.onnx.data', bytes: 371791872 },
    ],
  },
  {
    id: 'cohere-transcribe-03-2026-int8',
    label: 'Cohere Transcribe',
    about: 'Writes it down when you stop. Cohere’s full 2B model: big and slower, for the hardest audio. 14 languages.',
    repo: 'csukuangfj2/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01',
    revision: '156a470cf08eefe706a0004f3c52d9ee567ca7a0',
    engine: 'cohere',
    featureDim: 80,
    detects: false,
    languages: COHERE,
    files: [
      { name: 'tokens.txt', bytes: 207437 },
      { name: 'decoder.int8.onnx', bytes: 153250705 },
      { name: 'encoder.int8.onnx', bytes: 3090822 },
      { name: 'encoder.int8.onnx.data', bytes: 2731503072 },
    ],
  },
]

const PARAKEET = 'parakeet-tdt-0.6b-v3-int8'
/** For someone setting up their voice for the first time: the one that writes as they talk. */
const FIRST = 'nemotron-3.5-streaming-160ms-int8'

const VAD = { name: 'silero_vad.onnx', bytes: 643854, url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx' }

const modelsDir = () => join(app.getPath('userData'), 'models')
export const modelDir = (m: ModelDef) => join(modelsDir(), m.id)
const urlOf = (m: ModelDef, f: File) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.name}`

export const modelBytes = (m: ModelDef) => m.files.reduce((n, f) => n + f.bytes, 0)

function sizeOf(p: string) {
  try {
    return statSync(p).size
  } catch {
    return -1
  }
}

export const findModel = (id: string | undefined) => MODELS.find((m) => m.id === id)

export function modelReady(m: ModelDef) {
  const dir = modelDir(m)
  return m.files.every((f) => sizeOf(join(dir, f.name)) === f.bytes)
}

/** The one the person chose; before they've chosen, Parakeet if it's already here (mine used to ship only that), otherwise Nemotron. */
export function chosenModel(): ModelDef {
  const picked = findModel(getSettings().speechModel)
  if (picked) return picked
  const parakeet = findModel(PARAKEET)!
  return modelReady(parakeet) ? parakeet : findModel(FIRST)!
}

/** The language a model is told to listen for: the person's choice if it knows it, otherwise its own detection, or English. */
export function languageFor(m: ModelDef): string {
  const want = getSettings().speechLanguage
  if (want && m.languages.includes(want)) return want
  return m.detects ? '' : m.languages.includes('en') ? 'en' : m.languages[0]
}

// Silero VAD lived in Parakeet's folder before there was a choice of models
const vadPlaces = () => [join(modelsDir(), VAD.name), join(modelsDir(), PARAKEET, VAD.name)]
export const vadPath = () => vadPlaces().find((p) => sizeOf(p) === VAD.bytes) ?? vadPlaces()[0]
const vadReady = () => vadPlaces().some((p) => sizeOf(p) === VAD.bytes)

/** What's left to download for this model, VAD included. */
export const bytesToGet = (m: ModelDef) => (modelReady(m) ? 0 : modelBytes(m)) + (vadReady() ? 0 : VAD.bytes)

export function describe(m: ModelDef, chosen: ModelDef): SpeechModel {
  return {
    id: m.id,
    label: m.label,
    about: m.about,
    streaming: m.engine === 'online',
    bytes: modelBytes(m),
    languages: m.languages,
    detects: m.detects,
    community: !!m.community,
    source: `huggingface.co/${m.repo}`,
    downloaded: modelReady(m),
    chosen: m.id === chosen.id,
  }
}

/** The recognizer config the worker builds, with every path filled in. */
export function recognizerConfig(m: ModelDef) {
  const dir = modelDir(m)
  const has = (name: string) => m.files.some((f) => f.name === name)
  const pick = (part: string) => join(dir, has(`${part}.int8.onnx`) ? `${part}.int8.onnx` : `${part}.onnx`)
  const common = { tokens: join(dir, 'tokens.txt'), numThreads: 4, provider: 'cpu', debug: 0 }
  const featConfig = { sampleRate: 16000, featureDim: m.featureDim }
  const transducer = { encoder: pick('encoder'), decoder: pick('decoder'), joiner: pick('joiner') }
  if (m.engine === 'online') return { featConfig, modelConfig: { transducer, ...common } }
  if (m.engine === 'cohere')
    return { featConfig, modelConfig: { cohereTranscribe: { encoder: pick('encoder'), decoder: pick('decoder'), usePunct: 1, useItn: 1 }, ...common } }
  return { featConfig, modelConfig: { transducer, modelType: 'nemo_transducer', ...common } }
}

async function fetchTo(url: string, target: string, bytes: number, name: string, count: Transform) {
  const part = target + '.part'
  if (existsSync(part)) rmSync(part)
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Download failed for ${name} (${res.status})`)
  await pipeline(Readable.fromWeb(res.body as WebReadableStream), count, createWriteStream(part))
  if (sizeOf(part) !== bytes) throw new Error(`${name} came down incomplete. Try again.`)
  renameSync(part, target)
}

export async function downloadModel(m: ModelDef, onProgress: (received: number) => void) {
  const dir = modelDir(m)
  mkdirSync(dir, { recursive: true })
  let done = 0
  let last = 0
  const counter = () =>
    new Transform({
      transform(chunk: Buffer, _enc, cb) {
        done += chunk.length
        const now = Date.now()
        if (now - last > 120) {
          last = now
          onProgress(done)
        }
        cb(null, chunk)
      },
    })

  if (!vadReady()) {
    await fetchTo(VAD.url, vadPlaces()[0], VAD.bytes, VAD.name, counter())
    onProgress(done)
  }
  for (const f of m.files) {
    const target = join(dir, f.name)
    if (sizeOf(target) === f.bytes) continue
    await fetchTo(urlOf(m, f), target, f.bytes, f.name, counter())
    onProgress(done)
  }
}

/** Delete a downloaded model's files. */
export function removeModel(m: ModelDef) {
  const dir = modelDir(m)
  for (const f of m.files) rmSync(join(dir, f.name), { force: true })
  for (const f of m.files) rmSync(join(dir, f.name + '.part'), { force: true })
  // Parakeet's folder may still hold the shared VAD from before
  if (m.id !== PARAKEET) rmSync(dir, { recursive: true, force: true })
}
