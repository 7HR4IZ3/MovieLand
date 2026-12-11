import { expect, test } from "bun:test"
import { parseFlowStreams } from "../src/lib/aniflow"

const body = {
  success: true,
  allServers: [
    { serverName: "Katana Sub", audio: "sub", videoUrl: "/api/proxy/m3u8?url=x", isHls: true, subtitles: [{ language: "en", label: "English", url: "/api/proxy/subtitles?url=a", default: true }] },
    { serverName: "Buzz (Sub)", audio: "sub", videoUrl: "/api/proxy/m3u8?url=y", intro: { start: 10, end: 90 }, outro: null, subtitles: [{ label: "English", subtitleUrl: "/api/proxy/subtitles?url=b.vtt", isDefault: true }, { label: "Thumbs", subtitleUrl: "/api/proxy/subtitles?url=https%3A%2F%2Fcdn%2Fpreview%2Fthumbnails.vtt" }] },
    { serverName: "Katana Dub", audio: "dub", videoUrl: "/api/proxy/m3u8?url=z" },
  ],
}

test("keeps only the requested audio and makes urls absolute", () => {
  const sub = parseFlowStreams(body, "sub")
  expect(sub.map((s) => s.server)).toEqual(["Katana Sub", "Buzz (Sub)"])
  expect(sub[0].url).toBe("https://api.aniflow.cc/api/proxy/m3u8?url=x")
  expect(sub[0].subtitles[0]).toMatchObject({ language: "en", default: true, url: "https://api.aniflow.cc/api/proxy/subtitles?url=a" })
  expect(parseFlowStreams(body, "dub")).toHaveLength(1)
})

test("maps skip times and drops thumbnail tracks", () => {
  const buzz = parseFlowStreams(body, "sub")[1]
  expect(buzz.skipTimes).toEqual([{ kind: "intro", start: 10, end: 90 }])
  expect(buzz.subtitles).toHaveLength(1)
  expect(parseFlowStreams({ success: false }, "sub")).toEqual([])
})

test("download links pick the audio track and a server that merges it", async () => {
  const { flowDownloadLinks } = await import("../src/lib/aniflow")
  const links = flowDownloadLinks(16498, 3, "dub")
  expect(links.map((l) => l.label)).toEqual(["Buzz · 1080p · .ts", "Yuri · 1080p · .ts", "Zuri · 1080p · .ts"])
  expect(links[0].url).toBe("https://api.aniflow.cc/api/download?anilistId=16498&episode=3&audio=en&server=buzz")
  expect(flowDownloadLinks(1, 1, "sub")[1].url).toContain("audio=jp&server=yuri")
})

test("mixTitles swaps duplicates for the anime entry and spaces the rest out", async () => {
  const { mixTitles } = await import("../src/lib/aggregate")
  const title = (tmdbId: number, name: string, originalTitle?: string) => ({ tmdbId, mediaType: "tv" as const, title: name, originalTitle, overview: "", genres: [] })
  const anime = (id: number, name: string, native?: string) => ({ id, title: name, native, description: "", genres: [] })
  const out = mixTitles([title(1, "Dexter"), title(2, "Attack on Titan"), title(3, "Signal"), title(4, "Severance"), title(5, "Andor")], [anime(10, "Attack on Titan"), anime(11, "Frieren"), anime(12, "Dandadan", "ダンダダン")], 2)
  expect(out.map((entry) => entry.kind === "anime" ? `a${entry.item.id}` : `t${entry.item.tmdbId}`)).toEqual(["t1", "a10", "a11", "t3", "t4", "a12", "t5"])
})
