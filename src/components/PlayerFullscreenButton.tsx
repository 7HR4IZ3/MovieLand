import { useEffect, useState, type RefObject } from "react"
import { ArrowsInIcon, ArrowsOutIcon } from "@phosphor-icons/react"
import { Button } from "./ui/button"

export function PlayerFullscreenButton({ target, onError }: { target: RefObject<HTMLDivElement | null>; onError: (message: string) => void }) {
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener("fullscreenchange", update)
    return () => document.removeEventListener("fullscreenchange", update)
  }, [])
  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (target.current?.requestFullscreen) await target.current.requestFullscreen()
      else onError("Fullscreen is unavailable in this player. Try the video's own fullscreen control.")
    } catch { onError("Could not enter fullscreen. Try the video's own fullscreen control.") }
  }
  return <Button className="player-fullscreen" variant="soft" size="icon" aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} title={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggle}>{fullscreen ? <ArrowsInIcon /> : <ArrowsOutIcon />}</Button>
}
