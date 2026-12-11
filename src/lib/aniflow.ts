import type { AnimeMode } from "./anime"

/**
 * Second stream source. AniFlow is an AniList-keyed aggregator that allows browser requests, so it works when the
 * Miruro lookup from the backend is refused (Miruro serves a Cloudflare challenge to datacenter addresses).
 */
const BASE = "https://api.aniflow.cc"

export type FlowStream = {
  provider: string
  server: string
  url: string
  hls: boolean
  subtitles: Array<{ language: string; label: string; url: string; default: boolean }>
  skipTimes: Array<{ kind: "intro" | "outro"; start: number; end: number }>
}

type RawSub = { language?: string; label?: string; url?: string; subtitleUrl?: string; default?: boolean; isDefault?: boolean }
type RawServer = { server?: string; serverName?: string; audio?: string; videoUrl?: string; m3u8?: string; isHls?: boolean; subtitles?: RawSub[]; intro?: { start: number; end: number } | null; outro?: { start: number; end: number } | null }

const absolute = (url: string) => new URL(url, BASE).toString()

export function parseFlowStreams(body: { success?: boolean; allServers?: RawServer[] }, mode: AnimeMode): FlowStream[] {
  if (!body?.success || !Array.isArray(body.allServers)) return []
  return body.allServers
    .filter((server) => server.audio === mode && (server.videoUrl || server.m3u8))
    .slice(0, 5)
    .map((server): FlowStream => {
      const skipTimes: FlowStream["skipTimes"] = []
      if (server.intro && server.intro.end > server.intro.start) skipTimes.push({ kind: "intro", ...server.intro })
      if (server.outro && server.outro.end > server.outro.start) skipTimes.push({ kind: "outro", ...server.outro })
      const subtitles = (server.subtitles ?? [])
        .map((sub) => ({ ...sub, link: sub.url ?? sub.subtitleUrl }))
        // Skip the scrubbing-thumbnail track some servers list as a subtitle.
        .filter((sub): sub is typeof sub & { link: string } => Boolean(sub.link) && !/thumbnails?\.vtt/i.test(decodeURIComponent(sub.link!)))
        .map((sub) => ({ language: sub.language ?? "", label: sub.label ?? sub.language ?? "Subtitles", url: absolute(sub.link), default: Boolean(sub.default ?? sub.isDefault) }))
      return { provider: "aniflow", server: server.serverName ?? server.server ?? "", url: absolute((server.videoUrl ?? server.m3u8)!), hls: server.isHls !== false, subtitles, skipTimes }
    })
}

/** Streams for one episode, or an empty list when the source has none (or cannot be reached). */
export async function getFlowStreams(anilistId: number, episode: number, mode: AnimeMode, signal?: AbortSignal): Promise<{ streams: FlowStream[]; hasDub: boolean }> {
  const audio = mode === "dub" ? "en" : "jp"
  // The service sometimes hangs instead of failing; give up after 12 s so the backup player takes over.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  signal?.addEventListener("abort", () => controller.abort(), { once: true })
  const response = await fetch(`${BASE}/api/anime/play?anilistId=${anilistId}&episode=${episode}&audio=${audio}`, { signal: controller.signal })
    .finally(() => clearTimeout(timer))
  if (!response.ok) return { streams: [], hasDub: false }
  const body = await response.json()
  return { streams: parseFlowStreams(body, mode), hasDub: Boolean(body?.hasDub) }
}

export type FlowDownload = { kind: "file"; label: string; url: string; provider: string; quality: string }

// Servers that deliver one merged file (the default server sends audio separately and needs ffmpeg on the host).
const DOWNLOAD_SERVERS = [["buzz", "Buzz"], ["yuri", "Yuri"], ["zuri", "Zuri"]] as const

/** Direct file links for one episode. The host merges the stream into a single MPEG-TS file when the link is opened. */
export function flowDownloadLinks(anilistId: number, episode: number, mode: AnimeMode): FlowDownload[] {
  const audio = mode === "dub" ? "en" : "jp"
  return DOWNLOAD_SERVERS.map(([server, name]) => ({
    kind: "file" as const,
    label: `${name} · 1080p · .ts`,
    url: `${BASE}/api/download?anilistId=${anilistId}&episode=${episode}&audio=${audio}&server=${server}`,
    provider: "aniflow",
    quality: "1080p",
  }))
}
