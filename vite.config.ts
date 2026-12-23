import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

/**
 * Font packages ship every face twice: woff2, which WebView2 and
 * every modern browser use, and a woff fallback for old browsers
 * Velora never runs in. The fallback files were about 9 MB of the
 * bundle that nothing ever loaded, so drop the woff source from
 * font CSS and let only woff2 ship. Smaller installer, faster
 * updates, same fonts on screen.
 */
function woff2OnlyFonts(): Plugin {
  return {
    name: "velora-woff2-only-fonts",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes(".css")) return null;
      const trimmed = code.replace(
        /,\s*url\([^)]*\.woff(?:\?[^)]*)?\)\s*format\(['"]woff['"]\)/g,
        "",
      );
      return trimmed === code ? null : trimmed;
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [woff2OnlyFonts(), react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? { protocol: "ws", host, port: 1421 }
      : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    // Monaco is a full editor engine, so its chunk is legitimately large.
    chunkSizeWarningLimit: 6000,
  },
}));
