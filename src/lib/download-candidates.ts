import type { CapturedMediaSource } from "./native-download"

/** Conservative duration heuristic, not proof of media identity. */
export function movieDownloadCandidates(sources: CapturedMediaSource[], expectedSeconds?: number) {
  return sources.filter((source) => {
    const duration = source.durationSeconds
    if (!duration || !Number.isFinite(duration)) return false
    if (expectedSeconds && expectedSeconds > 0) return duration >= expectedSeconds * 0.6 && duration <= expectedSeconds * 1.4
    return duration >= 600
  })
}
