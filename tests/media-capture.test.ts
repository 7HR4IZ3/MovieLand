import { describe, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

// Execute the actual WKUserScript against DOM/resource-timing fixtures.
const swift = await Bun.file(new URL("../ios/App/App/MovieLandViewController.swift", import.meta.url)).text()
const script = swift.match(/private static let captureScript = #"""([\s\S]*?)"""#/)?.[1]
if (!script) throw new Error("Native capture script is missing")

function capture({ videos = [], resources = [], mainFrame = false, fetchResponse, resetAfterLoad = false }: {
  videos?: { currentSrc?: string; src?: string; type?: string; duration?: number; paused?: boolean; ended?: boolean; readyState?: number }[]
  resources?: string[]
  mainFrame?: boolean
  resetAfterLoad?: boolean
  fetchResponse?: { url: string; type: string }
}) {
  const messages: { url?: string; kind: string; duration?: string; videoSource?: string; epoch?: string }[] = []
  const handlers = new Map<string, () => void>()
  const window: Record<string, unknown> = { webkit: { messageHandlers: { movieLandMedia: { postMessage: (message: { url: string; kind: string; session: string; userAgent: string; duration?: string; videoSource?: string; epoch?: string }) => { expect(message.session).toBe("__MOVIELAND_SESSION__"); expect(message.userAgent).toBe("MovieLand test browser"); messages.push(message.kind === "playback" ? { kind: message.kind, duration: message.duration, videoSource: message.videoSource, epoch: message.epoch } : { url: message.url, kind: message.kind }) } } } } }
  const pending = Promise.resolve({ url: fetchResponse?.url, headers: { get: () => fetchResponse?.type } })
  if (fetchResponse) window.fetch = () => pending
  window.top = mainFrame ? window : {}
  runInNewContext(script!, {
    navigator: { userAgent: "MovieLand test browser" }, window, URL, location: { href: "https://player.vidlove.cc/embed/movie/550" },
    document: {
      querySelectorAll: () => videos,
      addEventListener: (name: string, callback: () => void) => { handlers.set(name, callback); if (name === "DOMContentLoaded") callback() },
      documentElement: {},
    },
    MutationObserver: class { observe() {} },
    PerformanceObserver: class {
      constructor(private callback: (list: { getEntries: () => { name: string }[] }) => void) {}
      observe() { this.callback({ getEntries: () => resources.map((name) => ({ name })) }) }
    },
  })
  if (resetAfterLoad) handlers.get("loadstart")?.()
  if (fetchResponse) expect((window.fetch as () => Promise<unknown>)()).toBe(pending)
  return messages
}

describe("native media capture", () => {
  test("reports the playing video's duration and clears it for a new load generation", () => {
    const messages = capture({ videos: [{ currentSrc: "blob:https://player.vidlove.cc/video", duration: 10_380, paused: false, readyState: 4 }], resetAfterLoad: true })
    expect(messages).toEqual([
      { kind: "playback", duration: "10380", videoSource: "blob:https://player.vidlove.cc/video", epoch: "0" },
      { kind: "playback", duration: "0", videoSource: "", epoch: "1" },
    ])
  })
  test("a paused element that never started playing is not playback evidence", () => {
    expect(capture({ videos: [{ currentSrc: "blob:https://player.vidlove.cc/video", duration: 10_380, paused: true, readyState: 4 }] })).toEqual([])
  })
  test("detects extensionless media responses without consuming or replacing the fetch promise", async () => {
    const messages = capture({ fetchResponse: { url: "https://nested-cdn.example/stream?id=550", type: "application/vnd.apple.mpegurl" } })
    await Promise.resolve()
    expect(messages).toEqual([{ url: "https://nested-cdn.example/stream?id=550", kind: "hls" }])
  })
  test("finds a signed HLS request behind a blob video without saving segments", () => {
    expect(capture({ videos: [{ currentSrc: "blob:https://player.vidlove.cc/id" }], resources: [
      "https://cdn.example/movie/master.m3u8?token=test", "https://cdn.example/movie/segment.ts", "https://cdn.example/ad.js",
    ] })).toEqual([{ url: "https://cdn.example/movie/master.m3u8?token=test", kind: "hls" }])
  })
  test("resolves relative files and MIME-qualified extensionless sources", () => {
    expect(capture({ videos: [{ src: "/media/movie.mp4" }, { src: "https://cdn.example/stream?id=1", type: "application/x-mpegURL" }] }))
      .toEqual([{ url: "https://player.vidlove.cc/media/movie.mp4", kind: "file" }, { url: "https://cdn.example/stream?id=1", kind: "hls" }])
  })
  test("deduplicates DOM and resource observations", () => {
    expect(capture({ videos: [{ src: "https://cdn.example/movie.mp4" }], resources: ["https://cdn.example/movie.mp4"] })).toHaveLength(1)
  })
  test("ignores the app frame and non-network URLs", () => {
    expect(capture({ mainFrame: true, videos: [{ src: "https://cdn.example/movie.mp4" }] })).toEqual([])
    expect(capture({ resources: ["file:///movie.mp4", "data:video/mp4,abc", "https://cdn.example/movie.mpd", "https://cdn.example/player.html"] })).toEqual([])
  })
})
