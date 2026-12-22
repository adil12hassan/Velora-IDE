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
        if rules.ignores(&name, &child_relative) {
            continue;
        }

        state.entries += 1;
        let path = entry.path();
        if file_type.is_dir() {
            let children = scan_directory(&path, &child_relative, depth + 1, rules, state);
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
    nodes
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
    let target = resolve_entry(root, path)?;
    let display = PathBuf::from(path);
    // A symlink is deleted as a link, never followed into whatever it
    // points at - the scan skips links, but a stale tree might offer one.
    let is_link = fs::symlink_metadata(&display)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    let result = if is_link || !target.is_dir() {
        fs::remove_file(&display)
    } else {
        fs::remove_dir_all(&display)
    };
    result.map_err(|error| {
        format!("Velora could not delete it: {error}. A running program may have it open.")
    })?;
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

/// The byte offset of a match in one line, without allocating a copy of
/// the line to look at. The old search lowercased every line of every
/// file even when nothing matched, which was most of its cost after the
/// scan itself.
///
/// An ASCII query can be matched on raw bytes even inside UTF-8 text,
/// because no continuation byte ever looks like ASCII. A query with real
/// Unicode in it keeps the careful lowercasing path.
fn find_in_line(line: &str, query: &str, lowered: &str, case_sensitive: bool) -> Option<usize> {
    if case_sensitive {
        return line.find(query);
    }
    if !query.is_ascii() {
        // Lowercasing can change byte lengths, so the offset found in
        // the lowered line is only trusted when it lands on a character
        // boundary of the original; otherwise the match is skipped
        // rather than reported at a wrong column.
        let haystack = line.to_lowercase();
        let found = haystack.find(lowered)?;
        return line.is_char_boundary(found).then_some(found);
    }
    let (haystack, needle) = (line.as_bytes(), query.as_bytes());
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    let first = needle[0].to_ascii_lowercase();
    haystack
        .iter()
        .enumerate()
        .filter(|(_, byte)| byte.to_ascii_lowercase() == first)
        .map(|(index, _)| index)
        .find(|&index| {
            haystack.len() - index >= needle.len()
                && haystack[index..index + needle.len()].eq_ignore_ascii_case(needle)
        })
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

    let lowered = query.to_lowercase();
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
            let Some(found) = find_in_line(line, query, &lowered, case_sensitive) else {
                continue;
            };
            // Columns are counted in characters, the way the editor counts
            // them, not in bytes.
            let column = line[..found].chars().count() + 1;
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
    fn deleting_removes_trees_but_never_the_project_or_outside() {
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
        let result = search_workspace(&project.root(), "velora", false).expect("search");
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].column, 10);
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
