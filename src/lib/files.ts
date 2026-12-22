import type { FileNode } from "./types";

/** Path helpers that treat Windows and POSIX separators the same way. */

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function relativePath(root: string, path: string): string {
  const normalisedRoot = root.replace(/[\\/]+$/, "");
  const inside =
    path.toLowerCase().startsWith(normalisedRoot.toLowerCase())
      ? path.slice(normalisedRoot.length).replace(/^[\\/]+/, "")
      : path;
  return inside.replace(/\\/g, "/");
}

export function parentSegments(root: string, path: string): string[] {
  const relative = relativePath(root, path);
  const parts = relative.split("/").filter(Boolean);
  return parts.slice(0, -1);
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

const LANGUAGE_BY_NAME: Record<string, string> = {
  dockerfile: "dockerfile",
  "dockerfile.dev": "dockerfile",
  makefile: "plaintext",
  ".gitignore": "plaintext",
  ".gitattributes": "plaintext",
  ".env": "ini",
  ".env.example": "ini",
  ".editorconfig": "ini",
  "cargo.toml": "toml",
  "cargo.lock": "toml",
  "tsconfig.json": "json",
  license: "plaintext",
};

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  rs: "rust",
  toml: "toml",
  py: "python",
  rb: "ruby",
  go: "go",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  vue: "html",
  svelte: "html",
  md: "markdown",
  mdx: "markdown",
  yml: "yaml",
  yaml: "yaml",
  xml: "xml",
  svg: "xml",
  sql: "sql",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "powershell",
  bat: "bat",
  cmd: "bat",
  ini: "ini",
  env: "ini",
  asm: "plaintext",
  s: "plaintext",
  graphql: "graphql",
  gql: "graphql",
  lua: "lua",
  r: "r",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  scala: "scala",
  pl: "perl",
  dockerfile: "dockerfile",
  txt: "plaintext",
  lock: "plaintext",
};

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"]);

/** Raster images Velora shows in the viewer. SVG stays editable text. */
export function isImageFile(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(name));
}

const LICENSE_NAMES = new Set([
  "license",
  "licence",
  "license.md",
  "licence.md",
  "license.txt",
  "licence.txt",
  "copying",
  "copying.md",
  "copying.txt",
  "notice",
  "notice.md",
  "notice.txt",
  "unlicense",
  "unlicense.md",
  "unlicense.txt",
]);

/** Licence files Velora opens with a readable preview, GitHub-style. */
export function isLicenseFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (LICENSE_NAMES.has(lower)) return true;
  return /^(license|licence|copying)[-_.].+$/.test(lower);
}

/** Extension language packs: file extension -> Monaco language id. */
let extensionLanguages: Record<string, string> = {};
export function setExtensionLanguages(map: Record<string, string>): void {
  extensionLanguages = map;
}

export function languageFor(name: string): string {
  const lower = name.toLowerCase();
  const fromExtension = extensionLanguages[extensionOf(lower)];
  if (fromExtension) return fromExtension;
  if (LANGUAGE_BY_NAME[lower]) return LANGUAGE_BY_NAME[lower];
  if (lower.startsWith("dockerfile")) return "dockerfile";
  if (lower.startsWith(".env")) return "ini";
  return LANGUAGE_BY_EXTENSION[extensionOf(lower)] ?? "plaintext";
}

const LANGUAGE_LABELS: Record<string, string> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  json: "JSON",
  rust: "Rust",
  toml: "TOML",
  python: "Python",
  ruby: "Ruby",
  go: "Go",
  java: "Java",
  kotlin: "Kotlin",
  swift: "Swift",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  php: "PHP",
  html: "HTML",
  css: "CSS",
  scss: "SCSS",
  less: "Less",
  markdown: "Markdown",
  yaml: "YAML",
  xml: "XML",
  sql: "SQL",
  shell: "Shell",
  powershell: "PowerShell",
  bat: "Batch",
  ini: "Config",
  graphql: "GraphQL",
  dockerfile: "Dockerfile",
  plaintext: "Plain text",
};

export function languageLabel(language: string, name?: string): string {
  if (name && /\.tsx$/i.test(name)) return "TypeScript React";
  if (name && /\.jsx$/i.test(name)) return "JavaScript React";
  return LANGUAGE_LABELS[language] ?? language;
}

/**
 * A small coloured dot per file family. Velora identifies files by colour
 * and name rather than a wall of brand icons, which keeps the tree calm.
 */
const DOT_BY_EXTENSION: Record<string, string> = {
  ts: "#6ea8fe", tsx: "#6ea8fe", mts: "#6ea8fe",
  js: "#eec27f", jsx: "#eec27f", mjs: "#eec27f", cjs: "#eec27f",
  rs: "#e8926f", toml: "#d99a76",
  json: "#c9b458", jsonc: "#c9b458",
  css: "#8fb8e8", scss: "#e8a2c4", less: "#8fb8e8",
  html: "#e8846f", htm: "#e8846f", vue: "#7fd1a8", svelte: "#e8846f",
  md: "#a8c8e8", mdx: "#a8c8e8",
  py: "#7fc4d1", go: "#6fc3d8", java: "#e8a26f", kt: "#b39df0",
  swift: "#f09a6f", c: "#8fa8d8", h: "#8fa8d8", cpp: "#8fa8d8",
  cs: "#a88fe8", php: "#9a9ad8", rb: "#e87f8f",
  yml: "#d18f7f", yaml: "#d18f7f", xml: "#d8b46f", svg: "#e8c46f",
  sql: "#7fd1c0", sh: "#9ad18f", ps1: "#6ea8fe",
  png: "#c48fe8", jpg: "#c48fe8", jpeg: "#c48fe8", gif: "#c48fe8",
  webp: "#c48fe8", ico: "#c48fe8", icns: "#c48fe8",
  lock: "#8a8a9a", txt: "#a8a8b8", env: "#eec27f",
};

export function dotColour(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "cargo.toml" || lower.startsWith("dockerfile")) return "#6fc3d8";
  if (lower.startsWith(".env")) return "#eec27f";
  if (lower.startsWith(".git")) return "#e8926f";
  return DOT_BY_EXTENSION[extensionOf(lower)] ?? "#9a97ad";
}

/**
 * Real project files only. The tree shows ignored entries too, but
 * the palette and file counts keep to files that are actually part
 * of the project, the same line search and replace draw.
 */
export function flattenFiles(nodes: FileNode[]): FileNode[] {
  const out: FileNode[] = [];
  const walk = (list: FileNode[]) => {
    for (const node of list) {
      if (node.ignored) continue;
      if (node.kind === "file") out.push(node);
      else walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Subsequence match with a small bonus for word starts, so "apal" finds
 * App.tsx in a panel before it finds something that merely contains the
 * letters. Returns null when there is no match at all.
 */
export function fuzzyScore(query: string, candidate: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return 0;
  const c = candidate.toLowerCase();
  let score = 0;
  let at = 0;
  let streak = 0;
  for (const ch of q) {
    const found = c.indexOf(ch, at);
    if (found === -1) return null;
    if (found === at && at > 0) streak += 1;
    else streak = 0;
    score += 10 + streak * 6;
    if (found === 0 || /[\/\\._\- ]/.test(c[found - 1] ?? "")) score += 14;
    score -= Math.min(found - at, 12);
    at = found + 1;
  }
  return score - candidate.length * 0.15;
}

/** The separator a path already uses, so joins never mix styles. */
export function separatorOf(path: string): string {
  return path.includes("\\") ? "\\" : "/";
}

export function joinPath(base: string, ...parts: string[]): string {
  const separator = separatorOf(base);
  const clean = parts
    .flatMap((part) => part.split(/[\\/]/))
    .filter(Boolean);
  return [base.replace(/[\\/]+$/, ""), ...clean].join(separator);
}

export function parentPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut > 0 ? trimmed.slice(0, cut) : trimmed;
}

/**
 * True when `path` is `folder` itself or lives inside it. The separator
 * boundary matters: `src2/app.ts` is not inside `src`, however much a
 * plain startsWith would like it to be.
 */
export function isInside(folder: string, path: string): boolean {
  const base = folder.replace(/[\\/]+$/, "").toLowerCase();
  const candidate = path.toLowerCase();
  return (
    candidate === base ||
    candidate.startsWith(`${base}\\`) ||
    candidate.startsWith(`${base}/`)
  );
}

/** Re-roots a path after its folder (or the file itself) was renamed. */
export function rerootPath(path: string, from: string, to: string): string {
  if (!isInside(from, path)) return path;
  const base = from.replace(/[\\/]+$/, "");
  return `${to.replace(/[\\/]+$/, "")}${path.slice(base.length)}`;
}

/** Every ancestor folder of `path` down from `root`, root excluded. */
export function ancestorFolders(root: string, path: string): string[] {
  const relative = relativePath(root, path);
  const parts = relative.split("/").filter(Boolean).slice(0, -1);
  return parts.map((_, index) => joinPath(root, ...parts.slice(0, index + 1)));
}
