import { defineConfig } from "vite"

export default defineConfig({
  define: {
    __CRAFTCODE_DOWNLOAD_URL__: JSON.stringify(process.env.CRAFTCODE_DOWNLOAD_URL || "/downloads/CraftCode-win-x64.exe"),
    __CRAFTCODE_PORTABLE_URL__: JSON.stringify(process.env.CRAFTCODE_PORTABLE_URL || "/downloads/CraftCode-win-x64-portable.zip"),
  },
  build: {
    sourcemap: false,
    target: "es2022",
  },
})
