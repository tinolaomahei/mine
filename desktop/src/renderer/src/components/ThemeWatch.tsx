import { useEffect } from 'react'
import type { ThemeState } from '@shared/ipc'
import { applyTheme } from '@/lib/theme'
import { announce } from '@/lib/status'

const undo = { label: 'Undo', run: () => void window.mine.theme.undo() }

/** Applies live theme changes and says so in the folder bar, with a one-tap undo. */
export function ThemeWatch() {
  useEffect(
    () =>
      window.mine.theme.onChange((s: ThemeState) => {
        if (s.error) return announce(`Theme not applied: ${s.error}`, { tone: 'error', action: s.canUndo ? undo : undefined })
        applyTheme(s.theme)
        announce(`Theme updated: ${s.theme.name}`, { action: s.canUndo ? undo : undefined })
      }),
    [],
  )
  return null
}
