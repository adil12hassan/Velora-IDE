# Honest limits and roadmap

What Velora does not do yet, said plainly. Nothing on this page is
labelled as working in the app until it works.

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

## Versioning

Each release is developed on its own `release/*` branch and merged when
ready. Version numbers move only when the maintainer says so. The
[CHANGELOG](../CHANGELOG.md) records what each version actually changed.
