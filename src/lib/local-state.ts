import { App as CapacitorApp } from "@capacitor/app"
import { useCallback, useEffect, useState } from "react"
import { subscribeProviderDownloads } from "./download-service"
import type { MediaType } from "./types"
import { isNativeDownloadAvailable, listNativeDownloads, subscribeNativeDownloadProgress, type NativeDownloadProgress } from "./native-download"

const LIST_KEY = "movieland:list"
const PROGRESS_KEY = "movieland:progress"
const DOWNLOADS_KEY = "movieland:downloads"

export type SavedTitle = { tmdbId: number; mediaType: MediaType }

export type DownloadStatus = "queued" | "waiting" | "downloading" | "paused" | "completed" | "failed" | "opened" | "resolving" | "processing" | "cancelled" | "ready"

export type DownloadItem = {
  id: string
  tmdbId: number
  mediaType: MediaType
  title: string
  seasonNumber?: number
  episodeNumber?: number
  episodeName?: string
  server: string
  url: string
  fileName?: string
  engine?: "native" | "server" | "browser"
  remoteId?: string
  fileUrl?: string
  progressPercent?: number
  durationSeconds?: number
  kind?: "file" | "hls"
  fractionCompleted?: number
  sourceType?: "embed" | "direct"
  status: DownloadStatus
  createdAt: number
  updatedAt: number
  bytesDownloaded: number
  totalBytes: number
  speedBytesPerSecond: number
  localPath?: string
  error?: string
}

function normalizeSavedTitles(value: SavedTitle[] | number[]): SavedTitle[] {
  return value.map((item) => typeof item === "number" ? { tmdbId: item, mediaType: "movie" } : item)
}

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback
  try { return JSON.parse(window.localStorage.getItem(key) ?? "null") ?? fallback } catch { return fallback }
}

// Storage can be full or blocked (private mode, disabled site data). Never let that break the UI.
function write(key: string, value: unknown) {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* Persistence is best effort. */ }
}

export function useMyList() {
  const [entries, setEntries] = useState<SavedTitle[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    setEntries(normalizeSavedTitles(read<SavedTitle[] | number[]>(LIST_KEY, [])))
    setLoaded(true)
  }, [])
  useEffect(() => { if (loaded) write(LIST_KEY, entries) }, [entries, loaded])
  const toggle = useCallback((tmdbId: number, mediaType: MediaType) => setEntries((current) => current.some((item) => item.tmdbId === tmdbId && item.mediaType === mediaType) ? current.filter((item) => !(item.tmdbId === tmdbId && item.mediaType === mediaType)) : [...current, { tmdbId, mediaType }]), [])
  return { entries, loaded, list: entries.map((item) => item.tmdbId), toggle, has: (tmdbId: number, mediaType: MediaType) => entries.some((item) => item.tmdbId === tmdbId && item.mediaType === mediaType) }
}

const WATCHED_KEY = "movieland:watched"
const MAX_SERIES = 200
const MAX_SEEN = 600

type WatchedRecord = { last: string; seen: string[] }
export const episodeKey = (seasonNumber: number, episodeNumber: number) => `${seasonNumber}:${episodeNumber}`

/** Episodes opened per series, plus the most recent one, kept on this device. */
export function useWatched(tmdbId: number) {
  const [record, setRecord] = useState<WatchedRecord | null>(null)
  useEffect(() => { setRecord(read<Record<string, WatchedRecord>>(WATCHED_KEY, {})[String(tmdbId)] ?? null) }, [tmdbId])
  const mark = useCallback((seasonNumber: number, episodeNumber: number) => {
    const all = read<Record<string, WatchedRecord>>(WATCHED_KEY, {})
    const key = episodeKey(seasonNumber, episodeNumber)
    const current = all[String(tmdbId)] ?? { last: key, seen: [] }
    const next: WatchedRecord = { last: key, seen: current.seen.includes(key) ? current.seen : [...current.seen, key].slice(-MAX_SEEN) }
    // Re-insert so the most recently watched series sorts last, then trim the oldest.
    delete all[String(tmdbId)]
    all[String(tmdbId)] = next
    for (const stale of Object.keys(all).slice(0, Math.max(0, Object.keys(all).length - MAX_SERIES))) delete all[stale]
    write(WATCHED_KEY, all)
    setRecord(next)
  }, [tmdbId])
  // Edits that do not change which episode was opened last: used by the episode details sheet.
  const edit = useCallback((change: (seen: Set<string>) => void) => {
    const all = read<Record<string, WatchedRecord>>(WATCHED_KEY, {})
    const current = all[String(tmdbId)] ?? { last: "", seen: [] }
    const seen = new Set(current.seen)
    change(seen)
    const next: WatchedRecord = { last: current.last, seen: [...seen].slice(-MAX_SEEN) }
    all[String(tmdbId)] = next
    write(WATCHED_KEY, all)
    setRecord(next)
  }, [tmdbId])
  const unmark = useCallback((seasonNumber: number, episodeNumber: number) => edit((seen) => { seen.delete(episodeKey(seasonNumber, episodeNumber)) }), [edit])
  const markSeen = useCallback((seasonNumber: number, episodeNumber: number) => edit((seen) => { seen.add(episodeKey(seasonNumber, episodeNumber)) }), [edit])
  const markUpTo = useCallback((seasonNumber: number, episodeNumber: number) => edit((seen) => { for (let n = 1; n <= episodeNumber; n++) seen.add(episodeKey(seasonNumber, n)) }), [edit])
  const seen = new Set(record?.seen ?? [])
  const [season, episode] = (record?.last ?? "").split(":").map(Number)
  const last = record && Number.isInteger(season) && Number.isInteger(episode) ? { seasonNumber: season, episodeNumber: episode } : null
  return { seen, last, mark, markSeen, unmark, markUpTo }
}

export type WatchedController = ReturnType<typeof useWatched>

export type ContinueEntry = { id: number; seasonNumber: number; episodeNumber: number }

/**
 * Series and anime opened on this device, most recent first. Anime ids are stored negated (see anime.ts), so a
 * negative id is an anime. Read after mount so server and client markup match.
 */
export function useContinueWatching(limit = 10) {
  const [entries, setEntries] = useState<ContinueEntry[]>([])
  useEffect(() => {
    const all = read<Record<string, WatchedRecord>>(WATCHED_KEY, {})
    const next: ContinueEntry[] = []
    for (const [id, record] of Object.entries(all).reverse()) {
      const [seasonNumber, episodeNumber] = record.last.split(":").map(Number)
      if (Number.isInteger(seasonNumber) && Number.isInteger(episodeNumber) && Number(id) !== 0) next.push({ id: Number(id), seasonNumber, episodeNumber })
      if (next.length >= limit) break
    }
    setEntries(next)
  }, [limit])
  return entries
}

export function useProgress(tmdbId: number, episodeNumber?: number) {
  const key = `${tmdbId}:${episodeNumber ?? 0}`
  const [progress, setProgress] = useState<number>(() => read<Record<string, number>>(PROGRESS_KEY, {})[key] ?? 0)
  const save = useCallback((value: number) => {
    setProgress(value)
    const all = read<Record<string, number>>(PROGRESS_KEY, {})
    all[key] = value
    write(PROGRESS_KEY, all)
  }, [key])
  return { progress, save }
}

function makeDownloadId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `download-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeDownload(item: Partial<DownloadItem> & Pick<DownloadItem, "id" | "tmdbId" | "mediaType" | "title" | "server" | "url" | "createdAt">): DownloadItem {
  return {
    ...item,
    engine: item.engine ?? (isNativeDownloadAvailable && item.sourceType === "direct" ? "native" : undefined),
    status: item.engine === "server" ? "failed" : item.status ?? "queued",
    ...(item.engine === "server" ? { fileUrl: undefined, error: "This local worker download is no longer available. Request the file again from the player." } : {}),
    updatedAt: item.updatedAt ?? item.createdAt,
    bytesDownloaded: item.bytesDownloaded ?? 0,
    totalBytes: item.totalBytes ?? 0,
    speedBytesPerSecond: item.speedBytesPerSecond ?? 0,
  }
}

function applyNativeProgress(item: DownloadItem, update: NativeDownloadProgress): DownloadItem {
  if (item.id !== update.id) return item
  return normalizeDownload({
    ...item,
    status: update.status === "finished" ? "completed" : update.status,
    kind: update.kind ?? item.kind,
    fractionCompleted: update.fractionCompleted,
    bytesDownloaded: update.bytesDownloaded,
    totalBytes: update.totalBytes,
    speedBytesPerSecond: update.speedBytesPerSecond,
    localPath: update.localPath ?? item.localPath,
    error: update.error,
    updatedAt: Date.now(),
  })
}

export function useDownloads() {
  const [items, setItems] = useState<DownloadItem[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    setItems(read<DownloadItem[]>(DOWNLOADS_KEY, []).map((item) => normalizeDownload(item)))
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (loaded) write(DOWNLOADS_KEY, items)
  }, [items, loaded])

  useEffect(() => {
    let active = true
    let unsubscribe: () => void = () => undefined
    subscribeNativeDownloadProgress((update) => {
      if (!active) return
      setItems((current) => current.map((item) => applyNativeProgress(item, update)))
    }).then((cleanup) => {
      if (!active) cleanup()
      else unsubscribe = cleanup
    })
    const refresh = () => { void listNativeDownloads().then((updates) => {
      if (!active || !updates.length) return
      const byId = new Map(updates.map((update) => [update.id, update]))
      setItems((current) => current.map((item) => {
        const update = byId.get(item.id)
        return update ? applyNativeProgress(item, update) : item
      }))
    }) }
    refresh()
    const visibility = () => { if (document.visibilityState === "visible") refresh() }
    document.addEventListener("visibilitychange", visibility)
    const appListener = CapacitorApp.addListener("appStateChange", ({ isActive }) => { if (isActive) refresh() })

    return () => {
      active = false
      document.removeEventListener("visibilitychange", visibility)
      void appListener.then((listener) => listener.remove())
      unsubscribe()
    }
  }, [])

  const [syncError, setSyncError] = useState("")
  useEffect(() => {
    if (!loaded) return
    return subscribeProviderDownloads(remote => {
      setSyncError("")
      setItems(current => {
        const nativeRemoteIds = new Set(current.filter(item => item.engine === "native").map(item => item.remoteId))
        const synced = remote.filter(row => !nativeRemoteIds.has(row.id)).map(row => normalizeDownload({
          id: `convex-${row.id}`, remoteId: row.id, engine: "browser", server: "VidLove",
          tmdbId: row.tmdbId, mediaType: row.mediaType, title: row.title,
          seasonNumber: row.seasonNumber, episodeNumber: row.episodeNumber,
          fileName: row.fileName, url: "", sourceType: "direct", status: row.status,
          createdAt: row.createdAt, updatedAt: row.updatedAt,
        }))
        return [...synced, ...current.filter(item => item.engine !== "browser")]
      })
    }, error => setSyncError(error.message))
  }, [loaded])

  const addDownload = useCallback((input: Omit<DownloadItem, "id" | "status" | "createdAt" | "updatedAt" | "bytesDownloaded" | "totalBytes" | "speedBytesPerSecond">) => {
    const now = Date.now()
    const item = normalizeDownload({ ...input, id: makeDownloadId(), status: input.sourceType === "direct" ? "queued" : "waiting", createdAt: now, updatedAt: now, bytesDownloaded: 0, totalBytes: 0, speedBytesPerSecond: 0 })
    setItems((current) => [item, ...current])
    return item
  }, [])

  const updateDownload = useCallback((id: string, patch: Partial<DownloadItem>) => {
    setItems((current) => current.map((item) => item.id === id ? normalizeDownload({ ...item, ...patch, updatedAt: Date.now() }) : item))
  }, [])

  const markOpened = useCallback((id: string) => updateDownload(id, { status: "opened" }), [updateDownload])

  const removeDownload = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])

  const clearDownloads = useCallback(() => setItems([]), [])

  return { items, syncError, addDownload, updateDownload, markOpened, removeDownload, clearDownloads }
}
