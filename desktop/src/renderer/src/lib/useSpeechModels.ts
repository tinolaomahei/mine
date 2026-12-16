import { useCallback, useEffect, useState } from 'react'
import type { SpeechModel } from '@shared/ipc'

/** The speech models mine can use and the language it listens for, kept current as models download, switch or go. */
export function useSpeechModels() {
  const [models, setModels] = useState<SpeechModel[]>([])
  const [language, setLanguage] = useState('')

  const refresh = useCallback(async () => {
    const [m, l] = await Promise.all([window.mine.speech.models(), window.mine.speech.language()])
    setModels(m)
    setLanguage(l)
  }, [])

  useEffect(() => {
    void refresh()
    // a download's progress comes often and changes nothing in the list
    let last = ''
    return window.mine.speech.onStatus((s) => {
      const key = `${s.state}:${s.model}`
      if (s.state === 'downloading' && key === last) return
      last = key
      void refresh()
    })
  }, [refresh])

  return { models, language, refresh }
}

const names = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' })
  } catch {
    return null
  }
})()

/** 'de' → 'German'. */
export const languageName = (code: string) => names?.of(code) ?? code
