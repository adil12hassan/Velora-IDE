# Settings and themes

Open settings with **Ctrl+,** or from the dock.

## Appearance

Two lights: *Evening*, deep ink with aurora colour, and *Morning*, warm
paper with soft colour. Four accents: Iris, Champagne, Jade, and Rose.
Extension themes from the official Themes extension - Aurora Dusk,
Jade Studio, Champagne Evening, Rose Quartz - apply to the whole
studio and the editor at once. Choose them with **Select theme** on
the Themes extension page (Extensions in the dock, then click
Themes) or with the command palette's **Change theme** commands. Disabling or
uninstalling Themes falls back to Evening and Morning.

Motion respects `prefers-reduced-motion`.

## Editing

**Tab size** (2, 4 or 8) sets spaces per indent where the project's
root `.editorconfig` does not speak; where it does, its
`indent_style`, `indent_size` and `tab_width` win, per file.
**Wrap long lines** soft-wraps instead of scrolling sideways, in
step with **Alt+Z**. **Format on manual save** runs the same
formatters as **Alt+Shift+F** (Monaco's bundled ones, and `rustfmt`
for Rust); autosave skips formatting, and a formatter problem never
blocks the save itself.

## Code font

The ten bundled code fonts live in the official Fonts extension.
Preferences lists them, all free: JetBrains Mono
(the default), Fira Code, Cascadia Code, Monaspace Neon, Geist Mono,
Hack, IBM Plex Mono, Source Code Pro, Iosevka, and Victor Mono. Each
shows a live preview line. The choice applies to the editor and the
terminal, is remembered, and only the chosen font loads. Ligatures
can be switched off, and code size sits beside the picker.

The same choice lives on the Fonts extension page under **Select
font** and in the command palette under **Change font**. Disabling or uninstalling
the Fonts extension falls back to the built-in JetBrains Mono.

You can also type the name of a font installed on your computer, such
as Consolas, and Velora will use it if present. That font is yours,
not bundled, so it will not travel to another machine.

Licence texts for the bundled fonts are in
[font-licences](font-licences/): SIL Open Font License 1.1 for all
except Hack, which is MIT.

## What is remembered

Theme and accent, sidebar width and open state, bottom panel height and
tab, zoom, extension install, enable and disable choices, and your session: the
open project, tabs, and cursor positions. See
[Getting started](getting-started.md) for session restore.

## Where things live

Settings, recovery backups, and extensions live in Velora's per-user
app-data folder. The Extensions sidebar has an *Open extensions folder*
button that takes you straight there. Nothing is stored inside your
project folder, and Velora never writes settings into your repository.
