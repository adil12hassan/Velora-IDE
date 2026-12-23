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
lives on the `feature/termtint-rust` testing branch until it has
been tried on Windows; it is not part of the 0.3.3 release.

## Why a port, and what it does here

TermTint colours output from a Python program. Velora's terminal is
a real shell whose output Velora renders, so a Python library
cannot sit inside the Rust core, and Velora does not need help
rendering colours that programs inside the terminal produce - if
you run a Python script that uses TermTint inside Velora's
terminal, it already works today.

What Velora does need is a clean way to style its own lines in
that terminal. That is what the port is for. The first real caller
is the run banner: press F5 and the terminal shows a styled
`- Velora run: ... -` line before the command, produced by the
Rust port. The banner is display only; it is never typed into the
shell.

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

- The Python print helpers (`print_red` and friends) - Velora has
  no Python print stream to write to.
- Stream capability detection and the Windows console setup -
  Velora's terminal is rendered by xterm.js and already speaks
  truecolor, so detection would be dead code here.
- The logging integration - Velora's Output tab is its own thing.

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
