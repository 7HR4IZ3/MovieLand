/** Subtitle readers ported from animeland's Vtt.kt. Any supported format is converted to WebVTT for the <track> element. */
export type Cue = { start: number; end: number; text: string }

const TIME = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/
const lines = (text: string) => text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n")
const ms = (h: string | undefined, m: string, s: string, frac: string) => Number(h ?? 0) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1000 + Number(frac.padEnd(3, "0"))

function vttTime(value: string) {
  const m = TIME.exec(value.trim())
  return m ? ms(m[1], m[2], m[3], m[4]) : null
}

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")

/** WebVTT and SRT. Cue settings, NOTE/STYLE blocks and identifiers are tolerated; malformed cues are skipped. */
export function parseVtt(text: string): Cue[] {
  const all = lines(text), cues: Cue[] = []
  for (let i = 0; i < all.length; i++) {
    if (!all[i].includes("-->")) continue
    const [a, b] = all[i].split("-->")
    const start = vttTime(a), end = vttTime(b.trim().split(" ")[0])
    const body: string[] = []
    while (++i < all.length && all[i].trim()) body.push(all[i])
    const clean = decode(body.join("\n").replace(/<[^>]*>/g, "")).trim()
    if (start !== null && end !== null && end > start && clean) cues.push({ start, end, text: clean })
  }
  return cues.sort((x, y) => x.start - y.start)
}

/** Advanced SubStation Alpha. Only spoken lines are kept: styling, drawings and on-screen sign placements are dropped. */
export function parseAss(text: string): Cue[] {
  let format = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"]
  let inEvents = false
  const cues: Cue[] = []
  const time = (v: string) => { const m = /^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(v.trim()); return m ? ms(m[1], m[2], m[3], m[4]) : null }
  for (const raw of lines(text)) {
    const l = raw.trim()
    if (l.startsWith("[")) { inEvents = l.toLowerCase() === "[events]"; continue }
    if (!inEvents) continue
    if (/^format:/i.test(l)) { format = l.slice(l.indexOf(":") + 1).split(",").map((p) => p.trim().toLowerCase()); continue }
    if (!/^dialogue:/i.test(l)) continue
    const rest = l.slice(l.indexOf(":") + 1).trimStart()
    const parts: string[] = []
    let from = 0
    while (parts.length < format.length - 1) { const at = rest.indexOf(",", from); if (at < 0) break; parts.push(rest.slice(from, at)); from = at + 1 }
    parts.push(rest.slice(from))
    if (parts.length < format.length) continue
    const start = time(parts[format.indexOf("start")] ?? ""), end = time(parts[format.indexOf("end")] ?? ""), body = parts[format.indexOf("text")]
    if (start === null || end === null || body === undefined || end <= start) continue
    const overrides = (body.match(/\{[^}]*\}/g) ?? []).join("")
    if (/\\pos\(|\\move\(|\\p[1-9]/.test(overrides)) continue
    const clean = body.replace(/\{[^}]*\}/g, "").replace(/\\N|\\n/g, "\n").replace(/\\h/g, " ").trim()
    if (clean) cues.push({ start, end, text: clean })
  }
  return cues.sort((x, y) => x.start - y.start)
}

export const parseSubtitles = (text: string) => text.slice(0, 400).includes("[Script Info]") || text.includes("[Events]") ? parseAss(text) : parseVtt(text)

const stamp = (t: number) => `${String(Math.floor(t / 3_600_000)).padStart(2, "0")}:${String(Math.floor(t / 60_000) % 60).padStart(2, "0")}:${String(Math.floor(t / 1000) % 60).padStart(2, "0")}.${String(t % 1000).padStart(3, "0")}`

export function toWebVtt(cues: Cue[]) {
  return `WEBVTT\n\n${cues.map((cue) => `${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}`).join("\n\n")}\n`
}
