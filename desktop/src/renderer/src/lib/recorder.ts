// Records the microphone (the one chosen in Settings) as 16kHz mono Float32, which is what the speech models expect.

import { openMicrophone } from './camera'

const RATE = 16000
// a safety stop for a mic left on, not a limit on talking: ten minutes is about 38MB of audio
const MAX_SECONDS = 600

type Frame = (samples: Float32Array, rms: number) => void

async function openMic(onFrame: Frame): Promise<() => Promise<void>> {
  const stream = await openMicrophone({ channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true })
  const ctx = new AudioContext({ sampleRate: RATE })
  try {
    await ctx.audioWorklet.addModule(new URL('recorder-worklet.js', document.baseURI).href)
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop())
    await ctx.close()
    throw err
  }
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'mine-recorder')
  node.port.onmessage = (e: MessageEvent<{ samples: Float32Array; rms: number }>) => onFrame(e.data.samples, e.data.rms)
  source.connect(node)
  return async () => {
    node.port.close()
    node.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    if (ctx.state !== 'closed') await ctx.close()
  }
}

// speech sits around 0.02–0.2 rms; map it onto 0..1 with a soft curve
export const levelOf = (rms: number) => Math.min(1, Math.sqrt(rms * 6))

export class Recorder {
  private close?: () => Promise<void>
  private chunks: Float32Array[] = []
  private length = 0

  constructor(
    private onLevel: (level: number) => void,
    private onLimit: () => void,
    /** Each stretch of audio as it comes, for a streaming model to write the words as they're said. */
    private onChunk?: (samples: Float32Array) => void,
  ) {}

  async start() {
    this.close = await openMic((samples, rms) => {
      this.onChunk?.(samples)
      this.chunks.push(samples)
      this.length += samples.length
      this.onLevel(levelOf(rms))
      if (this.length >= RATE * MAX_SECONDS) this.onLimit()
    })
  }

  /** Everything heard so far, without stopping. */
  snapshot(): Float32Array {
    const out = new Float32Array(this.length)
    let o = 0
    for (const c of this.chunks) {
      out.set(c, o)
      o += c.length
    }
    return out
  }

  /** Stop and return everything heard. */
  async stop(): Promise<Float32Array> {
    await this.teardown()
    const out = this.snapshot()
    this.chunks = []
    this.length = 0
    return out
  }

  async cancel() {
    await this.teardown()
    this.chunks = []
    this.length = 0
  }

  private async teardown() {
    await this.close?.()
    this.close = undefined
    this.onLevel(0)
  }
}

/** The microphone, always on: every stretch of audio goes to onChunk as it arrives. */
export class MicStream {
  private close?: () => Promise<void>

  constructor(
    private onChunk: (samples: Float32Array) => void,
    private onLevel: (level: number) => void,
  ) {}

  async start() {
    this.close = await openMic((samples, rms) => {
      this.onChunk(samples)
      this.onLevel(levelOf(rms))
    })
  }

  async stop() {
    await this.close?.()
    this.close = undefined
    this.onLevel(0)
  }
}

export const seconds = (samples: Float32Array) => samples.length / RATE
