/**
 * Remote-control ("D-pad") navigation for TV browsers such as Hisense VIDAA.
 *
 * TV remotes send arrow keys, OK (Enter) and Back. Browsers only move focus
 * with Tab, so in TV mode this module moves focus to the nearest element in
 * the pressed direction, scrolls it into view, and maps Back to closing the
 * open menu or going back a page. OK needs no help: links and buttons already
 * activate on Enter.
 *
 * Some TV browsers (Hisense VIDAA's among them) never pass the arrow keys to
 * the page: they move an on-screen mouse pointer and OK clicks. For those, TV
 * mode also highlights whatever the pointer rests on and scrolls the page, or
 * a row of cards, while the pointer rests near its edge.
 *
 * TV mode turns on for known TV user agents, or with `?tv=1` in any URL
 * (remembered on the device; `?tv=0` turns it off). Outside TV mode the
 * module does nothing, so desktop arrow-key scrolling is unchanged.
 *
 * Markup hooks:
 * - `data-tv-container`: the element is one stop (even with tabIndex -1).
 *   Its focusable children are reachable only once focus is inside it, and
 *   Back from a child returns to the container. Used by video players.
 * - `data-tv-keys="horizontal"`: Left/Right belong to the focused element
 *   (seeking a video), Up/Down still navigate.
 * - `data-tv-down="<selector>"` (and -up/-left/-right): from this element,
 *   that direction focuses the first visible match inside it.
 * - `data-tv-autofocus`: preferred first stop when nothing has focus yet.
 * - `data-tv-group`: a region such as the side navigation. Focus moves within
 *   its own region first and crosses into another only when nothing in the
 *   pressed direction is left in it.
 * - `data-tv-overlay` on a <details> menu: Back closes it while it is open.
 */

export type Direction = "up" | "down" | "left" | "right"

const STORAGE_KEY = "movieland:tv-mode"
const TV_USER_AGENT = /VIDAA|Hisense|SMART-TV|SmartTV|Tizen|Web0S|webOS|NetCast|BRAVIA|HbbTV|Opera TV|OMI\/|Android TV|GoogleTV|\bAFT[A-Z]|CrKey|PhilipsTV|Viera|AQUOS|TitanOS|Whale/i

/** Older TV engines report some keys only by code, as "Unidentified" or by a legacy name. */
const KEY_CODES: Record<number, string> = {
  13: "Enter", 8: "Backspace", 27: "Escape",
  37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown",
  461: "GoBack", 10009: "GoBack", // webOS, Tizen
  179: "MediaPlayPause", 10252: "MediaPlayPause", 415: "MediaPlay", 19: "MediaPause", 413: "MediaStop",
  417: "MediaFastForward", 412: "MediaRewind", 176: "MediaTrackNext", 425: "MediaTrackNext", 177: "MediaTrackPrevious", 424: "MediaTrackPrevious",
}
const LEGACY_NAMES: Record<string, string> = { Left: "ArrowLeft", Right: "ArrowRight", Up: "ArrowUp", Down: "ArrowDown", Esc: "Escape", MediaPlay_Pause: "MediaPlayPause" }

/** The key's standard name, filling in what older TV browsers leave out. */
export function remoteKey(event: KeyboardEvent): string {
  const key = event.key
  if (key && key !== "Unidentified") return LEGACY_NAMES[key] ?? key
  return KEY_CODES[event.keyCode] ?? key ?? ""
}

const DIRECTIONS: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" }

let tvMode = false

/** True once TV mode has been switched on in this browser session. */
export const isTvMode = () => tvMode

function detectTvMode(): boolean {
  try {
    const param = new URLSearchParams(window.location.search).get("tv")
    if (param === "1" || param === "0") window.localStorage.setItem(STORAGE_KEY, param)
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === "1" || stored === "0") return stored === "1"
  } catch { /* storage can be unavailable; fall back to the user agent */ }
  return TV_USER_AGENT.test(navigator.userAgent)
}

// ---- Candidates ---------------------------------------------------------------------------------------------------

const FOCUSABLE = "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [data-tv-container]"

function isTyping(element: Element | null): element is HTMLInputElement | HTMLTextAreaElement {
  if (element instanceof HTMLTextAreaElement) return true
  return element instanceof HTMLInputElement && !/^(range|checkbox|radio|button|submit|reset|color|file|image)$/.test(element.type)
}

function isNavigable(element: HTMLElement): boolean {
  if ((element as HTMLButtonElement).disabled) return false
  if (element.tabIndex < 0 && !element.hasAttribute("data-tv-container")) return false
  if (element.tagName === "IFRAME") return false // focus inside an iframe cannot be taken back; see iframeStageProps
  if (element.closest("[inert], [aria-hidden='true']")) return false
  const details = element.closest("details")
  if (details && !details.open && !(element.tagName === "SUMMARY" && element.parentElement === details)) return false
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return false
  return window.getComputedStyle(element).visibility !== "hidden"
}

/** Open dialogs and fullscreen players keep focus inside themselves. */
function scopeFor(active: Element | null): ParentNode {
  if (document.fullscreenElement) return document.fullscreenElement
  const modal = document.querySelector("[aria-modal='true']")
  if (modal) return modal
  return active?.closest("[role='dialog']") ?? document
}

/**
 * The nearest ancestor that scrolls sideways, such as a row of cards; also a
 * row too short to scroll yet. A box that scrolls only up and down (an
 * episode list) also reports overflow-x auto, so it must lay out as a row.
 */
function scrollRow(element: HTMLElement, includeSelf = false): HTMLElement | null {
  for (let node = includeSelf ? element : element.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (!/auto|scroll/.test(style.overflowX)) continue
    if (node.scrollWidth > node.clientWidth + 1) return node
    if (/flex/.test(style.display) && !/column/.test(style.flexDirection) && style.flexWrap === "nowrap" && node.scrollHeight <= node.clientHeight + 1) return node
  }
  return null
}

/**
 * Where an element can be reached from `active`. Items scrolled out of sight
 * in a scrolling box (a row of cards, an episode list) are reachable only by
 * moving within that box; from outside it, only their visible part counts.
 * Null when nothing of the element is visible.
 */
function reachableRect(element: HTMLElement, active: HTMLElement | null): DOMRect | null {
  const rect = element.getBoundingClientRect()
  let { left, top, right, bottom } = rect
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    if (active && node.contains(active)) break // the rest are shared with `active`
    const style = window.getComputedStyle(node)
    if (style.overflowX === "visible" && style.overflowY === "visible") continue
    const bounds = node.getBoundingClientRect()
    left = Math.max(left, bounds.left); right = Math.min(right, bounds.right)
    top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom)
  }
  if (right - left < 1 || bottom - top < 1) return null
  return new DOMRect(left, top, right - left, bottom - top)
}

type Candidate = { element: HTMLElement; rect: DOMRect }

function candidates(active: HTMLElement | null): Candidate[] {
  const scope = scopeFor(active)
  const closedContainers = Array.from(scope.querySelectorAll<HTMLElement>("[data-tv-container]")).filter((container) => !active || !container.contains(active))
  const found: Candidate[] = []
  for (const element of Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (element === active || (active && element.contains(active))) continue
    if (closedContainers.some((container) => container !== element && container.contains(element))) continue
    if (!isNavigable(element)) continue
    const rect = reachableRect(element, active)
    if (rect) found.push({ element, rect })
  }
  return found
}

// ---- Geometry -----------------------------------------------------------------------------------------------------

type Scored = { main: number; gap: number; alignment: number }

/** How far `to` lies in the pressed direction, and how far off to the side; null when it is not in that direction. */
function measure(from: DOMRect, to: DOMRect, direction: Direction): Scored | null {
  const vertical = direction === "up" || direction === "down"
  const fromCenter = vertical ? from.top + from.height / 2 : from.left + from.width / 2
  const toCenter = vertical ? to.top + to.height / 2 : to.left + to.width / 2
  let main: number
  switch (direction) {
    // Past the current centre and starting further along: this also reaches a button that sits
    // inside the current item's box, such as an episode's "…" menu or a player's fullscreen button.
    case "down": if (toCenter <= fromCenter + 1 || to.top <= from.top + 1) return null; main = to.top - from.bottom; break
    case "up": if (toCenter >= fromCenter - 1 || to.bottom >= from.bottom - 1) return null; main = from.top - to.bottom; break
    case "right": if (toCenter <= fromCenter + 1 || to.left <= from.left + 1) return null; main = to.left - from.right; break
    case "left": if (toCenter >= fromCenter - 1 || to.right >= from.right - 1) return null; main = from.left - to.right; break
  }
  main = Math.max(0, main)
  // Distance across the direction of travel: zero when the two overlap.
  const [fromStart, fromEnd, toStart, toEnd] = vertical ? [from.left, from.right, to.left, to.right] : [from.top, from.bottom, to.top, to.bottom]
  const overlap = Math.min(fromEnd, toEnd) - Math.max(fromStart, toStart)
  const gap = overlap > 0 ? 0 : -overlap
  // Leaving a wide element (a banner) for a row of small ones lands on the row's start, not its middle.
  const wide = fromEnd - fromStart > 2 * (toEnd - toStart)
  const alignment = wide ? Math.abs(toStart - fromStart) : Math.abs((fromStart + fromEnd) / 2 - (toStart + toEnd) / 2)
  return { main, gap, alignment }
}

/** Items within this distance of the nearest one in the pressed direction count as the same row (or column). */
const ROW_TOLERANCE = 24

type Found = Scored & { element: HTMLElement }

function nearest(active: HTMLElement, direction: Direction): HTMLElement | null {
  const from = active.getBoundingClientRect()
  const group = active.closest("[data-tv-group]")
  const found: Found[] = []
  for (const { element, rect } of candidates(active)) {
    const measured = measure(from, rect, direction)
    if (measured) found.push({ element, ...measured })
  }
  // Stay in the current region (page or side navigation) while it has somewhere to go.
  const inGroup = found.filter(({ element }) => element.closest("[data-tv-group]") === group)
  return choose(inGroup, active, direction) ?? choose(found, active, direction)
}

function choose(found: Found[], active: HTMLElement, direction: Direction): HTMLElement | null {
  // Items straight ahead (overlapping the current one sideways) come before items off to the side.
  // Left/Right never jump far up or down the page, and stop at the end of a row of cards.
  const horizontal = direction === "left" || direction === "right"
  const ahead = found.filter(({ gap }) => gap === 0)
  const sideways = !horizontal ? found : scrollRow(active) ? [] : found.filter(({ gap }) => gap < window.innerHeight / 4)
  const pool = ahead.length ? ahead : sideways
  if (!pool.length) return null
  // Then the nearest row wins, and within it the item best lined up with the current one; so Down
  // from a player lands on the toolbar right under it, not on a better-centred title further down.
  const nearestRow = Math.min(...pool.map(({ main }) => main))
  let best = pool[0], bestScore = Infinity
  for (const item of pool) {
    if (item.main > nearestRow + ROW_TOLERANCE) continue
    const value = item.main + item.gap * 4 + item.alignment * 0.1
    if (value < bestScore) { best = item; bestScore = value }
  }
  return best.element
}

function initial(): HTMLElement | null {
  const all = candidates(null)
  const preferred = all.find(({ element }) => element.hasAttribute("data-tv-autofocus"))
  if (preferred) return preferred.element
  const inMain = all.filter(({ element }) => element.closest("main"))
  const visible = (inMain.length ? inMain : all).filter(({ rect }) => rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth)
  visible.sort((a, b) => Math.abs(a.rect.top - b.rect.top) > 8 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left)
  return (visible[0] ?? all[0])?.element ?? null
}

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

export function focusElement(element: HTMLElement) {
  try { element.focus({ preventScroll: true }) } catch { element.focus() }
  element.scrollIntoView({ block: "center", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" })
}

// ---- Keys ---------------------------------------------------------------------------------------------------------

function activeElement(): HTMLElement | null {
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body && active !== document.documentElement ? active : null
}

/** In a text field, Left/Right move the caret until it reaches the edge. */
function caretBlocks(field: HTMLInputElement | HTMLTextAreaElement, direction: Direction) {
  if (field instanceof HTMLTextAreaElement && (direction === "up" || direction === "down")) return true
  let start: number | null = null, end: number | null = null
  try { start = field.selectionStart; end = field.selectionEnd } catch { return false } // some input types have no caret
  if (start === null || end === null) return false
  if (direction === "left") return start > 0 || end > 0
  if (direction === "right") return end < field.value.length
  return false
}

function ownsKey(element: HTMLElement, direction: Direction) {
  const horizontal = direction === "left" || direction === "right"
  if (element instanceof HTMLInputElement && element.type === "range") return horizontal
  const keys = element.getAttribute("data-tv-keys")
  return keys === "all" || (keys === "horizontal" && horizontal)
}

/**
 * Last element that had focus, and the last one outside any menu or sheet. A
 * press after focus was lost (a menu closed, taking its items with it) lights
 * one of them up again: the menu's own button, not the top of the page.
 */
let lastFocused: HTMLElement | null = null
let lastOutsideOverlay: HTMLElement | null = null
const remember = (event: FocusEvent) => {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  lastFocused = target
  const inMenu = target.tagName !== "SUMMARY" && target.closest("details[data-tv-overlay]")
  if (!inMenu && !target.closest("[role='dialog'], [aria-modal='true']")) lastOutsideOverlay = target
}
const restorable = () => [lastFocused, lastOutsideOverlay].find((element) => element?.isConnected && isNavigable(element)) ?? null

function move(event: KeyboardEvent, direction: Direction) {
  const active = activeElement()
  const restore = active ? null : restorable()
  if (restore) {
    event.preventDefault(); event.stopPropagation()
    focusElement(restore)
    return
  }
  if (active && isTyping(active) && caretBlocks(active, direction)) return
  if (active && ownsKey(active, direction)) return

  let target: HTMLElement | null = null
  const inside = active?.getAttribute(`data-tv-${direction}`)
  if (active && inside) target = Array.from(active.querySelectorAll<HTMLElement>(inside)).find(isNavigable) ?? null
  if (!target) target = active ? nearest(active, direction) : initial()

  if (target && (direction === "up" || direction === "down") && !target.closest("[data-tv-container]") && scrollFirst(target, direction)) {
    event.preventDefault(); event.stopPropagation()
    return
  }
  if (!target) return // let the browser scroll, e.g. past the end of a long page
  event.preventDefault()
  event.stopPropagation()
  focusElement(target)
}

/** A far-away next stop (below a long block of text) is approached by scrolling, so the text in between can be read. */
function scrollFirst(target: HTMLElement, direction: Direction) {
  const rect = target.getBoundingClientRect()
  const height = window.innerHeight
  const far = direction === "down" ? rect.top > height * 1.5 : rect.bottom < -height * 0.5
  if (!far) return false
  window.scrollBy({ top: (direction === "down" ? 1 : -1) * height * 0.6, behavior: reducedMotion() ? "auto" : "smooth" })
  return true
}

function overlayOpen() {
  return document.querySelector("[role='dialog'], [aria-modal='true'], details[open][data-tv-overlay]") !== null
}

/** Back: close what is open, step out of a player, leave fullscreen, then go back a page. */
function back(event: KeyboardEvent, key: string) {
  const active = activeElement()
  if (active && isTyping(active)) {
    if (key === "Backspace") return // deleting text
    event.preventDefault()
    active.blur()
    return
  }
  if (overlayOpen()) {
    if (key === "Escape") return // menus and sheets already close on Escape
    event.preventDefault()
    ;(active ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    return
  }
  const container = active?.parentElement?.closest<HTMLElement>("[data-tv-container]")
  if (container) { event.preventDefault(); focusElement(container); return }
  if (document.fullscreenElement) { event.preventDefault(); void document.exitFullscreen().catch(() => undefined); return }
  if (window.location.pathname === "/") return // let the TV leave the browser or show its own menu
  event.preventDefault()
  if (window.history.length > 1) window.history.back()
  else window.location.assign("/")
}

// ---- Remote-driven mouse pointer ----------------------------------------------------------------------------------

/** How close to an edge, in CSS pixels, the pointer must rest to scroll. */
const PAGE_EDGE = 48
const ROW_EDGE = 96

let pointer: { x: number; y: number; target: Element | null } | null = null
let edgeFrame = 0

/** The pointer is the cursor: the item under it gets the focus highlight. Players are skipped so no ring covers the video. */
function highlightUnderPointer(target: Element | null) {
  const item = target?.closest<HTMLElement>(FOCUSABLE)
  if (!item || item === document.activeElement || item.hasAttribute("data-tv-container") || !isNavigable(item)) return
  if (isTyping(document.activeElement)) return // never pull focus out of a field being typed in
  try { item.focus({ preventScroll: true }) } catch { /* engines without focus options */ }
}

function edgeSpeed(position: number, start: number, end: number, edge: number) {
  if (position < start + edge) return -(start + edge - position) / edge
  if (position > end - edge) return (position - (end - edge)) / edge
  return 0
}

/** Runs every frame while the pointer rests in an edge zone that can still scroll. */
function edgeScroll() {
  edgeFrame = 0
  if (!pointer || document.fullscreenElement) return
  let moved = false
  const vertical = edgeSpeed(pointer.y, 0, window.innerHeight, PAGE_EDGE)
  if (vertical) {
    const before = window.scrollY
    window.scrollBy(0, Math.round(vertical * 12))
    moved = window.scrollY !== before
  }
  const row = pointer.target instanceof HTMLElement ? scrollRow(pointer.target, true) : null
  if (row) {
    const bounds = row.getBoundingClientRect()
    const sideways = edgeSpeed(pointer.x, bounds.left, bounds.right, ROW_EDGE)
    if (sideways) {
      const before = row.scrollLeft
      row.scrollLeft += Math.round(sideways * 12)
      moved = moved || row.scrollLeft !== before
    }
  }
  if (moved) edgeFrame = window.requestAnimationFrame(edgeScroll)
}

function onPointerMove(event: MouseEvent) {
  pointer = { x: event.clientX, y: event.clientY, target: event.target instanceof Element ? event.target : null }
  highlightUnderPointer(pointer.target)
  if (!edgeFrame) edgeFrame = window.requestAnimationFrame(edgeScroll)
}

function onPointerLeave(event: MouseEvent) {
  if (event.relatedTarget) return // still inside the page
  pointer = null
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
  const key = remoteKey(event)
  const direction = DIRECTIONS[key]
  if (direction) { move(event, direction); return }
  if (key === "GoBack" || key === "Escape" || key === "Backspace") back(event, key)
}

/**
 * Turns on TV mode when this browser is a TV (or `?tv=1` was used). Call once
 * in the browser. Returns a cleanup function.
 */
export function installTvNavigation(): () => void {
  tvMode = detectTvMode()
  const root = document.documentElement
  root.setAttribute("data-app-ready", "1") // read by the ?tvdebug=1 overlay in index.html
  root.classList.toggle("tv", tvMode)
  if (!tvMode) return () => undefined
  // Capture phase: runs before page and player handlers, so a key used for navigation is not also used to seek.
  window.addEventListener("keydown", onKeyDown, true)
  document.addEventListener("focusin", remember)
  // mousemove rather than pointermove: older TV engines only have mouse events.
  document.addEventListener("mousemove", onPointerMove, { passive: true })
  document.addEventListener("mouseout", onPointerLeave)
  return () => {
    window.removeEventListener("keydown", onKeyDown, true)
    document.removeEventListener("focusin", remember)
    document.removeEventListener("mousemove", onPointerMove)
    document.removeEventListener("mouseout", onPointerLeave)
    window.cancelAnimationFrame(edgeFrame)
    edgeFrame = 0
    pointer = null
    root.classList.remove("tv")
  }
}

/**
 * Props for the box around a third-party iframe player. Focus that enters a
 * cross-origin iframe cannot be pulled back by this page, so arrow keys never
 * move into it; OK on the box hands the remote to the embedded player.
 */
export const iframeStageProps = {
  tabIndex: -1,
  "data-tv-container": "",
  "data-tv-autofocus": "",
  onKeyDown(event: { key: string; keyCode: number; currentTarget: HTMLElement; target: EventTarget; preventDefault(): void }) {
    if (event.target !== event.currentTarget || !(event.key === "Enter" || event.keyCode === 13)) return
    const frame = event.currentTarget.querySelector("iframe")
    if (!frame) return
    event.preventDefault()
    frame.focus()
    try { frame.contentWindow?.focus() } catch { /* cross-origin: focusing the element is enough */ }
  },
} as const
