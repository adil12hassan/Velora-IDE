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
to disk, searches the whole tree in milliseconds, and tells you honestly what
git thinks of your working copy. There is no account, no telemetry, and no
network request anywhere in the app - the editor engine, every language
worker, and all three typefaces ship inside it, so it works the same on a plane
as it does at a desk.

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
| **Document pills** | Open files are pills, not tabs. A coloured dot identifies the file family, an amber dot means unsaved, and middle-click closes. |
| **The context card** | Appears on the right when it has something to say: real facts about the open file and an outline you can jump through. |
| **The dock** | Panels and preferences, centred at the bottom, with the little light under whatever is open. Quiet capsules on either side carry the core status and your cursor position. |

Typography does a lot of the work. **Fraunces**, a warm display serif, handles
headings and the welcome screen; **Inter** handles the interface; **JetBrains
Mono** handles code, with ligatures on. Two lights are available - *Evening*,
deep ink with aurora colour, and *Morning*, warm paper with soft colour - along
with four accents: Iris, Champagne, Jade and Rose. Motion is short and physical,
and it respects `prefers-reduced-motion`.

The mark is two ribbons of light meeting at a point, with a small star where
the second ribbon begins. It's drawn once in `public/velora.svg` and generated
into every app icon from there.

## What works today

Everything in this list is real. Anything that isn't built yet is labelled
*coming* in the interface rather than drawn as if it works.

- **Open a project** with the native folder picker. The Rust core scans it,
  skipping `node_modules`, `.git`, `target`, `dist` and friends, and honouring
  your root `.gitignore`. Scans are bounded, and if a project is large enough
  to hit a limit, Velora says the tree is partial.
- **Edit and save real files.** Monaco with language detection for TypeScript,
  JavaScript, Rust, Python, Go, Java, Kotlin, Swift, C, C++, C#, PHP, HTML,
  CSS, Markdown, JSON, TOML, YAML, SQL, PowerShell, Dockerfiles and more.
  `Ctrl+S` writes to disk through the Rust core.
- **Unsaved work is protected.** Dirty documents show an amber dot in the pill,
  the tree and the save button. Closing one, or opening another project over
  the top of one, asks you first.
- **Command palette and quick open** - `Ctrl+K` for commands, `Ctrl+P` for
  files, `Tab` to switch between them. Fuzzy matching favours file names and
  word starts, so a few letters are usually enough.
- **Project search in Rust** (`Ctrl+Shift+F`), with case sensitivity, matches
  grouped by file, real timings, and a click that lands you on the exact line
  and column.
- **Git, read honestly.** Branch, staged, changed, untracked and conflicts,
  straight from your system git. Velora only ever reads git today.
- **An outline** read from the document in front of you - functions, types,
  classes, constants, Markdown headings, TOML sections - highlighting where
  your cursor currently sits.
- **New files and folders**, with parent folders created for you and any path
  that would land outside the project refused.
- **Preferences that all do something**: light, accent, code size, wrapping,
  line numbers, minimap, context card. They persist immediately.
- **Recent projects** on the welcome screen, plus a scratch note that lives
  inside Velora and survives restarts.
- **Real output** (`Ctrl+J`): what Velora has actually done this session, with
  times and timings.

### Coming, and not pretended at today

An integrated terminal, language servers for real diagnostics and
go-to-definition (the outline and Monaco's syntax checking are honest stand-ins
until then), staging and commits with diffs, file watching so the tree refreshes
itself, split editing, and find-and-replace across a project.

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl+K` / `Ctrl+Shift+P` | Command palette |
| `Ctrl+P` | Open a file by name |
| `Ctrl+Shift+F` | Search the project |
| `Ctrl+S` | Save |
| `Ctrl+W` | Close the document |
| `Ctrl+B` | Hide or show the project card |
| `Ctrl+J` | Output |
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
git clone https://github.com/adil12hassan/velora-ide.git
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
The design is all there and the scratch note works, but opening real folders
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
    storage.ts            preferences, recent projects, the scratch note
  index.css               the design system
src-tauri/src/
  lib.rs                  a thin shell that names the commands
  core.rs                 everything that touches the disk, with tests
```

**Stack:** Tauri 2, React 19, TypeScript in strict mode with no `any`, Vite,
Tailwind CSS v4, Zod, Monaco, and Rust for the core.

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
- **Git is read-only.** There is no code path in Velora that stages, commits or
  changes a branch.
- **Boundaries are validated on both sides.** Rust validates its inputs; the
  interface parses every IPC response and every stored preference with Zod
  before trusting it.

Two honest limitations, so nobody has to discover them: `.gitignore` support
covers the root file with plain names, folder names, anchored paths and
wildcards, but not negations or nested `.gitignore` files; and the content
security policy is still Tauri's scaffold default, which is worth tightening
before Velora is distributed to anyone else.

## A note on naming things

*Velora* comes from *velum* - a veil, a sail - and the light that moves across
one. The interface is built on exactly that idea: glass over moving colour,
with the work itself kept calm and opaque in the middle.

## Licence

MIT. See [LICENSE](LICENSE).

<div align="center">

Built by **ARQYON Tech** - engineering intelligent, secure and scalable
digital solutions.

</div>
