import { v } from "convex/values"
import { action } from "./_generated/server"
import { findShow, parseDownloadLinks, parseMedia, SourceError, watchPage, type DownloadLink, type EpisodeMedia } from "./lib/miruro"

export type AnimeSourcesResult = {
  /** Miruro's id for the show; pass it back to skip the search on the next episode. */
  showId?: string
  hasDub: boolean
  media: EpisodeMedia | null
  /** Why there is no media: the site refused us, the show is not listed, or the episode has no source in this mode. */
  reason?: "blocked" | "not-found" | "no-source" | "error"
}

/**
 * Direct stream options for one anime episode, read from Miruro. The client plays them with hls.js; the CDN accepts the
 * browser's own Origin and Referer, so no proxy is involved. Titles are only used to find the show; the match is
 * decided by AniList id, so a sequel can never be played in place of the show.
 */
export const sources = action({
  args: {
    anilistId: v.number(),
    titles: v.array(v.string()),
    episode: v.number(),
    mode: v.union(v.literal("sub"), v.literal("dub")),
    showId: v.optional(v.string()),
  },
  handler: async (_ctx, args): Promise<AnimeSourcesResult> => {
    if (!Number.isInteger(args.episode) || args.episode < 1 || args.titles.length > 5) return { hasDub: false, media: null, reason: "error" }
    try {
      let showId = args.showId
      let hasDub = true
      if (!showId) {
        const show = await findShow(args.anilistId, args.titles.slice(0, 3))
        if (!show) return { hasDub: false, media: null, reason: "not-found" }
        showId = show.id
        hasDub = show.hasDub
      }
      const media = parseMedia(await watchPage(showId, args.episode), args.mode)
      return media ? { showId, hasDub, media } : { showId, hasDub, media: null, reason: "no-source" }
    } catch (error) {
      return { hasDub: false, media: null, reason: error instanceof SourceError && error.blocked ? "blocked" : "error" }
    }
  },
})

export type AnimeDownloadsResult = {
  showId?: string
  links: DownloadLink[]
  reason?: "blocked" | "not-found" | "no-source" | "error"
}

/**
 * Download links for one episode (direct MP4 files and provider download pages). Nothing is downloaded or stored by
 * MovieLand: the client opens the links in the browser.
 */
export const downloads = action({
  args: {
    anilistId: v.number(),
    titles: v.array(v.string()),
    episode: v.number(),
    mode: v.union(v.literal("sub"), v.literal("dub")),
    showId: v.optional(v.string()),
  },
  handler: async (_ctx, args): Promise<AnimeDownloadsResult> => {
    if (!Number.isInteger(args.episode) || args.episode < 1 || args.titles.length > 5) return { links: [], reason: "error" }
    try {
      let showId = args.showId
      if (!showId) {
        const show = await findShow(args.anilistId, args.titles.slice(0, 3))
        if (!show) return { links: [], reason: "not-found" }
        showId = show.id
      }
      const links = parseDownloadLinks(await watchPage(showId, args.episode), args.mode)
      return links.length ? { showId, links } : { showId, links, reason: "no-source" }
    } catch (error) {
      return { links: [], reason: error instanceof SourceError && error.blocked ? "blocked" : "error" }
    }
  },
})
