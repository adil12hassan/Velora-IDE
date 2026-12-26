# Editing

Editing is Monaco, the editor engine from VS Code, with its workers and
typefaces shipped inside Velora. Nothing is fetched from a CDN.

## Files and tabs

Open files from the tree, with **Ctrl+P** by name, or from search results.
Open files appear as document pills. **Ctrl+W** closes whatever the
editor is showing - the current file, a diff, an extension page, or the
terminal when it lives in the editor area (hidden, never killed); the
command palette's Close editor does the same. A file with unsaved
changes always asks first: Save and close, Discard, or Cancel.
Middle-clicking a pill closes it too. Inside the terminal Ctrl+W
deletes a word instead, because the shell owns the keyboard there.

The status capsule at the bottom right shows the cursor line and
column, the active document's word and line counts, problem counts,
and the language. The counts update as you type and hide on narrow
windows. New files and folders are created
beside whatever is selected in the tree, and nested paths work.

## Find and replace

- **Ctrl+F** finds in the current file, **Ctrl+H** finds and replaces.
  Match count, next and previous, replace one, replace all, match case,
  whole word, and regex are all there.
- **Ctrl+Shift+F** searches the whole project. Every match is counted,
  grouped by file with highlighted previews. Open the chevron for replace:
  each file has a checkbox to include or leave out, and the button states
  the plan before anything writes, for example "Replace 12 matches in
  4 files". A confirmation repeats it. Files with unsaved changes are
  named and skipped, never overwritten. Binary and gitignored files are
  skipped too.

## Formatting and indentation

**Alt+Shift+F** formats the current document, and the command palette
has Format document and Format selection. Formatting edits the buffer
only - it never saves. TypeScript, JavaScript, JSON, CSS, SCSS, Less
and HTML use Monaco's bundled formatters; Rust goes through your
system `rustfmt` (install it with `rustup component add rustfmt` if
Velora says it is missing). A language with no formatter yet says so
plainly instead of pretending.

Indentation follows the project's root `.editorconfig` where it
speaks - `indent_style`, `indent_size` and `tab_width`, including
per-file sections like `[*.rs]` - and your Tab size preference
everywhere else. **Ctrl+G** goes to a line, **Alt+Z** toggles word
wrap.

## Problems

**Ctrl+Shift+M** opens the Problems tab in the bottom panel, and the
command palette has Show problems too. It lists real diagnostics from
Monaco for the files you have open, grouped by file, with severity,
message and line and column. Clicking a problem opens that file and
jumps to the exact spot. The filter narrows the list to All, Errors
or Warnings, the counts ride on the Problems tab, and the capsule at
the bottom right carries the same error and warning counts - click
them to open the tab.

Open-file problems are live. TypeScript and JavaScript get syntax
checks there, because semantic checking needs the whole project;
JSON, CSS and HTML carry their full Monaco validation.

**Check project** - the button in the Problems tab, or the command
palette - is the whole-project answer. It runs the project's own
tools and merges their results into the same list, labelled `tsc` or
`cargo` with the error code where there is one:

- A `tsconfig.json` at the project root runs the locally installed
  TypeScript (`node_modules/typescript`, through Node) with
  `tsc --noEmit`. Velora never uses npx, because npx can download
  packages; if TypeScript is not installed in the project, the pane
  says so instead.
- A `Cargo.toml` at the root, or in `src-tauri/`, runs
  `cargo check`. That writes to `target/`, as it does in a terminal,
  and it runs the project's build scripts, exactly as cargo always
  does. A first build can take minutes; the check can be cancelled,
  and it stops on its own after ten minutes (three for tsc).

Re-running replaces the previous check results; closing or switching
project clears them. Diagnostics in files outside the project, such
as a dependency in the cargo registry, are skipped and counted in
the summary line, which also says when the check ran. This is not a
language server: results are as fresh as the last check, and
language servers are still coming.

## Autosave and recovery

Velora keeps a hot-exit backup of unsaved work. Close the app, or lose
power, and your unsaved buffers come back marked unsaved. Saves are
atomic, and if a file changed on disk underneath you, Velora refuses to
overwrite it silently and tells you.

## Previews

- **Markdown** - Source, Split, and Preview, with scroll sync. **Ctrl+Shift+V**
  toggles preview for Markdown files.
- **HTML** - a live preview served locally, reloading in place, with
  request logs in the Output tab.
- **SVG** - Source, Split, and Preview. Editing re-renders in about
  200 ms, and a disk watcher refreshes open SVGs and images changed
  outside Velora. SVG scripts never run in the preview.
- **LICENSE** - LICENSE, COPYING, NOTICE, and friends open in a clean
  readable preview with Source, Split, and Preview. The licence name, such
  as MIT, shows only when the text itself proves it.
- **Images** - PNG, JPG, GIF, WebP, BMP, ICO, and AVIF open in a read-only
  viewer with fit, zoom, actual size, and dimensions in the context card.
  Images over 25 MB are refused plainly.
- **README** files preview rendered, badges and all.

## Deleting

Deleting a file or folder from the tree sends it to the Recycle Bin, so
you can restore it from there. Velora says so in the confirm dialog.
