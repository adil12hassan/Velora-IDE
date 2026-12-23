//! Velora's native core.
//!
//! The filesystem lives here, in plain Rust with no Tauri types in sight;
//! [`crate::git`], [`crate::runner`], [`crate::terminal`] and
//! [`crate::preview`] sit beside it and borrow its path checks rather
//! than inventing their own. That separation is deliberate: these modules
//! can be unit tested on their own, and the interface layer stays a thin
//! wrapper that cannot accidentally grow logic of its own.
//!
//! The rules this module enforces, whatever the interface asks for:
//!
//! - A path must resolve inside the open project. Symlinks and `..` do not
//!   get a way out, because targets are canonicalised before they are
//!   compared with the canonical project root.
//! - Work is bounded. Scans stop at a depth and an entry count, files above
//!   a size limit are refused, and binary files are never handed to the
//!   editor as if they were text.
//! - Errors are sentences a person can act on, not error codes.

use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, UNIX_EPOCH};

/// Folders Velora never walks into during the opening scan, whatever
/// the project says. They still show in the tree, dimmed, and their
/// children load one level at a time when the person expands them -
/// showing node_modules must never mean scanning it. The one exception
/// is `.git`: it never shows in the Explorer at all, at the root or
/// nested, because it is git's own machinery, not project files. It
/// stays in this list so anything under it still counts as ignored
/// for search and replace.
const ALWAYS_IGNORED: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".turbo",
    ".cache",
    ".parcel-cache",
    "coverage",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".gradle",
    ".terraform",
];

const MAX_DEPTH: usize = 16;
const MAX_ENTRIES: usize = 20_000;
pub(crate) const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
/// Images are shown, never edited, so they get a larger but still
/// bounded allowance. Above this the viewer says so plainly instead
/// of trying to hold a huge picture in memory as base64.
const MAX_IMAGE_BYTES: u64 = 25 * 1024 * 1024;
const MAX_SEARCH_FILE_BYTES: u64 = 1024 * 1024;
const MAX_SEARCH_HITS: usize = 500;

// ---------------------------------------------------------------------------
// Shapes sent to the interface (mirrored by Zod schemas in src/lib/types.ts)
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub path: String,
    /// "file" or "directory".
    pub kind: String,
    pub children: Vec<FileNode>,
    /// Gitignored, or a heavy folder such as node_modules. Shown in
    /// the tree dimmed, but search, replace and the palette skip it.
    pub ignored: bool,
    /// A directory whose children were not scanned yet. Expanding it
    /// loads exactly one level through `list_directory`.
    pub lazy: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub name: String,
    pub path: String,
    pub tree: Vec<FileNode>,
    pub file_count: usize,
    /// True when a safety limit stopped the scan early, so the interface
    /// can say the tree is partial instead of pretending otherwise.
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub size: u64,
    pub modified_ms: Option<u64>,
    pub line_ending: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageContent {
    pub path: String,
    /// A data: URL the interface can put straight into an <img>.
    pub data_url: String,
    pub mime: String,
    pub size: u64,
    pub modified_ms: Option<u64>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WriteOutcome {
    Saved {
        path: String,
        size: u64,
        modified_ms: Option<u64>,
    },
    Conflict {
        path: String,
        size: u64,
        modified_ms: Option<u64>,
    },
    Missing {
        path: String,
    },
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileBaseline {
    pub path: String,
    pub exists: bool,
    pub size: Option<u64>,
    pub modified_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub line: usize,
    pub column: usize,
    /// Match length in characters, so the interface can highlight it.
    pub length: usize,
    pub preview: String,
    /// Where the match starts inside `preview`, in characters, 1-based.
    pub preview_column: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    /// Every match found, even past the display cap in `hits`.
    pub total_matches: usize,
    pub matching_files: usize,
    pub files_searched: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplacedFile {
    pub path: String,
    pub replacements: usize,
    pub size: u64,
    pub modified_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceError {
    pub path: String,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResult {
    pub files_changed: usize,
    pub replacements: usize,
    pub changed: Vec<ReplacedFile>,
    /// Files left alone on purpose (open with unsaved changes), named
    /// so the interface can say exactly what was skipped and why.
    pub skipped: Vec<String>,
    pub errors: Vec<ReplaceError>,
    pub elapsed_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreInfo {
    pub version: String,
    pub platform: String,
    pub arch: String,
}

pub fn core_info(version: &str) -> CoreInfo {
    CoreInfo {
        version: version.to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

// ---------------------------------------------------------------------------
// Path safety
// ---------------------------------------------------------------------------

pub(crate) fn canonical_root(path: &str) -> Result<PathBuf, String> {
    if path.trim().is_empty() {
        return Err("No folder was given.".to_string());
    }
    let root = fs::canonicalize(path).map_err(|_| {
        format!("Velora could not find the folder “{path}”. It may have been moved or renamed.")
    })?;
    if !root.is_dir() {
        return Err(format!("“{path}” is a file, not a folder."));
    }
    Ok(root)
}

/// Resolve a target and prove it lives inside the project before anyone
/// reads or writes it.
pub(crate) fn resolve_inside(root: &str, path: &str) -> Result<PathBuf, String> {
    let root = canonical_root(root)?;
    let target = fs::canonicalize(path).map_err(|_| {
        "That file is not there any more. Rescan the project and try again.".to_string()
    })?;
    if !target.starts_with(&root) {
        return Err(
            "That path is outside the open project, so Velora will not touch it.".to_string(),
        );
    }
    Ok(target)
}

pub(crate) fn display_root(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        path.to_string()
    } else {
        trimmed.to_string()
    }
}

/// Stop a child process from flashing a console window on Windows.
/// Every process Velora spawns outside the terminal goes through this.
pub(crate) fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Find a program on `PATH`, the way the platform's shell would.
///
/// Windows needs `PATHEXT` here: `node` is really `node.exe` and `npm`
/// is really `npm.cmd`, so a plain existence check would miss both.
/// Returns the full path, because callers sometimes need to know *which*
/// python they found - the Microsoft Store stub, for one, is not a python.
pub(crate) fn find_on_path(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let extensions: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string())
            .split(';')
            .map(|ext| ext.trim().to_lowercase())
            .filter(|ext| ext.starts_with('.') && ext.len() > 1)
            .collect()
    } else {
        Vec::new()
    };
    find_in_dirs(program, std::env::split_paths(&path), &extensions)
}

fn find_in_dirs(
    program: &str,
    dirs: impl Iterator<Item = PathBuf>,
    extensions: &[String],
) -> Option<PathBuf> {
    for dir in dirs {
        if dir.as_os_str().is_empty() {
            continue;
        }
        // An explicit extension ("powershell.exe") is tried as written,
        // and so is every program on Unix, where extensions are empty.
        let plain = dir.join(program);
        if is_executable_file(&plain) {
            return Some(plain);
        }
        for extension in extensions {
            let candidate = dir.join(format!("{program}{extension}"));
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        metadata.is_file()
    }
}

// ---------------------------------------------------------------------------
// Ignore rules
// ---------------------------------------------------------------------------

/// The project's root `.gitignore`, sorted once into the shapes the scan
/// actually checks.
///
/// This classification is where the scan's speed comes from. The first
/// version ran a dynamic-programming wildcard match - a fresh table of
/// allocations - for every pattern against every entry, which measured
/// about 470 ms on a synthetic 12,000-file project. Most patterns in a
/// real `.gitignore` are plain names, though, and a hash lookup settles
/// those; only patterns that really contain `*` or `?` pay for matching.
///
/// The patterns covered are the ones projects actually rely on - plain
/// names, folder names with a trailing slash, anchored paths, and
/// `*`/`?` wildcards. Negations (`!keep.log`) and nested `.gitignore`
/// files are not honoured yet; the README says so rather than quietly
/// implying full git behaviour.
#[derive(Default)]
struct IgnoreRules {
    /// Plain names, matched against any entry's name.
    names: HashSet<String>,
    /// Plain anchored paths, matched against the root-relative path.
    paths: HashSet<String>,
    /// `*`/`?` patterns without a slash, matched against the name.
    name_patterns: Vec<String>,
    /// `*`/`?` patterns with a slash, anchored to the project root.
    path_patterns: Vec<String>,
}

impl IgnoreRules {
    fn from_content(content: &str) -> Self {
        let mut rules = Self::default();
        for line in content.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') || line.starts_with('!') {
                continue;
            }
            let pattern = line
                .trim_start_matches('/')
                .trim_end_matches('/')
                .replace('\\', "/");
            if pattern.is_empty() {
                continue;
            }
            let wildcard = pattern.contains(['*', '?']);
            match (pattern.contains('/'), wildcard) {
                (false, false) => {
                    rules.names.insert(pattern);
                }
                (true, false) => {
                    rules.paths.insert(pattern);
                }
                (false, true) => rules.name_patterns.push(pattern),
                (true, true) => rules.path_patterns.push(pattern),
            }
        }
        rules
    }

    fn ignores(&self, name: &str, relative: &str) -> bool {
        // A matched folder hides its whole subtree, which the scan gets
        // for free by not descending into it.
        self.names.contains(name)
            || self.paths.contains(relative)
            || self
                .name_patterns
                .iter()
                .any(|pattern| wildcard_match(pattern, name))
            || self
                .path_patterns
                .iter()
                .any(|pattern| wildcard_match(pattern, relative))
    }
}

fn read_gitignore(root: &Path) -> IgnoreRules {
    let path = root.join(".gitignore");
    let Ok(metadata) = fs::metadata(&path) else {
        return IgnoreRules::default();
    };
    if metadata.len() > 256 * 1024 {
        return IgnoreRules::default();
    }
    let Ok(content) = fs::read_to_string(&path) else {
        return IgnoreRules::default();
    };
    IgnoreRules::from_content(&content)
}

/// `*` and `?` matching with one remembered backtrack point, so a hostile
/// pattern cannot make the scan explode and an ordinary one costs no
/// allocation at all. File names are nearly always ASCII, so bytes are
/// the fast path; anything else is matched character by character, which
/// is what `?` is supposed to mean.
fn wildcard_match(pattern: &str, text: &str) -> bool {
    if pattern.is_ascii() && text.is_ascii() {
        wildcard_slice(pattern.as_bytes(), text.as_bytes(), b'*', b'?')
    } else {
        let pattern: Vec<char> = pattern.chars().collect();
        let text: Vec<char> = text.chars().collect();
        wildcard_slice(&pattern, &text, '*', '?')
    }
}

fn wildcard_slice<T: PartialEq + Copy>(pattern: &[T], text: &[T], star: T, any: T) -> bool {
    let (mut p, mut t) = (0, 0);
    // Where the most recent `*` was, and how much of the text it has
    // swallowed so far. Retrying from here, one character further each
    // time, is the whole algorithm.
    let mut backtrack: Option<(usize, usize)> = None;
    while t < text.len() {
        if p < pattern.len() && pattern[p] == star {
            backtrack = Some((p, t));
            p += 1;
        } else if p < pattern.len() && (pattern[p] == any || pattern[p] == text[t]) {
            p += 1;
            t += 1;
        } else if let Some((star_at, swallowed)) = backtrack {
            backtrack = Some((star_at, swallowed + 1));
            p = star_at + 1;
            t = swallowed + 1;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == star {
        p += 1;
    }
    p == pattern.len()
}

// ---------------------------------------------------------------------------
// Scanning a project
// ---------------------------------------------------------------------------

#[derive(Default)]
struct ScanState {
    entries: usize,
    files: usize,
    truncated: bool,
}

fn scan_directory(
    directory: &Path,
    relative: &str,
    depth: usize,
    rules: &IgnoreRules,
    state: &mut ScanState,
) -> Vec<FileNode> {
    if depth > MAX_DEPTH {
        state.truncated = true;
        return Vec::new();
    }
    let Ok(reader) = fs::read_dir(directory) else {
        // An unreadable folder (permissions, a vanished drive) should cost
        // you that folder, not the whole project.
        return Vec::new();
    };

    let mut nodes = Vec::new();
    for entry in reader.filter_map(Result::ok) {
        if state.entries >= MAX_ENTRIES {
            state.truncated = true;
            break;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        // `.git` never shows in the Explorer - not at the root, not
        // nested in a sub-project, not as a worktree gitdir file.
        if name == ".git" {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let child_relative = if relative.is_empty() {
            name.clone()
        } else {
            format!("{relative}/{name}")
        };
        // Everything else shows in the tree. Ignored and heavy entries
        // are marked, not hidden: folders among them are not descended
        // into during the scan, so node_modules costs one node, and
        // expanding it later loads a single level at a time.
        let ignored = rules.ignores(&name, &child_relative)
            || (file_type.is_dir() && ALWAYS_IGNORED.contains(&name.as_str()));
        state.entries += 1;
        let path = entry.path();
        if file_type.is_dir() && !file_type.is_symlink() {
            let (children, lazy) = if ignored {
                (Vec::new(), true)
            } else {
                (
                    scan_directory(&path, &child_relative, depth + 1, rules, state),
                    false,
                )
            };
            nodes.push(FileNode {
                name,
                path: path.to_string_lossy().into_owned(),
                kind: "directory".to_string(),
                children,
                ignored,
                lazy,
            });
        } else {
            // Files, and symlinks shown as files: a link is never
            // descended into, so scans cannot loop or leave the
            // project, and opening one still goes through the same
            // inside-the-project check as everything else.
            if !ignored {
                state.files += 1;
            }
            nodes.push(FileNode {
                name,
                path: path.to_string_lossy().into_owned(),
                kind: "file".to_string(),
                children: Vec::new(),
                ignored,
                lazy: false,
            });
        }
    }
    sort_nodes(&mut nodes);
    nodes
}

fn sort_nodes(nodes: &mut [FileNode]) {
    // Folders first, then names without regard to case. The key is
    // cached because lowercasing inside a comparator would redo that
    // work for every comparison the sort happens to make.
    nodes.sort_by_cached_key(|node| {
        (
            node.kind != "directory",
            node.name.to_lowercase(),
            node.name.clone(),
        )
    });
}

/// Is this root-relative path ignored, by name, by rule, or by living
/// inside a folder that is? Used when one lazy level is listed, where
/// the parent chain is not in hand.
fn path_is_ignored(rules: &IgnoreRules, relative: &str) -> bool {
    let mut prefix = String::new();
    for part in relative.split('/') {
        if !prefix.is_empty() {
            prefix.push('/');
        }
        prefix.push_str(part);
        if ALWAYS_IGNORED.contains(&part) || rules.ignores(part, &prefix) {
            return true;
        }
    }
    false
}

/// One level of a folder the opening scan deliberately did not walk:
/// node_modules, a gitignored folder, and anything inside them.
/// Exactly one level, never recursive, so expanding a dependency
/// folder is as cheap as expanding any other.
pub fn list_directory(root: &str, path: &str) -> Result<Vec<FileNode>, String> {
    let canonical = canonical_root(root)?;
    let target = resolve_inside(root, path)?;
    // Child paths are spelled the way the interface spelled the
    // parent, not canonicalised, so they match the rest of the tree
    // (on Windows a canonical path carries a prefix nothing else has).
    let parent_display = display_root(path);
    let separator = if parent_display.contains('\\') {
        "\\"
    } else {
        "/"
    };
    let root_display = display_root(root).replace('\\', "/");
    let parent_relative = parent_display
        .replace('\\', "/")
        .strip_prefix(&format!("{root_display}/"))
        .map(str::to_string)
        .unwrap_or_default();
    if !target.is_dir() {
        return Err("That is a file, not a folder.".to_string());
    }
    // The Explorer never offers `.git`, so it never asks to expand
    // one; if anything ever does, the answer is an empty level rather
    // than git's internals in the tree.
    if target.file_name().is_some_and(|name| name == ".git") {
        return Ok(Vec::new());
    }
    let rules = read_gitignore(&canonical);
    let reader = fs::read_dir(&target)
        .map_err(|error| format!("Velora could not list that folder: {error}"))?;
    let mut nodes = Vec::new();
    for entry in reader.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        // A nested `.git` inside a lazy folder stays hidden too.
        if name == ".git" {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let relative = if parent_relative.is_empty() {
            name.clone()
        } else {
            format!("{parent_relative}/{name}")
        };
        // Inside a lazy folder everything is ignored territory, so
        // every child folder stays lazy too: one level per expand,
        // all the way down.
        let ignored = path_is_ignored(&rules, &relative);
        let directory = file_type.is_dir() && !file_type.is_symlink();
        let display_path = format!("{parent_display}{separator}{name}");
        nodes.push(FileNode {
            name,
            path: display_path,
            kind: if directory { "directory" } else { "file" }.to_string(),
            children: Vec::new(),
            ignored,
            lazy: directory,
        });
    }
    sort_nodes(&mut nodes);
    Ok(nodes)
}

pub fn open_workspace(path: &str) -> Result<Workspace, String> {
    canonical_root(path)?;
    let display = display_root(path);
    let root = PathBuf::from(&display);
    let rules = read_gitignore(&root);
    let mut state = ScanState::default();
    let tree = scan_directory(&root, "", 0, &rules, &mut state);
    let name = root
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| display.clone());

    Ok(Workspace {
        name,
        path: display,
        tree,
        file_count: state.files,
        truncated: state.truncated,
    })
}

// ---------------------------------------------------------------------------
// EditorConfig and Rust formatting
// ---------------------------------------------------------------------------

const MAX_EDITORCONFIG_BYTES: u64 = 64 * 1024;
const RUSTFMT_TIMEOUT: Duration = Duration::from_secs(8);

/// The open project's root `.editorconfig`, exactly as written, or
/// `None` when the project has none. Parsing lives in the interface
/// (src/lib/editorconfig.ts); Rust's job is the checked, bounded read:
/// the fixed file name under the canonical root, so a symlink pointing
/// outside the project is refused like every other path.
pub fn read_editorconfig(root: &str) -> Result<Option<String>, String> {
    let canonical = canonical_root(root)?;
    let candidate = canonical.join(".editorconfig");
    if !candidate.exists() {
        return Ok(None);
    }
    let target = resolve_inside(root, &candidate.to_string_lossy())?;
    if !target.is_file() {
        return Ok(None);
    }
    let metadata = fs::metadata(&target)
        .map_err(|error| format!("Velora could not inspect .editorconfig: {error}"))?;
    if metadata.len() > MAX_EDITORCONFIG_BYTES {
        return Err(
            "That .editorconfig is larger than 64 KB, so Velora will not read it.".to_string(),
        );
    }
    let bytes = fs::read(&target)
        .map_err(|error| format!("Velora could not read .editorconfig: {error}"))?;
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

/// The Rust edition declared nearest the file being formatted: walk
/// from the file's folder up to the project root looking for a
/// Cargo.toml with `edition = "..."`. `None` when no manifest says,
/// including workspace inheritance, which this small reader does not
/// chase.
fn cargo_edition(root: &Path, file: &Path) -> Option<&'static str> {
    let mut directory = file.parent();
    while let Some(dir) = directory {
        if !dir.starts_with(root) {
            break;
        }
        let manifest = dir.join("Cargo.toml");
        if let Ok(metadata) = fs::metadata(&manifest)
            && metadata.len() <= 256 * 1024
            && let Ok(text) = fs::read_to_string(&manifest)
        {
            for line in text.lines() {
                let Some(rest) = line.trim().strip_prefix("edition") else {
                    continue;
                };
                let Some(value) = rest.trim_start().strip_prefix('=') else {
                    continue;
                };
                return match value.trim().trim_matches('"') {
                    "2015" => Some("2015"),
                    "2018" => Some("2018"),
                    "2021" => Some("2021"),
                    "2024" => Some("2024"),
                    _ => None,
                };
            }
        }
        if dir == root {
            break;
        }
        directory = dir.parent();
    }
    None
}

/// Format a Rust buffer through the system `rustfmt`, fed on stdin so
/// the file on disk is never touched: formatting is an edit, saving is
/// still the person's own action. No shell is involved, the input is
/// bounded like every other file Velora holds, and a rustfmt that
/// hangs is killed rather than waited on forever.
pub fn format_rust(root: &str, path: &str, content: &str) -> Result<String, String> {
    if content.len() as u64 > MAX_FILE_BYTES {
        return Err("That file is too large for Velora to format in one pass.".to_string());
    }
    let canonical = canonical_root(root)?;
    let target = resolve_inside(root, path)?;
    let program = find_on_path("rustfmt").ok_or_else(|| {
        "rustfmt was not found on this computer's PATH. Install it with \
         `rustup component add rustfmt`, then try again."
            .to_string()
    })?;
    // The manifest's edition when one is declared. Otherwise try 2021
    // first - most projects - then 2024, whose parser accepts let
    // chains but reserves `gen`; either order alone would refuse real
    // code the other accepts. A declared edition gets no second guess:
    // its error is the honest one.
    let candidates: Vec<&str> = match cargo_edition(&canonical, &target) {
        Some(edition) => vec![edition],
        None => vec!["2021", "2024"],
    };
    let mut first_error = String::new();
    for edition in candidates {
        match run_rustfmt(&program, &canonical, edition, content) {
            Ok(formatted) => return Ok(formatted),
            Err(error) => {
                if first_error.is_empty() {
                    first_error = error;
                }
            }
        }
    }
    Err(first_error)
}

fn run_rustfmt(
    program: &Path,
    root: &Path,
    edition: &str,
    content: &str,
) -> Result<String, String> {
    let mut command = Command::new(program);
    command
        .arg("--edition")
        .arg(edition)
        // Running in the project root lets rustfmt find the project's
        // own rustfmt.toml, the way `cargo fmt` would.
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| format!("Velora could not start rustfmt: {error}"))?;

    // Feed stdin and drain both outputs on their own threads: a large
    // buffer in any one pipe must never deadlock the others.
    let mut stdin = child.stdin.take().expect("stdin was piped");
    let input = content.to_string();
    let writer = std::thread::spawn(move || {
        // A rustfmt that rejects the input early closes the pipe;
        // that broken pipe is its error to report, not ours.
        let _ = stdin.write_all(input.as_bytes());
    });
    let mut stdout = child.stdout.take().expect("stdout was piped");
    let out_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        bytes
    });
    let mut stderr = child.stderr.take().expect("stderr was piped");
    let err_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes);
        bytes
    });

    let deadline = Instant::now() + RUSTFMT_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = writer.join();
                    let _ = out_reader.join();
                    let _ = err_reader.join();
                    return Err(
                        "rustfmt did not finish within 8 seconds, so Velora stopped it."
                            .to_string(),
                    );
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(error) => {
                return Err(format!("Velora lost track of rustfmt: {error}"));
            }
        }
    };
    let _ = writer.join();
    let out = out_reader.join().unwrap_or_default();
    let err = err_reader.join().unwrap_or_default();
    if status.success() {
        String::from_utf8(out)
            .map_err(|_| "rustfmt returned text Velora could not read as UTF-8.".to_string())
    } else {
        let detail = String::from_utf8_lossy(&err);
        let detail = detail.trim();
        let detail: String = detail.chars().take(2_000).collect();
        if detail.is_empty() {
            Err(format!("rustfmt could not format this file ({status})."))
        } else {
            Err(format!("rustfmt could not format this file:\n{detail}"))
        }
    }
}

// ---------------------------------------------------------------------------
// Check project: whole-project tsc and cargo diagnostics
// ---------------------------------------------------------------------------
//
// The Problems tab's live list covers open files only. Check project is
// the whole-project answer, and it is deliberately narrow: the project's
// own locally installed TypeScript (`node_modules/typescript/bin/tsc`,
// run through Node, never npx - npx can download packages) and
// `cargo check`. Fixed argv only, no shell, no npm scripts, nothing read
// from project config to decide what runs. Detection is two file names
// under the Rust-held root: `tsconfig.json`, and `Cargo.toml` at the
// root or in `src-tauri/`. One honest caveat, said in the docs too:
// `cargo check` inherently runs the project's build scripts, exactly as
// it does in a terminal, and it writes to `target/`.
//
// Everything is bounded like the rustfmt path above: a timeout per tool
// (generous for a first cargo build), capped captured output that keeps
// draining past the cap so a chatty tool never deadlocks on a full pipe,
// a cap on the problem list, and a cancel flag the interface can set.
// Diagnostics whose file resolves outside the project (a dependency in
// the cargo registry, a linked package) are skipped and counted, never
// handed to the interface as paths it could open.

const TSC_TIMEOUT: Duration = Duration::from_secs(180);
const CARGO_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_CHECK_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const MAX_CHECK_PROBLEMS: usize = 2_000;
const MAX_CHECK_MESSAGE_CHARS: usize = 1_000;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckProblem {
    /// Absolute path, spelled the way the tree spells it, so it matches
    /// an already-open document exactly.
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub end_line: u32,
    pub end_column: u32,
    /// "error" or "warning".
    pub severity: String,
    pub message: String,
    /// "tsc" or "cargo".
    pub source: String,
    /// TSxxxx or a rustc code such as E0308, when the tool gave one.
    pub code: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CheckTool {
    /// "tsc" or "cargo".
    pub tool: String,
    /// "clean", "problems", "skipped", "error" or "cancelled".
    pub status: String,
    pub errors: usize,
    pub warnings: usize,
    /// Plain words for anything the counts do not say: a missing local
    /// install, diagnostics skipped outside the project, a timeout.
    pub note: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub problems: Vec<CheckProblem>,
    pub tools: Vec<CheckTool>,
    /// Diagnostics dropped because their file is outside the project.
    pub skipped_outside: usize,
    /// True when output or the problem list hit a cap.
    pub truncated: bool,
    pub cancelled: bool,
    pub elapsed_ms: u64,
    /// Set when there was nothing to run at all.
    pub note: Option<String>,
}

/// Resolves a diagnostic's file against the project and spells it the
/// way the tree does. Canonical paths are only for the inside check:
/// on Windows a canonical path carries a prefix nothing else in the
/// interface has, so the returned path is the display root plus the
/// canonical relative part.
struct CheckPaths {
    canonical: PathBuf,
    display: String,
}

enum PathOutcome {
    Inside(String),
    Outside,
    Missing,
}

impl CheckPaths {
    fn resolve(&self, raw: &str, bases: &[&Path]) -> PathOutcome {
        let raw_path = Path::new(raw);
        let candidates: Vec<PathBuf> = if raw_path.is_absolute() {
            vec![raw_path.to_path_buf()]
        } else {
            bases.iter().map(|base| base.join(raw_path)).collect()
        };
        let mut saw_outside = false;
        for candidate in candidates {
            let Ok(canonical) = fs::canonicalize(&candidate) else {
                continue;
            };
            let Ok(relative) = canonical.strip_prefix(&self.canonical) else {
                saw_outside = true;
                continue;
            };
            let separator = if self.display.contains('\\') {
                "\\"
            } else {
                "/"
            };
            let parts: Vec<String> = relative
                .components()
                .map(|part| part.as_os_str().to_string_lossy().into_owned())
                .collect();
            if parts.is_empty() {
                return PathOutcome::Inside(self.display.clone());
            }
            return PathOutcome::Inside(format!(
                "{}{}{}",
                self.display,
                separator,
                parts.join(separator)
            ));
        }
        if saw_outside {
            PathOutcome::Outside
        } else {
            PathOutcome::Missing
        }
    }
}

#[derive(Default)]
struct ParsedCheck {
    problems: Vec<CheckProblem>,
    skipped_outside: usize,
    /// Diagnostics with no file to jump to, first message kept.
    unlocated: Vec<String>,
}

fn cap_message(message: &str) -> String {
    let trimmed = message.trim();
    if trimmed.chars().count() <= MAX_CHECK_MESSAGE_CHARS {
        trimmed.to_string()
    } else {
        let mut capped: String = trimmed.chars().take(MAX_CHECK_MESSAGE_CHARS).collect();
        capped.push_str("...");
        capped
    }
}

fn push_problem(
    parsed: &mut ParsedCheck,
    paths: &CheckPaths,
    raw_path: &str,
    bases: &[&Path],
    problem: CheckProblem,
) {
    match paths.resolve(raw_path, bases) {
        PathOutcome::Inside(path) => parsed.problems.push(CheckProblem { path, ..problem }),
        // Outside the project, or a file that is not there any more:
        // either way there is nothing safe to jump to, so it is
        // counted and left out.
        PathOutcome::Outside | PathOutcome::Missing => parsed.skipped_outside += 1,
    }
}

/// The same diagnostic twice - cargo repeats one per target that shares
/// a file - is one problem, not two.
fn dedupe_problems(problems: Vec<CheckProblem>) -> Vec<CheckProblem> {
    let mut seen: HashSet<(String, u32, u32, String, String, Option<String>)> = HashSet::new();
    let mut kept = Vec::new();
    for problem in problems {
        // The first sentence only: an elaboration line appended to
        // one copy of a diagnostic must not make it a second problem.
        let headline = problem
            .message
            .split(". ")
            .next()
            .unwrap_or(&problem.message)
            .trim_end_matches('.')
            .to_string();
        let key = (
            problem.path.clone(),
            problem.line,
            problem.column,
            problem.severity.clone(),
            headline,
            problem.code.clone(),
        );
        if seen.insert(key) {
            kept.push(problem);
        }
    }
    kept
}

// --- Running one fixed tool, bounded -------------------------------------

struct ToolOutput {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    success: bool,
    code: Option<i32>,
    truncated: bool,
}

struct ToolFailure {
    message: String,
    cancelled: bool,
}

/// Drain a pipe on its own thread, keeping at most the cap and
/// discarding the rest, so the child never blocks on a full pipe.
/// The result comes back over a channel: after a kill, a grandchild
/// (a rustc under cargo, a build script's helper) may hold the pipe
/// open, and joining the thread would hang past every bound.
fn spawn_bounded_reader<R: Read + Send + 'static>(
    mut reader: R,
) -> std::sync::mpsc::Receiver<(Vec<u8>, bool)> {
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut kept: Vec<u8> = Vec::new();
        let mut truncated = false;
        let mut chunk = [0u8; 8_192];
        loop {
            match reader.read(&mut chunk) {
                Ok(0) => break,
                Ok(read) => {
                    let room = MAX_CHECK_OUTPUT_BYTES.saturating_sub(kept.len());
                    if read > room {
                        truncated = true;
                    }
                    kept.extend_from_slice(&chunk[..read.min(room)]);
                }
                Err(_) => break,
            }
        }
        let _ = sender.send((kept, truncated));
    });
    receiver
}

fn collect_reader(receiver: std::sync::mpsc::Receiver<(Vec<u8>, bool)>) -> (Vec<u8>, bool) {
    // The child has exited or been killed, so its own output is
    // already in the pipe and drains at once. Two seconds is grace
    // for a slow flush, not a wait on grandchildren.
    match receiver.recv_timeout(Duration::from_secs(2)) {
        Ok(result) => result,
        Err(_) => (Vec::new(), true),
    }
}

#[allow(clippy::too_many_arguments)]
fn run_check_tool(
    label: &str,
    program: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    envs: &[(&str, &str)],
) -> Result<ToolOutput, ToolFailure> {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (name, value) in envs {
        command.env(name, value);
    }
    hide_console(&mut command);
    let mut child = command.spawn().map_err(|error| ToolFailure {
        message: format!("Velora could not start {label}: {error}"),
        cancelled: false,
    })?;
    let stdout = spawn_bounded_reader(child.stdout.take().expect("stdout was piped"));
    let stderr = spawn_bounded_reader(child.stderr.take().expect("stderr was piped"));

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if cancel.load(Ordering::SeqCst) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(ToolFailure {
                        message: format!("{label} was cancelled."),
                        cancelled: true,
                    });
                }
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(ToolFailure {
                        message: format!(
                            "{label} did not finish within {} minutes, so Velora stopped it.",
                            timeout.as_secs() / 60
                        ),
                        cancelled: false,
                    });
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(error) => {
                return Err(ToolFailure {
                    message: format!("Velora lost track of {label}: {error}"),
                    cancelled: false,
                });
            }
        }
    };
    let (out, out_truncated) = collect_reader(stdout);
    let (err, err_truncated) = collect_reader(stderr);
    Ok(ToolOutput {
        stdout: out,
        stderr: err,
        success: status.success(),
        code: status.code(),
        truncated: out_truncated || err_truncated,
    })
}

// --- Parsing tsc -----------------------------------------------------------
//
// With --pretty false, tsc prints one diagnostic per line:
//   src/App.tsx(12,5): error TS2304: Cannot find name 'x'.
// Elaboration lines follow, indented. A config-level error has no file:
//   error TS18003: No inputs were found in config file ...

/// (location, severity, code, message); location is None for a
/// config-level diagnostic with no file.
type TscDiagnostic = (Option<(String, u32, u32)>, String, String, String);

fn parse_tsc_diagnostic(line: &str) -> Option<TscDiagnostic> {
    for severity in ["error", "warning"] {
        let marker = format!("): {severity} TS");
        if let Some(at) = line.find(&marker) {
            let (path, position) = line[..at].rsplit_once('(')?;
            let (line_no, column) = position.split_once(',')?;
            let rest = &line[at + marker.len()..];
            let (code, message) = rest.split_once(": ")?;
            if code.is_empty() || !code.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            return Some((
                Some((
                    path.to_string(),
                    line_no.trim().parse().ok()?,
                    column.trim().parse().ok()?,
                )),
                severity.to_string(),
                format!("TS{code}"),
                message.to_string(),
            ));
        }
        let prefix = format!("{severity} TS");
        if let Some(rest) = line.strip_prefix(&prefix) {
            let (code, message) = rest.split_once(": ")?;
            if code.is_empty() || !code.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            return Some((
                None,
                severity.to_string(),
                format!("TS{code}"),
                message.to_string(),
            ));
        }
    }
    None
}

fn parse_tsc_output(text: &str, paths: &CheckPaths, root: &Path) -> ParsedCheck {
    let mut parsed = ParsedCheck::default();
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() || line.starts_with("Found ") {
            continue;
        }
        // An indented line elaborates the diagnostic above it.
        if line.starts_with(char::is_whitespace) {
            if let Some(last) = parsed.problems.last_mut() {
                let joined = format!("{} {}", last.message, line.trim());
                last.message = cap_message(&joined);
            } else if let Some(last) = parsed.unlocated.last_mut() {
                let joined = format!("{last} {}", line.trim());
                *last = cap_message(&joined);
            }
            continue;
        }
        let Some((location, severity, code, message)) = parse_tsc_diagnostic(line) else {
            continue;
        };
        match location {
            Some((raw_path, line_no, column)) => push_problem(
                &mut parsed,
                paths,
                &raw_path,
                &[root],
                CheckProblem {
                    path: String::new(),
                    line: line_no.max(1),
                    column: column.max(1),
                    end_line: line_no.max(1),
                    end_column: column.max(1),
                    severity,
                    message: cap_message(&message),
                    source: "tsc".to_string(),
                    code: Some(code),
                },
            ),
            None => parsed.unlocated.push(cap_message(&message)),
        }
    }
    parsed.problems = dedupe_problems(parsed.problems);
    parsed
}

// --- Parsing cargo ---------------------------------------------------------
//
// `cargo check --message-format=json` prints one JSON object per line.
// Only "compiler-message" lines carry diagnostics; the rest is build
// bookkeeping. Spans name files relative to the workspace root, which
// for a src-tauri manifest is src-tauri itself, so both the manifest
// folder and the project root are tried as bases.

fn parse_cargo_json(text: &str, paths: &CheckPaths, bases: &[&Path]) -> (ParsedCheck, bool) {
    let mut parsed = ParsedCheck::default();
    let mut saw_json = false;
    for line in text.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
            continue;
        };
        if value.get("reason").and_then(|r| r.as_str()).is_none() {
            continue;
        }
        saw_json = true;
        if value["reason"].as_str() != Some("compiler-message") {
            continue;
        }
        let message = &value["message"];
        let level = message["level"].as_str().unwrap_or("");
        let severity = if level == "warning" {
            "warning"
        } else if level.starts_with("error") {
            "error"
        } else {
            // Notes, help and failure notes explain a diagnostic;
            // they are not problems of their own.
            continue;
        };
        let text_message = cap_message(message["message"].as_str().unwrap_or(""));
        if text_message.is_empty() {
            continue;
        }
        let code = message["code"]["code"].as_str().map(str::to_string);
        let spans = message["spans"].as_array();
        let span = spans.and_then(|spans| {
            spans
                .iter()
                .find(|span| span["is_primary"].as_bool() == Some(true))
                .or_else(|| {
                    spans.iter().find(|span| {
                        span["file_name"]
                            .as_str()
                            .is_some_and(|name| !name.starts_with('<'))
                    })
                })
        });
        let Some(span) = span else {
            parsed.unlocated.push(text_message);
            continue;
        };
        let Some(file_name) = span["file_name"].as_str().filter(|n| !n.starts_with('<')) else {
            parsed.unlocated.push(text_message);
            continue;
        };
        let number = |key: &str| {
            span[key]
                .as_u64()
                .map(|value| u32::try_from(value).unwrap_or(u32::MAX).max(1))
                .unwrap_or(1)
        };
        push_problem(
            &mut parsed,
            paths,
            file_name,
            bases,
            CheckProblem {
                path: String::new(),
                line: number("line_start"),
                column: number("column_start"),
                end_line: number("line_end"),
                end_column: number("column_end"),
                severity: severity.to_string(),
                message: text_message,
                source: "cargo".to_string(),
                code,
            },
        );
    }
    parsed.problems = dedupe_problems(parsed.problems);
    (parsed, saw_json)
}

/// Plain rustc output, for a cargo too old or too broken to speak
/// JSON. A diagnostic line, then a location line:
///   error[E0308]: mismatched types
///     --> src/main.rs:2:5
fn parse_cargo_plain(text: &str, paths: &CheckPaths, bases: &[&Path]) -> ParsedCheck {
    let mut parsed = ParsedCheck::default();
    let mut pending: Option<(String, Option<String>, String)> = None;
    let flush_unlocated =
        |parsed: &mut ParsedCheck, pending: &mut Option<(String, Option<String>, String)>| {
            if let Some((_, _, message)) = pending.take() {
                parsed.unlocated.push(message);
            }
        };
    for line in text.lines() {
        let trimmed = line.trim();
        let diagnostic = ["error", "warning"].iter().find_map(|severity| {
            let rest = trimmed.strip_prefix(severity)?;
            if let Some(rest) = rest.strip_prefix('[') {
                let (code, message) = rest.split_once("]: ")?;
                Some((
                    severity.to_string(),
                    Some(code.to_string()),
                    cap_message(message),
                ))
            } else {
                let message = rest.strip_prefix(": ")?;
                Some((severity.to_string(), None, cap_message(message)))
            }
        });
        if let Some(next) = diagnostic {
            flush_unlocated(&mut parsed, &mut pending);
            pending = Some(next);
            continue;
        }
        if let Some(location) = trimmed.strip_prefix("--> ") {
            let Some((severity, code, message)) = pending.take() else {
                continue;
            };
            // path:line:column, split from the right so a Windows
            // drive colon survives.
            let located = location.rsplit_once(':').and_then(|(head, column)| {
                let (path, line_no) = head.rsplit_once(':')?;
                Some((
                    path.to_string(),
                    line_no.parse::<u32>().ok()?,
                    column.parse::<u32>().ok()?,
                ))
            });
            match located {
                Some((raw_path, line_no, column)) => push_problem(
                    &mut parsed,
                    paths,
                    &raw_path,
                    bases,
                    CheckProblem {
                        path: String::new(),
                        line: line_no.max(1),
                        column: column.max(1),
                        end_line: line_no.max(1),
                        end_column: column.max(1),
                        severity,
                        message,
                        source: "cargo".to_string(),
                        code,
                    },
                ),
                None => parsed.unlocated.push(message),
            }
        }
    }
    flush_unlocated(&mut parsed, &mut pending);
    parsed.problems = dedupe_problems(parsed.problems);
    parsed
}

// --- One tool's run, summarised --------------------------------------------

struct ToolRun {
    tool: CheckTool,
    problems: Vec<CheckProblem>,
    skipped_outside: usize,
    truncated: bool,
    cancelled: bool,
}

fn skipped_tool(tool: &str, note: String) -> ToolRun {
    ToolRun {
        tool: CheckTool {
            tool: tool.to_string(),
            status: "skipped".to_string(),
            errors: 0,
            warnings: 0,
            note: Some(note),
        },
        problems: Vec::new(),
        skipped_outside: 0,
        truncated: false,
        cancelled: false,
    }
}

fn finish_tool(
    tool: &str,
    outcome: Result<ToolOutput, ToolFailure>,
    parse: impl FnOnce(&ToolOutput) -> ParsedCheck,
) -> ToolRun {
    let output = match outcome {
        Ok(output) => output,
        Err(failure) => {
            return ToolRun {
                tool: CheckTool {
                    tool: tool.to_string(),
                    status: if failure.cancelled {
                        "cancelled"
                    } else {
                        "error"
                    }
                    .to_string(),
                    errors: 0,
                    warnings: 0,
                    note: Some(failure.message),
                },
                problems: Vec::new(),
                skipped_outside: 0,
                truncated: false,
                cancelled: failure.cancelled,
            };
        }
    };
    let parsed = parse(&output);
    let errors = parsed
        .problems
        .iter()
        .filter(|problem| problem.severity == "error")
        .count();
    let warnings = parsed.problems.len() - errors;
    let mut notes: Vec<String> = Vec::new();
    if parsed.skipped_outside > 0 {
        notes.push(format!(
            "{} diagnostic{} in files outside the project {} skipped.",
            parsed.skipped_outside,
            if parsed.skipped_outside == 1 { "" } else { "s" },
            if parsed.skipped_outside == 1 {
                "was"
            } else {
                "were"
            },
        ));
    }
    if !parsed.unlocated.is_empty() {
        notes.push(format!(
            "{} diagnostic{} had no file location: {}",
            parsed.unlocated.len(),
            if parsed.unlocated.len() == 1 { "" } else { "s" },
            cap_message(&parsed.unlocated[0]),
        ));
    }
    if output.truncated {
        notes.push(
            "The tool printed a very large amount of output and Velora truncated it, \
             so this list may be incomplete."
                .to_string(),
        );
    }
    let status = if !parsed.problems.is_empty() {
        "problems"
    } else if output.success && parsed.unlocated.is_empty() {
        "clean"
    } else {
        if notes.is_empty() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            // The last few whole lines: a tail cut mid-word reads
            // like a bug in Velora, not in the project.
            let mut tail_lines: Vec<&str> = Vec::new();
            let mut tail_len = 0;
            for line in stderr.trim().lines().rev() {
                if tail_len + line.len() > 400 && !tail_lines.is_empty() {
                    break;
                }
                tail_len += line.len() + 1;
                tail_lines.push(line.trim());
            }
            tail_lines.reverse();
            let tail = tail_lines.join(" ");
            notes.push(if tail.is_empty() {
                format!(
                    "{tool} exited with code {} without diagnostics Velora could read.",
                    output
                        .code
                        .map_or_else(|| "unknown".to_string(), |c| c.to_string())
                )
            } else {
                format!("{tool} failed: {tail}")
            });
        }
        "error"
    };
    ToolRun {
        tool: CheckTool {
            tool: tool.to_string(),
            status: status.to_string(),
            errors,
            warnings,
            note: if notes.is_empty() {
                None
            } else {
                Some(notes.join(" "))
            },
        },
        skipped_outside: parsed.skipped_outside,
        problems: parsed.problems,
        truncated: output.truncated,
        cancelled: false,
    }
}

fn run_tsc(paths: &CheckPaths, root: &Path, cancel: &AtomicBool) -> ToolRun {
    // The local install, run through Node. On Windows the .bin entry
    // is a .cmd shim, which cannot be spawned without a shell; Node
    // plus typescript's own bin script is the same tsc, no shell.
    // npx is never used: it can download packages.
    let bin_tsc = root
        .join("node_modules")
        .join("typescript")
        .join("bin")
        .join("tsc");
    let (program, args) = if bin_tsc.is_file() {
        match find_on_path("node") {
            Some(node) => (
                node,
                vec![
                    bin_tsc.to_string_lossy().into_owned(),
                    "--noEmit".to_string(),
                    "--pretty".to_string(),
                    "false".to_string(),
                ],
            ),
            None => {
                return skipped_tool(
                    "tsc",
                    "tsconfig.json found and TypeScript is installed in this project, \
                     but Node.js was not found on PATH, so Velora cannot run the local tsc."
                        .to_string(),
                );
            }
        }
    } else if !cfg!(windows)
        && is_executable_file(&root.join("node_modules").join(".bin").join("tsc"))
    {
        (
            root.join("node_modules").join(".bin").join("tsc"),
            vec![
                "--noEmit".to_string(),
                "--pretty".to_string(),
                "false".to_string(),
            ],
        )
    } else {
        return skipped_tool(
            "tsc",
            "tsconfig.json found, but TypeScript is not installed in this project \
             (node_modules/typescript is missing), so there is no local tsc to run. \
             Velora does not use npx, because that can download packages. Install \
             the project's dependencies, then check again."
                .to_string(),
        );
    };
    let outcome = run_check_tool(
        "tsc",
        &program,
        &args,
        root,
        TSC_TIMEOUT,
        cancel,
        &[("NO_COLOR", "1"), ("FORCE_COLOR", "0")],
    );
    finish_tool("tsc", outcome, |output| {
        parse_tsc_output(&String::from_utf8_lossy(&output.stdout), paths, root)
    })
}

fn run_cargo(paths: &CheckPaths, root: &Path, manifest: &Path, cancel: &AtomicBool) -> ToolRun {
    let Some(cargo) = find_on_path("cargo") else {
        return skipped_tool(
            "cargo",
            "Cargo.toml found, but cargo was not found on PATH. Install Rust with \
             rustup, then check again."
                .to_string(),
        );
    };
    let manifest_dir = manifest.parent().unwrap_or(root).to_path_buf();
    let args = vec![
        "check".to_string(),
        "--manifest-path".to_string(),
        manifest.to_string_lossy().into_owned(),
        "--message-format=json".to_string(),
    ];
    let outcome = run_check_tool(
        "cargo",
        &cargo,
        &args,
        root,
        CARGO_TIMEOUT,
        cancel,
        &[("CARGO_TERM_COLOR", "never"), ("NO_COLOR", "1")],
    );
    finish_tool("cargo", outcome, |output| {
        let bases: [&Path; 2] = [&manifest_dir, root];
        let (parsed, saw_json) =
            parse_cargo_json(&String::from_utf8_lossy(&output.stdout), paths, &bases);
        if saw_json {
            parsed
        } else {
            parse_cargo_plain(&String::from_utf8_lossy(&output.stderr), paths, &bases)
        }
    })
}

/// Check the whole open project. `root` is Rust's held root, never a
/// value from the interface; `cancel` is set by the cancel command and
/// by closing or switching project.
pub fn check_project(root: &str, cancel: &AtomicBool) -> Result<CheckResult, String> {
    let started = Instant::now();
    let canonical = canonical_root(root)?;
    let display = display_root(root);
    let display_path = if display.is_empty() {
        PathBuf::from("/")
    } else {
        PathBuf::from(&display)
    };
    let paths = CheckPaths { canonical, display };

    let has_tsconfig = display_path.join("tsconfig.json").is_file();
    let root_manifest = display_path.join("Cargo.toml");
    let tauri_manifest = display_path.join("src-tauri").join("Cargo.toml");
    let manifest = if root_manifest.is_file() {
        Some(root_manifest)
    } else if tauri_manifest.is_file() {
        Some(tauri_manifest)
    } else {
        None
    };

    if !has_tsconfig && manifest.is_none() {
        return Ok(CheckResult {
            problems: Vec::new(),
            tools: Vec::new(),
            skipped_outside: 0,
            truncated: false,
            cancelled: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
            note: Some(
                "No tsconfig.json or Cargo.toml was found at the project root \
                 (or src-tauri/Cargo.toml), so there is nothing for Check project \
                 to run. It runs the project's own tsc and cargo check only - \
                 never npx or npm scripts."
                    .to_string(),
            ),
        });
    }

    let mut runs: Vec<ToolRun> = Vec::new();
    if has_tsconfig {
        runs.push(run_tsc(&paths, &display_path, cancel));
    }
    if let Some(manifest) = &manifest
        && !runs.iter().any(|run| run.cancelled)
    {
        runs.push(run_cargo(&paths, &display_path, manifest, cancel));
    }

    let cancelled = runs.iter().any(|run| run.cancelled);
    let skipped_outside = runs.iter().map(|run| run.skipped_outside).sum();
    let mut truncated = runs.iter().any(|run| run.truncated);
    let mut problems: Vec<CheckProblem> = runs
        .iter()
        .flat_map(|run| run.problems.iter().cloned())
        .collect();
    problems.sort_by(|a, b| {
        a.path
            .to_lowercase()
            .cmp(&b.path.to_lowercase())
            .then(a.line.cmp(&b.line))
            .then(a.column.cmp(&b.column))
            .then(a.message.cmp(&b.message))
    });
    if problems.len() > MAX_CHECK_PROBLEMS {
        problems.truncate(MAX_CHECK_PROBLEMS);
        truncated = true;
    }
    Ok(CheckResult {
        problems,
        tools: runs.into_iter().map(|run| run.tool).collect(),
        skipped_outside,
        truncated,
        cancelled,
        elapsed_ms: started.elapsed().as_millis() as u64,
        note: None,
    })
}

// ---------------------------------------------------------------------------
// Reading, writing, creating, renaming and deleting
// ---------------------------------------------------------------------------

pub(crate) fn looks_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8_192).any(|byte| *byte == 0)
}

pub fn read_file(root: &str, path: &str) -> Result<FileContent, String> {
    let target = resolve_inside(root, path)?;
    if !target.is_file() {
        return Err("That is a folder, not a file.".to_string());
    }
    let metadata = fs::metadata(&target)
        .map_err(|error| format!("Velora could not inspect that file: {error}"))?;
    if metadata.len() > MAX_FILE_BYTES {
        return Err(format!(
            "That file is {:.1} MB. Velora opens text files up to {} MB, so it left this one alone.",
            metadata.len() as f64 / (1024.0 * 1024.0),
            MAX_FILE_BYTES / (1024 * 1024)
        ));
    }
    let bytes =
        fs::read(&target).map_err(|error| format!("Velora could not read that file: {error}"))?;
    if looks_binary(&bytes) {
        return Err(
            "That looks like a binary file, so Velora did not open it as text.".to_string(),
        );
    }
    let size = bytes.len() as u64;
    let raw_content = String::from_utf8(bytes).map_err(|_| {
        "That file is not valid UTF-8, so Velora cannot edit it safely yet.".to_string()
    })?;
    let line_ending = if raw_content.contains("\r\n") {
        "crlf"
    } else {
        "lf"
    }
    .to_string();
    let content = raw_content.replace("\r\n", "\n").replace('\r', "\n");
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64);

    Ok(FileContent {
        path: path.to_string(),
        content,
        size,
        modified_ms,
        line_ending,
    })
}

fn metadata_modified_ms(metadata: &fs::Metadata) -> Option<u64> {
    metadata
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|time| time.as_millis() as u64)
}

/// The image formats Velora can show. SVG is deliberately absent: it is
/// editable text and gets its own live preview instead.
pub(crate) fn image_mime(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

/// Read an image for display only. The bytes travel as a base64 data
/// URL; the interface never edits them, and autosave and hot-exit
/// backup never see them.
pub fn read_image(root: &str, path: &str) -> Result<ImageContent, String> {
    let target = resolve_inside(root, path)?;
    if !target.is_file() {
        return Err("That is a folder, not a file.".to_string());
    }
    let mime =
        image_mime(&target).ok_or_else(|| "That is not an image Velora can show.".to_string())?;
    let metadata = fs::metadata(&target)
        .map_err(|error| format!("Velora could not inspect that image: {error}"))?;
    if metadata.len() > MAX_IMAGE_BYTES {
        return Err(format!(
            "That image is {:.1} MB. Velora shows images up to {} MB, so it left this one alone.",
            metadata.len() as f64 / (1024.0 * 1024.0),
            MAX_IMAGE_BYTES / (1024 * 1024)
        ));
    }
    let bytes =
        fs::read(&target).map_err(|error| format!("Velora could not read that image: {error}"))?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64);
    Ok(ImageContent {
        path: path.to_string(),
        data_url: format!("data:{mime};base64,{}", crate::terminal::base64(&bytes)),
        mime: mime.to_string(),
        size: bytes.len() as u64,
        modified_ms,
    })
}

pub fn stat_files(root: &str, paths: &[String]) -> Result<Vec<FileBaseline>, String> {
    let canonical = canonical_root(root)?;
    if paths.len() > 256 {
        return Err("Velora can check up to 256 open files at once.".to_string());
    }
    paths
        .iter()
        .map(|path| {
            let target = PathBuf::from(path);
            let resolved = match fs::canonicalize(&target) {
                Ok(value) if value.starts_with(&canonical) => value,
                _ => {
                    return Ok(FileBaseline {
                        path: path.clone(),
                        exists: false,
                        size: None,
                        modified_ms: None,
                    });
                }
            };
            let metadata = fs::metadata(resolved)
                .map_err(|error| format!("Velora could not inspect a project file: {error}"))?;
            Ok(FileBaseline {
                path: path.clone(),
                exists: metadata.is_file(),
                size: Some(metadata.len()),
                modified_ms: metadata_modified_ms(&metadata),
            })
        })
        .collect()
}

static TEMP_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn atomic_write(
    target: &Path,
    bytes: &[u8],
    expected: Option<(u64, Option<u64>)>,
) -> Result<(), String> {
    use std::io::Write;
    let parent = target
        .parent()
        .ok_or_else(|| "Velora could not find the folder for that file.".to_string())?;
    let permissions = fs::metadata(target)
        .ok()
        .map(|metadata| metadata.permissions());
    let mut temp = None;
    for _ in 0..16 {
        let id = TEMP_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let candidate = parent.join(format!(".velora-{}-{id}.tmp", std::process::id()));
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => {
                temp = Some((candidate, file));
                break;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("Velora could not prepare a safe save: {error}")),
        }
    }
    let (temp_path, mut file) =
        temp.ok_or_else(|| "Velora could not create a temporary save file.".to_string())?;
    let result = (|| -> Result<(), String> {
        file.write_all(bytes)
            .map_err(|error| format!("Velora could not write the temporary file: {error}"))?;
        file.sync_all().map_err(|error| {
            format!("Velora could not finish writing the temporary file: {error}")
        })?;
        drop(file);
        if let Some((expected_size, expected_modified_ms)) = expected {
            let current = fs::metadata(target)
                .map_err(|_| "That file was removed while Velora was saving it.".to_string())?;
            if current.len() != expected_size
                || metadata_modified_ms(&current) != expected_modified_ms
            {
                return Err(
                    "Velora noticed the file changed while it was preparing the save.".to_string(),
                );
            }
        }
        if let Some(permissions) = permissions {
            fs::set_permissions(&temp_path, permissions)
                .map_err(|error| format!("Velora could not preserve file permissions: {error}"))?;
        }
        fs::rename(&temp_path, target)
            .map_err(|error| format!("Velora could not replace the file safely: {error}"))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

pub fn write_file(
    root: &str,
    path: &str,
    content: &str,
    expected_modified_ms: Option<u64>,
    expected_size: Option<u64>,
    force: bool,
) -> Result<WriteOutcome, String> {
    if content.len() as u64 > MAX_FILE_BYTES {
        return Err(
            "That document grew past Velora's 5 MB editing limit, so it was not written."
                .to_string(),
        );
    }
    let root_path = canonical_root(root)?;
    let target = match fs::canonicalize(path) {
        Ok(target) if target.starts_with(&root_path) => target,
        Ok(_) => {
            return Err(
                "That path is outside the open project, so Velora will not touch it.".to_string(),
            );
        }
        Err(_) => {
            return Ok(WriteOutcome::Missing {
                path: path.to_string(),
            });
        }
    };
    if !target.is_file() {
        return Err("That is a folder, not a file.".to_string());
    }
    let before = fs::metadata(&target)
        .map_err(|error| format!("Velora could not inspect that file: {error}"))?;
    if before.permissions().readonly() {
        return Err("This file is read-only, so Velora cannot save it. Change its permissions before trying again.".to_string());
    }
    if !force
        && (Some(before.len()) != expected_size
            || metadata_modified_ms(&before) != expected_modified_ms)
    {
        return Ok(WriteOutcome::Conflict {
            path: path.to_string(),
            size: before.len(),
            modified_ms: metadata_modified_ms(&before),
        });
    }
    let line_ending = fs::read(&target)
        .map(|bytes| String::from_utf8_lossy(&bytes).contains("\r\n"))
        .unwrap_or(false);
    let disk_content = if line_ending {
        content.replace("\n", "\r\n")
    } else {
        content.to_string()
    };
    if disk_content.len() as u64 > MAX_FILE_BYTES {
        return Err("That document grew past Velora's 5 MB editing limit after preserving its line endings, so it was not written.".to_string());
    }
    let expected = (!force).then_some((before.len(), metadata_modified_ms(&before)));
    if let Err(error) = atomic_write(&target, disk_content.as_bytes(), expected) {
        if fs::metadata(&target).is_err() {
            return Ok(WriteOutcome::Missing {
                path: path.to_string(),
            });
        }
        if !force
            && let Ok(current) = fs::metadata(&target)
            && (current.len() != before.len()
                || metadata_modified_ms(&current) != metadata_modified_ms(&before))
        {
            return Ok(WriteOutcome::Conflict {
                path: path.to_string(),
                size: current.len(),
                modified_ms: metadata_modified_ms(&current),
            });
        }
        return Err(error);
    }
    let after = fs::metadata(&target).map_err(|error| {
        format!("Velora saved the file but could not read its new timestamp: {error}")
    })?;
    Ok(WriteOutcome::Saved {
        path: path.to_string(),
        size: after.len(),
        modified_ms: metadata_modified_ms(&after),
    })
}

/// Names Windows keeps for devices, with or without an extension:
/// `CON`, `con.txt` and `COM1.rs` are all refused by the filesystem
/// itself, so Velora refuses them first with a sentence instead.
const WINDOWS_DEVICE_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Check one path component as a plain name a person typed.
///
/// Velora is Windows-first, so Windows' rules apply everywhere: a project
/// created on one machine should not become unopenable on another. That
/// means no `< > : " | ? *`, no device names, and no trailing dot or
/// space, which Windows silently strips and then surprises you with.
pub(crate) fn validate_plain_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name == "." || name == ".." {
        return Err("Give it a name first.".to_string());
    }
    if name.len() > 255 {
        return Err("That name is longer than a filesystem will accept.".to_string());
    }
    if let Some(bad) = name.chars().find(|c| {
        matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '/' | '\\') || c.is_control()
    }) {
        return Err(format!(
            "Names cannot contain “{bad}”. Windows refuses < > : \" | ? * and slashes inside a single name."
        ));
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err(
            "Names cannot end with a dot or a space - Windows would quietly strip it off."
                .to_string(),
        );
    }
    let stem = name.split('.').next().unwrap_or(name).to_uppercase();
    if WINDOWS_DEVICE_NAMES.contains(&stem.as_str()) {
        return Err(format!(
            "“{name}” is a device name Windows keeps for itself, so no file can have it."
        ));
    }
    Ok(())
}

pub fn create_entry(root: &str, relative_path: &str, kind: &str) -> Result<SavedFile, String> {
    if kind != "file" && kind != "directory" {
        return Err("Velora can create a file or a folder, nothing else.".to_string());
    }
    let typed = relative_path.trim();
    if typed.is_empty() {
        return Err("Give it a name first.".to_string());
    }
    if typed.chars().count() > 400 {
        return Err("That path is too long to be sensible.".to_string());
    }
    // A trailing slash is how people ask for a folder, so a folder
    // tolerates it and a file says what it looks like instead of
    // quietly creating something else.
    if kind == "file" && typed.ends_with(['/', '\\']) {
        return Err(
            "That name ends with a slash, so it reads as a folder. Create a folder, or drop the slash."
                .to_string(),
        );
    }
    // Backslashes are separators here on every platform: someone typing
    // `src\components\Card.tsx` means one nested file, never a file with
    // backslashes in its name.
    let relative = typed.replace('\\', "/");
    let relative = relative.trim_end_matches('/');

    // Only ordinary path components survive. Roots, drive prefixes and
    // `..` are refused here, before any path is built from them; a
    // leading `./` is harmless and simply dropped.
    let mut parts: Vec<String> = Vec::new();
    for component in Path::new(relative).components() {
        match component {
            Component::Normal(part) => {
                let part = part.to_string_lossy().into_owned();
                validate_plain_name(&part)?;
                parts.push(part);
            }
            Component::CurDir => {}
            _ => {
                return Err(
                    "Paths stay inside the project - no leading slash, drive letter or “..”."
                        .to_string(),
                );
            }
        }
    }
    if parts.is_empty() {
        return Err("Give it a name first.".to_string());
    }

    let root_canonical = canonical_root(root)?;
    let mut target = PathBuf::from(display_root(root));
    for part in &parts {
        target.push(part);
    }
    // symlink_metadata, not exists(): a broken symlink still occupies
    // the name, and create_new would fail with a much worse sentence.
    if let Ok(existing) = fs::symlink_metadata(&target) {
        let what = if existing.is_dir() { "folder" } else { "file" };
        return Err(format!("A {what} already exists at “{}”.", parts.join("/")));
    }

    // The nearest existing ancestor must still be a folder inside the
    // project. Checking this before creating anything means a symlinked
    // folder cannot be used to write outside it, and a file standing
    // where a folder needs to go gets named plainly.
    let mut ancestor = target.parent().map(Path::to_path_buf);
    while let Some(candidate) = ancestor.clone() {
        if fs::symlink_metadata(&candidate).is_ok() {
            break;
        }
        ancestor = candidate.parent().map(Path::to_path_buf);
    }
    if let Some(ancestor) = ancestor {
        if !ancestor.is_dir() {
            return Err(format!(
                "“{}” is a file, so nothing can be created inside it.",
                ancestor
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_else(|| ancestor.to_string_lossy().into_owned())
            ));
        }
        let resolved = fs::canonicalize(&ancestor)
            .map_err(|_| "Velora could not resolve that folder.".to_string())?;
        if !resolved.starts_with(&root_canonical) {
            return Err(
                "That path leads outside the open project, so Velora will not create it."
                    .to_string(),
            );
        }
    }

    if kind == "directory" {
        fs::create_dir_all(&target)
            .map_err(|error| format!("Velora could not create that folder: {error}"))?;
    } else {
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Velora could not create the parent folder: {error}"))?;
        }
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|error| format!("Velora could not create that file: {error}"))?;
    }

    Ok(SavedFile {
        path: target.to_string_lossy().into_owned(),
        size: 0,
    })
}

/// Resolve a target inside the project and refuse the project itself:
/// renaming or deleting the folder Velora has open is never what a click
/// in the tree meant.
fn resolve_entry(root: &str, path: &str) -> Result<PathBuf, String> {
    let root_canonical = canonical_root(root)?;
    let target = resolve_inside(root, path)?;
    if target == root_canonical {
        return Err("That is the project folder itself, so Velora will not touch it.".to_string());
    }
    Ok(target)
}

pub fn rename_entry(root: &str, path: &str, new_name: &str) -> Result<SavedFile, String> {
    let new_name = new_name.trim();
    // A rename changes one name, in place. Moving a file to another
    // folder is a different operation and deserves its own honest UI.
    if new_name.contains(['/', '\\']) {
        return Err(
            "A new name is a single name, without slashes. Velora renames in place; it does not move files yet."
                .to_string(),
        );
    }
    validate_plain_name(new_name)?;
    let target = resolve_entry(root, path)?;

    // Work with the path as the interface knows it, not the canonical
    // one: on Windows the canonical form grows a `\\?\` prefix that has
    // no business in a file tree or a terminal prompt.
    let display = PathBuf::from(path);
    let old_name = display
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    if old_name == new_name {
        return Err(format!("It is already called “{new_name}”."));
    }
    let Some(parent) = display.parent() else {
        return Err("That path has no parent folder to rename it inside.".to_string());
    };
    let destination = parent.join(new_name);
    if fs::symlink_metadata(&destination).is_ok() {
        // On a case-insensitive filesystem the destination of a
        // case-only rename is the file itself. That one is allowed;
        // anything else occupying the name is not.
        let same_file = fs::canonicalize(&destination)
            .map(|resolved| resolved == target)
            .unwrap_or(false);
        if !same_file {
            return Err(format!(
                "Something called “{new_name}” already exists in that folder."
            ));
        }
    }

    let size = if target.is_file() {
        fs::metadata(&target).map(|m| m.len()).unwrap_or(0)
    } else {
        0
    };
    fs::rename(&display, &destination).map_err(|error| {
        format!("Velora could not rename it: {error}. A running program may have it open.")
    })?;
    Ok(SavedFile {
        path: destination.to_string_lossy().into_owned(),
        size,
    })
}

pub fn delete_entry(root: &str, path: &str) -> Result<SavedFile, String> {
    // Prove it is inside the project and is not the project itself.
    resolve_entry(root, path)?;
    let display = PathBuf::from(path);
    // A symlink is deleted as a link, never followed into whatever it
    // points at - the scan skips links, but a stale tree might offer one.
    let is_link = fs::symlink_metadata(&display)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    if is_link {
        // Removing a link loses no data, and handing a link to the
        // shell trash risks it resolving to the target. Unlink the
        // link itself, nothing else.
        fs::remove_file(&display).map_err(|error| {
            format!("Velora could not delete it: {error}. A running program may have it open.")
        })?;
    } else {
        // Files and folders go to the Recycle Bin / Trash, where the
        // person can change their mind. Velora never permanently
        // deletes project content from the tree.
        trash::delete(&display).map_err(|error| {
            format!(
                "Velora could not move it to the Recycle Bin: {error}. A running program may have it open."
            )
        })?;
    }
    Ok(SavedFile {
        path: path.to_string(),
        size: 0,
    })
}

// ---------------------------------------------------------------------------
// Searching a project
// ---------------------------------------------------------------------------

fn collect_files(nodes: &[FileNode], out: &mut Vec<String>) {
    for node in nodes {
        // The tree shows ignored entries, but search and replace keep
        // skipping them: that is what .gitignore is for, and it keeps
        // both fast and safe.
        if node.ignored {
            continue;
        }
        if node.kind == "file" {
            out.push(node.path.clone());
        } else {
            collect_files(&node.children, out);
        }
    }
}

/// A readable window around a match, rather than the first 240 characters
/// of a very long line that may not contain the match at all. Also returns
/// where the match starts inside the preview, in characters, 1-based.
fn preview_around(line: &str, match_column: usize) -> (String, usize) {
    let trimmed = line.trim();
    let characters: Vec<char> = trimmed.chars().collect();
    let leading = line.chars().count() - line.trim_start().chars().count();
    let centre = match_column
        .saturating_sub(1)
        .saturating_sub(leading)
        .min(characters.len());
    if characters.len() <= 200 {
        return (trimmed.to_string(), centre + 1);
    }
    let start = centre.saturating_sub(60);
    let end = (start + 200).min(characters.len());
    let mut preview: String = characters[start..end].iter().collect();
    if start > 0 {
        preview = format!("…{preview}");
    }
    if end < characters.len() {
        preview.push('…');
    }
    (preview, centre - start + 1 + usize::from(start > 0))
}

/// How a search query matches. Literal queries keep the fast byte path;
/// whole-word and regular expressions go through the `regex` crate,
/// whose engine runs in linear time, so a hostile or careless pattern
/// cannot hang the studio the way a backtracking engine could.
enum Matcher {
    Literal {
        query: String,
        case_sensitive: bool,
        whole_word: bool,
    },
    Regex {
        pattern: regex::Regex,
        /// True when the person typed a regex, so `$1` in the
        /// replacement means a capture group. For a literal query the
        /// replacement is plain text, dollar signs included.
        expand_replacement: bool,
    },
}

impl Matcher {
    fn build(
        query: &str,
        case_sensitive: bool,
        whole_word: bool,
        use_regex: bool,
    ) -> Result<Self, String> {
        if query.is_empty() {
            return Err("Type something to search for.".to_string());
        }
        if query.chars().count() > 200 {
            return Err("That search is too long. Two hundred characters is plenty.".to_string());
        }
        // A literal query with real Unicode in it, matched without case,
        // goes through the regex engine too: lowercasing text by hand can
        // change byte lengths and report matches at wrong columns.
        let literal_is_safe = !use_regex && (case_sensitive || query.is_ascii());
        if literal_is_safe {
            return Ok(Self::Literal {
                query: query.to_string(),
                case_sensitive,
                whole_word,
            });
        }
        let body = if use_regex {
            query.to_string()
        } else {
            regex::escape(query)
        };
        let body = if whole_word {
            format!(r"\b(?:{body})\b")
        } else {
            body
        };
        let pattern = regex::RegexBuilder::new(&body)
            .case_insensitive(!case_sensitive)
            .multi_line(true)
            .size_limit(1024 * 1024)
            .build()
            .map_err(|error| {
                let detail = error.to_string();
                let first = detail.lines().next().unwrap_or("invalid pattern");
                format!("That regular expression does not work: {first}")
            })?;
        Ok(Self::Regex {
            pattern,
            expand_replacement: use_regex,
        })
    }

    /// Every non-empty match in `text`, as byte ranges. Zero-width regex
    /// matches are skipped: replacing them would insert text between
    /// every character, which is never what a person meant.
    fn matches(&self, text: &str) -> Vec<(usize, usize)> {
        match self {
            Self::Regex { pattern, .. } => pattern
                .find_iter(text)
                .filter(|found| found.start() < found.end())
                .map(|found| (found.start(), found.end()))
                .collect(),
            Self::Literal {
                query,
                case_sensitive,
                whole_word,
            } => {
                let mut found = Vec::new();
                let mut from = 0_usize;
                while from < text.len() {
                    let Some(at) = find_literal(text, query, *case_sensitive, from) else {
                        break;
                    };
                    let end = at + query.len();
                    if !whole_word || is_whole_word(text, at, end, query) {
                        found.push((at, end));
                        from = end;
                    } else {
                        // Step one character past this candidate and keep
                        // looking; the next match may still be whole.
                        from = at + text[at..].chars().next().map_or(1, char::len_utf8);
                    }
                }
                found
            }
        }
    }

    /// `text` with every match replaced, and how many there were.
    fn replace_all(&self, text: &str, replacement: &str) -> (String, usize) {
        match self {
            Self::Regex {
                pattern,
                expand_replacement: true,
            } => {
                let mut out = String::with_capacity(text.len());
                let mut last = 0_usize;
                let mut count = 0_usize;
                for captures in pattern.captures_iter(text) {
                    let whole = captures.get(0).expect("group 0 always exists");
                    if whole.start() == whole.end() {
                        continue;
                    }
                    out.push_str(&text[last..whole.start()]);
                    captures.expand(replacement, &mut out);
                    last = whole.end();
                    count += 1;
                }
                out.push_str(&text[last..]);
                (out, count)
            }
            _ => {
                let ranges = self.matches(text);
                if ranges.is_empty() {
                    return (text.to_string(), 0);
                }
                let mut out = String::with_capacity(text.len());
                let mut last = 0_usize;
                for (start, end) in &ranges {
                    out.push_str(&text[last..*start]);
                    out.push_str(replacement);
                    last = *end;
                }
                out.push_str(&text[last..]);
                (out, ranges.len())
            }
        }
    }
}

/// The byte offset of a literal match at or after `from`, without
/// allocating a copy of the text to look at. An ASCII query can be
/// matched on raw bytes even inside UTF-8 text, because no continuation
/// byte ever looks like ASCII.
fn find_literal(text: &str, query: &str, case_sensitive: bool, from: usize) -> Option<usize> {
    if case_sensitive {
        return text[from..].find(query).map(|at| at + from);
    }
    let (haystack, needle) = (text.as_bytes(), query.as_bytes());
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    let first = needle[0].to_ascii_lowercase();
    haystack[from..]
        .iter()
        .enumerate()
        .filter(|(_, byte)| byte.to_ascii_lowercase() == first)
        .map(|(index, _)| index + from)
        .find(|&index| {
            haystack.len() - index >= needle.len()
                && haystack[index..index + needle.len()].eq_ignore_ascii_case(needle)
        })
}

/// Whole word, the way a person means it: the characters touching the
/// match must not continue a word. Only the sides where the query itself
/// starts or ends with a word character are checked, so searching whole
/// word for `.env` still finds it after a slash.
fn is_whole_word(text: &str, start: usize, end: usize, query: &str) -> bool {
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let first_is_word = query.chars().next().is_some_and(word);
    let last_is_word = query.chars().last().is_some_and(word);
    let before_ok = !first_is_word || text[..start].chars().last().is_none_or(|c| !word(c));
    let after_ok = !last_is_word || text[end..].chars().next().is_none_or(|c| !word(c));
    before_ok && after_ok
}

/// Counting stops here even though searching does not need the hits:
/// a number past this is "a lot, narrow it down" either way, and the
/// replace path recounts for real before it writes anything.
const MAX_COUNTED_MATCHES: usize = 100_000;

pub fn search_workspace(
    root: &str,
    query: &str,
    case_sensitive: bool,
    whole_word: bool,
    use_regex: bool,
) -> Result<SearchResult, String> {
    let matcher = Matcher::build(query, case_sensitive, whole_word, use_regex)?;
    let started = Instant::now();
    let workspace = open_workspace(root)?;
    let mut files = Vec::new();
    collect_files(&workspace.tree, &mut files);

    let mut hits = Vec::new();
    let mut total_matches = 0_usize;
    let mut matching_files = 0_usize;
    let mut files_searched = 0_usize;

    for path in &files {
        let Ok(metadata) = fs::metadata(path) else {
            continue;
        };
        if metadata.len() > MAX_SEARCH_FILE_BYTES {
            continue;
        }
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        if looks_binary(&bytes) {
            continue;
        }
        let Ok(content) = String::from_utf8(bytes) else {
            continue;
        };
        files_searched += 1;

        let mut file_matches = 0_usize;
        for (index, line) in content.lines().enumerate() {
            for (start, end) in matcher.matches(line) {
                file_matches += 1;
                total_matches += 1;
                if hits.len() < MAX_SEARCH_HITS {
                    // Columns are counted in characters, the way the
                    // editor counts them, not in bytes.
                    let column = line[..start].chars().count() + 1;
                    let (preview, preview_column) = preview_around(line, column);
                    hits.push(SearchHit {
                        path: path.clone(),
                        line: index + 1,
                        column,
                        length: line[start..end].chars().count(),
                        preview,
                        preview_column,
                    });
                }
                if total_matches >= MAX_COUNTED_MATCHES {
                    break;
                }
            }
            if total_matches >= MAX_COUNTED_MATCHES {
                break;
            }
        }
        if file_matches > 0 {
            matching_files += 1;
        }
        if total_matches >= MAX_COUNTED_MATCHES {
            break;
        }
    }

    Ok(SearchResult {
        truncated: total_matches > hits.len(),
        hits,
        total_matches,
        matching_files,
        files_searched,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

/// Replace across the project, in the files the person chose.
///
/// The search results are only a preview; this recounts from disk before
/// writing, so a file that changed since the search gets the truth, not
/// a stale plan. Writes are atomic with the same changed-underneath
/// check as a normal save, binary and oversized files are refused by
/// name, and files open with unsaved changes are skipped untouched -
/// the interface names them, and their buffers stay exactly as they are.
#[allow(clippy::too_many_arguments)]
pub fn replace_workspace(
    root: &str,
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    whole_word: bool,
    use_regex: bool,
    paths: &[String],
    all_files: bool,
    exclude_paths: &[String],
) -> Result<ReplaceResult, String> {
    let matcher = Matcher::build(query, case_sensitive, whole_word, use_regex)?;
    if replacement.chars().count() > 10_000 {
        return Err(
            "That replacement is longer than Velora will write everywhere at once.".to_string(),
        );
    }
    let started = Instant::now();
    let canonical = canonical_root(root)?;

    let mut candidates: Vec<String> = Vec::new();
    if all_files {
        let workspace = open_workspace(root)?;
        collect_files(&workspace.tree, &mut candidates);
    } else {
        if paths.len() > 2_000 {
            return Err(
                "That is more files than Velora will rewrite in one go. Narrow the search first."
                    .to_string(),
            );
        }
        let mut seen = HashSet::new();
        for path in paths {
            if seen.insert(path.clone()) {
                candidates.push(path.clone());
            }
        }
    }

    // Excluded files are compared by canonical path where possible, so
    // the same file spelled two ways is still protected.
    let excluded: HashSet<PathBuf> = exclude_paths
        .iter()
        .filter_map(|path| fs::canonicalize(path).ok())
        .collect();
    let excluded_names: HashSet<&str> = exclude_paths.iter().map(String::as_str).collect();

    let mut changed = Vec::new();
    let mut skipped = Vec::new();
    let mut errors = Vec::new();
    let mut replacements = 0_usize;

    for path in &candidates {
        let target = match resolve_inside(root, path) {
            Ok(target) if target.starts_with(&canonical) => target,
            _ => {
                if errors.len() < 100 {
                    errors.push(ReplaceError {
                        path: path.clone(),
                        message: "Outside the open project, or no longer there. Left alone."
                            .to_string(),
                    });
                }
                continue;
            }
        };
        let is_excluded = excluded.contains(&target) || excluded_names.contains(path.as_str());
        let fail = |errors: &mut Vec<ReplaceError>, message: String| {
            if errors.len() < 100 {
                errors.push(ReplaceError {
                    path: path.clone(),
                    message,
                });
            }
        };
        let metadata = match fs::metadata(&target) {
            Ok(metadata) if metadata.is_file() => metadata,
            _ => {
                fail(&mut errors, "Not a file any more. Left alone.".to_string());
                continue;
            }
        };
        if metadata.len() > MAX_SEARCH_FILE_BYTES {
            // Only worth naming when the person picked the file; in an
            // all-files sweep, big files are simply not search territory.
            if !all_files {
                fail(
                    &mut errors,
                    format!(
                        "Larger than {} MB, so Velora left it alone.",
                        MAX_SEARCH_FILE_BYTES / (1024 * 1024)
                    ),
                );
            }
            continue;
        }
        let bytes = match fs::read(&target) {
            Ok(bytes) => bytes,
            Err(error) => {
                fail(&mut errors, format!("Could not be read: {error}"));
                continue;
            }
        };
        if looks_binary(&bytes) {
            if !all_files {
                fail(
                    &mut errors,
                    "Looks binary, so Velora left it alone.".to_string(),
                );
            }
            continue;
        }
        let content = match String::from_utf8(bytes) {
            Ok(content) => content,
            Err(_) => {
                if !all_files {
                    fail(
                        &mut errors,
                        "Not valid UTF-8, so Velora left it alone.".to_string(),
                    );
                }
                continue;
            }
        };
        let (next, count) = matcher.replace_all(&content, replacement);
        if count == 0 {
            continue;
        }
        if is_excluded {
            skipped.push(path.clone());
            continue;
        }
        if next.len() as u64 > MAX_FILE_BYTES {
            fail(
                &mut errors,
                "Replacing would grow it past Velora's 5 MB editing limit, so it was left alone."
                    .to_string(),
            );
            continue;
        }
        if metadata.permissions().readonly() {
            fail(
                &mut errors,
                "This file is read-only, so Velora cannot rewrite it.".to_string(),
            );
            continue;
        }
        let expected = Some((metadata.len(), metadata_modified_ms(&metadata)));
        if let Err(error) = atomic_write(&target, next.as_bytes(), expected) {
            fail(&mut errors, error);
            continue;
        }
        let after = fs::metadata(&target).ok();
        replacements += count;
        changed.push(ReplacedFile {
            path: path.clone(),
            replacements: count,
            size: after.as_ref().map_or(next.len() as u64, fs::Metadata::len),
            modified_ms: after.as_ref().and_then(metadata_modified_ms),
        });
    }

    Ok(ReplaceResult {
        files_changed: changed.len(),
        replacements,
        changed,
        skipped,
        errors,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    /// A throwaway project on disk, so the tests exercise real filesystem
    /// behaviour rather than a pretend one.
    pub(crate) struct TempProject(pub(crate) PathBuf);

    impl TempProject {
        pub(crate) fn new() -> Self {
            let id = COUNTER.fetch_add(1, AtomicOrdering::SeqCst);
            let root =
                std::env::temp_dir().join(format!("velora-core-test-{}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).expect("temp project");
            Self(root)
        }

        pub(crate) fn write(&self, relative: &str, content: &[u8]) -> PathBuf {
            let path = self.0.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("parent");
            }
            fs::write(&path, content).expect("write fixture");
            path
        }

        pub(crate) fn root(&self) -> String {
            self.0.to_string_lossy().into_owned()
        }
    }

    impl Drop for TempProject {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn wildcards_match_the_way_gitignore_expects() {
        assert!(wildcard_match("*.log", "debug.log"));
        assert!(!wildcard_match("*.log", "debug.txt"));
        assert!(wildcard_match("src/*.rs", "src/lib.rs"));
        assert!(wildcard_match(".env.*", ".env.local"));
        assert!(wildcard_match("file?.ts", "file1.ts"));
        assert!(!wildcard_match("file?.ts", "file12.ts"));
        assert!(wildcard_match("*", "anything"));
        assert!(!wildcard_match("dist", "distribution"));
    }

    #[test]
    fn a_scan_shows_dependency_folders_and_gitignored_files_dimmed_and_lazy() {
        let project = TempProject::new();
        project.write(".gitignore", b"*.log\nsecrets/\n");
        project.write("src/main.rs", b"fn main() {}");
        project.write("node_modules/react/index.js", b"module.exports = {}");
        project.write("target/debug/app", b"binary");
        project.write("debug.log", b"noise");
        project.write("secrets/key.txt", b"nope");
        project.write("README.md", b"# Hi");

        let workspace = open_workspace(&project.root()).expect("scan");
        let names: Vec<&str> = workspace
            .tree
            .iter()
            .map(|node| node.name.as_str())
            .collect();

        // Everything shows, folders first.
        assert_eq!(
            names,
            vec![
                "node_modules",
                "secrets",
                "src",
                "target",
                ".gitignore",
                "debug.log",
                "README.md"
            ]
        );
        // Only real project files count; ignored files do not.
        assert_eq!(workspace.file_count, 3);
        assert!(!workspace.truncated);

        let by_name = |name: &str| {
            workspace
                .tree
                .iter()
                .find(|node| node.name == name)
                .expect("node present")
        };
        // Heavy and gitignored folders are present but unscanned.
        for folder in ["node_modules", "target", "secrets"] {
            let node = by_name(folder);
            assert!(node.ignored, "{folder} should be marked ignored");
            assert!(node.lazy, "{folder} should load lazily");
            assert!(node.children.is_empty());
        }
        assert!(by_name("debug.log").ignored);
        assert!(!by_name("src").ignored);
        assert!(!by_name("src").lazy);
        assert_eq!(by_name("src").children.len(), 1);
    }

    #[test]
    fn listing_a_lazy_folder_loads_exactly_one_level() {
        let project = TempProject::new();
        project.write(".gitignore", b"node_modules/\n");
        project.write("node_modules/react/index.js", b"module.exports = {}");
        project.write("node_modules/react/package.json", b"{}");
        project.write("node_modules/lodash/index.js", b"module.exports = {}");
        project.write("src/main.rs", b"fn main() {}");

        let root = project.root();
        let workspace = open_workspace(&root).expect("scan");
        let modules = workspace
            .tree
            .iter()
            .find(|node| node.name == "node_modules")
            .expect("node_modules shows");

        let children = list_directory(&root, &modules.path).expect("list one level");
        let names: Vec<&str> = children.iter().map(|node| node.name.as_str()).collect();
        assert_eq!(names, vec!["lodash", "react"]);
        // Child folders stay lazy and ignored: one level per expand.
        assert!(children.iter().all(|node| node.lazy && node.ignored));
        assert!(children.iter().all(|node| node.children.is_empty()));

        let react = &children[1];
        let files = list_directory(&root, &react.path).expect("list react");
        let names: Vec<&str> = files.iter().map(|node| node.name.as_str()).collect();
        assert_eq!(names, vec!["index.js", "package.json"]);
        assert!(files.iter().all(|node| node.ignored && !node.lazy));

        // Search still never sees inside ignored folders.
        let result =
            search_workspace(&root, "module.exports", false, false, false).expect("search");
        assert_eq!(result.total_matches, 0);
    }

    #[test]
    fn the_explorer_never_shows_dot_git() {
        let project = TempProject::new();
        project.write(".git/HEAD", b"ref: refs/heads/main");
        project.write(".git/config", b"[core]");
        project.write("nested/.git/HEAD", b"ref: refs/heads/main");
        project.write("nested/src/lib.rs", b"");
        project.write("node_modules/pkg/.git/HEAD", b"ref: refs/heads/main");
        project.write("node_modules/pkg/index.js", b"");
        project.write("src/main.rs", b"fn main() {}");

        let root = project.root();
        let workspace = open_workspace(&root).expect("scan");
        fn names(nodes: &[FileNode], into: &mut Vec<String>) {
            for node in nodes {
                into.push(node.name.clone());
                names(&node.children, into);
            }
        }
        let mut all = Vec::new();
        names(&workspace.tree, &mut all);
        assert!(!all.iter().any(|name| name == ".git"), "tree: {all:?}");
        // node_modules still shows, dimmed and lazy, as before.
        let modules = workspace
            .tree
            .iter()
            .find(|node| node.name == "node_modules")
            .expect("node_modules shows");
        assert!(modules.ignored && modules.lazy);

        // Expanding the lazy folder hides the nested .git too.
        let children = list_directory(&root, &modules.path).expect("list node_modules");
        let pkg = children
            .iter()
            .find(|node| node.name == "pkg")
            .expect("pkg shows");
        let inside = list_directory(&root, &pkg.path).expect("list pkg");
        let inside_names: Vec<&str> = inside.iter().map(|node| node.name.as_str()).collect();
        assert_eq!(inside_names, vec!["index.js"]);
    }

    #[test]
    fn editorconfig_is_read_from_the_root_or_not_at_all() {
        let project = TempProject::new();
        assert_eq!(read_editorconfig(&project.root()).expect("absent"), None);
        project.write(".editorconfig", b"root = true\n\n[*]\nindent_size = 4\n");
        let text = read_editorconfig(&project.root())
            .expect("present")
            .expect("some text");
        assert!(text.contains("indent_size = 4"));
    }

    #[test]
    fn rust_buffers_format_through_rustfmt() {
        if find_on_path("rustfmt").is_none() {
            // No rustfmt on this machine: the command's job then is
            // the clear error, which the interface shows as-is.
            return;
        }
        let project = TempProject::new();
        let path = project.write("src/main.rs", b"fn main(){}");
        let formatted = format_rust(
            &project.root(),
            &path.to_string_lossy(),
            "fn main(){let x=1;println!(\"{x}\");}",
        )
        .expect("rustfmt formats");
        assert!(formatted.contains("let x = 1;"), "{formatted}");
        // A syntax error is reported, never silently swallowed.
        let error = format_rust(&project.root(), &path.to_string_lossy(), "fn broken(")
            .expect_err("broken code fails");
        assert!(error.contains("rustfmt"), "{error}");
    }

    fn check_paths(project: &TempProject) -> CheckPaths {
        CheckPaths {
            canonical: canonical_root(&project.root()).expect("canonical root"),
            display: display_root(&project.root()),
        }
    }

    #[test]
    fn tsc_output_parses_into_problems_and_skips_outside_files() {
        let project = TempProject::new();
        project.write("src/App.tsx", b"export {};\n");
        let outside = TempProject::new();
        let outside_file = outside.write("linked.ts", b"export {};\n");
        let paths = check_paths(&project);
        let text = format!(
            "src/App.tsx(3,14): error TS2304: Cannot find name 'missing'.\n  \
             Did you mean 'missingThing'?\n\
             src/App.tsx(3,14): error TS2304: Cannot find name 'missing'.\n\
             {}(1,1): error TS2304: Cannot find name 'elsewhere'.\n\
             error TS18003: No inputs were found in config file.\n\
             Found 3 errors in 2 files.\n",
            outside_file.to_string_lossy()
        );
        let parsed = parse_tsc_output(&text, &paths, &project.0);
        // The duplicate line is one problem, the outside file is
        // skipped and counted, the config error has no location.
        assert_eq!(parsed.problems.len(), 1, "{:?}", parsed.problems);
        let problem = &parsed.problems[0];
        // Display paths use the platform separator (backslashes on
        // Windows), so compare with separators normalised.
        assert!(
            problem.path.replace('\\', "/").ends_with("src/App.tsx"),
            "{}",
            problem.path
        );
        assert_eq!((problem.line, problem.column), (3, 14));
        assert_eq!(problem.severity, "error");
        assert_eq!(problem.source, "tsc");
        assert_eq!(problem.code.as_deref(), Some("TS2304"));
        assert!(
            problem.message.contains("Did you mean"),
            "{}",
            problem.message
        );
        assert_eq!(parsed.skipped_outside, 1);
        assert_eq!(parsed.unlocated.len(), 1);
    }

    #[test]
    fn cargo_json_parses_primary_spans_and_skips_registry_files() {
        let project = TempProject::new();
        project.write("src-tauri/src/lib.rs", b"fn main() {}\n");
        let paths = check_paths(&project);
        let manifest_dir = project.0.join("src-tauri");
        let bases: [&Path; 2] = [&manifest_dir, &project.0];
        let line = |level: &str, message: &str, code: &str, file: &str| {
            format!(
                "{{\"reason\":\"compiler-message\",\"message\":{{\"level\":\"{level}\",\
                 \"message\":\"{message}\",\"code\":{{\"code\":\"{code}\"}},\"spans\":[{{\
                 \"file_name\":\"{file}\",\"line_start\":2,\"column_start\":5,\
                 \"line_end\":2,\"column_end\":9,\"is_primary\":true}}]}}}}"
            )
        };
        let text = [
            "{\"reason\":\"compiler-artifact\",\"target\":{\"name\":\"app\"}}".to_string(),
            line("error", "mismatched types", "E0308", "src/lib.rs"),
            // The same diagnostic again for a second target: one problem.
            line("error", "mismatched types", "E0308", "src/lib.rs"),
            line(
                "warning",
                "unused variable: `x`",
                "unused_variables",
                "src/lib.rs",
            ),
            line(
                "error",
                "in a dependency",
                "E0001",
                "/nonexistent-registry/dep/src/lib.rs",
            ),
            "{\"reason\":\"compiler-message\",\"message\":{\"level\":\"error\",\
             \"message\":\"linking failed\",\"code\":null,\"spans\":[]}}"
                .to_string(),
            "{\"reason\":\"build-finished\",\"success\":false}".to_string(),
        ]
        .join("\n");
        let (parsed, saw_json) = parse_cargo_json(&text, &paths, &bases);
        assert!(saw_json);
        assert_eq!(parsed.problems.len(), 2, "{:?}", parsed.problems);
        let error = &parsed.problems[0];
        assert!(
            error
                .path
                .replace('\\', "/")
                .ends_with("src-tauri/src/lib.rs"),
            "{}",
            error.path
        );
        assert_eq!((error.line, error.column, error.end_column), (2, 5, 9));
        assert_eq!(error.source, "cargo");
        assert_eq!(error.code.as_deref(), Some("E0308"));
        assert_eq!(parsed.problems[1].severity, "warning");
        assert_eq!(parsed.skipped_outside, 1);
        assert_eq!(parsed.unlocated, vec!["linking failed".to_string()]);
    }

    #[test]
    fn cargo_plain_output_is_the_fallback_when_there_is_no_json() {
        let project = TempProject::new();
        project.write("src/main.rs", b"fn main() {}\n");
        let paths = check_paths(&project);
        let bases: [&Path; 1] = [&project.0];
        let text = "error[E0308]: mismatched types\n  --> src/main.rs:2:5\n   |\n\
                    warning: unused variable\n  --> src/main.rs:3:9\n";
        let parsed = parse_cargo_plain(text, &paths, &bases);
        assert_eq!(parsed.problems.len(), 2, "{:?}", parsed.problems);
        assert_eq!(parsed.problems[0].code.as_deref(), Some("E0308"));
        assert_eq!((parsed.problems[0].line, parsed.problems[0].column), (2, 5));
        assert_eq!(parsed.problems[1].severity, "warning");
        assert_eq!(parsed.problems[1].code, None);
    }

    #[test]
    fn check_project_says_plainly_when_there_is_nothing_to_run() {
        let project = TempProject::new();
        project.write("README.md", b"# hi\n");
        let cancel = AtomicBool::new(false);
        let result = check_project(&project.root(), &cancel).expect("check runs");
        assert!(result.problems.is_empty());
        assert!(result.tools.is_empty());
        let note = result.note.expect("a note explains");
        assert!(note.contains("No tsconfig.json or Cargo.toml"), "{note}");
    }

    #[test]
    fn check_project_reports_a_missing_local_typescript_without_npx() {
        let project = TempProject::new();
        project.write("tsconfig.json", b"{}\n");
        let cancel = AtomicBool::new(false);
        let result = check_project(&project.root(), &cancel).expect("check runs");
        assert_eq!(result.tools.len(), 1);
        assert_eq!(result.tools[0].tool, "tsc");
        assert_eq!(result.tools[0].status, "skipped");
        let note = result.tools[0].note.clone().expect("a note explains");
        assert!(note.contains("not installed"), "{note}");
        assert!(note.contains("npx"), "{note}");
    }

    #[test]
    fn folders_sort_before_files() {
        let project = TempProject::new();
        project.write("aaa.txt", b"a");
        project.write("zzz/inner.txt", b"z");
        let workspace = open_workspace(&project.root()).expect("scan");
        assert_eq!(workspace.tree[0].name, "zzz");
        assert_eq!(workspace.tree[1].name, "aaa.txt");
    }

    #[test]
    fn reading_and_writing_a_real_file_round_trips() {
        let project = TempProject::new();
        let path = project.write("notes.md", "héllo\n".as_bytes());
        let path = path.to_string_lossy().into_owned();

        let read = read_file(&project.root(), &path).expect("read");
        assert_eq!(read.content, "héllo\n");

        let saved = write_file(
            &project.root(),
            &path,
            "changed\n",
            read.modified_ms,
            Some(read.size),
            false,
        )
        .expect("write");
        assert!(matches!(saved, WriteOutcome::Saved { size: 8, .. }));
        assert_eq!(fs::read_to_string(&path).expect("on disk"), "changed\n");
    }

    #[test]
    fn stale_baselines_conflict_and_deleted_targets_are_missing() {
        let project = TempProject::new();
        let path = project.write("notes.md", b"one");
        let path = path.to_string_lossy().into_owned();
        let baseline = read_file(&project.root(), &path).unwrap();
        fs::write(&path, b"external change").unwrap();
        let outcome = write_file(
            &project.root(),
            &path,
            "mine",
            baseline.modified_ms,
            Some(baseline.size),
            false,
        )
        .unwrap();
        assert!(matches!(outcome, WriteOutcome::Conflict { .. }));
        fs::remove_file(&path).unwrap();
        assert!(matches!(
            write_file(&project.root(), &path, "mine", None, None, false).unwrap(),
            WriteOutcome::Missing { .. }
        ));
    }

    #[test]
    fn failed_atomic_replacement_cleans_up_its_temporary_file() {
        let project = TempProject::new();
        let directory = project.0.join("folder");
        fs::create_dir(&directory).unwrap();
        assert!(atomic_write(&directory, b"cannot replace a directory", None).is_err());
        let leftovers = fs::read_dir(&project.0)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn editor_normalizes_crlf_but_saves_the_original_line_ending() {
        let project = TempProject::new();
        let path = project.write("windows.txt", b"first\r\nsecond\r\n");
        let path = path.to_string_lossy().into_owned();
        let read = read_file(&project.root(), &path).unwrap();
        assert_eq!(read.content, "first\nsecond\n");
        assert_eq!(read.line_ending, "crlf");
        let saved = write_file(
            &project.root(),
            &path,
            "first\nchanged",
            read.modified_ms,
            Some(read.size),
            false,
        )
        .unwrap();
        assert!(matches!(saved, WriteOutcome::Saved { .. }));
        assert_eq!(fs::read(&path).unwrap(), b"first\r\nchanged");
    }

    #[test]
    fn paths_outside_the_project_are_refused() {
        let project = TempProject::new();
        let outside = TempProject::new();
        let secret = outside.write("secret.txt", b"private");
        let secret = secret.to_string_lossy().into_owned();

        assert!(read_file(&project.root(), &secret).is_err());
        assert!(write_file(&project.root(), &secret, "overwritten", None, None, false).is_err());
        assert_eq!(fs::read_to_string(&secret).expect("untouched"), "private");
    }

    #[test]
    fn traversal_cannot_escape_through_a_new_file() {
        let project = TempProject::new();
        assert!(create_entry(&project.root(), "../escaped.txt", "file").is_err());
        assert!(create_entry(&project.root(), "/absolute.txt", "file").is_err());
        assert!(create_entry(&project.root(), "", "file").is_err());
        assert!(create_entry(&project.root(), "ok.txt", "symlink").is_err());
    }

    #[test]
    fn creating_a_nested_file_makes_its_folders() {
        let project = TempProject::new();
        let created =
            create_entry(&project.root(), "src/components/Card.tsx", "file").expect("create");
        assert!(Path::new(&created.path).is_file());
        assert!(create_entry(&project.root(), "src/components/Card.tsx", "file").is_err());
        assert!(create_entry(&project.root(), "docs/guides", "directory").is_ok());
    }

    #[test]
    fn binary_files_are_not_offered_as_text() {
        let project = TempProject::new();
        let path = project.write("logo.png", &[0x89, b'P', b'N', b'G', 0, 0, 0, 13]);
        assert!(read_file(&project.root(), &path.to_string_lossy()).is_err());
    }

    #[test]
    fn search_finds_lines_with_character_columns() {
        let project = TempProject::new();
        project.write(
            "src/a.ts",
            "const Velora = 1;\n// velora again\n".as_bytes(),
        );
        project.write("src/b.ts", "nothing here\n".as_bytes());
        project.write("node_modules/x.js", "velora\n".as_bytes());

        let result =
            search_workspace(&project.root(), "velora", false, false, false).expect("search");
        assert_eq!(result.hits.len(), 2);
        assert_eq!(result.files_searched, 2);
        assert_eq!(result.hits[0].line, 1);
        assert_eq!(result.hits[0].column, 7);

        let sensitive =
            search_workspace(&project.root(), "Velora", true, false, false).expect("search");
        assert_eq!(sensitive.hits.len(), 1);
        assert!(search_workspace(&project.root(), "", false, false, false).is_err());
    }

    #[test]
    fn creation_refuses_names_windows_would_refuse() {
        let project = TempProject::new();
        for bad in [
            "CON",
            "con.txt",
            "COM1.rs",
            "what?.txt",
            "a:b.txt",
            "trailing.",
            "notes/",
        ] {
            assert!(
                create_entry(&project.root(), bad, "file").is_err(),
                "{bad} should be refused as a file"
            );
        }
        // A folder, though, is exactly what a trailing slash asks for.
        assert!(create_entry(&project.root(), "docs/guides/", "directory").is_ok());
        // Backslashes and a leading ./ mean what a person means by them.
        let nested = create_entry(&project.root(), r".\src\deep\Card.tsx", "file")
            .expect("nested with backslashes");
        assert!(Path::new(&nested.path).is_file());
        assert!(project.0.join("src/deep/Card.tsx").is_file());
        // A file standing where a folder needs to go gets named.
        project.write("blocker", b"x");
        let error = create_entry(&project.root(), "blocker/inner.txt", "file")
            .expect_err("file in the way");
        assert!(error.contains("blocker"), "{error}");
    }

    #[test]
    fn renaming_stays_in_place_and_inside_the_project() {
        let project = TempProject::new();
        let path = project.write("src/old.ts", b"content");
        let path = path.to_string_lossy().into_owned();

        let renamed = rename_entry(&project.root(), &path, "new.ts").expect("rename");
        assert!(project.0.join("src/new.ts").is_file());
        assert_eq!(renamed.size, 7);
        assert!(renamed.path.ends_with("new.ts"));

        // No moving, no clobbering, no renaming the project itself.
        project.write("src/other.ts", b"other");
        assert!(rename_entry(&project.root(), &renamed.path, "../escaped.ts").is_err());
        assert!(rename_entry(&project.root(), &renamed.path, "sub/name.ts").is_err());
        assert!(rename_entry(&project.root(), &renamed.path, "other.ts").is_err());
        assert!(rename_entry(&project.root(), &renamed.path, "new.ts").is_err());
        assert!(rename_entry(&project.root(), &renamed.path, "NUL").is_err());
        assert!(rename_entry(&project.root(), &project.root(), "elsewhere").is_err());

        let outside = TempProject::new();
        let secret = outside.write("secret.txt", b"private");
        assert!(rename_entry(&project.root(), &secret.to_string_lossy(), "stolen.txt").is_err());
        assert!(secret.is_file());
    }

    #[test]
    fn deleting_trashes_trees_but_never_the_project_or_outside() {
        let project = TempProject::new();
        project.write("build/out/app.js", b"x");
        project.write("keep.txt", b"x");
        let build = project.0.join("build").to_string_lossy().into_owned();

        let deleted = delete_entry(&project.root(), &build).expect("delete tree");
        assert_eq!(deleted.size, 0);
        assert!(!project.0.join("build").exists());
        assert!(project.0.join("keep.txt").is_file());

        assert!(delete_entry(&project.root(), &project.root()).is_err());
        assert!(delete_entry(&project.root(), &build).is_err()); // already gone
        let outside = TempProject::new();
        let secret = outside.write("secret.txt", b"private");
        assert!(delete_entry(&project.root(), &secret.to_string_lossy()).is_err());
        assert_eq!(fs::read_to_string(&secret).expect("untouched"), "private");
    }

    #[test]
    fn wildcard_backtracking_handles_greedy_stars() {
        assert!(wildcard_match("*.min.js", "a.min.min.js"));
        assert!(wildcard_match("a*b*c", "aabbc"));
        assert!(!wildcard_match("a*b*c", "aabbd"));
        assert!(wildcard_match("**", ""));
        assert!(!wildcard_match("?", ""));
        assert!(wildcard_match("caf?.md", "café.md"));
        // The shape that makes naive recursion hang.
        assert!(!wildcard_match("*a*a*a*a*a*b", &"a".repeat(40)));
    }

    #[test]
    fn ignore_rules_classify_without_changing_meaning() {
        let rules = IgnoreRules::from_content(
            "# comment\n*.log\nsecrets/\n.env\nsrc/generated/*.ts\ndocs/drafts\n!keep.log\n",
        );
        assert!(rules.ignores("debug.log", "src/debug.log"));
        assert!(rules.ignores("secrets", "secrets"));
        assert!(rules.ignores(".env", "app/.env"));
        assert!(rules.ignores("api.ts", "src/generated/api.ts"));
        assert!(!rules.ignores("api.ts", "other/generated/api.ts"));
        assert!(rules.ignores("drafts", "docs/drafts"));
        assert!(!rules.ignores("drafts", "notes/drafts"));
        assert!(!rules.ignores("main.rs", "src/main.rs"));
    }

    #[test]
    fn search_columns_survive_unicode_before_the_match() {
        let project = TempProject::new();
        project.write("a.ts", "// héllo VELORA here\n".as_bytes());
        let result =
            search_workspace(&project.root(), "velora", false, false, false).expect("search");
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].column, 10);
    }

    #[test]
    fn search_counts_every_match_not_just_every_line() {
        let project = TempProject::new();
        project.write("a.md", "one - two - three\n".as_bytes());
        let result = search_workspace(&project.root(), "-", false, false, false).expect("search");
        assert_eq!(result.total_matches, 2);
        assert_eq!(result.hits.len(), 2);
        assert_eq!(result.matching_files, 1);
        assert_eq!(result.hits[1].column, 11);
    }

    #[test]
    fn whole_word_and_regex_search_mean_what_they_say() {
        let project = TempProject::new();
        project.write("a.ts", b"cat scatter cat-like CAT\n");
        let whole = search_workspace(&project.root(), "cat", false, true, false).expect("whole");
        assert_eq!(whole.total_matches, 3);
        let sensitive = search_workspace(&project.root(), "cat", true, true, false).expect("case");
        assert_eq!(sensitive.total_matches, 2);
        let regex = search_workspace(&project.root(), r"c.t", false, false, true).expect("regex");
        assert_eq!(regex.total_matches, 4);
        assert!(search_workspace(&project.root(), "(", false, false, true).is_err());
    }

    #[test]
    fn replace_all_rewrites_chosen_files_atomically() {
        let project = TempProject::new();
        let a = project.write("a.md", "one - two -\n".as_bytes());
        let b = project.write("b.md", "keep - this\n".as_bytes());
        let result = replace_workspace(
            &project.root(),
            "-",
            "-",
            false,
            false,
            false,
            &[a.to_string_lossy().into_owned()],
            false,
            &[],
        )
        .expect("replace");
        assert_eq!(result.replacements, 2);
        assert_eq!(result.files_changed, 1);
        assert_eq!(fs::read_to_string(&a).expect("a"), "one - two -\n");
        assert_eq!(fs::read_to_string(&b).expect("b"), "keep - this\n");
    }

    #[test]
    fn replace_skips_excluded_and_binary_and_reports_errors() {
        let project = TempProject::new();
        let dirty = project.write("dirty.md", "a - b\n".as_bytes());
        let clean = project.write("clean.md", "a - b\n".as_bytes());
        let binary = project.write("logo.png", &[0x89, b'P', 0, 0xe2, 0x80, 0x94]);
        let paths: Vec<String> = [&dirty, &clean, &binary]
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect();
        let result = replace_workspace(
            &project.root(),
            "-",
            "-",
            false,
            false,
            false,
            &paths,
            false,
            &[dirty.to_string_lossy().into_owned()],
        )
        .expect("replace");
        assert_eq!(result.replacements, 1);
        assert_eq!(result.skipped.len(), 1);
        assert_eq!(result.errors.len(), 1);
        assert_eq!(fs::read_to_string(&dirty).expect("dirty"), "a - b\n");
        assert_eq!(fs::read_to_string(&clean).expect("clean"), "a - b\n");
    }

    #[test]
    fn regex_replace_expands_groups_but_literal_does_not() {
        let project = TempProject::new();
        let a = project.write("a.txt", b"version 12 and version 3\n");
        let result = replace_workspace(
            &project.root(),
            r"version (\d+)",
            "v$1",
            false,
            false,
            true,
            &[a.to_string_lossy().into_owned()],
            false,
            &[],
        )
        .expect("regex replace");
        assert_eq!(result.replacements, 2);
        assert_eq!(fs::read_to_string(&a).expect("a"), "v12 and v3\n");

        let b = project.write("b.txt", b"price $5 and $5\n");
        replace_workspace(
            &project.root(),
            "$5",
            "$$6",
            false,
            false,
            false,
            &[b.to_string_lossy().into_owned()],
            false,
            &[],
        )
        .expect("literal replace");
        assert_eq!(fs::read_to_string(&b).expect("b"), "price $$6 and $$6\n");
    }

    #[test]
    fn replace_all_files_respects_gitignore() {
        let project = TempProject::new();
        project.write(".gitignore", b"ignored.md\n");
        project.write("ignored.md", "a - b\n".as_bytes());
        let kept = project.write("kept.md", "a - b\n".as_bytes());
        let result = replace_workspace(
            &project.root(),
            "-",
            "-",
            false,
            false,
            false,
            &[],
            true,
            &[],
        )
        .expect("replace all");
        assert_eq!(result.replacements, 1);
        assert_eq!(fs::read_to_string(&kept).expect("kept"), "a - b\n");
        assert_eq!(
            fs::read_to_string(project.0.join("ignored.md")).expect("ignored"),
            "a - b\n"
        );
    }

    #[test]
    fn images_are_read_for_display_and_text_files_are_refused() {
        let project = TempProject::new();
        let png = project.write(
            "logo.png",
            &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a],
        );
        let image = read_image(&project.root(), &png.to_string_lossy()).expect("read png");
        assert_eq!(image.mime, "image/png");
        assert!(image.data_url.starts_with("data:image/png;base64,"));
        assert_eq!(image.size, 8);

        let text = project.write("notes.txt", b"hello");
        assert!(read_image(&project.root(), &text.to_string_lossy()).is_err());
        let svg = project.write("mark.svg", b"<svg/>");
        assert!(read_image(&project.root(), &svg.to_string_lossy()).is_err());

        let outside = TempProject::new();
        let secret = outside.write("secret.png", &[0x89, b'P', b'N', b'G']);
        assert!(read_image(&project.root(), &secret.to_string_lossy()).is_err());
    }
}
