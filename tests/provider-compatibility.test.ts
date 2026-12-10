import { expect, test } from "bun:test"
import { buildVideoEmbedUrl } from "../src/lib/video"

test("111Movies uses TMDB ids accepted by its current redirected player even when IMDb is known", () => {
  const title = { tmdbId: 550, imdbId: "tt0137523" }
  expect(buildVideoEmbedUrl({ server: "111movies", title, mediaType: "movie" })).toBe("https://111movies.net/movie/550")
  expect(buildVideoEmbedUrl({ server: "111movies", title: { tmdbId: 1396, imdbId: "tt0903747" }, mediaType: "tv", seasonNumber: 1, episodeNumber: 1 })).toBe("https://111movies.net/tv/1396/1/1")
})

test("retired Videasy links have an explanation and are not offered as working players", async () => {
  const { serverUnavailableReason } = await import("../src/lib/video")
  expect(serverUnavailableReason("videasy")).toContain("shutdown")
  expect(buildVideoEmbedUrl({ server: "videasy", title: { tmdbId: 550 }, mediaType: "movie" })).toBeUndefined()

})
