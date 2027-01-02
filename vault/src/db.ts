// The vault's tables. They're made on first use, so a fresh deploy needs no
// migration step. Nothing secret is kept in the clear: secret values and
// OAuth tokens are sealed (crypto.ts), device tokens and session ids are kept
// only as SHA-256 hashes.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, counter INTEGER NOT NULL, transports TEXT, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, challenge TEXT NOT NULL, kind TEXT NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, last_used INTEGER, revoked INTEGER)`,
  `CREATE TABLE IF NOT EXISTS pairs (code_hash TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS connections (id TEXT PRIMARY KEY, def TEXT NOT NULL, pending TEXT, read_only INTEGER NOT NULL DEFAULT 0, broken TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS secrets (connection TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (connection, k))`,
  `CREATE TABLE IF NOT EXISTS clients (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, connection TEXT NOT NULL, v TEXT NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, device TEXT, connection TEXT, method TEXT, host TEXT, status INTEGER)`,
  `CREATE INDEX IF NOT EXISTS log_at ON log (at)`,
  `CREATE TABLE IF NOT EXISTS links (key TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, sealed TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL)`,
]

let ready: Promise<unknown> | undefined

export function ensureSchema(db: D1Database, again = false) {
  if (!ready || again) ready = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => {
    ready = undefined
    throw e
  })
  return ready
}
