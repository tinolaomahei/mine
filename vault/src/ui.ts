import { type Def, type Row, heldKeys, pinnedKeys, statusOf } from './connections'
import { form, page, when } from './pages'
import { esc, type Env } from './util'

// What the owner sees. Plain words, one thing per page.

const vaultName = (env: Env) => env.VAULT_NAME || 'Your mine vault'

const back = (href: string, label = 'Back') => `<a class="back" href="${esc(href)}">${esc(label)}</a>`

export function keyPage(env: Env, fresh: string) {
  return page(
    'Set the vault’s key',
    `<h1>One more step</h1>
<p class="lede">${esc(vaultName(env))} needs a key to lock your secrets with. It keeps the key apart from everything else, so nobody can read your secrets from its storage alone.</p>
<p>Here’s a new key, made just now and not kept anywhere:</p>
<code class="key">${esc(fresh)}</code>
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
<p class="lede">This vault keeps the keys mine uses for your connections, so they never sit on your computer.</p>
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
    `${lead || `<h1>Sign in to ${esc(vaultName(env))}</h1><p class="lede">Your passkey is the only way in.</p>`}
<p><button data-passkey="signin" data-next="${esc(next)}">Sign in with your passkey</button></p>
<p id="msg" class="warn" role="alert"></p>`,
    { status: 401 },
  )
}

export function message(title: string, body: string, status = 200) {
  return page(title, `<h1>${esc(title)}</h1><p class="lede">${body}</p><p><a href="/">Back to the vault</a></p>`, { status })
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
  if (JSON.stringify(cur.sign ?? null) !== JSON.stringify(next.sign ?? null)) out.push(`Signing links to files: ${next.sign ? `on, in the region <code>${esc(next.sign.region)}</code>` : 'off'}`)
  const fk = (d: Def) => JSON.stringify(d.fields.map((f) => [f.key, !!f.secret]).sort())
  if (fk(cur) !== fk(next)) out.push(`Its details: ${next.fields.map((f) => `${esc(f.label)}${f.secret ? ' (secret)' : ''}`).join(', ') || 'none'}`)
  return out
}

const initial = (name: string) => esc((name.trim()[0] ?? '?').toUpperCase())

type DeviceRow = { id: string; name: string; created: number; last_used: number | null; revoked: number | null }

export async function dashboard(env: Env, csrf: string) {
  const rows = (await env.DB.prepare('SELECT * FROM connections ORDER BY id').all<Row>()).results
  const devices = (await env.DB.prepare('SELECT id, name, created, last_used, revoked FROM devices ORDER BY created DESC').all<DeviceRow>()).results
  const pending = rows.filter((r) => r.pending)
  const live = devices.filter((d) => !d.revoked).length
  let html = `<div class="hero"><h1>${esc(vaultName(env))}</h1><div class="stats"><span><b>${rows.length}</b>${rows.length === 1 ? 'connection' : 'connections'}</span><span><b>${live}</b>${live === 1 ? 'computer' : 'computers'}</span></div></div>
<p class="lede">The keys mine uses for your connections live here, not on your computers.</p>`

  if (pending.length) {
    html += `<h2>Changes waiting for you <span class="count">${pending.length}</span></h2><p class="soft small">mine asked to change these. Until you say yes, they keep working the old way.</p><div class="stack">`
    for (const r of pending) {
      const cur = JSON.parse(r.def) as Def
      const next = JSON.parse(r.pending!) as Def
      html += `<div class="card pending"><div class="conn"><span class="mono" aria-hidden="true">${initial(next.name)}</span><div class="grow"><div class="name">${esc(next.name)}</div><ul>${changes(cur, next)
        .map((c) => `<li>${c}</li>`)
        .join('')}</ul></div></div><div class="row actions">${form(`/owner/connections/${r.id}/approve`, csrf, '<button class="sm">Allow the change</button>')}${form(`/owner/connections/${r.id}/reject`, csrf, '<button class="quiet sm">Keep it as it was</button>')}</div></div>`
    }
    html += `</div>`
  }

  html += `<h2>Connections <span class="count">${rows.length}</span></h2>`
  if (!rows.length) html += `<div class="empty">None yet. They appear here when you connect something in mine.</div>`
  else html += `<div class="stack">`
  for (const r of rows) {
    const d = JSON.parse(r.def) as Def
    const s = await statusOf(env, r)
    html += `<div class="card"><div class="conn"><span class="mono" aria-hidden="true">${initial(d.name)}</span><div class="grow"><div class="name">${esc(d.name)}${r.read_only ? '<span class="tag">Read only</span>' : ''}</div>
<p class="sub">Its secrets only go to ${hostsList(d)}</p></div><span class="pill ${s.status}">${STATUS_WORDS[s.status]}</span></div>
<div class="row actions"><a class="button sm${s.status === 'connected' ? ' quiet' : ''}" href="/connections/${r.id}/connect">${d.auth === 'oauth' ? 'Sign in' : 'Add its details'}</a>
${form(`/owner/connections/${r.id}/read-only`, csrf, `<input type="hidden" name="on" value="${r.read_only ? '0' : '1'}"><button class="quiet sm">${r.read_only ? 'Let it change things' : 'Make it read only'}</button>`)}<span class="sp"></span>
${form(`/owner/connections/${r.id}/forget`, csrf, '<button class="danger sm">Forget it</button>')}</div></div>`
  }
  if (rows.length) html += `</div>`

  html += `<h2>Computers <span class="count">${live}</span></h2>`
  if (!devices.length) html += `<div class="empty">No computers yet. Pair one from mine’s Settings.</div>`
  else
    html += `<div class="list">${devices
      .map(
        (d) =>
          `<div class="item${d.revoked ? ' removed' : ''}"><span class="device-icon" aria-hidden="true"></span><div class="grow"><div class="name">${esc(d.name)}</div><span class="small soft">Paired ${when(d.created)}${d.last_used ? `, last used ${when(d.last_used)}` : ''}</span></div>${
            d.revoked ? '<span class="pill">Removed</span>' : form(`/owner/devices/${d.id}/revoke`, csrf, '<button class="danger sm">Remove</button>')
          }</div>`,
      )
      .join('')}</div>`

  html += `<h2>More</h2><div class="list"><a class="item" href="/log">What’s been sent</a><a class="item" href="#" data-passkey="add" data-csrf="${esc(csrf)}" data-next="/">Add another passkey</a></div><p id="msg" class="warn" role="alert"></p>`
  return page(vaultName(env), html, { layout: 'wide', actions: form('/sign-out', csrf, '<button class="quiet sm">Sign out</button>') })
}

export async function logPage(env: Env) {
  const rows = (
    await env.DB.prepare('SELECT l.at, l.device AS id, l.connection, l.method, l.host, l.status, d.name AS device FROM log l LEFT JOIN devices d ON d.id = l.device ORDER BY l.id DESC LIMIT 300').all<{
      at: number
      id: string | null
      connection: string
      method: string
      host: string
      status: number
      device: string | null
    }>()
  ).results
  const kind = (s: number) => (s >= 200 && s < 400 ? 'ok' : s >= 400 ? 'bad' : '')
  const body = rows.length
    ? `<div class="table"><table><thead><tr><th>When</th><th>Computer</th><th>Connection</th><th>Request</th><th>Answer</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td class="t">${when(r.at)}</td><td>${esc(r.device ?? (r.id ? 'removed' : 'anyone with the link'))}</td><td>${esc(r.connection)}</td><td><span class="verb">${esc(r.method)}</span>${esc(r.host)}</td><td><span class="pill ${kind(r.status)}">${r.status}</span></td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : '<div class="empty">Nothing yet.</div>'
  return page(
    'What’s been sent',
    `<div class="spacer"></div>${back('/')}<h1>What’s been sent</h1><p class="lede">Every request a computer made through the vault, newest first. Just where it went and what came back, never what was in it.</p><h2>Latest <span class="count">${rows.length}</span></h2>${body}`,
    { layout: 'wide' },
  )
}

export function pairPage(env: Env, code: string, name: string, csrf: string | null, here: string) {
  const short = code.slice(0, 6)
  const top = `<h1>Pair a computer</h1>
<p class="lede"><b>${esc(name)}</b> wants to use ${esc(vaultName(env))}.</p>
<p>mine shows these letters. Only say yes if they match exactly:</p>
<code class="big">${esc(short)}</code>`
  if (!csrf) return signInPage(env, here, top)
  return page(
    'Pair a computer',
    `${top}
<p class="soft small">Once paired, this computer can use your connections through the vault. It can’t see your secrets, and you can remove it here any time.</p>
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
  let html = `${back('/')}<div class="conn"><span class="mono" aria-hidden="true">${initial(d.name)}</span><div class="grow"><h1>${esc(d.name)}</h1></div><span class="pill ${s.status}">${STATUS_WORDS[s.status]}</span></div>${note}
<p class="sub">Its secrets only ever go to ${hostsList(d)}, over https.</p>`
  if (r.pending) html += `<p class="warn">mine asked to change how this connection works. <a href="/">Have a look</a> before you add anything.</p>`
  if (s.status === 'connected') html += `<p class="soft">It’s ready. You can close this tab and go back to mine${needs.length ? ', or change its details below' : ''}.</p>`

  if (needs.length) {
    const inputs = needs
      .map((f) => {
        const isSet = held.has(f.key)
        if (f.secret)
          return `<label for="f-${esc(f.key)}">${esc(f.label)}</label><input type="password" id="f-${esc(f.key)}" name="f.${esc(f.key)}" autocomplete="off" spellcheck="false" placeholder="${isSet ? 'Saved. Leave empty to keep it' : esc(f.placeholder ?? '')}">${f.help ? `<p class="small soft">${esc(f.help)}</p>` : ''}`
        const value = pinnedNow[f.key] ?? prefill.get(f.key) ?? ''
        return `<label for="f-${esc(f.key)}">${esc(f.label)}</label><input type="${f.url ? 'url' : 'text'}" id="f-${esc(f.key)}" name="f.${esc(f.key)}" value="${esc(value)}" spellcheck="false" placeholder="${esc(f.placeholder ?? '')}"><p class="small soft">${f.help ? esc(f.help) + ' ' : ''}${f.key === d.sign?.access ? 'It goes with the secret key, and shows in the links the vault signs.' : 'This decides where its secrets go, so the vault keeps it.'}</p>`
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
    `${back(`/connections/${id}/connect`)}<h1>${esc(d.name)} needs one more thing</h1>
<p class="lede">${esc(why)}</p>
<p>Register an app with it (it may call this an OAuth app or client), and give it this address to send you back to:</p>
<code class="key">${esc(redirect)}</code>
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
