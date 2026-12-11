import { useContext, useEffect, useRef, useState, type ImgHTMLAttributes } from "react"
import { Link } from "react-router-dom"
import { ArrowRightIcon, CaretLeftIcon, CaretRightIcon, InfoIcon, PlayIcon, StarIcon, TelevisionIcon } from "@phosphor-icons/react"
import { buttonVariants, Button } from "./ui/button"
import { EnhancedContext } from "../lib/app-context"
import type { CatalogRail, MediaRecommendation, MediaTitle } from "../lib/types"
import { mixedKey, type MixedItem } from "../lib/aggregate"
import type { AnimeTitle } from "../lib/anime"
import { cn, formatYear, tmdbImageUrl } from "../lib/utils"

export type PosterItem = MediaTitle | MediaRecommendation

export function detailPath(item: Pick<PosterItem, "mediaType" | "tmdbId">) {
  return `/${item.mediaType === "tv" ? "series" : "movie"}/${item.tmdbId}`
}

export function watchPath(item: Pick<PosterItem, "mediaType" | "tmdbId">) {
  return item.mediaType === "tv" ? `/watch/series/${item.tmdbId}?season=1&episode=1` : `/watch/movie/${item.tmdbId}`
}

/** Image that disappears when it fails, leaving whatever sits beneath it visible. */
export function SafeImage({ src, alt = "", ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  const { failed, ref, onError } = useImageFallback(src)
  if (!src || failed) return null
  return <img ref={ref} src={src} alt={alt} decoding="async" onError={onError} {...props} />
}

/**
 * Tracks image load failures. Server-rendered images can fail before React
 * attaches handlers, so the settled state is also checked after mount.
 */
function useImageFallback(src?: string) {
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    setFailed(false)
    const image = ref.current
    if (image?.complete && image.naturalWidth === 0) setFailed(true)
  }, [src])
  return { failed, ref, onError: () => setFailed(true) }
}

export function Poster({ item, large = false }: { item: PosterItem; large?: boolean }) {
  const image = tmdbImageUrl(item.posterPath, large ? "w780" : "w342")
  const { failed, ref, onError } = useImageFallback(image)
  return <div className={cn("poster", failed && "poster-failed")}>
    {image && !failed && <img ref={ref} src={image} alt={`${item.title} poster`} loading={large ? "eager" : "lazy"} decoding="async" onError={onError} />}
    {(failed || !image) && <span>{item.title}</span>}
  </div>
}

export function PosterCard({ item }: { item: PosterItem }) {
  return <Link className="card" to={detailPath(item)} aria-label={item.title} title={item.title}>
    <span className="card-art">
      <Poster item={item} />
      {item.mediaType === "tv" && <span className="card-type" aria-hidden="true"><TelevisionIcon size={12} weight="fill" /></span>}
      {item.rating ? <span className="card-rating"><StarIcon size={10} weight="fill" aria-hidden="true" />{item.rating.toFixed(1)}</span> : null}
    </span>
    <span className="card-title">{item.title}</span>
    <span className="card-sub">{[formatYear(item.releaseDate), item.mediaType === "tv" ? "Series" : "Movie"].filter((part) => part !== "—").join(" · ")}</span>
  </Link>
}

const SERIES_FORMATS = new Set(["TV", "TV_SHORT", "ONA"])
function animeKind(format?: string) {
  if (!format) return undefined
  if (SERIES_FORMATS.has(format)) return "Series"
  if (format === "MOVIE") return "Movie"
  return format === "OVA" || format === "ONA" ? format : format.charAt(0) + format.slice(1).toLowerCase().replaceAll("_", " ")
}

/** An anime drawn exactly like a movie or series card, so blended lists read as one catalog. */
export function AnimeCard({ item }: { item: AnimeTitle }) {
  const kind = animeKind(item.format)
  return <Link className="card" to={`/anime/${item.id}`} aria-label={item.title} title={item.title}>
    <span className="card-art">
      <span className="poster" style={item.color ? { background: item.color } : undefined}>
        <SafeImage src={item.poster} alt={`${item.title} poster`} loading="lazy" />
        {!item.poster && <span>{item.title}</span>}
      </span>
      {kind === "Series" && <span className="card-type" aria-hidden="true"><TelevisionIcon size={12} weight="fill" /></span>}
      {item.score ? <span className="card-rating"><StarIcon size={10} weight="fill" aria-hidden="true" />{item.score.toFixed(1)}</span> : null}
    </span>
    <span className="card-title">{item.title}</span>
    <span className="card-sub">{[item.year, kind].filter(Boolean).join(" · ")}</span>
  </Link>
}

export function MixedCard({ entry }: { entry: MixedItem }) {
  return entry.kind === "anime" ? <AnimeCard item={entry.item} /> : <PosterCard item={entry.item} />
}

export function PosterGrid({ items, mixed }: { items: PosterItem[]; mixed?: MixedItem[] }) {
  if (mixed) return <div className="grid">{mixed.map((entry) => <MixedCard entry={entry} key={mixedKey(entry)} />)}</div>
  return <div className="grid">{items.map((item) => <PosterCard item={item} key={`${item.mediaType}-${item.tmdbId}`} />)}</div>
}

export function Rail({ rail, href, mixed }: { rail: Pick<CatalogRail, "key" | "label" | "items" | "href">; href?: string; mixed?: MixedItem[] }) {
  const trackRef = useRef<HTMLDivElement>(null)
  const enhanced = useContext(EnhancedContext)
  const scroll = (direction: number) => trackRef.current?.scrollBy({ left: direction * trackRef.current.clientWidth * 0.8, behavior: "smooth" })
  return <section className="rail" aria-label={rail.label}>
    <div className="rail-head">
      <h2>{rail.label}</h2>
      <div className="rail-actions">
        {enhanced && <><Button variant="ghost" size="icon" className="rail-nav" aria-label="Scroll left" onClick={() => scroll(-1)}><CaretLeftIcon size={18} /></Button><Button variant="ghost" size="icon" className="rail-nav" aria-label="Scroll right" onClick={() => scroll(1)}><CaretRightIcon size={18} /></Button></>}
        <Link className={buttonVariants({ variant: "ghost", size: "icon" })} to={href ?? rail.href ?? `/browse/${rail.key}`} aria-label={`Browse ${rail.label}`} title="Browse"><ArrowRightIcon size={18} /></Link>
      </div>
    </div>
    <div className="rail-track" ref={trackRef}>{mixed
      ? mixed.map((entry) => <MixedCard entry={entry} key={mixedKey(entry)} />)
      : rail.items.map((item) => <PosterCard item={item} key={`${item.mediaType}-${item.tmdbId}`} />)}</div>
  </section>
}

export function Hero({ item }: { item: MediaTitle }) {
  const backdrop = tmdbImageUrl(item.backdropPath, "w780")
  return <section className="hero" aria-label="Featured">
    {backdrop && <img className="hero-img" src={backdrop} alt="" fetchPriority="high" />}
    <div className="hero-shade" />
    <div className="hero-copy">
      <h1>{item.title}</h1>
      <p className="meta"><span>{formatYear(item.releaseDate)}</span>{item.rating ? <span className="rating"><StarIcon size={12} weight="fill" aria-hidden="true" />{item.rating.toFixed(1)}</span> : null}{item.mediaType === "tv" && <TelevisionIcon size={14} aria-label="Series" />}</p>
      <div className="hero-actions">
        <Link className={buttonVariants({ variant: "solid", size: "lg" })} to={watchPath(item)} aria-label={`Play ${item.title}`} title="Play"><PlayIcon size={24} weight="fill" /></Link>
        <Link className={buttonVariants({ variant: "soft", size: "lg" })} to={detailPath(item)} aria-label={`About ${item.title}`} title="Details"><InfoIcon size={24} /></Link>
      </div>
    </div>
  </section>
}
