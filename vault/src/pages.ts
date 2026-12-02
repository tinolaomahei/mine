import { esc } from './util'

// The owner's pages: plain HTML, a little CSS, and one small script for passkeys.
// They wear mine's own look (Bloom: blush paper, plum ink, bubblegum accent,
// growth rings), with mine's fonts served from public/fonts.

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'"

// Growth rings, mine's motif: slightly irregular loops like a tree's, the same
// recipe as the app's (desktop/src/renderer/src/lib/rings.tsx).
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function ringPath(cx: number, cy: number, r: number, seed: number, wobble: number, steps = 96) {
  const rand = mulberry32(seed)
  const waves = [2, 3, 5].map((freq) => ({ freq, phase: rand() * Math.PI * 2, amp: (0.4 + rand() * 0.6) / freq }))
  let d = ''
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2
    const k = waves.reduce((acc, w) => acc + Math.sin(t * w.freq + w.phase) * w.amp, 0)
    const rr = r * (1 + k * wobble)
    d += `${i === 0 ? 'M' : 'L'}${(cx + Math.cos(t) * rr).toFixed(1)} ${(cy + Math.sin(t) * rr).toFixed(1)}`
  }
  return d + 'Z'
}

const RINGS = `<svg class="rings" viewBox="0 0 200 200" aria-hidden="true">${Array.from(
  { length: 6 },
  (_, i) => `<path d="${ringPath(100, 100, 30 + i * 12, 11 + i * 13, 0.05 * (1 + i * 0.08))}"/>`,
).join('')}</svg>`

type Init = {
  status?: number
  headers?: Record<string, string>
  /** 'focus' (the default) puts one task in a centred panel; 'wide' is for the dashboard and log. */
  layout?: 'focus' | 'wide'
  /** Shown at the right of the top bar, like a sign-out button. */
  actions?: string
}

export function page(title: string, body: string, init: Init = {}) {
  const wide = init.layout === 'wide'
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="same-origin">
<title>${esc(title)}</title>
<link rel="preload" href="/fonts/familjen-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/vault.css">
<script src="/assets/vault.js" defer></script>
<body class="${wide ? 'wide' : 'focus'}">
<header class="top"><a class="brand" href="/"><span class="wordmark" aria-hidden="true">m</span><span class="brand-word">vault</span></a>${init.actions ? `<div class="top-actions">${init.actions}</div>` : ''}</header>
<main>
${wide ? body : `<div class="halo">${RINGS}</div><div class="panel">${body}</div>`}
</main>
</body>
</html>`
  return new Response(html, {
    status: init.status ?? 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      // not no-referrer: under that, browsers send `Origin: null` with a form
      // POST, and sameOrigin() would turn away the owner's own buttons
      'referrer-policy': 'same-origin',
      'cache-control': 'no-store',
      ...init.headers,
    },
  })
}

/** A form that posts to the vault with the session's CSRF token. */
export function form(action: string, csrf: string, inner: string, cls = '') {
  return `<form method="post" action="${esc(action)}"${cls ? ` class="${cls}"` : ''}><input type="hidden" name="csrf" value="${esc(csrf)}">${inner}</form>`
}

export const when = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'

// mine's Bloom theme (desktop/src/shared/theme.ts), light and dark.
export const CSS = `@font-face{font-family:"Familjen Grotesk";src:url(/fonts/familjen-grotesk.woff2) format("woff2-variations");font-weight:400 700;font-display:swap}
@font-face{font-family:"Newsreader";src:url(/fonts/newsreader.woff2) format("woff2-variations");font-weight:200 800;font-display:swap}
@font-face{font-family:"Martian Mono";src:url(/fonts/martian-mono.woff2) format("woff2-variations");font-weight:100 800;font-display:swap}
:root{color-scheme:light dark;
--paper:oklch(97% 0.014 350);--surface:oklch(99% 0.007 350);--subtle:oklch(94% 0.022 350);--subtle-strong:oklch(90% 0.03 350);--rule:oklch(86% 0.028 350);
--ink:oklch(22% 0.045 330);--muted:oklch(38% 0.045 335);--faint:oklch(50% 0.04 340);
--solid:oklch(23% 0.05 330);--solid-hover:oklch(32% 0.06 330);--on-solid:oklch(96% 0.014 350);--solid-border:transparent;
--bloom:oklch(81% 0.14 352);--on-bloom:oklch(20% 0.045 330);--bloom-deep:oklch(52% 0.19 355);--bloom-wash:oklch(92% 0.05 352);
--danger:oklch(50% 0.17 28);--danger-wash:oklch(95% 0.025 28);--ok:oklch(56% 0.15 150);--focus:oklch(45% 0.15 260);
--code-bg:oklch(23% 0.05 330);--code-fg:oklch(96% 0.014 350);
--shadow:0 1px 2px oklch(22% 0.045 330 / .05),0 8px 24px -12px oklch(22% 0.045 330 / .12);
--r:0.875rem;--ease:cubic-bezier(.22,1,.36,1);
--ui:"Familjen Grotesk",ui-sans-serif,system-ui,sans-serif;--read:"Newsreader",ui-serif,Georgia,serif;--mono:"Martian Mono",ui-monospace,"Cascadia Mono",Menlo,monospace}
@media (prefers-color-scheme:dark){:root{
--paper:oklch(17% 0.007 345);--surface:oklch(20.5% 0.008 345);--subtle:oklch(23.5% 0.009 345);--subtle-strong:oklch(29% 0.011 345);--rule:oklch(32% 0.01 345);
--ink:oklch(95% 0.008 350);--muted:oklch(80% 0.01 345);--faint:oklch(68% 0.012 345);
--solid:oklch(80% 0.14 352);--solid-hover:oklch(85% 0.11 352);--on-solid:oklch(20% 0.03 340);--solid-border:transparent;
--bloom:oklch(80% 0.14 352);--on-bloom:oklch(20% 0.03 340);--bloom-deep:oklch(76% 0.15 355);--bloom-wash:oklch(27% 0.04 352);
--danger:oklch(72% 0.15 28);--danger-wash:oklch(24% 0.035 28);--ok:oklch(70% 0.16 150);--focus:oklch(74% 0.12 260);
--code-bg:oklch(13% 0.005 345);--code-fg:oklch(94% 0.008 350);
--shadow:0 1px 2px oklch(0% 0 0 / .3),0 10px 28px -14px oklch(0% 0 0 / .6)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:var(--paper);color:var(--ink);font:16px/1.55 var(--ui);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
::selection{background:var(--bloom);color:var(--on-bloom)}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}

/* top bar: the mark, the word, and room for an action */
.top{display:flex;align-items:center;gap:1rem;max-width:56rem;margin:0 auto;padding:1.25rem 1.5rem}
.brand{display:inline-flex;align-items:baseline;gap:.55rem;color:var(--ink);text-decoration:none}
.wordmark{display:inline-flex;align-items:baseline;font-weight:650;font-size:1.6rem;line-height:1;letter-spacing:-.02em}
.wordmark::after{content:"";width:.21em;height:.21em;margin-left:.05em;border-radius:50%;background:var(--bloom-deep)}
.brand-word{font-family:var(--mono);font-size:.72rem;font-weight:500;letter-spacing:.12em;text-transform:uppercase;color:var(--faint)}
.top-actions{margin-left:auto;display:flex;gap:.5rem}
.top-actions form{margin:0}

main{max-width:56rem;margin:0 auto;padding:1rem 1.5rem 5rem}
body.focus main{position:relative;max-width:32rem;padding-top:4.5rem}

/* the rings behind a single task */
.halo{position:absolute;top:-2.5rem;left:50%;width:22rem;translate:-50% 0;pointer-events:none;z-index:0}
.rings{display:block;width:100%;height:auto;overflow:visible}
.rings path{fill:none;stroke:var(--rule);stroke-width:1.1}
.rings path:nth-child(4){opacity:.7}.rings path:nth-child(5){opacity:.5}.rings path:nth-child(6){opacity:.3}
.rings path:first-child{stroke:var(--bloom)}
.panel{position:relative;z-index:1;background:var(--surface);border:1px solid var(--rule);border-radius:calc(var(--r) + 6px);padding:2rem 2rem 1.75rem;box-shadow:var(--shadow)}
.panel>:first-child{margin-top:0}
.panel>:last-child{margin-bottom:0}

h1{font-weight:650;font-size:1.85rem;line-height:1.15;letter-spacing:-.02em;margin:0 0 .75rem;text-wrap:balance}
body.wide h1{font-size:2.4rem}
h2{display:flex;align-items:center;gap:.5rem;font-size:.74rem;font-family:var(--mono);font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);margin:2.75rem 0 .85rem}
p{margin:.6rem 0}
.lede{font-family:var(--read);font-size:1.15rem;line-height:1.5;color:var(--muted)}
.panel p:not([class]),.panel li{color:var(--muted)}
.soft{color:var(--faint)}
.small{font-size:.88rem}
b,strong{color:var(--ink);font-weight:620}
a{color:var(--bloom-deep);text-decoration-thickness:1px;text-underline-offset:.18em}
a:hover{text-decoration-thickness:2px}
ol{padding-left:1.25rem;margin:1rem 0}
ol li{margin:.45rem 0;padding-left:.25rem}
ol li::marker{color:var(--bloom-deep);font-family:var(--mono);font-size:.8em}
ul{padding-left:1.1rem}
ul li::marker{color:var(--bloom-deep)}

code{font-family:var(--mono);font-size:.78em;background:var(--subtle);border-radius:6px;padding:.15em .4em;word-break:break-all}
.key{display:block;margin:.75rem 0;padding:.9rem 1rem;font-size:.85rem;line-height:1.5;background:var(--code-bg);color:var(--code-fg);border-radius:calc(var(--r) - 4px);user-select:all;cursor:copy}
.big{display:block;text-align:center;font-size:2.1rem;font-weight:600;letter-spacing:.3em;padding:.7em .5em .7em .8em;margin:1rem 0;background:var(--bloom-wash);color:var(--ink);border-radius:var(--r)}

.row{display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}
.row form{margin:0}
.grow{flex:1;min-width:0}
.stack{display:grid;gap:.75rem}

/* notices */
.warn{background:var(--danger-wash);color:var(--danger);border-radius:calc(var(--r) - 4px);padding:.8rem 1rem;margin:1rem 0;font-size:.95rem}
.warn a{color:inherit}
#msg:empty{display:none}

/* forms */
form{margin:1.25rem 0}
label{display:block;font-weight:600;font-size:.92rem;color:var(--ink);margin:1.1rem 0 .4rem}
input[type=text],input[type=password],input[type=url]{width:100%;font:inherit;font-size:1rem;padding:.7rem .85rem;border:1px solid var(--rule);border-radius:calc(var(--r) - 4px);background:var(--paper);color:var(--ink);transition:border-color .2s var(--ease),box-shadow .2s var(--ease)}
input::placeholder{color:var(--faint)}
input:focus{outline:none;border-color:var(--bloom-deep);box-shadow:0 0 0 4px var(--bloom-wash)}
label+input+p.small{margin-top:.4rem}

/* buttons: plum solid for the main thing, quiet outline for the rest */
button,.button{font:inherit;font-weight:600;font-size:.95rem;line-height:1;border:1px solid var(--solid-border);border-radius:999px;padding:.75rem 1.3rem;background:var(--solid);color:var(--on-solid);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:.4rem;transition:background .2s var(--ease),border-color .2s var(--ease),translate .2s var(--ease)}
button:hover,.button:hover{background:var(--solid-hover)}
button:active,.button:active{translate:0 1px}
button:disabled{opacity:.55;cursor:progress}
button.quiet,.button.quiet{background:transparent;color:var(--ink);border-color:var(--rule)}
button.quiet:hover,.button.quiet:hover{background:var(--subtle);border-color:var(--subtle-strong)}
button.danger{background:transparent;color:var(--danger);border-color:transparent}
button.danger:hover{background:var(--danger-wash)}
.sm{padding:.55rem .95rem;font-size:.88rem}
.panel form:last-child>p:last-child button,.panel>p>button[data-passkey]{width:100%;justify-content:center;padding:.9rem 1.3rem}

/* the dashboard */
.hero{display:flex;align-items:flex-end;gap:1rem;flex-wrap:wrap;margin:2rem 0 .5rem}
.hero h1{margin:0}
.stats{display:flex;gap:1.25rem;margin-left:auto;font-size:.9rem;color:var(--faint)}
.stats b{font-family:var(--mono);font-size:.95rem;font-weight:600;margin-right:.3rem}
.count{font-family:var(--mono);font-size:.7rem;letter-spacing:0;background:var(--subtle);color:var(--muted);border-radius:999px;padding:.15rem .5rem}
.card{background:var(--surface);border:1px solid var(--rule);border-radius:var(--r);padding:1.1rem 1.25rem;box-shadow:var(--shadow);transition:border-color .2s var(--ease)}
.card:hover{border-color:var(--subtle-strong)}
.card .actions{margin-top:1rem;padding-top:.9rem;border-top:1px solid var(--rule)}
.card .actions .sp{flex:1}
.card ul{margin:.6rem 0 0;color:var(--muted);font-size:.95rem}
.card ul li{margin:.3rem 0}
.card.pending{border-color:var(--bloom);background:linear-gradient(var(--bloom-wash),var(--surface) 4rem)}
.conn{display:flex;align-items:flex-start;gap:.9rem}
.mono{flex:none;display:grid;place-items:center;width:2.5rem;height:2.5rem;border-radius:calc(var(--r) - 3px);background:var(--bloom-wash);color:var(--bloom-deep);font-weight:650;font-size:1.1rem}
.name{font-weight:620;font-size:1.05rem;color:var(--ink)}
.sub{margin:.15rem 0 0;font-size:.88rem;color:var(--faint)}
.sub code{font-size:.74rem}
.pill{flex:none;display:inline-flex;align-items:center;gap:.4rem;font-size:.8rem;font-weight:600;color:var(--muted);background:var(--subtle);border-radius:999px;padding:.3rem .65rem .3rem .55rem;white-space:nowrap}
.pill::before{content:"";width:.5rem;height:.5rem;border-radius:50%;background:var(--faint)}
.pill.connected::before,.pill.ok::before{background:var(--ok)}
.pill.todo::before,.pill.wait::before{background:var(--bloom-deep)}
.pill.broken::before,.pill.bad::before{background:var(--danger)}
.tag{font-family:var(--mono);font-size:.68rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);border:1px solid var(--rule);border-radius:999px;padding:.15rem .5rem;margin-left:.4rem;vertical-align:.15em}
.list{background:var(--surface);border:1px solid var(--rule);border-radius:var(--r);box-shadow:var(--shadow);overflow:hidden}
.list>.item{display:flex;align-items:center;gap:.9rem;padding:.95rem 1.25rem}
.list>.item+.item{border-top:1px solid var(--rule)}
.list>a.item{color:var(--ink);text-decoration:none;font-weight:550;transition:background .2s var(--ease)}
.list>a.item:hover{background:var(--subtle)}
.list>a.item::after{content:"→";margin-left:auto;color:var(--faint)}
.list form{margin:0}
.device-icon{flex:none;width:2.5rem;height:2.5rem;border-radius:calc(var(--r) - 3px);background:var(--subtle);display:grid;place-items:center}
.device-icon::before{content:"";width:1.05rem;height:.72rem;border:1.5px solid var(--muted);border-radius:3px;box-shadow:0 4px 0 -2.5px var(--muted)}
.removed{opacity:.55}
.empty{border:1px dashed var(--rule);border-radius:var(--r);padding:1.5rem 1.25rem;text-align:center;color:var(--faint)}
.spacer{height:1.5rem}
.back{display:inline-flex;align-items:center;gap:.35rem;font-size:.9rem;color:var(--faint);text-decoration:none;margin-bottom:1rem}
.back::before{content:"←"}
.back:hover{color:var(--ink)}

/* the log */
.table{background:var(--surface);border:1px solid var(--rule);border-radius:var(--r);box-shadow:var(--shadow);overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:.9rem}
th,td{text-align:left;padding:.7rem 1rem;border-bottom:1px solid var(--rule);white-space:nowrap}
tr:last-child td{border-bottom:0}
th{font-family:var(--mono);font-size:.68rem;font-weight:500;letter-spacing:.1em;text-transform:uppercase;color:var(--faint);background:var(--subtle)}
td.t{font-family:var(--mono);font-size:.75rem;color:var(--muted)}
td .verb{font-family:var(--mono);font-size:.7rem;font-weight:600;color:var(--bloom-deep);margin-right:.4rem}
tbody tr:hover td{background:var(--paper)}

@media (max-width:560px){
.top,main{padding-left:1rem;padding-right:1rem}
.panel{padding:1.5rem 1.25rem}
body.wide h1{font-size:1.9rem}
.stats{margin-left:0}
.conn{flex-wrap:wrap}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`

// Passkeys need the browser's WebAuthn API. This turns the server's JSON
// options into what navigator.credentials wants, and the answer back into JSON.
export const JS = `(() => {
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0))
  const u64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '')
  const say = (t) => { const m = document.getElementById('msg'); if (m) m.textContent = t }
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || 'That didn\\u2019t work.')
    return j
  }
  async function register(btn) {
    const csrf = btn.dataset.csrf || ''
    const setupKey = document.getElementById('setup-key')
    const o = await post('/auth/register/options', { setupKey: setupKey ? setupKey.value.trim() : undefined, csrf })
    o.challenge = b64(o.challenge)
    o.user.id = b64(o.user.id)
    o.excludeCredentials = (o.excludeCredentials || []).map((c) => ({ ...c, id: b64(c.id) }))
    const cred = await navigator.credentials.create({ publicKey: o })
    const r = cred.response
    await post('/auth/register/verify', { csrf, response: {
      id: cred.id, rawId: u64(cred.rawId), type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults(),
      response: { clientDataJSON: u64(r.clientDataJSON), attestationObject: u64(r.attestationObject), transports: r.getTransports ? r.getTransports() : [] },
    } })
  }
  async function signin() {
    const o = await post('/auth/signin/options')
    o.challenge = b64(o.challenge)
    o.allowCredentials = (o.allowCredentials || []).map((c) => ({ ...c, id: b64(c.id) }))
    const cred = await navigator.credentials.get({ publicKey: o })
    const r = cred.response
    await post('/auth/signin/verify', { response: {
      id: cred.id, rawId: u64(cred.rawId), type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults(),
      response: { clientDataJSON: u64(r.clientDataJSON), authenticatorData: u64(r.authenticatorData), signature: u64(r.signature), userHandle: r.userHandle ? u64(r.userHandle) : undefined },
    } })
  }
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-passkey]')
    if (!btn) return
    e.preventDefault()
    btn.disabled = true
    say('')
    try {
      if (btn.dataset.passkey === 'signin') await signin()
      else await register(btn)
      location.href = btn.dataset.next || '/'
    } catch (err) {
      say(err && err.name === 'NotAllowedError' ? 'The passkey was cancelled or timed out. Try again.' : (err && err.message) || 'That didn\\u2019t work.')
      btn.disabled = false
    }
  })
})()
`
