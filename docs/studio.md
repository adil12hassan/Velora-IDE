# The studio

Velora's interface is a studio canvas: frosted-glass pieces floating on a
deep ink backdrop lit by aurora colour. There is no activity bar, no strip
of square tabs, and no thin status bar.

| Piece | What it does |
| --- | --- |
| Command island | One pill centred at the top. Files and commands both start here. **Ctrl+K** opens commands, **Ctrl+P** opens files by name. |
| Project card | Your tree, project search, and Git in one card with a segmented control. All three stay mounted, so a search survives a glance at the tree. |
| The sheet | Code sits on a sheet over the canvas. The editor background matches it exactly, so there is no seam where editing begins. |
| Document pills | Open files are pills, not tabs. A file icon identifies the file (a coloured dot when VS Icons is off), an amber dot means unsaved, middle-click closes. |
| Context card | Appears on the right when it has something to say: real facts about the open file and an outline you can jump through. |
| Dock | Panels and preferences, centred at the bottom, with a light under whatever is open. Quiet capsules on either side carry core status, cursor position, and the active document's word and line counts. |
| Bottom panel | Problems, Output and Terminal as tabs on one header line in one sheet. **Ctrl+J** shows and hides it, **Ctrl+Shift+M** opens Problems. See [Terminal and output](terminal.md). |

## The file tree

Everything in the project shows, including `node_modules`, other
gitignored folders, and binary files - except `.git`, which never
shows in the Explorer at all, at the root or nested. Ignored entries are dimmed so
your own files stand out, and heavy folders load one level at a time
when expanded - opening a project never scans your dependencies.
Search, replace and **Ctrl+P** still skip ignored files. A binary file
can be seen and selected; opening it gets a plain refusal instead of
garbage text, and images open in the viewer as usual.

## Sidebar

Drag the grip in the gap beside the project card to resize it, between
220 and 520 pixels. Double-click the grip to reset. **Ctrl+B** collapses
and brings it back. Width and open state are remembered between launches,
and long file names truncate inside the card instead of spilling out.

## Zoom

**Ctrl+=** and **Ctrl+-** zoom the whole interface, **Ctrl+0** resets.
The sidebar follows the cursor exactly at every zoom level.
