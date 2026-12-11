import { useContext, useEffect, useRef, useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeftIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon, CheckIcon } from "@phosphor-icons/react"
import { AdMobBanner } from "../components/AdMobBanner"
import { AdMobNativeAdvanced } from "../components/AdMobNativeAdvanced"
import { PosterGrid, Rail } from "../components/media"
import { ContinueRow, HeroCarousel, TopBar, type HeroSlide } from "../components/home"
import { animeSlide, AnimeRailView } from "./anime"
import { HeroSkeleton, InlineError, PosterGridSkeleton, RailSkeleton } from "../components/states"
import { buttonVariants, Button } from "../components/ui/button"
import { CatalogDataContext, EnhancedContext } from "../lib/app-context"
import { getAnimeHome, type AnimeRail } from "../lib/anime"
import { getBrowse, getDiscover, getGenreRails } from "../lib/catalog"
import type { BrowseResponse, CatalogRail, GenreRailsResponse, MediaTitle } from "../lib/types"
import { cn, formatYear, positiveParam, tmdbImageUrl } from "../lib/utils"

function titleSlide(item: MediaTitle): HeroSlide {
  return {
    key: `${item.mediaType}-${item.tmdbId}`, title: item.title, to: item.mediaType === "tv" ? `/series/${item.tmdbId}` : `/movie/${item.tmdbId}`,
    backdrop: tmdbImageUrl(item.backdropPath, "w780"), poster: tmdbImageUrl(item.posterPath, "w780"),
    tags: [...(item.rating ? [{ kind: "star" as const, text: item.rating.toFixed(1) }] : []), ...(item.mediaType === "tv" ? [{ kind: "series" as const, text: "Series" }] : [{ kind: "text" as const, text: formatYear(item.releaseDate) }])],
    byline: item.genres.slice(0, 3).join(" · ") || undefined,
  }
}

export const BROWSE_CHIPS = [
  ["trending-movies", "Trending movies"], ["trending-series", "Trending series"], ["recent-movies", "Recent movies"], ["recent-series", "Recent series"],
  ["popular-movies", "Popular movies"], ["popular-series", "Popular series"], ["top-rated-movies", "Top rated movies"], ["top-rated-series", "Top rated series"], ["top-250-movies", "Top 250"],
] as const

export function DiscoverPage() {
  const serverData = useContext(CatalogDataContext)
  const [state, setState] = useState<{ rails: CatalogRail[] } | null>(serverData.discover ?? null)
  const [genres, setGenres] = useState<GenreRailsResponse | null>(serverData.genres ?? null)
  const [genresLoading, setGenresLoading] = useState(Boolean(serverData.discover && !serverData.genres))
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (serverData.discover && attempt === 0) return
    let live = true
    setFailed(false)
    getDiscover().then((result) => { if (live) setState(result) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [serverData.discover, attempt])

  // Genre rails are secondary, so they load after the primary rails and never block them.
  useEffect(() => {
    if (!state || genres) return
    let live = true
    setGenresLoading(true)
    getGenreRails().then((result) => { if (live) setGenres(result) }).catch(() => undefined).finally(() => { if (live) setGenresLoading(false) })
    return () => { live = false }
  }, [state, genres])

  // Anime rails load after the primary rails and are optional: a failure just leaves them out.
  const [anime, setAnime] = useState<AnimeRail[]>([])
  useEffect(() => {
    if (!state) return
    let live = true
    getAnimeHome().then((rails) => { if (live) setAnime(rails.slice(0, 2)) }).catch(() => undefined)
    return () => { live = false }
  }, [state])

  // A mix of what is trending: two movies, two series and, once loaded, two anime.
  const slides: HeroSlide[] = state ? [
    ...(state.rails[0]?.items.slice(0, 2) ?? []), ...(state.rails[1]?.items.slice(0, 2) ?? []),
  ].map(titleSlide).concat((anime[0]?.items.slice(0, 2) ?? []).map(animeSlide)) : []
  if (failed && !state) return <div className="page"><InlineError onRetry={() => setAttempt((value) => value + 1)} /></div>
  if (!state) return <div className="page-flush"><HeroSkeleton /><RailSkeleton /></div>
  return <div className="page-flush">
    <TopBar />
    <HeroCarousel slides={slides} />
    <AdMobBanner />
    <AdMobNativeAdvanced />
    <div className="rails">
      <ContinueRow />
      {state.rails.map((rail) => <Rail key={rail.key} rail={rail} />)}
      {anime.map((rail) => <AnimeRailView key={`anime-${rail.key}`} rail={{ ...rail, label: `${rail.label} anime` }} />)}
      {genres && genres.rails.length > 0 && <section className="rail" aria-label="Genres">
        <div className="rail-head"><h2>Browse by genre</h2></div>
        <nav className="chip-strip">{genres.rails.map((rail) => <Link className="chip-link" key={rail.key} to={rail.href}>{rail.label}</Link>)}</nav>
      </section>}
      {genres?.rails.map((rail) => <Rail key={rail.key} rail={rail} />)}
      {genresLoading && <RailSkeleton rows={2} />}
    </div>
  </div>
}

export function BrowsePage() {
  const serverData = useContext(CatalogDataContext)
  const enhanced = useContext(EnhancedContext)
  const { category = "", genreSlug } = useParams()
  const [params, setParams] = useSearchParams()
  const browseCategory = genreSlug ? `genre-${genreSlug}` : category
  const thisYear = new Date().getFullYear()
  const year = positiveParam(params.get("year"), thisYear)
  const page = positiveParam(params.get("page"), 1)
  const browseKey = `${browseCategory}|${year}|${page}`
  const serverKey = useRef(serverData.browse ? browseKey : null)
  const [state, setState] = useState<BrowseResponse | null>(serverData.browse ?? null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // Server-rendered data answers only the request it was rendered for; a new page, year or category always loads.
    if (serverKey.current === browseKey && attempt === 0) return
    serverKey.current = null
    let live = true
    setState(null)
    setFailed(false)
    getBrowse(browseCategory, { page, year: browseCategory === "top-250-movies" ? year : undefined, genreSlug }).then((result) => { if (live) setState(result) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [browseCategory, genreSlug, year, page, browseKey, serverData.browse, attempt])

  const pageLink = (target: number) => { const next = new URLSearchParams(params); next.set("page", String(target)); return `?${next}` }
  function changeYear(value: string) {
    const next = new URLSearchParams(params)
    next.set("year", value)
    next.delete("page")
    setParams(next)
  }
  // Keep the active category chip visible when the strip is scrolled.
  useEffect(() => { document.querySelector(".chip-strip .chip-link.on")?.scrollIntoView({ inline: "center", block: "nearest" }) }, [browseCategory])
  const years = Array.from({ length: Math.max(1, thisYear - 1949) }, (_, index) => thisYear - index)

  return <div className="page" aria-busy={!state && !failed}>
    <div className="page-top">
      <Link className={buttonVariants({ variant: "soft", size: "icon" })} to="/" aria-label="Back" title="Back"><ArrowLeftIcon /></Link>
      {state && <div className="page-heading"><h1 className="page-title">{state.label}</h1>{state.totalResults > 0 && <p className="page-count">{state.totalResults.toLocaleString()} titles</p>}</div>}
      {browseCategory === "top-250-movies" && <form method="get" className="season-form push">
        <label className="select"><span className="sr-only">Year</span>
          <select name="year" value={year} onChange={(event) => changeYear(event.target.value)}>{years.map((value) => <option value={value} key={value}>{value}</option>)}</select>
          <CaretDownIcon size={14} aria-hidden="true" />
        </label>
        {!enhanced && <Button type="submit" size="icon" aria-label="Apply year" title="Apply"><CheckIcon /></Button>}
      </form>}
    </div>
    {!genreSlug && <nav className="chip-strip chip-strip-flush" aria-label="Categories">{BROWSE_CHIPS.map(([key, label]) => <Link key={key} className={cn("chip-link", key === browseCategory && "on")} to={`/browse/${key}`} aria-current={key === browseCategory ? "page" : undefined}>{label}</Link>)}</nav>}
    {failed ? <InlineError onRetry={() => setAttempt((value) => value + 1)} /> : !state ? <PosterGridSkeleton /> : <>
      <PosterGrid items={state.items as MediaTitle[]} />
      <nav className="pager" aria-label="Pages">
        {state.totalPages > 1 && <span className="pager-info">Page {state.page} of {state.totalPages.toLocaleString()}</span>}
        {page > 1 && <Link className={buttonVariants({ variant: "soft", size: "icon" })} to={pageLink(page - 1)} aria-label="Previous page" title="Previous"><CaretLeftIcon /></Link>}
        {state.page < state.totalPages && <Link className={buttonVariants({ variant: "soft", size: "icon" })} to={pageLink(state.page + 1)} aria-label="Next page" title="Next"><CaretRightIcon /></Link>}
      </nav>
    </>}
  </div>
}
