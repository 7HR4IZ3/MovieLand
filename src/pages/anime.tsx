import { useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpRightIcon, DownloadSimpleIcon, CaretLeftIcon, CaretRightIcon, CheckIcon, MagnifyingGlassIcon, PlayIcon, SkipBackIcon, SkipForwardIcon, StarIcon } from "@phosphor-icons/react"
import { AnimeDownloadSheet } from "../components/AnimeDownloadSheet"
import { AnimePlayer } from "../components/AnimePlayer"
import { EpisodeGrid } from "../components/episode-grid"
import { HeroCarousel, type HeroSlide } from "../components/home"
import { SafeImage } from "../components/media"
import { EmptyState, EpisodeListSkeleton, HomeLink, InlineError, NotFound, PosterGridSkeleton, RailSkeleton, Spinner } from "../components/states"
import { Button, buttonVariants } from "../components/ui/button"
import { Input } from "../components/ui/input"
import { Skeleton } from "../components/ui/skeleton"
import { EnhancedContext } from "../lib/app-context"
import { animeHistoryId, animeWatchPath, buildAnimeEmbedUrl, getAnime, getAnimeHome, getEpisodeDetails, playableEpisodeCount, searchAnime, type AnimeEpisode, type AnimeMode, type AnimeRail, type AnimeTitle } from "../lib/anime"
import { useWatched, type WatchedController } from "../lib/local-state"
import { cn, formatRuntime } from "../lib/utils"

/** Runs an async loader whenever `key` changes; `retry` re-runs it after a failure. */
function useLoad<T>(key: string, load: () => Promise<T>, enabled = true) {
  const [state, setState] = useState<{ key: string; data?: T; failed?: boolean }>({ key: "" })
  const [attempt, setAttempt] = useState(0)
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    if (!enabled) return
    let live = true
    loadRef.current().then((data) => { if (live) setState({ key, data }) }).catch(() => { if (live) setState({ key, failed: true }) })
    return () => { live = false }
  }, [key, enabled, attempt])
  const current = state.key === key ? state : { key }
  return { data: current.data, failed: Boolean(current.failed), loading: enabled && !current.data && !current.failed, retry: () => { setState({ key: "" }); setAttempt((value) => value + 1) } }
}

export function AnimeCard({ item }: { item: AnimeTitle }) {
  return <Link className="card" to={`/anime/${item.id}`} aria-label={item.title} title={item.title}>
    <span className="card-art">
      <span className="poster" style={item.color ? { background: item.color } : undefined}>
        <SafeImage src={item.poster} alt={`${item.title} poster`} loading="lazy" />
        {!item.poster && <span>{item.title}</span>}
      </span>
      {item.score ? <span className="card-rating"><StarIcon size={10} weight="fill" aria-hidden="true" />{item.score.toFixed(1)}</span> : null}
    </span>
    <span className="card-title">{item.title}</span>
    <span className="card-sub">{[item.year, item.format?.replaceAll("_", " ")].filter(Boolean).join(" · ")}</span>
  </Link>
}

export function AnimeRailView({ rail }: { rail: AnimeRail }) {
  const track = useRef<HTMLDivElement>(null)
  const enhanced = useContext(EnhancedContext)
  const scroll = (direction: number) => track.current?.scrollBy({ left: direction * track.current.clientWidth * 0.8, behavior: "smooth" })
  return <section className="rail" aria-label={rail.label}>
    <div className="rail-head">
      <h2>{rail.label}</h2>
      <div className="rail-actions">
        {enhanced && <><Button variant="ghost" size="icon" className="rail-nav" aria-label="Scroll left" onClick={() => scroll(-1)}><CaretLeftIcon size={18} /></Button><Button variant="ghost" size="icon" className="rail-nav" aria-label="Scroll right" onClick={() => scroll(1)}><CaretRightIcon size={18} /></Button></>}
        <Link className={buttonVariants({ variant: "ghost", size: "icon" })} to="/anime" aria-label="Browse anime" title="Browse anime"><ArrowRightIcon size={18} /></Link>
      </div>
    </div>
    <div className="rail-track" ref={track}>{rail.items.map((item) => <AnimeCard item={item} key={item.id} />)}</div>
  </section>
}

export function AnimeHomePage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const query = params.get("q")?.trim() ?? ""
  const [input, setInput] = useState(query)
  useEffect(() => setInput(query), [query])
  const home = useLoad("home", getAnimeHome, !query)
  const results = useLoad(`search:${query}`, () => searchAnime(query), Boolean(query))

  function submit(event: FormEvent) {
    event.preventDefault()
    navigate(input.trim() ? `/anime?q=${encodeURIComponent(input.trim())}` : "/anime")
  }

  const slides = home.data?.[0]?.items.slice(0, 5).map(animeSlide) ?? []
  return <div className="page-flush" aria-busy={query ? results.loading : home.loading}>
    <div className="pad">
      <div className="page-top">
        <Link className={buttonVariants({ variant: "soft", size: "icon" })} to="/" aria-label="Back" title="Back"><ArrowLeftIcon /></Link>
        <h1 className="page-title">Anime</h1>
      </div>
      <form className="field searchbar" action="/anime" method="get" onSubmit={submit} role="search">
        <MagnifyingGlassIcon aria-hidden="true" />
        <Input name="q" type="search" aria-label="Search anime" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Search anime" autoComplete="off" enterKeyHint="search" />
        <Button type="submit" variant="solid" size="icon" aria-label="Search" title="Search"><ArrowRightIcon /></Button>
      </form>
    </div>
    {query
      ? <div className="pad">{results.failed ? <InlineError onRetry={results.retry} />
        : results.loading ? <PosterGridSkeleton />
        : results.data?.length ? <div className="grid">{results.data.map((item) => <AnimeCard item={item} key={item.id} />)}</div>
        : <EmptyState label="No results" action={<HomeLink />} />}</div>
      : home.failed ? <div className="pad"><InlineError onRetry={home.retry} /></div>
        : home.loading ? <RailSkeleton />
        : <><HeroCarousel slides={slides} /><div className="rails">{home.data?.map((rail) => <AnimeRailView rail={rail} key={rail.key} />)}</div></>}
  </div>
}

/** A featured-carousel slide for an anime. */
export function animeSlide(item: AnimeTitle): HeroSlide {
  return {
    key: `anime-${item.id}`, title: item.title, to: `/anime/${item.id}`, backdrop: item.banner, poster: item.poster,
    tags: [...(item.score ? [{ kind: "star" as const, text: item.score.toFixed(1) }] : []), ...(item.episodes ? [{ kind: "text" as const, text: `${item.episodes} eps` }] : []), { kind: "text" as const, text: "Anime" }],
    byline: item.genres.slice(0, 3).join(" · ") || undefined,
  }
}

function episodeNumbers(anime: AnimeTitle, details?: Map<number, AnimeEpisode>) {
  return Array.from({ length: playableEpisodeCount(anime, details) }, (_, index) => index + 1)
}

function AnimeEpisodes({ anime, details, watched, layout, current, mode }: { anime: AnimeTitle; details?: Map<number, AnimeEpisode>; watched: WatchedController; layout: "grid" | "list"; current?: number; mode?: AnimeMode }) {
  const [downloadFor, setDownloadFor] = useState<number | null>(null)
  return <><EpisodeGrid
    onDownload={(item) => setDownloadFor(item.number)}
    heading={anime.title}
    layout={layout}
    seasonNumber={1}
    current={current}
    watched={watched}
    episodes={episodeNumbers(anime, details).map((number) => {
      const item = details?.get(number)
      return { number, title: item?.title ?? `Episode ${number}`, image: item?.image, runtime: item?.runtime, airDate: item?.airDate, overview: item?.overview, to: animeWatchPath(anime.id, number, mode) }
    })} />
    {downloadFor !== null && <AnimeDownloadSheet anime={anime} episode={downloadFor} mode={mode ?? "sub"} onClose={() => setDownloadFor(null)} />}</>
}

export function AnimeDetailPage() {
  const id = Number(useParams().id)
  const valid = Number.isSafeInteger(id) && id > 0
  const anime = useLoad(`anime:${id}`, () => getAnime(id), valid)
  const details = useLoad(`episodes:${id}`, () => getEpisodeDetails(id), valid)
  const watched = useWatched(animeHistoryId(id))
  const { last } = watched
  if (!valid || (anime.data === null)) return <NotFound />
  if (anime.failed) return <div className="page"><InlineError onRetry={anime.retry} /></div>
  const item = anime.data
  if (!item) return <div className="page-flush"><Skeleton className="sk-hero" /><span className="sr-only" role="status">Loading</span></div>
  const firstEpisode = last ? last.episodeNumber : 1
  const meta = [item.year, item.format?.replaceAll("_", " "), item.episodes ? `${item.episodes} eps` : item.airedEpisodes ? `${item.airedEpisodes} eps` : undefined].filter(Boolean)
  return <div className="page-flush detail">
    <section className="detail-hero">
      {item.banner && <img className="hero-img" src={item.banner} alt="" fetchPriority="high" />}
      <div className="hero-shade" />
      <Link className={cn(buttonVariants({ variant: "soft", size: "icon" }), "detail-back")} to="/anime" aria-label="Back" title="Back"><ArrowLeftIcon /></Link>
      <div className="detail-head">
        <div className="detail-poster"><div className="poster"><SafeImage src={item.poster} alt={`${item.title} poster`} loading="eager" /></div></div>
        <div className="detail-copy">
          <h1>{item.title}</h1>
          <p className="meta">{meta.map((value) => <span key={String(value)}>{value}</span>)}{item.score ? <span className="rating"><StarIcon size={12} weight="fill" aria-hidden="true" />{item.score.toFixed(1)}</span> : null}</p>
          <div className="hero-actions">
            <Link className={buttonVariants({ variant: "solid", size: "lg" })} to={animeWatchPath(item.id, firstEpisode)} aria-label="Play" title={last ? `Resume episode ${firstEpisode}` : "Play"}><PlayIcon size={24} weight="fill" /></Link>
          </div>
        </div>
      </div>
    </section>
    <div className="detail-body detail-split">
      {(item.description || item.genres.length > 0) && <div className="about-panel detail-about">{item.genres.length > 0 && <div className="chips">{item.genres.map((genre) => <span key={genre}>{genre}</span>)}</div>}{item.description && <p>{item.description}</p>}</div>}
      <section className="episodes detail-episodes" aria-label="Episodes" aria-busy={details.loading}>
        {details.loading && !episodeNumbers(item).length ? <EpisodeListSkeleton /> : <AnimeEpisodes anime={item} details={details.data} watched={watched} layout="grid" />}
      </section>
      {item.related.length > 0 && <div className="detail-extras"><section className="rail" aria-label="Related"><div className="rail-track">{item.related.map((related) => <AnimeCard item={related} key={related.id} />)}</div></section></div>}
    </div>
  </div>
}

export function AnimeWatchPage() {
  const enhanced = useContext(EnhancedContext)
  const navigate = useNavigate()
  const id = Number(useParams().id)
  const [params] = useSearchParams()
  const valid = Number.isSafeInteger(id) && id > 0
  const episode = Number(params.get("episode"))
  const episodeNumber = Number.isInteger(episode) && episode > 0 ? episode : 1
  const mode: AnimeMode = params.get("mode") === "dub" ? "dub" : "sub"
  const anime = useLoad(`anime:${id}`, () => getAnime(id), valid)
  const details = useLoad(`episodes:${id}`, () => getEpisodeDetails(id), valid)
  const watched = useWatched(animeHistoryId(id))
  const { mark } = watched
  const [playerLoading, setPlayerLoading] = useState(true)
  // Set when the direct player cannot run (no source, blocked, no backend); the embedded player takes over.
  const [backup, setBackup] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const item = anime.data
  const embedUrl = item ? buildAnimeEmbedUrl(item, episodeNumber, mode) : undefined

  useEffect(() => { if (enhanced && item) mark(1, episodeNumber) }, [enhanced, item, episodeNumber, mark])
  useEffect(() => setBackup(null), [id, episodeNumber, mode])
  useEffect(() => {
    if (!backup) return
    setPlayerLoading(true)
    const timer = window.setTimeout(() => setPlayerLoading(false), 15_000)
    return () => window.clearTimeout(timer)
  }, [embedUrl, backup])

  const total = useMemo(() => (item ? playableEpisodeCount(item, details.data) : 0), [item, details.data])
  const explicitMode = Boolean(params.get("mode"))
  const pathFor = useCallback((number: number, nextMode: AnimeMode) => animeWatchPath(id, number, nextMode === "sub" && !explicitMode ? undefined : nextMode), [id, explicitMode])
  const goNext = useCallback(() => navigate(pathFor(episodeNumber + 1, mode)), [navigate, pathFor, episodeNumber, mode])
  const goPrev = useCallback(() => navigate(pathFor(episodeNumber - 1, mode)), [navigate, pathFor, episodeNumber, mode])
  const switchMode = useCallback((nextMode: AnimeMode) => navigate(animeWatchPath(id, episodeNumber, nextMode), { replace: true }), [navigate, id, episodeNumber])
  if (!valid || anime.data === null) return <NotFound />
  if (anime.failed) return <div className="page"><InlineError onRetry={anime.retry} /></div>
  const current = details.data?.get(episodeNumber)
  const other: AnimeMode = mode === "sub" ? "dub" : "sub"
  const link = (number: number, nextMode: AnimeMode = mode) => animeWatchPath(id, number, nextMode === "sub" && !params.get("mode") ? undefined : nextMode)

  return <div className="watch watch-series">
    <div className="watch-primary">
      <div className="stage-wrap">
        <div className="stage" aria-busy={enhanced && playerLoading}>
          {enhanced && item && !backup
            ? <AnimePlayer key={`${id}:${episodeNumber}:${mode}`} anime={item} episode={episodeNumber} episodeTitle={current?.title} mode={mode} progressId={animeHistoryId(id)} onUnavailable={setBackup}
                next={episodeNumber < total ? { number: episodeNumber + 1, title: details.data?.get(episodeNumber + 1)?.title, image: details.data?.get(episodeNumber + 1)?.image } : undefined}
                onNext={episodeNumber < total ? goNext : undefined} onPrev={episodeNumber > 1 ? goPrev : undefined} onModeChange={switchMode} />
            : enhanced && embedUrl
              ? <iframe key={embedUrl} title={`Backup player for ${item?.title ?? "anime"} episode ${episodeNumber}`} src={embedUrl} allowFullScreen allow="autoplay; fullscreen; picture-in-picture; encrypted-media" referrerPolicy="strict-origin-when-cross-origin" onLoad={() => setPlayerLoading(false)} />
              : item?.banner ? <img className="stage-poster" src={item.banner} alt="" /> : null}
          {enhanced && backup && playerLoading && embedUrl && <div className="player-loading-overlay"><Spinner label="Loading player" /></div>}
          {item && backup && !embedUrl && <p className="stage-note">This episode has no playable source yet.</p>}
          {!enhanced && <noscript><p className="stage-note">Playback requires JavaScript.</p></noscript>}
        </div>
      </div>
      <div className="watch-bar">
        <Link className={buttonVariants({ variant: "soft", size: "icon" })} to={`/anime/${id}`} aria-label="Back to details" title="Back"><ArrowLeftIcon /></Link>
        <div className="watch-tools">
          <Link className={buttonVariants({ variant: "soft", size: "icon" })} to={link(episodeNumber, other)} replace aria-label={`Switch to ${other}`} title={`Switch to ${other === "dub" ? "English dub" : "subtitles"}`}>{other === "dub" ? "DUB" : "SUB"}</Link>
          <Button variant="soft" size="icon" aria-label="Download" title="Download" disabled={!enhanced || !item} onClick={() => setDownloading(true)}><DownloadSimpleIcon /></Button>
          {embedUrl && <a className={buttonVariants({ variant: "soft", size: "icon" })} href={embedUrl} target="_blank" rel="noreferrer" aria-label="Open in new tab" title="Open in new tab"><ArrowUpRightIcon /></a>}
        </div>
      </div>
      <div className="watch-heading">
        <div className="watch-heading-copy">
          <h1>{item ? <Link to={`/anime/${id}`}>{item.title}</Link> : "Anime"}</h1>
          <p className="meta"><span className="badge">E{episodeNumber}</span><span className="badge">{mode === "dub" ? "Dub" : "Sub"}</span>{current && <span className="meta-episode">{current.title}</span>}</p>
        </div>
        <div className="watch-skip">
          {episodeNumber > 1 ? <Link className={buttonVariants({ variant: "soft", size: "icon" })} to={link(episodeNumber - 1)} aria-label="Previous episode" title="Previous episode"><SkipBackIcon weight="fill" /></Link> : <Button variant="soft" size="icon" disabled aria-label="Previous episode"><SkipBackIcon weight="fill" /></Button>}
          {episodeNumber < total ? <Link className={buttonVariants({ variant: "solid", size: "icon" })} to={link(episodeNumber + 1)} aria-label="Next episode" title="Next episode"><SkipForwardIcon weight="fill" /></Link> : <Button variant="soft" size="icon" disabled aria-label="Next episode"><SkipForwardIcon weight="fill" /></Button>}
        </div>
      </div>
    </div>
    {downloading && item && <AnimeDownloadSheet anime={item} episode={episodeNumber} mode={mode} onClose={() => setDownloading(false)} />}
    {item && <aside className="watch-side" aria-label="Episodes"><section className="episodes episodes-watch"><AnimeEpisodes anime={item} details={details.data} watched={watched} layout="list" current={episodeNumber} mode={params.get("mode") ? mode : undefined} /></section></aside>}
  </div>
}
