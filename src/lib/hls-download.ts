/**
 * Saves an HLS stream as one MP4 file, in the browser: the segments are fetched in order and repackaged (not
 * re-encoded) from MPEG-TS into fragmented MP4 with mux.js, so the result plays in any player. Nothing is kept by the
 * app; the file goes wherever the browser saves downloads (or where the person picks, when the browser can ask).
 */

export type HlsVariant = { url: string; height?: number; bandwidth?: number }
export type HlsProgress = { done: number; total: number; bytes: number }

const PARALLEL = 6

type Segment = { url: string; key?: { url: string; iv?: Uint8Array } }
type MediaPlaylist = { segments: Segment[]; init?: string }

const attr = (line: string, name: string) => new RegExp(`${name}=("([^"]*)"|[^,]*)`).exec(line)?.[2] ?? new RegExp(`${name}=([^,]*)`).exec(line)?.[1]

async function text(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Playlist error ${response.status}`)
  return response.text()
}

/** Variants of a master playlist that carry their own audio; a media playlist yields itself. */
export async function hlsVariants(url: string, signal?: AbortSignal): Promise<HlsVariant[]> {
  const body = await text(url, signal)
  if (!body.includes("#EXT-X-STREAM-INF")) return [{ url }]
  // A separate audio rendition can't be merged here; such streams are skipped.
  const separateAudio = body.split("\n").some((line) => line.startsWith("#EXT-X-MEDIA") && /TYPE=AUDIO/.test(line) && /URI=/.test(line))
  if (separateAudio) return []
  const lines = body.split(/\r?\n/)
  const variants: HlsVariant[] = []
  lines.forEach((line, i) => {
    if (!line.startsWith("#EXT-X-STREAM-INF")) return
    const next = lines.slice(i + 1).find((item) => item && !item.startsWith("#"))
    if (!next) return
    const resolution = attr(line, "RESOLUTION")
    variants.push({ url: new URL(next, url).toString(), height: resolution ? Number(resolution.split("x")[1]) : undefined, bandwidth: Number(attr(line, "BANDWIDTH")) || undefined })
  })
  return variants.sort((a, b) => (b.height ?? 0) - (a.height ?? 0))
}

export function parseMediaPlaylist(body: string, base: string): MediaPlaylist {
  const segments: Segment[] = []
  let key: Segment["key"]
  let init: string | undefined
  let sequence = Number(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(body)?.[1] ?? 0)
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("#EXT-X-KEY")) {
      const method = attr(line, "METHOD")
      if (method === "NONE") key = undefined
      else if (method === "AES-128") {
        const iv = attr(line, "IV")
        key = { url: new URL(attr(line, "URI") ?? "", base).toString(), iv: iv ? hexBytes(iv) : undefined }
      } else throw new Error("This stream is encrypted in a way that can't be saved")
    } else if (line.startsWith("#EXT-X-MAP")) {
      init = new URL(attr(line, "URI") ?? "", base).toString()
    } else if (line && !line.startsWith("#")) {
      segments.push({ url: new URL(line, base).toString(), key: key ? { url: key.url, iv: key.iv ?? sequenceIv(sequence) } : undefined })
      sequence++
    }
  }
  return { segments, init }
}

function hexBytes(hex: string) {
  const clean = hex.replace(/^0x/i, "").padStart(32, "0")
  return Uint8Array.from(clean.match(/../g)!.map((byte) => parseInt(byte, 16)))
}
function sequenceIv(sequence: number) {
  const iv = new Uint8Array(16)
  new DataView(iv.buffer).setUint32(12, sequence)
  return iv
}

/** Where the file goes: a file the person picked (streamed to disk), or memory, saved as a download at the end. */
type Sink = { write: (chunk: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> }

async function openSink(fileName: string): Promise<Sink> {
  const picker = (window as Window & { showSaveFilePicker?: (options: unknown) => Promise<{ createWritable: () => Promise<{ write: (data: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> }> }> }).showSaveFilePicker
  if (picker) {
    try {
      const handle = await picker({ suggestedName: fileName, types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }] })
      const writable = await handle.createWritable()
      return { write: (chunk) => writable.write(chunk), close: () => writable.close(), abort: () => writable.abort() }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error
      // Fall through to an in-memory download.
    }
  }
  const parts: BlobPart[] = []
  return {
    write: async (chunk) => { parts.push(chunk as Uint8Array<ArrayBuffer>) },
    close: async () => {
      const url = URL.createObjectURL(new Blob(parts, { type: "video/mp4" }))
      const link = document.createElement("a")
      link.href = url; link.download = fileName; link.rel = "noopener"
      document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
    abort: async () => { parts.length = 0 },
  }
}

/** `signal` plus a time limit, without AbortSignal.any (missing on older WebViews). */
function limited(signal: AbortSignal | undefined, ms: number) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  const stop = () => controller.abort()
  signal?.addEventListener("abort", stop, { once: true })
  return { signal: controller.signal, done: () => { clearTimeout(timer); signal?.removeEventListener("abort", stop) } }
}

async function fetchBytes(url: string, signal?: AbortSignal, attempts = 3, timeoutMs = 30_000): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    const limit = limited(signal, timeoutMs)
    try {
      const response = await fetch(url, { signal: limit.signal })
      if (!response.ok) throw new Error(`Segment error ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if (signal?.aborted || attempt >= attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt))
    } finally { limit.done() }
  }
}

/** Whether a media playlist's first segment arrives quickly; dead servers are dropped before offering a download. */
export async function probeVariant(url: string, signal?: AbortSignal) {
  try {
    const playlist = parseMediaPlaylist(await text(url, signal), url)
    const first = playlist.init ?? playlist.segments[0]?.url
    if (!first) return false
    await fetchBytes(first, signal, 1, 8000)
    return true
  } catch { return false }
}

const keys = new Map<string, Promise<CryptoKey>>()
async function decrypt(bytes: Uint8Array, key: NonNullable<Segment["key"]>, signal?: AbortSignal) {
  if (!keys.has(key.url)) keys.set(key.url, fetchBytes(key.url, signal).then((raw) => crypto.subtle.importKey("raw", raw as Uint8Array<ArrayBuffer>, "AES-CBC", false, ["decrypt"])))
  const cryptoKey = await keys.get(key.url)!
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: key.iv as Uint8Array<ArrayBuffer> }, cryptoKey, bytes as Uint8Array<ArrayBuffer>))
}

/** Downloads `playlistUrl` (a media playlist) to an MP4 named `fileName`. Up to 6 segments are fetched at once. */
export async function saveHlsAsMp4(playlistUrl: string, fileName: string, onProgress: (progress: HlsProgress) => void, signal?: AbortSignal) {
  const playlist = parseMediaPlaylist(await text(playlistUrl, signal), playlistUrl)
  if (!playlist.segments.length) throw new Error("This stream has no video segments")
  const { default: muxjs } = await import("mux.js")
  const sink = await openSink(fileName)
  let bytes = 0
  const write = async (chunk: Uint8Array) => { bytes += chunk.byteLength; await sink.write(chunk) }

  try {
    // fMP4 streams are already MP4: the init section plus the segments, in order.
    const transmuxer = playlist.init ? null : new muxjs.mp4.Transmuxer({ remux: true })
    let wroteInit = false
    let pending: Uint8Array[] = []
    transmuxer?.on("data", (segment: { initSegment: Uint8Array; data: Uint8Array }) => {
      if (!wroteInit) { pending.push(new Uint8Array(segment.initSegment)); wroteInit = true }
      pending.push(new Uint8Array(segment.data))
    })
    if (playlist.init) await write(await fetchBytes(playlist.init, signal))

    const total = playlist.segments.length
    const queue = new Map<number, Promise<Uint8Array>>()
    const load = (index: number) => {
      const segment = playlist.segments[index]
      queue.set(index, fetchBytes(segment.url, signal).then((raw) => segment.key ? decrypt(raw, segment.key, signal) : raw))
    }
    for (let i = 0; i < Math.min(PARALLEL, total); i++) load(i)
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError")
      const data = await queue.get(i)!
      queue.delete(i)
      if (i + PARALLEL < total) load(i + PARALLEL)
      if (transmuxer) {
        transmuxer.push(data)
        transmuxer.flush()
        for (const chunk of pending) await write(chunk)
        pending = []
      } else await write(data)
      onProgress({ done: i + 1, total, bytes })
    }
    if (transmuxer && !wroteInit) throw new Error("This stream couldn't be converted to MP4")
    await sink.close()
  } catch (error) {
    await sink.abort().catch(() => undefined)
    throw error
  }
}
