import type { ITheme } from '@xterm/xterm'
import { contrast, parseColor, toHex, type RGB } from '@shared/color'

// The terminal's colours, from mine's live theme. The well is the theme's code
// background and text, the cursor its accent and the selection a wash of it,
// and the 16 ANSI colours are a calm set tuned for a dark or a light well,
// with red and green taken from the theme's danger and success. Every colour
// a program writes is nudged until it reads on the well (4.5:1, 3:1 for the
// dim black and white), so any theme stays legible.

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()

const rgb = (name: string, fallback: string): RGB => parseColor(css(name)) ?? parseColor(fallback)!

function mix(a: RGB, b: RGB, t: number): RGB {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t }
}

/** Move a colour toward the well's text until it reads on the well. */
function legible(c: RGB, bg: RGB, fg: RGB, min: number): string {
  let out = c
  for (let i = 1; i <= 10 && contrast(out, bg) < min; i++) out = mix(c, fg, i / 10)
  return toHex(out)
}

const DARK_WELL = {
  black: '#2b2730',
  red: '#f2777a',
  green: '#8fd1a0',
  yellow: '#eacb8a',
  blue: '#8fb4f0',
  magenta: '#e39ad8',
  cyan: '#82d0d8',
  white: '#d9d4dc',
  brightBlack: '#6f6875',
  brightRed: '#ff9a9c',
  brightGreen: '#a9e5b8',
  brightYellow: '#f5dca6',
  brightBlue: '#abc8f7',
  brightMagenta: '#f0b6e7',
  brightCyan: '#a2e1e7',
  brightWhite: '#f7f3f8',
}

const LIGHT_WELL = {
  black: '#2d2730',
  red: '#b4332f',
  green: '#2f7d4a',
  yellow: '#8a6100',
  blue: '#2f5fb3',
  magenta: '#9b3a8c',
  cyan: '#1f7480',
  white: '#8b8490',
  brightBlack: '#6a6370',
  brightRed: '#c9443f',
  brightGreen: '#3a8f58',
  brightYellow: '#9c6f00',
  brightBlue: '#3b6fc7',
  brightMagenta: '#ad4a9e',
  brightCyan: '#278592',
  brightWhite: '#4a434f',
}

export type TerminalLook = { theme: ITheme; font: string; dark: boolean }

/** Faces with powerline and Nerd Font icons, for prompts that use them, if they're installed. */
const GLYPH_FALLBACK = "'Symbols Nerd Font Mono', 'CaskaydiaCove Nerd Font Mono', 'JetBrainsMono Nerd Font Mono', 'MesloLGS NF', 'Cascadia Mono', 'Cascadia Code', Consolas, 'SF Mono', Menlo, monospace"

export function terminalLook(): TerminalLook {
  const bg = rgb('code-bg', '#1c1820')
  const fg = rgb('code-fg', '#f2eef3')
  const accent = rgb('bloom', '#f49ac1')
  const dark = contrast(bg, { r: 0, g: 0, b: 0 }) < contrast(bg, { r: 1, g: 1, b: 1 })
  const base: Record<string, string> = { ...(dark ? DARK_WELL : LIGHT_WELL) }
  // the theme's own red and green, so errors and passes look like the rest of mine
  base.red = toHex(rgb('signal', base.red))
  base.green = toHex(rgb('ok', base.green))

  const ansi: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) {
    const dim = k === 'brightBlack' || (!dark && k === 'brightWhite')
    ansi[k] = legible(parseColor(v)!, bg, fg, dim ? 3 : 4.5)
  }
  // black stays black (prompts write it on coloured segments) and white stays white on a light well;
  // the terminal's own minimum contrast lifts them where they'd vanish
  if (dark) ansi.black = base.black
  else ansi.white = base.white

  const cursor = contrast(accent, bg) >= 3 ? accent : rgb('bloom-deep', '#d14d8a')
  return {
    dark,
    font: `${(css('brand-font-mono') || "'Martian Mono Variable', ui-monospace, monospace").replace(/,\s*(ui-)?monospace\s*$/i, '').replace(/,\s*ui-monospace/i, '')}, ${GLYPH_FALLBACK}`,
    theme: {
      background: toHex(bg),
      foreground: toHex(fg),
      cursor: toHex(cursor),
      cursorAccent: toHex(bg),
      selectionBackground: toHex(mix(bg, accent, dark ? 0.32 : 0.28)),
      selectionForeground: toHex(fg),
      selectionInactiveBackground: toHex(mix(bg, fg, 0.16)),
      scrollbarSliderBackground: toHex(mix(bg, fg, 0.14)),
      scrollbarSliderHoverBackground: toHex(mix(bg, fg, 0.24)),
      scrollbarSliderActiveBackground: toHex(mix(bg, fg, 0.32)),
      ...ansi,
    },
  }
}
