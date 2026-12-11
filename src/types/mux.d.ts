declare module "mux.js" {
  type Transmuxer = {
    on(event: "data", listener: (segment: { initSegment: Uint8Array; data: Uint8Array }) => void): void
    push(data: Uint8Array): void
    flush(): void
  }
  const muxjs: { mp4: { Transmuxer: new (options?: { remux?: boolean; keepOriginalTimestamps?: boolean }) => Transmuxer } }
  export default muxjs
}
