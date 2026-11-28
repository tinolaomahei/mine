import { useEffect, useState } from 'react'
import type { Collection } from '@shared/collections'

/** The person's collections, kept up to date. */
export function useCollections() {
  const [list, setList] = useState<Collection[]>([])
  useEffect(() => {
    void window.mine.collections.list().then(setList)
    return window.mine.collections.onChange(setList)
  }, [])
  return list
}
