# Honest limits and roadmap

What Velora does not do yet, said plainly. Nothing on this page is
labelled as working in the app until it works.

## In 0.3.7 so far

- **Ctrl+W completed.** One close path for file, diff, extension page
  and editor terminal, unsaved work always asking first, and the
  palette's Close editor matching the shortcut exactly.
- **Status counts.** Words and lines for the active document beside
  the cursor position in the status capsule.
- **App.tsx split, step 3.** The studio footer is its own component.

Still coming in 0.3.7: a real browser inside Velora, for web search
and dev-server preview without leaving the IDE, in its own isolated
webview with no access to your files or GitHub token.

## Done in 0.3.6

- **Offline local Git.** Commit, branch, merge, rebase, stash, discard
  and remotes work signed out with no network; sign-in is only for
  push, pull, fetch and GitHub features. A saved sign-in also survives
  an offline reopen instead of looking logged out.
- **Terminal drag.** Drag the terminal between the bottom panel and
  the editor area; one header row in the editor, close cross always
  visible on every session.
- **Apache 2.0 licence** with a NOTICE attribution file. The VS
  Icons CC BY-SA credit is unchanged.
- **Simple terminal.** The TermTint styling core is removed; Velora's
  own terminal lines are plain text and programs keep their standard
  colours, like VS Code.

## Coming next

- **Code extensions.** Declarative extensions exist today: themes,
  fonts, snippets, language packs, file icons, no code execution. The Extensions
  sidebar manages them, and the dock's Upcoming button shows this
  list in the app. Code extensions will run
  in a separate process behind a small versioned API, with permissions
  you approve first. A plugin crash must never take the studio down.
- **Language servers.** Diagnostics and go-to-definition, starting with
  TypeScript and Rust. Until then the outline reads the text directly and
  says so, and Problems is open-file Monaco markers plus Check project
  (tsc and cargo check on demand), not a language server.
- **Pull requests and issues** inside Velora, built on GitHub sign-in.
- **Split editing.**

## Later

- **C++ support**, as an official extension that configures the toolchain
  for you, after a stable release.
- **In-app updates**, reading the same GitHub release the website reads.
- **Linux**, then **macOS** when it can be done properly, including
  signing. Windows is the supported platform today.
- **Code signing** for the installer, so SmartScreen stops warning.

## The road to v1.0.0

Approved by the maintainer on 24 December 2026. Each release is
developed on its own branch; nothing here is promised by a date.

- **0.3.6 - Speed and stability.** Offline local Git, sign-in that
  survives reopen, terminal drag between panel and editor, App.tsx
  split, Apache 2.0 licence.
- **0.3.7 - Editor completeness.** Ctrl+W, status counts, a real
  in-IDE browser, App.tsx split step 3.
- **0.3.8 - Git and GitHub complete.** Pull requests and issues in
  the app, OAuth scope review, split editing, file watching.
- **0.3.9 - Polish.** In-app updates, fresh screenshots and share
  images, documentation pass.
- **0.4.0 - Language intelligence.** Language servers, TypeScript and
  Rust first: real diagnostics, go-to-definition, rename.
- **0.5.0 - Code extensions.** Out-of-process plugins behind a
  versioned API with approved permissions, official-only publishing.
- **0.6.0 - Debugger.** Breakpoints, stepping, variables, Node and
  Rust first.
- **0.7.0 - Platforms.** Linux, then macOS, and code signing.
- **0.8.0 - C++ and languages.** Toolchain auto-configuration and
  first-class formatters for more languages.
- **0.9.0 - Release candidate.** Feature freeze, bug fixing,
  performance budgets, security audit, complete documentation.
- **1.0.0 - Velora complete.** Stable and signed on Windows, Linux
  and macOS. AI features come after 1.0.0, not before.

## Versioning

Each release is developed on its own `release/*` branch and merged when
ready. Version numbers move only when the maintainer says so. The
[CHANGELOG](../CHANGELOG.md) records what each version actually changed.
