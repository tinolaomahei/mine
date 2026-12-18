import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../lib/useInView'

// Ask for something to see; watch the chain mine builds for it:
// a connection, a sync that keeps pulling, a collection, and a widget on top.
// The widget shows sample data until you approve it, then the real thing.

type Kind = 'list' | 'chart' | 'agenda'

type Row = { a: string; b: string; hot?: boolean }

type Ask = {
  ask: string
  service: string
  sync: string
  collection: string
  widget: string
  kind: Kind
  sample: Row[]
  live: Row[]
  bars?: { sample: number[]; live: number[] }
}

const ASKS: Ask[] = [
  {
    ask: 'Show me pull requests waiting on my review',
    service: 'GitHub',
    sync: 'every 15 min',
    collection: 'work',
    widget: 'Review queue',
    kind: 'list',
    sample: [
      { a: 'Add a settings page', b: '2d' },
      { a: 'Fix the login redirect', b: '4h' },
      { a: 'Bump dependencies', b: '1w' },
    ],
    live: [
      { a: 'Export times out on large files', b: '3h', hot: true },
      { a: 'Move billing jobs to the new queue', b: '1d' },
      { a: 'Onboarding flow, second pass', b: '2d' },
    ],
  },
  {
    ask: 'How many people visited the site this week?',
    service: 'PostHog',
    sync: 'hourly',
    collection: 'site-events',
    widget: 'Visitors',
    kind: 'chart',
    sample: [],
    live: [],
    bars: { sample: [30, 30, 30, 30, 30, 30, 30], live: [22, 34, 28, 52, 44, 36, 58] },
  },
  {
    ask: 'What’s on my calendar today?',
    service: 'Google Calendar',
    sync: 'every 5 min',
    collection: 'agenda',
    widget: 'Today',
    kind: 'agenda',
    sample: [
      { a: 'Meeting', b: '9:00' },
      { a: 'Meeting', b: '13:00' },
    ],
    live: [
      { a: 'Standup', b: '9:30' },
      { a: 'Design review with Ana', b: '11:00', hot: true },
      { a: 'Q1 planning', b: '15:00' },
    ],
  },
]

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

type Stage = 0 | 1 | 2 | 3 | 4 // stations lit so far; 4 = all built, waiting
type Approval = 'waiting' | 'live'

function Preview({ ask, approval }: { ask: Ask; approval: Approval }) {
  const live = approval === 'live'
  if (ask.kind === 'chart' && ask.bars) {
    const bars = live ? ask.bars.live : ask.bars.sample
    return (
      <div className="wpre-chart">
        <svg viewBox="0 0 140 64" aria-hidden="true">
          {bars.map((h, i) => (
            <rect
              key={i}
              x={i * 20 + 2}
              y={60 - h}
              width="12"
              height={h}
              rx="2.5"
              className={live && i === 6 ? 'w-accent' : live ? 'w-ink' : 'w-soft'}
            />
          ))}
        </svg>
        <div className="wpre-days mono" aria-hidden="true">
          {DAYS.map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <p className="wpre-total">
          <strong>{live ? '274' : '—'}</strong> <span className="mono">{live ? 'visitors, up 18%' : 'visitors'}</span>
        </p>
      </div>
    )
  }
  const rows = live ? ask.live : ask.sample
  return (
    <ul className={`wpre-list is-${ask.kind}`}>
      {rows.map((r) => (
        <li key={r.a + r.b} className={r.hot ? 'is-hot' : undefined}>
          {ask.kind === 'agenda' ? (
            <>
              <span className="mono wpre-time">{r.b}</span>
              <span className="wpre-text">{r.a}</span>
            </>
          ) : (
            <>
              <span className="wpre-dot" aria-hidden="true" />
              <span className="wpre-text">{r.a}</span>
              <span className="mono wpre-age">{r.b}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

export function Widgets() {
  const [pick, setPick] = useState(0)
  const [stage, setStage] = useState<Stage>(4)
  const [approval, setApproval] = useState<Approval>('waiting')
  const timers = useRef<number[]>([])

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])

  function choose(i: number) {
    timers.current.forEach((t) => window.clearTimeout(t))
    timers.current = []
    setPick(i)
    setApproval('waiting')
    if (prefersReducedMotion()) {
      setStage(4)
      return
    }
    setStage(0)
    for (let s = 1; s <= 4; s++) {
      timers.current.push(window.setTimeout(() => setStage(s as Stage), s * 380))
    }
  }

  const ask = ASKS[pick]
  const stations = [
    { label: 'connection', value: ask.service },
    { label: 'sync', value: ask.sync },
    { label: 'collection', value: ask.collection },
    { label: 'widget', value: ask.widget },
  ]
  const built = stage >= 4

  return (
    <section className="section widgets" id="widgets" aria-labelledby="widgets-title">
      <div className="split">
        <div className="split-copy">
          <p className="stage-label mono">Day 1</p>
          <h2 id="widgets-title" className="h2">
            Say what you want to see. It stays live.
          </h2>
          <p className="body">
            Ask for a view of your work and your agent builds it as a widget: a small card of HTML that sits in the
            conversation and pins to a screen. Behind it, mine sets up a sync that keeps pulling from the tool it lives
            in, so the widget keeps itself up to date.
          </p>
          <p className="body">
            Synced data lands in collections on your computer. Widgets, commands and your agent all read the same ones,
            so when you ask “what’s waiting on me?”, the answer comes from your data first. Nothing your agent writes runs
            until you approve it, and every change asks again.
          </p>
          <p className="body">
            There’s a marketplace too, with mine’s own widgets and the ones you’ve made. Try any of them on sample data
            before it goes on a screen.
          </p>
        </div>

        <div className="wdemo" role="group" aria-label="Building a widget from a request">
          <div className="checklist-head">
            <span className="mono">mine://widgets</span>
            <span className="mono checklist-count">{built ? (approval === 'live' ? 'live' : 'waiting for your OK') : 'building…'}</span>
          </div>

          <div className="wasks" role="radiogroup" aria-label="Ask for">
            {ASKS.map((a, i) => (
              <button
                key={a.ask}
                type="button"
                role="radio"
                aria-checked={pick === i}
                className="saying wask"
                onClick={() => choose(i)}
              >
                “{a.ask}”
              </button>
            ))}
          </div>

          <ol className="wchain" aria-label="What mine sets up">
            {stations.map((s, i) => (
              <li key={s.label} className={stage > i ? 'is-lit' : undefined}>
                <span className="wchain-dot" aria-hidden="true" />
                <span className="mono wchain-label">{s.label}</span>
                <span className="wchain-value">{s.value}</span>
              </li>
            ))}
          </ol>

          <div className={`wcard ${built ? 'is-built' : ''} is-${approval}`}>
            <div className="wcard-head">
              <span className="wcard-name">{ask.widget}</span>
              <span className="mono wcard-status">
                {approval === 'live' ? (
                  <>
                    <i className="wlive-dot" aria-hidden="true" /> synced just now
                  </>
                ) : (
                  'sample data'
                )}
              </span>
            </div>
            <Preview ask={ask} approval={approval} />
          </div>

          <div className="wapprove" aria-live="polite">
            {approval === 'waiting' ? (
              <>
                <p>
                  A new widget and a sync from <strong>{ask.service}</strong> into <span className="mono">{ask.collection}</span>.
                </p>
                <button type="button" className="btn btn-solid" disabled={!built} onClick={() => setApproval('live')}>
                  Approve
                </button>
              </>
            ) : (
              <>
                <p>Approved. It’s on your screen and keeps itself up to date.</p>
                <button type="button" className="btn btn-ghost" onClick={() => setApproval('waiting')}>
                  Undo
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
