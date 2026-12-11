/** Pure player rules, ported from animeland's PlayerLogic.kt so both apps behave the same. */

export type TapZone = "back" | "center" | "forward"
export type SkipKind = "intro" | "outro" | "recap" | "other"
export type SkipTime = { kind: SkipKind; start: number; end: number }

/** A tap on the left 40% seeks back, the right 40% forward, the middle 20% is neutral. */
export function tapZone(x: number, width: number): TapZone {
  if (width <= 0) return "center"
  if (x < width * 0.4) return "back"
  if (x > width * 0.6) return "forward"
  return "center"
}

export function seekTarget(position: number, delta: number, duration: number) {
  const max = duration > 0 ? duration : Number.POSITIVE_INFINITY
  return Math.min(Math.max(position + delta, 0), max)
}

/** The skip to offer at `position`: offered just after a stretch starts and until just before it ends. */
export function activeSkip(skips: SkipTime[], position: number, intro = true, outro = true) {
  return skips.find((skip) => {
    const enabled = skip.kind === "intro" || skip.kind === "recap" ? intro : skip.kind === "outro" ? outro : false
    return enabled && position >= skip.start - 1 && position < skip.end - 1
  })
}

export const skipLabel = (kind: SkipKind) => kind === "intro" ? "Skip intro" : kind === "outro" ? "Skip outro" : kind === "recap" ? "Skip recap" : "Skip"

export const PROGRESS_SAVE_INTERVAL = 5

export const shouldSaveProgress = (lastSaved: number, position: number) => Math.abs(position - lastSaved) >= PROGRESS_SAVE_INTERVAL

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

export function nextSpeed(current: number, ladder = SPEEDS) {
  return ladder.find((speed) => speed > current + 0.001) ?? ladder[0]
}

/** Resuming within 15 s of the start, or in the last 10 s, just starts over. */
export function resumePosition(saved: number, duration: number) {
  if (saved < 15) return 0
  return duration > 0 && saved > duration - 10 ? 0 : saved
}

export function formatClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00"
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`
}

/** Buffered stretches as fractions of the duration, for drawing on the seek bar. */
export function bufferedFractions(ranges: Array<[number, number]>, duration: number): Array<[number, number]> {
  if (!(duration > 0)) return []
  return ranges.map(([start, end]): [number, number] => [Math.max(0, start / duration), Math.min(1, end / duration)]).filter(([start, end]) => end > start)
}

/** Cues showing at `seconds`; cue times are milliseconds. `offset` (seconds) shifts the subtitles later when positive. */
export function activeCues<T extends { start: number; end: number }>(cues: T[], seconds: number, offset = 0) {
  const at = (seconds - offset) * 1000
  return cues.filter((cue) => cue.start <= at && at < cue.end)
}

/** When to offer the next episode: from the outro, or the last 30 s when the outro is unknown. */
export function upNextFrom(skips: SkipTime[], duration: number) {
  const outro = skips.find((skip) => skip.kind === "outro")
  if (outro && duration > 0 && outro.start > duration * 0.5) return outro.start
  return duration > 60 ? duration - 30 : Number.POSITIVE_INFINITY
}

/** Horizontal drag-to-seek on touch: a full-width swipe moves 90 s (or the whole episode, if shorter). */
export function dragSeekDelta(dx: number, width: number, duration: number) {
  if (width <= 0) return 0
  const span = Math.min(90, duration > 0 ? duration : 90)
  return (dx / width) * span
}

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
