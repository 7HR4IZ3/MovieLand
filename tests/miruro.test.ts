import { describe, expect, test } from "bun:test"
import { evaluateState, literalAfter } from "../convex/lib/js-state"
import { chooseShow, parseDownloadLinks, parseEpisodes, parseMedia, parseSearch, type MiruroShow } from "../convex/lib/miruro"


describe("JS state reader", () => {
  test("reads unquoted keys, escapes and JS shorthands", () => {
    expect(literalAfter(`x items:[{id:"a\\u0041",n:1.5,ok:!0,no:!1,v:void 0}]`, "items:")).toEqual([{ id: "aA", n: 1.5, ok: true, no: false, v: null }])
  })
  test("resolves hoisted names assigned before return", () => {
    const html = `<script>(function(a,b){a[0]={tracks:[{track:"sub"}]};b.x="y";return {tracks:a,extra:b}}(Array(1),{}))</script>`
    expect(evaluateState(html, "tracks:[")).toEqual({ tracks: [{ tracks: [{ track: "sub" }] }], extra: { x: "y" } })
  })
  test("returns undefined when the anchor is absent", () => { expect(evaluateState("<script></script>", "tracks:[")).toBeUndefined() })
})

describe("Miruro parsing", () => {
  test("search reads AniList ids and dub availability", () => {
    const shows = parseSearch(`items:[{id:"m1",title:{english:"One Piece"},episode_counts:{dub:3},external_ids:{anilist:["21"]}},{id:"m2",title:{},external_ids:{}}]`)
    expect(shows[0]).toMatchObject({ id: "m1", anilistId: 21, hasDub: true })
    expect(shows[1].anilistId).toBeUndefined()
  })
  test("never picks a show whose AniList id is a different one", () => {
    const results: MiruroShow[] = [{ id: "sequel", title: { english: "One Piece 2" }, anilistId: 99, hasDub: false }]
    expect(chooseShow(21, ["One Piece 2"], results)).toBeUndefined()
    expect(chooseShow(99, [], results)?.id).toBe("sequel")
  })
  test("episodes are de-duplicated and sorted", () => {
    const html = `<script>(function(a){return {eps:[{number:2,airDate:"x",title:"B"},{number:1,airDate:"x",title:"A"},{number:1,airDate:"x",title:"dup"}]}}(Array(1)))</script>`
    expect(parseEpisodes(html).map((e) => e.title)).toEqual(["A", "B"])
  })
  test("media prefers soft subs, orders providers, and classifies skips", () => {
    const html = `<script>(function(a){return {tracks:[{track:"sub",providers:[{provider:"hard",servers:[{server:"s",streams:[{url:"https://h/x.m3u8"}]}]}]},{track:"ssub",providers:[{provider:"b",servers:[{server:"s",headers:{Referer:"r"},streams:[{url:"https://b/x.m3u8",format:"hls"}]}],skipTimes:[{kind:"op",start:0,end:90},{kind:"ending",start:1300,end:1400},{kind:"weird",start:5,end:5}]},{provider:"a",servers:[{server:"s",streams:[{url:"https://a/x.m3u8"}]}]}]}],providerOrder:["a","b"]}}(Array(1)))</script>`
    const media = parseMedia(html, "sub")!
    expect(media.hardSub).toBe(false)
    expect(media.streams.map((s) => s.provider)).toEqual(["a", "b"])
    expect(media.streams[1].headers).toEqual({ Referer: "r" })
    expect(media.streams[1].skipTimes).toEqual([{ kind: "intro", start: 0, end: 90 }, { kind: "outro", start: 1300, end: 1400 }])
    expect(parseMedia(html, "dub")).toBeNull()
  })
})

describe("download links", () => {
  const html = `<script>(function(a){return {tracks:[{track:"ssub",providers:[{provider:"sun",servers:[{server:"s",streams:[{url:"https://h/x.m3u8",format:"hls"}]}],downloads:[{url:"https://ultra.example/d/1",quality:null,size:null,fansub:null},{url:"http://insecure.example/d/2"}]}]},{track:"sub",providers:[{provider:"knob",servers:[{server:"k",streams:[{url:"https://cdn.example/sd",format:"mp4",quality:"SD"},{url:"https://cdn.example/hd",format:"mp4",quality:"HD"},{url:"javascript:alert(1)",format:"mp4"}]}],downloads:[]}]},{track:"dub",providers:[{provider:"sun",servers:[],downloads:[{url:"https://ultra.example/d/dub"}]}]}]}}(Array(1)))</script>`
  test("lists direct files best-quality first, then pages, https only", () => {
    expect(parseDownloadLinks(html, "sub").map((l) => `${l.kind}:${l.url}`)).toEqual(["file:https://cdn.example/hd", "file:https://cdn.example/sd", "page:https://ultra.example/d/1"])
  })
  test("dub only returns dub links", () => {
    expect(parseDownloadLinks(html, "dub").map((l) => l.url)).toEqual(["https://ultra.example/d/dub"])
  })
})
