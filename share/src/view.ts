import { blobKey } from './blobs'
import { type ViewInfo } from './bridge'
import { loadManifest, type Manifest } from './manifest'
import { viewable } from './screens'
import { loadTheme, themeVars } from './theme'
import { type Env, esc, HEX, viewOrigin } from './util'

// The screen at /s/<id>, read only. The page lays the items out on mine's grid
// in the screen's theme and frames each widget from /w/ (frames.ts). Its own
// script answers the widgets' window.mine from the frozen data (bridge.ts).

const YEAR = 'public, max-age=31536000, immutable'

// Where the page points people who want a screen of their own. The page sends no
// referrer, so the campaign tags are how mine.computer knows they came from a share.
const SITE = 'https://mine.computer/?utm_source=share&amp;utm_medium=screen'

const viewCsp = (frames: string) =>
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src ${frames}; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`

function gone() {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>This link is off</title><link rel="stylesheet" href="/assets/share.css"><body class="focus"><main><div class="panel"><h1>This link doesn’t work</h1><p class="lede">It may have been turned off, or given a new one. Ask whoever sent it.</p></div></main></body></html>`
  return new Response(html, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': viewCsp("'none'"), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

/** What the page's script needs: the layout, and which frozen collection each widget reads. */
function infoOf(id: string, view: string, m: Manifest): ViewInfo {
  const widgets = Object.fromEntries(Object.entries(m.widgets).map(([k, w]) => [k, { title: w.title, data: w.data, ...(w.placeholder ? { placeholder: true } : {}) }]))
  return { id, view, items: m.items, widgets }
}

const asData = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

function pageHtml(id: string, name: string, pushedAt: number, m: Manifest, info: ViewInfo) {
  const rows = Math.max(1, ...m.items.map((i) => i.y + i.h))
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>${esc(name)}</title>
<link rel="stylesheet" href="/s/${id}/theme.css?${m.theme}">
<link rel="stylesheet" href="/assets/view.css">
<script id="share" type="application/json">${asData(info)}</script>
<script src="/assets/view.js" defer></script>
<body class="screen">
<header class="bar"><a class="wordmark" href="${SITE}&amp;utm_content=wordmark" target="_blank" rel="noopener" aria-label="mine">m</a><h1>${esc(name)}</h1><span class="when">A copy from <a href="${SITE}&amp;utm_content=header" target="_blank" rel="noopener">mine</a>, as it was on <time datetime="${new Date(pushedAt).toISOString()}">${new Date(pushedAt).toISOString().slice(0, 10)}</time></span></header>
<main id="grid" class="grid" data-rows="${rows}"></main>
<noscript><p class="note">This screen needs JavaScript to show its widgets.</p></noscript>
<footer class="made"><p><b>Made in mine.</b> Someone built this screen in mine, a desktop app that starts as a single button and learns how you work. Yours can look like this too.</p><a class="get" href="${SITE}&amp;utm_content=footer" target="_blank" rel="noopener">Get mine at mine.computer</a></footer>
</body>
</html>`
}

async function page(env: Env, url: URL, id: string) {
  const row = await viewable(env, id)
  const m = row && (await loadManifest(env, row.manifest))
  if (!row || !m) return gone()
  const view = viewOrigin(env, url)
  const frames = view === url.origin ? "'self'" : view
  return new Response(pageHtml(id, row.name, row.pushedAt, m, infoOf(id, view, m)), {
    headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': viewCsp(frames), 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' },
  })
}

/** The frozen documents of one collection, by hash: only ones the link's manifest names. */
async function data(env: Env, id: string, hex: string) {
  const row = await viewable(env, id)
  const m = row && (await loadManifest(env, row.manifest))
  if (!m || !HEX.test(hex) || !Object.values(m.widgets).some((w) => Object.values(w.data).includes(hex))) return new Response('Not found', { status: 404 })
  const o = await env.BLOBS.get(blobKey(hex))
  if (!o) return new Response('Not found', { status: 404 })
  return new Response(o.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': YEAR, 'x-content-type-options': 'nosniff' } })
}

async function theme(env: Env, url: URL, id: string) {
  const row = await viewable(env, id)
  const m = row && (await loadManifest(env, row.manifest))
  if (!m) return new Response('Not found', { status: 404 })
  const pinned = url.search.slice(1) === m.theme
  return new Response(themeVars(await loadTheme(env, m.theme)), { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': pinned ? YEAR : 'no-cache' } })
}

/** Everything under /s/. */
export function viewer(env: Env, url: URL): Promise<Response> | null {
  const s = url.pathname.match(/^\/s\/([A-Za-z0-9_-]+)(\/theme\.css|\/data\/([0-9a-f]{64}))?$/)
  if (!s) return null
  if (s[2] === '/theme.css') return theme(env, url, s[1])
  if (s[3]) return data(env, s[1], s[3])
  return page(env, url, s[1])
}
