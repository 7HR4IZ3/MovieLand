import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Production SSR bundles inline every dependency, so the Vercel function never resolves
  // packages from node_modules (its file tracer can miss files that packages load at runtime).
  ssr: { noExternal: command === "build" ? true : ["convex"] },
  build: {
    target: "es2022",
    rollupOptions: { input: "index.html" },
    outDir: "dist/client",
  },
}))
