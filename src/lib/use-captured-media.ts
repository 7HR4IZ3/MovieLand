import { movieDownloadCandidates } from "./download-candidates"
import { useEffect, useState } from "react"
import { beginMediaCapture, capturedMediaSources, isNativeDownloadAvailable, type CapturedMediaSource } from "./native-download"

/** UI observation ends on navigation; the native engine owns started transfers. */
export function useCapturedMedia(embedUrl?: string, expectedSeconds?: number) {
  const [capture, setCapture] = useState<{ page?: string; sources: CapturedMediaSource[]; error?: string; playerError?: string; ready?: boolean }>({ sources: [] })
  const [selected, selectSource] = useState("")
  const sources = movieDownloadCandidates(capture.page === embedUrl ? capture.sources : [], expectedSeconds)
  useEffect(() => {
    if (!isNativeDownloadAvailable || !embedUrl) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async (session: string) => {
      try {
        const detected = await capturedMediaSources(embedUrl, session)
        if (active) setCapture({ page: embedUrl, sources: detected.items, playerError: detected.playerError, ready: true })
      } catch {
        if (active) setCapture({ page: embedUrl, sources: [], ready: true, error: "Stream detection is unavailable in this build." })
      }
      if (active) timer = setTimeout(() => { void refresh(session) }, 1500)
    }
    // Install the capture script before mounting the provider iframe.
    void beginMediaCapture(embedUrl).then(({ session }) => {
      if (!active) return
      setCapture({ page: embedUrl, sources: [], ready: true })
      void refresh(session)
    }).catch(() => {
      if (active) setCapture({ page: embedUrl, sources: [], ready: true, error: "Stream detection is unavailable in this build." })
    })
    return () => { active = false; clearTimeout(timer) }
  }, [embedUrl])
  return { playerError: capture.page === embedUrl ? capture.playerError : undefined, captureReady: capture.page === embedUrl && Boolean(capture.ready), sources, source: sources.find((candidate) => candidate.url === selected), selectSource, captureError: capture.page === embedUrl ? capture.error : undefined }
}
