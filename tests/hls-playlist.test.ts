import { expect, test } from "bun:test"
const source = await Bun.file(new URL("../ios/App/App/MovieLandViewController.swift", import.meta.url)).text()
const start = source.indexOf("struct MovieLandHLSPlaylist {")
if (start < 0) throw new Error("Playlist validator missing")
const validator = source.slice(start, source.indexOf("\n}\n", start) + 3)
const vod = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-TARGETDURATION:6\n" + Array.from({ length: 533 }, (_, index) => `#EXTINF:6,\nsegment-${index}\n`).join("") + "#EXTINF:3.5,\nlast-segment\n#EXT-X-ENDLIST\n"

test("validates complete HLS by manifest, including redirects and relative variants, and reports HTTP denial", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
    const path = new URL(request.url).pathname
    if (path === "/redirect") return Response.redirect(new URL("/master.m3u8", request.url))
    if (path === "/master.m3u8") return new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nvod.m3u8\n")
    if (path === "/vod.m3u8") return new Response(vod)
    if (path === "/denied") return new Response("Forbidden", { status: 403 })
    if (path === "/live") return new Response("#EXTM3U\n#EXTINF:6,\nsegment\n")
    return new Response("Missing", { status: 404 })
  } })
  try {
    const harness = `import Foundation
${validator}
let complete = MovieLandHLSPlaylist(${JSON.stringify(vod)})
assert(complete.finishedDuration == 3201.5)
assert(MovieLandHLSPlaylist(${JSON.stringify("#EXTM3U\n#EXTINF:6,\nsegment\n")}).finishedDuration == nil)
assert(MovieLandHLSPlaylist("<html>denied</html>").finishedDuration == nil)
assert(MovieLandHLSPlaylist(${JSON.stringify("#EXTM3U\n#EXTINF:6,\n#EXT-X-ENDLIST")}).finishedDuration == nil)
Task {
    do {
        let duration = try await MovieLandHLSPlaylist.validateVOD(url: URL(string: "${server.url}redirect")!, userAgent: "Fixture browser", referer: "https://fixture.example/")
        assert(duration == 3201.5)
        do { _ = try await MovieLandHLSPlaylist.validateVOD(url: URL(string: "${server.url}denied")!, userAgent: nil, referer: nil); assertionFailure("Expected HTTP 403") }
        catch { assert((error as NSError).domain == "MovieLandHLSHTTP" && (error as NSError).code == 403) }
        do { _ = try await MovieLandHLSPlaylist.validateVOD(url: URL(string: "${server.url}live")!, userAgent: nil, referer: nil); assertionFailure("Expected incomplete-playlist rejection") }
        catch { assert((error as NSError).domain == "MovieLandHLSPlaylist") }
        exit(0)
    } catch { print(error); exit(1) }
}
dispatchMain()
`
    const proc = Bun.spawn(["swift", "-"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    proc.stdin.write(harness)
    proc.stdin.end()
    const [code, out, err] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    expect(out + err).toBe("")
    expect(code).toBe(0)
  } finally { server.stop(true) }
}, 60_000)
