import { useEffect, useState } from "react"
import { CheckIcon, CopyIcon, DownloadSimpleIcon, FileVideoIcon, GlobeIcon, XIcon } from "@phosphor-icons/react"
import { Spinner } from "./states"
import { Button, buttonVariants } from "./ui/button"
import { getAnimeDownloads, type AnimeMode, type AnimeTitle, type DownloadLink } from "../lib/anime"

const REASONS: Record<string, string> = {
  "not-configured": "Downloads need the backend, which isn't connected.",
  "not-found": "This title isn't available from the download source.",
  "no-source": "No download links are available for this episode.",
  blocked: "The download source is busy right now. Try again later.",
}

/**
 * Download links for one anime episode. MovieLand saves nothing on the device: each link opens in the browser
 * (or a download manager), where the file or the provider's download page takes over.
 */
export function AnimeDownloadSheet({ anime, episode, mode, onClose }: { anime: Pick<AnimeTitle, "id" | "title" | "native">; episode: number; mode: AnimeMode; onClose: () => void }) {
  const [state, setState] = useState<{ links: DownloadLink[]; reason?: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setState(null)
    getAnimeDownloads(anime, episode, mode).then((result) => { if (live) setState(result) }).catch(() => { if (live) setState({ links: [], reason: "error" }) })
    return () => { live = false }
  }, [anime, episode, mode, attempt])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow }
  }, [onClose])

  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); setCopied(url); window.setTimeout(() => setCopied((current) => (current === url ? null : current)), 1500) } catch { /* Clipboard can be blocked; the link still opens. */ }
  }

  return <div className="sheet-backdrop" onClick={onClose}>
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`Download episode ${episode}`} onClick={(event) => event.stopPropagation()}>
      <Button className="sheet-close" variant="soft" size="icon" aria-label="Close" onClick={onClose}><XIcon /></Button>
      <div className="sheet-body dl-sheet">
        <p className="sheet-kicker">{anime.title} · E{episode} · {mode === "dub" ? "Dub" : "Sub"}</p>
        <h3>Download</h3>
        <p className="sheet-text">Links open in your browser. MovieLand doesn't save anything to this device.</p>
        {!state ? <div className="dl-sheet-state"><Spinner label="Finding download links" /></div>
          : state.links.length === 0 ? <div className="dl-sheet-state"><p className="muted-note">{REASONS[state.reason ?? ""] ?? "Couldn't load download links."}</p><Button variant="soft" onClick={() => setAttempt((value) => value + 1)}>Try again</Button></div>
          : <ul className="dl-links" aria-label="Download links">{state.links.map((link) => <li className="dl-link" key={link.url}>
            <span className="dl-link-icon" aria-hidden="true">{link.kind === "file" ? <FileVideoIcon size={20} /> : <GlobeIcon size={20} />}</span>
            <span className="dl-link-copy"><strong>{link.label}</strong><small>{link.kind === "file" ? "Direct video file" : "Opens the provider's download page"}{link.size ? ` · ${link.size}` : ""}</small></span>
            <Button variant="ghost" size="icon" aria-label={`Copy ${link.label} link`} title="Copy link" onClick={() => copy(link.url)}>{copied === link.url ? <CheckIcon /> : <CopyIcon />}</Button>
            <a className={buttonVariants({ variant: "solid", size: "icon" })} href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={`Open ${link.label}`} title="Open"><DownloadSimpleIcon /></a>
          </li>)}</ul>}
      </div>
    </div>
  </div>
}
