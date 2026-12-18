import type { ReactNode } from 'react'
import { Rings } from '../lib/rings'

// What's in the box today, each with a small hand-drawn glyph in the
// same flat language as the growth panels.

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 64 48" className="ab-glyph" aria-hidden="true">
      {children}
    </svg>
  )
}

const ITEMS: { tag: string; title: string; text: string; art: ReactNode }[] = [
  {
    tag: 'voice',
    title: 'Your voice stays here.',
    text: 'Speech runs on your computer. Pick Nemotron, Kroko, Parakeet or Cohere Transcribe, teach mine the names it gets wrong, and the ums come out before anything is sent.',
    art: (
      <Glyph>
        <Rings cx={32} cy={24} from={9} step={6} count={3} seed={5} className="g-rings" />
        <circle cx={32} cy={24} r={6} className="g-ink-fill" />
      </Glyph>
    ),
  },
  {
    tag: 'commands',
    title: 'Everything is a command.',
    text: 'Anything you can click, you can say. A fast model picks the command and runs it straight away, no agent needed, and a few in one breath run in order.',
    art: (
      <Glyph>
        <rect x={8} y={8} width={48} height={12} rx={6} className="g-line" />
        <rect x={14} y={12.5} width={22} height={3} rx={1.5} className="g-soft" />
        {[0, 1].map((i) => (
          <rect key={i} x={8} y={26 + i * 10} width={48} height={7} rx={3.5} className={i === 0 ? 'g-accent-fill' : 'g-soft'} />
        ))}
      </Glyph>
    ),
  },
  {
    tag: 'jobs',
    title: 'Long work keeps going.',
    text: 'Hand it “finish these three tickets, one at a time” and mine runs a job. Each item gets a worker that saves as it goes, picks up after a crash, and carries on after you close mine.',
    art: (
      <Glyph>
        <line x1={10} y1={24} x2={54} y2={24} className="g-stroke ab-thin" />
        {[0, 1, 2, 3].map((i) => (
          <circle key={i} cx={10 + i * 14.6} cy={24} r={5} className={i < 2 ? 'g-accent-fill' : i === 2 ? 'g-ink-fill' : 'ab-empty'} />
        ))}
      </Glyph>
    ),
  },
  {
    tag: 'vault',
    title: 'Your agent never holds a token.',
    text: 'mine makes every call for it. Tokens are encrypted on your computer, or kept in a vault of your own on Cloudflare that adds them on the way out.',
    art: (
      <Glyph>
        <rect x={18} y={20} width={28} height={22} rx={5} className="g-ink-fill" />
        <path d="M24 20v-5a8 8 0 0 1 16 0v5" className="g-stroke ab-thick" />
        <circle cx={32} cy={30} r={3} className="g-accent-fill" />
      </Glyph>
    ),
  },
  {
    tag: 'context',
    title: 'It sees what you see.',
    text: 'Your agent knows the screen you’re on and the widget you’ve selected, with its data and where that comes from. Point at one and ask “why is this empty?”',
    art: (
      <Glyph>
        <rect x={6} y={8} width={24} height={32} rx={4} className="g-line" />
        <rect x={34} y={8} width={24} height={14} rx={4} className="g-accent-fill ab-selected" />
        <rect x={34} y={26} width={24} height={14} rx={4} className="g-line" />
      </Glyph>
    ),
  },
  {
    tag: 'share',
    title: 'Share a screen at a link.',
    text: 'Send a read-only copy of any screen to someone who doesn’t have mine. It checks for tokens before anything leaves, and can keep the copy up to date for you.',
    art: (
      <Glyph>
        <rect x={6} y={12} width={22} height={24} rx={4} className="g-ink-fill" />
        <rect x={36} y={12} width={22} height={24} rx={4} className="g-line" />
        <path d="M28 24h8" className="g-stroke" />
      </Glyph>
    ),
  },
  {
    tag: 'theme',
    title: 'Restyle it by asking.',
    text: 'Ask for a new look, or your company’s brand, and your agent restyles mine while you watch, light and dark, with a theme marketplace to keep the ones you like.',
    art: (
      <Glyph>
        <circle cx={22} cy={24} r={13} className="g-accent-fill" />
        <circle cx={38} cy={24} r={13} className="g-ink-fill ab-blend" />
      </Glyph>
    ),
  },
  {
    tag: 'files',
    title: 'Take it all with you.',
    text: 'Screens, widgets, themes and connections bundle into one open mine.json file. Export everything to a zip, and your tokens never go in it.',
    art: (
      <Glyph>
        <path d="M18 6h20l10 10v26H18z" className="ab-page" />
        <path d="M38 6v10h10" className="g-line" />
        {[0, 1, 2].map((i) => (
          <rect key={i} x={23} y={22 + i * 6} width={[18, 14, 20][i]} height={2.5} rx={1.25} className="g-soft" />
        ))}
      </Glyph>
    ),
  },
]

export function Abilities() {
  return (
    <section className="section abilities" id="inside" aria-labelledby="abilities-title">
      <div className="growth-head">
        <h2 id="abilities-title" className="h2">
          What’s in it today.
        </h2>
        <p className="body">
          Beyond the button, the widgets and the sign-ins, here’s what mine does now, on Windows, Mac and Linux, with
          the agent you already pay for.
        </p>
      </div>
      <ul className="ab-grid">
        {ITEMS.map((it) => (
          <li key={it.tag}>
            {it.art}
            <p className="mono ab-tag">{it.tag}</p>
            <h3 className="h3">{it.title}</h3>
            <p className="ab-text">{it.text}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
