# Getting started

## Install

Velora is Windows-first. Download from the
[latest GitHub release](https://github.com/adil12hassan/velora-ide/releases):

- **MSI installer** - the recommended download, like most Windows apps.
- **Setup exe** - the same app, a smaller installer.

The installer is not code-signed yet, so Windows SmartScreen may warn you
the first time. That is expected for now; see
[Troubleshooting](troubleshooting.md). Linux follows Windows, and macOS
comes later. There are no download buttons for platforms that do not exist
yet.

You can also build from source:

```powershell
git clone https://github.com/adil12hassan/velora-ide.git
cd velora-ide
npm install
npm run tauri dev
```

## First launch

The welcome screen offers recent projects, a scratch note that lives inside
Velora, and opening a project folder. There is no account and no telemetry.

## Opening a project

Press **Ctrl+O** or use the command island (**Ctrl+K**) and choose
*Open a project*. Pick a folder; the Rust core scans it and the project
card shows the tree, project search, and Git in one glass card. The tree
shows everything in the folder, including `node_modules` and binary
files. Gitignored and heavy folders are dimmed and load one level at a
time when you expand them, so opening stays fast. Project search,
replace and the file palette still skip ignored files.

## Session restore

Close Velora and reopen it, and the project you had open comes back: open
files and tabs, the active file, cursor and scroll positions, sidebar and
bottom panel state. Unsaved work returns through the recovery backup,
marked unsaved, never silently overwritten. Inactive tabs load only when
you click them, so launch stays fast.

If the project folder was moved or deleted, Velora falls back to the
welcome screen with a plain note, and the project stays in Recent projects.

To end a session on purpose, press **Ctrl+K** and choose *Close project*.
The next launch then starts on the welcome screen.
