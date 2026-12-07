import { askMissing, putBlob } from './blobs'
import { VIEW_JS } from './bridge'
import { ensureSchema } from './db'
import { frame, notFound } from './frames'
import { keyBytes, newKey } from './key'
import { VIEW_CSS } from './look'
import { auth, checkCsrf, endSession, hasOwner, session, type Session } from './owner'
import { CSS, JS } from './pages'
import { claim, CODE, cleanName, decide, device, seen } from './pair'
import { listScreens, publish, relink, relinkScreen, restore, SHARE_ID, turnOff, unshare, type ShareRow } from './screens'
import { dashboard, keyPage, message, pairPage, setupPage, signInPage, versionsPage } from './ui'
import { type Env, json, now, Refused, safeNext, shareError, viewHost, viewOrigin } from './util'
import { viewer } from './view'

// mine share: see ../spec/mine-share.md and README.md.
//
// Three kinds of caller. Anyone with a link sees a frozen screen at /s/<id>,
// its widgets sandboxed at /w/. A paired computer (mine) sends a bearer token
// and can only upload files and point its own screens' links at them. The
// owner, in a browser, signs in with a passkey and is the only one who can
// pair or remove computers, turn links off, give new ones and go back.

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      await ensureSchema(env.DB)
      return await route(req, env)
    } catch (e) {
      if (e instanceof Refused) return shareError(e.status, e.message, {}, e.extra)
      console.error('share error', (e as Error)?.name, (e as Error)?.message)
      return shareError(500, 'Something went wrong in the share.')
    }
  },
} satisfies ExportedHandler<Env>

const STATIC: Record<string, [string, string]> = {
  '/assets/share.css': [CSS, 'text/css; charset=utf-8'],
  '/assets/share.js': [JS, 'text/javascript; charset=utf-8'],
  '/assets/view.css': [VIEW_CSS, 'text/css; charset=utf-8'],
  '/assets/view.js': [VIEW_JS, 'text/javascript; charset=utf-8'],
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname
  const vh = viewHost(env)

  // --- a view host of its own serves shared widgets and nothing else ---------------
  if (vh && url.host.toLowerCase() === vh) return path.startsWith('/w/') && req.method === 'GET' ? frame(env, req, path) : notFound(env)
  if (path.startsWith('/w/')) return !vh && req.method === 'GET' ? frame(env, req, path) : notFound(env)

  // --- open to anyone --------------------------------------------------------------
  if (path === '/.well-known/mine-share' && req.method === 'GET') return json({ mineShare: 1, name: env.SHARE_NAME || 'mine share', pair: '/pair', view: viewOrigin(env, url) })
  const asset = STATIC[path]
  if (asset) return new Response(asset[0], { headers: { 'content-type': asset[1], 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } })
  if (path === '/pair/claim' && req.method === 'POST') return claim(env, await body(req))
  if (path.startsWith('/s/') && req.method === 'GET') return (await viewer(env, url)) ?? message('Not found', 'There’s nothing here.', 404)

  // --- a paired computer -----------------------------------------------------------
  if (path.startsWith('/blobs/') || path === '/screens' || path.startsWith('/screens/')) return computer(req, env, url)

  return owner(req, env, url)
}

async function computer(req: Request, env: Env, url: URL): Promise<Response> {
  const dev = await device(env, req)
  if (!dev) return shareError(401, 'This computer isn’t paired with the share, or was removed.')
  const path = url.pathname
  const m = req.method
  if (path === '/blobs/missing') return m === 'POST' ? askMissing(env, await body(req)) : shareError(405, 'Use POST.')
  const b = path.match(/^\/blobs\/([^/]+)$/)
  if (b) return m === 'PUT' ? putBlob(env, req, b[1]) : shareError(405, 'Use PUT.')
  if (path === '/screens') return m === 'GET' ? listScreens(env, dev.id, url.origin) : shareError(405, 'Use GET.')
  const s = path.match(/^\/screens\/([^/]+)(\/relink)?$/)
  if (!s) return shareError(404, 'Nothing here.')
  const screen = decodeURIComponent(s[1])
  if (s[2]) return m === 'POST' ? relinkScreen(env, dev.id, screen, url.origin) : shareError(405, 'Use POST.')
  if (m === 'PUT') return publish(env, dev.id, screen, await body(req), url.origin)
  if (m === 'DELETE') return unshare(env, dev.id, screen)
  return shareError(405, 'Use PUT or DELETE.')
}

async function pairGet(env: Env, url: URL, s: Session | null) {
  const code = url.searchParams.get('code') ?? ''
  if (!CODE.test(code)) return message('That link isn’t right', 'Start pairing again from mine.', 400)
  const p = await seen(env, code, cleanName(url.searchParams.get('name')))
  if (!p || p.state === 'spent') return message('Already used', 'That pairing link has been used. Start again from mine if you need to.', 410)
  if (p.state === 'approved') return message('Paired', 'This computer is paired. You can close this tab.')
  if (p.state === 'denied') return message('Not paired', 'You said no to this computer.')
  if (p.expires < now()) return message('That link has expired', 'Pairing links last ten minutes. Start again from mine.', 410)
  return pairPage(env, code, p.name, s?.csrf ?? null, url.pathname + url.search)
}

const shareRow = (env: Env, id: string) => (SHARE_ID.test(id) ? env.DB.prepare('SELECT * FROM shares WHERE id = ?').bind(id).first<ShareRow>() : Promise.resolve(null))

async function ownerGet(env: Env, url: URL, s: Session | null) {
  const here = url.pathname + url.search
  if (!(await hasOwner(env))) return setupPage(env, safeNext(here))
  if (url.pathname === '/pair') return pairGet(env, url, s)
  if (!s) return signInPage(env, safeNext(here))
  if (url.pathname === '/') return dashboard(env, s.csrf, url.origin)
  const v = url.pathname.match(/^\/shares\/([A-Za-z0-9_-]+)$/)
  const row = v && (await shareRow(env, v[1]))
  if (row) return versionsPage(env, row, s.csrf, url.origin)
  return message('Not found', 'There’s nothing here.', 404)
}

async function owner(req: Request, env: Env, url: URL): Promise<Response> {
  if (!keyBytes(env)) return keyPage(env, newKey())
  const path = url.pathname
  if (path.startsWith('/auth/') && req.method === 'POST') return auth(env, req, path)
  const s = await session(env, req)
  if (req.method === 'GET') return ownerGet(env, url, s)
  if (req.method !== 'POST') return shareError(405, 'Not allowed.')
  // every owner POST: signed in, from this share's own page, with the session's token
  const f = await req.formData().catch(() => null)
  if (!s || !f || !(await checkCsrf(req, s, f.get('csrf') as string | null))) return message('Sign in again', 'That didn’t come from a signed-in share page, so the share ignored it. <a href="/">Sign in</a> and try again.', 403)
  return ownerPost(env, req, path, f)
}

const back = (to = '/') => new Response(null, { status: 303, headers: { location: to } })

async function pairDecision(env: Env, path: string, f: FormData) {
  const code = String(f.get('code') ?? '')
  if (!CODE.test(code)) return message('That link isn’t right', 'Start pairing again from mine.', 400)
  const yes = path === '/pair/approve'
  if (!(await decide(env, code, yes))) return message('That didn’t work', 'That pairing link has expired or was already used. Start again from mine.', 410)
  return yes ? message('Paired', 'mine will finish in a moment. You can close this tab.') : message('Not paired', 'mine won’t be able to share from that computer.')
}

async function shareAction(env: Env, id: string, what: string, f: FormData) {
  const row = await shareRow(env, id)
  if (!row || row.revokedAt) return message('That link is off', 'There’s nothing to change on it.', 404)
  if (what === 'off') await turnOff(env, id)
  if (what === 'relink') return back(`/shares/${await relink(env, row)}`)
  if (what === 'restore') await restore(env, id, Number(f.get('version')))
  return back(what === 'restore' ? `/shares/${id}` : '/')
}

async function ownerPost(env: Env, req: Request, path: string, f: FormData): Promise<Response> {
  if (path === '/sign-out') return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': await endSession(env, req) } })
  if (path === '/pair/approve' || path === '/pair/deny') return pairDecision(env, path, f)
  const dv = path.match(/^\/owner\/devices\/([A-Za-z0-9_-]+)\/revoke$/)
  if (dv) {
    await env.DB.prepare('UPDATE devices SET revoked = ? WHERE id = ? AND revoked IS NULL').bind(now(), dv[1]).run()
    return back()
  }
  const sh = path.match(/^\/owner\/shares\/([A-Za-z0-9_-]+)\/(off|relink|restore)$/)
  if (sh) return shareAction(env, sh[1], sh[2], f)
  return message('Not found', 'There’s nothing here.', 404)
}

async function body(req: Request): Promise<unknown> {
  const text = await req.text()
  if (text.length > 1_000_000) throw new Refused(413, 'That’s too big.')
  try {
    return JSON.parse(text)
  } catch {
    throw new Refused(400, 'Send JSON.')
  }
}
