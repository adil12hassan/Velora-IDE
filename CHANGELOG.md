# Changelog

All notable changes to Velora are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Velora has no release yet. It gets its first one when it's genuinely ready to
be someone's daily editor, not because a build happened to pass.

## [Unreleased]

### Added - 21 December 2026, the first build

The whole editor, from an empty folder:

- **The studio canvas.** Aurora light over a deep backdrop with fine grain, and
  every surface floating on it as frosted glass. No activity bar, no tab strip,
  no status bar. Evening and Morning lights, four accents, Fraunces for
  headings, Inter for the interface, JetBrains Mono for code.
- **A native Rust core** (`src-tauri/src/core.rs`) that scans projects with
  ignore rules, reads and writes files with size and binary guards, creates
  files and folders, searches a whole tree, and reads git status. Paths are
  canonicalised and proven to be inside the open project before anything
  touches them. Ten tests run against real folders on disk.
- **Editing that protects your work.** Monaco with offline workers and Velora's
  own themes, document pills with unsaved indicators, and a question before
  anything unsaved could be lost.
- **The command island**, with a palette that holds commands and files in one
  floating sheet, plus keyboard shortcuts for everything that matters.
- **The project card** - tree, search and git behind a segmented control, all
  three kept mounted so their state survives a glance elsewhere.
- **The context card**, with real file facts and a document outline that
  follows your cursor.
- **Preferences, recent projects, a scratch note and real session output**,
  all persisted where that makes sense and validated with Zod on the way back
  in.
- **CI** that builds the interface on Ubuntu and checks, lints and tests the
  Rust core on Windows.

### Not yet

An integrated terminal, language servers, staging and commits with diffs, file
watching, split editing, and find-and-replace across a project. The interface
labels these as coming rather than drawing them.
