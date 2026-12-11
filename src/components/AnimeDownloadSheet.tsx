import { useEffect, useRef, useState } from "react"
import { Capacitor } from "@capacitor/core"
import { CheckIcon, CopyIcon, DownloadSimpleIcon, FileVideoIcon, GlobeIcon, SubtitlesIcon, XIcon } from "@phosphor-icons/react"
import { Spinner } from "./states"
import { Button, buttonVariants } from "./ui/button"
import { getAnimeDownloads, type AnimeMode, type AnimeTitle, type DownloadLink } from "../lib/anime"
import { getFlowStreams, type FlowStream } from "../lib/aniflow"
import { hlsVariants, probeVariant, saveHlsAsMp4, type HlsProgress } from "../lib/hls-download"
import { parseSubtitles, type Cue } from "../lib/subtitles"

type Quality = { height?: number; label: string; candidates: Array<{ server: string; url: string }> }
type Job = { key: string; label: string; progress: HlsProgress | null; error?: string; done?: boolean }

const canConvert = !Capacitor.isNativePlatform()
const safeName = (value: string) => value.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim()
const mb = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`

/** MP4 qualities across servers: each quality lists every server that has it, so a failing one falls back to the next. */
async function findQualities(streams: FlowStream[], signal: AbortSignal): Promise<Quality[]> {
  const byHeight = new Map<string, Quality>()
  const results = await Promise.all(streams.filter((stream) => stream.hls).map((stream) => hlsVariants(stream.url, signal).then((variants) => ({ stream, variants })).catch(() => ({ stream, variants: [] }))))
  for (const { stream, variants } of results) for (const variant of variants) {
    const key = String(variant.height ?? "source")
    const quality = byHeight.get(key) ?? { height: variant.height, label: variant.height ? `${variant.height}p` : "Original", candidates: [] }
    quality.candidates.push({ server: stream.server, url: variant.url })
    byHeight.set(key, quality)
  }
  // Only servers whose first segment actually arrives are kept.
  const qualities = [...byHeight.values()]
  await Promise.all(qualities.map(async (quality) => {
    const alive = await Promise.all(quality.candidates.map((candidate) => probeVariant(candidate.url, signal)))
    quality.candidates = quality.candidates.filter((_, i) => alive[i])
  }))
  return qualities.filter((quality) => quality.candidates.length).sort((a, b) => (b.height ?? 0) - (a.height ?? 0)).slice(0, 4)
}

function toSrt(cues: Cue[]) {
  const stamp = (ms: number) => `${String(Math.floor(ms / 3_600_000)).padStart(2, "0")}:${String(Math.floor(ms / 60_000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`
  return cues.map((cue, i) => `${i + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n`).join("\n")
}

/**
 * Downloads for one anime episode, as files people can open anywhere: the stream is saved as MP4 by the browser
 * (repackaged, not re-encoded), subtitles as .srt, and Miruro's own files when the backend can reach it.
 * MovieLand keeps nothing: the browser saves the file like any other download.
 */
export function AnimeDownloadSheet({ anime, episode, mode, onClose }: { anime: Pick<AnimeTitle, "id" | "title" | "native">; episode: number; mode: AnimeMode; onClose: () => void }) {
  const [qualities, setQualities] = useState<Quality[] | null>(null)
  const [subtitles, setSubtitles] = useState<FlowStream["subtitles"]>([])
  const [links, setLinks] = useState<DownloadLink[]>([])
  const [job, setJob] = useState<Job | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const jobAbort = useRef<AbortController | null>(null)
  const baseName = safeName(`${anime.title} - E${String(episode).padStart(2, "0")} [${mode === "dub" ? "DUB" : "SUB"}]`)

  useEffect(() => {
    const abort = new AbortController()
    setQualities(null); setSubtitles([]); setLinks([])
    getAnimeDownloads(anime, episode, mode).then((found) => { if (!abort.signal.aborted) setLinks(found) }).catch(() => undefined)
    getFlowStreams(anime.id, episode, mode, abort.signal)
      .then(async ({ streams }) => {
        const seen = new Set<string>()
        setSubtitles(streams.flatMap((stream) => stream.subtitles).filter((track) => !seen.has(track.label) && seen.add(track.label)).slice(0, 6))
        return canConvert ? findQualities(streams, abort.signal) : []
      })
      .then((found) => { if (!abort.signal.aborted) setQualities(found) })
      .catch(() => { if (!abort.signal.aborted) setQualities([]) })
    return () => abort.abort()
  }, [anime, episode, mode, attempt])

  // Closing the sheet stops a conversion in progress (the partial file is discarded).
  useEffect(() => () => jobAbort.current?.abort(), [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow }
  }, [onClose])

  async function saveMp4(quality: Quality) {
    const abort = new AbortController()
    jobAbort.current = abort
    const key = quality.label
    setJob({ key, label: `MP4 · ${quality.label}`, progress: null })
    let lastError = ""
    for (const candidate of quality.candidates) {
      try {
        await saveHlsAsMp4(candidate.url, `${baseName} ${quality.label}.mp4`, (progress) => setJob((current) => current && current.key === key ? { ...current, progress } : current), abort.signal)
        setJob((current) => current && current.key === key ? { ...current, done: true } : current)
        return
      } catch (error) {
        if (abort.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) { setJob(null); return }
        lastError = error instanceof Error ? error.message : "Download failed"
      }
    }
    setJob((current) => current && current.key === key ? { ...current, error: lastError || "Download failed" } : current)
  }

  async function saveSubtitle(track: FlowStream["subtitles"][number]) {
    try {
      const response = await fetch(track.url)
      const cues = parseSubtitles(await response.text())
      if (!cues.length) throw new Error("empty")
      const url = URL.createObjectURL(new Blob([toSrt(cues)], { type: "application/x-subrip" }))
      const link = document.createElement("a")
      link.href = url; link.download = `${baseName}.${safeName(track.label).toLowerCase().replace(/\s+/g, "-")}.srt`
      document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch { /* The track may be gone; nothing else to do. */ }
  }

  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); setCopied(url); window.setTimeout(() => setCopied((current) => (current === url ? null : current)), 1500) } catch { /* Clipboard can be blocked. */ }
  }

  const running = Boolean(job && !job.done && !job.error)
  const percent = job?.progress ? Math.round((job.progress.done / job.progress.total) * 100) : 0

  return <div className="sheet-backdrop" onClick={() => { if (!running) onClose() }}>
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`Download episode ${episode}`} onClick={(event) => event.stopPropagation()}>
      <Button className="sheet-close" variant="soft" size="icon" aria-label="Close" onClick={onClose}><XIcon /></Button>
      <div className="sheet-body dl-sheet">
        <p className="sheet-kicker">{anime.title} · E{episode} · {mode === "dub" ? "Dub" : "Sub"}</p>
        <h3>Download</h3>

        {job && <div className="dl-job" role="status">
          <div className="dl-job-head">
            <strong>{job.label}</strong>
            <span>{job.error ? "Failed" : job.done ? "Saved" : job.progress ? `${percent}% · ${mb(job.progress.bytes)}` : "Starting…"}</span>
          </div>
          <div className="dl-bar"><span style={{ width: `${job.done ? 100 : percent}%` }} /></div>
          {job.error ? <p className="muted-note">{job.error}. Try another quality.</p>
            : job.done ? <p className="muted-note">Check your downloads folder.</p>
            : <div className="dl-job-foot"><small>Keep this open until it finishes.</small><Button variant="ghost" onClick={() => jobAbort.current?.abort()}>Cancel</Button></div>}
        </div>}

        {canConvert && <section className="dl-section" aria-label="Video">
          {qualities === null ? <div className="dl-sheet-state"><Spinner label="Finding qualities" /></div>
            : qualities.length === 0 ? <div className="dl-sheet-state"><p className="muted-note">No downloadable video for this episode right now.</p><Button variant="soft" onClick={() => setAttempt((value) => value + 1)}>Try again</Button></div>
            : <ul className="dl-links">{qualities.map((quality) => <li className="dl-link" key={quality.label}>
              <span className="dl-link-icon" aria-hidden="true"><FileVideoIcon size={20} /></span>
              <span className="dl-link-copy"><strong>MP4 · {quality.label}</strong><small>Plays anywhere</small></span>
              <Button variant="solid" size="icon" aria-label={`Download MP4 ${quality.label}`} title="Download" disabled={running} onClick={() => void saveMp4(quality)}><DownloadSimpleIcon /></Button>
            </li>)}</ul>}
        </section>}
        {!canConvert && <p className="muted-note">Saving MP4 files works in the browser version of MovieLand.</p>}

        {subtitles.length > 0 && <section className="dl-section" aria-label="Subtitles">
          <ul className="dl-links">{subtitles.map((track) => <li className="dl-link" key={track.url}>
            <span className="dl-link-icon" aria-hidden="true"><SubtitlesIcon size={20} /></span>
            <span className="dl-link-copy"><strong>{track.label}</strong><small>Subtitles · .srt</small></span>
            <Button variant="soft" size="icon" aria-label={`Download ${track.label} subtitles`} title="Download" onClick={() => void saveSubtitle(track)}><DownloadSimpleIcon /></Button>
          </li>)}</ul>
        </section>}

        {links.length > 0 && <section className="dl-section" aria-label="Other sources">
          <ul className="dl-links">{links.map((link) => <li className="dl-link" key={link.url}>
            <span className="dl-link-icon" aria-hidden="true">{link.kind === "file" ? <FileVideoIcon size={20} /> : <GlobeIcon size={20} />}</span>
            <span className="dl-link-copy"><strong>{link.label}</strong><small>{link.kind === "file" ? "MP4 file" : "Provider download page"}{link.size ? ` · ${link.size}` : ""}</small></span>
            <Button variant="ghost" size="icon" aria-label={`Copy ${link.label} link`} title="Copy link" onClick={() => copy(link.url)}>{copied === link.url ? <CheckIcon /> : <CopyIcon />}</Button>
            <a className={buttonVariants({ variant: "soft", size: "icon" })} href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={`Open ${link.label}`} title="Open"><DownloadSimpleIcon /></a>
          </li>)}</ul>
        </section>}
      </div>
    </div>
  </div>
}
