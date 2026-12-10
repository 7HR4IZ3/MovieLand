import { Link } from "react-router-dom"
import { EpisodeGrid } from "./episode-grid"
import { EpisodeListSkeleton } from "./states"
import type { WatchedController } from "../lib/local-state"
import type { MediaTitle, Season } from "../lib/types"
import { cn, tmdbImageUrl } from "../lib/utils"
import type { VideoServer } from "../lib/video"

type EpisodeBrowserProps = {
  title: MediaTitle
  season: Season | null
  loading?: boolean
  seasonNumber: number
  /** Episode currently playing; omit on the details page. */
  episodeNumber?: number
  /** Set when the URL names a server explicitly, so links keep it. */
  server?: VideoServer
  /** Episodes already opened on this device, with the controls the details sheet uses. */
  watched: WatchedController
  watchMode?: boolean
}

export function watchEpisodePath(tmdbId: number, seasonNumber: number, episodeNumber: number, server?: VideoServer) {
  return `/watch/series/${tmdbId}?season=${seasonNumber}&episode=${episodeNumber}${server ? `&server=${server}` : ""}`
}

/**
 * Season chips and episodes. Everything is a plain link, so switching
 * season or episode works without client scripts.
 */
export function EpisodeBrowser({ title, season, loading = false, seasonNumber, episodeNumber, server, watched, watchMode = false }: EpisodeBrowserProps) {
  const seasons = title.seasons ?? []
  const seasonLink = (next: number) => watchMode ? watchEpisodePath(title.tmdbId, next, 1, server) : `?season=${next}`

  return <section className={cn("episodes", watchMode && "episodes-watch")} aria-busy={loading} aria-label="Episodes">
    {seasons.length > 1 && <nav className="seasons" aria-label="Seasons">
      {seasons.map((item) => {
        const active = item.seasonNumber === seasonNumber
        return <Link key={item.seasonNumber} className={cn("season-chip", active && "active")} to={seasonLink(item.seasonNumber)} replace={!watchMode} aria-label={item.name} title={item.name} aria-current={active ? "true" : undefined}>{item.seasonNumber === 0 ? "SP" : item.seasonNumber}</Link>
      })}
    </nav>}
    {loading ? <EpisodeListSkeleton /> : !season ? <p className="muted-note">Episodes are unavailable right now.</p> :
      <EpisodeGrid
        heading={title.title}
        layout={watchMode ? "list" : "grid"}
        seasonNumber={seasonNumber}
        current={watchMode ? episodeNumber : undefined}
        watched={watched}
        episodes={season.episodes.map((item) => ({
          number: item.episodeNumber, title: item.name, image: tmdbImageUrl(item.stillPath, "w342"), runtime: item.runtime,
          airDate: item.airDate, overview: item.overview, rating: item.voteAverage, to: watchEpisodePath(title.tmdbId, seasonNumber, item.episodeNumber, server),
        }))} />}
  </section>
}
