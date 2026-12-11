/**
 * Anime catalog. TMDB groups anime seasons differently from MAL (which the anime
 * embeds are keyed by), so anime uses AniList as its own catalog: every title
 * carries its AniList id and MAL id directly, and no id mapping is needed.
 *
 * AniList (metadata) and ani.zip (episode titles/thumbnails) both allow
 * cross-origin requests, so this runs in the browser with no backend.
 */

export type AnimeTitle = {
  id: number
  malId?: number
  title: string
  native?: string
  description: string
  poster?: string
  banner?: string
  color?: string
  genres: string[]
  format?: string
  status?: string
  episodes?: number
  duration?: number
  year?: number
  score?: number
  /** Last episode that has aired, when the show is still running. */
  airedEpisodes?: number
  trailerKey?: string
  related: AnimeTitle[]
}

export type AnimeEpisode = { number: number; title: string; image?: string; airDate?: string; runtime?: number; overview?: string }
export type AnimeMode = "sub" | "dub"

const ANILIST = "https://graphql.anilist.co"
const MEDIA = `id idMal title { romaji english native } description(asHtml: false) coverImage { extraLarge large color } bannerImage genres format status episodes duration seasonYear averageScore nextAiringEpisode { episode } trailer { id site }`
const LITE = `id idMal title { romaji english } coverImage { extraLarge large color } format status episodes seasonYear averageScore`

type Raw = {
  id: number; idMal?: number | null
  title: { romaji?: string | null; english?: string | null; native?: string | null }
  description?: string | null
  coverImage?: { extraLarge?: string | null; large?: string | null; color?: string | null }
  bannerImage?: string | null
  genres?: string[]; format?: string | null; status?: string | null; episodes?: number | null; duration?: number | null
  seasonYear?: number | null; averageScore?: number | null
  nextAiringEpisode?: { episode: number } | null
  trailer?: { id?: string | null; site?: string | null } | null
  relations?: { edges: Array<{ relationType: string; node: Raw & { type?: string } }> }
  recommendations?: { nodes: Array<{ mediaRecommendation: Raw | null }> }
}

function stripMarkup(value: string) {
  return value.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").trim()
}

export function mapAnime(raw: Raw): AnimeTitle {
  const next = raw.nextAiringEpisode?.episode
  const related = [
    ...(raw.relations?.edges ?? []).filter((edge) => ["SEQUEL", "PREQUEL", "PARENT", "SIDE_STORY", "SPIN_OFF", "ALTERNATIVE"].includes(edge.relationType) && edge.node.type !== "MANGA").map((edge) => edge.node),
    ...(raw.recommendations?.nodes ?? []).map((node) => node.mediaRecommendation).filter((node): node is Raw => Boolean(node)),
  ]
  const seen = new Set<number>()
  return {
    id: raw.id,
    malId: raw.idMal ?? undefined,
    title: raw.title.english || raw.title.romaji || raw.title.native || "Untitled",
    native: raw.title.native ?? undefined,
    description: stripMarkup(raw.description ?? ""),
    poster: raw.coverImage?.extraLarge ?? raw.coverImage?.large ?? undefined,
    banner: raw.bannerImage ?? raw.coverImage?.extraLarge ?? undefined,
    color: raw.coverImage?.color ?? undefined,
    genres: raw.genres ?? [],
    format: raw.format ?? undefined,
    status: raw.status ?? undefined,
    episodes: raw.episodes ?? undefined,
    duration: raw.duration ?? undefined,
    year: raw.seasonYear ?? undefined,
    score: raw.averageScore ? raw.averageScore / 10 : undefined,
    airedEpisodes: next ? next - 1 : undefined,
    trailerKey: raw.trailer?.site === "youtube" && raw.trailer.id ? raw.trailer.id : undefined,
    related: related.filter((node) => node.id !== raw.id && !seen.has(node.id) && seen.add(node.id)).map((node) => mapAnime(node)),
  }
}

const cache = new Map<string, { at: number; value: Promise<unknown> }>()
const TTL = 10 * 60 * 1000

/** Shares in-flight requests and keeps answers briefly: AniList allows about 30 requests a minute. */
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.value as Promise<T>
  const value = load().catch((error) => { cache.delete(key); throw error })
  cache.set(key, { at: Date.now(), value })
  return value
}

async function anilist<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch(ANILIST, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query, variables }) })
  if (!response.ok) throw new Error(response.status === 429 ? "Anime catalog is busy. Try again in a minute." : `Anime catalog error ${response.status}`)
  const body = await response.json() as { data?: T; errors?: Array<{ message: string }> }
  if (!body.data) throw new Error(body.errors?.[0]?.message ?? "Anime catalog error")
  return body.data
}

function currentSeason(date = new Date()) {
  const month = date.getMonth()
  return { season: month < 3 ? "WINTER" : month < 6 ? "SPRING" : month < 9 ? "SUMMER" : "FALL", year: date.getFullYear() }
}

export type AnimeRail = { key: string; label: string; items: AnimeTitle[] }

export function getAnimeHome() {
  return cached("home", async () => {
    const { season, year } = currentSeason()
    const data = await anilist<Record<string, { media: Raw[] }>>(`
      query ($season: MediaSeason, $year: Int) {
        trending: Page(perPage: 20) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${MEDIA} } }
        season: Page(perPage: 20) { media(type: ANIME, season: $season, seasonYear: $year, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA} } }
        popular: Page(perPage: 20) { media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA} } }
        top: Page(perPage: 20) { media(type: ANIME, sort: SCORE_DESC, isAdult: false) { ${MEDIA} } }
      }`, { season, year })
    const labels: Array<[string, string]> = [["trending", "Trending"], ["season", "This season"], ["popular", "Popular"], ["top", "Top rated"]]
    return labels.map(([key, label]): AnimeRail => ({ key, label, items: data[key].media.map(mapAnime) })).filter((rail) => rail.items.length)
  })
}

/** AniList filters for the catalog sections anime is blended into, keyed like the TMDB sections. */
const SECTION_FILTERS: Record<string, string> = {
  "trending-movies": "sort: TRENDING_DESC, format: MOVIE",
  "trending-series": "sort: TRENDING_DESC, format_in: [TV, ONA]",
  "recent-movies": "sort: START_DATE_DESC, format: MOVIE, status: FINISHED, popularity_greater: 3000",
  "recent-series": "season: $season, seasonYear: $year, sort: POPULARITY_DESC, format_in: [TV, ONA]",
  "popular-movies": "sort: POPULARITY_DESC, format: MOVIE",
  "popular-series": "sort: POPULARITY_DESC, format_in: [TV, ONA]",
  "top-rated-movies": "sort: SCORE_DESC, format: MOVIE, popularity_greater: 5000",
  "top-rated-series": "sort: SCORE_DESC, format_in: [TV, ONA], popularity_greater: 5000",
}

export const blendedSections = Object.keys(SECTION_FILTERS)

/** Anime for several catalog sections in one AniList request. Unknown sections are skipped. */
export function getAnimeSections(keys: string[], page = 1, perPage = 8): Promise<Record<string, AnimeTitle[]>> {
  const wanted = keys.filter((key) => key in SECTION_FILTERS)
  if (!wanted.length) return Promise.resolve({})
  return cached(`sections:${wanted.join(",")}:${page}:${perPage}`, async () => {
    const { season, year } = currentSeason()
    const alias = (key: string) => key.replace(/-/g, "_")
    const usesSeason = wanted.some((key) => SECTION_FILTERS[key].includes("$season"))
    const data = await anilist<Record<string, { media: Raw[] }>>(`
      query (${usesSeason ? "$season: MediaSeason, $year: Int, " : ""}$page: Int, $perPage: Int) {
        ${wanted.map((key) => `${alias(key)}: Page(page: $page, perPage: $perPage) { media(type: ANIME, isAdult: false, ${SECTION_FILTERS[key]}) { ${MEDIA} } }`).join("\n")}
      }`, { ...(usesSeason ? { season, year } : {}), page, perPage })
    return Object.fromEntries(wanted.map((key) => [key, (data[alias(key)]?.media ?? []).map(mapAnime)]))
  })
}

export function searchAnime(query: string) {
  return cached(`search:${query.toLowerCase()}`, async () => {
    const data = await anilist<{ Page: { media: Raw[] } }>(`query ($q: String) { Page(perPage: 30) { media(type: ANIME, search: $q, sort: SEARCH_MATCH, isAdult: false) { ${MEDIA} } } }`, { q: query })
    return data.Page.media.map(mapAnime)
  })
}

export function getAnime(id: number) {
  return cached(`anime:${id}`, async () => {
    const data = await anilist<{ Media: Raw | null }>(`
      query ($id: Int) {
        Media(id: $id, type: ANIME, isAdult: false) {
          ${MEDIA}
          relations { edges { relationType(version: 2) node { ${LITE} type } } }
          recommendations(sort: RATING_DESC, perPage: 12) { nodes { mediaRecommendation { ${LITE} } } }
        }
      }`, { id })
    return data.Media ? mapAnime(data.Media) : null
  })
}

type ZipEpisode = { episodeNumber?: number; title?: Record<string, string>; image?: string; airDate?: string; runtime?: number; overview?: string }

/** Episode titles and thumbnails; the list is optional extra detail, so a failure yields an empty map. */
export function getEpisodeDetails(id: number) {
  return cached(`episodes:${id}`, async () => {
    try {
      const response = await fetch(`https://api.ani.zip/mappings?anilist_id=${id}`)
      if (!response.ok) return new Map<number, AnimeEpisode>()
      const body = await response.json() as { episodes?: Record<string, ZipEpisode> }
      const map = new Map<number, AnimeEpisode>()
      for (const [key, item] of Object.entries(body.episodes ?? {})) {
        const number = Number(key)
        // Specials are keyed "S1"; only numbered episodes can be played.
        if (!Number.isInteger(number) || number < 1) continue
        map.set(number, { number, title: item.title?.en || item.title?.["x-jat"] || `Episode ${number}`, image: item.image, airDate: item.airDate, runtime: item.runtime, overview: item.overview })
      }
      return map
    } catch { return new Map<number, AnimeEpisode>() }
  })
}

/** How many episodes can be opened now: finished shows list all; airing shows list what has aired. */
export function playableEpisodeCount(anime: AnimeTitle, details?: Map<number, AnimeEpisode>) {
  if (anime.status === "RELEASING" && anime.airedEpisodes !== undefined) return anime.airedEpisodes
  return anime.episodes ?? anime.airedEpisodes ?? (details ? Math.max(0, ...details.keys()) : 0)
}

export function buildAnimeEmbedUrl(anime: Pick<AnimeTitle, "malId">, episode: number, mode: AnimeMode) {
  if (!anime.malId || !Number.isInteger(episode) || episode < 1) return undefined
  // fallback=true switches to the other audio track when the requested one is missing.
  return `https://vidlink.pro/anime/${anime.malId}/${episode}/${mode}?fallback=true&primarycolor=e0a85b&secondarycolor=0b0b0d`
}

export function animeWatchPath(id: number, episode: number, mode?: AnimeMode) {
  return `/watch/anime/${id}?episode=${episode}${mode ? `&mode=${mode}` : ""}`
}

/** Anime ids share the watch-history store with TMDB ids, so they are stored negated to never collide. */
export const animeHistoryId = (id: number) => -id

/** Miruro's id for a show, remembered so the next episode skips the search. Shared by playback and downloads. */
export const miruroShowIds = new Map<number, string>()

export type DownloadLink = { kind: "file" | "page"; label: string; url: string; provider: string; quality?: string; size?: string }

/** Download links (direct files and provider pages) for one episode. Nothing is saved by the app; the links open in the browser. */
export async function getAnimeDownloads(anime: Pick<AnimeTitle, "id" | "title" | "native">, episode: number, mode: AnimeMode): Promise<{ links: DownloadLink[]; reason?: string }> {
  const { flowDownloadLinks } = await import("./aniflow")
  const fallback = flowDownloadLinks(anime.id, episode, mode)
  const { callConvexAction, isConvexConfigured } = await import("./convex")
  if (!isConvexConfigured) return { links: fallback }
  const titles = [...new Set([anime.title, anime.native].filter((value): value is string => Boolean(value)))]
  // Miruro's MP4 files and provider pages come first when the backend can reach it; the direct links are always offered.
  const result = await callConvexAction<{ showId?: string; links: DownloadLink[]; reason?: string }>("anime:downloads", { anilistId: anime.id, titles, episode, mode, showId: miruroShowIds.get(anime.id) })
    .catch(() => ({ links: [] as DownloadLink[], showId: undefined }))
  if (result.showId) miruroShowIds.set(anime.id, result.showId)
  return { links: [...result.links, ...fallback] }
}
