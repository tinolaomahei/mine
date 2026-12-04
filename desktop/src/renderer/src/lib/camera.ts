// The webcam. Only the window ever opens it: for stills (an agent's
// camera_still, asked by main, and the person's @camera) and for widgets that
// show it. A widget's sandbox can't have the camera, so the window hands it
// the video as a stream of frames, which the widget's bridge turns back into a
// MediaStream (main/widgets.ts, mine.camera). The sandbox stays as it is, and
// the camera is on only while a still is taken or a widget shows it.

/** The cameras this computer has, by name. Names are empty until the camera has been allowed once. */
export async function listCameras(): Promise<string[]> {
  const all = await navigator.mediaDevices.enumerateDevices()
  return [...new Set(all.filter((d) => d.kind === 'videoinput' && d.label).map((d) => d.label))]
}

/** The camera the person chose (by name), or the system's default. */
export async function openCamera(name?: string, video: MediaTrackConstraints = { width: { ideal: 1920 }, height: { ideal: 1080 } }): Promise<MediaStream> {
  try {
    if (name) {
      const d = (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'videoinput' && x.label === name)
      if (d) return await navigator.mediaDevices.getUserMedia({ video: { ...video, deviceId: { exact: d.deviceId } } })
    }
    return await navigator.mediaDevices.getUserMedia({ video })
  } catch (err) {
    const e = err as DOMException
    if (e.name === 'NotFoundError') throw new Error('There’s no camera on this computer.')
    if (e.name === 'NotReadableError') throw new Error('The camera is in use by something else.')
    throw new Error(`The camera wouldn’t open: ${e.message}`)
  }
}

// Chromium's, not yet in TypeScript's DOM types
declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number })
  readonly readable: ReadableStream<VideoFrame>
}

/** Only these reach getUserMedia from a widget: never a device id, so it can't pick another camera. */
const SHAPE = ['width', 'height', 'frameRate', 'aspectRatio', 'facingMode'] as const

/**
 * Live video for a widget: a port that carries the camera's frames as
 * ImageBitmaps, one at a time. (A sandboxed widget is its own agent cluster,
 * so Chromium won't hand it a MediaStreamTrack or VideoFrames; bitmaps do
 * cross.) The widget answers each frame with "next" when it's ready for
 * another, and "stop" when it's done. The camera stays on until then, or until
 * stop(): the widget's frame stops every feed it opened when it goes.
 */
export async function cameraFeed(asked: unknown): Promise<{ port: MessagePort; stop: () => void }> {
  const raw = (asked && typeof asked === 'object' ? asked : {}) as Record<string, unknown>
  const shape = Object.fromEntries(SHAPE.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]])) as MediaTrackConstraints
  const { camera } = await window.mine.settings.get()
  const stream = await openCamera(camera, Object.keys(shape).length ? shape : { width: { ideal: 1280 }, height: { ideal: 720 } })
  const track = stream.getVideoTracks()[0]
  // a small buffer: while the widget is busy, older frames are dropped
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 }).readable.getReader()
  const { port1, port2 } = new MessageChannel()
  let on = true
  const stop = () => {
    if (!on) return
    on = false
    track.stop()
    void reader.cancel().catch(() => {})
    port1.close()
  }
  const send = async () => {
    if (!on) return
    let frame: VideoFrame | undefined
    try {
      const r = await reader.read()
      frame = r.value
      if (r.done || !frame) return stop()
      const bitmap = await createImageBitmap(frame)
      if (on) port1.postMessage({ bitmap, ts: frame.timestamp }, [bitmap])
      else bitmap.close()
    } catch {
      stop()
    } finally {
      frame?.close()
    }
  }
  port1.onmessage = (e) => (e.data === 'next' ? void send() : stop())
  void send()
  return { port: port2, stop }
}

/** The microphones this computer has, by name. Names are empty until the mic has been allowed once. */
export async function listMicrophones(): Promise<string[]> {
  const all = await navigator.mediaDevices.enumerateDevices()
  // "default" and "communications" are Windows' aliases for real devices, listed again
  return [...new Set(all.filter((d) => d.kind === 'audioinput' && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d) => d.label))]
}

/** The microphone the person chose in Settings (by name), or the system's default. For voice and widgets alike. */
export async function openMicrophone(audio: MediaTrackConstraints = {}): Promise<MediaStream> {
  const { microphone } = await window.mine.settings.get()
  try {
    if (microphone) {
      const d = (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'audioinput' && x.label === microphone)
      if (d) return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: d.deviceId } } })
    }
    return await navigator.mediaDevices.getUserMedia({ audio: Object.keys(audio).length ? audio : true })
  } catch (err) {
    const e = err as DOMException
    if (e.name === 'NotFoundError') throw new Error('There’s no microphone on this computer.')
    if (e.name === 'NotReadableError') throw new Error('The microphone is in use by something else.')
    if (e.name === 'NotAllowedError') throw new Error('mine can’t hear you. Allow microphone access for desktop apps in your system privacy settings.')
    throw new Error(`The microphone wouldn’t open: ${e.message}`)
  }
}

// Chromium's audio side of the same, read as AudioData
declare class AudioTrackProcessor {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number })
  readonly readable: ReadableStream<AudioData>
}

/**
 * Live sound for a widget whose widget.json says "microphone": true: a port
 * that carries the chosen mic's samples as raw f32-planar buffers (AudioData,
 * like VideoFrames, won't cross into the sandbox). Sound is pushed as it comes,
 * so recordings keep in time. The mic stays on until the widget says "stop" or
 * stop() runs, as its frame goes.
 */
export async function micFeed(asked: unknown): Promise<{ port: MessagePort; stop: () => void }> {
  const raw = (asked && typeof asked === 'object' ? asked : {}) as Record<string, unknown>
  const audio: MediaTrackConstraints = {}
  for (const k of ['echoCancellation', 'noiseSuppression', 'autoGainControl'] as const) if (typeof raw[k] === 'boolean') audio[k] = raw[k] as boolean
  if (raw.channelCount === 1 || raw.channelCount === 2) audio.channelCount = raw.channelCount
  const stream = await openMicrophone(audio)
  const track = stream.getAudioTracks()[0]
  const Processor = MediaStreamTrackProcessor as unknown as typeof AudioTrackProcessor
  const reader = new Processor({ track }).readable.getReader()
  const { port1, port2 } = new MessageChannel()
  let on = true
  const stop = () => {
    if (!on) return
    on = false
    track.stop()
    void reader.cancel().catch(() => {})
    port1.close()
  }
  port1.onmessage = (e) => e.data === 'stop' && stop()
  void (async () => {
    while (on) {
      let chunk: AudioData | undefined
      try {
        const r = await reader.read()
        chunk = r.value
        if (r.done || !chunk) return stop()
        const frames = chunk.numberOfFrames
        const channels = chunk.numberOfChannels
        const pcm = new Float32Array(frames * channels)
        for (let c = 0; c < channels; c++) chunk.copyTo(pcm.subarray(c * frames, (c + 1) * frames), { planeIndex: c, format: 'f32-planar' })
        if (on) port1.postMessage({ pcm: pcm.buffer, rate: chunk.sampleRate, frames, channels, ts: chunk.timestamp }, [pcm.buffer])
      } catch {
        return stop()
      } finally {
        chunk?.close()
      }
    }
  })()
  return { port: port2, stop }
}

/** A still as PNG bytes. */
export async function captureStill(): Promise<Uint8Array> {
  const { camera } = await window.mine.settings.get()
  const stream = await openCamera(camera)
  try {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()
    // cameras start dark: give the exposure a moment to settle
    await new Promise((r) => setTimeout(r, 700))
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
    if (!blob) throw new Error('Couldn’t take a still.')
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    stream.getTracks().forEach((t) => t.stop())
  }
}

/** Answer main when it asks for a still for an agent. Call once, from the app. */
export function answerCaptures() {
  return window.mine.camera.onCapture(async (id) => {
    try {
      await window.mine.camera.captured(id, await captureStill())
    } catch (err) {
      await window.mine.camera.captured(id, null, (err as Error).message)
    }
  })
}
