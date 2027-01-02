import { call, upload } from './call'
import { CONNECTION_ID, approve, forget, getRow, held, pinnedKeys, putConnection, reject, setHeld, setKeys, statusOf, type Def } from './connections'
import { newKey, vaultKey } from './crypto'
import { ensureSchema } from './db'
import { files } from './files'
import { shared } from './links'
import { finishSignIn, NeedsClient, OAUTH_COOKIE, saveOwnerClient, startSignIn } from './oauth'
import { auth, checkCsrf, endSession, hasOwner, session, type Session } from './owner'
import { CSS, JS, page } from './pages'
import { sign } from './sign'
import { claim, CODE, cleanName, decide, device, seen } from './pair'
import { clientPage, connectPage, dashboard, keyPage, logPage, message, pairPage, setupPage, signInPage } from './ui'
import { cookie, cookies, type Env, json, now, Refused, safeNext, vaultError } from './util'

// mine vault: see ../spec/mine-vault.md and README.md.
//
// Two kinds of caller. A paired computer (mine) sends a bearer token and can
// only register connections and make calls. The owner, in a browser, signs in
// with a passkey and is the only one who can add secrets, approve changes,
// pair or remove computers, and read the log.

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      await ensureSchema(env.DB)
      return await route(req, env, ctx)
    } catch (e) {
      if (e instanceof Refused) return vaultError(e.status, e.message)
      console.error('vault error', (e as Error)?.name, (e as Error)?.message)
      return vaultError(500, 'Something went wrong in the vault.')
    }
  },
} satisfies ExportedHandler<Env>

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname
  const m = req.method

  // --- open to anyone --------------------------------------------------------------
  if (path === '/.well-known/mine-vault' && m === 'GET') return json({ mineVault: 1, name: env.VAULT_NAME || 'mine vault', pair: '/pair', features: ['oauth', 'stream', 'readOnly', 'upload', 'sign-s3', ...(env.FILES ? ['files', 'file-links'] : [])] })
  if (path === '/assets/vault.css') return new Response(CSS, { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=300' } })
  if (path === '/assets/vault.js') return new Response(JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' } })
  const fl = path.match(/^\/f\/([A-Za-z0-9_-]{43})$/)
  if (fl && (m === 'GET' || m === 'HEAD')) return shared(env, ctx, fl[1], m)
  if (path === '/pair/claim' && m === 'POST') return claim(env, await body(req))

  // --- a paired computer -----------------------------------------------------------
  const cm = path.match(/^\/connections\/([^/]+)$/)
  if (path === '/call' || path === '/call/upload' || path === '/sign' || path === '/files' || path.startsWith('/files/') || cm) {
    const dev = await device(env, req)
    if (!dev) return vaultError(401, 'This computer isn’t paired with the vault, or was removed.')
    // files, streamed through: the call is in the vault-call header (call.ts)
    if (path === '/call/upload') {
      if (m !== 'POST') return vaultError(405, 'Use POST.')
      return upload(env, ctx, dev.id, req)
    }
    if (path === '/call') {
      if (m !== 'POST') return vaultError(405, 'Use POST.')
      return call(env, ctx, dev.id, await body(req))
    }
    if (path === '/files' || path.startsWith('/files/')) return files(env, ctx, dev.id, req, url, () => body(req))
    if (path === '/sign') {
      if (m !== 'POST') return vaultError(405, 'Use POST.')
      return sign(env, ctx, dev.id, await body(req))
    }
    const id = decodeURIComponent(cm![1])
    if (!CONNECTION_ID.test(id)) return vaultError(400, 'A connection id is lowercase letters, digits and dashes.')
    if (m === 'PUT') return json(await putConnection(env, id, await body(req)))
    const row = await getRow(env, id)
    if (m === 'GET') return row ? json(await statusOf(env, row)) : vaultError(404, `The vault doesn’t know “${id}”.`)
    if (m === 'DELETE') {
      await forget(env, id)
      return json({ ok: true })
    }
    return vaultError(405, 'Use GET, PUT or DELETE.')
  }

  // --- the owner, in a browser -----------------------------------------------------
  const key = await vaultKey(env)
  if (!key) return keyPage(env, newKey())

  if (path.startsWith('/auth/') && m === 'POST') return auth(env, req, path)

  // the sign-in comes back here from another site, so the Strict session cookie
  // isn't sent; the state and a Lax cookie set when the owner started it tie it to them
  if (path === '/oauth/callback' && m === 'GET') {
    const clear = { 'set-cookie': cookie(OAUTH_COOKIE, '', 0, 'Lax') }
    try {
      await finishSignIn(env, key, url, cookies(req)[OAUTH_COOKIE])
      return page('Connected', `<h1>You’re connected.</h1><p>You can close this tab and go back to mine.</p>`, { headers: clear })
    } catch (e) {
      return page('That didn’t work', `<h1>That didn’t work.</h1><p>${escText((e as Error).message)}</p><p>You can close this tab and try again.</p>`, { status: 400, headers: clear })
    }
  }

  const s = await session(env, req)
  const here = path + url.search

  if (m === 'GET') {
    if (!(await hasOwner(env))) return setupPage(env, safeNext(here))
    if (path === '/pair') {
      const code = url.searchParams.get('code') ?? ''
      if (!CODE.test(code)) return message('That link isn’t right', 'Start pairing again from mine.', 400)
      const name = cleanName(url.searchParams.get('name'))
      const p = await seen(env, code, name)
      if (!p || p.state === 'spent') return message('Already used', 'That pairing link has been used. Start again from mine if you need to.', 410)
      if (p.state === 'approved') return message('Paired', 'This computer is paired. You can close this tab.')
      if (p.state === 'denied') return message('Not paired', 'You said no to this computer.')
      if (p.expires < now()) return message('That link has expired', 'Pairing links last ten minutes. Start again from mine.', 410)
      return pairPage(env, code, p.name, s?.csrf ?? null, here)
    }
    if (!s) return signInPage(env, safeNext(here))
    if (path === '/') return dashboard(env, s.csrf)
    if (path === '/log') return logPage(env)
    const cc = path.match(/^\/connections\/([a-z0-9-]+)\/connect$/)
    if (cc) {
      const row = await getRow(env, cc[1])
      if (!row) return message('Not found', 'The vault doesn’t know that connection. Connect it again from mine.', 404)
      return connectPage(env, row, s.csrf, await setKeys(env, row.id), await pinnedValues(env, key, row), url.searchParams)
    }
    return message('Not found', 'There’s nothing here.', 404)
  }

  if (m !== 'POST') return vaultError(405, 'Not allowed.')
  // every owner POST: signed in, from this vault's own page, with the session's token
  const f = await req.formData().catch(() => null)
  if (!s || !f || !(await checkCsrf(req, s, f.get('csrf') as string | null))) return message('Sign in again', 'That didn’t come from a signed-in vault page, so the vault ignored it. <a href="/">Sign in</a> and try again.', 403)
  return ownerPost(env, req, key, s, path, f, url)
}

async function ownerPost(env: Env, req: Request, key: CryptoKey, s: Session, path: string, f: FormData, url: URL): Promise<Response> {
  const back = (to = '/') => new Response(null, { status: 303, headers: { location: to } })

  if (path === '/sign-out') return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': await endSession(env, req) } })

  if (path === '/pair/approve' || path === '/pair/deny') {
    const code = String(f.get('code') ?? '')
    if (!CODE.test(code)) return message('That link isn’t right', 'Start pairing again from mine.', 400)
    const ok = await decide(env, code, path === '/pair/approve')
    if (!ok) return message('That didn’t work', 'That pairing link has expired or was already used. Start again from mine.', 410)
    return path === '/pair/approve' ? message('Paired', 'mine will finish in a moment. You can close this tab.') : message('Not paired', 'mine won’t be able to use the vault from that computer.')
  }

  const dv = path.match(/^\/owner\/devices\/([A-Za-z0-9_-]+)\/revoke$/)
  if (dv) {
    await env.DB.prepare('UPDATE devices SET revoked = ? WHERE id = ? AND revoked IS NULL').bind(now(), dv[1]).run()
    return back()
  }

  const oc = path.match(/^\/owner\/connections\/([a-z0-9-]+)\/(approve|reject|read-only|forget)$/)
  if (oc) {
    const [, id, what] = oc
    if (what === 'approve') await approve(env, id)
    else if (what === 'reject') await reject(env, id)
    else if (what === 'forget') await forget(env, id)
    else await env.DB.prepare('UPDATE connections SET read_only = ? WHERE id = ?').bind(f.get('on') === '1' ? 1 : 0, id).run()
    return back()
  }

  const cc = path.match(/^\/connections\/([a-z0-9-]+)\/connect(\/sign-in|\/client)?$/)
  if (cc) {
    const row = await getRow(env, cc[1])
    if (!row) return message('Not found', 'The vault doesn’t know that connection.', 404)
    const d = JSON.parse(row.def) as Def
    const id = row.id
    if (!cc[2]) {
      // only the fields the vault holds; a plain field mine sends isn't kept here
      const pinned = new Set(pinnedKeys(d))
      for (const fd of d.fields) {
        if (!fd.secret && !pinned.has(fd.key)) continue
        let v = String(f.get(`f.${fd.key}`) ?? '').trim()
        if (!v) continue
        if (fd.url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`
        await setHeld(env, key, id, fd.key, v)
      }
      await env.DB.prepare('UPDATE connections SET broken = NULL WHERE id = ? AND ? = ?').bind(id, d.auth, 'fields').run()
      return back(`/connections/${id}/connect`)
    }
    if (cc[2] === '/client') {
      const signIn = String(f.get('signIn') ?? '')
      const cid = String(f.get('id') ?? '').trim()
      const secret = String(f.get('secret') ?? '').trim()
      if (!/^https:\/\//i.test(signIn) || !cid) return back(`/connections/${id}/connect`)
      await saveOwnerClient(env, key, signIn, { id: cid, secret: secret || undefined })
    }
    if (d.auth !== 'oauth') return back(`/connections/${id}/connect`)
    try {
      const { to, state } = await startSignIn(env, key, url.origin, id, d)
      return new Response(null, { status: 303, headers: { location: to, 'set-cookie': cookie(OAUTH_COOKIE, state, 600, 'Lax') } })
    } catch (e) {
      if (e instanceof NeedsClient) return clientPage(d, id, s.csrf, e.signIn, e.redirect, e.message)
      return connectPage(env, row, s.csrf, await setKeys(env, id), await pinnedValues(env, key, row), new URLSearchParams(), `<p class="warn">${escText((e as Error).message)}</p>`)
    }
  }

  return message('Not found', 'There’s nothing here.', 404)
}

/** The plain, host-deciding values the vault holds, to show the owner. Never secret ones. */
async function pinnedValues(env: Env, key: CryptoKey, row: { id: string; def: string }) {
  const d = JSON.parse(row.def) as Def
  const all = await held(env, key, row.id)
  return Object.fromEntries(pinnedKeys(d).filter((k) => k in all).map((k) => [k, all[k]]))
}

async function body(req: Request): Promise<unknown> {
  const text = await req.text()
  if (text.length > 5_000_000) throw new Refused(413, 'That’s too big.')
  try {
    return JSON.parse(text)
  } catch {
    throw new Refused(400, 'Send JSON.')
  }
}

const escText = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
