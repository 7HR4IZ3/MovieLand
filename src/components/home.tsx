import { useContext, useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { MagnifyingGlassIcon, PlayIcon, StarIcon, TelevisionIcon } from "@phosphor-icons/react"
import { SafeImage } from "./media"
import { watchEpisodePath } from "./episodes"
import { EnhancedContext } from "../lib/app-context"
import { animeWatchPath, getAnime } from "../lib/anime"
import { getTitle } from "../lib/catalog"
import { useContinueWatching } from "../lib/local-state"
import { cn, tmdbImageUrl } from "../lib/utils"

/** Wordmark, search field and a resume button on one line. It pins to the top and gains a backdrop once the page scrolls. */
export function TopBar({ placeholder = "Search movies, series and anime", to = "/search" }: { placeholder?: string; to?: string }) {
  const [stuck, setStuck] = useState(false)
  const entries = useContinueWatching(1)
  useEffect(() => {
    const update = () => setStuck(window.scrollY > 8)
    update()
    window.addEventListener("scroll", update, { passive: true })
    return () => window.removeEventListener("scroll", update)
  }, [])
  const resume = entries[0]
  const resumeTo = resume ? (resume.id < 0 ? animeWatchPath(-resume.id, resume.episodeNumber) : watchEpisodePath(resume.id, resume.seasonNumber, resume.episodeNumber)) : undefined
  return <header className="topbar" data-stuck={stuck}>
    <Link className="wordmark" to="/" aria-label="MovieLand home">MovieLand<i aria-hidden="true" /></Link>
    <Link className="topbar-search" to={to}><MagnifyingGlassIcon aria-hidden="true" /><span>{placeholder}</span></Link>
    {resumeTo && <Link className="topbar-resume" to={resumeTo} aria-label="Continue watching" title="Continue watching"><PlayIcon weight="fill" /></Link>}
  </header>
}

export type HeroSlide = {
  key: string
  title: string
  to: string
  backdrop?: string
  poster?: string
  tags: Array<{ kind: "star" | "series" | "text"; text: string }>
  byline?: string
}

/** Large rounded cards that peek at their neighbours and snap as they scroll. Plain links, so it works without scripts. */
export function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const enhanced = useContext(EnhancedContext)
  const track = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  function onScroll() {
    const el = track.current
    const first = el?.firstElementChild as HTMLElement | null
    if (!el || !first) return
    const step = first.offsetWidth + 14
    setIndex(Math.min(slides.length - 1, Math.max(0, Math.round(el.scrollLeft / step))))
  }
  if (!slides.length) return null
  return <section className="hero-carousel" aria-label="Featured">
    <div className="hero-track" ref={track} onScroll={onScroll}>
      {slides.map((slide) => <Link className="hero-slide" key={slide.key} to={slide.to} aria-label={slide.title}>
        <SafeImage className="hero-art hero-art-tall" src={slide.poster ?? slide.backdrop} fetchPriority="high" />
        <SafeImage className="hero-art hero-art-wide" src={slide.backdrop ?? slide.poster} fetchPriority="high" />
        <span className="hero-fade" />
        <span className="hero-info">
          <span className="hero-tags">{slide.tags.map((tag) => <span key={tag.text}>{tag.kind === "star" && <StarIcon size={12} weight="fill" aria-hidden="true" />}{tag.kind === "series" && <TelevisionIcon size={12} weight="fill" aria-hidden="true" />}{tag.text}</span>)}</span>
          <strong>{slide.title}</strong>
          {slide.byline && <span className="hero-byline">{slide.byline}</span>}
        </span>
        <span className="hero-go" aria-hidden="true"><PlayIcon size={24} weight="fill" /></span>
      </Link>)}
    </div>
    {enhanced && slides.length > 1 && <div className="hero-dots" aria-hidden="true">{slides.map((slide, i) => <i key={slide.key} className={cn(i === index && "on")} />)}</div>}
  </section>
}

type ContinueCard = { key: string; title: string; to: string; image?: string; label: string }

/** Unfinished series and anime, newest first. Titles are loaded on demand; any that cannot be loaded are skipped. */
export function ContinueRow() {
  const entries = useContinueWatching(8)
  const [cards, setCards] = useState<ContinueCard[]>([])
  useEffect(() => {
    if (!entries.length) { setCards([]); return }
    let live = true
    Promise.all(entries.map(async (entry): Promise<ContinueCard | null> => {
      const label = `S${entry.seasonNumber} · E${entry.episodeNumber}`
      try {
        if (entry.id < 0) {
          const anime = await getAnime(-entry.id)
          return anime ? { key: `a${anime.id}`, title: anime.title, to: animeWatchPath(anime.id, entry.episodeNumber), image: anime.banner ?? anime.poster, label: `Episode ${entry.episodeNumber}` } : null
        }
        const title = await getTitle("tv", entry.id)
        return title ? { key: `t${title.tmdbId}`, title: title.title, to: watchEpisodePath(title.tmdbId, entry.seasonNumber, entry.episodeNumber), image: tmdbImageUrl(title.backdropPath ?? title.posterPath, "w500"), label } : null
      } catch { return null }
    })).then((result) => { if (live) setCards(result.filter((card): card is ContinueCard => Boolean(card))) })
    return () => { live = false }
  }, [entries])
  if (!cards.length) return null
  return <section className="rail" aria-label="Continue watching">
    <div className="rail-head"><h2>Continue watching</h2></div>
    <div className="rail-track">{cards.map((card) => <Link className="cont-card" key={card.key} to={card.to} aria-label={`${card.title}, ${card.label}`}>
      <span className="cont-art"><SafeImage loading="lazy" src={card.image} /><span className="cont-play"><PlayIcon size={18} weight="fill" /></span></span>
      <span className="card-title">{card.title}</span>
      <span className="card-sub">{card.label}</span>
    </Link>)}</div>
  </section>
}
