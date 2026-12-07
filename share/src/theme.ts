import { blobText } from './blobs'
import { type Env } from './util'

// The theme a screen showed with: light and dark palettes keyed by mine's token
// names (desktop/src/shared/theme.ts), fonts and radius. It becomes the same
// CSS variables mine gives widgets, and the viewer's browser picks light or
// dark. Widgets here are offline, so of the fonts only mine's own (served from
// public/fonts) load; the rest fall back to the faces after them.

const TOKENS: Record<string, string> = {
  background: 'paper',
  surface: 'surface',
  subtle: 'paper-2',
  'subtle-strong': 'paper-3',
  border: 'rule',
  text: 'ink',
  'text-muted': 'muted-ink',
  'text-subtle': 'neutral',
  solid: 'solid',
  'solid-hover': 'solid-hover',
  'solid-border': 'solid-rule',
  'on-solid': 'on-solid',
  'on-solid-muted': 'on-solid-muted',
  accent: 'bloom',
  'on-accent': 'on-bloom',
  'accent-strong': 'bloom-deep',
  'accent-wash': 'bloom-wash',
  danger: 'signal',
  success: 'ok',
  'on-success': 'on-ok',
  focus: 'focus',
  'code-background': 'code-bg',
  'code-text': 'code-fg',
  'solid-icon': 'solid-icon',
}

type Fonts = { display: string; ui: string; body: string; mono: string }

export type ShareTheme = { light: Record<string, string>; dark: Record<string, string>; fonts: Fonts; radius: string }

const FALLBACK: ShareTheme = {
  light: { background: '#faf7f8', surface: '#ffffff', border: '#e8dde2', text: '#2a1a26', 'text-muted': '#55404d', 'text-subtle': '#6f5a66', accent: '#f2a3c4', 'accent-strong': '#c0306b' },
  dark: { background: '#1c1a1b', surface: '#232122', border: '#3a3537', text: '#f2eef0', 'text-muted': '#cbc4c7', 'text-subtle': '#aaa2a6', accent: '#f2a3c4', 'accent-strong': '#ee88b0' },
  fonts: { display: "'Familjen Grotesk', system-ui, sans-serif", ui: "'Familjen Grotesk', system-ui, sans-serif", body: "'Newsreader', Georgia, serif", mono: "'Martian Mono', ui-monospace, monospace" },
  radius: '0.875rem',
}

/** A value that can sit in a CSS declaration and nothing more. */
const SAFE = /^[A-Za-z0-9 #%.,()'"\/+-]{1,200}$/
const safe = (v: unknown) => (typeof v === 'string' && SAFE.test(v) && !/url\s*\(|expression|\/\*/i.test(v) ? v : null)

function palette(v: unknown, fallback: Record<string, string>) {
  const src = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const out: Record<string, string> = {}
  for (const name of Object.keys(TOKENS)) {
    const value = safe(src[name]) ?? fallback[name]
    if (value) out[name] = value
  }
  return out
}

/** A theme from the JSON mine pushed, with anything odd left out. */
export function readTheme(text: string | null): ShareTheme {
  let raw: Record<string, unknown> = {}
  try {
    raw = text ? JSON.parse(text) : {}
  } catch {}
  const f = (raw.fonts && typeof raw.fonts === 'object' ? raw.fonts : {}) as Record<string, unknown>
  const font = (k: keyof Fonts) => safe(f[k]) ?? FALLBACK.fonts[k]
  return {
    light: palette(raw.light, FALLBACK.light),
    dark: palette(raw.dark, FALLBACK.dark),
    fonts: { display: font('display'), ui: font('ui'), body: font('body'), mono: font('mono') },
    radius: safe(raw.radius) ?? FALLBACK.radius,
  }
}

export async function loadTheme(env: Env, hex: string) {
  return readTheme(await blobText(env, hex, 256 * 1024))
}

const vars = (p: Record<string, string>) =>
  Object.entries(p)
    .map(([k, v]) => `  --${TOKENS[k]}: ${v};`)
    .join('\n')

// Bloom's fonts are "<Name> Variable" in mine; here they're the copies in public/fonts
const alias = (f: string) => f.replace(/'([^']+) Variable'/g, "'$1 Variable', '$1'")

export const FONT_FACES = `@font-face{font-family:"Familjen Grotesk";src:url(/fonts/familjen-grotesk.woff2) format("woff2-variations");font-weight:400 700;font-display:swap}
@font-face{font-family:"Newsreader";src:url(/fonts/newsreader.woff2) format("woff2-variations");font-weight:200 800;font-display:swap}
@font-face{font-family:"Martian Mono";src:url(/fonts/martian-mono.woff2) format("woff2-variations");font-weight:100 800;font-display:swap}
`

/** The theme's CSS variables, light by default and dark when the viewer's browser prefers it. */
export function themeVars(t: ShareTheme) {
  return `${FONT_FACES}:root {
${vars(t.light)}
  --radius: ${t.radius};
  --font-display: ${alias(t.fonts.display)};
  --font-ui: ${alias(t.fonts.ui)};
  --font-body: ${alias(t.fonts.body)};
  --font-mono: ${alias(t.fonts.mono)};
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
${vars(t.dark)}
  }
}
`
}

/** mine's base stylesheet for a widget's page, as desktop/src/main/widgets.ts gives it. */
export function baseCss(t: ShareTheme) {
  return `${themeVars(t)}*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
html[data-place='share'], html[data-place='share'] body { height: 100%; }
body { color: var(--ink); font: 15px/1.45 var(--font-ui); -webkit-font-smoothing: antialiased; }
button, input, select, textarea { font: inherit; color: inherit; }
`
}
