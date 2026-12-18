import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Production SSR bundles inline every dependency, so the Vercel function never resolves
  // packages from node_modules (its file tracer can miss files that packages load at runtime).
  ssr: { noExternal: command === "build" ? true : ["convex"] },
  build: {
    // Older engines in TV browsers (VIDAA, Tizen, webOS) cannot parse newer syntax; esbuild rewrites it.
    target: ["es2019", "chrome69", "safari13", "firefox68"],
    rollupOptions: { input: "index.html" },
    outDir: "dist/client",
  },
}))
