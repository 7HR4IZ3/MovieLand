import { expect, test } from "bun:test"
const source = await Bun.file(new URL("../ios/App/App/MovieLandViewController.swift", import.meta.url)).text()
const start = source.indexOf("struct MovieLandDownloadFailure {")
if (start < 0) throw new Error("Download diagnostics missing")
const formatter = source.slice(start, source.indexOf("\n}\n", start) + 3)

test("download failures identify stage and nested codes without exposing URL credentials", () => {
  const harness = `import Foundation
${formatter}
let underlying = NSError(domain: NSURLErrorDomain, code: -1102, userInfo: [NSURLErrorFailingURLErrorKey: URL(string: "https://cdn.example/movie?token=secret")!])
let error = NSError(domain: "AVFoundationErrorDomain", code: -11850, userInfo: [NSLocalizedDescriptionKey: "Access denied for https://cdn.example/movie?token=secret", NSUnderlyingErrorKey: underlying, "Cookie": "secret-cookie"])
let message = MovieLandDownloadFailure.describe(error, stage: "stream metadata")
assert(message.contains("stream metadata"))
assert(message.contains("AVFoundationErrorDomain:-11850"))
assert(message.contains("NSURLErrorDomain:-1102"))
assert(!message.contains("secret"))
assert(!message.contains("cdn.example"))
`
  const result = Bun.spawnSync(["swift", "-"], { stdin: Buffer.from(harness), timeout: 60_000 })
  expect(result.stdout.toString() + result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
}, 65_000)
