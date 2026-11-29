// Collections: a named set of the person's things (screens, widgets, themes,
// connections) that moves as one. It exports to a single JSON file and imports
// back, here or on someone else's computer. Nothing secret ever goes in the
// file: no tokens, no typed-in values, no approvals. What it brings in that
// can run (widgets, syncs) waits for the person's OK like anything else.
//
// The file is an open format, mine.json, meant to be published: on a personal
// site (example.com/mine.json), or in a team's repo as the standard setup every
// developer and their agent starts from. The spec is spec/mine-json.md and the
// JSON Schema is landing/public/schema/v1/mine.json (served at SCHEMA_URL).

import type { Screen } from './widgets'

export type CollectionKind = 'screen' | 'widget' | 'theme' | 'connection'

export type CollectionItem = { kind: CollectionKind; id: string }

export type Collection = {
  id: string
  name: string
  items: CollectionItem[]
  createdAt: number
  updatedAt: number
}

export const COLLECTION_ID = /^[a-z0-9][a-z0-9-]{0,47}$/
export const KINDS: CollectionKind[] = ['screen', 'widget', 'theme', 'connection']

/** The JSON Schema every exported file names, so editors and other tools can check one. */
export const SCHEMA_URL = 'https://mine.computer/schema/v1/mine.json'

/** One file inside an exported widget: text as it is, anything else in base64. */
export type PackedFile = { path: string; text?: string; base64?: string }

export type PackedSource = { title: string; what: string; call: unknown; every: number; into: string; pick?: unknown }

export type PackedConnection = {
  /** One of mine's own services; otherwise the way and steps say how to connect. */
  service?: string
  wayIndex?: number
  name: string
  colour?: string
  why?: string
  way?: unknown
  steps?: unknown[]
  opens?: string[]
  /** A data: image, for one that isn't in mine's catalogue. */
  logo?: string
  sources: PackedSource[]
}

/** What an exported collection file holds. */
export type CollectionFile = {
  $schema?: string
  mine: 'collection'
  version: 1
  exportedAt: string
  name: string
  /** What it's for, in a sentence or two. */
  description?: string
  screens: { name: string; theme?: string; items: { widget: string; x: number; y: number; w: number; h: number; props?: Record<string, unknown> }[] }[]
  /** The person's own widgets, files and all. mine's own are named in screens and `native`. */
  widgets: { name: string; files: PackedFile[] }[]
  themes: { id?: string; name: string; description: string; theme: unknown }[]
  connections: PackedConnection[]
  /** mine's own widgets and themes it names, by id. They come with mine, so only the name travels. */
  native: { widgets: string[]; themes: string[] }
}

export type ImportResult = {
  collection: Collection
  /** New screens for the window to add. */
  screens: Screen[]
  /** What needs the person: widgets and syncs to approve, connections to finish. */
  waiting: { widgets: number; sources: number; connections: number }
  notes: string[]
  /** Where it came from, when it came from a link: the site's address. */
  from?: string
}

/** What an export would put in the file, for the person to see before it's saved. */
export type ExportPreview = {
  name: string
  screens: string[]
  widgets: string[]
  themes: string[]
  connections: string[]
  /** Each sync, as the person would read it. Commands are shown in full. */
  syncs: { title: string; runs?: string }[]
  /** Things worth a second look before publishing it. */
  notes: string[]
}
