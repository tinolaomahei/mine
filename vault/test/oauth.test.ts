import { beforeEach, describe, expect, it } from 'vitest'
import { callWith, device, everything, owner, reset, upstream, vault } from './helpers'

beforeEach(reset)

const LINEAR = { name: 'Linear', base: 'https://mcp.linear.app/mcp', hosts: ['mcp.linear.app'], auth: 'oauth', fields: [], oauth: { mcp: true, scopes: [] } }

async function sha(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  return btoa(String.fromCharCode(...d)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A pretend MCP server with its own sign-in. */
function service(opts: { dcr: boolean }) {
  let challenge = ''
  const tokenBodies: URLSearchParams[] = []
  const up = upstream(async (req, seen) => {
    const u = new URL(req.url)
    if (u.href === 'https://mcp.linear.app/mcp') {
      const auth = seen.headers.authorization
      if (auth === 'Bearer at-2') return new Response('{"jsonrpc":"2.0","id":1,"result":{}}', { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } })
      return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer resource_metadata="https://mcp.linear.app/.well-known/oauth-protected-resource/mcp"' } })
    }
    if (u.href === 'https://mcp.linear.app/.well-known/oauth-protected-resource/mcp') return Response.json({ resource: 'https://mcp.linear.app/mcp', authorization_servers: ['https://auth.linear.app'], scopes_supported: ['read', 'write'] })
    if (u.href === 'https://auth.linear.app/.well-known/oauth-authorization-server')
      return Response.json({
        issuer: 'https://auth.linear.app',
        authorization_endpoint: 'https://auth.linear.app/authorize',
        token_endpoint: 'https://auth.linear.app/token',
        ...(opts.dcr ? { registration_endpoint: 'https://auth.linear.app/register' } : {}),
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        scopes_supported: ['read', 'write', 'offline_access'],
      })
    if (u.href === 'https://auth.linear.app/register') return Response.json({ client_id: 'dcr-client' })
    if (u.href === 'https://auth.linear.app/token') {
      const b = new URLSearchParams(seen.body)
      tokenBodies.push(b)
      if (b.get('grant_type') === 'authorization_code') {
        if ((await sha(b.get('code_verifier') ?? '')) !== challenge || b.get('code') !== 'the-code') return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({ access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600 })
      }
      if (b.get('grant_type') === 'refresh_token' && b.get('refresh_token') === 'rt-1') return Response.json({ access_token: 'at-2', expires_in: 3600 })
      return Response.json({ error: 'invalid_grant' }, { status: 400 })
    }
    return new Response('not here', { status: 404 })
  })
  return { up, tokenBodies, setChallenge: (c: string) => (challenge = c) }
}

describe('OAuth for an MCP server', () => {
  it('discovers, registers itself, signs in with PKCE, keeps the tokens and refreshes on a 401', async () => {
    const d = await device()
    const o = await owner()
    await vault('/connections/linear', { method: 'PUT', headers: d.auth, body: JSON.stringify(LINEAR) })
    expect(((await (await vault('/connections/linear', { headers: d.auth })).json()) as { status: string }).status).toBe('todo')
    const svc = service({ dcr: true })

    const start = await o.post('/connections/linear/connect/sign-in')
    expect(start.status).toBe(303)
    const to = new URL(start.headers.get('location')!)
    expect(to.origin + to.pathname).toBe('https://auth.linear.app/authorize')
    expect(to.searchParams.get('client_id')).toBe('dcr-client')
    expect(to.searchParams.get('redirect_uri')).toBe('https://vault.test/oauth/callback')
    expect(to.searchParams.get('code_challenge_method')).toBe('S256')
    expect(to.searchParams.get('resource')).toBe('https://mcp.linear.app/mcp')
    expect(to.searchParams.get('scope')).toBe('read write offline_access')
    const state = to.searchParams.get('state')!
    svc.setChallenge(to.searchParams.get('code_challenge')!)
    const setCookie = start.headers.get('set-cookie')!
    expect(setCookie).toMatch(/^__Host-vault-oauth=.+HttpOnly; Secure; SameSite=Lax/)

    // a callback that didn't start in this browser is ignored
    const stray = await vault(`/oauth/callback?code=the-code&state=${state}`)
    expect(stray.status).toBe(400)

    const back = await vault(`/oauth/callback?code=the-code&state=${state}&iss=${encodeURIComponent('https://auth.linear.app')}`, { headers: { cookie: `__Host-vault-oauth=${state}` } })
    expect(back.status).toBe(200)
    expect(await back.text()).toContain('connected')
    // the state is spent
    expect((await vault(`/oauth/callback?code=the-code&state=${state}`, { headers: { cookie: `__Host-vault-oauth=${state}` } })).status).toBe(400)

    const st = await vault('/connections/linear', { headers: d.auth })
    expect(((await st.clone().json()) as { status: string }).status).toBe('connected')

    // the stored token is out of date: the service says 401, the vault refreshes and tries once more
    const r = await callWith(d, { connection: 'linear', method: 'POST', path: '', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}' })
    expect(r.status).toBe(200)
    expect(r.headers.get('mcp-session-id')).toBe('s1')
    const mcpCalls = svc.up.calls.filter((c) => c.url === 'https://mcp.linear.app/mcp' && c.headers.authorization)
    expect(mcpCalls.map((c) => c.headers.authorization)).toEqual(['Bearer at-1', 'Bearer at-2'])
    expect(svc.tokenBodies.map((b) => b.get('grant_type'))).toEqual(['authorization_code', 'refresh_token'])

    for (const res of [st, r, await o.get('/'), await o.get('/connections/linear/connect')]) {
      const all = await everything(res)
      for (const s of ['at-1', 'at-2', 'rt-1']) expect(all).not.toContain(s)
    }
  })

  it('asks the owner for a client id when the service won’t register the vault', async () => {
    const d = await device()
    const o = await owner()
    await vault('/connections/linear', { method: 'PUT', headers: d.auth, body: JSON.stringify(LINEAR) })
    service({ dcr: false })
    const page = await o.post('/connections/linear/connect/sign-in')
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('https://vault.test/oauth/callback')
    expect(html).toContain('name="signIn" value="https://auth.linear.app"')
    const go = await o.post('/connections/linear/connect/client', { signIn: 'https://auth.linear.app', id: 'owner-client', secret: 'owner-secret-xyz' })
    expect(go.status).toBe(303)
    const to = new URL(go.headers.get('location')!)
    expect(to.searchParams.get('client_id')).toBe('owner-client')
    expect(await (await o.get('/')).text()).not.toContain('owner-secret-xyz')
  })
})

describe('OAuth for a web API', () => {
  it('uses the definition’s own sign-in addresses and the owner’s client', async () => {
    const d = await device()
    const o = await owner()
    const def = { name: 'GitHub', base: 'https://api.github.com', hosts: ['api.github.com'], auth: 'oauth', fields: [], oauth: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scopes: ['repo'], extra: { allow_signup: 'false' } } }
    await vault('/connections/gh', { method: 'PUT', headers: d.auth, body: JSON.stringify(def) })
    const needs = await o.post('/connections/gh/connect/sign-in')
    expect(await needs.text()).toContain('name="signIn" value="https://github.com/login/oauth/access_token"')
    const go = await o.post('/connections/gh/connect/client', { signIn: 'https://github.com/login/oauth/access_token', id: 'gh-client', secret: 's3cr3t-client' })
    const to = new URL(go.headers.get('location')!)
    expect(to.origin + to.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(to.searchParams.get('client_id')).toBe('gh-client')
    expect(to.searchParams.get('scope')).toBe('repo')
    expect(to.searchParams.get('allow_signup')).toBe('false')
    const state = to.searchParams.get('state')!
    const up = upstream(async (req, seen) => {
      if (req.url === 'https://github.com/login/oauth/access_token') return new Response('access_token=gho_tok123456&scope=repo&token_type=bearer', { headers: { 'content-type': 'application/x-www-form-urlencoded' } })
      return Response.json({ login: 'tino', auth: seen.headers.authorization === 'Bearer gho_tok123456' })
    })
    expect((await vault(`/oauth/callback?code=c&state=${state}`, { headers: { cookie: `__Host-vault-oauth=${state}` } })).status).toBe(200)
    expect(new URLSearchParams(up.calls[0].body).get('client_secret')).toBe('s3cr3t-client')
    const r = await callWith(d, { connection: 'gh', method: 'GET', path: '/user' })
    expect(await r.json()).toEqual({ login: 'tino', auth: true })
  })
})
