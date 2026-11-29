// The orb in the corner becoming the conversation panel down the right side,
// and back: one shape that changes, rather than one thing fading out while
// another fades in. The panel's outline is clipped down to exactly where the
// orb sits, then let out to its full size while the orb's colour gives way to
// the panel underneath. Nothing is scaled, so neither the orb nor the writing
// ever stretches.

export type MorphParts = {
  /** Carries the shadow, which the clip would otherwise cut off. */
  shell: Element
  /** The panel itself, clipped. */
  box: Element
  /** The orb's colour, laid over the panel. */
  skin: Element
  /** The orb's mark, where it sits on the orb. */
  mark: Element
}

/**
 * Where the orb sits inside the panel: its size and how far it is in from the
 * panel's bottom-right corner, which is the window's (the orb is 20px in from
 * that corner too).
 */
export const ORB = { size: 56, inset: 20 }

const EASE = { open: 'cubic-bezier(0.32, 0.72, 0, 1)', close: 'cubic-bezier(0.4, 0, 0.2, 1)' }
const TIME = { open: 420, close: 320 }
const SHADOW = { small: 'drop-shadow(0 6px 10px rgb(0 0 0 / 0.18))', large: 'drop-shadow(0 18px 26px rgb(0 0 0 / 0.16))' }

function clips(box: Element) {
  const { width, height } = box.getBoundingClientRect()
  const far = ORB.size + ORB.inset
  return {
    orb: `inset(${height - far}px ${ORB.inset}px ${ORB.inset}px ${width - far}px round ${ORB.size / 2}px)`,
    // the panel runs edge to edge, so its corners are square
    window: `inset(0px 0px 0px 0px round 0px)`,
  }
}

/** Run the morph. The animations it returns can be cancelled if the person changes their mind halfway. */
export function morphOrb(p: MorphParts, way: 'open' | 'close'): Animation[] {
  const c = clips(p.box)
  const timing = { duration: TIME[way], easing: EASE[way], fill: 'both' as const }
  const there = way === 'open'
  const order = <T>(a: T, b: T): [T, T] => (there ? [a, b] : [b, a])
  // the orb's colour holds while the shape grows, then gives way; closing, it comes back before the end
  const skin = there
    ? [{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0, offset: 0.75 }, { opacity: 0 }]
    : [{ opacity: 0 }, { opacity: 0, offset: 0.1 }, { opacity: 1, offset: 0.4 }, { opacity: 1 }]
  const mark = there ? [{ opacity: 1 }, { opacity: 0, offset: 0.2 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }]
  return [
    p.box.animate(order({ clipPath: c.orb }, { clipPath: c.window }), timing),
    p.shell.animate(order({ filter: SHADOW.small }, { filter: SHADOW.large }), timing),
    p.skin.animate(skin, timing),
    p.mark.animate(mark, timing),
  ]
}

export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
