import { type Def, type Row, heldKeys, pinnedKeys, statusOf } from './connections'
import { form, page, when } from './pages'
import { esc, type Env } from './util'

// What the owner sees. Plain words, one thing per page.

const vaultName = (env: Env) => env.VAULT_NAME || 'Your mine vault'

export function keyPage(env: Env, fresh: string) {
  return page(
    'Set the vault’s key',
    `<h1>One more step</h1>
<p>${esc(vaultName(env))} needs a key to lock your secrets with. It keeps the key apart from everything else, so nobody can read your secrets from its storage alone.</p>
<p>Here’s a new key, made just now and not kept anywhere:</p>
<p><code class="key">${esc(fresh)}</code></p>
<ol>
<li>Copy it, and keep a copy somewhere safe, like your password manager.</li>
<li>In Cloudflare, open <b>Workers &amp; Pages</b>, then this Worker, then <b>Settings</b>, <b>Variables and Secrets</b>.</li>
<li>Set <code>VAULT_KEY</code> to the key, as a secret, and deploy.</li>
<li>Come back and reload this page.</li>
</ol>
<p class="soft small">Or from a terminal: <code>npx wrangler secret put VAULT_KEY</code>, then paste it.</p>`,
    { status: 503 },
  )
}

export function setupPage(env: Env, next: string) {
  return page(
    'Set up your vault',
    `<h1>Set up ${esc(vaultName(env))}</h1>
<p>This vault keeps the keys mine uses for your connections, so they never sit on your computer.</p>
<p>First, make it yours. Paste the vault’s key (the <code>VAULT_KEY</code> you set when you deployed it), then make a passkey. Only you can sign in after this, with that passkey.</p>
<label for="setup-key">The vault’s key</label>
<input type="password" id="setup-key" autocomplete="off" spellcheck="false">
<p><button data-passkey="register" data-next="${esc(next)}">Make a passkey</button></p>
<p id="msg" class="warn" role="alert"></p>`,
  )
}

export function signInPage(env: Env, next: string, lead = '') {
  return page(
    'Sign in',
    `<h1>Sign in to ${esc(vaultName(env))}</h1>
${lead}
<p>Use your passkey.</p>
<p><button data-passkey="signin" data-next="${esc(next)}">Sign in with your passkey</button></p>
<p id="msg" class="warn" role="alert"></p>`,
    { status: 401 },
  )
}

export function message(title: string, body: string, status = 200) {
  return page(title, `<h1>${esc(title)}</h1><p>${body}</p><p><a href="/">Back to the vault</a></p>`, { status })
}

const STATUS_WORDS = { connected: 'Ready', todo: 'Needs its details', broken: 'Needs signing in again' } as const

function hostsList(d: Def) {
  return d.hosts.map((h) => `<code>${esc(h)}</code>`).join(' ')
}

function changes(cur: Def, next: Def) {
  const out: string[] = []
  if (cur.base !== next.base) out.push(`Address: <code>${esc(cur.base)}</code> becomes <code>${esc(next.base)}</code>`)
  if (JSON.stringify(cur.hosts) !== JSON.stringify(next.hosts)) out.push(`Where its secrets may go: ${hostsList(cur)} becomes ${hostsList(next)}`)
  if (JSON.stringify(cur.headers) !== JSON.stringify(next.headers))
    out.push(`How its secrets are sent: ${Object.entries(next.headers).map(([k, v]) => `<code>${esc(k)}: ${esc(v)}</code>`).join(' ') || 'no headers'}`)
  if (cur.auth !== next.auth) out.push(`How it signs in: ${cur.auth === 'oauth' ? 'sign-in' : 'typed details'} becomes ${next.auth === 'oauth' ? 'sign-in' : 'typed details'}`)
  if (JSON.stringify(cur.oauth ?? null) !== JSON.stringify(next.oauth ?? null)) out.push(`Its sign-in: ${next.oauth?.mcp ? 'found from the service' : `<code>${esc(next.oauth?.authorize ?? '')}</code>`}`)
  const fk = (d: Def) => JSON.stringify(d.fields.map((f) => [f.key, !!f.secret]).sort())
  if (fk(cur) !== fk(next)) out.push(`Its details: ${next.fields.map((f) => `${esc(f.label)}${f.secret ? ' (secret)' : ''}`).join(', ') || 'none'}`)
  return out
}

type DeviceRow = { id: string; name: string; created: number; last_used: number | null; revoked: number | null }

export async function dashboard(env: Env, csrf: string) {
  const rows = (await env.DB.prepare('SELECT * FROM connections ORDER BY id').all<Row>()).results
  const devices = (await env.DB.prepare('SELECT id, name, created, last_used, revoked FROM devices ORDER BY created DESC').all<DeviceRow>()).results
  const pending = rows.filter((r) => r.pending)
  let html = `<div class="row"><h1 class="grow">${esc(vaultName(env))}</h1>${form('/sign-out', csrf, '<button class="quiet">Sign out</button>')}</div>`

  if (pending.length) {
    html += `<h2>Changes waiting for you</h2><p class="soft">mine asked to change these. Until you say yes, they keep working the old way.</p>`
    for (const r of pending) {
      const cur = JSON.parse(r.def) as Def
      const next = JSON.parse(r.pending!) as Def
      html += `<div class="card"><p><b>${esc(next.name)}</b></p><ul>${changes(cur, next)
        .map((c) => `<li>${c}</li>`)
        .join('')}</ul><div class="row">${form(`/owner/connections/${r.id}/approve`, csrf, '<button>Allow the change</button>')}${form(`/owner/connections/${r.id}/reject`, csrf, '<button class="quiet">Keep it as it was</button>')}</div></div>`
    }
  }

  html += `<h2>Connections</h2>`
  if (!rows.length) html += `<p class="soft">None yet. They appear here when you connect something in mine.</p>`
  for (const r of rows) {
    const d = JSON.parse(r.def) as Def
    const s = await statusOf(env, r)
    html += `<div class="card"><div class="row"><b class="grow">${esc(d.name)}</b><span class="soft small">${STATUS_WORDS[s.status]}</span></div>
<p class="small soft">Its secrets only go to ${hostsList(d)}${r.read_only ? '. Read only.' : '.'}</p>
<div class="row"><a class="button" href="/connections/${r.id}/connect">${d.auth === 'oauth' ? 'Sign in' : 'Add its details'}</a>
${form(`/owner/connections/${r.id}/read-only`, csrf, `<input type="hidden" name="on" value="${r.read_only ? '0' : '1'}"><button class="quiet">${r.read_only ? 'Let it change things' : 'Make it read only'}</button>`)}
${form(`/owner/connections/${r.id}/forget`, csrf, '<button class="quiet">Forget it</button>')}</div></div>`
  }

  html += `<h2>Computers</h2>`
  if (!devices.length) html += `<p class="soft">No computers yet. Pair one from mine’s Settings.</p>`
  for (const d of devices) {
    html += `<div class="card row"><div class="grow"><b>${esc(d.name)}</b><br><span class="small soft">Paired ${when(d.created)}${d.last_used ? `, last used ${when(d.last_used)}` : ''}</span></div>${
      d.revoked ? '<span class="soft small">Removed</span>' : form(`/owner/devices/${d.id}/revoke`, csrf, '<button class="quiet">Remove</button>')
    }</div>`
  }

  html += `<h2>More</h2><ul class="plain"><li><a href="/log">What’s been sent</a></li><li><a href="#" data-passkey="add" data-csrf="${esc(csrf)}" data-next="/">Add another passkey</a></li></ul><p id="msg" class="warn" role="alert"></p>`
  return page(vaultName(env), html)
}

export async function logPage(env: Env) {
  const rows = (
    await env.DB.prepare('SELECT l.at, l.connection, l.method, l.host, l.status, d.name AS device FROM log l LEFT JOIN devices d ON d.id = l.device ORDER BY l.id DESC LIMIT 300').all<{
      at: number
      connection: string
      method: string
      host: string
      status: number
      device: string | null
    }>()
  ).results
  const body = rows.length
    ? `<table><tr><th>When</th><th>Computer</th><th>Connection</th><th>Request</th><th>Answer</th></tr>${rows
        .map((r) => `<tr><td>${when(r.at)}</td><td>${esc(r.device ?? 'removed')}</td><td>${esc(r.connection)}</td><td>${esc(r.method)} ${esc(r.host)}</td><td>${r.status}</td></tr>`)
        .join('')}</table>`
    : '<p class="soft">Nothing yet.</p>'
  return page('What’s been sent', `<p><a href="/">Back</a></p><h1>What’s been sent</h1><p class="soft">Every request a computer made through the vault, newest first. Just where it went and what came back, never what was in it.</p>${body}`)
}

export function pairPage(env: Env, code: string, name: string, csrf: string | null, here: string) {
  const short = code.slice(0, 6)
  const top = `<h1>Pair a computer</h1>
<p><b>${esc(name)}</b> wants to use ${esc(vaultName(env))}.</p>
<p>mine shows these letters. Only say yes if they match exactly:</p>
<p><code class="big">${esc(short)}</code></p>`
  if (!csrf) return signInPage(env, here, top)
  return page(
    'Pair a computer',
    `${top}
<p class="soft">Once paired, this computer can use your connections through the vault. It can’t see your secrets, and you can remove it here any time.</p>
<div class="row">${form('/pair/approve', csrf, `<input type="hidden" name="code" value="${esc(code)}"><button>They match. Pair it</button>`)}${form(
      '/pair/deny',
      csrf,
      `<input type="hidden" name="code" value="${esc(code)}"><button class="quiet">Don’t pair</button>`,
    )}</div>`,
  )
}

export async function connectPage(env: Env, r: Row, csrf: string, held: Set<string>, pinnedNow: Record<string, string>, prefill: URLSearchParams, note = '') {
  const d = JSON.parse(r.def) as Def
  const s = await statusOf(env, r)
  const pinned = new Set(pinnedKeys(d))
  const needs = d.fields.filter((f) => f.secret || pinned.has(f.key))
  let html = `<p><a href="/">Back</a></p><h1>${esc(d.name)}</h1>${note}
<p>Its secrets only ever go to ${hostsList(d)}, over https.</p>`
  if (r.pending) html += `<p class="warn">mine asked to change how this connection works. <a href="/">Have a look</a> before you add anything.</p>`
  if (s.status === 'connected') html += `<p class="soft">It’s ready. You can close this tab and go back to mine${needs.length ? ', or change its details below' : ''}.</p>`

  if (needs.length) {
    const inputs = needs
      .map((f) => {
        const isSet = held.has(f.key)
        if (f.secret)
          return `<label for="f-${esc(f.key)}">${esc(f.label)}</label><input type="password" id="f-${esc(f.key)}" name="f.${esc(f.key)}" autocomplete="off" spellcheck="false" placeholder="${isSet ? 'Saved. Leave empty to keep it' : esc(f.placeholder ?? '')}">${f.help ? `<p class="small soft">${esc(f.help)}</p>` : ''}`
        const value = pinnedNow[f.key] ?? prefill.get(f.key) ?? ''
        return `<label for="f-${esc(f.key)}">${esc(f.label)}</label><input type="${f.url ? 'url' : 'text'}" id="f-${esc(f.key)}" name="f.${esc(f.key)}" value="${esc(value)}" spellcheck="false" placeholder="${esc(f.placeholder ?? '')}"><p class="small soft">${f.help ? esc(f.help) + ' ' : ''}This decides where its secrets go, so the vault keeps it.</p>`
      })
      .join('')
    html += form(`/connections/${r.id}/connect`, csrf, `${inputs}<p><button>Save</button></p>`)
  }
  if (d.auth === 'oauth') {
    const ready = heldKeys(d).every((k) => held.has(k))
    html += ready
      ? form(`/connections/${r.id}/connect/sign-in`, csrf, `<p><button>${s.status === 'connected' ? 'Sign in again' : `Sign in to ${esc(d.name)}`}</button></p>`)
      : `<p class="soft">Save the details above, then you can sign in.</p>`
  }
  return page(d.name, html)
}

export function clientPage(d: Def, id: string, csrf: string, signIn: string, redirect: string, why: string) {
  return page(
    d.name,
    `<p><a href="/connections/${esc(id)}/connect">Back</a></p><h1>${esc(d.name)} needs one more thing</h1>
<p>${esc(why)} Register an app with it (it may call this an OAuth app or client), and give it this address to send you back to:</p>
<p><code>${esc(redirect)}</code></p>
<p>Then paste what it gives you here. The vault keeps them locked like your other secrets.</p>
${form(
  `/connections/${id}/connect/client`,
  csrf,
  `<input type="hidden" name="signIn" value="${esc(signIn)}">
<label for="cid">Client ID</label><input type="text" id="cid" name="id" autocomplete="off" spellcheck="false">
<label for="csec">Client secret</label><input type="password" id="csec" name="secret" autocomplete="off" spellcheck="false">
<p class="small soft">Some services don’t give a secret. Leave it empty then.</p>
<p><button>Save and sign in</button></p>`,
)}`,
  )
}
