import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";
const host = process.env.TAURI_DEV_HOST;

/**
 * Monaco's language workers, mapped straight to the files inside
 * the installed package. Going through the package "exports" map
 * proved fragile on Windows after the 0.58 upgrade: Vite reported
 * the worker imports as unresolvable even though the files were on
 * disk. An exact alias per worker removes that indirection - the
 * specifier in src/lib/monaco.ts always lands on the real file, in
 * dev and in the production build alike. scripts/check-deps.mjs
 * verifies these files exist before dev starts.
 */
function monacoWorker(relative: string): string {
  return fileURLToPath(
    new URL(`./node_modules/monaco-editor/esm/vs/${relative}`, import.meta.url),
  );
}
const monacoWorkerAliases = [
  {
    find: /^monaco-editor\/editor\/editor\.worker\.js(\?worker)?$/,
    replacement: `${monacoWorker("editor/editor.worker.js")}$1`,
  },
  {
    find: /^monaco-editor\/language\/json\/json\.worker\.js(\?worker)?$/,
    replacement: `${monacoWorker("language/json/json.worker.js")}$1`,
  },
  {
    find: /^monaco-editor\/language\/css\/css\.worker\.js(\?worker)?$/,
    replacement: `${monacoWorker("language/css/css.worker.js")}$1`,
  },
  {
    find: /^monaco-editor\/language\/html\/html\.worker\.js(\?worker)?$/,
    replacement: `${monacoWorker("language/html/html.worker.js")}$1`,
  },
  {
    find: /^monaco-editor\/language\/typescript\/ts\.worker\.js(\?worker)?$/,
    replacement: `${monacoWorker("language/typescript/ts.worker.js")}$1`,
  },
];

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
  resolve: {
    alias: monacoWorkerAliases,
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? { protocol: "ws", host, port: 1421 }
      : undefined,
    watch: {
      // A custom ignored list replaces Vite's defaults, so the
      // defaults must be named again here. Without .git and
      // node_modules, ordinary work inside Velora's own repo -
      // opening the Git panel, a terminal git command, npm -
      // writes small files there and Vite answered with a full
      // page reload: the screen blurred and reappeared on a
      // click. Generated output and Rust build folders are the
      // same story. Only real source edits should hot-update.
      ignored: [
        "**/.git/**",
        "**/node_modules/**",
        "**/src-tauri/**",
        "**/dist/**",
        "**/target/**",
        "**/.velora/**",
        "**/test-results/**",
      ],
    },
  },
  build: {
    // Velora ships inside WebView2 / WKWebView, never an old browser,
    // so build for a modern engine and skip the modulepreload
    // polyfill. Less transform work, less code to parse at launch.
    target: "es2022",
    modulePreload: { polyfill: false },
    // VS Icons artwork ships as separate asset files, never inlined
    // as data URIs: a few hundred small SVGs inlined would bloat the
    // launch chunk with pictures the tree may never show. The chunk
    // holds only their URLs; the webview loads what a row needs.
    assetsInlineLimit: (filePath: string) =>
      filePath.includes("vscode-icons") ? false : undefined,
    // Gzip sizing every chunk only slows the build and CI; the
    // numbers that matter are measured when they are needed.
    reportCompressedSize: false,
    // Monaco is a full editor engine, so its chunk is legitimately large.
    chunkSizeWarningLimit: 6000,
  },
}));
