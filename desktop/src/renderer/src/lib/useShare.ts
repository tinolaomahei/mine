import { useEffect, useState } from 'react'
import type { ShareState } from '@shared/share'

export function useShare() {
  const [state, setState] = useState<ShareState | null>(null)
  useEffect(() => {
    void window.mine.share.state().then(setState)
    return window.mine.share.onChange(setState)
  }, [])
  return state
}
