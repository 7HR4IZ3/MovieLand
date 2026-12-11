import { useContext, useEffect, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { ArrowRightIcon, MagnifyingGlassIcon } from "@phosphor-icons/react"
import { PosterCard } from "../components/media"
import { AnimeCard } from "./anime"
import { EmptyState, HomeLink, InlineError, PosterGridSkeleton } from "../components/states"
import { Button } from "../components/ui/button"
import { Input } from "../components/ui/input"
import { CatalogDataContext } from "../lib/app-context"
import { searchAnime, type AnimeTitle } from "../lib/anime"
import { searchCatalog } from "../lib/catalog"
import type { MediaTitle } from "../lib/types"
import { cn } from "../lib/utils"
import { BROWSE_CHIPS } from "./discover"

type Filter = "all" | "movie" | "tv" | "anime"
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["movie", "Movies"], ["tv", "Series"], ["anime", "Anime"]]

export function SearchPage() {
  const serverData = useContext(CatalogDataContext)
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const query = params.get("q")?.trim() ?? ""
  const filter = (FILTERS.find(([key]) => key === params.get("type"))?.[0] ?? "all") as Filter
  const [input, setInput] = useState(query)
  const [items, setItems] = useState<MediaTitle[] | null>(serverData.search?.items ?? null)
  const [anime, setAnime] = useState<AnimeTitle[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // Server-rendered results answer only the query they were rendered for.
  const serverQuery = useRef(serverData.search ? query : null)

  useEffect(() => {
    setInput(query)
    if (serverQuery.current === query && attempt === 0) return
    serverQuery.current = null
    if (!query) { setItems([]); return }
    let live = true
    setItems(null)
    setFailed(false)
    searchCatalog(query).then((result) => { if (live) setItems(result.items) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [query, serverData.search, attempt])

  // Anime is searched alongside, independent of the server-rendered TMDB results; if it is down the rest still shows.
  useEffect(() => {
    setAnime([])
    if (!query) return
    let live = true
    searchAnime(query).then((result) => { if (live) setAnime(result) }).catch(() => undefined)
    return () => { live = false }
  }, [query])

  function submit(event: FormEvent) {
    event.preventDefault()
    navigate(`/search?q=${encodeURIComponent(input.trim())}`)
  }

  const { cards, counts } = items ? mergeResults(items, anime, filter) : { cards: [], counts: { all: 0, movie: 0, tv: 0, anime: 0 } }
  const tabLink = (type: Filter) => `/search?q=${encodeURIComponent(query)}${type === "all" ? "" : `&type=${type}`}`

  return <div className="page" aria-busy={Boolean(query && !items && !failed)}>
    <form className="field searchbar" action="/search" method="get" onSubmit={submit} role="search">
      <MagnifyingGlassIcon aria-hidden="true" />
      <Input name="q" type="search" aria-label="Search" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Search movies, series and anime" autoComplete="off" enterKeyHint="search" />
      <Button type="submit" variant="solid" size="icon" aria-label="Search" title="Search"><ArrowRightIcon /></Button>
    </form>
    {!query ? <section className="suggest" aria-label="Browse">
        <h2>Browse</h2>
        <nav className="chip-strip chip-strip-flush">
          {BROWSE_CHIPS.map(([key, label]) => <Link className="chip-link" key={key} to={`/browse/${key}`}>{label}</Link>)}
          <Link className="chip-link" to="/anime">Anime</Link>
        </nav>
      </section>
      : <>
        {items && <nav className="tabs" aria-label="Result types">{FILTERS.map(([key, label]) => <Link key={key} className={cn("tab", key === filter && "on")} to={tabLink(key)} replace aria-current={key === filter ? "page" : undefined}>{label}<small>{counts[key]}</small></Link>)}</nav>}
        {failed ? <InlineError onRetry={() => setAttempt((value) => value + 1)} />
          : !items ? <PosterGridSkeleton />
          : cards.length ? <div className="grid">{cards}</div>
          : <EmptyState label="No results" action={<HomeLink />} />}
      </>}
  </div>
}

const normalize = (value?: string) => (value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/**
 * Normal results first, with anime titles blended in after the first row. TMDB lists most anime too, so a
 * series whose title matches an anime result is dropped in favour of the anime entry (which has sub/dub streams).
 */
function mergeResults(items: MediaTitle[], anime: AnimeTitle[], filter: Filter) {
  const animeNames = new Set(anime.flatMap((item) => [normalize(item.title), normalize(item.native)]).filter(Boolean))
  const rest = items.filter((item) => !(item.mediaType === "tv" && (animeNames.has(normalize(item.title)) || animeNames.has(normalize(item.originalTitle)))))
  const counts = { all: rest.length + anime.length, movie: rest.filter((item) => item.mediaType === "movie").length, tv: rest.filter((item) => item.mediaType === "tv").length, anime: anime.length }
  const visible = filter === "movie" || filter === "tv" ? rest.filter((item) => item.mediaType === filter) : filter === "anime" ? [] : rest
  const cards = visible.map((item) => <PosterCard item={item} key={`${item.mediaType}-${item.tmdbId}`} />)
  const animeCards = filter === "all" || filter === "anime" ? anime.map((item) => <AnimeCard item={item} key={`anime-${item.id}`} />) : []
  const at = filter === "all" ? Math.min(cards.length, 6) : cards.length
  return { cards: [...cards.slice(0, at), ...animeCards, ...cards.slice(at)], counts }
}
