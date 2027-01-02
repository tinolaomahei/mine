import { useEffect, useState } from 'react'
import type { MobileState } from '@shared/mobile'

export function useMobile() {
  const [state, setState] = useState<MobileState | null>(null)
  useEffect(() => {
    void window.mine.mobile.state().then(setState)
    return window.mine.mobile.onChange(setState)
  }, [])
  return state
}
