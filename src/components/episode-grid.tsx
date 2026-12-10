import { useContext, useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { CheckIcon, DotsThreeIcon, DownloadSimpleIcon, PlayIcon, StarIcon, XIcon } from "@phosphor-icons/react"
import { SafeImage } from "./media"
import { Button, buttonVariants } from "./ui/button"
import { EnhancedContext } from "../lib/app-context"
import { episodeKey, type WatchedController } from "../lib/local-state"
import { cn, formatRuntime } from "../lib/utils"

export type EpisodeCardData = {
  number: number
  title: string
  image?: string
  /** Minutes. */
  runtime?: number
  airDate?: string
  overview?: string
  rating?: number
  to: string
}

const PAGE_SIZE = 30

function airDateLabel(date?: string) {
  if (!date) return undefined
  const parsed = new Date(`${date}T12:00:00`)
  return Number.isNaN(parsed.getTime()) ? undefined : new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(parsed)
}

const hasAired = (date?: string) => !date || new Date(`${date}T00:00:00`).getTime() <= Date.now()

type Props = {
  /** Shown in the details sheet header, e.g. the series name. */
  heading: string
  episodes: EpisodeCardData[]
  seasonNumber: number
  watched: WatchedController
  /** "grid" is the details page; "list" is the narrow side panel next to the player. */
  layout: "grid" | "list"
  /** The episode that is playing (watch page). */
  current?: number
  /** When set, the details sheet offers a Download action. */
  onDownload?: (item: EpisodeCardData) => void
}

/**
 * Episodes as a grid of large pictures (a list in the side panel), with an Up Next card, range tabs for long shows
 * (a 1,000-episode anime is paged, not dumped) and a details sheet with the overview and watched controls.
 * Without client scripts every episode is a plain link and all of them are listed.
 */
export function EpisodeGrid({ heading, episodes, seasonNumber, watched, layout, current, onDownload }: Props) {
  const enhanced = useContext(EnhancedContext)
  const [sheet, setSheet] = useState<EpisodeCardData | null>(null)
  const lastNumber = watched.last?.seasonNumber === seasonNumber ? watched.last.episodeNumber : undefined
  const featured = useMemo(() => {
    if (layout !== "grid" || !episodes.length) return undefined
    const aired = episodes.filter((item) => hasAired(item.airDate))
    if (lastNumber === undefined) return aired[0] ? { item: aired[0], label: "Start watching" } : undefined
    const next = aired.find((item) => item.number > lastNumber)
    if (next) return { item: next, label: "Up next" }
    const again = aired.find((item) => item.number === lastNumber)
    return again ? { item: again, label: "Watch again" } : undefined
  }, [episodes, lastNumber, layout])

  const pages = enhanced ? Math.ceil(episodes.length / PAGE_SIZE) : 1
  const focus = current ?? featured?.item.number
  const focusPage = Math.max(0, Math.floor(Math.max(0, episodes.findIndex((item) => item.number === focus)) / PAGE_SIZE))
  const [page, setPage] = useState(focusPage)
  // Follow the playing episode (watch page) when it moves to another range.
  useEffect(() => setPage(focusPage), [focusPage, seasonNumber, episodes.length])
  const shown = pages > 1 ? episodes.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : episodes

  if (!episodes.length) return <p className="muted-note">Episodes are unavailable right now.</p>

  return <div className={cn("ep", `ep-layout-${layout}`)}>
    <div className="ep-head"><h2>Episodes</h2><span>{episodes.length}</span></div>
    {featured && <UpNext item={featured.item} label={featured.label} seasonNumber={seasonNumber} resume={lastNumber === featured.item.number} />}
    {pages > 1 && <nav className="ep-tabs" aria-label="Episode ranges">
      {Array.from({ length: pages }, (_, index) => {
        const first = episodes[index * PAGE_SIZE].number
        const last = episodes[Math.min(episodes.length, (index + 1) * PAGE_SIZE) - 1].number
        return <button type="button" key={index} className={cn("ep-tab", index === page && "on")} aria-pressed={index === page} onClick={() => setPage(index)}>{first}–{last}</button>
      })}
    </nav>}
    <ul className={layout === "grid" ? "ep-grid" : "episode-list"}>
      {shown.map((item) => {
        const isCurrent = current === item.number
        const seen = !isCurrent && watched.seen.has(episodeKey(seasonNumber, item.number))
        const aired = hasAired(item.airDate)
        const menu = enhanced && <button type="button" className="ep-menu" aria-label={`Details for episode ${item.number}`} title="Details" onClick={() => setSheet(item)}><DotsThreeIcon weight="bold" /></button>
        if (layout === "list") {
          return <li className="episode-row" key={item.number}>
            <Link className={cn("episode", isCurrent && "selected", seen && "seen")} to={item.to} aria-current={isCurrent ? "true" : undefined}>
              <span className="episode-thumb">
                <PlayIcon size={16} weight="fill" aria-hidden="true" />
                <SafeImage loading="lazy" src={item.image} />
                <b>{item.number}</b>
                {isCurrent && <span className="eq" aria-label="Playing"><i /><i /><i /></span>}
              </span>
              <span className="episode-name">{item.title}{item.runtime ? <small>{formatRuntime(item.runtime)}</small> : null}</span>
              {seen && <CheckIcon className="episode-seen" size={16} aria-label="Watched" />}
            </Link>
            {menu}
          </li>
        }
        const art = <>
          <SafeImage loading="lazy" src={item.image} />
          <b className="ep-num">{item.number}</b>
          {item.runtime ? <span className="ep-runtime">{formatRuntime(item.runtime)}</span> : null}
          {seen && <span className="ep-seen" aria-label="Watched"><CheckIcon size={14} weight="bold" /></span>}
          {!aired && <span className="ep-soon">Soon</span>}
        </>
        return <li className={cn("ep-card", seen && "seen")} key={item.number}>
          {aired
            ? <Link className="ep-card-link" to={item.to}><span className="ep-art"><PlayIcon className="ep-play" size={22} weight="fill" aria-hidden="true" />{art}</span><span className="ep-title">{item.title}</span><span className="ep-sub">{airDateLabel(item.airDate) ?? " "}</span></Link>
            : <div className="ep-card-link"><span className="ep-art">{art}</span><span className="ep-title">{item.title}</span><span className="ep-sub">Airs {airDateLabel(item.airDate)}</span></div>}
          {menu}
        </li>
      })}
    </ul>
    {sheet && <EpisodeSheet heading={heading} item={sheet} seasonNumber={seasonNumber} watched={watched} aired={hasAired(sheet.airDate)} onDownload={onDownload} onClose={() => setSheet(null)} />}
  </div>
}

function UpNext({ item, label, seasonNumber, resume }: { item: EpisodeCardData; label: string; seasonNumber: number; resume: boolean }) {
  return <Link className="ep-next" to={item.to} aria-label={`${label}: episode ${item.number}, ${item.title}`}>
    <span className="ep-next-art"><SafeImage src={item.image} /><span className="ep-next-play"><PlayIcon size={22} weight="fill" /></span></span>
    <span className="ep-next-copy">
      <small>{resume ? "Resume" : label} · S{seasonNumber} · E{item.number}</small>
      <strong>{item.title}</strong>
      {item.overview ? <span className="ep-next-text">{item.overview}</span> : null}
    </span>
  </Link>
}

function EpisodeSheet({ heading, item, seasonNumber, watched, aired, onDownload, onClose }: { heading: string; item: EpisodeCardData; seasonNumber: number; watched: WatchedController; aired: boolean; onDownload?: (item: EpisodeCardData) => void; onClose: () => void }) {
  const seen = watched.seen.has(episodeKey(seasonNumber, item.number))
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow }
  }, [onClose])
  const date = airDateLabel(item.airDate)
  return <div className="sheet-backdrop" onClick={onClose}>
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`Episode ${item.number}: ${item.title}`} onClick={(event) => event.stopPropagation()}>
      <Button className="sheet-close" variant="soft" size="icon" aria-label="Close" onClick={onClose}><XIcon /></Button>
      {item.image && <div className="sheet-art"><SafeImage src={item.image} /></div>}
      <div className="sheet-body">
        <p className="sheet-kicker">{heading} · S{seasonNumber} · E{item.number}</p>
        <h3>{item.title}</h3>
        <p className="meta">
          {date && <span>{date}</span>}
          {item.runtime ? <span>{formatRuntime(item.runtime)}</span> : null}
          {item.rating ? <span className="rating"><StarIcon size={12} weight="fill" aria-hidden="true" />{item.rating.toFixed(1)}</span> : null}
        </p>
        <p className="sheet-text">{item.overview || "No description yet."}</p>
        <div className="sheet-actions">
          {aired ? <Link className={buttonVariants({ variant: "solid", size: "md" })} to={item.to} onClick={onClose}><PlayIcon weight="fill" /> Play</Link> : <p className="muted-note">This episode has not aired yet.</p>}
          {aired && onDownload && <Button variant="soft" onClick={() => { onClose(); onDownload(item) }}><DownloadSimpleIcon /> Download</Button>}
          <Button variant="soft" onClick={() => { if (seen) watched.unmark(seasonNumber, item.number); else watched.markSeen(seasonNumber, item.number) }}><CheckIcon /> {seen ? "Mark as not watched" : "Mark as watched"}</Button>
          <Button variant="soft" onClick={() => { watched.markUpTo(seasonNumber, item.number); onClose() }}>Mark watched up to here</Button>
        </div>
      </div>
    </div>
  </div>
}
