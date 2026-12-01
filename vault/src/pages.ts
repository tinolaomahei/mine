import { esc } from './util'

// The owner's pages: plain HTML, a little CSS, and one small script for passkeys.

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'"

export function page(title: string, body: string, init: { status?: number; headers?: Record<string, string> } = {}) {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="same-origin">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/assets/vault.css">
<script src="/assets/vault.js" defer></script>
<main>
${body}
</main>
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

export const CSS = `:root{color-scheme:light dark;--bg:#faf8f4;--fg:#22201c;--soft:#6b665e;--line:#e4dfd6;--card:#fff;--accent:#2f5d50;--accent-fg:#fff;--warn:#8a3b12;--warn-bg:#fbefe6}
@media (prefers-color-scheme:dark){:root{--bg:#171614;--fg:#eeeae3;--soft:#a39d93;--line:#34312c;--card:#1f1e1b;--accent:#8cc5b2;--accent-fg:#10201b;--warn:#f0b48c;--warn-bg:#2e211a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:40rem;margin:0 auto;padding:3rem 1.25rem 4rem}
h1{font-size:1.6rem;line-height:1.2;margin:0 0 .75rem;letter-spacing:-.01em}
h2{font-size:1.1rem;margin:2.25rem 0 .5rem}
p{margin:.5rem 0}
.soft{color:var(--soft)}
.small{font-size:.9rem}
a{color:var(--accent)}
code,.code{font-family:ui-monospace,"Cascadia Mono",Menlo,monospace;font-size:.92em;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:.1em .35em;word-break:break-all}
.big{font-size:1.9rem;letter-spacing:.12em;padding:.3em .6em;display:inline-block;margin:.5rem 0}
.key{display:inline-block;padding:.5em .7em;font-size:1rem;user-select:all}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem;margin:.75rem 0}
.row{display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}
.row form{margin:0}
.grow{flex:1}
.warn{background:var(--warn-bg);color:var(--warn);border-radius:10px;padding:.75rem 1rem;margin:1rem 0}
label{display:block;font-weight:600;margin:1rem 0 .25rem}
input[type=text],input[type=password],input[type=url]{width:100%;font:inherit;padding:.55rem .7rem;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg)}
button,.button{font:inherit;font-weight:600;border:0;border-radius:999px;padding:.55rem 1.15rem;background:var(--accent);color:var(--accent-fg);cursor:pointer;text-decoration:none;display:inline-block}
button.quiet{background:transparent;color:var(--fg);border:1px solid var(--line)}
form{margin:1rem 0}
table{width:100%;border-collapse:collapse;font-size:.9rem}
th,td{text-align:left;padding:.4rem .5rem;border-bottom:1px solid var(--line)}
th{color:var(--soft);font-weight:600}
ul.plain{list-style:none;padding:0;margin:.25rem 0}
#msg:empty{display:none}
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
