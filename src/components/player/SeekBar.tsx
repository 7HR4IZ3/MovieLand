import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { clamp, formatClock, type SkipTime } from "../../lib/anime-player-logic"

type Props = {
  time: number
  duration: number
  buffered: Array<[number, number]>
  skips: SkipTime[]
  /** Called continuously while dragging, with the time under the pointer. */
  onScrub: (time: number | null) => void
  onSeek: (time: number) => void
}

/** Seek bar with buffered stretches, intro/outro marks, a hover time and pointer dragging. */
export function SeekBar({ time, duration, buffered, skips, onScrub, onSeek }: Props) {
  const bar = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const shown = drag ?? time
  const fraction = duration > 0 ? clamp(shown / duration, 0, 1) : 0

  const at = (clientX: number) => {
    const rect = bar.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || !(duration > 0)) return 0
    return clamp((clientX - rect.left) / rect.width, 0, 1) * duration
  }

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (!(duration > 0)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const value = at(event.clientX)
    setDrag(value); onScrub(value)
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const value = at(event.clientX)
    if (event.pointerType === "mouse") setHover(value)
    if (drag !== null) { setDrag(value); onScrub(value) }
  }
  const up = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return
    const value = at(event.clientX)
    setDrag(null); onScrub(null); onSeek(value)
  }
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -5 : event.key === "ArrowRight" || event.key === "ArrowUp" ? 5 : 0
    if (event.key === "Home") onSeek(0)
    else if (event.key === "End") onSeek(Math.max(0, duration - 1))
    else if (step) onSeek(clamp(time + step, 0, duration))
    else return
    event.preventDefault(); event.stopPropagation()
  }

  const tip = drag ?? hover
  const tipLeft = duration > 0 && tip !== null ? clamp(tip / duration, 0, 1) * 100 : 0

  return <div className="vp-seek" data-dragging={drag !== null || undefined}
    ref={bar} role="slider" tabIndex={0} data-tv-keys="horizontal" aria-label="Seek" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(shown)} aria-valuetext={`${formatClock(shown)} of ${formatClock(duration)}`}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(null)} onKeyDown={key}>
    <div className="vp-seek-track">
      {buffered.map(([start, end], index) => <span key={index} className="vp-seek-buffer" style={{ left: `${start * 100}%`, width: `${(end - start) * 100}%` }} />)}
      {duration > 0 && skips.filter((skip) => skip.kind === "intro" || skip.kind === "outro").map((skip) => <span key={`${skip.kind}${skip.start}`} className="vp-seek-mark" style={{ left: `${clamp(skip.start / duration, 0, 1) * 100}%`, width: `${clamp((skip.end - skip.start) / duration, 0, 1) * 100}%` }} />)}
      <span className="vp-seek-fill" style={{ width: `${fraction * 100}%` }} />
    </div>
    <span className="vp-seek-thumb" style={{ left: `${fraction * 100}%` }} />
    {tip !== null && duration > 0 && <span className="vp-seek-tip" style={{ left: `clamp(24px, ${tipLeft}%, calc(100% - 24px))` }}>{formatClock(tip)}</span>}
  </div>
}
