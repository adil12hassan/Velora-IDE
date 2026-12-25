# Terminal and output

Problems, Output and Terminal live in one bottom panel, as tabs on
one header line. The terminal can also move into the editor area
when you want the full height.

| Shortcut | What it does |
| --- | --- |
| **Ctrl+J** | Show or hide the whole bottom panel, on whichever tab you left it. |
| **Ctrl+`** | Show or hide the terminal, wherever it lives. |
| **Ctrl+Shift+`** | Open a brand-new terminal, every press. |
| **F5** | Run the current file. |

Multiple terminals run side by side. The bottom panel has one
header row only - Problems, Output and Terminal, with the new
terminal, move and close controls in that same row, never a second
session pill row underneath. With two or more terminals, a stack appears down the right side of
the terminal - one row per session, the active one highlighted,
click to switch, the cross on a row closes just that session, and
the plus at the top of the stack starts another. The stack works the
same in the bottom panel and in the editor area. Switching or
closing one terminal never touches the others: sessions and
scrollback stay alive while the panel is hidden. Drag the panel's
top edge to resize it; the height is remembered.

Closing the last terminal closes the bottom panel by itself, the way
VS Code does - no empty section left behind. Reopening the terminal
(Ctrl+`, Ctrl+J or the dock) brings the panel back with Problems,
Output and Terminal as tabs in the same header line, and a fresh
shell already running. Opening Problems or Output on its own does
not start a shell. **Ctrl+Shift+M** opens Problems directly.

Drag the Terminal tab, or a session pill or stack row, into the
editor area to move the terminal up there, full height, like a file;
the editor sheet lights up while you drag over it. Drag it back onto
the bottom panel to return - if the panel is hidden, a drop strip
appears along the bottom edge. While it is open in the editor there
is one header row - the session pill with its close cross,
new-terminal and move buttons - not a Terminal row above a session
row. **Move to
editor** and **Move to panel** in the terminal header do the same
without dragging, and the command palette has the same move. Sessions, running
processes and scrollback survive both moves - nothing restarts - and the
placement is remembered across restarts. While the terminal is in the
editor, the bottom panel keeps its Problems and Output tabs, and its
Terminal tab offers the way back. Closing the last terminal in the editor removes
the Terminal pill and does not force the panel open; the next terminal
opens in the panel, ready to move up again. The terminal surface is
grey with rounded corners matching the IDE cards, in both homes.

The Output tab carries run messages and preview request logs with times,
so you can see what the HTML preview actually requested.

The terminal starts in your project folder. It is a real shell, PowerShell
on Windows, with no command filtering and no fake output.

## Colours

The terminal is a simple, standard terminal. Velora's own lines -
the welcome line, the F5 run banner, shell exit lines - are plain
text. Programs you run keep their own colours, exactly as in
VS Code: npm, git and cargo colour their output because Velora
sets the standard TERM, COLORTERM and CLICOLOR environment, and
an inherited NO_COLOR is respected. Velora never rewrites shell
input or program output.
