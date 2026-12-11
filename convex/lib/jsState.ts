/**
 * Reads the JavaScript literals a SvelteKit page embeds as its state (ported from animeland's JsState.kt).
 * It never executes the page's script: it only parses data. Handles unquoted keys, JS string escapes, `!0`/`!1`,
 * `void 0`, `Array(n)` and names that refer to values hoisted into the wrapper function's arguments.
 */

export class JsParseError extends Error {}

class Ref { constructor(readonly name: string) {} }

type Value = unknown

class Reader {
  constructor(private readonly s: string, public pos = 0) {}

  private fail(what: string): never {
    throw new JsParseError(`${what} at ${this.pos} near "${this.s.slice(this.pos, this.pos + 40).replace(/\n/g, " ")}"`)
  }

  skipWs() { while (this.pos < this.s.length && /\s/.test(this.s[this.pos])) this.pos++ }

  peek(): string | undefined { this.skipWs(); return this.s[this.pos] }

  expect(c: string) { if (this.peek() !== c) this.fail(`expected '${c}'`); this.pos++ }

  ident(): string {
    this.skipWs()
    const start = this.pos
    while (this.pos < this.s.length && /[A-Za-z0-9_$]/.test(this.s[this.pos])) this.pos++
    if (this.pos === start || /\d/.test(this.s[start])) { this.pos = start; this.fail("expected a name") }
    return this.s.slice(start, this.pos)
  }

  string(): string {
    const quote = this.s[this.pos++]
    let out = ""
    for (;;) {
      if (this.pos >= this.s.length) this.fail("unterminated string")
      const c = this.s[this.pos]
      if (c === quote) { this.pos++; return out }
      if (c !== "\\") { out += c; this.pos++; continue }
      const n = this.s[this.pos + 1]
      if (n === "u") { out += String.fromCharCode(parseInt(this.s.slice(this.pos + 2, this.pos + 6), 16)); this.pos += 6 }
      else if (n === "x") { out += String.fromCharCode(parseInt(this.s.slice(this.pos + 2, this.pos + 4), 16)); this.pos += 4 }
      else { out += ({ n: "\n", t: "\t", r: "\r", b: "\b", "0": "\0" } as Record<string, string>)[n] ?? n; this.pos += 2 }
    }
  }

  private number(): number {
    const start = this.pos
    if (this.s[this.pos] === "-") this.pos++
    while (this.pos < this.s.length && (/[\d.eE]/.test(this.s[this.pos]) || (/[+-]/.test(this.s[this.pos]) && /[eE]/.test(this.s[this.pos - 1])))) this.pos++
    const n = Number(this.s.slice(start, this.pos))
    if (Number.isNaN(n)) this.fail("bad number")
    return n
  }

  value(): Value {
    const c = this.peek()
    if (c === undefined) this.fail("unexpected end")
    if (c === "{") return this.obj()
    if (c === "[") return this.arr()
    if (c === '"' || c === "'") return this.string()
    if (c === "!") { this.pos++; return !this.value() }
    if (c === "-" || /\d/.test(c)) return this.number()
    const name = this.ident()
    switch (name) {
      case "true": return true
      case "false": return false
      case "null": case "undefined": case "NaN": case "Infinity": return null
      case "void": this.value(); return null
      case "Array":
        if (this.peek() === "(") { this.pos++; const n = Number(this.value()) || 0; this.expect(")"); return new Array(n).fill(null) }
        return new Ref(name)
      case "new": { // `new Date(…)`: nothing needed here is evaluated, so skip the call
        this.ident(); this.expect("(")
        let depth = 1
        while (depth > 0) {
          if (this.pos >= this.s.length) this.fail("unterminated call")
          const ch = this.s[this.pos]
          if (ch === '"' || ch === "'") { this.string(); continue }
          if (ch === "(") depth++
          else if (ch === ")") depth--
          this.pos++
        }
        return null
      }
      default: return new Ref(name)
    }
  }

  private obj(): Record<string, Value> {
    this.expect("{")
    const out: Record<string, Value> = {}
    for (;;) {
      if (this.peek() === "}") { this.pos++; return out }
      const p = this.peek()
      const key = p === '"' || p === "'" ? this.string() : /\d/.test(this.s[this.pos]) ? String(this.value()) : this.ident()
      this.expect(":")
      out[key] = this.value()
      if (this.peek() === ",") this.pos++
    }
  }

  private arr(): Value[] {
    this.expect("[")
    const out: Value[] = []
    for (;;) {
      if (this.peek() === "]") { this.pos++; return out }
      out.push(this.value())
      if (this.peek() === ",") this.pos++
    }
  }
}

function resolve(v: Value, vars: Record<string, Value>, depth: number): unknown {
  if (depth > 64) return null
  if (v instanceof Ref) return resolve(vars[v.name], vars, depth + 1)
  if (Array.isArray(v)) return v.map((item) => resolve(item, vars, depth + 1))
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, resolve(item, vars, depth + 1)]))
  return v
}

/** The value of the literal that starts right after `anchor` (like `items:` then `[ … ]`), or undefined when absent. */
export function literalAfter(html: string, anchor: string): unknown {
  const at = html.indexOf(anchor)
  if (at < 0) return undefined
  return resolve(new Reader(html, at + anchor.length).value(), {}, 0)
}

function assign(root: Value, path: Array<string | number>, value: Value) {
  let node = root as any
  for (const key of path.slice(0, -1)) node = node?.[key]
  if (node === null || typeof node !== "object") throw new JsParseError("assignment target is not an object")
  node[path[path.length - 1]] = value
}

/**
 * The state of the page script that contains `anchor`. SvelteKit writes it as
 * `(function(a,b…){a[0]={…};e.vtt="…";return [state]}(Array(1), …))`: this reads the assignments, then the
 * returned state, and resolves the hoisted names. Undefined when the anchor or its script has another shape.
 */
export function evaluateState(html: string, anchor: string): unknown {
  const a = html.indexOf(anchor)
  if (a < 0) return undefined
  const scriptStart = html.lastIndexOf("<script", a)
  const scriptEndRaw = html.indexOf("</script>", a)
  const scriptEnd = scriptEndRaw < 0 ? html.length : scriptEndRaw
  const fn = html.lastIndexOf("(function(", a)
  if (fn < scriptStart) return undefined
  const paramsEnd = html.indexOf("){", fn)
  if (paramsEnd < 0) return undefined
  const params = html.slice(fn + "(function(".length, paramsEnd).split(",").map((p) => p.trim()).filter(Boolean)
  const bodyStart = paramsEnd + 2
  const argsMarker = html.lastIndexOf("}(", scriptEnd)
  if (argsMarker < bodyStart) return undefined
  const body = html.slice(bodyStart, argsMarker + 1)

  const vars: Record<string, Value> = {}
  const args = new Reader(html.slice(argsMarker + 2, scriptEnd))
  for (const name of params) { vars[name] = args.value(); if (args.peek() === ",") args.pos++ }

  const r = new Reader(body)
  for (;;) {
    r.skipWs()
    if (body.startsWith("return", r.pos)) { r.pos += "return".length; break }
    const name = r.ident()
    const path: Array<string | number> = []
    for (;;) {
      const c = r.peek()
      if (c === "[") { r.pos++; path.push(Number(r.value())); r.expect("]") }
      else if (c === ".") { r.pos++; path.push(r.ident()) }
      else break
    }
    if (!path.length) throw new JsParseError(`statement without a target near ${name}`)
    r.expect("=")
    assign(vars[name], path, r.value())
    if (r.peek() === ";" || r.peek() === ",") r.pos++
  }
  return resolve(r.value(), vars, 0)
}
