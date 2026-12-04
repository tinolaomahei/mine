// Utility process: holds the Parakeet recognizer and decodes audio on request.
// Kept out of the main process because decoding is synchronous and heavy.

import { join } from 'node:path'
import { createRequire } from 'node:module'

type Msg =
  | { type: 'load'; dir: string }
  | { type: 'transcribe'; id: number; samples: Float32Array }
  | { type: 'listen'; vad: string }
  | { type: 'feed'; samples: Float32Array }
  | { type: 'unlisten' }

type Segment = { start: number; samples: Float32Array }
type Vad = { acceptWaveform(s: Float32Array): void; isEmpty(): boolean; isDetected(): boolean; front(external?: boolean): Segment; pop(): void; flush(): void; reset(): void }
type VadClass = new (config: object, bufferSeconds: number) => Vad

const RATE = 16000
const WINDOW = 512
const MIN_SECONDS = 0.35
const FILLER = /^(u+m+|u+h+|h+m+|m+|a+h+|o+h+|e+r+m*)[.!?,]*$/i

const nodeRequire = createRequire(__filename)
let recognizer: any // sherpa-onnx-node ships no types
let vad: Vad | undefined
let pending = new Float32Array(0)
let speaking = false

// While the person talks, what they've said so far is decoded every so often
// and posted as 'hearing', so the window can show their words as they come.
// The VAD's segment still makes the final text; this is only a preview.
const PREROLL = RATE * 0.5
let recent: Float32Array[] = [] // the last half second, so a preview starts with the first word
let recentLength = 0
let live: Float32Array[] = []
let liveLength = 0
let silent = 0 // samples since the VAD last heard speech, while a preview is open
let lastPreview = 0
let previewGap = RATE * 0.6

function load(dir: string) {
  const sherpa = nodeRequire('sherpa-onnx-node')
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(dir, 'encoder.int8.onnx'),
        decoder: join(dir, 'decoder.int8.onnx'),
        joiner: join(dir, 'joiner.int8.onnx'),
      },
      tokens: join(dir, 'tokens.txt'),
      numThreads: 4,
      provider: 'cpu',
      debug: 0,
      modelType: 'nemo_transducer',
    },
  })
}

function decode(samples: Float32Array) {
  if (!recognizer) throw new Error('Speech model is not loaded')
  const stream = recognizer.createStream()
  stream.acceptWaveform({ samples, sampleRate: RATE })
  recognizer.decode(stream)
  return String(recognizer.getResult(stream).text ?? '').trim()
}

function listen(model: string) {
  const { Vad: VadCtor } = nodeRequire('sherpa-onnx-node') as { Vad: VadClass }
  vad = new VadCtor(
    {
      sileroVad: { model, threshold: 0.5, minSilenceDuration: 0.7, minSpeechDuration: 0.25, windowSize: WINDOW, maxSpeechDuration: 30 },
      sampleRate: RATE,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    60,
  )
  pending = new Float32Array(0)
  speaking = false
  forget()
}

function unlisten() {
  vad = undefined
  pending = new Float32Array(0)
  setSpeaking(false)
  forget()
}

function forget() {
  recent = []
  recentLength = 0
  endLive()
}

function endLive() {
  live = []
  liveLength = 0
  silent = 0
  lastPreview = 0
  previewGap = RATE * 0.6
}

function joined(parts: Float32Array[], length: number) {
  const out = new Float32Array(length)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** Keep the audio for a preview, and decode it again once enough more has come in. */
function preview(samples: Float32Array) {
  if (!speaking && liveLength) {
    // a short gap mid-sentence keeps the preview going; a real pause ends in a
    // segment (and endLive) well before this runs out
    live.push(samples)
    liveLength += samples.length
    silent += samples.length
    if (silent < RATE * 1.5) return
    endLive()
  }
  if (!speaking) {
    recent.push(samples)
    recentLength += samples.length
    while (recentLength - recent[0].length >= PREROLL) recentLength -= recent.shift()!.length
    return
  }
  if (!liveLength) {
    live = recent
    liveLength = recentLength
    recent = []
    recentLength = 0
  }
  silent = 0
  live.push(samples)
  liveLength += samples.length
  if (liveLength - lastPreview < previewGap || liveLength < RATE * MIN_SECONDS) return
  lastPreview = liveLength
  const began = Date.now()
  const text = decode(joined(live, liveLength))
  // a long stretch takes longer to decode; space previews out so the mic never falls behind
  previewGap = Math.max(RATE * 0.6, ((Date.now() - began) / 1000) * RATE * 2)
  if (text && !FILLER.test(text)) post({ type: 'hearing', text })
}

const post = (m: object) => process.parentPort.postMessage(m)

function setSpeaking(on: boolean) {
  if (on === speaking) return
  speaking = on
  post({ type: 'voice', state: on ? 'speaking' : 'quiet' })
}

function append(samples: Float32Array) {
  const next = new Float32Array(pending.length + samples.length)
  next.set(pending)
  next.set(samples, pending.length)
  pending = next
}

function heard(segment: Segment) {
  if (segment.samples.length < RATE * MIN_SECONDS) return
  post({ type: 'voice', state: 'decoding' })
  const text = decode(segment.samples)
  post({ type: 'voice', state: 'quiet' })
  if (text && !FILLER.test(text)) post({ type: 'heard', text, seconds: segment.samples.length / RATE })
}

function feed(samples: Float32Array) {
  if (!vad) return
  append(samples)
  let used = 0
  while (pending.length - used >= WINDOW) {
    vad.acceptWaveform(pending.subarray(used, used + WINDOW))
    used += WINDOW
  }
  pending = pending.slice(used)
  setSpeaking(vad.isDetected())
  preview(samples)
  while (!vad.isEmpty()) {
    const segment = vad.front(false)
    vad.pop()
    endLive()
    heard(segment)
  }
}

process.parentPort.on('message', (e: { data: Msg }) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      load(msg.dir)
      process.parentPort.postMessage({ type: 'loaded' })
    } else if (msg.type === 'transcribe') {
      process.parentPort.postMessage({ type: 'result', id: msg.id, text: decode(msg.samples) })
    } else if (msg.type === 'listen') listen(msg.vad)
    else if (msg.type === 'feed') feed(msg.samples)
    else if (msg.type === 'unlisten') unlisten()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    process.parentPort.postMessage({ type: 'error', id: 'id' in msg ? msg.id : undefined, message })
  }
})
