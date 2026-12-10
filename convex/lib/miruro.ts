/**
 * Miruro source (ported from animeland's MiruroClient/Parser/Source). Pure parsing plus a fetch-based client with no
 * runtime dependencies, so it runs in a Convex action, the Bun server or tests. Miruro serves HTML that embeds its state
 * as JS literals; the HTML is read, never executed. A Cloudflare interstitial is reported, never worked around.
 */
import { evaluateState, literalAfter } from "./js-state"

export const MIRURO_BASE = "https://miruro.cx"
export const MIRURO_USER_AGENT = "MovieLand/0.1.0"

export class SourceError extends Error {
  constructor(message: string, readonly blocked = false) { super(message) }
}

export type MiruroShow = {
  id: string
  title: { romaji?: string; english?: string; native?: string }
  anilistId?: number
  hasDub: boolean
}

export type MiruroEpisode = { number: number; title?: string; image?: string; airDate?: string; duration?: number; description?: string; filler: boolean }
export type SkipKind = "intro" | "outro" | "recap" | "other"
export type SkipTime = { kind: SkipKind; start: number; end: number }
export type SubtitleTrack = { language: string; label: string; url: string; default: boolean }
export type StreamOption = { provider: string; server: string; url: string; headers: Record<string, string>; hls: boolean; subtitles: SubtitleTrack[]; skipTimes: SkipTime[] }
export type EpisodeMedia = { mode: "sub" | "dub"; hardSub: boolean; streams: StreamOption[] }

type Json = any

export function parseSearch(html: string): MiruroShow[] {
  const items = literalAfter(html, "items:")
  if (!Array.isArray(items)) return []
  return items.filter((item: Json) => item && typeof item.id === "string").map((item: Json): MiruroShow => {
    const anilist = Number(item.external_ids?.anilist?.[0])
    return { id: item.id, title: item.title ?? {}, anilistId: Number.isInteger(anilist) ? anilist : undefined, hasDub: (item.episode_counts?.dub ?? 0) > 0 }
  })
}

function findDeep(node: Json, test: (node: Json) => boolean): Json {
  if (test(node)) return node
  const children = Array.isArray(node) ? node : node && typeof node === "object" ? Object.values(node) : []
  for (const child of children) { const hit = findDeep(child, test); if (hit !== undefined) return hit }
  return undefined
}

export function parseEpisodes(html: string): MiruroEpisode[] {
  let list: Json
  try {
    const state = evaluateState(html, "airDate:")
    list = findDeep(state, (n) => Array.isArray(n) && n.length > 0 && n[0] && typeof n[0] === "object" && "airDate" in n[0] && "number" in n[0])
  } catch { list = undefined }
  if (Array.isArray(list)) {
    const byNumber = new Map<number, MiruroEpisode>()
    for (const e of list as Json[]) {
      const number = Number(e.number)
      if (Number.isFinite(number) && !byNumber.has(number)) byNumber.set(number, { number, title: e.title || undefined, image: e.image || undefined, airDate: e.airDate || undefined, duration: typeof e.duration === "number" ? e.duration : undefined, description: e.description || undefined, filler: Boolean(e.filler) })
    }
    return [...byNumber.values()].sort((a, b) => a.number - b.number)
  }
  const numbers = new Set<number>()
  for (const m of html.matchAll(/[,{;]number:(\d+(?:\.\d+)?)|[.]number=(\d+(?:\.\d+)?)/g)) numbers.add(Number(m[1] ?? m[2]))
  return [...numbers].sort((a, b) => a - b).map((number) => ({ number, filler: false }))
}

function skipKind(kind: string): SkipKind {
  const k = kind.toLowerCase()
  if (k.includes("recap")) return "recap"
  if (k.includes("intro") || k === "op" || k.endsWith("-op") || k === "opening") return "intro"
  if (k.includes("outro") || k === "ed" || k.endsWith("-ed") || k === "ending") return "outro"
  return "other"
}

function streamsOf(provider: Json): StreamOption[] {
  const subtitles: SubtitleTrack[] = (provider.subtitles ?? [])
    .filter((s: Json) => s?.file && (!s.format || String(s.format).toLowerCase() === "vtt"))
    .map((s: Json) => ({ language: s.language ?? "", label: s.label || s.language || "Subtitles", url: s.file, default: Boolean(s.default) }))
  const skipTimes: SkipTime[] = (provider.skipTimes ?? []).map((s: Json) => ({ kind: skipKind(String(s.kind ?? "")), start: Math.floor(Number(s.start)), end: Math.floor(Number(s.end)) })).filter((s: SkipTime) => s.end > s.start)
  return (provider.servers ?? []).flatMap((server: Json) => (server.streams ?? []).filter((s: Json) => s?.url).map((s: Json): StreamOption => ({
    provider: provider.provider, server: server.server ?? "", url: s.url, headers: server.headers ?? {},
    hls: String(s.format ?? "").toLowerCase() === "hls" || String(s.url).split("?")[0].endsWith(".m3u8"), subtitles, skipTimes,
  })))
}

/** Soft subtitles first (a separate file can be styled and kept offline); burned-in subs are the fallback. */
export function parseMedia(html: string, mode: "sub" | "dub"): EpisodeMedia | null {
  const state = evaluateState(html, "tracks:[")
  const node = findDeep(state, (n) => n && typeof n === "object" && !Array.isArray(n) && "tracks" in n)
  if (!node) throw new SourceError("No sources on this page")
  const order: string[] = node.providerOrder ?? []
  for (const kind of mode === "dub" ? ["dub"] : ["ssub", "sub"]) {
    const track = (node.tracks ?? []).find((t: Json) => t.track === kind)
    if (!track) continue
    const providers = [...(track.providers ?? [])].sort((a: Json, b: Json) => {
      const ia = order.indexOf(a.provider), ib = order.indexOf(b.provider)
      return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib)
    })
    const streams = providers.flatMap(streamsOf)
    if (streams.length) return { mode, hardSub: kind === "sub", streams }
  }
  return null
}

export type DownloadLink = {
  /** "file" is a direct video file; "page" is the provider's own download page. */
  kind: "file" | "page"
  label: string
  url: string
  provider: string
  quality?: string
  size?: string
}

const QUALITY_ORDER = ["HD", "HQ", "SD"]
const isHttps = (url: unknown): url is string => typeof url === "string" && /^https:\/\//i.test(url)

/**
 * Links a viewer can open to download an episode: direct MP4 files (some providers carry them next to the HLS
 * streams) and the providers' own download pages. Nothing is fetched or stored; these are only handed back.
 */
export function parseDownloadLinks(html: string, mode: "sub" | "dub"): DownloadLink[] {
  const state = evaluateState(html, "tracks:[")
  const node = findDeep(state, (n) => n && typeof n === "object" && !Array.isArray(n) && "tracks" in n)
  if (!node) throw new SourceError("No sources on this page")
  const kinds = mode === "dub" ? ["dub"] : ["ssub", "sub"]
  const files: DownloadLink[] = [], pages: DownloadLink[] = []
  const seen = new Set<string>()
  for (const kind of kinds) {
    const track = (node.tracks ?? []).find((t: Json) => t.track === kind)
    for (const provider of track?.providers ?? []) {
      for (const server of provider.servers ?? []) for (const stream of server.streams ?? []) {
        const direct = String(stream.format ?? "").toLowerCase() === "mp4" || String(stream.url).split("?")[0].toLowerCase().endsWith(".mp4")
        if (!direct || !isHttps(stream.url) || seen.has(stream.url)) continue
        seen.add(stream.url)
        files.push({ kind: "file", label: `MP4${stream.quality ? ` · ${stream.quality}` : ""}`, url: stream.url, provider: provider.provider, quality: stream.quality ?? undefined })
      }
      for (const item of provider.downloads ?? []) {
        if (!isHttps(item?.url) || seen.has(item.url)) continue
        seen.add(item.url)
        pages.push({ kind: "page", label: `${item.fansub ? `${item.fansub} download page` : "Download page"}${pages.length ? ` ${pages.length + 1}` : ""}`, url: item.url, provider: provider.provider, quality: item.quality ?? undefined, size: item.size ?? undefined })
      }
    }
  }
  files.sort((a, b) => (QUALITY_ORDER.indexOf(a.quality ?? "") + 1 || 99) - (QUALITY_ORDER.indexOf(b.quality ?? "") + 1 || 99))
  return [...files, ...pages]
}

async function page(url: string): Promise<string> {
  let response: Response
  try { response = await fetch(url, { headers: { "User-Agent": MIRURO_USER_AGENT, Accept: "text/html" } }) }
  catch (error) { throw new SourceError(error instanceof Error ? error.message : "Network error") }
  const body = await response.text()
  if (/<title>Just a moment/i.test(body)) throw new SourceError("Blocked by Cloudflare", true)
  if (!response.ok) throw new SourceError(`HTTP ${response.status}`, response.status === 403)
  return body
}

const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/** The result carrying the AniList id, so a sequel or spin-off is never played in place of the show. */
export function chooseShow(anilistId: number, titles: string[], results: MiruroShow[]): MiruroShow | undefined {
  const byId = results.find((r) => r.anilistId === anilistId)
  if (byId) return byId
  if (results.some((r) => r.anilistId !== undefined)) return undefined
  const wanted = new Set(titles.map(norm).filter(Boolean))
  return results.find((r) => [r.title.english, r.title.romaji].some((t) => wanted.has(norm(t))))
}

export async function findShow(anilistId: number, titles: string[]): Promise<MiruroShow | undefined> {
  for (const q of [...new Set(titles.map((t) => t.trim()).filter(Boolean))]) {
    const found = chooseShow(anilistId, titles, parseSearch(await page(`${MIRURO_BASE}/search?q=${encodeURIComponent(q)}`)))
    if (found) return found
  }
  return undefined
}

export const watchPage = (showId: string, episode: number) => page(`${MIRURO_BASE}/watch/${encodeURIComponent(showId)}/x?ep=${episode}`)
