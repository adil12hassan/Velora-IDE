# Codex prompt - Velora 0.3.0: autosave, crash recovery, and finished previews

> Paste everything below the line into Codex, inside the Velora repository.

---

You are working on **Velora**, my personal desktop IDE (ARQYON Tech), currently at 0.2.0.
Read the code before you change it - most of what this task touches already exists and
works. Your job is to make saving bulletproof and to finish the preview features, not to
rebuild them.

I studied how VS Code (microsoft/vscode, MIT) actually behaves here - its working-copy
backup service, save participants, dirty-write protection, Markdown scroll sync, and
Microsoft's Live Preview extension - and the spec below describes that proven behaviour
adapted to Velora's own stack. Implement it cleanly in Velora's idiom. Do not copy VS Code
code or its UI; the design being original is the whole point of this project.

## The stack and the rules you must not break

- Tauri 2, Rust core in `src-tauri/src/` (`core.rs` filesystem, `git.rs`, `runner.rs`,
  `terminal.rs`, `preview.rs`, thin wiring in `lib.rs`). React 19, strict TypeScript with
  **no `any`**, Tailwind CSS v4, Zod, Monaco, xterm.js, marked + DOMPurify.
- The frontend never touches the filesystem. Every disk operation is a Rust command,
  every IPC response and persisted setting is Zod-parsed in `src/lib/types.ts` /
  `src/lib/core.ts` before the UI trusts it.
- Rust enforces its own boundaries whatever the UI asks: targets are canonicalised and
  proven inside the open project (`..` and symlinks don't get a way out), work is
  bounded, binary and non-UTF-8 files are refused, and errors are sentences a person
  can act on, not error codes. Keep that standard for anything you add.
- The design is a studio canvas: floating frosted glass over aurora light, command
  island, document pills, inspector, capsule dock, two lights (Evening/Morning), four
  accents, Fraunces/Inter/JetBrains Mono. New surfaces must look like they always
  belonged. No activity bar, no flat tab strip, no thin status bar, ever.
- Nothing fake. If something isn't built, label it "coming" in the UI and say so in the
  README. No placeholder data presented as real.
- Speed was measured and fixed in 0.2.0 - don't regress it. Document text lives in the
  store in `src/lib/documents.ts`, outside React state, so a keystroke never re-renders
  the studio. Monaco, terminal, Markdown, browser and diff all lazy-load. Your autosave
  timers and preview sync must respect both facts.
- Minimal dependencies. The Rust core is std-only apart from serde, portable-pty and
  getrandom, on purpose. If you think you need a new crate or npm package, justify it in
  your report; prefer not to.

## Where things are today (verify this, don't trust it blindly)

- `src/lib/documents.ts` - text store, `dirty` derived from content vs saved content.
- `src/App.tsx` - `saveDocument`, `guardUnsaved`, `onEdit`, document pills, notices and
  confirm sheets. `OpenDocument` carries `modifiedMs`, but nothing checks it on save,
  and after a save it's set to `Date.now()` rather than the real disk time.
- `src-tauri/src/core.rs` - `write_file` is a plain `fs::write`: not atomic, no mtime
  check, no read-only handling beyond the OS error. `MAX_FILE_BYTES` is 5 MB.
- `src/components/MarkdownPreview.tsx` - source/split/preview modes, sanitised rendering,
  relative images through the preview server, 160 ms debounce, unsaved edits included.
  **No scroll sync, no cursor marker, no double-click to source.**
- `src/components/BrowserCard.tsx` + `src-tauri/src/preview.rs` - in-app browser card
  (sandboxed iframe), address bar that understands a bare port, dev-port shortcuts,
  token-guarded 127.0.0.1 static server, HTML preview that reloads by remounting the
  iframe on any save (scroll position is lost), terminal chip for detected localhost URLs.
- There's no autosave, no backup of unsaved work, no file watching, and closing the
  window with unsaved changes loses them. That last one is the most important thing in
  this task.

## Part 1 - Saving you can trust

### 1.1 Hot-exit backup (always on, do this first)

This is separate from autosave and it matters more. VS Code backs up dirty buffers in the
background roughly a second after typing stops, whether or not autosave or hot exit is
enabled, deletes a backup when the file becomes clean, and restores what's left on next
launch. Do the same:

- Backups live in Velora's app data directory (Tauri's `app_data_dir`, identifier
  `com.arqyon.velora`), never inside the user's project. One folder per project (hash of
  the canonical root path), one file per document (hash of the canonical file path), plus
  a small JSON manifest per project recording root path, file path, backup time, and the
  disk mtime/size the buffer was based on. Hash with std only - write a tiny stable hash
  (FNV-1a or similar) rather than adding a crate, and store the real path in the manifest
  so a hash collision is detectable, not silent.
- New Rust module `src-tauri/src/backup.rs`, unit-testable without Tauri types like the
  others. Commands: write a backup, discard a backup, list backups for a project, read
  one, clear a project's backups. The base directory is passed in from `lib.rs` so tests
  can use a temp folder.
- Frontend: debounce ~1s after the last edit per document, coalesce, never write a backup
  for a clean document, discard the backup on successful save, on discard-changes, and
  when a document is closed clean. Scratch note included - it's a document too.
- Restore: when a project opens and backups exist for it, don't silently apply them and
  don't silently drop them. Show one glass sheet - "Velora found unsaved work from
  <when>" - listing the files, with Restore all / Discard / per-file choice if it's clean
  to do. Restored documents open dirty, with the backup text in the buffer and the current
  disk text as the saved baseline, so the user sees exactly what they'd be saving. If the
  file no longer exists on disk, say so in the sheet and offer to restore it as a new file
  or discard it. If the disk file changed since the backup's baseline, mark it as a
  conflict (see 1.3) instead of pretending it's a normal restore.
- Closing the window: with backups in place, closing with unsaved work should be allowed
  and calm, the way VS Code's hot exit feels - flush pending backups first (don't wait out
  the debounce), then close. Add a setting to ask instead, for people who prefer the
  prompt. Handle Tauri's close-requested event properly; never let the app hang on exit
  because a backup write failed - log it and close.

### 1.2 Autosave (opt-in)

Settings, mirroring VS Code's proven shape, in `SettingsSchema` with defaults so existing
stored settings still parse:

- `autoSave: "off" | "afterDelay" | "onFocusChange" | "onWindowChange"`, **default
  `"off"`**. That's VS Code's desktop default and it's the right one here: Velora runs
  builds and git on real projects, and surprise writes to disk should be a choice the
  user makes, not a default they discover. The backup in 1.1 is what protects them by
  default, and it doesn't touch their files.
- `autoSaveDelayMs`, default 1000, bounded (200–10000). Only meaningful for `afterDelay`;
  grey it out in settings otherwise rather than hiding it.
- `formatOnSave`, `trimTrailingWhitespace`, `insertFinalNewline`, `trimFinalNewlines` -
  all default `false` (see 1.4).
- `hotExit: "restore" | "ask"` or similar for the close behaviour above. Keep the
  settings sheet's existing look and grouping; add a "Saving" group.

Behaviour:

- `afterDelay`: per-document timer reset on each edit, so it saves after typing stops,
  not on a fixed interval. One save in flight per document; edits during a save schedule
  exactly one follow-up, never a queue.
- `onFocusChange`: save a document when the editor loses focus or the active document
  changes away from it. `onWindowChange`: save everything dirty when the Velora window
  loses focus (Tauri window focus event, not just DOM blur).
- Autosave goes through the same `saveDocument` path as Ctrl+S, with a reason parameter
  (`"manual" | "autoDelay" | "autoFocus" | "autoWindow" | "run"` or similar). One save
  pipeline, no parallel implementation. F5's save-first and HTML preview's save-first
  keep working.
- A failed autosave must not spam notices every second. Report the first failure for a
  document, then stay quiet until something changes (the document is edited again, or a
  manual save is attempted), and keep the document visibly dirty with the reason available
  in the inspector/output. Read-only files are the common case here: detect read-only in
  Rust and say "This file is read-only, so Velora isn't autosaving it" once, plainly.
- Autosave never saves a document that's in conflict (1.3), never saves the diff view,
  and never runs while a confirm sheet about that document is open.
- Switching the setting takes effect immediately: turning autosave on saves what's already
  dirty according to the new mode, turning it off cancels pending timers.

### 1.3 Save conflicts and changes on disk

Right now Velora will happily overwrite a file that changed underneath it. Fix that
properly - this is VS Code's "preventing dirty writes":

- `write_file` gains the expected baseline (mtime ms + size, as read) and returns a typed
  outcome rather than a bare string for this case: saved (with the **real** new mtime and
  size from disk), conflict (disk mtime/size differ from the baseline), or missing (the
  file was deleted or moved). Zod-parse the outcome on the frontend. Mtime granularity on
  Windows isn't perfect, so compare size too, and treat "same mtime, same size, different
  content" as a known limit you note in the README rather than a problem you solve with
  hashing every save - unless hashing is cheap enough that you can prove it doesn't hurt,
  in which case do it and show the numbers.
- On conflict the document stays dirty and can't be autosaved until it's resolved. The
  notice offers Compare / Overwrite / Revert. Compare opens the existing Monaco diff
  (disk on the left, buffer on the right) with Accept-mine (overwrite) and Revert actions
  in the diff header. Overwrite is an explicit user action that passes a force flag.
  Revert reloads from disk and discards the buffer and its backup.
- Clean documents that change on disk should just reload, quietly, preserving cursor and
  scroll where they still make sense. Velora has no file watcher and I'm not asking you to
  add a watcher crate in this round: check baselines at the moments that matter - window
  focus regained, document activated, before run, after git operations that can change the
  worktree (pull, branch switch, discard). One batched Rust command that stats a list of
  open paths, so this costs one IPC call, not twenty. If a clean file was deleted, close
  it with a notice; if a dirty one was deleted, keep the buffer, mark it missing, and let
  the user save it back or discard it.
- The file tree refreshing after external changes is welcome if it falls out naturally
  from the focus check, but don't build a watcher and don't rescan a 12,000-file project
  on every focus event without measuring it.

### 1.4 Atomic writes and save participants

- Make `write_file` atomic: write to a temp file in the same directory, flush, then rename
  over the target. On Windows, renaming over an existing file needs care (and a file held
  open by another program can refuse) - handle the failure by falling back to a direct
  write only when that's safe, and say what happened in the error if it isn't. Preserve
  the target's permissions/read-only state, and never leave temp files behind on error.
  Same treatment for backup writes and the manifest.
- Save participants, in order, all opt-in: trim trailing whitespace, final-newline
  handling, then format. Formatting uses Monaco's own document formatting for languages
  it supports (`editor.action.formatDocument` or the formatting provider directly); if a
  language has no formatter, format-on-save is a no-op for it, not an error. Don't invent
  external formatter integration (Prettier, rustfmt) in this round - note it as future
  work.
- Copy VS Code's rule here, because it exists for a good reason: **`afterDelay` autosaves
  skip formatting**, since reformatting code under someone's cursor mid-thought is hostile.
  Manual, focus-change and window-change saves format. Whitespace trimming runs on every
  save, but on an autosave leave the cursor's own line alone. Add "Save without
  formatting" to the command palette.
- Participants must not move the cursor or break undo. Apply edits through the Monaco model
  as one undoable operation where you can, and restore selection/scroll where you can't.

## Part 2 - Previews that feel finished

### 2.1 Markdown scroll sync

VS Code syncs by source line, not by proportion, and that's why it feels right. Its
renderer stamps block elements with their source line, the preview builds a sorted map of
element offsets to lines, and each direction interpolates a fractional line between
neighbours. Do the equivalent with marked:

- Emit `data-line` on block-level elements. marked's tokens carry raw text, so you'll need
  to track line numbers through lexing - find the clean way (a `walkTokens`/renderer
  approach that counts newlines in preceding raw tokens) and keep it in its own small
  module with tests, not tangled into the component. DOMPurify currently forbids data
  attributes (`ALLOW_DATA_ATTR: false`); allow `data-line` specifically and validate it's
  numeric after sanitising. Don't weaken the sanitiser beyond that.
- Both directions, separately toggleable in settings, both on by default: editor scroll
  moves the preview, preview scroll reveals the matching line in Monaco. Interpolate
  between neighbouring mapped elements; handle multi-line code blocks, tables and images
  whose height isn't known until they load (rebuild the offset map on image load and on
  resize, debounced).
- No feedback loops: mark programmatic scrolls and ignore the echo, with a short
  suppression window and a "who scrolled last" guard. This is the part everyone gets
  wrong, so test it by scrolling fast in both panes.
- Cursor marker: a subtle accent bar in the preview margin for the block containing the
  cursor line, toggleable, on by default if it looks calm. Double-click an element in the
  preview to jump the editor to that source line (switching out of preview-only mode if
  needed).
- Keep the render debounce, but preserve preview scroll position across re-renders - right
  now a re-render can jump the reader, which is exactly what sync is supposed to prevent.
  If incremental DOM patching is clean to do, do it; if it isn't, restoring scroll by
  source line after render is acceptable. Say which you chose and why.
- Shortcuts: Ctrl+Shift+V toggles preview for a Markdown file, and a palette command for
  split. Check for clashes with existing Velora shortcuts before you bind anything.

### 2.2 HTML preview and the browser card

- **Live reload without losing your place.** Today any save remounts the iframe and the
  page jumps to the top. Instead, the preview server should tell the page to reload:
  inject a tiny reload client into HTML responses (only for Velora's own preview server,
  only into `text/html`, never into the user's file on disk) that long-polls or uses
  Server-Sent Events on a token-guarded endpoint, and preserves scroll position across
  the reload. SSE over `std::net` is very doable; a WebSocket implementation is not worth
  hand-rolling here. CSS-only changes ideally swap stylesheets without a full reload - do
  it if it's genuinely simple, otherwise scroll-preserving reload is enough and you should
  say so.
- Refresh policy as a setting, like Live Preview's: on save (default), as you type
  (debounced, and only if you can serve the unsaved buffer honestly - that means the
  server consulting an in-memory overlay for dirty documents, which is a real design
  decision, not a hack), or never. If the overlay is too much for this round, ship
  on-save and never, and label as-you-type as coming rather than faking it with autosave.
  Honour a `data-server-no-reload` style opt-out on the page if it's cheap.
- Only reload previews that the saved file could plausibly affect, and debounce bursts -
  Save All shouldn't reload the page eleven times.
- Server logging, lightly: the output panel can show preview requests (method, path,
  status) behind a toggle, and a 404 for a missing asset should be visible somewhere
  rather than a mystery. Bounded ring buffer in Rust, no unbounded log growth.
- Browser card polish that earns its keep: remember the last dev-server address per
  project, a hard-reload that bypasses cache, copy-address, and a clear state when a dev
  server that was running stops answering. Keep the honest framing-refusal message.
  Don't attempt a native child webview, devtools, or sign-in support in this round.

### 2.3 What RSCode confirms, and the few places it changes the advice

I also studied RSCode (rokartur/rscode, Apache-2.0): VS Code 1.151.0 rebuilt as one
native Rust process on GPUI, tracking 442 parts of VS Code in a compatibility ledger,
with extensions running unchanged in VS Code's own extension host on Bun. Understand what
it is before taking anything from it - it's a 1:1 port built with very large amounts of
AI assistance, so its autosave, backup and conflict behaviour *is* VS Code's behaviour,
deliberately. It doesn't give you a second opinion on Part 1; it confirms the spec above
is implementable in Rust, and its value to Velora is in specific Rust-side decisions, not
parity. Velora is not chasing VS Code parity and shouldn't start.

Two licence notes, briefly. RSCode is Apache-2.0 and Velora is MIT, so copying its code
would pull Apache obligations (notice, patent grant, marking changes) into files that are
currently clean MIT. The instruction from the top of this prompt stands and now covers
both editors: implement the behaviour in Velora's idiom, copy no code.

What to actually take:

- **Invariants worth adopting as rules, because they're cheap now and expensive later.**
  RSCode's architecture states them plainly: the main thread never waits for another
  process or the disk; models are plain data and functions that don't call the UI, so
  their tests need no window; only one crate depends on the UI framework; everything else
  forbids `unsafe`. Velora's equivalent, which your new code should hold: Rust modules
  (`core.rs`, `backup.rs`, `preview.rs`) stay testable without Tauri types, no disk I/O
  blocks the webview, and backup/autosave writes happen off any path a keystroke touches.
  If `backup.rs` needs `unsafe` or a Tauri type to work, the design is wrong - fix the
  design.
- **Performance is budgets and gates, not adjectives.** RSCode opens a 21,627-file
  checkout ready in about 2.5s at ~240 MiB peak against VS Code's ~14s and 1,210 MiB,
  and it got there less through Rust itself than through rules it enforces: work in
  proportion to what's in view, compute once where state changes rather than on every
  read, notify the smallest view, tokenise in slices, and measure before and after on the
  same machine. Each rule has a named regression behind it - 14 regexes compiled per row
  made one scroll frame 37 ms. Velora already measured its scan and search in 0.2.0;
  your job is to not regress those numbers and to report the new costs honestly. Backup
  writes, baseline stats and preview sync all run during typing, so show me what they
  cost: a keystroke with backup pending, a focus-regain check with twenty open files, a
  Markdown re-render on a long README. If you can't measure something, say so rather than
  calling it fast.
- **Terminal: don't rewrite it.** RSCode replaces xterm.js with libghostty-vt and runs
  three threads per terminal (read, write, wait for exit) behind its own PTY, ConPTY on
  Windows. Velora's portable-pty plus xterm.js is the right size for a Tauri app, and
  Ghostty's engine would buy rendering speed Velora can't use inside a webview. The one
  lesson worth keeping is the threading discipline: reads, writes and exit-waiting must
  never block each other or the UI, and closing a session must actually reap the process.
  Check Velora's `terminal.rs` against that while you're nearby, and report what you find
  - but a terminal rewrite is out of scope.
- **Webviews are the hard part, and their ledger proves it.** Of 442 tracked parts,
  `workbench/contrib/webview` carries the most open gaps of anything in the project -
  more than the editor itself - even with a native web view per panel. Focus, keyboard
  routing, positioning, lifecycle and messaging are where native webviews bleed time.
  That's independent confirmation of the decision in 2.2: Velora keeps its sandboxed
  iframe and its honest framing-refusal message, and you shouldn't propose a Tauri child
  webview as an improvement in this round. If you think the iframe genuinely can't do
  something the spec asks, name the specific thing in your report instead of switching
  approach.
- **Search via ripgrep is a real option, later.** RSCode runs one ripgrep process per
  search, as VS Code does. Velora's Rust search is bounded and fast enough at its current
  scale (295 ms worst case on 12,001 files), so don't replace it now. Note it in the
  README's future work if project sizes start hurting.

### 2.4 Extensions - read this, don't build it

Extensions are my next round, not this one, but I want the design decision recorded now
because RSCode's answer is the most instructive thing in the whole project and it would
be easy to be misled by how clean it looks.

RSCode doesn't implement an extension API. It runs VS Code's actual extension host -
upstream TypeScript compiled from a checkout of the release tag, lightly patched - as a
Bun process per window, speaks upstream's RPC protocol to it, generates the proxy ids
from upstream's protocol file, and answers the MainThread calls from Rust: files,
configuration, storage and search on the session thread, anything needing the workbench
forwarded to the main thread, with a queue guaranteeing the host sees edits before
answers that depend on them. Extensions come from Open VSX by default. It works, and
unmodified extensions genuinely run.

Look at what that costs before envying it. The build now needs a compiled VS Code
checkout, Node, Bun, Zig and a patch set. The host is a second process per window, around
135 MiB RSS, which is the one benchmark where RSCode can't beat Zed. Answering the API
means implementing 57-plus verified API areas and tracking them in a ledger, and every
VS Code release moves the target. That's a reasonable price for a 1:1 port whose whole
promise is "your extensions just work". It would be an absurd price for Velora, whose
promise is a personal editor with its own design - and Velora's UI isn't VS Code's, so
half the API (views, tree items, status bar entries, decorations in their exact shape)
has nowhere honest to land.

So when extensions do come, the Velora-sized version looks like this, and I'd rather you
flag conflicts with it now than discover them then:

- A small, versioned Velora API of my own, not `vscode.*` compatibility: commands,
  palette entries, settings contributions, language definitions and snippets, themes and
  accents, file-tree and inspector cards, status items in the dock capsule, and
  before/after-save hooks. Declarative contributions first - a theme or a language
  shouldn't need to run code at all.
- Code extensions run out of process (a Node or Bun sidecar, or WASM if it's clean),
  never inside the webview, talking JSON-RPC over stdio to the Rust core. The core
  validates every call against the same project boundaries as the UI, because an
  extension shouldn't get a wider filesystem than Velora gives itself. Permissions are
  declared in the manifest and shown at install time.
- C++ configuration arrives as the first serious extension or alongside the system -
  compile commands, include paths, build tasks, a language server client speaking real
  LSP to clangd/rust-analyzer rather than a bespoke protocol. LSP is the standard worth
  adopting; the VS Code extension API isn't.
- Installation from a folder or a zip first. A gallery, signing and auto-update are
  later problems, and Open VSX only becomes relevant if I ever want VS Code extensions
  specifically, which this design deliberately doesn't promise.

Your only job on extensions in this round: don't build anything that blocks that shape.
Keep save participants as a pipeline hooks could join, keep commands going through one
registry if you touch them, and say in your report if anything you wrote would make the
above harder.

## Edge cases you must handle, not discover later

- Crash or kill -9 with unsaved work, then relaunch: the work is offered back.
- File changed on disk while dirty (git pull in the terminal is the realistic case), file
  deleted while dirty, file deleted while clean, file made read-only mid-session.
- Two documents, one in conflict: autosave keeps saving the healthy one.
- A document at the 5 MB limit, a file with CRLF endings (don't rewrite line endings on
  save - preserve what the file had, and tell me in your report how Monaco's model EOL is
  being handled today), a file with no final newline, an empty file, a file that's all
  whitespace.
- Rename or delete a document that has a pending autosave timer and a backup: the timer,
  the backup and the manifest entry follow the rename or die with the delete. No orphan
  backups resurrecting deleted files on next launch.
- Switching projects with backups pending; opening the same project twice; a manifest
  that's corrupt or from an older version (ignore it gracefully, don't crash, don't delete
  the user's backups in a panic).
- Markdown with huge tables, unclosed code fences, images that 404, and a README carrying
  a script tag, an `onerror`, an iframe and a `javascript:` link - none of it runs, and
  `data-line` doesn't become a hole.
- Preview server: token still required on every route including the reload endpoint,
  traversal and symlink escapes still refused, injected reload client never written to
  disk, and stopping the server actually closes connections.

## Tests and what to report

Run all of these and show me the real results, including failures:

```powershell
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

Extend the Rust tests where the logic lives: atomic write (including failure cleanup),
conflict/missing/saved outcomes, backup write-list-read-discard round trip, corrupt
manifest, project isolation, reload endpoint auth and the HTML injection (injected once,
only into HTML, file on disk untouched). If you add frontend tests, keep the harness
light; the line-mapping module and the autosave scheduler are the two pieces that most
deserve unit tests, so structure them to be testable without a DOM where you can.

Then do these manual checks in the real app and tell me what you actually saw:

1. Type in a file, kill Velora from Task Manager, relaunch, restore the work.
2. Autosave `afterDelay` at 1000 ms: type, stop, watch the pill go clean; confirm
   formatting did *not* run, then Ctrl+S and confirm it did.
3. Edit a file in Velora and in Notepad, save in Notepad first, then save in Velora:
   conflict notice, Compare, Overwrite. Repeat and choose Revert.
4. `git pull` in Velora's terminal changing an open clean file: it reloads by itself.
5. Split Markdown on a long README: scroll each pane fast, confirm they track without
   fighting, double-click a paragraph, type a new section and confirm the preview doesn't
   jump.
6. HTML preview: scroll halfway down, change the CSS, save - the page updates and stays
   where you were.
7. Read-only file with autosave on: one clear message, not a stream of them.

Windows is where Velora runs, so if you're on Windows, say so and trust your manual checks.
If you're not, say plainly which parts are unproven (rename-over-existing, ConPTY
interactions, WebView2 iframe behaviour) rather than implying they were tested.

## Finishing

- Bump to 0.3.0 everywhere the version lives, and check you found all of them.
- Update README and CHANGELOG honestly: what's real, what's still coming (extensions,
  proper C++ configuration, language servers, a real file watcher, local history, external
  formatters). The CHANGELOG currently claims Velora has no release yet, which stopped
  being true when I published v0.0.1 - fix that line while you're there.
- Settings descriptions in plain words a person can act on. No setting that does nothing.
- Clean, meaningful commits, one per coherent piece - backup and recovery, autosave and
  conflicts, Markdown sync, live preview - in the existing conventional style. Don't
  commit `node_modules`, `dist`, `target` or `gen`, and don't touch
  `.github/workflows/ci.yml` unless a test genuinely needs it, in which case flag it
  clearly in your report.
- Your final report: what changed and where, decisions you made where I left room (mtime
  vs hashing, incremental Markdown vs scroll restore, SSE vs long-poll, CSS swap or not),
  test results, manual check results, anything you deliberately didn't do, and anything
  in the existing code you think is wrong. I'd rather hear about a problem than receive a
  tidy summary that hides one.

Work through it in the order above. Part 1.1 is the piece that stops me losing work, so if
you run short of room, that's the one that must be finished and tested.
