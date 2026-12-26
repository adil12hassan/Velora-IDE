# Changelog

All notable changes to Velora are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Velora's first public release was v0.0.1. This changelog records the later
development releases as well as the original release history.

## [Unreleased] - 0.3.7

### Added

- The status capsule now shows the active document's word and line
  counts beside the cursor position, updating live as you type. The
  counts hide on narrow windows so the capsule never crowds the dock,
  and images do not pretend to have words.

### Changed

- Ctrl+W and the palette's Close editor now share one path: they close
  whatever the editor is showing - a diff, the terminal living in the
  editor area (hidden, never killed), an extension page, or the active
  document. Unsaved documents still ask first, with Save and close,
  Discard, or Cancel; work is never lost quietly. Inside the terminal
  Ctrl+W still deletes a word, because the shell owns the keyboard
  there, and Ctrl+Shift+W no longer closes anything by accident.
- App.tsx split, step 3: the studio footer (core capsule, dock, status
  capsule) moved to src/components/StudioFooter.tsx unchanged. App.tsx
  goes from 4,150 to 4,035 lines; behaviour identical.

## [0.3.6] - 25 December 2026

### Changed

- Local Git works signed out and offline. Commit, branch create,
  switch and delete, merge, rebase, continue or abort a paused
  operation, stash, discard, and adding or removing remotes no
  longer wait for GitHub sign-in, in the panel or in the Rust core.
  Sign-in is only for push, pull, fetch, force-push, and GitHub
  features. The signed-out card says so plainly.
- A saved GitHub sign-in survives an offline reopen. The public
  profile is cached in the credential store beside the token, so
  when GitHub cannot be reached to confirm the token, Velora shows
  who is signed in with a plain note instead of looking logged
  out. The token and profile are deleted together, only on sign-out
  or when GitHub itself rejects the token.
- App.tsx split, step 1: studio chrome (dock buttons, cursor
  capsule, Output log, bottom panel) moved to
  src/components/StudioChrome.tsx unchanged. App.tsx goes from
  4,493 to 4,226 lines; behaviour identical.
- Terminal, VS Code style, one header row everywhere: the bottom
  panel header holds Problems, Output and Terminal with the new
  terminal, move and close controls in that same row - no second
  session pill row underneath - and in the editor the terminal has
  one header row, the session pill with its close cross always
  visible. Drag the Terminal tab, a session pill or a stack row
  between the panel and the editor area, with a drop highlight and
  a bottom drop strip when the panel is hidden; the move buttons
  stay as a fallback. Dragging is pointer-based and Tauri native
  drag-drop is off, because it intercepted HTML5 drag in WebView2
  and the drag never started on Windows. Every session close cross
  is always visible, single terminal or stack. Sessions and
  scrollback survive every move.
- App.tsx split, step 2: the document pill row moved to
  src/components/DocumentPills.tsx unchanged. App.tsx goes from
  4,226 to 4,079 lines; behaviour identical. Further shrinking
  toward 2,000 lines continues in later rounds, safely.
- Licence changed from MIT to Apache License 2.0, with a NOTICE
  file carrying the copyright attribution redistributors must
  preserve. package.json and Cargo.toml now say Apache-2.0.
  The VS Icons artwork stays CC BY-SA 4.0.

### Removed

- The TermTint styling core is removed completely: no coloured
  welcome line, palette, run banner or exit lines, and no Terminal
  colours preference. Velora's own terminal lines are plain text,
  and programs keep their standard colours (npm, git, cargo)
  through the usual TERM/COLORTERM environment, with NO_COLOR
  respected, like VS Code. An old saved terminalColours setting is
  ignored harmlessly.

## [0.3.5] - 24 December 2026

### Changed

- A new Velora mark: a V made of two frosted-glass panels, iris
  violet and jade, meeting over a small amber cursor point on a
  deep ink tile. It replaces the ribbon mark in the app, the
  welcome screen and Preferences, and every app icon is generated
  from it. Icon generation now notices when the source SVG changes,
  so `npm install` refreshes the icons instead of keeping the old
  ones.

### Added

- VS Icons, a new official extension, installed and enabled by
  default: file and folder icons in the Explorer (opened and
  closed folder variants), on document pills and in the file
  palette, in the style VS Code users know. The artwork is a
  curated, unmodified subset of the vscode-icons project - 243
  icons, about 334 KB, bundled with the app and never downloaded -
  covering common languages, project files such as package.json,
  Cargo.toml and tsconfig, and folder names such as src,
  components and node_modules. Icons from the vscode-icons
  project are CC BY-SA 4.0 and branded icons remain their owners'
  copyright; credit and licence in docs/icon-licences.md.
  Disabling or uninstalling the extension in the Extensions
  sidebar returns the Explorer to its letter chips and the pills
  and palette to their dots, at once and with no restart.

- Format document on Alt+Shift+F, plus Format document and Format
  selection in the command palette. Formatting edits the buffer
  only and never saves. TypeScript, JavaScript, JSON, CSS, SCSS,
  Less and HTML use Monaco's bundled formatters; Rust goes through
  the system rustfmt, fed on stdin with the edition the nearest
  Cargo.toml declares, as one undoable edit that keeps your cursor
  and scroll where they were. A missing rustfmt, a syntax error, or
  a language with no formatter yet is said plainly. Format on
  manual save uses the same path, Rust included, and never blocks
  the save itself.
- The project's root .editorconfig is respected for indentation:
  indent_style, indent_size and tab_width, with per-file sections
  such as [*.rs] and simple globs, later sections winning. Where it
  does not speak, the new Tab size preference (2, 4 or 8) decides,
  and formatting uses the same resolved indentation. Rescanning the
  project re-reads the file.
- Ctrl+G goes to a line, and Alt+Z toggles word wrap, in step with
  the Wrap long lines preference.
- A Problems tab in the bottom panel, on the same header line as
  Output and Terminal. It lists real Monaco diagnostics for the
  files you have open, grouped by file with severity, message and
  line and column; clicking one jumps to the exact spot. All,
  Errors and Warnings filters, error and warning counts on the tab
  and in the bottom-right capsule, Ctrl+Shift+M to open or hide it,
  and Show problems in the command palette. The scope is open files
  only - syntax checks for TypeScript and JavaScript, full Monaco
  validation for JSON, CSS and HTML - and the pane says so.
- Check project: a button in the Problems tab and a command palette
  entry that run the project's own tools over the whole project and
  merge the results into the same list. A root tsconfig.json runs
  the locally installed TypeScript through Node with tsc --noEmit -
  never npx, which can download packages; a missing local install is
  said plainly. A Cargo.toml at the root or in src-tauri/ runs
  cargo check with JSON diagnostics. Fixed commands only, no shell,
  no npm scripts; bounded output, a three-minute limit for tsc and
  ten for cargo, and a cancel button while it runs. Results replace
  the previous run, clear when the project closes or changes, dedupe
  against the live open-file list, and diagnostics outside the
  project are skipped and counted. The summary line says what ran,
  what it found, and when. Not a language server - results are as
  fresh as the last check.
- A terminal stack: with two or more terminals, a vertical list
  down the right side of the terminal shows one row per session,
  active highlighted, click to switch, a cross on each row to close
  just that session, and a plus at the top for a new one. It works
  in the bottom panel and in the editor area, and switching or
  closing one terminal never touches the others. A single terminal
  keeps its header pill, with no stack.

### Changed

- The Explorer no longer shows .git at all - not at the project
  root, not nested in a sub-project, not inside an expanded lazy
  folder. node_modules and the other heavy folders still show
  dimmed and load one level at a time, and the Git panel, search
  and palette are unaffected.

## [0.3.4] - 23 December 2026

### Fixed

- CI lint passes again. Terminal creation now takes one options
  struct in Rust and one arguments struct at the Tauri command,
  instead of eight loose arguments Clippy rightly refused. No
  lint was silenced.

- Velora no longer reloads itself during ordinary work in dev.
  The Vite watcher ignored only src-tauri, and a custom ignore
  list replaces Vite's defaults, so .git and node_modules were
  being watched: opening the Git panel or running a small
  terminal command wrote files there and Vite answered with a
  full page reload, blurring and redrawing the screen. The
  watcher now ignores .git, node_modules, generated output and
  Rust build folders, so only real source edits hot-update.
- The last Rust dead-code warnings are gone: the unused plan_run
  wrapper was removed, and TermTint role styles and the warning
  line now run through Velora's own log lines. The dev start
  check also prints the installed and locked monaco-editor
  versions and refuses a lockfile downgraded below 0.58, instead
  of staying silent while Vite fails on the worker imports.
- monaco-editor is back on 0.58 in package.json, matching the
  lockfile again. A later local update changed only package.json
  to 0.53, leaving the lockfile at 0.58, so npm ci refused the
  out-of-sync pair and both CI jobs failed at their first step.
  A local dependency update had quietly put 0.53 back, while the
  code uses the 0.58 worker paths and TypeScript API, so CI and
  the dev server both failed to resolve the Monaco workers. The
  worker imports are also aliased straight to the files inside the
  installed package, so resolution no longer depends on the
  package exports map.
- The Monaco worker imports now name the exact .js files, and the
  dev start check also verifies those worker files exist, not only
  the package version. A partial or stale install heals with a
  clean reinstall before the dev server starts, instead of Vite
  failing on the json worker import. Pulling while the dev server
  is already running still needs one stop and start, because the
  check runs before the server starts.
- Closing the last terminal now closes the bottom panel by itself,
  like VS Code, instead of leaving an empty section behind.
  Reopening the terminal brings the panel back with Terminal and
  Output as tabs in the same header line and a fresh shell running.
  Closing the last terminal in the editor area removes the Terminal
  pill without forcing the panel open, and an Output tab already
  showing its logs is left alone.
- The dev start check now compares each installed package version
  with the exact version package-lock.json pins, not just whether
  the package folder exists. A stale monaco-editor from before a
  pull - for example 0.53 where 0.58 belongs - used to pass the
  check and then fail in Vite with an unresolvable worker import.
  Now the check installs the pinned versions and clears Vite's
  cache, so pulling and running heals itself.
- Reopening Velora no longer signs you out of GitHub when the
  sign-in check fails for a passing reason - network not ready yet,
  a timeout, a GitHub rate limit or outage. The saved token is now
  deleted only when GitHub itself rejects it, and the Git panel says
  plainly when a saved sign-in could not be confirmed, with a Try
  again button, instead of silently showing the sign-in card.

### Changed

- Launch is lighter. Search, Git, Extensions, Upcoming, the
  extension page, the inspector and the image, SVG and licence
  previews now load on first use instead of at startup, and the
  Search and Git panels mount on first visit rather than hidden
  beside the tree. The launch chunk went from 545 kB to 469 kB.
  The production build also targets the modern WebView engine
  Velora actually runs in, with no modulepreload polyfill.
- The bundle is about 9 MB smaller. Font packages ship every face
  as woff2 plus a woff fallback for old browsers; Velora runs in
  WebView2, which uses woff2, so the unused woff copies no longer
  ship. Same fonts on screen, smaller installer and faster
  updates.

### Added

- TermTint colours are now the terminal default. The complete
  styling core is ported to Rust with credit to Hasher Amin under
  its MIT licence: sixteen colours, styles, RGB and 256-colour
  rendering, hex parsing, the downgrade ladder, stream detection
  honouring NO_COLOR and FORCE_COLOR, print-helper line builders
  and log lines. New terminals show a coloured welcome and
  palette, F5 shows an accent run banner, and shell exit lines
  are green or red. Preferences can turn it off; user shell input
  and program output are never rewritten. See docs/termtint.md.
- The terminal can live in the editor area. "Move to editor" in the
  terminal header (or the command palette) puts it in the editor
  sheet as a Terminal pill, full height, for long sessions; "Move to
  panel" brings it back to the bottom panel. Sessions, running
  processes and scrollback survive the move both ways - nothing
  restarts. Ctrl+backtick shows or hides it wherever it lives,
  Ctrl+Shift+backtick still opens a new terminal there, F5 runs into
  it, and the placement is remembered across restarts. The terminal
  surface is now a calm grey with rounded corners matching the IDE
  cards, in both homes.

## [0.3.3] - 23 December 2026

### Added

- Extension management like an IDE should have: the sidebar lists
  Installed and Available extensions with search, and clicking one
  opens its page in the editor sheet, like opening a file. Install,
  Uninstall, Disable and Enable live on that page, instead of a
  toggle switch, and so does selection: Select theme in Themes,
  Select font in Fonts. Uninstalling a built-in official extension removes it from
  Installed and stops its contributions without pretending files were
  deleted; uninstalling your own extension folder sends it to the
  Recycle Bin. There is no online marketplace yet, no download counts
  and no ratings, and the panel says so. Publishing is official-only:
  only ARQYON Tech releases official extensions, and anyone who wants
  theirs published requests it through a GitHub issue for review.
- Official Fonts and Themes extensions. All ten bundled code fonts
  live in Fonts; Themes carries Aurora Dusk, Jade Studio, Champagne
  Evening and Rose Quartz. Choose a font or theme on the extension
  page, in Preferences, or from the command palette with the new
  Change font and Change theme commands - one shared choice.
  Disabling or uninstalling Fonts falls back to the built-in
  JetBrains Mono; disabling or uninstalling Themes falls back to the
  built-in Evening and Morning light.
- Upcoming button in the dock, after Preferences: code extensions,
  language servers, pull requests, split editing, C++, in-app
  updates, Linux then macOS and code signing, each honestly marked
  not built yet, with no promised dates.
- Declarative extensions, step 1: themes, fonts, snippets and
  language packs from a `velora-extension.json` manifest, discovered
  and validated in the Rust core. Official ARQYON Tech extensions
  ship built in; your own are added by dropping a folder into the
  extensions folder and work locally, published nowhere. No extension
  code runs, permissions are declared in the manifest and shown in
  the sidebar, and invalid extensions report why they did not load.
  Format in docs/extensions.md.
- Code font picker: ten bundled free fonts (JetBrains Mono, Fira
  Code, Cascadia Code, Monaspace Neon, Geist Mono, Hack, IBM Plex
  Mono, Source Code Pro, Iosevka, Victor Mono) with live previews,
  applied to editor and terminal, remembered across restarts,
  lazy-loaded so launch stays fast. Ligatures toggle and a custom
  system font name are included. Licence texts are in
  docs/font-licences/.
- Session restore: launching Velora reopens the last project through
  the same Rust workspace validation as a hand-picked folder, with
  open tabs, active file, cursor and scroll positions, sidebar view
  and width, bottom panel state and preview modes. Inactive tabs are
  metadata-only until first opened, so launch stays lazy. Unsaved
  buffers return through the existing recovery copies; recovery
  copies for files outside the restored session still prompt. If the
  last folder is missing or inaccessible, Velora falls back to the
  welcome screen with a plain note and keeps the project in Recent
  projects. Close project clears the Rust-held root and makes the
  next launch start on the welcome screen.
- One bottom panel for Terminal and Output: `Ctrl+J` toggles the
  panel, `Ctrl+backtick` the terminal tab, and
  `Ctrl+Shift+backtick` always opens a brand-new terminal. Sessions
  and scrollback survive hiding the panel.
- The file tree shows everything: `node_modules`, gitignored folders
  and binary files included. Ignored entries are dimmed, heavy
  folders load one level at a time when expanded so project open
  stays fast, and search, replace and the file palette keep skipping
  ignored files. Binary files refuse plainly when opened; images
  still open in the viewer.
- The sidebar resizes by dragging its edge, collapses with `Ctrl+B`,
  and remembers its width and open state. Overflow stays inside the
  card at every width.
- User documentation in `docs/`, with an index: getting started,
  studio, editing, terminal, Git and GitHub, extensions, settings,
  shortcuts, security, troubleshooting and the honest roadmap.
- `CODE_OF_CONDUCT.md` in the repository root, adapted from the
  Contributor Covenant 2.1, linked from CONTRIBUTING and the README.

### Changed

- `npm run tauri dev` now installs new packages by itself after a
  pull that added dependencies, instead of failing at launch with a
  module resolve error.

### Removed

- The scratch note. It is gone from the welcome screen, the dock and
  the command palette, and session restore no longer resurrects it.
  Stored scratch text and old recovery copies are cleared quietly on
  first launch.

### Fixed

- Choosing a code font now really changes the editor and terminal.
  Both measured their character cells before the lazy webfont files
  arrived and kept the fallback font's metrics; Velora now waits
  for the font itself and measures again when it lands.
- Sidebar resize no longer jumps when the interface zoom is not
  100 percent; the drag now follows the cursor exactly.
- GitHub sign-in no longer sits on a permanent loading state when
  the check fails; it names the problem and offers a retry.
- The Git sidebar section scrolls as one card instead of locking.
- A mojibake shortcut glyph in the command palette.

### Security

- Strict Content Security Policy instead of none, with Monaco
  workers, Tauri IPC, Markdown images, the localhost preview and the
  in-app browser kept working.
- The opened project root is held in Rust state; commands no longer
  trust a root value sent by the UI.
- Deleting a file or folder from the tree, and uninstalling a user
  extension, sends it to the Recycle Bin instead of deleting it
  permanently.
- Pages in the in-app browser can no longer read the clipboard, and
  cannot call Tauri commands.

## [0.3.2] - 22 December 2026

### Added

- Find and replace like VS Code. In the current file, `Ctrl+F` and
  `Ctrl+H` open Monaco's widget with match count, next/previous, replace
  one and all, case, whole word and regex. Across the project
  (`Ctrl+Shift+F`), search counts every match grouped by file, and
  replace previews how many replacements in how many files, lets each
  file be included or left out, confirms before writing, writes
  atomically, skips binary and gitignored files, and never touches a
  file open with unsaved changes - those are named and skipped.

- GitHub sign-in like VS Code, through GitHub's OAuth device flow: a
  code in Velora, approved at github.com/login/device, no password in
  the app and no client secret. The token lives in the operating
  system's credential store only, and signing out deletes it. An
  already signed-in GitHub CLI is recognised too.
- Sign-in is required before committing or any GitHub action (push,
  pull, fetch, merge, rebase, force-push, changing remotes), enforced
  in the Rust core as well as the panel. Status, diffs, history and
  staging stay available signed-out; editing, terminal and previews
  are never gated.
- The signed-in profile (name, avatar, login) in the Git panel, the
  commit identity this repository will use, and one button to set the
  local identity from the GitHub profile.
- Sign-in needs a one-time OAuth App client ID pasted into
  `src-tauri/src/auth.rs`; until then the panel says so plainly and
  points at `gh auth login`. Steps in docs/github-sign-in.md. Pull
  requests and issues remain coming, built on this sign-in.

## [0.3.1] - 22 December 2026

### Fixed

- Image files (PNG, JPG, GIF, WebP, BMP, ICO, AVIF) now open in a
  read-only viewer with fit and zoom instead of being refused as binary.
  Dimensions, format and size appear in the context inspector; autosave
  and crash recovery never touch them. Images above 25 MB are refused
  with a plain message.

### Added

- The rest of everyday Git: fetch, merge, rebase, stash push/pop/list,
  branch delete, history, remote add/remove, and force-push with a lease
  behind a confirmation. A paused merge or rebase shows its conflicted
  files with Continue and Abort. When origin is on GitHub, the panel
  opens the real repository in the browser; sign-in, pull requests and
  issues remain coming, labelled as such.
- Live SVG preview with Source, Split and Preview views. Editing the
  source re-renders within a beat, and a debounced watcher refreshes
  open SVGs and images when another tool changes them on disk. The
  preview renders through an image data URL, so scripts inside an SVG
  never run.

## [0.3.0] - 21 December 2026

### Added

- Crash recovery copies stored in Velora's app data folder, per-document
  recovery prompts, and close-time backup flushing. Recovery copies remain
  separate from project files.
- Opt-in autosave after a delay, on document focus change, or when the app
  loses focus. The default remains off. Manual save participants can trim
  trailing spaces and manage final newlines; formatting is manual-save only.
- Atomic same-folder save attempts, disk baseline checks, and compare,
  overwrite, revert, missing-file recovery and read-only messaging.
- Markdown source-line markers, two-way scroll sync, a cursor marker,
  double-click navigation to source, and a split-preview palette command.
- Token-guarded local HTML preview reload signals with scroll restoration.

### Changed

- Markdown rendering still sanitizes before adding its own numeric line
  markers. HTML reload injection is added only to in-memory HTML responses.
- CRLF files are normalized to LF in Monaco and written back with CRLF.

### Not yet

Extensions, proper C++ configuration, language servers, a real file watcher,
local history, external formatters, preview request logging, and as-you-type
HTML preview remain future work. Disk checks run at document activation,
window focus and before run instead of using a filesystem watcher.

## [0.2.0] - 21 December 2026

Adil ran 0.1.0, liked the premium feel, and asked for the working parts. The
design didn't change; everything below was built to look like it always
belonged on the canvas.

### Added

- **A real terminal** (`Ctrl+\``): PTY in Rust via portable-pty (ConPTY on
  Windows, PowerShell by default), session pills, shells that survive hiding
  the card, and a chip that opens a dev server's localhost address in the
  browser card.
- **Run the current file** (`F5`) with honest toolchain detection - Node,
  local tsx/ts-node, Python, cargo/rustc, Go, Java, PHP, PowerShell, simple
  C/C++ single-file compile - and plain words when something isn't installed.
- **Git that acts**: stage/unstage, discard with confirmation, commit,
  branches, pull/push with git's own output, side-by-side diffs, init.
- **Markdown preview** (source / split / preview), sanitised with DOMPurify,
  relative images through the preview server.
- **In-app browser + HTML preview**: address bar that understands a bare port,
  dev-port shortcuts, one-click HTML preview with reload on save, served by a
  token-guarded 127.0.0.1 static server in the core. Sites that refuse framing
  get an honest explanation and an external-open button.
- **VS Code-style files**: creation follows the tree selection and happens
  inline at the right indentation, nested paths included; inline rename,
  confirmed delete, glass context menu, tree keyboard navigation.

### Changed - speed, measured

- Project scan on a synthetic 12,001-file tree: 473 ms → 31 ms (ignore
  patterns classified once instead of wildcard-matching every pattern against
  every entry). Worst-case search 799 ms → 295 ms; search that hits the result
  limit 490 ms → 45 ms.
- Initial JS 4,540.9 kB → 417.9 kB (−91%): Monaco, terminal, Markdown, browser,
  palette, settings and diff all lazy-load.
- Typing no longer re-renders the studio (0 tree/dock mutations across 55
  keystrokes, measured), the tree windows large projects (39 rows in the DOM
  for 10,000), and the aurora stopped asking WebView2 for a 90px blur per
  frame - same look, plain compositor work.

### Not yet

Extensions and proper C++ configuration are next, in that spirit: language
servers, GitHub sign-in/PRs, file watching, split editing and project-wide
replace remain labelled coming. Windows runtime (ConPTY, PowerShell quoting
executed for real, WebView2) still needs Adil's machine; the full crate
type-checks and passes clippy for the Windows target, and CI runs the tests
there.

## [0.1.0] - 21 December 2026, the first build

The whole editor, from an empty folder:

- **The studio canvas.** Aurora light over a deep backdrop with fine grain, and
  every surface floating on it as frosted glass. No activity bar, no tab strip,
  no status bar. Evening and Morning lights, four accents, Fraunces for
  headings, Inter for the interface, JetBrains Mono for code.
- **A native Rust core** (`src-tauri/src/core.rs`) that scans projects with
  ignore rules, reads and writes files with size and binary guards, creates
  files and folders, searches a whole tree, and reads git status. Paths are
  canonicalised and proven to be inside the open project before anything
  touches them. Ten tests run against real folders on disk.
- **Editing that protects your work.** Monaco with offline workers and Velora's
  own themes, document pills with unsaved indicators, and a question before
  anything unsaved could be lost.
- **The command island**, with a palette that holds commands and files in one
  floating sheet, plus keyboard shortcuts for everything that matters.
- **The project card** - tree, search and git behind a segmented control, all
  three kept mounted so their state survives a glance elsewhere.
- **The context card**, with real file facts and a document outline that
  follows your cursor.
- **Preferences, recent projects, a scratch note and real session output**,
  all persisted where that makes sense and validated with Zod on the way back
  in.
- **CI** that builds the interface on Ubuntu and checks, lints and tests the
  Rust core on Windows.

