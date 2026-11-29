import { BUILDS, type Build } from './download'

// Page views and download clicks on mine.computer, sent to PostHog.
// No cookies and no storage: each visit gets a random id that's gone when the tab closes,
// so there's nothing to consent to and nobody is followed between visits. PostHog works out
// the city and country from the request. Nothing is sent from localhost or previews, or
// when the browser asks not to be tracked.

const KEY = 'phc_DfWgEMZvgCFUCx9oPr5q64Ufv5hLbeSHcmvkk94SPQMs'
const HOST = 'https://us.i.posthog.com'
const SITE = 'mine.computer'

const visit = crypto.randomUUID()

function enabled() {
  if (location.hostname !== SITE) return false
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  return !(nav.globalPrivacyControl || nav.doNotTrack === '1')
}

function device() {
  const ua = navigator.userAgent
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'Mac OS X' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'Other'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Other'
  const type = /Mobi|iPhone|Android/.test(ua) ? 'Mobile' : /iPad|Tablet/.test(ua) ? 'Tablet' : 'Desktop'
  return { $os: os, $browser: browser, $device_type: type }
}

function referrer() {
  if (!document.referrer) return { $referrer: '$direct', $referring_domain: '$direct' }
  try {
    const host = new URL(document.referrer).hostname
    if (host === location.hostname) return {}
    return { $referrer: document.referrer, $referring_domain: host }
  } catch {
    return {}
  }
}

function campaign() {
  const q = new URLSearchParams(location.search)
  const out: Record<string, string> = {}
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'ref']) {
    const v = q.get(k)
    if (v) out[k] = v
  }
  return out
}

export function track(event: string, props: Record<string, unknown> = {}) {
  if (!enabled()) return
  const body = JSON.stringify({
    api_key: KEY,
    event,
    distinct_id: visit,
    timestamp: new Date().toISOString(),
    properties: {
      $lib: SITE,
      $process_person_profile: false,
      $current_url: location.href,
      $host: location.host,
      $pathname: location.pathname,
      $screen_width: screen.width,
      ...device(),
      ...props,
    },
  })
  // text/plain skips the CORS preflight, and keepalive lets it finish while the page navigates away.
  fetch(`${HOST}/i/v0/e/`, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {})
}

/** What a download link points at: a build's file, or null. */
function build(href: string) {
  const file = href.split('?')[0]
  return (Object.keys(BUILDS) as Build[]).find((b) => BUILDS[b].match.test(file)) ?? null
}

export function startAnalytics() {
  if (!enabled()) return
  track('$pageview', { ...referrer(), ...campaign() })

  // One listener for every link, so components don't need to know about analytics.
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a) return
      const href = a.href
      const place = a.closest('section[id], nav, footer')
      const where = place?.id || place?.tagName.toLowerCase() || 'page'
      const b = build(href)
      if (b) return track('download_clicked', { build: b, place: where })
      if (/\/releases(\/|$)/.test(href)) return track('download_clicked', { build: 'releases', place: where })
      if (a.host !== location.host) track('link_clicked', { to: href, place: where })
    },
    { capture: true },
  )
}
