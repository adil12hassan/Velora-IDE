//! Velora's native core.
//!
//! Everything that touches the disk lives here, in plain Rust with no Tauri
//! types in sight. That separation is deliberate: this module can be unit
//! tested on its own, and the interface layer stays a thin wrapper that
//! cannot accidentally grow filesystem logic of its own.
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
use std::cmp::Ordering;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::{Instant, UNIX_EPOCH};

/// Folders Velora never walks into, whatever the project says.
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
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_SEARCH_FILE_BYTES: u64 = 1024 * 1024;
const MAX_SEARCH_HITS: usize = 500;
const MAX_GIT_ENTRIES: usize = 1_000;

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
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub line: usize,
    pub column: usize,
    pub preview: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    pub files_searched: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitEntry {
    /// Porcelain v1 status code, for example " M" or "??".
    pub status: String,
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub is_repository: bool,
    pub branch: Option<String>,
    pub entries: Vec<GitEntry>,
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

fn canonical_root(path: &str) -> Result<PathBuf, String> {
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
fn resolve_inside(root: &str, path: &str) -> Result<PathBuf, String> {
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

fn display_root(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        path.to_string()
    } else {
        trimmed.to_string()
    }
}

// ---------------------------------------------------------------------------
// Ignore rules
// ---------------------------------------------------------------------------

/// Read the project's root `.gitignore` into simple patterns.
///
/// This covers the patterns projects actually rely on - plain names,
/// folder names with a trailing slash, anchored paths, and `*`/`?`
/// wildcards. Negations (`!keep.log`) and nested `.gitignore` files are
/// not honoured yet; the README says so rather than quietly implying
/// full git behaviour.
fn read_gitignore(root: &Path) -> Vec<String> {
    let path = root.join(".gitignore");
    let Ok(metadata) = fs::metadata(&path) else {
        return Vec::new();
    };
    if metadata.len() > 256 * 1024 {
        return Vec::new();
    }
    let Ok(content) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#') && !line.starts_with('!'))
        .map(|line| {
            line.trim_start_matches('/')
                .trim_end_matches('/')
                .replace('\\', "/")
        })
        .filter(|line| !line.is_empty())
        .collect()
}

fn is_ignored(patterns: &[String], name: &str, relative: &str) -> bool {
    patterns.iter().any(|pattern| {
        if pattern.contains('/') {
            // Anchored to the project root. A matched folder hides its
            // whole subtree, which the scan gets for free by not descending.
            wildcard_match(pattern, relative)
        } else {
            wildcard_match(pattern, name)
        }
    })
}

/// `*` and `?` matching, iteratively, so a hostile pattern cannot make
/// the scan explode.
fn wildcard_match(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let text: Vec<char> = text.chars().collect();
    let mut table = vec![vec![false; text.len() + 1]; pattern.len() + 1];
    table[0][0] = true;
    for i in 1..=pattern.len() {
        if pattern[i - 1] == '*' {
            table[i][0] = table[i - 1][0];
        }
    }
    for i in 1..=pattern.len() {
        for j in 1..=text.len() {
            table[i][j] = if pattern[i - 1] == '*' {
                table[i - 1][j] || table[i][j - 1]
            } else if pattern[i - 1] == '?' || pattern[i - 1] == text[j - 1] {
                table[i - 1][j - 1]
            } else {
                false
            };
        }
    }
    table[pattern.len()][text.len()]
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
    patterns: &[String],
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
        if name == ".DS_Store" || name == "Thumbs.db" || name == "desktop.ini" {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        // Symlinks are skipped outright: they are how scans loop forever
        // and how a project quietly reaches outside itself.
        if file_type.is_symlink() {
            continue;
        }
        let child_relative = if relative.is_empty() {
            name.clone()
        } else {
            format!("{relative}/{name}")
        };
        if file_type.is_dir() && ALWAYS_IGNORED.contains(&name.as_str()) {
            continue;
        }
        if is_ignored(patterns, &name, &child_relative) {
            continue;
        }

        state.entries += 1;
        let path = entry.path();
        if file_type.is_dir() {
            let children = scan_directory(&path, &child_relative, depth + 1, patterns, state);
            nodes.push(FileNode {
                name,
                path: path.to_string_lossy().into_owned(),
                kind: "directory".to_string(),
                children,
            });
        } else if file_type.is_file() {
            state.files += 1;
            nodes.push(FileNode {
                name,
                path: path.to_string_lossy().into_owned(),
                kind: "file".to_string(),
                children: Vec::new(),
            });
        }
    }

    nodes.sort_by(|a, b| match (a.kind.as_str(), b.kind.as_str()) {
        ("directory", "file") => Ordering::Less,
        ("file", "directory") => Ordering::Greater,
        _ => a
            .name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.name.cmp(&b.name)),
    });
    nodes
}

pub fn open_workspace(path: &str) -> Result<Workspace, String> {
    canonical_root(path)?;
    let display = display_root(path);
    let root = PathBuf::from(&display);
    let patterns = read_gitignore(&root);
    let mut state = ScanState::default();
    let tree = scan_directory(&root, "", 0, &patterns, &mut state);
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
// Reading, writing and creating
// ---------------------------------------------------------------------------

fn looks_binary(bytes: &[u8]) -> bool {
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
    let content = String::from_utf8(bytes).map_err(|_| {
        "That file is not valid UTF-8, so Velora cannot edit it safely yet.".to_string()
    })?;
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
    })
}

pub fn write_file(root: &str, path: &str, content: &str) -> Result<SavedFile, String> {
    if content.len() as u64 > MAX_FILE_BYTES {
        return Err(
            "That document grew past Velora's 5 MB editing limit, so it was not written."
                .to_string(),
        );
    }
    let target = resolve_inside(root, path)?;
    if !target.is_file() {
        return Err("That is a folder, not a file.".to_string());
    }
    fs::write(&target, content.as_bytes())
        .map_err(|error| format!("Velora could not save that file: {error}"))?;
    Ok(SavedFile {
        path: path.to_string(),
        size: content.len() as u64,
    })
}

pub fn create_entry(root: &str, relative_path: &str, kind: &str) -> Result<SavedFile, String> {
    if kind != "file" && kind != "directory" {
        return Err("Velora can create a file or a folder, nothing else.".to_string());
    }
    let relative = relative_path.trim();
    if relative.is_empty() {
        return Err("Give it a name first.".to_string());
    }
    if relative.chars().count() > 400 {
        return Err("That path is too long to be sensible.".to_string());
    }

    // Only ordinary path components survive. Roots, drive prefixes, `.`
    // and `..` are refused here, before any path is built from them.
    let mut parts = Vec::new();
    for component in Path::new(relative).components() {
        match component {
            Component::Normal(part) => parts.push(part.to_os_string()),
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
    if target.exists() {
        return Err("Something already exists at that path.".to_string());
    }

    // The nearest existing ancestor must still be inside the project.
    // Checking this before creating anything means a symlinked folder
    // cannot be used to write outside it.
    let mut ancestor = target.parent().map(Path::to_path_buf);
    while let Some(candidate) = ancestor.clone() {
        if candidate.exists() {
            break;
        }
        ancestor = candidate.parent().map(Path::to_path_buf);
    }
    if let Some(ancestor) = ancestor {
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

// ---------------------------------------------------------------------------
// Searching a project
// ---------------------------------------------------------------------------

fn collect_files(nodes: &[FileNode], out: &mut Vec<String>) {
    for node in nodes {
        if node.kind == "file" {
            out.push(node.path.clone());
        } else {
            collect_files(&node.children, out);
        }
    }
}

/// A readable window around a match, rather than the first 240 characters
/// of a very long line that may not contain the match at all.
fn preview_around(line: &str, match_column: usize) -> String {
    let trimmed = line.trim();
    let characters: Vec<char> = trimmed.chars().collect();
    if characters.len() <= 200 {
        return trimmed.to_string();
    }
    let leading = line.len() - line.trim_start().len();
    let centre = match_column.saturating_sub(leading).min(characters.len());
    let start = centre.saturating_sub(60);
    let end = (start + 200).min(characters.len());
    let mut preview: String = characters[start..end].iter().collect();
    if start > 0 {
        preview = format!("…{preview}");
    }
    if end < characters.len() {
        preview.push('…');
    }
    preview
}

pub fn search_workspace(
    root: &str,
    query: &str,
    case_sensitive: bool,
) -> Result<SearchResult, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Type something to search for.".to_string());
    }
    if query.chars().count() > 200 {
        return Err("That search is too long. Two hundred characters is plenty.".to_string());
    }
    let started = Instant::now();
    let workspace = open_workspace(root)?;
    let mut files = Vec::new();
    collect_files(&workspace.tree, &mut files);

    let needle = if case_sensitive {
        query.to_string()
    } else {
        query.to_lowercase()
    };
    let mut hits = Vec::new();
    let mut files_searched = 0_usize;
    let mut truncated = false;

    'files: for path in &files {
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

        for (index, line) in content.lines().enumerate() {
            let haystack = if case_sensitive {
                line.to_string()
            } else {
                line.to_lowercase()
            };
            let Some(found) = haystack.find(&needle) else {
                continue;
            };
            // Columns are counted in characters, the way the editor counts
            // them, not in bytes.
            let column = haystack[..found].chars().count() + 1;
            hits.push(SearchHit {
                path: path.clone(),
                line: index + 1,
                column,
                preview: preview_around(line, column),
            });
            if hits.len() >= MAX_SEARCH_HITS {
                truncated = true;
                break 'files;
            }
        }
    }

    Ok(SearchResult {
        hits,
        files_searched,
        truncated,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

// ---------------------------------------------------------------------------
// Git, read-only
// ---------------------------------------------------------------------------

fn run_git(root: &Path, args: &[&str]) -> Option<String> {
    let mut command = Command::new("git");
    command.arg("-C").arg(root).args(args);
    // Without this, every git call flashes a console window on Windows.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Ask the system git where things stand. Velora only ever reads: there is
/// no code path here that stages, commits, or changes a branch.
pub fn git_status(root: &str) -> Result<GitStatus, String> {
    let root = canonical_root(root)?;
    let inside = run_git(&root, &["rev-parse", "--is-inside-work-tree"]);
    if inside.as_deref().map(str::trim) != Some("true") {
        return Ok(GitStatus {
            is_repository: false,
            branch: None,
            entries: Vec::new(),
        });
    }

    // symbolic-ref still answers on a brand-new repository with no commits,
    // where rev-parse would not.
    let branch = run_git(&root, &["symbolic-ref", "--short", "HEAD"])
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            run_git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty() && value != "HEAD")
        });

    let porcelain = run_git(
        &root,
        &["status", "--porcelain=v1", "--untracked-files=normal"],
    )
    .unwrap_or_default();

    let mut entries = Vec::new();
    for line in porcelain.lines() {
        if entries.len() >= MAX_GIT_ENTRIES {
            break;
        }
        // "XY path" - two status characters, a space, then the path. The
        // leading space in " M src/App.tsx" is meaningful, which is why
        // run_git returns its output untrimmed.
        if line.len() < 4 || !line.is_char_boundary(2) || !line.is_char_boundary(3) {
            continue;
        }
        let status = line[..2].to_string();
        let path = line[3..].trim().trim_matches('"').to_string();
        if path.is_empty() {
            continue;
        }
        entries.push(GitEntry { status, path });
    }

    Ok(GitStatus {
        is_repository: true,
        branch,
        entries,
    })
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    /// A throwaway project on disk, so the tests exercise real filesystem
    /// behaviour rather than a pretend one.
    struct TempProject(PathBuf);

    impl TempProject {
        fn new() -> Self {
            let id = COUNTER.fetch_add(1, AtomicOrdering::SeqCst);
            let root =
                std::env::temp_dir().join(format!("velora-core-test-{}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).expect("temp project");
            Self(root)
        }

        fn write(&self, relative: &str, content: &[u8]) -> PathBuf {
            let path = self.0.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("parent");
            }
            fs::write(&path, content).expect("write fixture");
            path
        }

        fn root(&self) -> String {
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
    fn a_scan_skips_dependency_folders_and_gitignored_files() {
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

        assert_eq!(names, vec!["src", ".gitignore", "README.md"]);
        assert_eq!(workspace.file_count, 3);
        assert!(!workspace.truncated);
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

        let saved = write_file(&project.root(), &path, "changed\n").expect("write");
        assert_eq!(saved.size, 8);
        assert_eq!(fs::read_to_string(&path).expect("on disk"), "changed\n");
    }

    #[test]
    fn paths_outside_the_project_are_refused() {
        let project = TempProject::new();
        let outside = TempProject::new();
        let secret = outside.write("secret.txt", b"private");
        let secret = secret.to_string_lossy().into_owned();

        assert!(read_file(&project.root(), &secret).is_err());
        assert!(write_file(&project.root(), &secret, "overwritten").is_err());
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

        let result = search_workspace(&project.root(), "velora", false).expect("search");
        assert_eq!(result.hits.len(), 2);
        assert_eq!(result.files_searched, 2);
        assert_eq!(result.hits[0].line, 1);
        assert_eq!(result.hits[0].column, 7);

        let sensitive = search_workspace(&project.root(), "Velora", true).expect("search");
        assert_eq!(sensitive.hits.len(), 1);
        assert!(search_workspace(&project.root(), "   ", false).is_err());
    }

    #[test]
    fn a_plain_folder_is_reported_as_not_a_repository() {
        let project = TempProject::new();
        project.write("a.txt", b"a");
        let status = git_status(&project.root()).expect("git status");
        assert!(!status.is_repository);
        assert!(status.entries.is_empty());
    }
}
