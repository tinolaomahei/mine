import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from './useInView'

// The hero's art: a landscape of voice. Stacked lines of type run the whole
// width of the hero, each a slow wave. Nearer lines hide the ones behind,
// so together they read as terrain. They write themselves in from the left
// on load: it starts with nothing. At rest they breathe in long swells.
// While mine listens, speech pours out of the mic as quick waves that travel
// along every line, loudest near the mic. The cursor raises a swell under
// it. Hovering the download button sends a wave out from it. Each tool mine
// hears turns one line pink. The words, the button and the mic sit in
// clearings, so they stay readable.

const FPS = 30
const CELL = 10
const LINES = 30
const CLEAR = ['.hero-title', '.hero-lede', '.hero-actions', '.hero-hint', '.mic', '.mic-label', '.transcript', '.heard.is-shown']

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

export function VoiceLandscape({ learned, listening, className }: { learned: number; listening: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const state = useRef({ learned, listening, draw: () => {} })
  state.current.learned = learned
  state.current.listening = listening

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    const hero = el?.parentElement
    if (!el || !ctx || !hero) return
    const still = prefersReducedMotion()
    const css = getComputedStyle(document.documentElement)
    const color = {
      far: css.getPropertyValue('--color-rule').trim() || '#e0c8d0',
      mid: css.getPropertyValue('--color-neutral').trim() || '#7a6070',
      near: css.getPropertyValue('--color-muted').trim() || '#5a4050',
      accent: css.getPropertyValue('--color-accent-deep').trim() || '#c0306a',
    }

    let W = 0
    let H = 0
    let cellPx = CELL
    let rowPx = 13
    let cols = 0
    let font = ''
    let horizon = new Float32Array(0)
    const t0 = performance.now()
    let prev = t0
    let pointer: { x: number; y: number } | null = null
    let visible = true
    let raf = 0
    let last = 0
    let voice = 0 // eased: 1 while it listens
    let swell = 0 // eased: the cursor's presence
    let hoverAt = -99 // when the download button was last hovered into
    let hovering = false
    // which lines turn pink, front to back, spread through the field
    const PINK = [4, 9, 14, 19, 24, 28]

    const layout = () => {
      W = el.clientWidth
      H = el.clientHeight
      if (!W || !H) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      el.width = Math.round(W * dpr)
      el.height = Math.round(H * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.font = '400 100px "Martian Mono", ui-monospace, monospace'
      const advance = ctx.measureText('M').width / 100 || 0.62
      cols = Math.round(W / CELL)
      cellPx = W / cols
      const px = cellPx / advance
      font = `400 ${px.toFixed(2)}px "Martian Mono", ui-monospace, monospace`
      rowPx = px * 1.25
      horizon = new Float32Array(cols)
    }

    const clearing = () => {
      const base = el.getBoundingClientRect()
      const boxes: { x0: number; y0: number; x1: number; y1: number; round: boolean }[] = []
      for (const sel of CLEAR)
        hero.querySelectorAll(sel).forEach((n) => {
          const b = n.getBoundingClientRect()
          if (!b.width || !b.height) return
          boxes.push({ x0: b.left - base.left, y0: b.top - base.top, x1: b.right - base.left, y1: b.bottom - base.top, round: sel === '.mic' })
        })
      return (x: number, y: number) => {
        let d = Infinity
        for (const b of boxes) {
          if (b.round) d = Math.min(d, Math.hypot(x - (b.x0 + b.x1) / 2, y - (b.y0 + b.y1) / 2) - (b.x1 - b.x0) / 2)
          else {
            const dx = Math.max(b.x0 - x, 0, x - b.x1)
            const dy = Math.max(b.y0 - y, 0, y - b.y1)
            d = Math.min(d, dx || dy ? Math.hypot(dx, dy) : -1)
          }
        }
        return smooth(6, 46, d)
      }
    }

    const centre = (sel: string) => {
      const b = hero.querySelector(sel)?.getBoundingClientRect()
      const base = el.getBoundingClientRect()
      return b ? { x: b.left - base.left + b.width / 2, y: b.top - base.top + b.height / 2, b, base } : null
    }

    /** A made-up voice: syllables coming and going, about four a second. */
    const loudness = (t: number) => {
      const syll = Math.max(0, Math.sin(t * 7.3) * 0.6 + Math.sin(t * 3.1 + 1) * 0.5 + Math.sin(t * 11.7) * 0.25)
      const phrase = 0.55 + 0.45 * Math.sin(t * 0.9)
      return syll * phrase
    }

    const draw = (now: number) => {
      if (!W) return
      const T = still ? 99 : (now - t0) / 1000
      const dt = Math.min(0.1, (now - prev) / 1000)
      prev = now
      const { learned: n, listening: on } = state.current
      voice += ((on ? 1 : 0) - voice) * Math.min(1, dt * 2.5)
      swell += ((pointer ? 1 : 0) - swell) * Math.min(1, dt * 3)
      const open = clearing()
      const mic = centre('.mic')
      const btn = centre('.btn-download')
      const over = !!(pointer && btn && pointer.x >= btn.b.left - btn.base.left && pointer.x <= btn.b.right - btn.base.left && pointer.y >= btn.b.top - btn.base.top && pointer.y <= btn.b.bottom - btn.base.top)
      if (over && !hovering) hoverAt = T
      hovering = over

      ctx.clearRect(0, 0, W, H)
      ctx.font = font
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      horizon.fill(Infinity)

      const top = H * 0.16
      const bottom = H - rowPx * 0.8
      // front to back, so nearer lines hide the ones behind them
      for (let li = 0; li < LINES; li++) {
        const depth = li / (LINES - 1) // 0 front, 1 back
        const baseY = bottom - (bottom - top) * depth ** 0.85
        const amp = rowPx * (4.2 - depth * 2.6)
        const fade = 0.85 - depth * 0.6
        const pink = PINK.slice(0, n).includes(li)
        const lineColor = pink ? color.accent : depth > 0.6 ? color.far : depth > 0.25 ? color.mid : color.near
        // written in from the left on load, the front first
        const reveal = still ? W * 2 : (T - 0.2 - depth * 0.9) * W * 0.9
        let prevY = 0
        for (let c = 0; c < cols; c++) {
          const x = (c + 0.5) * cellPx
          if (x > reveal) break
          const u = x / W
          // long swells drifting right, a different mix on each line
          let y =
            Math.sin(u * 6.1 + li * 0.42 - T * 0.55) * 0.55 +
            Math.sin(u * 13.7 - li * 0.31 - T * 0.9 + 2) * 0.22 +
            Math.sin(u * 2.3 + li * 0.17 + T * 0.21) * 0.35
          // speech out of the mic: quick waves travelling outward, loudest near it
          if (voice > 0.01 && mic) {
            const d = Math.abs(x - mic.x)
            const travel = loudness(T - d / 520)
            const near = Math.exp(-((d / (W * 0.28)) ** 2)) * (1 - depth * 0.5)
            y += voice * travel * near * Math.sin(d * 0.06 - T * 14 + li * 0.5) * 1.5
          }
          // the cursor raises a swell under it
          if (pointer && swell > 0.01) {
            const dx = (x - pointer.x) / 140
            const dy = (baseY - pointer.y) / 160
            y += swell * Math.exp(-(dx * dx) - dy * dy) * 1.4
          }
          // hovering the download button sends a ring of wave out along the lines
          if (btn) {
            const since = T - hoverAt
            if (since >= 0 && since < 2.5) {
              const r = Math.hypot(x - btn.x, baseY - btn.y)
              const front = since * 420
              y += Math.exp(-(((r - front) / 40) ** 2)) * (1 - since / 2.5) * 1.2
            }
          }
          const py = baseY - y * amp
          const slope = (py - prevY) / cellPx
          prevY = py
          // hidden by a nearer line?
          if (py > horizon[c] - rowPx * 0.55) continue
          horizon[c] = py
          const a = open(x, py)
          if (a <= 0.03 || py < 0) continue
          const ch = c === 0 ? '-' : slope > 0.9 ? '\\' : slope < -0.9 ? '/' : slope > 0.35 ? '.' : slope < -0.35 ? "'" : Math.abs(slope) < 0.08 ? '-' : '~'
          ctx.fillStyle = lineColor
          ctx.globalAlpha = (pink ? 0.95 : fade) * a * Math.min(1, (reveal - x) / 60)
          ctx.fillText(ch, x, py)
        }
      }
      ctx.globalAlpha = 1
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (!visible || now - last < 1000 / FPS) return
      last = now
      draw(now)
    }

    state.current.draw = () => draw(performance.now())
    layout()
    void document.fonts?.ready.then(() => {
      layout()
      draw(performance.now())
    })
    if (still) draw(performance.now())
    else raf = requestAnimationFrame(loop)

    const resize = new ResizeObserver(() => {
      layout()
      draw(performance.now())
    })
    resize.observe(el)
    const seen = new IntersectionObserver(([e]) => (visible = e.isIntersecting))
    seen.observe(el)

    const move = (e: PointerEvent) => {
      const b = el.getBoundingClientRect()
      pointer = { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    const leave = () => (pointer = null)
    if (!still) {
      hero.addEventListener('pointermove', move)
      hero.addEventListener('pointerleave', leave)
    }
    return () => {
      cancelAnimationFrame(raf)
      resize.disconnect()
      seen.disconnect()
      hero.removeEventListener('pointermove', move)
      hero.removeEventListener('pointerleave', leave)
    }
  }, [])

  useEffect(() => state.current.draw(), [learned])

  return <canvas ref={canvas} className={className} aria-hidden="true" />
}
