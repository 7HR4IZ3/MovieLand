/**
 * The few newer built-ins the app bundle calls, for older engines in TV
 * browsers. Syntax is lowered by the build target in vite.config.ts; these
 * fill in functions it cannot rewrite. Each is installed only when missing.
 */

if (!String.prototype.replaceAll) {
  Object.defineProperty(String.prototype, "replaceAll", {
    configurable: true, writable: true,
    value(this: string, search: string | RegExp, replacement: string) {
      if (search instanceof RegExp) return this.replace(search, replacement)
      return this.split(search).join(replacement)
    },
  })
}

if (!Object.fromEntries) {
  Object.defineProperty(Object, "fromEntries", {
    configurable: true, writable: true,
    value(entries: Iterable<readonly [PropertyKey, unknown]>) {
      const result: Record<PropertyKey, unknown> = {}
      for (const [key, value] of entries) result[key] = value
      return result
    },
  })
}

if (typeof queueMicrotask !== "function") {
  Object.defineProperty(window, "queueMicrotask", {
    configurable: true, writable: true,
    value: (callback: () => void) => { void Promise.resolve().then(callback) },
  })
}

export {}
