import { useContext, useEffect, useRef, useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeftIcon, HeartIcon, PlayIcon, StarIcon, UsersIcon, XIcon } from "@phosphor-icons/react"
import { EpisodeBrowser, watchEpisodePath } from "../components/episodes"
import { Poster, PosterGrid, SafeImage } from "../components/media"
import { InlineError, NotFound, Spinner } from "../components/states"
import { Button, buttonVariants } from "../components/ui/button"
import { Skeleton } from "../components/ui/skeleton"
import { CatalogDataContext, EnhancedContext } from "../lib/app-context"
import { getSeason, getTitle } from "../lib/catalog"
import { useMyList, useWatched } from "../lib/local-state"
import type { MediaTitle, Season } from "../lib/types"
import { cn, formatRuntime, formatYear, positiveParam, tmdbImageUrl } from "../lib/utils"

export function DetailPage({ mediaType }: { mediaType: "movie" | "tv" }) {
  const serverData = useContext(CatalogDataContext)
  const { tmdbId } = useParams()
  const id = Number(tmdbId)
  const [title, setTitle] = useState<MediaTitle | null>(serverData.title?.tmdbId === id ? serverData.title : null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // A server-side "not found" applies only to the title it was rendered for.
  const serverMissing = useRef(serverData.titleLoaded && !serverData.title ? id : null)
  const [missing, setMissing] = useState(Boolean(serverData.titleLoaded && !serverData.title))

  useEffect(() => {
    // Already have this title (from the server render or a previous load): do not blank the page.
    if ((title?.tmdbId === id || serverData.title?.tmdbId === id) && attempt === 0) return
    if (serverMissing.current === id && attempt === 0) return
    serverMissing.current = null
    let live = true
    setTitle(null)
    setFailed(false)
    setMissing(false)
    getTitle(mediaType, id).then((result) => { if (!live) return; setTitle(result ?? null); setMissing(!result) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  // `title` is read to avoid refetching, not watched.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaType, id, serverData.title, serverData.titleLoaded, attempt])

  if (failed) return <div className="page"><InlineError onRetry={() => setAttempt((value) => value + 1)} /></div>
  if (missing || !Number.isInteger(id)) return <NotFound />
  if (!title) return <div className="page-flush"><Skeleton className="sk-hero" /><span className="sr-only" role="status">Loading</span></div>
  return <DetailContent title={title} />
}

function DetailContent({ title }: { title: MediaTitle }) {
  const serverData = useContext(CatalogDataContext)
  const enhanced = useContext(EnhancedContext)
  const [params] = useSearchParams()
  const { toggle, has } = useMyList()
  const watched = useWatched(title.tmdbId)
  const { last } = watched
  // The season lives in the URL, so the chips are plain links that also work without scripts.
  const seasonNumber = positiveParam(params.get("season"), title.seasons?.[0]?.seasonNumber ?? 1)
  const [season, setSeason] = useState<Season | null>(serverData.season?.tmdbId === title.tmdbId ? serverData.season : null)
  const [seasonLoading, setSeasonLoading] = useState(title.mediaType === "tv" && !serverData.titleLoaded)

  useEffect(() => {
    if (title.mediaType !== "tv") { setSeasonLoading(false); return }
    if (serverData.titleLoaded && serverData.season?.tmdbId === title.tmdbId && serverData.season.seasonNumber === seasonNumber) {
      setSeason(serverData.season)
      setSeasonLoading(false)
      return
    }
    let live = true
    setSeason(null)
    setSeasonLoading(true)
    getSeason(title.tmdbId, seasonNumber).then((result) => { if (live) setSeason(result ?? null) }).catch(() => undefined).finally(() => { if (live) setSeasonLoading(false) })
    return () => { live = false }
  }, [title.tmdbId, title.mediaType, seasonNumber, serverData.titleLoaded, serverData.season])

  const saved = has(title.tmdbId, title.mediaType)
  const firstEpisode = season?.episodes[0]?.episodeNumber ?? 1
  const backdrop = tmdbImageUrl(title.backdropPath, "w780")
  // Resume where this device left off; otherwise start the season being browsed.
  const playPath = title.mediaType === "tv"
    ? last ? watchEpisodePath(title.tmdbId, last.seasonNumber, last.episodeNumber) : watchEpisodePath(title.tmdbId, seasonNumber, firstEpisode)
    : `/watch/movie/${title.tmdbId}`

  return <div className="page-flush detail">
    <section className="detail-hero">
      {backdrop && <img className="hero-img" src={backdrop} alt="" fetchPriority="high" />}
      <div className="hero-shade" />
      <Link className={cn(buttonVariants({ variant: "soft", size: "icon" }), "detail-back")} to="/" aria-label="Back" title="Back"><ArrowLeftIcon /></Link>
      <div className="detail-head">
        <div className="detail-poster"><Poster item={title} large /></div>
        <div className="detail-copy">
          <h1>{title.title}</h1>
          <p className="meta"><span>{formatYear(title.releaseDate)}</span><span>{title.mediaType === "tv" ? `${title.seasons?.length ?? 0} seasons` : formatRuntime(title.runtime)}</span>{title.rating ? <span className="rating"><StarIcon size={12} weight="fill" aria-hidden="true" />{title.rating.toFixed(1)}</span> : null}</p>
          <div className="hero-actions">
            <Link className={buttonVariants({ variant: "solid", size: "lg" })} to={playPath} aria-label="Play" title="Play" data-tv-autofocus=""><PlayIcon size={24} weight="fill" /></Link>
            <Button variant="soft" size="lg" disabled={!enhanced} aria-label={saved ? "Remove from my list" : "Save to my list"} title={saved ? "Remove from my list" : "Save to my list"} aria-pressed={saved} className={cn(saved && "on")} onClick={() => toggle(title.tmdbId, title.mediaType)}><HeartIcon size={24} weight={saved ? "fill" : "regular"} /></Button>
          </div>
        </div>
      </div>
    </section>

    <div className={cn("detail-body", title.mediaType === "tv" && "detail-split")}>
      {(title.overview || title.genres.length > 0) && <section className="about detail-about" aria-label="About">
        {title.genres.length > 0 && <div className="chips">{title.genres.map((genre) => <span key={genre}>{genre}</span>)}</div>}
        {/* The overview is clamped until tapped; <details> keeps that working without scripts. */}
        {title.overview && <details className="overview"><summary>{title.overview}</summary></details>}
      </section>}

      {title.mediaType === "tv" && <div className="detail-episodes"><EpisodeBrowser title={title} season={season} loading={seasonLoading} seasonNumber={seasonNumber} watched={watched} /></div>}
      <div className="detail-extras">
        <Trailers title={title} />
        <Cast title={title} />
      {title.images?.length ? <section className="strip" aria-label="Images"><h2 className="section-title">Images</h2><div className="strip-track">{title.images.slice(0, 10).map((image) => <SafeImage className="still" loading="lazy" key={image.filePath} src={tmdbImageUrl(image.filePath, "w500")} />)}</div></section> : null}
      {title.recommendations?.length ? <section className="similar" aria-label="More like this"><h2 className="section-title">More like this</h2><PosterGrid items={title.recommendations.slice(0, 18)} /></section> : null}
      </div>
    </div>
  </div>
}

function Trailers({ title }: { title: MediaTitle }) {
  const enhanced = useContext(EnhancedContext)
  const [active, setActive] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const trailers = title.trailers?.filter((trailer) => trailer.site === "YouTube") ?? []
  if (!trailers.length) return null
  return <section className="strip" aria-label="Trailers">
    <h2 className="section-title">Trailers</h2>
    {active && <div className="trailer-frame">
      <iframe title="Trailer" src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(active)}?rel=0&modestbranding=1&autoplay=1`} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" onLoad={() => setLoaded(true)} />
      {!loaded && <div className="player-loading-overlay"><Spinner label="Loading trailer" /></div>}
      <Button className="trailer-close" variant="soft" size="icon" aria-label="Close trailer" onClick={() => { setActive(null); setLoaded(false) }}><XIcon /></Button>
    </div>}
    <div className="strip-track">
      {trailers.map((trailer) => <a className={cn("trailer", active === trailer.key && "selected")} key={trailer.key} href={`https://www.youtube.com/watch?v=${encodeURIComponent(trailer.key)}`} target="_blank" rel="noreferrer" title={trailer.name} aria-label={trailer.name}
        onClick={(event) => { if (!enhanced) return; event.preventDefault(); setLoaded(false); setActive(trailer.key) }}>
        <SafeImage loading="lazy" src={`https://i.ytimg.com/vi/${encodeURIComponent(trailer.key)}/hqdefault.jpg`} />
        <span className="trailer-play"><PlayIcon size={20} weight="fill" /></span>
      </a>)}
    </div>
  </section>
}

function Cast({ title }: { title: MediaTitle }) {
  if (!title.credits?.length) return null
  return <section className="strip" aria-label="Cast"><h2 className="section-title">Cast</h2><div className="strip-track">{title.credits.slice(0, 12).map((credit) => <div className="person" key={credit.id} title={credit.character ? `${credit.name} · ${credit.character}` : credit.name}>
    <span className="person-empty"><UsersIcon size={20} aria-hidden="true" /><SafeImage loading="lazy" src={tmdbImageUrl(credit.profilePath, "w342")} /></span>
    <span>{credit.name}</span>
  </div>)}</div></section>
}
