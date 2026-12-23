# Editing

Editing is Monaco, the editor engine from VS Code, with its workers and
typefaces shipped inside Velora. Nothing is fetched from a CDN.

## Files and tabs

Open files from the tree, with **Ctrl+P** by name, or from search results.
Open files appear as document pills. **Ctrl+W** closes the current file;
middle-clicking a pill closes it too. New files and folders are created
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
