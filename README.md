<div align="center">

<img src="public/velora.svg" width="96" alt="Velora" />

# Velora

**A quiet studio for code.**

A personal, premium desktop editor with a native Rust core - designed from
scratch rather than borrowed from another editor. By ARQYON Tech.

</div>

## What Velora is

Velora is a desktop code editor built for one person first, and built properly.
It opens a real project folder, scans it in Rust, edits it with Monaco, saves
to disk, searches the whole tree in milliseconds, runs the file in front of you in a real
terminal, previews your pages and READMEs, and does git properly instead of
just reporting on it. There is no account and no telemetry. The editor engine,
every language worker, and all three typefaces ship inside it; the only network
requests Velora makes are ones you asked for - a page in the browser card, a
badge in a README, a git pull.

It is also deliberately not a clone. You will not find an activity bar glued to
the left edge, a strip of square tabs across the top, or a thin blue status bar
along the bottom, because none of those things had to exist.

## The design

Velora's interface is a **studio canvas**. A deep, quiet backdrop is lit by
slow aurora colour - iris, rose, jade, a little champagne - with a fine grain
over it so the room never feels printed. Everything you work with floats on
that canvas as frosted glass with large radii, hairline borders and soft
shadows. Nothing touches an edge of the window.

| Piece | What it does |
| --- | --- |
| **The command island** | One pill, centred at the top. Files and commands both start here. |
| **The project card** | Your tree, project search and git, in a single glass card with a segmented control. All three stay mounted, so a search survives a glance at the tree. |
| **The sheet** | Code sits on a sheet laid over the canvas: mostly opaque, so text always has calm, even ground under it. The editor's own background matches the sheet exactly, so there's no visible seam where editing begins. |
| **Document pills** | Open files are pills, not tabs. A file icon identifies the file (a coloured dot when VS Icons is off), an amber dot means unsaved, and middle-click closes. |
| **The context card** | Appears on the right when it has something to say: real facts about the open file and an outline you can jump through. |
| **The dock** | Panels and preferences, centred at the bottom, with the little light under whatever is open. Quiet capsules on either side carry the core status and your cursor position. |

Typography does a lot of the work. **Fraunces**, a warm display serif, handles
headings and the welcome screen; **Inter** handles the interface; **JetBrains
Mono** handles code, with ligatures on. Two lights are available - *Evening*,
deep ink with aurora colour, and *Morning*, warm paper with soft colour - along
with four accents: Iris, Champagne, Jade and Rose. Motion is short and physical,
and it respects `prefers-reduced-motion`.

The mark is a V made of two frosted-glass panels - iris violet on the left,
jade on the right - meeting over a small amber cursor point on a deep ink
tile. It's drawn once in `public/velora.svg` and generated into every app
icon from there; changing the SVG and running `npm install` regenerates the
icons.

## What works today

Everything in this list is real. Anything that isn't built yet is labelled
*coming* in the interface rather than drawn as if it works.

- **Open a project** with the native folder picker. The tree shows
  everything, `node_modules` and binary files included - except `.git`,
  which never shows in the Explorer at all. Gitignored and heavy
  folders (`node_modules`, `target`, `dist` and friends) are shown
  dimmed and load one level at a time when expanded, so opening a
  project never means scanning your dependencies. Search, replace and the
  file palette still skip ignored files, which is what `.gitignore` is
  for. Scans are bounded, and if a project is large enough to hit a
  limit, Velora says the tree is partial.
- **Edit and save real files.** Monaco with language detection for TypeScript,
  JavaScript, Rust, Python, Go, Java, Kotlin, Swift, C, C++, C#, PHP, HTML,
  CSS, Markdown, JSON, TOML, YAML, SQL, PowerShell, Dockerfiles and more.
  `Ctrl+S` writes to disk through the Rust core.
- **Unsaved work is protected.** Dirty documents show an amber dot in the pill,
  the tree and the save button. Closing one, or opening another project over
  the top of one, asks you first. Crash recovery copies are stored under
  Velora's app data folder and offered on the next project open.
- **Autosave is opt-in.** Choose a delay, leaving a document, or leaving the
  window. It defaults off. Disk changes are checked before saving and can be
  compared, overwritten explicitly, or reverted.
- **Command palette and quick open** - `Ctrl+K` for commands, `Ctrl+P` for
  files, `Tab` to switch between them. Fuzzy matching favours file names and
  word starts, so a few letters are usually enough.
- **Find and replace, in the file and across the project.** `Ctrl+F` and
  `Ctrl+H` open Monaco's find widget in the current file. `Ctrl+Shift+F`
  searches the whole project in Rust - case, whole word and regex, every
  match grouped by file - and replace shows exactly how many replacements
  in how many files before writing, lets each file be left out, writes
  atomically, and never touches a file with unsaved changes.
- **A real terminal** (`Ctrl+\``). A proper pseudo-terminal in Rust - ConPTY on
  Windows, PowerShell by default, your project as the working directory - with
  colours intact, and shells that keep running while the
  card is hidden. With two or more terminals a stack down the right
  side lists one row per session - click to switch, cross to close
  just that one, plus for a new one - in the bottom panel and in
  the editor area alike; a single terminal keeps its header pill. When a dev server prints its localhost address, Velora
  offers to open it in the browser card.
- **Run the current file** (`F5`). Velora saves first, checks the toolchain is
  really installed, and runs the right command in the terminal: Node, a local
  `tsx`/`ts-node` for TypeScript, Python, `cargo run` or a lone `rustc`, Go,
  Java, PHP, PowerShell, and a simple single-file compile for C/C++. Proper
  C++ configuration - include paths, build tasks, a debugger - is planned
  next, not pretended at now.
- **Git that acts.** Stage and unstage per file or all, discard with a
  confirmation, commit, switch and create branches, pull and push with git's
  own output shown, and side-by-side diffs. It all runs your system git with
  explicit arguments, never a shell string.
- **Markdown preview**, in Velora's own type, with source / split / preview.
  The HTML is sanitised, so a README from someone else's repo can't run script
  here, and relative images resolve through a localhost preview server. Split
  view can sync scrolling, mark the current block and jump back to source.
- **An in-app browser and one-click HTML preview.** The address bar understands
  a bare port number, HTML files preview with their CSS, JS and images and
  reload on save while restoring scroll position, and a site that refuses to be framed gets a plain explanation
  and an "open externally" button rather than a blank card.
- **Preview request logging**, opt-in in Preferences and shown in Output. The
  bounded 200-request log includes response codes, so missing assets are visible.
- **An outline** read from the document in front of you - functions, types,
  classes, constants, Markdown headings, TOML sections - highlighting where
  your cursor currently sits.
- **Files the VS Code way.** New file and folder land inside whatever's
  selected in the tree, typed in place at the right indentation, with nested
  paths like `src/lib/util.ts` creating their folders along the way. Inline
  rename, delete with a real confirmation, and a glass right-click menu.
- **Preferences that all do something**: light, accent, code size, wrapping,
  tab size, format on manual save, line numbers, minimap, context card,
  saving, Markdown sync and preview logs.
  They persist immediately.
- **Session restore.** Velora reopens the project you left open, with its
  tabs, active file, cursor and scroll positions, sidebar and bottom panel.
  Inactive tabs load lazily when first opened, and unsaved work returns
  through the recovery copies. Closing the project from the command palette
  returns to the welcome screen and makes the next launch start there.
  Recent projects survive restarts too.
- **Problems, Output and Terminal on one header line** (`Ctrl+J` for
  the panel, `Ctrl+Shift+M` for Problems). Problems lists live Monaco
  diagnostics for open files, grouped by file, with All, Errors and
  Warnings filters and error and warning counts on the tab and in
  the bottom-right capsule; clicking one jumps to the exact spot.
  **Check project** runs the project's own tools over the whole
  project into the same list: the locally installed TypeScript with
  `tsc --noEmit` (never npx) and `cargo check` with JSON
  diagnostics, fixed commands only, bounded and cancellable, with
  a summary of what ran and when. It is not a language server -
  results are as fresh as the last check. Output is what Velora
  has actually done this session, with times and timings.
- **Format document** (`Alt+Shift+F`, plus Format document and
  Format selection in the command palette). Buffer only, never a
  save. TypeScript, JavaScript, JSON, CSS, SCSS, Less and HTML use
  Monaco's bundled formatters; Rust goes through your system
  `rustfmt`. A language with no formatter yet says so plainly.
  Indentation follows the project's root `.editorconfig` where it
  speaks, and the Tab size preference (2, 4 or 8) everywhere else.
  `Ctrl+G` goes to a line and `Alt+Z` toggles word wrap.

- **GitHub sign-in** through the OAuth device flow - no password typed into
  Velora, token only in your OS credential store. Commit and GitHub actions
  wait for sign-in; an already signed-in GitHub CLI is recognised.
- **Declarative extensions, managed in the sidebar.** Themes, fonts,
  snippets, language packs and file icons from a manifest, validated
  in the Rust core. Official ARQYON Tech extensions - Themes, Fonts,
  VS Icons, Everyday Snippets, Language Pack - ship built in. VS
  Icons is installed and enabled by default, so the Explorer shows
  file and folder icons from the first launch; disabling it returns
  the letter chips. The Extensions sidebar
  lists them; clicking one opens its page in the editor sheet,
  where it can be installed, disabled, uninstalled and chosen
  from. Your own are
  added by dropping a folder into the extensions folder. Publishing
  is official-only, by request. No extension code runs, and there is
  no online marketplace yet. See `docs/extensions.md`.
- **Upcoming, honestly labelled.** The dock button after Preferences
  lists what is coming - code extensions, language servers, pull
  requests, split editing, C++, in-app updates, Linux then macOS -
  each marked not built yet, with no promised dates.

### Coming, and not pretended at today

Proper C++ configuration (include paths, build tasks, a debugger) is the
next big step, along with language servers for real diagnostics and
go-to-definition. Also coming: GitHub pull requests inside Velora and split
editing. GitHub sign-in and declarative extensions (themes, fonts,
snippets, language packs) already work; code-running extensions come later, in a
separate process with clear permissions.

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl+K` / `Ctrl+Shift+P` | Command palette |
| `Ctrl+P` | Open a file by name |
| `Ctrl+F` / `Ctrl+H` | Find / replace in this file |
| `Ctrl+Shift+F` | Search and replace across the project |
| `Ctrl+S` | Save |
| `Ctrl+W` | Close the document |
| `Ctrl+B` | Hide or show the project card |
| `Ctrl+\`` | Terminal |
| `F5` / `Ctrl+F5` | Run the current file (HTML previews in-app) |
| `F2` | Rename in the tree |
| `Ctrl+G` | Go to line |
| `Alt+Shift+F` | Format document (buffer only, no save) |
| `Alt+Z` | Toggle word wrap |
| `Ctrl+J` | Bottom panel (Problems, Output, Terminal) |
| `Ctrl+Shift+M` | Problems |
| `Ctrl+,` | Preferences |
| `Ctrl+O` | Open a project |
| `Esc` | Close whatever is floating |

Monaco keeps its own editing keys, so `Ctrl+F`, `Alt+↑`/`↓`, multi-cursor and
the rest behave the way your fingers already expect.

## Running it on Windows 11

### Prerequisites

1. **Node.js 22 or newer** - <https://nodejs.org>
2. **Rust** - <https://rustup.rs> (accept the default MSVC toolchain)
3. **Microsoft C++ Build Tools** - the "Desktop development with C++" workload.
   If you already build Tauri apps on this machine, you have this.
4. **WebView2** - already present on Windows 11.
5. **Git** on your PATH, if you want the git card to have anything to say.

Tauri's own prerequisite page is the reference if something looks off:
<https://tauri.app/start/prerequisites/>

### Run it

In PowerShell, from wherever you keep your projects:

```powershell
git clone https://github.com/syedadilhassan/velora-ide.git
cd velora-ide
npm install
npm run tauri dev
```

The first run compiles the Rust core and Tauri itself, so give it a few minutes
and let it finish - it isn't stuck. After that, `npm run tauri dev` starts in
seconds, and pulling new changes is just:

```powershell
git pull
npm install
npm run tauri dev
```

### Just the interface

`npm run dev` serves the interface in a browser at <http://localhost:1420>.
The design is all there, but opening real folders
needs the Rust core, so Velora tells you so instead of failing quietly.

### Checks

```powershell
npm run build                              # TypeScript, then Vite
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

CI runs all of these on every push: the interface on Ubuntu, and the Rust core
- formatting, `cargo check`, clippy and the tests - on Windows, which is where
Velora actually runs.

## How it's put together

```
src/
  App.tsx                 the studio: islands, cards, sheet, dock, shortcuts
  components/             project card panels, palette, preferences, welcome
  lib/
    core.ts               the bridge to Rust; Zod-parses every response
    types.ts              Zod schemas for IPC responses and stored preferences
    monaco.ts             offline workers and Velora's own editor themes
    outline.ts            the document outline
    files.ts              paths, languages, fuzzy matching
    storage.ts            preferences, session restore, recents
  index.css               the design system
  src-tauri/src/
  lib.rs                  a thin shell that names the commands
  core.rs                 filesystem and search, with tests
  git.rs                  all of git, explicit arguments only
  terminal.rs             PTY sessions (ConPTY on Windows)
  runner.rs               run-command detection and quoting
  preview.rs              127.0.0.1 static server for previews
  backup.rs               app-data recovery copies and manifests
```

**Stack:** Tauri 2, React 19, TypeScript in strict mode with no `any`, Vite,
Tailwind CSS v4, Zod, Monaco, xterm.js, marked + DOMPurify, and Rust for the
core. Heavy panels - editor, terminal, Markdown, browser - all lazy-load, so
startup doesn't pay for what you never open: the initial bundle dropped from
4.5 MB to about 420 kB in 0.2.0, and a 12,000-file project scan went from
473 ms to 31 ms.

### Where the speed lives

React never touches the filesystem. Scanning a project, reading and writing
files, searching across a tree and asking git where things stand all run
natively in `core.rs`, on Tauri's async runtime so the window never freezes
while a large project is read. Velora doesn't even ship Tauri's general
filesystem plugin - the folder picker is the only plugin in the app, because
every disk operation should go through a checked command.

### The rules the core enforces

- **A path must resolve inside the open project.** Targets are canonicalised
  before they're compared with the canonical root, so `..` and symlinks don't
  provide a way out. New files check their nearest existing ancestor before
  creating anything, which closes the symlinked-folder route too.
- **Work is bounded.** Scans stop at 16 levels and 20,000 entries, search reads
  text files up to 1 MB and returns at most 500 matches, and the editor opens
  text files up to 5 MB. Symlinks are skipped outright, since they're how scans
  loop forever.
- **Binary and non-UTF-8 files are refused** with a sentence explaining why,
  rather than opened as mojibake.
- **Git runs with explicit arguments**, never a shell string built from input,
  with pathspecs validated and credentials failures explained instead of
  hanging. The preview server binds 127.0.0.1 only, with an unguessable token
  in every URL and the same inside-the-project rule as everything else.
- **Boundaries are validated on both sides.** Rust validates its inputs; the
  interface parses every IPC response and every stored preference with Zod
  before trusting it.

One honest limitation, so nobody has to discover it: `.gitignore` support
covers the root file with plain names, folder names, anchored paths and
wildcards, but not negations or nested `.gitignore` files. The content
security policy is strict: scripts only from the app itself, no inline
scripts, with Monaco workers, Markdown images and the localhost preview
allowed inside it.

Save conflict detection compares file size and modification time. A rewrite
with identical size and timestamp granularity can evade that check. There is
no background file watcher; checks happen when documents are activated, the
window regains focus, and before running a file. Save replacement uses a
temporary file in the same folder, then the platform's rename operation.
Language servers, code extensions and local history are not
implemented yet; the only external formatter is `rustfmt` for Rust,
and other languages use Monaco's bundled formatters or say plainly
that none exists yet. Declarative extensions - themes, fonts, snippets,
language packs and file icons, with no code execution - are built and documented in
[docs/extensions.md](docs/extensions.md).

## A note on naming things

*Velora* comes from *velum* - a veil, a sail - and the light that moves across
one. The interface is built on exactly that idea: glass over moving colour,
with the work itself kept calm and opaque in the middle.

## Documentation

User documentation lives in [docs/](docs/README.md): getting started,
editing, terminal, Git and GitHub, extensions, shortcuts, security,
troubleshooting, and the honest roadmap.

## Licence

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
Redistributions must preserve the copyright and NOTICE attribution.
Taking part in the project means
following the [Code of Conduct](CODE_OF_CONDUCT.md).

<div align="center">

Built by **ARQYON Tech** - engineering intelligent, secure and scalable
digital solutions.

</div>
