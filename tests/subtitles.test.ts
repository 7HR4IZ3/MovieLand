import { expect, test } from "bun:test"
import { parseSubtitles, toWebVtt } from "../src/lib/subtitles"

test("ASS keeps spoken lines and drops signs and drawings", () => {
  const ass = `[Script Info]\nTitle: x\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}Hello, world\\Nsecond\nDialogue: 0,0:00:04.00,0:00:05.00,Sign,,0,0,0,,{\\pos(10,10)}SIGN\nDialogue: 0,0:00:06.00,0:00:05.00,Default,,0,0,0,,bad range`
  expect(parseSubtitles(ass)).toEqual([{ start: 1500, end: 3000, text: "Hello, world\nsecond" }])
})
test("WebVTT with settings, tags and BOM round-trips", () => {
  const vtt = `﻿WEBVTT\r\n\r\n1\r\n00:01.000 --> 00:02.500 align:start\r\n<i>Hi &amp; bye</i>\r\n`
  const cues = parseSubtitles(vtt)
  expect(cues).toEqual([{ start: 1000, end: 2500, text: "Hi & bye" }])
  expect(toWebVtt(cues)).toBe("WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHi &amp; bye\n")
})
