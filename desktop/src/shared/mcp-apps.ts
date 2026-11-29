// MCP Apps: the open standard for interactive views that MCP servers ship with
// their tools (https://modelcontextprotocol.io/extensions/apps). A tool names a
// ui:// resource in its _meta; the resource is an HTML page that talks to its
// host over postMessage, in JSON-RPC. mine hosts them as widgets: the page is
// kept in a widget folder, approved like any other, and runs sandboxed and
// offline, with mine passing its tool calls on to the connection it came from.

import { googleFontsUrl, type Palette, type Theme } from './theme'

/** The extension's id, in capabilities. */
export const APPS_EXTENSION = 'io.modelcontextprotocol/ui'
export const APP_MIME = 'text/html;profile=mcp-app'
/** The version of the View-host protocol mine speaks. */
export const APPS_PROTOCOL = '2026-01-26'

/** What an app widget's widget.json says about where it came from, under "app". */
export type AppSpec = {
  /** The connection it was made from, on this computer. */
  connection: string
  /** That connection's MCP server address, so the widget still finds it after an import. */
  server: string
  /** The tool whose view it is, and the arguments mine calls it with. */
  tool: string
  args: Record<string, unknown>
  /** The ui:// resource the page came from. */
  resource: string
  /**
   * Sites the page says it needs (its _meta.ui.csp), as https origins. Every
   * other widget is offline; an app may reach these and only these, because
   * they're part of what the person approves.
   */
  sites?: AppSites
}

/** resource: where scripts, styles, fonts, images and media load from. connect: what fetch and sockets may reach. */
export type AppSites = { resource: string[]; connect: string[] }

/** An https origin a content policy can name safely: https://host, https://*.host, an optional port. */
const ORIGIN = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/

function origins(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const out = list
    .map((d) => String(d).trim().toLowerCase().replace(/\/+$/, ''))
    .map((d) => (d.includes('://') ? d : `https://${d}`))
    .filter((d) => ORIGIN.test(d))
  return [...new Set(out)].slice(0, 20)
}

/** The sites a resource's _meta.ui.csp asks for. Frames and base addresses aren't offered, so those stay out. */
export function sitesWanted(meta: unknown): AppSites {
  const csp = ((meta as { ui?: { csp?: Record<string, unknown> } } | undefined)?.ui?.csp ?? {}) as Record<string, unknown>
  return { resource: origins(csp.resourceDomains), connect: origins(csp.connectDomains) }
}

/** Every host an app reaches, for telling the person. */
export const siteHosts = (s: AppSites | undefined) => [...new Set([...(s?.resource ?? []), ...(s?.connect ?? [])].map((o) => o.replace(/^https:\/\//, '')))]

type ToolMeta = { _meta?: Record<string, unknown> }

/** The ui:// resource a tool shows its result in, if it has one. */
export function uiResourceOf(tool: ToolMeta): string | null {
  const meta = tool._meta ?? {}
  const ui = meta.ui as { resourceUri?: unknown } | undefined
  // the flat key is the older form, still out there
  const uri = ui?.resourceUri ?? meta['ui/resourceUri']
  return typeof uri === 'string' && uri.startsWith('ui://') ? uri : null
}

/** Who may call a tool: the model, the app's own view, or both (the default). */
export function visibilityOf(tool: ToolMeta): string[] {
  const v = (tool._meta?.ui as { visibility?: unknown } | undefined)?.visibility
  return Array.isArray(v) ? v.map(String) : ['model', 'app']
}

/** A spec read from widget.json, or null if it isn't one. */
export function readAppSpec(raw: unknown): AppSpec | null {
  const a = (raw ?? {}) as Record<string, unknown>
  if (typeof a.tool !== 'string' || !a.tool || typeof a.resource !== 'string' || !a.resource.startsWith('ui://')) return null
  if (typeof a.server !== 'string' || !/^https:\/\//.test(a.server)) return null
  return {
    connection: typeof a.connection === 'string' ? a.connection : '',
    server: a.server,
    tool: a.tool,
    args: a.args && typeof a.args === 'object' && !Array.isArray(a.args) ? (a.args as Record<string, unknown>) : {},
    resource: a.resource,
    ...(() => {
      const s = (a.sites ?? {}) as Record<string, unknown>
      const sites = { resource: origins(s.resource), connect: origins(s.connect) }
      return sites.resource.length || sites.connect.length ? { sites } : {}
    })(),
  }
}

/**
 * The content policy for an app's page: mine's offline policy, opened only to
 * the sites in its approved widget.json.
 */
export function appCsp(scheme: string, sites: AppSites | undefined) {
  const r = (sites?.resource ?? []).join(' ')
  const c = (sites?.connect ?? []).join(' ')
  const with_ = (base: string, extra: string) => (extra ? `${base} ${extra}` : base)
  return [
    "default-src 'none'",
    with_(`script-src 'unsafe-inline' ${scheme}:`, r),
    with_(`style-src 'unsafe-inline' ${scheme}: https://fonts.googleapis.com`, r),
    with_(`font-src ${scheme}: data: https://fonts.gstatic.com`, r),
    with_(`img-src ${scheme}: data: blob:`, r),
    with_(`media-src ${scheme}: data: blob:`, r),
    c ? `connect-src ${c}` : "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
}

/**
 * mine's theme as the standard style variables an app reads, by role: its
 * surfaces, text, lines and focus rings, fonts and corners.
 */
export function appStyles(theme: Theme, mode: 'light' | 'dark') {
  const p: Palette = theme[mode]
  const tint = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`
  const r = theme.radius
  const variables: Record<string, string> = {
    '--color-background-primary': p.surface,
    '--color-background-secondary': p.subtle,
    '--color-background-tertiary': p['subtle-strong'],
    '--color-background-inverse': p.solid,
    '--color-background-ghost': 'transparent',
    '--color-background-info': p['accent-wash'],
    '--color-background-danger': tint(p.danger, 12),
    '--color-background-success': tint(p.success, 14),
    '--color-background-warning': p['accent-wash'],
    '--color-background-disabled': p['subtle-strong'],
    '--color-text-primary': p.text,
    '--color-text-secondary': p['text-muted'],
    '--color-text-tertiary': p['text-subtle'],
    '--color-text-inverse': p['on-solid'],
    '--color-text-info': p['accent-strong'],
    '--color-text-danger': p.danger,
    '--color-text-success': p.success,
    '--color-text-warning': p['accent-strong'],
    '--color-text-disabled': p['text-subtle'],
    '--color-text-ghost': p['text-subtle'],
    '--color-border-primary': p.border,
    '--color-border-secondary': p.border,
    '--color-border-tertiary': p.border,
    '--color-border-inverse': p['solid-border'],
    '--color-border-ghost': 'transparent',
    '--color-border-info': p['accent-strong'],
    '--color-border-danger': p.danger,
    '--color-border-success': p.success,
    '--color-border-warning': p['accent-strong'],
    '--color-border-disabled': p.border,
    '--color-ring-primary': p.focus,
    '--color-ring-secondary': p.focus,
    '--color-ring-inverse': p['on-solid'],
    '--color-ring-info': p['accent-strong'],
    '--color-ring-danger': p.danger,
    '--color-ring-success': p.success,
    '--color-ring-warning': p['accent-strong'],
    '--font-sans': theme.fonts.ui,
    '--font-mono': theme.fonts.mono,
    '--font-weight-normal': '400',
    '--font-weight-medium': '500',
    '--font-weight-semibold': '600',
    '--font-weight-bold': '700',
    '--font-text-xs-size': '0.75rem',
    '--font-text-sm-size': '0.875rem',
    '--font-text-md-size': '1rem',
    '--font-text-lg-size': '1.125rem',
    '--font-heading-xs-size': '0.875rem',
    '--font-heading-sm-size': '1rem',
    '--font-heading-md-size': '1.25rem',
    '--font-heading-lg-size': '1.5rem',
    '--font-heading-xl-size': '1.875rem',
    '--font-heading-2xl-size': '2.25rem',
    '--font-heading-3xl-size': '3rem',
    '--font-text-xs-line-height': '1rem',
    '--font-text-sm-line-height': '1.25rem',
    '--font-text-md-line-height': '1.5rem',
    '--font-text-lg-line-height': '1.75rem',
    '--font-heading-xs-line-height': '1.25rem',
    '--font-heading-sm-line-height': '1.5rem',
    '--font-heading-md-line-height': '1.75rem',
    '--font-heading-lg-line-height': '2rem',
    '--font-heading-xl-line-height': '2.25rem',
    '--font-heading-2xl-line-height': '2.5rem',
    '--font-heading-3xl-line-height': '1.1',
    // mine draws no shadows; a hairline is a border
    '--shadow-hairline': `0 0 0 1px ${p.border}`,
    '--shadow-sm': 'none',
    '--shadow-md': 'none',
    '--shadow-lg': 'none',
    '--border-radius-xs': `calc(${r} * 0.25)`,
    '--border-radius-sm': `calc(${r} * 0.5)`,
    '--border-radius-md': `calc(${r} * 0.75)`,
    '--border-radius-lg': r,
    '--border-radius-xl': `calc(${r} * 1.5)`,
    '--border-radius-full': '9999px',
    '--border-width-regular': '1px',
  }
  const url = googleFontsUrl(theme.fonts.google)
  return { variables, ...(url ? { css: { fonts: `@import url("${url}");` } } : {}) }
}
