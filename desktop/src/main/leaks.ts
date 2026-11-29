import { homedir } from 'node:os'

// What must never end up in a mine.json file: tokens and the person's own
// folders. Collections are meant to be published (a website, a team repo), so
// the export checks every word of the file, and saving a connection refuses a
// token typed straight into its headers or addresses.

/** Tokens with a shape of their own, wherever they turn up. */
const KNOWN: [string, RegExp][] = [
  ['a GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['a GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['a Slack token', /\bxox[abeprs]-[A-Za-z0-9-]{10,}\b/],
  ['an Atlassian token', /\bATATT[A-Za-z0-9_=-]{40,}\b/],
  ['a Linear key', /\blin_(api|oauth)_[A-Za-z0-9]{30,}\b/],
  ['an API key', /\bsk-(ant-|proj-|live_|test_)?[A-Za-z0-9_-]{24,}\b/],
  ['a Stripe key', /\b[rs]k_(live|test)_[A-Za-z0-9]{20,}\b/],
  ['an AWS key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a Google key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['a Shopify token', /\bshp(at|ca|pa|ss)_[A-Fa-f0-9]{32}\b/],
  ['a PostHog personal key', /\bphx_[A-Za-z0-9]{30,}\b/],
  ['a sign-in token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
]

/** What kinds of token are in this text, if any. */
export function tokensIn(text: string): string[] {
  return KNOWN.filter(([, re]) => re.test(text)).map(([what]) => what)
}

const PLACEHOLDER = /\{\{[^}]*\}\}/g
const HAS_PLACEHOLDER = /\{\{[^}]*\}\}/
const AUTHISH = /auth|token|key|secret|session|cookie|password|signature/i
/** A long run of token characters with letters and digits mixed in. */
const RANDOMISH = /[A-Za-z0-9_+/=.-]{20,}/g
const mixed = (s: string) => /[A-Za-z]/.test(s) && /\d/.test(s)

/**
 * Does a header (or query) value hold a real secret rather than a {{field}}?
 * "Bearer {{token}}" and "application/vnd.github+json" are fine;
 * "Bearer abc123…" and an Authorization header with no field in it are not.
 */
export function looksSecret(name: string, value: string): boolean {
  if (tokensIn(value).length) return true
  const rest = value.replace(PLACEHOLDER, ' ')
  if (AUTHISH.test(name) && !HAS_PLACEHOLDER.test(value) && rest.trim().length > 8) return true
  return (rest.match(RANDOMISH) ?? []).some(mixed)
}

const SECRET_PARAM = /^(api[_-]?key|apikey|key|token|access[_-]?token|auth|secret|client[_-]?secret|password|pass|sig|signature|code)$/i

/** A query parameter carrying a real secret (?api_key=abc…), not a {{field}}. Looser than headers: ids are normal here. */
export function queryLooksSecret(name: string, value: string): boolean {
  if (tokensIn(value).length) return true
  return SECRET_PARAM.test(name) && !HAS_PLACEHOLDER.test(value) && value.trim().length > 8
}

// --- the person's home folder ------------------------------------------------------------

const WIN = process.platform === 'win32'
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Their home folder at the start of a value, or right after "=" (--dir=C:\Users\...). */
function homeAt(home = homedir()) {
  const h = esc(home.replace(/[\\/]+$/, '')).replace(/\\\\|\//g, '[\\\\/]')
  return new RegExp(`(^|=)${h}(?=$|[\\\\/])`, WIN ? 'i' : '')
}

/** C:\Users\tino\code → ~\code, so a published file doesn't carry their username. */
export const homeOut = (s: string, home = homedir()) => s.replace(homeAt(home), '$1~')

/** ~/code → their home folder's code, wherever this computer keeps it. */
export const homeIn = (s: string, home = homedir()) => s.replace(/(^|=)~(?=$|[\\/])/, (_m, pre: string) => pre + home)

export const isHomePath = (s: string) => /^~(?:$|[\\/])/.test(s)

/** Where their home folder still shows in some text (a widget file, a setting). */
export function mentionsHome(text: string, home = homedir()) {
  const fold = (s: string) => (WIN ? s.toLowerCase() : s)
  const t = fold(text)
  return [home, home.replace(/\\/g, '/'), JSON.stringify(home).slice(1, -1)].some((h) => t.includes(fold(h)))
}
