# Security and privacy

Speed and security are Velora's two stated priorities. This page says
exactly what that means today.

## Your GitHub token

Sign-in uses GitHub's device flow. There is no client secret and no
password typed into Velora. The token lives only in your operating
system's credential store, never in a file, browser storage, a remote
URL, or a log, and never reaches the frontend. Signing out deletes it.
Scopes are the minimum the current features need: `repo` and `read:user`,
explained in the panel before you approve.

## The app itself

- A strict Content Security Policy: scripts only from the app itself,
  no inline scripts, no objects, no form posts. Markdown images and the
  localhost preview still work inside it.
- The opened project root is held in Rust state. The interface cannot
  choose a different root, and every file, search, git, and terminal
  command proves its target lives inside the project.
- Pages in the in-app browser cannot call Velora's commands, cannot read
  your clipboard, and cannot navigate the app itself.
- SVG previews render as images, so SVG scripts never run.
- Release notes and extension manifests are treated as untrusted data:
  validated, size-capped, and never executed.
- Deleting from the tree goes to the Recycle Bin, not permanent deletion.

## Extensions

Extensions today are declarative: themes, fonts, snippets, language packs, and file icons.
No extension code runs. Manifests declare permissions from day one, shown
in the panel, so the model is honest before code extensions exist. When
code extensions arrive, they will run in a separate process with
permissions you approve. See [Extensions](extensions.md).

## Privacy

No account, no telemetry, no analytics. The only network requests Velora
makes are ones you asked for: a page in the browser card, a badge in a
README, a git pull, GitHub sign-in. The editor engine, language workers,
and typefaces ship inside the app; nothing loads from a CDN.
