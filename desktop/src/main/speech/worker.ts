// Utility process: holds the speech recognizer and decodes audio on request.
// Kept out of the main process because decoding is synchronous and heavy.
//
// A streaming model (engine 'online') takes the audio as it comes and has the
// words so far at every moment: those go out as 'hearing' while the person
// talks, and the same stream gives the final text when they stop. The other
// models only decode a finished stretch of speech, so they write it down once
// the person stops, with nothing shown before.

import { createRequire } from 'node:module'

type Engine = 'online' | 'offline' | 'cohere'

type Msg =
  | { type: 'load'; engine: Engine; config: object; language: string }
  | { type: 'transcribe'; id: number; samples: Float32Array }
  | { type: 'listen'; vad: string }
  | { type: 'feed'; samples: Float32Array }
  | { type: 'unlisten' }
  | { type: 'begin' }
  | { type: 'end'; id: number }

type Segment = { start: number; samples: Float32Array }
type Vad = { acceptWaveform(s: Float32Array): void; isEmpty(): boolean; isDetected(): boolean; front(external?: boolean): Segment; pop(): void; flush(): void; reset(): void }
type VadClass = new (config: object, bufferSeconds: number) => Vad
type Wave = { samples: Float32Array; sampleRate: number }
type OnlineStream = { acceptWaveform(w: Wave): void; inputFinished(): void; setOption(k: string, v: string): void }
type Online = { createStream(): OnlineStream; isReady(s: OnlineStream): boolean; decode(s: OnlineStream): void; getResult(s: OnlineStream): { text?: string } }
type OfflineStream = { acceptWaveform(w: Wave): void; setOption(k: string, v: string): void }
type Offline = { createStream(): OfflineStream; decode(s: OfflineStream): void; getResult(s: OfflineStream): { text?: string } }

const RATE = 16000
const WINDOW = 512
const MIN_SECONDS = 0.35
const FILLER = /^(u+m+|u+h+|h+m+|m+|a+h+|o+h+|e+r+m*)[.!?,]*$/i
// a streaming model holds back its last few frames until more audio comes; this much silence lets them out
// (Kroko still drops the last word at 0.6 s)
const TAIL = new Float32Array(RATE * 1)
const PREROLL = RATE * 0.5

const nodeRequire = createRequire(__filename)
let online: Online | undefined
let offline: Offline | undefined
let language = ''

let vad: Vad | undefined
let pending = new Float32Array(0)
let speaking = false

// hands-free with a streaming model: the stream for what the person is saying now
let live: OnlineStream | undefined
let liveText = ''
let silent = 0 // samples since the VAD last heard speech, while a stream is open
let recent: Float32Array[] = [] // the last half second, so a stream starts with the first word
let recentLength = 0

// tap to talk with a streaming model
let tap: OnlineStream | undefined
let tapText = ''

function load(engine: Engine, config: object, lang: string) {
  const sherpa = nodeRequire('sherpa-onnx-node')
  language = lang
  if (engine === 'online') online = new sherpa.OnlineRecognizer(config)
  else offline = new sherpa.OfflineRecognizer(config)
}

function openStream(): OnlineStream {
  const s = online!.createStream()
  // multilingual Nemotron detects the language when it isn't set; English-only models ignore it
  if (language) s.setOption('language', language)
  return s
}

/** Give a streaming model more audio and return its words so far. */
function push(s: OnlineStream, samples: Float32Array) {
  s.acceptWaveform({ samples, sampleRate: RATE })
  while (online!.isReady(s)) online!.decode(s)
  return String(online!.getResult(s).text ?? '').trim()
}

/** No more audio: let out the last words and return the whole of it. */
function finish(s: OnlineStream) {
  s.acceptWaveform({ samples: TAIL, sampleRate: RATE })
  s.inputFinished()
  while (online!.isReady(s)) online!.decode(s)
  return String(online!.getResult(s).text ?? '').trim()
}

function decode(samples: Float32Array) {
  if (online) {
    const s = openStream()
    s.acceptWaveform({ samples, sampleRate: RATE })
    return finish(s)
  }
  if (!offline) throw new Error('Speech model is not loaded')
  const stream = offline.createStream()
  // Cohere Transcribe has to be told the language
  if (language) stream.setOption('language', language)
  stream.acceptWaveform({ samples, sampleRate: RATE })
  offline.decode(stream)
  return String(offline.getResult(stream).text ?? '').trim()
}

const said = (text: string) => !!text && !FILLER.test(text)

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
  live = undefined
  liveText = ''
  silent = 0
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

/** Hands-free with a streaming model: open a stream when the person starts talking, and keep it fed. */
function stream(samples: Float32Array) {
  if (!live && !speaking) {
    recent.push(samples)
    recentLength += samples.length
    while (recentLength - recent[0].length >= PREROLL) recentLength -= recent.shift()!.length
    return
  }
  if (!live) {
    live = openStream()
    liveText = ''
    samples = joined([...recent, samples], recentLength + samples.length)
    recent = []
    recentLength = 0
  }
  // a short gap mid-sentence keeps the stream going; a real pause ends in a
  // segment (and finishes it) well before this runs out. A blip too short for
  // the VAD to call speech never makes a segment, so it's dropped here.
  silent = speaking ? 0 : silent + samples.length
  if (silent >= RATE * 1.5) return void forget()
  const text = push(live, samples)
  if (text !== liveText) {
    liveText = text
    if (said(text)) post({ type: 'hearing', text })
  }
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
  const enough = segment.samples.length >= RATE * MIN_SECONDS
  if (online) {
    // the stream has had every word already; finishing it only lets out the last few
    const s = live
    live = undefined
    liveText = ''
    silent = 0
    if (!s || !enough) return
    const text = finish(s)
    if (said(text)) post({ type: 'heard', text, seconds: segment.samples.length / RATE })
    return
  }
  if (!enough) return
  post({ type: 'voice', state: 'decoding' })
  const text = decode(segment.samples)
  post({ type: 'voice', state: 'quiet' })
  if (said(text)) post({ type: 'heard', text, seconds: segment.samples.length / RATE })
}

function feed(samples: Float32Array) {
  if (tap) {
    const text = push(tap, samples)
    if (text !== tapText) {
      tapText = text
      if (said(text)) post({ type: 'hearing', text })
    }
    return
  }
  if (!vad) return
  append(samples)
  let used = 0
  while (pending.length - used >= WINDOW) {
    vad.acceptWaveform(pending.subarray(used, used + WINDOW))
    used += WINDOW
  }
  pending = pending.slice(used)
  setSpeaking(vad.isDetected())
  if (online) stream(samples)
  while (!vad.isEmpty()) {
    const segment = vad.front(false)
    vad.pop()
    heard(segment)
  }
}

/** Tap to talk with a streaming model: everything fed until 'end' is one stream. */
function begin() {
  if (!online) throw new Error('This speech model doesn’t stream')
  tap = openStream()
  tapText = ''
}

function end() {
  const s = tap
  tap = undefined
  tapText = ''
  return s ? finish(s) : ''
}

process.parentPort.on('message', (e: { data: Msg }) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      load(msg.engine, msg.config, msg.language)
      post({ type: 'loaded' })
    } else if (msg.type === 'transcribe') post({ type: 'result', id: msg.id, text: decode(msg.samples) })
    else if (msg.type === 'listen') listen(msg.vad)
    else if (msg.type === 'feed') feed(msg.samples)
    else if (msg.type === 'unlisten') unlisten()
    else if (msg.type === 'begin') begin()
    else if (msg.type === 'end') post({ type: 'result', id: msg.id, text: end() })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message })
  }
})
