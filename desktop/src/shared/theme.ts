import { contrast, parseColor, toOklch } from './color'

// mine's look is data. A theme is a set of named colour tokens for light and
// dark, plus fonts and corner radius. The app turns it into CSS variables at
// runtime, so an agent can restyle the whole app live by editing it.

/** Every themeable colour, the CSS variable it drives, and what it paints. */
export const TOKENS = {
  background: { css: 'paper', doc: 'The conversation, and the page behind text. Keep it close to neutral: the brand lives in the frame and the accent.' },
  frame: {
    css: 'frame',
    doc: 'The title bar and the strip of workspaces, around everything else. Worked out from solid when left out (a deep shade of the brand), so only set it to say otherwise.',
  },
  sidebar: { css: 'sidebar', doc: 'The list of channels and agents, a step up from frame. Worked out from frame when left out.' },
  'on-frame': { css: 'on-frame', doc: 'Text and icons on frame and sidebar. Worked out when left out.' },
  board: { css: 'board', doc: 'What widgets sit on, and the pages with cards (Settings, the marketplace). A step down from background, so cards lift off it. Worked out when left out.' },
  surface: { css: 'surface', doc: 'Raised panels: widgets, harness cards, the text box, menus, popovers.' },
  subtle: { css: 'paper-2', doc: 'Quiet fills: tool chips, table headers, inline code, hover states.' },
  'subtle-strong': { css: 'paper-3', doc: 'Stronger quiet fill: disabled send button, download progress track.' },
  border: { css: 'rule', doc: 'Hairlines, borders and the idle growth rings around the mic.' },
  text: { css: 'ink', doc: 'Primary text and headings.' },
  'text-muted': { css: 'muted-ink', doc: 'Secondary paragraphs and descriptions.' },
  'text-subtle': { css: 'neutral', doc: 'Small labels, hints, placeholders, timestamps. Keep it readable.' },
  solid: {
    css: 'solid',
    doc: 'Strong fill: primary buttons, your message bubbles, the idle mic button, the round conversation button. Its icons are accent when accent stands out on it, otherwise on-solid.',
  },
  'solid-hover': { css: 'solid-hover', doc: 'Hover state of solid. on-solid must read on it too.' },
  'solid-border': { css: 'solid-rule', doc: 'Lines drawn on top of solid.' },
  'on-solid': { css: 'on-solid', doc: 'Text and icons on solid and solid-hover. Must stand far apart from solid.' },
  'on-solid-muted': { css: 'on-solid-muted', doc: 'Secondary text on solid.' },
  accent: {
    css: 'bloom',
    doc: 'Brand accent as a fill: mic while listening, send button, badges, text selection. Also the mic and conversation icons drawn on solid, so keep it clearly apart from solid (3:1) or those icons fall back to on-solid.',
  },
  'on-accent': { css: 'on-bloom', doc: 'Text and icons on accent. Must stand far apart from accent.' },
  'accent-strong': {
    css: 'bloom-deep',
    doc: 'Accent as text and lines: links, the logo dot, list bullets, listening rings, focused text box border.',
  },
  'accent-wash': { css: 'bloom-wash', doc: 'Faint accent tint: hover fills, the glow around the focused text box.' },
  danger: { css: 'signal', doc: 'Errors.' },
  success: { css: 'ok', doc: 'Done and working: the tick on a connected tool. A clear green unless the brand says otherwise.' },
  'on-success': { css: 'on-ok', doc: 'The tick and text on success.' },
  focus: { css: 'focus', doc: 'Keyboard focus outline.' },
  'code-background': { css: 'code-bg', doc: 'Code block background in replies.' },
  'code-text': { css: 'code-fg', doc: 'Code block text.' },
} as const

export type TokenName = keyof typeof TOKENS
export const TOKEN_NAMES = Object.keys(TOKENS) as TokenName[]
export type Palette = Record<TokenName, string>
/** The tokens that make the window's layers. A theme may leave them out: they follow its other colours. */
export type LayerName = 'frame' | 'sidebar' | 'on-frame' | 'board'
type BasePalette = Omit<Palette, LayerName>
type BaseTheme = Omit<Theme, 'light' | 'dark'> & { light: BasePalette; dark: BasePalette }

export type Fonts = {
  /** CSS font-family for big headings and the wordmark. Expressive faces belong here. */
  display: string
  /** CSS font-family for the interface: buttons, labels, menus, your message bubbles. */
  ui: string
  /** CSS font-family for reading text: agent replies, descriptions. */
  body: string
  /** CSS font-family for labels and code. */
  mono: string
  /** Google Fonts css2 family specs to load, e.g. "Inter:wght@400;600". */
  google: string[]
}

export type Theme = {
  name: string
  light: Palette
  dark: Palette
  fonts: Fonts
  /** Base corner radius, e.g. "0.875rem" or "6px". */
  radius: string
}

/** What gets stored: only what differs from the base theme needs to be there. */
export type ThemePatch = {
  name?: string
  light?: Partial<Palette>
  dark?: Partial<Palette>
  fonts?: Partial<Fonts>
  radius?: string
}

/** mine's own Bloom: a plum frame, near-white paper, and a bubblegum accent kept for what matters. */
const BLOOM: BaseTheme = {
  name: 'Bloom',
  light: {
    background: 'oklch(98.8% 0.003 350)',
    surface: 'oklch(100% 0 0)',
    subtle: 'oklch(95% 0.011 350)',
    'subtle-strong': 'oklch(91.5% 0.016 350)',
    border: 'oklch(88% 0.015 345)',
    text: 'oklch(22% 0.045 330)',
    'text-muted': 'oklch(38% 0.045 335)',
    'text-subtle': 'oklch(50% 0.04 340)',
    solid: 'oklch(25% 0.065 330)',
    'solid-hover': 'oklch(33% 0.075 330)',
    'solid-border': 'oklch(38% 0.05 332)',
    'on-solid': 'oklch(96% 0.014 350)',
    'on-solid-muted': 'oklch(80% 0.04 345)',
    accent: 'oklch(81% 0.14 352)',
    'on-accent': 'oklch(20% 0.045 330)',
    'accent-strong': 'oklch(52% 0.19 355)',
    'accent-wash': 'oklch(92% 0.05 352)',
    danger: 'oklch(55% 0.17 28)',
    success: 'oklch(56% 0.15 150)',
    'on-success': 'oklch(99% 0.01 150)',
    focus: 'oklch(45% 0.15 260)',
    'code-background': 'oklch(23% 0.05 330)',
    'code-text': 'oklch(96% 0.014 350)',
  },
  dark: {
    background: 'oklch(19.5% 0.008 340)',
    surface: 'oklch(23% 0.01 340)',
    subtle: 'oklch(26% 0.011 340)',
    'subtle-strong': 'oklch(31.5% 0.013 340)',
    border: 'oklch(33% 0.013 340)',
    text: 'oklch(95% 0.008 350)',
    'text-muted': 'oklch(80% 0.01 345)',
    'text-subtle': 'oklch(68% 0.012 345)',
    solid: 'oklch(33% 0.03 332)',
    'solid-hover': 'oklch(39% 0.035 332)',
    'solid-border': 'oklch(45% 0.03 332)',
    'on-solid': 'oklch(96% 0.008 350)',
    'on-solid-muted': 'oklch(80% 0.012 345)',
    accent: 'oklch(80% 0.14 352)',
    'on-accent': 'oklch(20% 0.03 340)',
    'accent-strong': 'oklch(76% 0.15 355)',
    'accent-wash': 'oklch(27% 0.04 352)',
    danger: 'oklch(72% 0.15 28)',
    success: 'oklch(70% 0.16 150)',
    'on-success': 'oklch(18% 0.04 150)',
    focus: 'oklch(74% 0.12 260)',
    'code-background': 'oklch(13% 0.005 345)',
    'code-text': 'oklch(94% 0.008 350)',
  },
  fonts: {
    display: "'Familjen Grotesk Variable', ui-sans-serif, system-ui, sans-serif",
    ui: "'Familjen Grotesk Variable', ui-sans-serif, system-ui, sans-serif",
    body: "'Newsreader Variable', ui-serif, Georgia, serif",
    mono: "'Martian Mono Variable', ui-monospace, monospace",
    google: [],
  },
  radius: '0.875rem',
}

const ok = (l: number, c: number, h: number) => `oklch(${(l * 100).toFixed(1)}% ${c.toFixed(3)} ${h.toFixed(0)})`
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const lch = (c: string) => toOklch(parseColor(c) ?? { r: 0.5, g: 0.5, b: 0.5 })

/**
 * The window's layers, for a theme that doesn't set them: a deep frame in the
 * brand's own colour, a step up for the sidebar, and a board a step down from
 * the page so widgets lift off it. Every theme gets them, old ones too.
 */
function withLayers(pal: BasePalette & Partial<Palette>): Palette {
  const page = lch(pal.background)
  const solid = lch(pal.solid)
  const accent = lch(pal['accent-strong'])
  const light = page.l > 0.5
  // in light, solid is the brand's dark. One that's bright (a yellow button, say) lends its hue to a dark of its own
  const deep = solid.l < 0.45 ? solid : { l: 0.25, c: Math.min(solid.c, 0.06), h: solid.h }
  // a theme with no colour in its solid stays without
  const hue = deep.c > 0.02 || !light ? (light || solid.c > 0.01 ? deep.h : accent.h) : deep.h
  const frame = pal.frame ?? (light ? ok(clamp(deep.l, 0.19, 0.28), clamp(deep.c, 0, 0.075), hue) : ok(clamp(page.l - 0.03, 0.1, 0.3), page.c > 0.005 ? 0.036 : page.c, hue))
  const f = lch(frame)
  const dark = f.l < 0.6
  const sidebar = pal.sidebar ?? ok(clamp(f.l + (dark ? (light ? 0.04 : 0.035) : 0.025), 0, 1), f.c, f.h)
  return {
    ...pal,
    frame,
    sidebar,
    'on-frame': pal['on-frame'] ?? (dark ? ok(0.96, Math.min(f.c, 0.012), f.h) : pal.text),
    board: pal.board ?? ok(Math.max(0, page.l - (light ? 0.03 : 0.045)), Math.min(page.c * (light ? 1.5 : 0.8), 0.012), page.h),
  }
}

/** Layer a patch over Bloom, and work out the layers it doesn't set. */
export function resolveTheme(patch: ThemePatch | undefined): Theme {
  const base = BLOOM
  return {
    name: patch?.name ?? base.name,
    light: withLayers({ ...base.light, ...patch?.light }),
    dark: withLayers({ ...base.dark, ...patch?.dark }),
    fonts: { ...base.fonts, ...patch?.fonts, google: patch?.fonts?.google ?? base.fonts.google },
    radius: patch?.radius ?? base.radius,
  }
}

/** Merge a new patch onto an existing one (later wins, per token). */
export function mergePatch(a: ThemePatch, b: ThemePatch): ThemePatch {
  return {
    name: b.name ?? a.name,
    light: { ...a.light, ...b.light },
    dark: { ...a.dark, ...b.dark },
    fonts: { ...a.fonts, ...b.fonts },
    radius: b.radius ?? a.radius,
  }
}

const SAFE_FONT = /^[\w\s'",.\-()]+$/
const SAFE_GOOGLE = /^[A-Za-z0-9 +:;@,.]+$/
const SAFE_RADIUS = /^\d+(\.\d+)?(px|rem|em)$/

/** Every problem with a patch. Empty means it is safe to apply. */
export function validatePatch(patch: unknown): string[] {
  const errors: string[] = []
  if (!patch || typeof patch !== 'object') return ['Theme must be an object.']
  const p = patch as Record<string, unknown>
  for (const key of Object.keys(p)) {
    if (!['name', 'light', 'dark', 'fonts', 'radius'].includes(key)) errors.push(`Unknown field "${key}".`)
  }
  if (p.name !== undefined && (typeof p.name !== 'string' || p.name.length > 60)) errors.push('name must be a short string.')
  for (const mode of ['light', 'dark'] as const) {
    const pal = p[mode]
    if (pal === undefined) continue
    if (!pal || typeof pal !== 'object') {
      errors.push(`${mode} must be an object of token: colour.`)
      continue
    }
    for (const [token, value] of Object.entries(pal)) {
      if (!(token in TOKENS)) errors.push(`${mode}.${token} is not a token. Tokens: ${TOKEN_NAMES.join(', ')}.`)
      else if (typeof value !== 'string' || !parseColor(value))
        errors.push(`${mode}.${token} = ${JSON.stringify(value)} is not a colour. Use #hex, rgb(), hsl() or oklch().`)
    }
  }
  if (p.fonts !== undefined) {
    const f = p.fonts as Record<string, unknown>
    if (!f || typeof f !== 'object') errors.push('fonts must be an object.')
    else
      for (const [k, v] of Object.entries(f)) {
        if (k === 'google') {
          if (!Array.isArray(v) || v.some((s) => typeof s !== 'string' || !SAFE_GOOGLE.test(s)))
            errors.push('fonts.google must be a list of Google Fonts family specs like "Inter:wght@400;600".')
        } else if (!['display', 'ui', 'body', 'mono'].includes(k))
          errors.push(`fonts.${k} is not a font role (display, ui, body, mono).`)
        else if (typeof v !== 'string' || !SAFE_FONT.test(v)) errors.push(`fonts.${k} must be a CSS font-family list.`)
      }
  }
  if (p.radius !== undefined && (typeof p.radius !== 'string' || !SAFE_RADIUS.test(p.radius)))
    errors.push('radius must look like "0.75rem" or "8px".')
  return errors
}

/** Least contrast between a colour and any of the fills it sits on, or 0 if one won't parse. */
function leastContrast(pal: Palette, fg: TokenName, bgs: TokenName[]) {
  const a = parseColor(pal[fg])
  let least = Infinity
  for (const bg of bgs) {
    const b = parseColor(pal[bg])
    if (!a || !b) return 0
    least = Math.min(least, contrast(a, b))
  }
  return least
}

/** The mic and conversation icons sit on solid in the accent colour. When the
 *  accent can't be seen there (a black-and-white theme, say), they use on-solid,
 *  so an icon is never drawn in its own button's colour. */
export function solidIcon(pal: Palette) {
  return leastContrast(pal, 'accent', ['solid', 'solid-hover']) >= 3 ? pal.accent : pal['on-solid']
}

/** The accent on the frame: the theme's own where it shows up there, otherwise lifted until it does. */
export function frameAccent(pal: Palette) {
  const on = [parseColor(pal.frame), parseColor(pal.sidebar)]
  const reads = (c: string) => on.every((b) => b && contrast(parseColor(c)!, b) >= 4.5)
  for (const c of [pal.accent, pal['accent-strong']]) if (reads(c)) return c
  const a = lch(pal.accent)
  for (let l = a.l; l <= 0.95; l += 0.03) {
    const c = ok(l, a.c, a.h)
    if (reads(c)) return c
  }
  return pal['on-frame']
}

/** Every CSS variable a palette sets: the tokens, then the ones worked out from them. */
export function paletteVars(pal: Palette): [name: string, value: string][] {
  return [...TOKEN_NAMES.map((n): [string, string] => [`--${TOKENS[n].css}`, pal[n]]), ['--solid-icon', solidIcon(pal)], ['--frame-accent', frameAccent(pal)]]
}

/** The CSS the window applies. Values are validated before they get here. */
export function themeCss(t: Theme): string {
  const vars = (pal: Palette) => paletteVars(pal).map(([n, v]) => `  ${n}: ${v};`).join('\n')
  return `:root {
${vars(t.light)}
  --radius: ${t.radius};
  --brand-font-display: ${t.fonts.display};
  --brand-font-ui: ${t.fonts.ui};
  --brand-font-body: ${t.fonts.body};
  --brand-font-mono: ${t.fonts.mono};
}
@media (prefers-color-scheme: dark) {
  :root {
${vars(t.dark)}
  }
}
`
}

export function googleFontsUrl(specs: string[]) {
  if (!specs.length) return undefined
  return `https://fonts.googleapis.com/css2?${specs.map((s) => 'family=' + s.trim().replace(/ /g, '+')).join('&')}&display=swap`
}

/** Every text or icon colour the app draws on a fill, with the bar it has to
 *  clear. A component may only pair colours that are listed here, so a theme
 *  that passes this can't hide an icon on its own button. */
const PAIRS: [fg: TokenName, bg: TokenName, min: number, what: string, fallback?: boolean][] = [
  ['text', 'background', 7, 'body text'],
  ['text', 'surface', 7, 'text on cards'],
  ['on-frame', 'frame', 7, 'the title bar and workspaces'],
  ['on-frame', 'sidebar', 7, 'channels and agents'],
  ['text', 'board', 7, 'text on the board'],
  ['text-muted', 'board', 4.5, 'secondary text on the board'],
  ['text-subtle', 'board', 4.5, 'small labels on the board'],
  ['accent-strong', 'board', 4.5, 'links on the board'],
  ['text', 'subtle', 4.5, 'text on chips, table headers and hover fills'],
  ['text', 'accent-wash', 4.5, 'text on accent-tinted hover fills'],
  ['text-muted', 'background', 4.5, 'secondary text'],
  ['text-muted', 'surface', 4.5, 'descriptions on cards'],
  ['text-subtle', 'background', 4.5, 'small labels'],
  ['text-subtle', 'surface', 4.5, 'hints in the text box'],
  ['text-subtle', 'subtle-strong', 3, 'the disabled send button’s arrow'],
  ['on-solid', 'solid', 4.5, 'buttons and your bubbles'],
  ['on-solid', 'solid-hover', 4.5, 'buttons while hovered'],
  ['on-solid-muted', 'solid', 3, 'secondary text on buttons and bubbles'],
  ['accent', 'solid', 3, 'the mic and conversation icons on their button; below this mine draws them in on-solid instead', true],
  ['on-accent', 'accent', 4.5, 'send button, listening mic and badges'],
  ['accent-strong', 'background', 4.5, 'links'],
  ['accent-strong', 'surface', 3, 'focused text box border'],
  ['danger', 'background', 4.5, 'errors'],
  ['on-success', 'success', 3, 'the tick on a connected tool'],
  ['success', 'surface', 3, 'the connected tick against its card'],
  ['focus', 'background', 3, 'focus outline'],
  ['code-text', 'code-background', 7, 'code blocks'],
  ['border', 'background', 1.3, 'borders visible at all'],
]

/** `fallback`: the pair falls short, but mine already swaps in a colour that reads, so it isn't a failure. */
export type ContrastRow = {
  mode: 'light' | 'dark'
  fg: TokenName
  bg: TokenName
  ratio: number
  min: number
  ok: boolean
  fallback?: boolean
  what: string
}

export function contrastReport(t: Theme): ContrastRow[] {
  const rows: ContrastRow[] = []
  for (const mode of ['light', 'dark'] as const) {
    for (const [fg, bg, min, what, fallback] of PAIRS) {
      const a = parseColor(t[mode][fg])
      const b = parseColor(t[mode][bg])
      if (!a || !b) continue
      const ratio = Math.round(contrast(a, b) * 100) / 100
      const short = ratio < min
      rows.push({ mode, fg, bg, ratio, min, ok: !short || !!fallback, ...(short && fallback ? { fallback: true } : {}), what })
    }
  }
  return rows
}
