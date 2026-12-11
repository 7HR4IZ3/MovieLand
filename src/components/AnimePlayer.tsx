import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react"
import { ArrowsInIcon, ArrowsOutIcon, SubtitlesIcon, GaugeIcon, PauseIcon, PlayIcon, SkipForwardIcon } from "@phosphor-icons/react"
import { Spinner } from "./states"
import { Button } from "./ui/button"
import { callConvexAction, isConvexConfigured } from "../lib/convex"
import { getFlowStreams } from "../lib/aniflow"
import { activeSkip, formatClock, nextSpeed, resumePosition, seekTarget, shouldSaveProgress, skipLabel, tapZone } from "../lib/anime-player-logic"
import { miruroShowIds as showIds, type AnimeMode, type AnimeTitle } from "../lib/anime"
import { useProgress } from "../lib/local-state"
import { parseSubtitles, toWebVtt } from "../lib/subtitles"
import { cn } from "../lib/utils"

type SubtitleTrack = { language: string; label: string; url: string; default: boolean }
type Stream = { provider: string; server: string; url: string; hls: boolean; subtitles: SubtitleTrack[]; skipTimes: Array<{ kind: "intro" | "outro" | "recap" | "other"; start: number; end: number }> }
type SourcesResult = { showId?: string; hasDub: boolean; media: { mode: AnimeMode; hardSub: boolean; streams: Stream[] } | null; reason?: string }


type Props = {
  anime: AnimeTitle
  episode: number
  mode: AnimeMode
  progressId: number
  /** Called when the stream cannot be played at all, so the page can offer the embedded backup player. */
  onUnavailable: (reason: string) => void
  onEnded?: () => void
}

/**
 * Native-feeling player for direct HLS streams. Tap zones, skip intro/outro, soft subtitles, speed, resume and
 * server fallback follow animeland's player. The stream CDN accepts the browser's own Origin/Referer, so hls.js
 * plays it straight from the CDN.
 */
export function AnimePlayer({ anime, episode, mode, progressId, onUnavailable, onEnded }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [streams, setStreams] = useState<Stream[] | null>(null)
  const [index, setIndex] = useState(0)
  const [loading, setLoading] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [subtitle, setSubtitle] = useState(-1)
  const [menu, setMenu] = useState(false)
  const [controls, setControls] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const { progress, save } = useProgress(progressId, episode)
  const lastSaved = useRef(0)
  const hideTimer = useRef<number>(0)
  const lastTap = useRef<{ zone: string; at: number }>({ zone: "", at: 0 })
  const onUnavailableRef = useRef(onUnavailable)
  onUnavailableRef.current = onUnavailable
  const stream = streams?.[index]

  // Ask the backend for this episode's streams.
  useEffect(() => {
    let live = true
    setStreams(null); setIndex(0); setLoading(true); setSubtitle(-1); setTime(0); setDuration(0)
    const titles = [anime.title, anime.native].filter((value): value is string => Boolean(value))
    const abort = new AbortController()
    // Miruro (through the backend) first; when it is refused or has nothing, the browser asks the second source directly.
    const viaBackend = isConvexConfigured
      ? callConvexAction<SourcesResult>("anime:sources", { anilistId: anime.id, titles: [...new Set(titles)], episode, mode, showId: showIds.get(anime.id) })
        .then((result) => {
          if (result.showId) showIds.set(anime.id, result.showId)
          return { streams: result.media?.streams ?? [], reason: result.reason }
        })
        .catch(() => ({ streams: [] as Stream[], reason: "error" as string | undefined }))
      : Promise.resolve({ streams: [] as Stream[], reason: "not-configured" as string | undefined })
    viaBackend.then(async (first) => {
      if (first.streams.length) return first.streams
      const second = await getFlowStreams(anime.id, episode, mode, abort.signal).then((result) => result.streams as Stream[]).catch(() => [] as Stream[])
      if (!second.length) throw new Error(first.reason ?? "no-source")
      return second
    }).then((found) => { if (live) setStreams(found) })
      .catch((error: Error) => { if (live) onUnavailableRef.current(error.message || "error") })
    return () => { live = false; abort.abort() }
  }, [anime.id, anime.title, anime.native, episode, mode])

  // Attach the chosen stream; on a fatal error move to the next server.
  useEffect(() => {
    const element = video.current
    if (!element || !stream) return
    let destroyed = false
    let cleanup = () => {}
    const fail = () => {
      if (destroyed) return
      if (streams && index + 1 < streams.length) setIndex(index + 1)
      else { setLoading(false); onUnavailableRef.current("playback") }
    }
    setLoading(true)
    void import("hls.js").then(({ default: Hls }) => {
      if (destroyed) return
      const start = resumePosition(progress, 0)
      if (Hls.isSupported() && stream.hls) {
        const hls = new Hls({ startPosition: start > 0 ? start : -1, enableWorker: true })
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR) hls.startLoad()
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError()
          else fail()
        })
        hls.loadSource(stream.url)
        hls.attachMedia(element)
        cleanup = () => hls.destroy()
      } else {
        // Safari plays HLS natively; plain files work everywhere.
        element.src = stream.url
        if (start > 0) element.currentTime = start
        element.onerror = fail
        cleanup = () => { element.removeAttribute("src"); element.load() }
      }
      void element.play().catch(() => undefined)
    })
    return () => { destroyed = true; cleanup() }
    // Progress is read once per stream; it must not restart playback while playing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream])

  // Soft subtitles (ASS, SRT or WebVTT): fetched, converted to WebVTT and attached as a blob so no <track> CORS is needed.
  useEffect(() => {
    const element = video.current
    if (!element) return
    let live = true
    let url: string | undefined
    for (const old of Array.from(element.querySelectorAll("track"))) old.remove()
    const chosen = stream?.subtitles[subtitle]
    if (!chosen) return
    fetch(chosen.url).then((response) => response.ok ? response.text() : Promise.reject(new Error("subtitle"))).then((text) => {
      const cues = live ? parseSubtitles(text) : []
      if (!cues.length) return
      url = URL.createObjectURL(new Blob([toWebVtt(cues)], { type: "text/vtt" }))
      const track = document.createElement("track")
      track.kind = "subtitles"; track.label = chosen.label; track.src = url; track.default = true
      element.appendChild(track)
      track.track.mode = "showing"
    }).catch(() => undefined)
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [stream, subtitle])

  // English soft subtitles by default when the stream has them.
  useEffect(() => {
    if (!stream) return
    // Prefer a full-dialogue track over "Signs" tracks, then the provider's default, then any English one.
    const full = stream.subtitles.findIndex((item) => /^en/i.test(item.language) && /full/i.test(item.label))
    const preferred = stream.subtitles.findIndex((item) => item.default)
    const english = stream.subtitles.findIndex((item) => /^en/i.test(item.language) && !/sign/i.test(item.label))
    setSubtitle(full >= 0 ? full : preferred >= 0 ? preferred : english)
  }, [stream])

  useEffect(() => { if (video.current) video.current.playbackRate = speed }, [speed, stream])
  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener("fullscreenchange", update)
    return () => document.removeEventListener("fullscreenchange", update)
  }, [])

  const wake = useCallback(() => {
    setControls(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setControls(false), 3000)
  }, [])
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  const toggle = () => { const el = video.current; if (!el) return; if (el.paused) void el.play(); else el.pause() }
  const seekBy = (delta: number) => { const el = video.current; if (el) el.currentTime = seekTarget(el.currentTime, delta, el.duration || 0) }
  const showFlash = (text: string) => { setFlash(text); window.setTimeout(() => setFlash(null), 600) }

  function onSurface(event: PointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button, input, .anime-menu")) return
    setMenu(false)
    const rect = event.currentTarget.getBoundingClientRect()
    const zone = tapZone(event.clientX - rect.left, rect.width)
    const now = Date.now()
    if (zone !== "center" && lastTap.current.zone === zone && now - lastTap.current.at < 350) {
      seekBy(zone === "back" ? -10 : 10); showFlash(zone === "back" ? "−10s" : "+10s")
      lastTap.current = { zone: "", at: 0 }
    } else {
      lastTap.current = { zone, at: now }
      if (controls && zone === "center") toggle()
      wake()
    }
  }

  const skip = stream ? activeSkip(stream.skipTimes, time) : undefined
  const ready = Boolean(stream)

  return <div className="anime-player" ref={wrap} onPointerDown={onSurface} onPointerMove={wake} data-controls={controls || !playing}>
    <video ref={video} playsInline preload="auto" aria-label={`${anime.title} episode ${episode}`}
      onPlay={() => { setPlaying(true); wake() }} onPause={() => { setPlaying(false); setControls(true) }}
      onWaiting={() => setLoading(true)} onPlaying={() => setLoading(false)} onCanPlay={() => setLoading(false)}
      onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
      onTimeUpdate={(event) => {
        const position = event.currentTarget.currentTime
        setTime(position)
        if (shouldSaveProgress(lastSaved.current, position)) { lastSaved.current = position; save(position) }
      }}
      onEnded={() => { save(0); onEnded?.() }} />
    {(loading || !ready) && <div className="player-loading-overlay"><Spinner label="Loading player" /></div>}
    {flash && <div className="anime-flash" aria-live="polite">{flash}</div>}
    {skip && <Button className="anime-skip" variant="solid" onClick={() => { if (video.current) video.current.currentTime = skip.end }}>{skipLabel(skip.kind)}<SkipForwardIcon weight="fill" /></Button>}
    <div className="anime-controls">
      <input className="anime-seek" type="range" min={0} max={duration || 0} step={1} value={Math.min(time, duration || 0)} aria-label="Seek" onChange={(event) => { if (video.current) video.current.currentTime = Number(event.target.value) }} />
      <div className="anime-row">
        <Button variant="ghost" size="icon" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>{playing ? <PauseIcon weight="fill" /> : <PlayIcon weight="fill" />}</Button>
        <span className="anime-time">{formatClock(time)} / {formatClock(duration)}</span>
        <span className="anime-spacer" />
        <Button variant="ghost" size="icon" aria-label={`Speed ${speed}×`} title={`Speed ${speed}×`} onClick={() => setSpeed(nextSpeed(speed))}><GaugeIcon /></Button>
        <Button variant="ghost" size="icon" aria-label="Subtitles and servers" aria-expanded={menu} title="Subtitles and servers" onClick={() => setMenu((open) => !open)}><SubtitlesIcon /></Button>
        <Button variant="ghost" size="icon" aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void wrap.current?.requestFullscreen?.() }}>{fullscreen ? <ArrowsInIcon /> : <ArrowsOutIcon />}</Button>
      </div>
    </div>
    {menu && stream && <div className="anime-menu" role="menu">
      <p>Subtitles</p>
      <button type="button" role="menuitemradio" aria-checked={subtitle < 0} className={cn(subtitle < 0 && "on")} onClick={() => { setSubtitle(-1); setMenu(false) }}>Off</button>
      {stream.subtitles.map((item, i) => <button type="button" role="menuitemradio" aria-checked={subtitle === i} className={cn(subtitle === i && "on")} key={item.url} onClick={() => { setSubtitle(i); setMenu(false) }}>{item.label}</button>)}
      {streams && streams.length > 1 && <><p>Server</p>{streams.map((item, i) => <button type="button" role="menuitemradio" aria-checked={index === i} className={cn(index === i && "on")} key={item.url} onClick={() => { setIndex(i); setMenu(false) }}>{item.provider} · {item.server}</button>)}</>}
    </div>}
  </div>
}
