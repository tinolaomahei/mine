import { useEffect, useState } from 'react'
import type { VaultState } from '@shared/vault'

/** Where the person's secrets live, kept up to date (spec/mine-vault.md). */
export function useVault() {
  const [state, setState] = useState<VaultState | null>(null)
  useEffect(() => {
    void window.mine.vault.state().then(setState)
    return window.mine.vault.onChange(setState)
  }, [])
  return state
}
