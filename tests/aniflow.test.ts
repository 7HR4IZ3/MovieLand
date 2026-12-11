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
