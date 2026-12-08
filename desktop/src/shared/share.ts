export type SharedScreen = { screen: string; share: string; url: string; name: string; pushedAt: number; on: boolean; version: number }

/** How often a shared screen updates itself. */
export const SHARE_EVERY = {
  '15m': { ms: 15 * 60_000, label: 'Every 15 minutes' },
  hour: { ms: 60 * 60_000, label: 'Every hour' },
  '6h': { ms: 6 * 60 * 60_000, label: 'Every 6 hours' },
  day: { ms: 24 * 60 * 60_000, label: 'Every day' },
} as const
export type ShareEvery = keyof typeof SHARE_EVERY
export const isShareEvery = (v: unknown): v is ShareEvery => typeof v === 'string' && Object.prototype.hasOwnProperty.call(SHARE_EVERY, v)

/** A shared screen that updates itself: only the person's click turns it on. */
export type ShareAuto = {
  every: ShareEvery
  /** When mine last looked at the screen for changes. */
  checked?: number
  /** When it last pushed a change. */
  pushed?: number
  /** Why the last look didn't push, when something stopped it. */
  error?: string
}

export type ShareState = {
  paired: { name: string; url: string; host: string } | null
  pairing: { name: string; url: string; code: string } | null
  screens: SharedScreen[]
  /** Screens that update themselves, by screen id. */
  auto: Record<string, ShareAuto>
  error?: string
}

export type PlaceholderWhy = 'app' | 'folders' | 'unapproved' | 'missing'

export type SharePlan = {
  id: string
  screen: string
  name: string
  host: string
  widgets: { id: string; title: string; placeholder?: PlaceholderWhy }[]
  collections: { name: string; docs: number }[]
  files: { path: string; type: string; bytes: number }[]
  bytes: number
  stop: string[]
  notes: string[]
  link?: string
}

export type SharePushed = { url: string; version: number; uploaded: number; uploadedBytes: number; files: number }

export const SHARE_DEPLOY_URL = 'https://deploy.workers.cloudflare.com/?url=https://github.com/tinolaomahei/mine/tree/main/share'
