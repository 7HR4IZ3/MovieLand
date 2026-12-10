import { expect, test } from "bun:test"

const source = await Bun.file(new URL("../ios/App/App/MovieLandViewController.swift", import.meta.url)).text()
const start = source.indexOf("struct MovieLandNavigationPolicy {")
if (start < 0) throw new Error("Native navigation policy is missing")
const policy = source.slice(start, source.indexOf("\n}\n", start) + 3)

test("native policy lets embedded players redirect without allowing app-window escapes", () => {
  const harness = `import Foundation
${policy}
let policy = MovieLandNavigationPolicy(appScheme: "capacitor", appHost: "localhost")
let cases: [(String, Bool?, Bool)] = [
  ("capacitor://localhost/watch/movie/550", true, true),
  ("https://vidapi.xyz/embed/movie/550", false, true),
  // Observed live redirect from the configured VidAPI endpoint.
  ("https://vidapi.site/embed/movie/550", false, true),
  ("https://stream.vidapi.site/xps?tmdb=550", false, true),
  ("https://nested-player.example/embed/550", false, true),
  ("https://external.example/", true, false),
  ("https://vidapi.xyz/embed/movie/550", true, false),
  ("https://external.example/", nil, false),
  ("javascript:alert(1)", false, false),
  ("about:blank", false, true)
]
var failures = 0
for (raw, mainFrame, expected) in cases {
  let actual = policy.allows(URL(string: raw), isMainFrame: mainFrame)
  if actual != expected { print("FAIL: \\(raw) mainFrame=\\(String(describing: mainFrame)) expected=\\(expected) actual=\\(actual)"); failures += 1 }
}
exit(failures == 0 ? 0 : 1)
`
  const result = Bun.spawnSync(["swift", "-"], { stdin: Buffer.from(harness), timeout: 60_000 })
  expect(result.stdout.toString() + result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
}, 65_000)
