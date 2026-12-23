/**
 * File and folder icons for the official VS Icons extension.
 *
 * The artwork is a curated, unmodified subset of the vscode-icons
 * project, bundled under src/assets/icons/vscode-icons/ and credited
 * in docs/icon-licences.md. Icons ship as separate asset files and
 * render through <img>, never inline: several carry gradient ids
 * that would collide in one document, and inlining a few hundred
 * SVGs would bloat the launch chunk for pictures the tree may never
 * show. Vite is told not to inline these (see vite.config.ts), so
 * the launch chunk holds only their URLs and the webview loads the
 * handful a visible row actually needs. Nothing is fetched at
 * runtime beyond Velora's own bundled files.
 *
 * Resolution is exact filename, then compound suffix, then
 * extension, then the default file icon; folders resolve by name
 * with an opened variant. Results are memoised, so a large tree
 * pays one map lookup per row and no async work at all.
 */

const iconUrls = import.meta.glob("../assets/icons/vscode-icons/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const urlByIcon = new Map<string, string>(
  Object.entries(iconUrls).map(([path, url]) => [
    path.split("/").pop()?.replace(/\.svg$/, "") ?? path,
    url,
  ]),
);

function icon(name: string): string | null {
  return urlByIcon.get(name) ?? null;
}

/** Exact filenames, lowercase. Checked before any extension rule. */
const BY_FILENAME: Record<string, string> = {
  "package.json": "file_type_node",
  "package-lock.json": "file_type_npm",
  "yarn.lock": "file_type_yarn",
  "pnpm-lock.yaml": "file_type_pnpm",
  "pnpm-workspace.yaml": "file_type_pnpm",
  "bun.lock": "file_type_bun",
  "bun.lockb": "file_type_bun",
  "bunfig.toml": "file_type_bun",
  "cargo.toml": "file_type_cargo",
  "cargo.lock": "file_type_cargo",
  "rust-toolchain.toml": "file_type_rust",
  "rustfmt.toml": "file_type_rustfmt",
  ".rustfmt.toml": "file_type_rustfmt",
  "go.mod": "file_type_go_lightblue",
  "go.sum": "file_type_go_lightblue",
  "go.work": "file_type_go_lightblue",
  "composer.json": "file_type_composer",
  "composer.lock": "file_type_composer",
  gemfile: "file_type_rubygems",
  "gemfile.lock": "file_type_rubygems",
  rakefile: "file_type_ruby",
  "requirements.txt": "file_type_python",
  "pyproject.toml": "file_type_python",
  pipfile: "file_type_python",
  "pipfile.lock": "file_type_python",
  "poetry.lock": "file_type_python",
  makefile: "file_type_config",
  "cmakelists.txt": "file_type_cmake",
  dockerfile: "file_type_docker",
  "docker-compose.yml": "file_type_docker",
  "docker-compose.yaml": "file_type_docker",
  "compose.yml": "file_type_docker",
  "compose.yaml": "file_type_docker",
  ".dockerignore": "file_type_docker",
  ".gitignore": "file_type_git",
  ".gitattributes": "file_type_git",
  ".gitmodules": "file_type_git",
  ".editorconfig": "file_type_editorconfig",
  ".npmrc": "file_type_npm",
  ".yarnrc": "file_type_yarn",
  ".yarnrc.yml": "file_type_yarn",
  "deno.json": "file_type_deno",
  "deno.jsonc": "file_type_deno",
  "deno.lock": "file_type_deno",
  "vercel.json": "file_type_vercel",
  "netlify.toml": "file_type_netlify",
  "firebase.json": "file_type_firebase",
  "tauri.conf.json": "file_type_tauri",
  "angular.json": "file_type_angular",
  ".prettierrc": "file_type_prettier",
  "prettier.config.js": "file_type_prettier",
  ".eslintrc": "file_type_eslint",
  "eslint.config.js": "file_type_eslint",
  "eslint.config.mjs": "file_type_eslint",
  "eslint.config.ts": "file_type_eslint",
  "biome.json": "file_type_biome",
  "biome.jsonc": "file_type_biome",
  ".babelrc": "file_type_babel",
  "babel.config.js": "file_type_babel",
  "babel.config.json": "file_type_babel",
  "schema.prisma": "file_type_prisma",
  ".graphqlrc": "file_type_graphql",
  "chart.yaml": "file_type_helm",
  ".vimrc": "file_type_vim",
  codeowners: "file_type_codeowners",
  "androidmanifest.xml": "file_type_android",
  "ansible.yml": "file_type_ansible",
  "ansible.yaml": "file_type_ansible",
  "playbook.yml": "file_type_ansible",
  "electron-builder.yml": "file_type_electron",
  "electron-builder.json": "file_type_electron",
  "pubspec.yaml": "file_type_flutter",
  "pubspec.lock": "file_type_flutter",
  ".gitlab-ci.yml": "file_type_gitlab",
  "pom.xml": "file_type_maven",
  "my.cnf": "file_type_mysql",
  ".my.cnf": "file_type_mysql",
  "pytest.ini": "file_type_pytest",
  "conftest.py": "file_type_pytest",
  unlicense: "file_type_unlicense",
};

/** Filename prefixes, lowercase, for families like tsconfig.*.json. */
const BY_PREFIX: [string, string][] = [
  ["tsconfig", "file_type_tsconfig_official"],
  ["jsconfig", "file_type_jsconfig"],
  ["vite.config.", "file_type_vite"],
  ["vitest.config.", "file_type_vitest"],
  ["tailwind.config.", "file_type_tailwind"],
  ["webpack.config.", "file_type_webpack"],
  ["next.config.", "file_type_next"],
  ["nuxt.config.", "file_type_nuxt"],
  ["astro.config.", "file_type_astro"],
  ["svelte.config.", "file_type_svelte"],
  ["vue.config.", "file_type_vue"],
  ["dockerfile.", "file_type_docker"],
  [".env", "file_type_dotenv"],
  ["license", "file_type_license"],
  ["licence", "file_type_license"],
  ["copying", "file_type_license"],
  ["readme", "file_type_readme"],
  ["changelog", "file_type_changelog"],
  ["contributing", "file_type_contributing"],
  ["code_of_conduct", "file_type_codeofconduct"],
  ["code-of-conduct", "file_type_codeofconduct"],
  ["security", "file_type_security"],
  ["drizzle.config.", "file_type_drizzle_orm"],
];

/** Compound suffixes, longest first. */
const BY_SUFFIX: [string, string][] = [
  [".d.ts", "file_type_typescriptdef_official"],
  [".d.mts", "file_type_typescriptdef_official"],
  [".d.cts", "file_type_typescriptdef_official"],
  [".test.tsx", "file_type_testts"],
  [".spec.tsx", "file_type_testts"],
  [".test.ts", "file_type_testts"],
  [".spec.ts", "file_type_testts"],
  [".test.jsx", "file_type_testjs"],
  [".spec.jsx", "file_type_testjs"],
  [".test.js", "file_type_testjs"],
  [".spec.js", "file_type_testjs"],
  [".stories.tsx", "file_type_storybook"],
  [".story.tsx", "file_type_storybook"],
  [".stories.jsx", "file_type_storybook"],
  [".story.jsx", "file_type_storybook"],
  [".config.ts", "file_type_config"],
  [".config.js", "file_type_config"],
  [".config.mjs", "file_type_config"],
  [".config.cjs", "file_type_config"],
  [".config.json", "file_type_config"],
  ["_test.go", "file_type_test"],
  ["_test.py", "file_type_pytest"],
];

const BY_EXTENSION: Record<string, string> = {
  ts: "file_type_typescript_official",
  mts: "file_type_typescript_official",
  cts: "file_type_typescript_official",
  tsx: "file_type_reactts",
  js: "file_type_js_official",
  mjs: "file_type_js_official",
  cjs: "file_type_js_official",
  jsx: "file_type_reactjs",
  json: "file_type_json",
  jsonc: "file_type_json",
  json5: "file_type_json5",
  md: "file_type_markdown",
  markdown: "file_type_markdown",
  mdx: "file_type_mdx",
  rs: "file_type_rust",
  toml: "file_type_toml",
  html: "file_type_html",
  htm: "file_type_html",
  css: "file_type_css",
  scss: "file_type_scss",
  sass: "file_type_sass",
  less: "file_type_less",
  py: "file_type_python",
  pyi: "file_type_python",
  go: "file_type_go_lightblue",
  java: "file_type_java",
  class: "file_type_java",
  jar: "file_type_java",
  c: "file_type_c",
  h: "file_type_cheader",
  cpp: "file_type_cpp",
  cc: "file_type_cpp",
  cxx: "file_type_cpp",
  hpp: "file_type_cppheader",
  hh: "file_type_cppheader",
  hxx: "file_type_cppheader",
  cs: "file_type_csharp",
  php: "file_type_php",
  rb: "file_type_ruby",
  swift: "file_type_swift",
  kt: "file_type_kotlin",
  kts: "file_type_kotlin",
  dart: "file_type_dartlang",
  vue: "file_type_vue",
  svelte: "file_type_svelte",
  astro: "file_type_astro",
  sql: "file_type_sql",
  sh: "file_type_shell",
  bash: "file_type_shell",
  zsh: "file_type_shell",
  fish: "file_type_shell",
  ps1: "file_type_powershell",
  psm1: "file_type_powershell",
  bat: "file_type_bat",
  cmd: "file_type_bat",
  yml: "file_type_yaml_official",
  yaml: "file_type_yaml_official",
  xml: "file_type_xml",
  svg: "file_type_svg",
  png: "file_type_image",
  jpg: "file_type_image",
  jpeg: "file_type_image",
  gif: "file_type_image",
  webp: "file_type_image",
  ico: "file_type_image",
  bmp: "file_type_image",
  tiff: "file_type_image",
  avif: "file_type_avif",
  pdf: "file_type_pdf",
  zip: "file_type_zip",
  tar: "file_type_zip",
  gz: "file_type_zip",
  tgz: "file_type_zip",
  rar: "file_type_zip",
  "7z": "file_type_zip",
  bz2: "file_type_zip",
  xz: "file_type_zip",
  env: "file_type_dotenv",
  txt: "file_type_text",
  text: "file_type_text",
  csv: "file_type_csv",
  tsv: "file_type_csv",
  log: "file_type_log",
  ini: "file_type_config",
  conf: "file_type_config",
  cfg: "file_type_config",
  lock: "file_type_config",
  ttf: "file_type_font",
  otf: "file_type_font",
  woff: "file_type_font",
  woff2: "file_type_font",
  eot: "file_type_font",
  db: "file_type_db",
  sqlite: "file_type_sqlite",
  sqlite3: "file_type_sqlite",
  graphql: "file_type_graphql",
  gql: "file_type_graphql",
  lua: "file_type_lua",
  ex: "file_type_elixir",
  exs: "file_type_elixir",
  erl: "file_type_erlang",
  hs: "file_type_haskell",
  scala: "file_type_scala",
  pl: "file_type_perl",
  pm: "file_type_perl",
  clj: "file_type_clojure",
  cljs: "file_type_clojure",
  proto: "file_type_protobuf",
  prisma: "file_type_prisma",
  tf: "file_type_terraform",
  tfvars: "file_type_terraform",
  nix: "file_type_nix",
  zig: "file_type_zig",
  gleam: "file_type_gleam",
  sol: "file_type_solidity",
  gradle: "file_type_gradle",
  cmake: "file_type_cmake",
  pem: "file_type_cert",
  crt: "file_type_cert",
  cer: "file_type_cert",
  key: "file_type_key",
  mp3: "file_type_audio",
  wav: "file_type_audio",
  ogg: "file_type_audio",
  flac: "file_type_audio",
  mp4: "file_type_video",
  mov: "file_type_video",
  webm: "file_type_video",
  mkv: "file_type_video",
  exe: "file_type_binary",
  dll: "file_type_binary",
  so: "file_type_binary",
  dylib: "file_type_binary",
  bin: "file_type_binary",
  wasm: "file_type_wasm",
  apk: "file_type_android",
  doc: "file_type_word",
  docx: "file_type_word",
  xls: "file_type_excel",
  xlsx: "file_type_excel",
  ppt: "file_type_powerpoint",
  pptx: "file_type_powerpoint",
};

/** Folder names, lowercase, to their folder_type icon stem. */
const BY_FOLDER: Record<string, string> = {
  src: "src",
  source: "src",
  components: "component",
  component: "component",
  pages: "view",
  views: "view",
  view: "view",
  hooks: "hook",
  hook: "hook",
  lib: "library",
  libs: "library",
  library: "library",
  utils: "helper",
  util: "helper",
  helpers: "helper",
  helper: "helper",
  assets: "asset",
  asset: "asset",
  public: "public",
  static: "public",
  www: "www",
  web: "www",
  docs: "docs",
  doc: "docs",
  documentation: "docs",
  tests: "test",
  test: "test",
  __tests__: "test",
  e2e: "e2e",
  node_modules: "node",
  ".github": "github",
  ".vscode": "vscode",
  extensions: "plugin",
  extension: "plugin",
  plugins: "plugin",
  scripts: "script",
  script: "script",
  styles: "style",
  style: "style",
  css: "css",
  images: "images",
  image: "images",
  img: "images",
  api: "api",
  server: "server",
  backend: "server",
  client: "client",
  frontend: "frontend",
  config: "config",
  configs: "config",
  dist: "dist",
  build: "dist",
  out: "dist",
  target: "cargo",
  ".git": "git",
  vendor: "package",
  packages: "package",
  package: "package",
  bin: "binary",
  app: "app",
  routes: "route",
  route: "route",
  router: "route",
  controllers: "controller",
  controller: "controller",
  models: "model",
  model: "model",
  services: "services",
  service: "services",
  middleware: "middleware",
  common: "common",
  shared: "shared",
  tools: "tools",
  templates: "template",
  template: "template",
  themes: "theme",
  theme: "theme",
  fonts: "fonts",
  font: "fonts",
  js: "js",
  ts: "typescript",
  typescript: "typescript",
  python: "python",
  cargo: "cargo",
  docker: "docker",
  database: "db",
  db: "db",
  stories: "story",
  story: "story",
  mocks: "mock",
  mock: "mock",
  locales: "locale",
  locale: "locale",
  i18n: "locale",
  logs: "log",
  log: "log",
  temp: "temp",
  tmp: "temp",
  auth: "auth",
  interfaces: "interfaces",
  interface: "interfaces",
  types: "typings",
  typings: "typings",
};

const cache = new Map<string, string | null>();

/**
 * The bundled icon URL for a file name, or the default file icon
 * when nothing matches. Null only if an asset is missing, in which
 * case callers fall back to the letter chip.
 */
export function fileIconUrl(name: string): string | null {
  const lower = name.toLowerCase();
  const cached = cache.get(`f:${lower}`);
  if (cached !== undefined) return cached;
  let stem: string | undefined = BY_FILENAME[lower];
  if (!stem) {
    for (const [prefix, candidate] of BY_PREFIX) {
      if (lower.startsWith(prefix)) {
        stem = candidate;
        break;
      }
    }
  }
  if (!stem) {
    for (const [suffix, candidate] of BY_SUFFIX) {
      if (lower.endsWith(suffix)) {
        stem = candidate;
        break;
      }
    }
  }
  if (!stem) {
    const dot = lower.lastIndexOf(".");
    const extension = dot > 0 ? lower.slice(dot + 1) : "";
    stem = BY_EXTENSION[extension];
  }
  const url = icon(stem ?? "default_file");
  cache.set(`f:${lower}`, url);
  return url;
}

/** The bundled icon URL for a folder name, opened or closed. */
export function folderIconUrl(name: string, opened: boolean): string | null {
  const lower = name.toLowerCase();
  const key = `d:${lower}:${opened ? 1 : 0}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const stem = BY_FOLDER[lower];
  const url = stem
    ? (icon(`folder_type_${stem}${opened ? "_opened" : ""}`) ??
      icon(`folder_type_${stem}`))
    : icon(opened ? "default_folder_opened" : "default_folder");
  cache.set(key, url);
  return url;
}
