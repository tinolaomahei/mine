import { useEffect, useState } from 'react'
import type { Stage } from '@/components/ScreenSwitcher'
import type { MarketKind } from '@/components/Marketplace'

// Back and forward through the places the person has been: screens, their
// settings, the marketplace's tabs, Settings and the tools page. Like a
// browser's history, going somewhere new drops what was ahead.

export type Place = { stage: Stage; market: MarketKind }

const MAX = 100

export const placeKey = (p: Place) => (p.stage.kind === 'market' ? `market:${p.market}` : JSON.stringify(p.stage))

type History = { list: Place[]; at: number }

export function useNavigation(current: Place | null, go: (p: Place) => void, exists: (p: Place) => boolean) {
  const [nav, setNav] = useState<History>({ list: [], at: -1 })
  const key = current ? placeKey(current) : null

  // somewhere new: keep it, unless it's where back or forward just went
  useEffect(() => {
    if (!current || !key) return
    setNav((n) => {
      if (n.list[n.at] && placeKey(n.list[n.at]) === key) return n
      const list = [...n.list.slice(0, n.at + 1), current].slice(-MAX)
      return { list, at: list.length - 1 }
    })
  }, [key])

  /** The nearest place in that direction that's still there (a deleted screen isn't). */
  const next = (d: -1 | 1) => {
    for (let i = nav.at + d; i >= 0 && i < nav.list.length; i += d) if (exists(nav.list[i])) return i
    return -1
  }

  const step = (d: -1 | 1) => {
    const i = next(d)
    if (i < 0) return null
    setNav((n) => ({ ...n, at: i }))
    go(nav.list[i])
    return nav.list[i]
  }

  return {
    canBack: next(-1) >= 0,
    canForward: next(1) >= 0,
    back: () => step(-1),
    forward: () => step(1),
  }
}
