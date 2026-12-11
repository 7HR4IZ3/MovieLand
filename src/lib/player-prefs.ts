import { useCallback, useState } from "react"

/** Player settings kept on this device between episodes. */
export type PlayerPrefs = {
  volume: number
  muted: boolean
  speed: number
  autoplay: boolean
  autoSkip: boolean
  subtitleSize: "s" | "m" | "l" | "xl"
  subtitleBackground: boolean
  /** Language of the last subtitle track picked, or "off". */
  subtitleLanguage: string
}

const KEY = "movieland:player"
const DEFAULTS: PlayerPrefs = { volume: 1, muted: false, speed: 1, autoplay: true, autoSkip: false, subtitleSize: "m", subtitleBackground: true, subtitleLanguage: "en" }

function read(): PlayerPrefs {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY)
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS
  } catch { return DEFAULTS }
}

export function usePlayerPrefs() {
  const [prefs, setPrefs] = useState<PlayerPrefs>(read)
  const update = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch }
      try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode */ }
      return next
    })
  }, [])
  return [prefs, update] as const
}
