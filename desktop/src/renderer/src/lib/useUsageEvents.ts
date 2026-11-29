import { useEffect, useState } from 'react'
import type { EventsState } from '@shared/events'

/** mine's usage events: where they go and what was last sent, kept live. */
export function useUsageEvents() {
  const [state, setState] = useState<EventsState | null>(null)
  useEffect(() => {
    void window.mine.events.state().then(setState)
    return window.mine.events.onChange(setState)
  }, [])
  return state
}
