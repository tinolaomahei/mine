export type SharedScreen = { screen: string; share: string; url: string; name: string; pushedAt: number; on: boolean; version: number }

export type ShareState = {
  paired: { name: string; url: string; host: string } | null
  pairing: { name: string; url: string; code: string } | null
  screens: SharedScreen[]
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
