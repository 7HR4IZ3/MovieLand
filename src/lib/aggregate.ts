import type { AnimeTitle } from "./anime"
import type { MediaTitle } from "./types"

/** One card in a blended list: a TMDB movie or series, or an AniList anime. */
export type MixedItem = { kind: "title"; item: MediaTitle } | { kind: "anime"; item: AnimeTitle }

export const normalizeTitle = (value?: string) => (value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

export const mixedKey = (entry: MixedItem) => entry.kind === "anime" ? `anime-${entry.item.id}` : `${entry.item.mediaType}-${entry.item.tmdbId}`

/**
 * Blends anime into a TMDB list. TMDB lists most anime too: when a TMDB title is the same show as an anime in the
 * list, the anime entry takes its place (it has sub/dub streams and episode data). The remaining anime are placed
 * after every `every` titles, so the list keeps its order and feels like one catalog.
 */
export function mixTitles(titles: MediaTitle[], anime: AnimeTitle[], every = 4): MixedItem[] {
  const byName = new Map<string, AnimeTitle>()
  for (const item of anime) for (const name of [item.title, item.native]) { const key = normalizeTitle(name); if (key && !byName.has(key)) byName.set(key, item) }
  const used = new Set<number>()
  const base: MixedItem[] = []
  for (const title of titles) {
    const match = byName.get(normalizeTitle(title.title)) ?? byName.get(normalizeTitle(title.originalTitle))
    if (!match) { base.push({ kind: "title", item: title }); continue }
    if (used.has(match.id)) continue
    used.add(match.id)
    base.push({ kind: "anime", item: match })
  }
  const pool = anime.filter((item) => !used.has(item.id))
  const out: MixedItem[] = []
  base.forEach((entry, index) => {
    out.push(entry)
    if ((index + 1) % every === 0 && pool.length) out.push({ kind: "anime", item: pool.shift()! })
  })
  return out
}
