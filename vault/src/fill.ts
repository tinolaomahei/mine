// The same template rules as mine (desktop/src/main/connections/api.ts):
// {{key}} is a value, {{base64:a:b}} is "a:b" in base64 for Basic auth.
// One pass only: a value that itself contains {{…}} is never filled again.

export function fill(t: string, values: Record<string, string>) {
  return t.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (_m, key: string) => {
    if (key.startsWith('base64:')) {
      const [a, b] = key.slice(7).split(':')
      return utf8b64(`${values[a] ?? ''}:${values[b] ?? ''}`)
    }
    return values[key] ?? ''
  })
}

/** The keys a template names. */
export function keysIn(t: string) {
  const out = new Set<string>()
  for (const m of t.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)) {
    if (m[1].startsWith('base64:')) for (const k of m[1].slice(7).split(':').slice(0, 2)) out.add(k)
    else out.add(m[1])
  }
  return [...out]
}

function utf8b64(s: string) {
  let bin = ''
  for (const x of new TextEncoder().encode(s)) bin += String.fromCharCode(x)
  return btoa(bin)
}

/** Exact host, or *.example.com for any host under it (not example.com itself). Ports count. */
export function hostMatches(host: string, pattern: string) {
  const h = host.toLowerCase()
  const p = pattern.toLowerCase()
  return p.startsWith('*.') ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p
}

export function allowedHost(url: URL, hosts: string[]) {
  return url.protocol === 'https:' && !url.username && !url.password && hosts.some((h) => hostMatches(url.host, h))
}

/** The address a request goes to: path on the end of base, or path alone if it's a full address. */
export function addressOf(base: string, path: string | undefined, query: Record<string, string> | undefined) {
  const p = path ?? ''
  const url = new URL(/^https?:\/\//i.test(p) ? p : base.replace(/\/$/, '') + (p && !p.startsWith('/') ? '/' : '') + p)
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v)
  return url
}
