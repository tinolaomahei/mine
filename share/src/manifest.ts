import { blobText } from './blobs'
import { type Env, HEX, Refused } from './util'

// A manifest describes one version of one screen, and is a blob like every
// other file. It's checked before a share points at it, so the viewer can
// trust its shape.

export const WIDGET_ID = /^[a-z0-9][a-z0-9-]{0,47}(\.native)?$/
export const COLLECTION = /^[a-z0-9][a-z0-9_-]{0,47}$/
export const FILE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
export const KEPT_PATH = /^\/_files\/([a-z0-9][a-z0-9_-]{0,47})\/([A-Za-z0-9._-]{1,200})$/

export const MEDIA = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|video\/(mp4|webm|ogg)|audio\/(mpeg|mp4|aac|wav|ogg|flac|webm))$/

export type Item = { id: string; widget: string; x: number; y: number; w: number; h: number; props: Record<string, unknown> }
export type SharedWidget = { title: string; files: Record<string, string>; data: Record<string, string>; placeholder?: boolean }
export type Kept = { blob: string; type: string; bytes: number }

export type Manifest = {
  mineShare: 1
  name: string
  pushedAt: number
  theme: string
  items: Item[]
  widgets: Record<string, SharedWidget>
  files: Record<string, Kept>
}

const MAX_ITEMS = 200
const MAX_FILES = 60

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function bad(why: string): never {
  throw new Refused(400, `That manifest isn’t right: ${why}`)
}

function hashMap(v: unknown, key: RegExp, what: string, max: number) {
  if (v === undefined) return {}
  if (!isObj(v)) bad(`${what} isn’t an object.`)
  const out: Record<string, string> = {}
  const entries = Object.entries(v)
  if (entries.length > max) bad(`${what} has more than ${max}.`)
  for (const [k, h] of entries) {
    if (!key.test(k) || k.split('/').some((p) => p === '.' || p === '..')) bad(`“${k.slice(0, 80)}” in ${what} isn’t a name the share takes.`)
    if (typeof h !== 'string' || !HEX.test(h)) bad(`${what} “${k}” isn’t a SHA-256.`)
    out[k] = h
  }
  return out
}

const cell = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min
}

function checkItem(v: unknown, widgets: Record<string, SharedWidget>): Item {
  if (!isObj(v)) bad('an item isn’t an object.')
  const widget = String(v.widget ?? '')
  if (!widgets[widget]) bad(`item “${String(v.id).slice(0, 40)}” shows a widget the manifest doesn’t list.`)
  const id = String(v.id ?? '').slice(0, 80)
  if (!id) bad('an item has no id.')
  return { id, widget, x: cell(v.x, 0, 11), y: cell(v.y, 0, 500), w: cell(v.w, 1, 12), h: cell(v.h, 1, 24), props: isObj(v.props) ? v.props : {} }
}

function checkWidget(name: string, v: unknown): SharedWidget {
  if (!WIDGET_ID.test(name)) bad(`“${name.slice(0, 60)}” isn’t a widget name.`)
  if (!isObj(v)) bad(`widget “${name}” isn’t an object.`)
  const files = hashMap(v.files, FILE_PATH, `${name}’s files`, MAX_FILES)
  const placeholder = v.placeholder === true
  if (!placeholder && !files['index.html']) bad(`widget “${name}” has no index.html.`)
  return { title: String(v.title ?? name).slice(0, 120), files: placeholder ? {} : files, data: hashMap(v.data, COLLECTION, `${name}’s data`, 50), ...(placeholder ? { placeholder } : {}) }
}

function checkKept(path: string, v: unknown): Kept {
  if (!KEPT_PATH.test(path)) bad(`“${path.slice(0, 80)}” isn’t a /_files/<collection>/<name> path.`)
  if (!isObj(v) || typeof v.blob !== 'string' || !HEX.test(v.blob)) bad(`“${path}” has no blob.`)
  const type = String(v.type ?? '').toLowerCase()
  if (!MEDIA.test(type)) bad(`“${path}” isn’t a picture, video or sound.`)
  return { blob: v.blob, type, bytes: Math.max(0, Number(v.bytes) || 0) }
}

/** A manifest, checked, from its JSON text. */
export function parseManifest(text: string): Manifest {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    bad('it isn’t JSON.')
  }
  if (!isObj(raw) || raw.mineShare !== 1) bad('it doesn’t say "mineShare": 1.')
  if (typeof raw.theme !== 'string' || !HEX.test(raw.theme)) bad('its theme isn’t a SHA-256.')
  if (!isObj(raw.widgets)) bad('it has no widgets.')
  const widgets = Object.fromEntries(Object.entries(raw.widgets).map(([k, w]) => [k, checkWidget(k, w)]))
  if (!Array.isArray(raw.items) || raw.items.length > MAX_ITEMS) bad(`its items aren’t a list of up to ${MAX_ITEMS}.`)
  const items = raw.items.map((i) => checkItem(i, widgets))
  const files = Object.fromEntries(Object.entries(isObj(raw.files) ? raw.files : {}).map(([k, f]) => [k, checkKept(k, f)]))
  return { mineShare: 1, name: String(raw.name ?? '').slice(0, 120), pushedAt: Number(raw.pushedAt) || 0, theme: raw.theme, items, widgets, files }
}

/** Every blob a manifest names, the theme first. */
export function blobsOf(m: Manifest): string[] {
  const all = [m.theme]
  for (const w of Object.values(m.widgets)) all.push(...Object.values(w.files), ...Object.values(w.data))
  for (const f of Object.values(m.files)) all.push(f.blob)
  return [...new Set(all)]
}

const cache = new Map<string, Manifest>()

/** A stored manifest by its hash. Manifests never change, so each is read once per isolate. */
export async function loadManifest(env: Env, hex: string): Promise<Manifest | null> {
  const have = cache.get(hex)
  if (have) return have
  const text = await blobText(env, hex, 2 * 1024 * 1024)
  if (text === null) return null
  const m = parseManifest(text)
  if (cache.size > 200) cache.clear()
  cache.set(hex, m)
  return m
}
