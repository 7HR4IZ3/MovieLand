import { expect, test } from "bun:test"
import { movieDownloadCandidates } from "../src/lib/download-candidates"

test("an ad observed after a movie is not offered as the movie download", () => {
  const movie = { url: "https://film.example/master.m3u8", kind: "hls" as const, page: "https://player.example/film", durationSeconds: 10_380 }
  const ad = { url: "https://ads.example/master.m3u8", kind: "hls" as const, page: "https://advert.example/", durationSeconds: 120 }
  expect(movieDownloadCandidates([ad, movie], 10_380)).toEqual([movie])
})

test("network-only and unknown-duration observations are not promoted to a movie", () => {
  const unresolved = { url: "https://cdn.example/master.m3u8", kind: "hls" as const, page: "https://player.example/" }
  expect(movieDownloadCandidates([unresolved], 10_380)).toEqual([])
})
