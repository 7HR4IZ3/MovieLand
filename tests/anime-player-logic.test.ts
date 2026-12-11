import { expect, test } from "bun:test"
import { activeCues, activeSkip, bufferedFractions, dragSeekDelta, tapZone, upNextFrom } from "../src/lib/anime-player-logic"

test("buffered ranges become clamped fractions", () => {
  expect(bufferedFractions([[0, 30], [60, 130]], 120)).toEqual([[0, 0.25], [0.5, 1]])
  expect(bufferedFractions([[0, 10]], 0)).toEqual([])
})

test("cues are matched in milliseconds with a subtitle offset", () => {
  const cues = [{ start: 1000, end: 2000, text: "a" }, { start: 2000, end: 3000, text: "b" }]
  expect(activeCues(cues, 1.5).map((cue) => cue.text)).toEqual(["a"])
  expect(activeCues(cues, 2).map((cue) => cue.text)).toEqual(["b"])
  // Subtitles delayed by 1 s: at 2.5 s the first cue is showing.
  expect(activeCues(cues, 2.5, 1).map((cue) => cue.text)).toEqual(["a"])
})

test("up next starts at a late outro, else 30 s before the end", () => {
  expect(upNextFrom([{ kind: "outro", start: 1300, end: 1390 }], 1440)).toBe(1300)
  expect(upNextFrom([{ kind: "outro", start: 100, end: 190 }], 1440)).toBe(1410)
  expect(upNextFrom([], 30)).toBe(Number.POSITIVE_INFINITY)
})

test("touch gestures", () => {
  expect(tapZone(10, 100)).toBe("back")
  expect(tapZone(50, 100)).toBe("center")
  expect(tapZone(90, 100)).toBe("forward")
  expect(dragSeekDelta(200, 400, 1440)).toBe(45)
  expect(dragSeekDelta(-400, 400, 60)).toBe(-60)
  expect(activeSkip([{ kind: "intro", start: 10, end: 100 }], 50)?.kind).toBe("intro")
  expect(activeSkip([{ kind: "intro", start: 10, end: 100 }], 50, false)).toBeUndefined()
})
