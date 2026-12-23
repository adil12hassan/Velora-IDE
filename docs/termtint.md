# TermTint in Velora

Velora's Rust core contains a port of the core of **TermTint**, a
Python library for colored and styled terminal output by
**Hasher Amin**:

- Original project: https://github.com/hasheramin5-cyber/TermTint
- Also on PyPI as `termtint`, for use in your own Python projects.
- Licence: MIT. Copyright (c) 2026 Hasher Amin. The full licence
  text is at the bottom of this page and in the module header of
  `src-tauri/src/termtint.rs`.

This page exists so the credit is plain and permanent. The port
landed in Velora 0.3.4 and TermTint colours are on by default.

## Why a port, and what it does here

TermTint colours output from a Python program. Velora's terminal is
a real shell whose output Velora renders, so a Python library
cannot sit inside the Rust core, and Velora does not need help
rendering colours that programs inside the terminal produce - if
you run a Python script that uses TermTint inside Velora's
terminal, it already works today.

What Velora does need is a clean way to style its own lines in
that terminal. That is what the port is for.

## Using TermTint in Velora

TermTint is the default for Velora's own terminal lines:

- A new terminal shows a coloured welcome line and the sixteen
  colour palette.
- Press F5 and the terminal shows a styled `- Velora run: ... -`
  banner in your accent colour before the command.
- Shell exit lines are green for code 0 and red for a failure.
- Velora log lines sent to the terminal use success, error,
  warning, info and muted roles.
- Programs you run keep their own colours. Velora starts shells
  with `TERM=xterm-256color`, `COLORTERM=truecolor` and
  `CLICOLOR=1`, so git, cargo, npm and Python programs can colour
  their output. Your shell input and program output are never
  rewritten.

Turn it off in Preferences with **Terminal colours (TermTint)**.
New terminals then start with `NO_COLOR=1`. Velora also respects
an inherited `NO_COLOR`; `FORCE_COLOR=1`, `2` or `3` selects the
16-colour, 256-colour or truecolor rung. Changing the toggle
affects new terminals and new Velora lines; running shells keep
the environment they started with.

All styled Velora lines are display only. They are written to the
terminal view, never typed into the shell. Text inside them is
sanitized in Rust, so a file name or message cannot inject ANSI,
OSC, hyperlink or clipboard escape sequences.

## Using TermTint in your own Python project

Inside Velora's terminal:

```powershell
pip install termtint
```

Then use the original Python library in your script as its own
documentation describes. Velora does not bundle Python; your
project's environment stays yours.

## What was ported

- The sixteen named colors and their backgrounds.
- Text styles: bold, dim, italic, underline, reverse,
  strikethrough.
- Truecolor RGB and 256-color rendering, and `#rgb` / `#rrggbb`
  hex parsing.
- The downgrade ladder: RGB to 256-color to named color, for
  terminals that cannot show the richer form.
- `strip_ansi` and a visible-width estimate.
- The default semantic theme roles: success (bold green), error
  (bold red), warning (yellow), info (italic cyan), muted (dim).

The API is Rust-shaped: colors are an enum, so an invalid color
name cannot be expressed, and a style is a small builder value.

## What was not ported, and why

- The Python print helpers become pure Rust line builders
  (`success_line`, `error_line`, `warning_line`, `info_line`,
  `muted_line`) because a GUI has no Python print stream.
- Stream capability detection becomes `ColorSupport::detect`,
  honouring `NO_COLOR`, `FORCE_COLOR`, `TERM` and `COLORTERM`.
- The logging integration becomes `log_line`, a timestamped
  role-styled line for Velora's own terminal-bound messages.
- The Windows console setup is not needed: ConPTY and xterm.js
  already speak ANSI, so there is no console mode to enable.

No Python runtime and no new dependency were added. Styling is
string building only, with no background process, network call or
shell injection path, so the speed and security cost is negligible.

There are no terminal colour palettes in TermTint's source code to
port; the gallery images in its repository show palettes such as
Dracula and Tokyo Night rendered with the library, but the
palette values are not part of the library. A future official
Terminal Themes extension can offer palettes in that spirit, with
the same credit.

## Licence

MIT License

Copyright (c) 2026 Hasher Amin

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
