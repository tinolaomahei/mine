import SQL from '../migrations/0001_share.sql'

// The share's tables: an index, nothing more. Every file lives in R2 under its
// hash (blobs.ts); D1 only says which manifest each link shows, the versions
// before it, and which computers are paired. They're made on first use, so a
// fresh deploy needs no migration step; migrations/ holds the same statements
// for anyone who'd rather run `wrangler d1 migrations apply`.

const SCHEMA = SQL.split(';')
  .map((s) => s.trim())
  .filter(Boolean)

let ready: Promise<unknown> | undefined

export function ensureSchema(db: D1Database, again = false) {
  if (!ready || again) ready = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => {
    ready = undefined
    throw e
  })
  return ready
}
