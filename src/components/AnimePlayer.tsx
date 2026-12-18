import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react"
import {
  ArrowClockwiseIcon, ArrowCounterClockwiseIcon, ArrowLeftIcon, CornersInIcon, CornersOutIcon, FastForwardIcon, GearSixIcon, PauseIcon,
  PictureInPictureIcon, PlayIcon, SkipBackIcon, SkipForwardIcon, SpeakerHighIcon, SpeakerLowIcon, SpeakerXIcon, SubtitlesIcon, SubtitlesSlashIcon, XIcon,
} from "@phosphor-icons/react"
import { Spinner } from "./states"
import { SeekBar } from "./player/SeekBar"
import { Settings, type SettingsPage, type SettingsToggle } from "./player/Settings"
import { remoteKey } from "../lib/tv-navigation"
import { callConvexAction, isConvexConfigured } from "../lib/convex"
import { getFlowStreams } from "../lib/aniflow"
import {
  activeCues, activeSkip, bufferedFractions, clamp, dragSeekDelta, formatClock, resumePosition, seekTarget, shouldSaveProgress, skipLabel, tapZone, upNextFrom,
  type SkipTime,
} from "../lib/anime-player-logic"
import { miruroShowIds as showIds, type AnimeMode, type AnimeTitle } from "../lib/anime"
import { useProgress } from "../lib/local-state"
import { usePlayerPrefs, type PlayerPrefs } from "../lib/player-prefs"
import { parseSubtitles, type Cue } from "../lib/subtitles"
import { cn } from "../lib/utils"

type SubtitleTrack = { language: string; label: string; url: string; default: boolean }
type Stream = { provider: string; server: string; url: string; hls: boolean; subtitles: SubtitleTrack[]; skipTimes: SkipTime[] }
type SourcesResult = { showId?: string; hasDub: boolean; media: { mode: AnimeMode; hardSub: boolean; streams: Stream[] } | null; reason?: string }
type Level = { index: number; height: number; bitrate: number }
type HlsLike = { currentLevel: number; destroy: () => void }

export type NextEpisode = { number: number; title?: string; image?: string }

type Props = {
  anime: AnimeTitle
  episode: number
  episodeTitle?: string
  mode: AnimeMode
  progressId: number
  /** Called when the stream cannot be played at all, so the page can offer the embedded backup player. */
  onUnavailable: (reason: string) => void
  next?: NextEpisode
  onNext?: () => void
  onPrev?: () => void
  onModeChange?: (mode: AnimeMode) => void
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
const OFFSETS = [-2, -1, -0.5, -0.25, 0, 0.25, 0.5, 1, 2]
const SIZES: Array<[PlayerPrefs["subtitleSize"], string]> = [["s", "Small"], ["m", "Medium"], ["l", "Large"], ["xl", "Extra large"]]
const HIDE_AFTER = 2800
const COUNTDOWN = 6

const SERVER_KEY = "movieland:player-servers"
type ServerScore = Record<string, number>
const readScores = (): ServerScore => { try { return JSON.parse(localStorage.getItem(SERVER_KEY) ?? "{}") } catch { return {} } }
/** Servers that worked recently go first, ones that failed go last. */
function rememberServer(name: string, worked: boolean) {
  if (!name) return
  const scores = readScores()
  scores[name] = clamp((scores[name] ?? 0) + (worked ? 1 : -2), -6, 6)
  try { localStorage.setItem(SERVER_KEY, JSON.stringify(scores)) } catch { /* private mode */ }
}
function rankServers<T extends { server: string }>(streams: T[]) {
  const scores = readScores()
  return streams.map((item, order) => ({ item, order })).sort((a, b) => (scores[b.item.server] ?? 0) - (scores[a.item.server] ?? 0) || a.order - b.order).map(({ item }) => item)
}

const speedLabel = (speed: number) => speed === 1 ? "Normal" : `${speed}×`
const offsetLabel = (offset: number) => offset === 0 ? "In sync" : `${offset > 0 ? "+" : "−"}${Math.abs(offset)}s`
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

function pickSubtitle(tracks: SubtitleTrack[], mode: AnimeMode, language: string) {
  if (language === "off" || !tracks.length) return -1
  const lang = (track: SubtitleTrack) => track.language.toLowerCase().startsWith(language.toLowerCase()) || track.label.toLowerCase().startsWith(language === "en" ? "english" : language.toLowerCase())
  // A dub only needs the signs track (or nothing); a sub wants full dialogue, never "Signs & Songs".
  if (mode === "dub") return tracks.findIndex((track) => lang(track) && /sign/i.test(track.label))
  const full = tracks.findIndex((track) => lang(track) && /full/i.test(track.label))
  if (full >= 0) return full
  const plain = tracks.findIndex((track) => lang(track) && !/sign|song/i.test(track.label))
  if (plain >= 0) return plain
  return tracks.findIndex((track) => track.default)
}

/**
 * The anime player: direct HLS through hls.js with quality, speed, servers, soft subtitles drawn by the app (size,
 * background and timing), skip intro/outro, up-next with autoplay, resume, picture-in-picture, fullscreen,
 * keyboard shortcuts and touch gestures (double-tap seek, hold for 2×, swipe to scrub).
 */
export function AnimePlayer({ anime, episode, episodeTitle, mode, progressId, onUnavailable, next, onNext, onPrev, onModeChange }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const hls = useRef<HlsLike | null>(null)
  const [prefs, setPref] = usePlayerPrefs()
  const { progress, save } = useProgress(progressId, episode)

  const [streams, setStreams] = useState<Stream[] | null>(null)
  const [index, setIndex] = useState(0)
  const [hasDub, setHasDub] = useState(false)
  const [levels, setLevels] = useState<Level[]>([])
  const [level, setLevel] = useState(-1)
  const [autoHeight, setAutoHeight] = useState<number>()

  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [ended, setEnded] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState<Array<[number, number]>>([])
  const [scrub, setScrub] = useState<number | null>(null)

  const [subtitle, setSubtitle] = useState(-1)
  const [cues, setCues] = useState<Cue[]>([])
  const [offset, setOffset] = useState(0)

  const [visible, setVisible] = useState(true)
  const [settings, setSettings] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [pip, setPip] = useState(false)
  const [remaining, setRemaining] = useState(false)
  const [flash, setFlash] = useState<{ icon: ReactNode; text?: string; key: number } | null>(null)
  const [ripple, setRipple] = useState<{ side: "back" | "forward"; amount: number; key: number } | null>(null)
  const [boost, setBoost] = useState(false)
  const [resumed, setResumed] = useState<number | null>(null)
  const [dismissed, setDismissed] = useState(false)

  const lastSaved = useRef(0)
  const resumeAt = useRef<number | null>(null)
  const firstAttach = useRef(true)
  const hideTimer = useRef(0)
  const flashTimer = useRef(0)
  const rippleTimer = useRef(0)
  const tapTimer = useRef(0)
  const longTimer = useRef(0)
  const lastTap = useRef({ zone: "", at: 0 })
  const gesture = useRef<{ x: number; y: number; type: string; drag: boolean; long: boolean; base: number } | null>(null)
  const skipped = useRef(new Set<string>())
  const onUnavailableRef = useRef(onUnavailable)
  onUnavailableRef.current = onUnavailable

  const stream = streams?.[index]
  const skips = stream?.skipTimes ?? []
  const tracks = stream?.subtitles ?? []
  const shownTime = scrub ?? time
  const keepVisible = !playing || settings || scrub !== null || ended
  const shown = visible || keepVisible
  const canPip = typeof document !== "undefined" && "pictureInPictureEnabled" in document && document.pictureInPictureEnabled

  // ---- Sources ----------------------------------------------------------------------------------------------------
  useEffect(() => {
    let live = true
    setStreams(null); setIndex(0); setBuffering(true); setTime(0); setDuration(0); setEnded(false); setDismissed(false)
    firstAttach.current = true
    const titles = [anime.title, anime.native].filter((value): value is string => Boolean(value))
    const abort = new AbortController()
    // Miruro (through the backend) first; when it is refused or has nothing, the browser asks the second source directly.
    const viaBackend = isConvexConfigured
      ? callConvexAction<SourcesResult>("anime:sources", { anilistId: anime.id, titles: [...new Set(titles)], episode, mode, showId: showIds.get(anime.id) })
        .then((result) => {
          if (result.showId) showIds.set(anime.id, result.showId)
          return { streams: result.media?.streams ?? [], hasDub: result.hasDub, reason: result.reason }
        })
        .catch(() => ({ streams: [] as Stream[], hasDub: false, reason: "error" as string | undefined }))
      : Promise.resolve({ streams: [] as Stream[], hasDub: false, reason: "not-configured" as string | undefined })
    // Ask both at once; the backend's answer wins when it has streams.
    const viaFlow = getFlowStreams(anime.id, episode, mode, abort.signal).catch(() => ({ streams: [], hasDub: false }))
    viaBackend.then(async (first) => {
      if (first.streams.length) return first
      const second = await viaFlow
      if (!second.streams.length) throw new Error(first.reason ?? "no-source")
      return { streams: second.streams as Stream[], hasDub: second.hasDub }
    }).then((found) => { if (live) { setStreams(rankServers(found.streams)); setHasDub(found.hasDub) } })
      .catch((error: Error) => { if (live) onUnavailableRef.current(error.message || "error") })
    return () => { live = false; abort.abort() }
  }, [anime.id, anime.title, anime.native, episode, mode])

  // ---- Attach the chosen stream; a fatal error moves to the next server --------------------------------------------
  useEffect(() => {
    const element = video.current
    if (!element || !stream) return
    let destroyed = false
    let recovered = false
    let cleanup = () => {}
    const fail = () => {
      if (destroyed) return
      destroyed = true
      window.clearTimeout(watchdog)
      rememberServer(stream.server, false)
      if (streams && index + 1 < streams.length) {
        resumeAt.current = element.currentTime || null
        showFlash(<ArrowClockwiseIcon weight="bold" />, "Trying another server")
        setIndex(index + 1)
      } else { setBuffering(false); onUnavailableRef.current("playback") }
    }
    const saved = resumePosition(progress, 0)
    const start = resumeAt.current ?? saved
    if (firstAttach.current && resumeAt.current === null && saved > 0) setResumed(saved)
    firstAttach.current = false
    resumeAt.current = null
    setBuffering(true); setLevels([]); setLevel(-1); setAutoHeight(undefined)
    // A server that never produces a playable frame is treated as failed.
    const watchdog = window.setTimeout(() => { if (element.readyState < 3) fail() }, 15_000)
    const started = () => { window.clearTimeout(watchdog); rememberServer(stream.server, true) }
    element.addEventListener("canplay", started, { once: true })
    void import("hls.js").then(({ default: Hls }) => {
      if (destroyed) return
      if (Hls.isSupported() && stream.hls) {
        // Fail fast on a dead server so the next one gets a turn, instead of hls.js's two-minute default.
        const policy = (ttfb: number, load: number) => ({ default: { maxTimeToFirstByteMs: ttfb, maxLoadTimeMs: load, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 2000 } } })
        const instance = new Hls({
          startPosition: start > 0 ? start : -1, enableWorker: true, capLevelToPlayerSize: false,
          fragLoadPolicy: policy(8000, 25_000), playlistLoadPolicy: policy(8000, 15_000), manifestLoadPolicy: policy(8000, 15_000),
        })
        instance.on(Hls.Events.MANIFEST_PARSED, () => {
          setLevels(instance.levels.map((item, i) => ({ index: i, height: item.height, bitrate: item.bitrate })).filter((item) => item.height > 0).sort((a, b) => b.height - a.height))
        })
        instance.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => setAutoHeight(instance.levels[data.level]?.height))
        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return
          // Network errors are fatal only after hls.js has retried; recover a media error once, then move on.
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; instance.recoverMediaError() }
          else fail()
        })
        instance.loadSource(stream.url)
        instance.attachMedia(element)
        hls.current = instance
        cleanup = () => { instance.destroy(); hls.current = null }
      } else {
        // Safari plays HLS natively; plain files work everywhere.
        element.src = stream.url
        const seekStart = () => { if (start > 0) element.currentTime = start }
        element.addEventListener("loadedmetadata", seekStart, { once: true })
        element.onerror = fail
        cleanup = () => { element.removeEventListener("loadedmetadata", seekStart); element.onerror = null; element.removeAttribute("src"); element.load() }
      }
      element.playbackRate = prefs.speed
      void element.play().catch(() => setPlaying(false))
    })
    return () => { destroyed = true; window.clearTimeout(watchdog); element.removeEventListener("canplay", started); cleanup() }
    // Progress and speed are read once per stream; they must not restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream])

  // ---- Element state from preferences -----------------------------------------------------------------------------
  useEffect(() => {
    const element = video.current
    if (!element) return
    element.volume = prefs.volume
    element.muted = prefs.muted
  }, [prefs.volume, prefs.muted, stream])
  useEffect(() => { if (video.current && !boost) video.current.playbackRate = prefs.speed }, [prefs.speed, boost, stream])

  // ---- Subtitles: chosen by preference, fetched and drawn by the app ----------------------------------------------
  useEffect(() => { setSubtitle(stream ? pickSubtitle(stream.subtitles, mode, prefs.subtitleLanguage) : -1) }, [stream, mode]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true
    setCues([])
    const chosen = tracks[subtitle]
    if (!chosen) return
    fetch(chosen.url).then((response) => response.ok ? response.text() : Promise.reject(new Error("subtitle")))
      .then((text) => { if (live) setCues(parseSubtitles(text)) })
      .catch(() => { if (live) showFlash(<SubtitlesSlashIcon weight="bold" />, "Subtitles unavailable") })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream, subtitle])
  const lines = useMemo(() => activeCues(cues, time, offset), [cues, time, offset])

  // ---- Fullscreen and picture-in-picture --------------------------------------------------------------------------
  useEffect(() => {
    const update = () => {
      const on = document.fullscreenElement === root.current
      setFullscreen(on)
      if (!on) (screen.orientation as ScreenOrientation & { unlock?: () => void } | undefined)?.unlock?.()
    }
    document.addEventListener("fullscreenchange", update)
    return () => document.removeEventListener("fullscreenchange", update)
  }, [])
  useEffect(() => {
    const element = video.current
    if (!element) return
    const enter = () => setPip(true), leave = () => setPip(false)
    element.addEventListener("enterpictureinpicture", enter)
    element.addEventListener("leavepictureinpicture", leave)
    return () => { element.removeEventListener("enterpictureinpicture", enter); element.removeEventListener("leavepictureinpicture", leave) }
  }, [])

  // ---- Controls auto-hide -----------------------------------------------------------------------------------------
  const wake = useCallback(() => {
    setVisible(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setVisible(false), HIDE_AFTER)
  }, [])
  useEffect(() => () => { for (const timer of [hideTimer, flashTimer, rippleTimer, tapTimer, longTimer]) window.clearTimeout(timer.current) }, [])
  useEffect(() => { if (!resumed) return; const timer = window.setTimeout(() => setResumed(null), 7000); return () => window.clearTimeout(timer) }, [resumed])

  // ---- Actions ----------------------------------------------------------------------------------------------------
  function showFlash(icon: ReactNode, text?: string) {
    window.clearTimeout(flashTimer.current)
    setFlash({ icon, text, key: Date.now() })
    flashTimer.current = window.setTimeout(() => setFlash(null), 800)
  }
  const toggle = () => {
    const element = video.current
    if (!element || !stream) return
    if (ended) { element.currentTime = 0; setEnded(false) }
    if (element.paused) void element.play().catch(() => undefined)
    else element.pause()
  }
  const seekTo = (target: number) => {
    const element = video.current
    if (!element) return
    element.currentTime = clamp(target, 0, element.duration || duration || 0)
    setTime(element.currentTime)
    if (ended && target < (element.duration || 0)) setEnded(false)
  }
  const seekBy = (delta: number) => { const element = video.current; if (element) seekTo(seekTarget(element.currentTime, delta, element.duration || 0)) }
  const doubleSeek = (side: "back" | "forward") => {
    seekBy(side === "back" ? -10 : 10)
    window.clearTimeout(rippleTimer.current)
    setRipple((current) => ({ side, amount: current && current.side === side ? current.amount + 10 : 10, key: Date.now() }))
    rippleTimer.current = window.setTimeout(() => setRipple(null), 700)
  }
  const setVolume = (volume: number) => {
    const value = clamp(Math.round(volume * 100) / 100, 0, 1)
    setPref({ volume: value, muted: value === 0 })
    return value
  }
  const toggleMute = () => {
    if (prefs.muted || prefs.volume === 0) setPref({ muted: false, volume: prefs.volume || 0.5 })
    else setPref({ muted: true })
  }
  const toggleSubtitles = () => {
    if (subtitle >= 0) { setSubtitle(-1); setPref({ subtitleLanguage: "off" }); showFlash(<SubtitlesSlashIcon weight="bold" />); return }
    const choice = pickSubtitle(tracks, "sub", prefs.subtitleLanguage === "off" ? "en" : prefs.subtitleLanguage)
    const pick = choice >= 0 ? choice : 0
    if (!tracks[pick]) return
    setSubtitle(pick); setPref({ subtitleLanguage: tracks[pick].language || "en" })
    showFlash(<SubtitlesIcon weight="bold" />, tracks[pick].label)
  }
  const toggleFullscreen = () => {
    const element = root.current
    const media = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => undefined); return }
    if (element?.requestFullscreen) {
      void element.requestFullscreen({ navigationUI: "hide" }).then(() => {
        (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> } | undefined)?.lock?.("landscape").catch(() => undefined)
      }).catch(() => undefined)
    } else media?.webkitEnterFullscreen?.() // iPhone: only the video element can go fullscreen.
  }
  const togglePip = () => {
    const element = video.current
    if (!element) return
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined)
    else void element.requestPictureInPicture().catch(() => undefined)
  }
  const changeServer = (next: number) => {
    resumeAt.current = video.current?.currentTime || null
    setIndex(next)
  }
  const changeLevel = (next: number) => {
    setLevel(next)
    if (hls.current) hls.current.currentLevel = next
  }
  const goNext = () => { if (onNext) { save(0); onNext() } }

  // ---- Keyboard ---------------------------------------------------------------------------------------------------
  const keys = useRef<(event: KeyboardEvent) => void>(() => {})
  keys.current = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
    const target = event.target as HTMLElement | null
    const inside = Boolean(target && root.current?.contains(target))
    // A focused button elsewhere on the page keeps Space and Enter.
    if ((event.key === " " || event.key === "Enter") && target?.closest("button, a, [role=slider]") && !(inside && target === root.current)) return
    const element = video.current
    if (!element) return
    const key = remoteKey(event)
    let handled = true
    switch (key) {
      case " ": case "k": case "K": case "MediaPlayPause": toggle(); showFlash(element.paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />); break
      // OK on a TV remote, when the player itself (not one of its buttons) has focus.
      case "Enter": if (target === root.current) { toggle(); showFlash(element.paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />) } else handled = false; break
      case "MediaPlay": if (element.paused) { toggle(); showFlash(<PlayIcon weight="fill" />) } break
      case "MediaPause": case "MediaStop": if (!element.paused) { toggle(); showFlash(<PauseIcon weight="fill" />) } break
      case "MediaFastForward": doubleSeek("forward"); break
      case "MediaRewind": doubleSeek("back"); break
      case "MediaTrackNext": if (onNext) goNext(); else handled = false; break
      case "MediaTrackPrevious": if (onPrev) onPrev(); else handled = false; break
      case "ArrowLeft": seekBy(-5); showFlash(<ArrowCounterClockwiseIcon weight="bold" />, "5s"); break
      case "ArrowRight": seekBy(5); showFlash(<ArrowClockwiseIcon weight="bold" />, "5s"); break
      case "j": case "J": doubleSeek("back"); break
      case "l": case "L": doubleSeek("forward"); break
      case "ArrowUp": { const v = setVolume((prefs.muted ? 0 : prefs.volume) + 0.05); showFlash(<SpeakerHighIcon weight="fill" />, `${Math.round(v * 100)}%`); break }
      case "ArrowDown": { const v = setVolume((prefs.muted ? 0 : prefs.volume) - 0.05); showFlash(v ? <SpeakerLowIcon weight="fill" /> : <SpeakerXIcon weight="fill" />, `${Math.round(v * 100)}%`); break }
      case "m": case "M": toggleMute(); showFlash(prefs.muted ? <SpeakerHighIcon weight="fill" /> : <SpeakerXIcon weight="fill" />); break
      case "f": case "F": toggleFullscreen(); break
      case "c": case "C": toggleSubtitles(); break
      case "i": case "I": if (canPip) togglePip(); break
      case "s": case "S": { const skip = activeSkip(skips, element.currentTime); if (skip) seekTo(skip.end); else handled = false; break }
      case "N": if (onNext) goNext(); else handled = false; break
      case "P": if (onPrev) onPrev(); else handled = false; break
      case ">": case "<": {
        const at = SPEEDS.indexOf(prefs.speed)
        const speed = SPEEDS[clamp((at < 0 ? 3 : at) + (key === ">" ? 1 : -1), 0, SPEEDS.length - 1)]
        setPref({ speed }); showFlash(<FastForwardIcon weight="fill" />, speedLabel(speed)); break
      }
      case "Home": seekTo(0); break
      case "End": seekTo((element.duration || 0) - 1); break
      case "Escape": if (settings) setSettings(false); else handled = false; break
      default:
        if (/^[0-9]$/.test(key) && element.duration > 0) seekTo((Number(key) / 10) * element.duration)
        else handled = false
    }
    if (handled) { event.preventDefault(); wake() }
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener("keydown", listener)
    return () => window.removeEventListener("keydown", listener)
  }, [])

  // ---- Media Session (lock screen, headphones, keyboards' media keys) ---------------------------------------------
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return
    const session = navigator.mediaSession
    session.metadata = new MediaMetadata({ title: episodeTitle ? `E${episode} · ${episodeTitle}` : `Episode ${episode}`, artist: anime.title, artwork: anime.poster ? [{ src: anime.poster, sizes: "460x650" }] : [] })
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => { try { session.setActionHandler(action, handler) } catch { /* unsupported */ } }
    set("play", () => void video.current?.play())
    set("pause", () => video.current?.pause())
    set("seekbackward", () => seekBy(-10))
    set("seekforward", () => seekBy(10))
    set("seekto", (details) => { if (details.seekTime !== undefined) seekTo(details.seekTime) })
    set("nexttrack", onNext ? () => goNext() : null)
    set("previoustrack", onPrev ?? null)
    return () => { for (const action of ["play", "pause", "seekbackward", "seekforward", "seekto", "nexttrack", "previoustrack"] as MediaSessionAction[]) set(action, null) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anime.title, anime.poster, episode, episodeTitle, onNext, onPrev])

  // ---- Skip intro/outro and up next -------------------------------------------------------------------------------
  const skip = stream ? activeSkip(skips, time) : undefined
  useEffect(() => {
    if (!skip || !prefs.autoSkip || !playing) return
    const key = `${skip.kind}:${skip.start}`
    if (skipped.current.has(key)) return
    skipped.current.add(key)
    seekTo(skip.end)
    showFlash(<SkipForwardIcon weight="fill" />, skipLabel(skip.kind).replace("Skip", "Skipped"))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip, prefs.autoSkip, playing])
  const upNextAt = upNextFrom(skips, duration)
  const showUpNext = Boolean(next && onNext && !dismissed && duration > 0 && (ended || time >= upNextAt))
  const counting = showUpNext && ended && prefs.autoplay
  useEffect(() => {
    if (!counting) return
    const timer = window.setTimeout(goNext, COUNTDOWN * 1000)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counting])

  // ---- Gestures on the video surface ------------------------------------------------------------------------------
  function onDown(event: PointerEvent<HTMLDivElement>) {
    if (settings) { setSettings(false); return }
    if (event.button !== 0 && event.pointerType === "mouse") return
    gesture.current = { x: event.clientX, y: event.clientY, type: event.pointerType, drag: false, long: false, base: video.current?.currentTime ?? 0 }
    window.clearTimeout(longTimer.current)
    longTimer.current = window.setTimeout(() => {
      const g = gesture.current, element = video.current
      if (!g || g.drag || !element || element.paused) return
      g.long = true
      element.playbackRate = 2
      setBoost(true)
    }, 450)
  }
  function onMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse") wake()
    const g = gesture.current
    if (!g) return
    const dx = event.clientX - g.x, dy = event.clientY - g.y
    if (!g.drag && !g.long && g.type !== "mouse" && Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.5 && duration > 0) {
      g.drag = true
      window.clearTimeout(longTimer.current)
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (g.drag) setScrub(clamp(g.base + dragSeekDelta(dx, event.currentTarget.clientWidth, duration), 0, duration))
  }
  function onUp(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    window.clearTimeout(longTimer.current)
    const g = gesture.current
    gesture.current = null
    if (!g) return
    if (g.long) { if (video.current) video.current.playbackRate = prefs.speed; setBoost(false); return }
    if (g.drag) { if (!cancelled && scrub !== null) seekTo(scrub); setScrub(null); wake(); return }
    if (cancelled) return
    if (g.type === "mouse") { toggle(); showFlash(video.current?.paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />); return }
    const rect = event.currentTarget.getBoundingClientRect()
    const zone = tapZone(event.clientX - rect.left, rect.width)
    const now = Date.now()
    if (zone !== "center" && stream && ((ripple && ripple.side === zone) || (lastTap.current.zone === zone && now - lastTap.current.at < 300))) {
      window.clearTimeout(tapTimer.current)
      lastTap.current = { zone, at: now }
      doubleSeek(zone)
      return
    }
    lastTap.current = { zone, at: now }
    window.clearTimeout(tapTimer.current)
    // Wait briefly on the sides so a second tap can turn into a seek instead.
    tapTimer.current = window.setTimeout(() => {
      if (visible && !keepVisible) { window.clearTimeout(hideTimer.current); setVisible(false) } else wake()
    }, zone === "center" ? 0 : 260)
  }

  const volumeIcon = prefs.muted || prefs.volume === 0 ? <SpeakerXIcon weight="fill" /> : prefs.volume < 0.5 ? <SpeakerLowIcon weight="fill" /> : <SpeakerHighIcon weight="fill" />

  // ---- Settings ---------------------------------------------------------------------------------------------------
  const pages: SettingsPage[] = [
    {
      id: "quality", label: "Quality", summary: level < 0 ? `Auto${autoHeight ? ` · ${autoHeight}p` : ""}` : `${levels.find((item) => item.index === level)?.height ?? ""}p`,
      options: levels.length > 1 ? [
        { key: "auto", label: "Auto", detail: level < 0 && autoHeight ? `${autoHeight}p` : undefined, selected: level < 0, onSelect: () => changeLevel(-1) },
        ...levels.map((item) => ({ key: String(item.index), label: `${item.height}p`, detail: item.height >= 720 ? "HD" : undefined, selected: level === item.index, onSelect: () => changeLevel(item.index) })),
      ] : [],
    },
    { id: "speed", label: "Speed", summary: speedLabel(prefs.speed), options: SPEEDS.map((speed) => ({ key: String(speed), label: speedLabel(speed), selected: prefs.speed === speed, onSelect: () => setPref({ speed }) })) },
    {
      id: "subtitles", label: "Subtitles", summary: tracks[subtitle]?.label ?? "Off",
      options: tracks.length ? [
        { key: "off", label: "Off", selected: subtitle < 0, onSelect: () => { setSubtitle(-1); setPref({ subtitleLanguage: "off" }) } },
        ...tracks.map((track, i) => ({ key: `${i}${track.url}`, label: track.label, selected: subtitle === i, onSelect: () => { setSubtitle(i); setPref({ subtitleLanguage: track.language || "en" }) } })),
      ] : [],
    },
    ...(tracks.length ? [
      { id: "size", label: "Subtitle size", summary: SIZES.find(([key]) => key === prefs.subtitleSize)?.[1] ?? "Medium", options: SIZES.map(([key, label]) => ({ key, label, selected: prefs.subtitleSize === key, onSelect: () => setPref({ subtitleSize: key }) })) },
      { id: "timing", label: "Subtitle timing", summary: offsetLabel(offset), options: OFFSETS.map((value) => ({ key: String(value), label: offsetLabel(value), selected: offset === value, onSelect: () => setOffset(value) })) },
    ] : []),
    ...(onModeChange ? [{
      id: "audio", label: "Audio", summary: mode === "dub" ? "English" : "Japanese",
      options: [
        { key: "sub", label: "Japanese", detail: "Subtitled", selected: mode === "sub", onSelect: () => { if (mode !== "sub") onModeChange("sub") } },
        { key: "dub", label: "English", detail: hasDub || mode === "dub" ? "Dubbed" : "Not available", disabled: !hasDub && mode !== "dub", selected: mode === "dub", onSelect: () => { if (mode !== "dub") onModeChange("dub") } },
      ],
    }] : []),
    {
      id: "server", label: "Server", summary: stream?.server || stream?.provider || "",
      options: (streams ?? []).map((item, i) => ({ key: `${i}${item.url}`, label: item.server || item.provider, detail: item.provider === "aniflow" ? undefined : item.provider, selected: index === i, onSelect: () => changeServer(i) })),
    },
  ]
  const toggles: SettingsToggle[] = [
    ...(onNext ? [{ id: "autoplay", label: "Autoplay next episode", on: prefs.autoplay, onChange: (on: boolean) => setPref({ autoplay: on }) }] : []),
    { id: "autoskip", label: "Skip intro and outro", on: prefs.autoSkip, onChange: (on) => setPref({ autoSkip: on }) },
    ...(tracks.length ? [{ id: "subbg", label: "Subtitle background", on: prefs.subtitleBackground, onChange: (on: boolean) => setPref({ subtitleBackground: on }) }] : []),
  ]

  // ---- Render -----------------------------------------------------------------------------------------------------
  const loading = !stream || (buffering && !ended)
  // data-tv-*: on a TV remote the player is one stop; Left/Right seek, OK plays, Down enters the controls, Back leaves them.
  return <div ref={root} className="vp" tabIndex={-1} data-shown={shown} data-playing={playing} data-fullscreen={fullscreen || undefined}
    data-tv-container="" data-tv-autofocus="" data-tv-keys="horizontal" data-tv-down=".vp-center-main, .vp-bar button" onFocus={wake}
    onPointerLeave={(event) => { if (event.pointerType === "mouse" && playing && !settings) { window.clearTimeout(hideTimer.current); setVisible(false) } }}>
    <video ref={video} playsInline preload="auto" aria-label={`${anime.title} episode ${episode}`}
      onPlay={() => { setPlaying(true); setEnded(false); wake() }}
      onPause={() => { setPlaying(false); if (video.current) save(video.current.currentTime) }}
      onWaiting={() => setBuffering(true)} onPlaying={() => setBuffering(false)} onCanPlay={() => setBuffering(false)} onSeeked={() => setBuffering(false)}
      onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
      onDurationChange={(event) => setDuration(event.currentTarget.duration || 0)}
      onProgress={(event) => {
        const ranges = event.currentTarget.buffered, list: Array<[number, number]> = []
        for (let i = 0; i < ranges.length; i++) list.push([ranges.start(i), ranges.end(i)])
        setBuffered(bufferedFractions(list, event.currentTarget.duration))
      }}
      onTimeUpdate={(event) => {
        const position = event.currentTarget.currentTime
        setTime(position)
        if (shouldSaveProgress(lastSaved.current, position)) { lastSaved.current = position; save(position) }
      }}
      onEnded={() => { save(0); setEnded(true); setPlaying(false) }} />

    {lines.length > 0 && <div className={cn("vp-subs", `vp-subs-${prefs.subtitleSize}`, prefs.subtitleBackground && "vp-subs-bg")} aria-live="off">
      {lines.map((cue, i) => <p key={`${cue.start}-${i}`}><span>{cue.text}</span></p>)}
    </div>}

    <div className="vp-surface" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={(event) => onUp(event)} onPointerCancel={(event) => onUp(event, true)}
      onDoubleClick={(event) => { if (gesture.current === null && (event.nativeEvent as globalThis.PointerEvent).pointerType !== "touch") toggleFullscreen() }}
      onContextMenu={(event) => { if (boost) event.preventDefault() }} />

    {ripple && <div key={ripple.key} className={cn("vp-ripple", `vp-ripple-${ripple.side}`)} aria-hidden="true">
      <span>{ripple.side === "back" ? <ArrowCounterClockwiseIcon weight="bold" /> : <ArrowClockwiseIcon weight="bold" />}{ripple.amount}s</span>
    </div>}
    {flash && <div key={flash.key} className="vp-flash" aria-live="polite"><span>{flash.icon}{flash.text && <b>{flash.text}</b>}</span></div>}
    {boost && <div className="vp-pill vp-boost" aria-live="polite"><FastForwardIcon weight="fill" />2×</div>}
    {scrub !== null && <div className="vp-scrub" aria-hidden="true"><b>{formatClock(scrub)}</b><span>{formatClock(duration)}</span></div>}

    {fullscreen && <div className="vp-top vp-fade">
      <button type="button" className="vp-icon" aria-label="Exit fullscreen" onClick={toggleFullscreen}><ArrowLeftIcon weight="bold" /></button>
      <div className="vp-title"><strong>{anime.title}</strong><span>E{episode}{episodeTitle ? ` · ${episodeTitle}` : ""}</span></div>
    </div>}

    <div className="vp-center vp-fade">
      {onPrev && <button type="button" className="vp-icon vp-center-side" aria-label="Previous episode" onClick={onPrev}><SkipBackIcon weight="fill" /></button>}
      <button type="button" className="vp-icon vp-center-seek" aria-label="Back 10 seconds" onClick={() => doubleSeek("back")} disabled={!stream}><ArrowCounterClockwiseIcon weight="bold" /><small>10</small></button>
      {loading
        ? <span className="vp-center-main vp-loading"><Spinner label="Loading" /></span>
        : <button type="button" className="vp-icon vp-center-main" aria-label={ended ? "Replay" : playing ? "Pause" : "Play"} onClick={() => { toggle(); wake() }}>
          {ended ? <ArrowCounterClockwiseIcon weight="bold" /> : playing ? <PauseIcon weight="fill" /> : <PlayIcon weight="fill" />}
        </button>}
      <button type="button" className="vp-icon vp-center-seek" aria-label="Forward 10 seconds" onClick={() => doubleSeek("forward")} disabled={!stream}><ArrowClockwiseIcon weight="bold" /><small>10</small></button>
      {onNext && <button type="button" className="vp-icon vp-center-side" aria-label="Next episode" onClick={goNext}><SkipForwardIcon weight="fill" /></button>}
    </div>
    {loading && !shown && <div className="vp-spinner"><Spinner label="Loading" /></div>}

    {resumed !== null && <div className="vp-pill vp-resume">
      <span>Resumed at {formatClock(resumed)}</span>
      <button type="button" onClick={() => { seekTo(0); setResumed(null) }}>Start over</button>
    </div>}

    {skip && !prefs.autoSkip && !(skip.kind === "outro" && showUpNext) && <button type="button" className="vp-skip" onClick={() => seekTo(skip.end)}>
      {skipLabel(skip.kind)}<SkipForwardIcon weight="fill" />
    </button>}

    {showUpNext && next && <div className={cn("vp-next", counting && "counting")} style={{ ["--countdown" as string]: `${COUNTDOWN}s` }}>
      <button type="button" className="vp-next-main" onClick={goNext} aria-label={`Play episode ${next.number}${next.title ? `, ${next.title}` : ""}`}>
        <span className="vp-next-art">{next.image ? <img src={next.image} alt="" /> : null}<span className="vp-next-play"><PlayIcon weight="fill" /></span></span>
        <span className="vp-next-copy"><small>{counting ? "Up next" : "Next"} · E{next.number}</small><strong>{next.title || `Episode ${next.number}`}</strong></span>
      </button>
      <button type="button" className="vp-icon vp-next-close" aria-label="Dismiss" onClick={() => setDismissed(true)}><XIcon weight="bold" /></button>
    </div>}

    <div className="vp-bottom vp-fade" onPointerMove={wake}>
      <SeekBar time={shownTime} duration={duration} buffered={buffered} skips={skips} onScrub={setScrub} onSeek={(value) => { seekTo(value); wake() }} />
      <div className="vp-bar">
        <button type="button" className="vp-icon" aria-label={playing ? "Pause" : "Play"} onClick={toggle} disabled={!stream}>{playing ? <PauseIcon weight="fill" /> : <PlayIcon weight="fill" />}</button>
        {onNext && <button type="button" className="vp-icon vp-hide-narrow" aria-label="Next episode" onClick={goNext}><SkipForwardIcon weight="fill" /></button>}
        <div className="vp-volume">
          <button type="button" className="vp-icon" aria-label={prefs.muted ? "Unmute" : "Mute"} onClick={toggleMute}>{volumeIcon}</button>
          <input type="range" min={0} max={1} step={0.01} aria-label="Volume" value={prefs.muted ? 0 : prefs.volume}
            style={{ ["--fill" as string]: `${(prefs.muted ? 0 : prefs.volume) * 100}%` }}
            onKeyDown={(event) => event.stopPropagation()} onChange={(event) => setVolume(Number(event.target.value))} />
        </div>
        <button type="button" className="vp-time" onClick={() => setRemaining((value) => !value)} aria-label="Toggle remaining time">
          {remaining && duration > 0 ? `−${formatClock(duration - shownTime)}` : formatClock(shownTime)}<span> / {formatClock(duration)}</span>
        </button>
        <span className="vp-spacer" />
        {tracks.length > 0 && <button type="button" className={cn("vp-icon", subtitle >= 0 && "on")} aria-label={subtitle >= 0 ? "Subtitles off" : "Subtitles on"} aria-pressed={subtitle >= 0} onClick={toggleSubtitles}>
          {subtitle >= 0 ? <SubtitlesIcon weight="fill" /> : <SubtitlesSlashIcon />}
        </button>}
        <button type="button" className={cn("vp-icon vp-gear", settings && "on")} aria-label="Settings" aria-expanded={settings} onClick={() => setSettings((open) => !open)}><GearSixIcon weight="fill" /></button>
        {canPip && <button type="button" className={cn("vp-icon vp-hide-narrow", pip && "on")} aria-label="Picture in picture" onClick={togglePip}><PictureInPictureIcon weight="fill" /></button>}
        <button type="button" className="vp-icon" aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>{fullscreen ? <CornersInIcon weight="bold" /> : <CornersOutIcon weight="bold" />}</button>
      </div>
    </div>

    {settings && <Settings pages={pages} toggles={toggles} onClose={() => setSettings(false)} />}
  </div>
}
