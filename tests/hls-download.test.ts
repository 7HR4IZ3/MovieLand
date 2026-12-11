import { expect, test } from "bun:test"
import { parseMediaPlaylist } from "../src/lib/hls-download"

test("media playlists resolve segment urls and AES-128 keys", () => {
  const body = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:7\n#EXTINF:10,\nseg0.ts?x=1\n#EXT-X-KEY:METHOD=AES-128,URI=\"/key\"\n#EXTINF:10,\nhttps://cdn.example/seg1.ts\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:4,\nseg2.ts\n#EXT-X-ENDLIST"
  const { segments, init } = parseMediaPlaylist(body, "https://host.example/path/index.m3u8")
  expect(init).toBeUndefined()
  expect(segments.map((s) => s.url)).toEqual(["https://host.example/path/seg0.ts?x=1", "https://cdn.example/seg1.ts", "https://host.example/path/seg2.ts"])
  expect(segments[0].key).toBeUndefined()
  expect(segments[1].key?.url).toBe("https://host.example/key")
  // Without an IV attribute the media sequence number (7 + 1) is the IV.
  expect(Array.from(segments[1].key!.iv!.slice(12))).toEqual([0, 0, 0, 8])
  expect(segments[2].key).toBeUndefined()
})

test("fMP4 playlists keep their init section; other encryption is refused", () => {
  expect(parseMediaPlaylist("#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:4,\na.m4s", "https://h.example/v/p.m3u8").init).toBe("https://h.example/v/init.mp4")
  expect(() => parseMediaPlaylist("#EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"k\"\na.ts", "https://h.example/")).toThrow()
})
