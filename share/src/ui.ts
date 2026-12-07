import { form, page, when } from './pages'
import { linkOf, type ShareRow } from './screens'
import { esc, type Env } from './util'

// What the owner sees. Plain words, one thing per page.

const shareName = (env: Env) => env.SHARE_NAME || 'Your mine share'

const back = (href: string, label = 'Back') => `<a class="back" href="${esc(href)}">${esc(label)}</a>`

export function keyPage(env: Env, fresh: string) {
  return page(
    'Set the share’s key',
    `<h1>One more step</h1>
<p class="lede">${esc(shareName(env))} needs a key, so only you can make it yours. Nobody who finds its address first can claim it without the key.</p>
<p>Here’s a new key, made just now and not kept anywhere:</p>
<code class="key">${esc(fresh)}</code>
<ol>
<li>Copy it, and keep a copy somewhere safe, like your password manager.</li>
<li>In Cloudflare, open <b>Workers &amp; Pages</b>, then this Worker, then <b>Settings</b>, <b>Variables and Secrets</b>.</li>
<li>Set <code>SHARE_KEY</code> to the key, as a secret, and deploy.</li>
<li>Come back and reload this page.</li>
</ol>
<p class="soft small">Or from a terminal: <code>npx wrangler secret put SHARE_KEY</code>, then paste it.</p>`,
    { status: 503 },
  )
}

export function setupPage(env: Env, next: string) {
  return page(
    'Set up your share',
    `<h1>Set up ${esc(shareName(env))}</h1>
<p class="lede">This share shows copies of your mine screens at links you can send to anyone.</p>
<p>First, make it yours. Paste the share’s key (the <code>SHARE_KEY</code> you set when you deployed it), then make a passkey. Only you can sign in after this, with that passkey.</p>
<label for="setup-key">The share’s key</label>
<input type="password" id="setup-key" autocomplete="off" spellcheck="false">
<p><button data-passkey="register" data-next="${esc(next)}">Make a passkey</button></p>
<p id="msg" class="warn" role="alert"></p>`,
  )
}

export function signInPage(env: Env, next: string, lead = '') {
  return page(
    'Sign in',
    `${lead || `<h1>Sign in to ${esc(shareName(env))}</h1><p class="lede">Your passkey is the only way in.</p>`}
<p><button data-passkey="signin" data-next="${esc(next)}">Sign in with your passkey</button></p>
<p id="msg" class="warn" role="alert"></p>`,
    { status: 401 },
  )
}

export function message(title: string, body: string, status = 200) {
  return page(title, `<h1>${esc(title)}</h1><p class="lede">${body}</p><p><a href="/">Back to the share</a></p>`, { status })
}

type DeviceRow = { id: string; name: string; created: number; last_used: number | null; revoked: number | null }
type ListedShare = ShareRow & { versions: number; computer: string | null }

const initial = (name: string) => esc((name.trim()[0] ?? '?').toUpperCase())

function shareCard(s: ListedShare, csrf: string, origin: string) {
  const url = linkOf(origin, s.id)
  const live = !s.revokedAt
  const actions = live
    ? `<a class="button sm quiet" href="${esc(url)}" target="_blank" rel="noopener">Open</a><a class="button sm quiet" href="/shares/${esc(s.id)}">Versions</a>${form(`/owner/shares/${s.id}/relink`, csrf, '<button class="quiet sm">New link</button>')}<span class="sp"></span>${form(`/owner/shares/${s.id}/off`, csrf, '<button class="danger sm">Turn off</button>')}`
    : `<a class="button sm quiet" href="/shares/${esc(s.id)}">Versions</a>`
  return `<div class="card${live ? '' : ' removed'}"><div class="conn"><span class="mono" aria-hidden="true">${initial(s.name)}</span><div class="grow"><div class="name">${esc(s.name)}</div>
<p class="sub">${live ? `<code>${esc(url)}</code>` : `Off since ${when(s.revokedAt!)}`}</p><p class="sub">Pushed ${when(s.pushedAt)} from ${esc(s.computer ?? 'a removed computer')}, ${s.versions} ${s.versions === 1 ? 'version' : 'versions'}</p></div><span class="pill ${live ? 'ok' : ''}">${live ? 'Live' : 'Off'}</span></div>
<div class="row actions">${actions}</div></div>`
}

async function listShares(env: Env) {
  return (
    await env.DB.prepare(
      'SELECT s.*, d.name AS computer, (SELECT COUNT(*) FROM versions v WHERE v.share = s.id) AS versions FROM shares s LEFT JOIN devices d ON d.id = s.device ORDER BY s.revokedAt IS NOT NULL, s.pushedAt DESC LIMIT 200',
    ).all<ListedShare>()
  ).results
}

function devicesList(devices: DeviceRow[], csrf: string) {
  if (!devices.length) return `<div class="empty">No computers yet. Pair one from mine’s Settings.</div>`
  return `<div class="list">${devices
    .map(
      (d) =>
        `<div class="item${d.revoked ? ' removed' : ''}"><span class="device-icon" aria-hidden="true"></span><div class="grow"><div class="name">${esc(d.name)}</div><span class="small soft">Paired ${when(d.created)}${d.last_used ? `, last used ${when(d.last_used)}` : ''}</span></div>${
          d.revoked ? '<span class="pill">Removed</span>' : form(`/owner/devices/${d.id}/revoke`, csrf, '<button class="danger sm">Remove</button>')
        }</div>`,
    )
    .join('')}</div>`
}

export async function dashboard(env: Env, csrf: string, origin: string) {
  const shares = await listShares(env)
  const devices = (await env.DB.prepare('SELECT id, name, created, last_used, revoked FROM devices ORDER BY created DESC').all<DeviceRow>()).results
  const live = shares.filter((s) => !s.revokedAt)
  const off = shares.filter((s) => s.revokedAt)
  const computers = devices.filter((d) => !d.revoked).length
  let html = `<div class="hero"><h1>${esc(shareName(env))}</h1><div class="stats"><span><b>${live.length}</b>${live.length === 1 ? 'link' : 'links'}</span><span><b>${computers}</b>${computers === 1 ? 'computer' : 'computers'}</span></div></div>
<p class="lede">Copies of your mine screens, each at its own link. Anyone with a link can look, and nobody can change anything.</p>`
  html += `<h2>Shared screens <span class="count">${live.length}</span></h2>`
  html += live.length ? `<div class="stack">${live.map((s) => shareCard(s, csrf, origin)).join('')}</div>` : `<div class="empty">Nothing shared yet. Share a screen from mine.</div>`
  if (off.length) html += `<h2>Turned off <span class="count">${off.length}</span></h2><div class="stack">${off.map((s) => shareCard(s, csrf, origin)).join('')}</div>`
  html += `<h2>Computers <span class="count">${computers}</span></h2>${devicesList(devices, csrf)}`
  html += `<h2>More</h2><div class="list"><a class="item" href="#" data-passkey="add" data-csrf="${esc(csrf)}" data-next="/">Add another passkey</a></div><p id="msg" class="warn" role="alert"></p>`
  return page(shareName(env), html, { layout: 'wide', actions: form('/sign-out', csrf, '<button class="quiet sm">Sign out</button>') })
}

type VersionRow = { id: number; manifest: string; pushedAt: number }

export async function versionsPage(env: Env, s: ShareRow, csrf: string, origin: string) {
  const rows = (await env.DB.prepare('SELECT id, manifest, pushedAt FROM versions WHERE share = ? ORDER BY id DESC LIMIT 100').bind(s.id).all<VersionRow>()).results
  const live = !s.revokedAt
  let shown = false
  const items = rows
    .map((v, i) => {
      const current = !shown && v.manifest === s.manifest
      if (current) shown = true
      const action = current ? '<span class="pill ok">Showing</span>' : live ? form(`/owner/shares/${s.id}/restore`, csrf, `<input type="hidden" name="version" value="${v.id}"><button class="quiet sm">Go back to this</button>`) : ''
      return `<div class="item"><div class="grow"><div class="name">Version ${rows.length - i}</div><span class="small soft">Pushed ${when(v.pushedAt)}</span></div>${action}</div>`
    })
    .join('')
  const head = live ? `<p class="sub"><a href="${esc(linkOf(origin, s.id))}" target="_blank" rel="noopener">${esc(linkOf(origin, s.id))}</a></p>` : `<p class="warn">This link is off. Pushing the screen again from mine makes a new one.</p>`
  return page(
    s.name,
    `<div class="spacer"></div>${back('/')}<h1>${esc(s.name)}</h1>${head}<p class="lede">Every push of this screen, newest first. Going back shows an earlier one at the same link, until mine pushes again.</p><h2>Versions <span class="count">${rows.length}</span></h2><div class="list">${items}</div>`,
    { layout: 'wide' },
  )
}

export function pairPage(env: Env, code: string, name: string, csrf: string | null, here: string) {
  const short = code.slice(0, 6)
  const top = `<h1>Pair a computer</h1>
<p class="lede"><b>${esc(name)}</b> wants to share screens through ${esc(shareName(env))}.</p>
<p>mine shows these letters. Only say yes if they match exactly:</p>
<code class="big">${esc(short)}</code>`
  if (!csrf) return signInPage(env, here, top)
  return page(
    'Pair a computer',
    `${top}
<p class="soft small">Once paired, this computer can put copies of its screens here, each at a link anyone can open. You can remove it here any time.</p>
<div class="row">${form('/pair/approve', csrf, `<input type="hidden" name="code" value="${esc(code)}"><button>They match. Pair it</button>`)}${form(
      '/pair/deny',
      csrf,
      `<input type="hidden" name="code" value="${esc(code)}"><button class="quiet">Don’t pair</button>`,
    )}</div>`,
  )
}
