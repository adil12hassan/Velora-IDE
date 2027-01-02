//! Git, through the system git and nothing else.
//!
//! Velora does not embed a git implementation. It runs the `git` the
//! person already has - the same one their terminal, credentials and
//! config belong to - with explicit arguments, never through a shell.
//! That choice is what makes the output honest: when something fails,
//! the interface shows git's own words, not a paraphrase that might be
//! wrong about why.
//!
//! The rules every command here keeps:
//!
//! - The repository top level is resolved first and everything runs
//!   there, so a project opened at a subfolder still gets paths git
//!   itself would print.
//! - Pathspecs are validated (nothing absolute, no `..`, no leading
//!   dash) and then wrapped in `:(literal)`, because a file genuinely
//!   called `a[b].txt` should not turn into a glob.
//! - `GIT_TERMINAL_PROMPT=0`, so a pull that needs credentials fails
//!   with an explanation instead of hanging on a prompt nobody can see.
//!   A timeout and a bounded read back that up.
//! - No console window flashes on Windows.

use crate::core::{MAX_FILE_BYTES, canonical_root, hide_console, looks_binary};
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_GIT_ENTRIES: usize = 1_000;
/// Returned output is for a person to read in a toast or a panel, so it
/// is cut well before it stops being readable.
const MAX_OUTPUT_CHARS: usize = 8_000;
/// What the reader threads will keep from one stream. A diff of a 5 MB
/// file fits comfortably; a runaway hook printing forever does not grow
/// Velora's memory, it just gets drained and discarded.
const MAX_STREAM_BYTES: usize = 16 * 1024 * 1024;
const LOCAL_TIMEOUT: Duration = Duration::from_secs(30);
const NETWORK_TIMEOUT: Duration = Duration::from_secs(180);

// ---------------------------------------------------------------------------
// Shapes sent to the interface
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitEntry {
    /// Porcelain v1 status code, for example " M" or "??".
    pub status: String,
    /// The index half of that code: what is staged.
    pub index_status: String,
    /// The worktree half: what is not.
    pub worktree_status: String,
    /// Repository-relative, with forward slashes - git's own spelling.
    pub path: String,
    /// For a rename or copy, where the file came from.
    pub original_path: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitRemote {
    pub name: String,
    pub url: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub date: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub is_repository: bool,
    pub branch: Option<String>,
    pub branches: Vec<String>,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub entries: Vec<GitEntry>,
    /// "merge", "rebase", "cherry-pick", or None when nothing is paused.
    pub operation: Option<String>,
    pub remotes: Vec<GitRemote>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GitOutput {
    /// Git's real stdout and stderr, trimmed and bounded. Often empty,
    /// because git is quiet when staging works.
    pub output: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitIdentity {
    pub name: Option<String>,
    pub email: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiff {
    pub path: String,
    pub original: String,
    pub modified: String,
    /// The lowercased extension, as a hint; the interface knows the
    /// full language table and makes the final call.
    pub language: String,
}

// ---------------------------------------------------------------------------
// Running git
// ---------------------------------------------------------------------------

struct GitRun {
    success: bool,
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

impl GitRun {
    fn stdout_text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }

    /// Everything git said, in the order a person would want to read it.
    fn combined(&self) -> String {
        let stdout = self.stdout_text();
        let stderr = String::from_utf8_lossy(&self.stderr);
        let mut parts: Vec<&str> = Vec::new();
        if !stdout.trim().is_empty() {
            parts.push(stdout.trim());
        }
        if !stderr.trim().is_empty() {
            parts.push(stderr.trim());
        }
        bounded(&parts.join("\n"))
    }
}

fn bounded(text: &str) -> String {
    if text.chars().count() <= MAX_OUTPUT_CHARS {
        return text.to_string();
    }
    let cut: String = text.chars().take(MAX_OUTPUT_CHARS).collect();
    format!("{cut}\n… (Velora truncated the rest of git's output)")
}

fn drain(mut stream: impl Read) -> Vec<u8> {
    let mut kept = Vec::new();
    let mut buffer = [0_u8; 16_384];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(read) => {
                if kept.len() < MAX_STREAM_BYTES {
                    let take = read.min(MAX_STREAM_BYTES - kept.len());
                    kept.extend_from_slice(&buffer[..take]);
                }
                // Past the cap the bytes are read and dropped, so the
                // child never blocks on a full pipe.
            }
        }
    }
    kept
}

fn run_git(dir: &Path, args: &[&str], timeout: Duration) -> Result<GitRun, String> {
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(dir)
        // Paths with accents in them should come back as themselves,
        // not as C-style escapes the interface would have to undo.
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        // A merge that wants an editor for its message gets the default
        // message instead of hanging on a window nobody opened. `true`
        // is available here even on Windows, because Git for Windows
        // runs editors through its own sh.
        .env("GIT_EDITOR", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut command);

    let mut child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "Git isn't installed, or it isn't on the PATH Velora inherited. Install Git and reopen Velora."
                .to_string()
        } else {
            format!("Velora could not start git: {error}")
        }
    })?;
    // Both streams drain on their own threads; reading one to the end
    // first is the classic way to deadlock on a chatty hook.
    let stdout_thread = child
        .stdout
        .take()
        .map(|s| std::thread::spawn(move || drain(s)));
    let stderr_thread = child
        .stderr
        .take()
        .map(|s| std::thread::spawn(move || drain(s)));

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "Git didn't finish within {} seconds, so Velora stopped it rather than leave you waiting on nothing. The network or a hook is the usual reason.",
                    timeout.as_secs()
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(error) => return Err(format!("Velora lost track of git: {error}")),
        }
    };
    Ok(GitRun {
        success: status.success(),
        code: status.code(),
        stdout: stdout_thread
            .and_then(|t| t.join().ok())
            .unwrap_or_default(),
        stderr: stderr_thread
            .and_then(|t| t.join().ok())
            .unwrap_or_default(),
    })
}

/// Run git and treat a non-zero exit as the error it is, carrying git's
/// own words. `hint` is Velora's addition, used only where git's message
/// doesn't say what to do next.
fn git_ok(dir: &Path, args: &[&str], timeout: Duration) -> Result<GitRun, String> {
    let run = run_git(dir, args, timeout)?;
    if run.success {
        return Ok(run);
    }
    let said = run.combined();
    if said.is_empty() {
        Err(match run.code {
            Some(code) => format!("Git failed with exit code {code} and didn't say why."),
            None => "Git was stopped before it could finish.".to_string(),
        })
    } else {
        Err(said)
    }
}

fn git_text(dir: &Path, args: &[&str]) -> Option<String> {
    let run = run_git(dir, args, LOCAL_TIMEOUT).ok()?;
    run.success.then(|| run.stdout_text())
}

fn output_of(run: GitRun) -> GitOutput {
    GitOutput {
        output: run.combined(),
    }
}

// ---------------------------------------------------------------------------
// Finding the repository, and checking pathspecs
// ---------------------------------------------------------------------------

/// The repository top level for a project folder, or `None` when the
/// folder isn't in a work tree (or git isn't installed at all, which
/// status treats the same way rather than erroring on every refresh).
fn repository_root(root: &str) -> Result<Option<PathBuf>, String> {
    let root = canonical_root(root)?;
    let Some(inside) = git_text(&root, &["rev-parse", "--is-inside-work-tree"]) else {
        return Ok(None);
    };
    if inside.trim() != "true" {
        return Ok(None);
    }
    Ok(git_text(&root, &["rev-parse", "--show-toplevel"])
        .map(|value| PathBuf::from(value.trim()))
        .filter(|path| path.is_dir()))
}

fn require_repository(root: &str) -> Result<PathBuf, String> {
    repository_root(root)?.ok_or_else(|| {
        // Distinguish "no git" from "no repository" here, where the
        // person just clicked something and deserves the real reason.
        if crate::core::find_on_path("git").is_none() {
            "Git isn't installed, or it isn't on the PATH Velora inherited. Install Git and reopen Velora."
                .to_string()
        } else {
            "This project isn't a git repository yet. Initialise one first.".to_string()
        }
    })
}

/// A pathspec the interface sent, checked before git ever sees it, then
/// wrapped so git reads it as a literal path and never as a pattern.
fn literal_pathspec(path: &str) -> Result<String, String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("No file was given.".to_string());
    }
    if path.len() > 1_000 || path.contains(['\n', '\r', '\0']) {
        return Err("That path isn't one git could have printed.".to_string());
    }
    if path.starts_with('-') {
        return Err("That path starts with a dash, so git would read it as an option.".to_string());
    }
    if path.starts_with(['/', '\\'])
        || (path.len() > 2
            && path.as_bytes()[1] == b':'
            && path.as_bytes()[0].is_ascii_alphabetic())
    {
        return Err("Git paths stay relative to the repository.".to_string());
    }
    if Path::new(path).components().any(|c| {
        matches!(
            c,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(
            "That path leads outside the repository, so Velora will not pass it to git."
                .to_string(),
        );
    }
    Ok(format!(":(literal){path}"))
}

fn literal_pathspecs(paths: &[String]) -> Result<Vec<String>, String> {
    if paths.is_empty() {
        return Err("Choose at least one file first.".to_string());
    }
    if paths.len() > MAX_GIT_ENTRIES {
        return Err(
            "That is more files than Velora will hand git in one go. Use “all” instead."
                .to_string(),
        );
    }
    paths.iter().map(|path| literal_pathspec(path)).collect()
}

fn has_head(repo: &Path) -> bool {
    git_text(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_some()
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

fn parse_porcelain_z(raw: &str) -> Vec<GitEntry> {
    // Porcelain v1 with -z: NUL-separated records, paths never quoted,
    // and a rename or copy is "XY new\0old\0" - the reverse of the
    // arrow form, which is exactly the kind of detail -z exists to make
    // unambiguous. Spaces and accents in names need no special casing.
    let mut fields = raw.split('\0').filter(|field| !field.is_empty());
    let mut entries = Vec::new();
    while let Some(field) = fields.next() {
        if entries.len() >= MAX_GIT_ENTRIES {
            break;
        }
        if field.len() < 4 || !field.is_char_boundary(2) || !field.is_char_boundary(3) {
            continue;
        }
        let status = &field[..2];
        let path = field[3..].to_string();
        let renamed = status.contains(['R', 'C']);
        let original_path = if renamed {
            fields.next().map(str::to_string)
        } else {
            None
        };
        if path.is_empty() {
            continue;
        }
        entries.push(GitEntry {
            status: status.to_string(),
            index_status: status[0..1].to_string(),
            worktree_status: status[1..2].to_string(),
            path,
            original_path,
        });
    }
    entries
}

fn status_entries(repo: &Path) -> Vec<GitEntry> {
    git_text(
        repo,
        &["status", "--porcelain=v1", "-z", "--untracked-files=normal"],
    )
    .map(|raw| parse_porcelain_z(&raw))
    .unwrap_or_default()
}

fn upstream_of(repo: &Path) -> Option<String> {
    git_text(
        repo,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .map(|value| value.trim().to_string())
    .filter(|value| !value.is_empty())
}

fn git_dir(repo: &Path) -> Option<PathBuf> {
    git_text(repo, &["rev-parse", "--git-dir"]).map(|value| {
        let path = PathBuf::from(value.trim());
        if path.is_absolute() {
            path
        } else {
            repo.join(path)
        }
    })
}

/// A paused merge/rebase/cherry-pick, read from git's own state files.
fn operation_of(repo: &Path) -> Option<String> {
    let dir = git_dir(repo)?;
    if dir.join("rebase-merge").exists() || dir.join("rebase-apply").exists() {
        Some("rebase".to_string())
    } else if dir.join("MERGE_HEAD").exists() {
        Some("merge".to_string())
    } else if dir.join("CHERRY_PICK_HEAD").exists() {
        Some("cherry-pick".to_string())
    } else {
        None
    }
}

fn remotes_of(repo: &Path) -> Vec<GitRemote> {
    let names = git_text(repo, &["remote"]).unwrap_or_default();
    names
        .lines()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .take(50)
        .map(|name| GitRemote {
            name: name.to_string(),
            url: git_text(repo, &["remote", "get-url", name])
                .map(|v| v.trim().to_string())
                .unwrap_or_default(),
        })
        .collect()
}

pub fn git_status(root: &str) -> Result<GitStatus, String> {
    let Some(repo) = repository_root(root)? else {
        return Ok(GitStatus {
            is_repository: false,
            branch: None,
            branches: Vec::new(),
            upstream: None,
            ahead: 0,
            behind: 0,
            entries: Vec::new(),
            operation: None,
            remotes: Vec::new(),
        });
    };

    // symbolic-ref still answers on a brand-new repository with no
    // commits, where rev-parse would not.
    let branch = git_text(&repo, &["symbolic-ref", "--short", "HEAD"])
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            git_text(&repo, &["rev-parse", "--abbrev-ref", "HEAD"])
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty() && value != "HEAD")
        });

    let branches = git_text(&repo, &["branch", "--format=%(refname:short)"])
        .map(|raw| {
            raw.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_string)
                .take(500)
                .collect()
        })
        .unwrap_or_default();

    let upstream = upstream_of(&repo);
    let (ahead, behind) = if upstream.is_some() {
        git_text(
            &repo,
            &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
        )
        .and_then(|raw| {
            let mut parts = raw.split_whitespace();
            let ahead = parts.next()?.parse().ok()?;
            let behind = parts.next()?.parse().ok()?;
            Some((ahead, behind))
        })
        .unwrap_or((0, 0))
    } else {
        (0, 0)
    };

    Ok(GitStatus {
        is_repository: true,
        branch,
        branches,
        upstream,
        ahead,
        behind,
        entries: status_entries(&repo),
        operation: operation_of(&repo),
        remotes: remotes_of(&repo),
    })
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

pub fn git_init(root: &str) -> Result<GitOutput, String> {
    let root = canonical_root(root)?;
    // Plain `git init`, so the person's init.defaultBranch and template
    // settings are honoured rather than overridden.
    Ok(output_of(git_ok(&root, &["init"], LOCAL_TIMEOUT)?))
}

pub fn git_stage(root: &str, paths: &[String], all: bool) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    if all {
        return Ok(output_of(git_ok(&repo, &["add", "--all"], LOCAL_TIMEOUT)?));
    }
    let specs = literal_pathspecs(paths)?;
    let mut args: Vec<&str> = vec!["add", "--"];
    args.extend(specs.iter().map(String::as_str));
    Ok(output_of(git_ok(&repo, &args, LOCAL_TIMEOUT)?))
}

pub fn git_unstage(root: &str, paths: &[String], all: bool) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let specs = if all {
        vec![".".to_string()]
    } else {
        literal_pathspecs(paths)?
    };
    // Before the first commit there is no HEAD for `restore --staged`
    // to restore from, and git says so with a fatal error. Removing the
    // paths from the index is what unstaging means there.
    if !has_head(&repo) && all {
        // `rm --cached .` on an empty index is a fatal pathspec error,
        // where the honest answer is simply that nothing was staged.
        let staged = run_git(&repo, &["diff", "--cached", "--quiet"], LOCAL_TIMEOUT)?;
        if staged.success {
            return Ok(GitOutput {
                output: String::new(),
            });
        }
    }
    let mut args: Vec<&str> = if has_head(&repo) {
        vec!["restore", "--staged", "--"]
    } else {
        vec!["rm", "--cached", "-r", "-q", "--"]
    };
    args.extend(specs.iter().map(String::as_str));
    Ok(output_of(git_ok(&repo, &args, LOCAL_TIMEOUT)?))
}

/// Throw away one file's changes, the way the button promises.
///
/// Untracked means the file itself goes, because git holds no other
/// copy. Tracked means both halves - staged and unstaged - go back to
/// HEAD, with a rename's original path included, since restoring only
/// the new name would leave the old one staged as deleted.
pub fn git_discard(root: &str, path: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    literal_pathspec(path)?; // validation, before anything is looked up
    let entry = status_entries(&repo)
        .into_iter()
        .find(|entry| entry.path == path)
        .ok_or_else(|| {
            "Git sees no changes to that file, so there is nothing to discard. Refresh the panel."
                .to_string()
        })?;

    if entry.status == "??" {
        let target = repo.join(path.trim_end_matches('/'));
        // Canonicalise and prove it is inside, exactly like every other
        // delete: a symlinked folder in an untracked tree must not turn
        // discard into deleting somebody else's files.
        let resolved =
            fs::canonicalize(&target).map_err(|_| "That file is already gone.".to_string())?;
        let repo_canonical = fs::canonicalize(&repo).unwrap_or_else(|_| repo.clone());
        if resolved == repo_canonical || !resolved.starts_with(&repo_canonical) {
            return Err(
                "That path leads outside the repository, so Velora will not delete it.".to_string(),
            );
        }
        let result = if resolved.is_dir() {
            fs::remove_dir_all(&target)
        } else {
            fs::remove_file(&target)
        };
        result.map_err(|error| format!("Velora could not delete it: {error}"))?;
        return Ok(GitOutput {
            output: String::new(),
        });
    }

    let mut specs = vec![literal_pathspec(&entry.path)?];
    if let Some(original) = &entry.original_path {
        specs.push(literal_pathspec(original)?);
    }
    if !has_head(&repo) {
        // Nothing committed yet, so a staged file's only copy is the
        // worktree one. Discarding removes both.
        let mut args: Vec<&str> = vec!["rm", "--cached", "-r", "-q", "-f", "--"];
        args.extend(specs.iter().map(String::as_str));
        let run = git_ok(&repo, &args, LOCAL_TIMEOUT)?;
        let target = repo.join(entry.path.trim_end_matches('/'));
        if target.is_dir() {
            let _ = fs::remove_dir_all(&target);
        } else {
            let _ = fs::remove_file(&target);
        }
        return Ok(output_of(run));
    }
    let mut args: Vec<&str> = vec!["restore", "--staged", "--worktree", "--"];
    args.extend(specs.iter().map(String::as_str));
    Ok(output_of(git_ok(&repo, &args, LOCAL_TIMEOUT)?))
}

pub fn git_commit(root: &str, message: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let message = message.trim();
    if message.is_empty() {
        return Err("Write a commit message first.".to_string());
    }
    if message.chars().count() > 5_000 {
        return Err("That commit message is longer than Velora will pass along.".to_string());
    }
    // --quiet exits 1 when something is staged, 0 when nothing is, and
    // it works before the first commit too.
    let staged = run_git(&repo, &["diff", "--cached", "--quiet"], LOCAL_TIMEOUT)?;
    if staged.success {
        return Err(
            "Nothing is staged, so there is nothing to commit. Stage a file first.".to_string(),
        );
    }
    Ok(output_of(git_ok(
        &repo,
        &["commit", "-m", message],
        LOCAL_TIMEOUT,
    )?))
}

fn validate_branch_name(repo: &Path, name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Give the branch a name first.".to_string());
    }
    if name.len() > 200 || name.starts_with('-') || name.contains(['\n', '\r', '\0', ' ']) {
        return Err(format!("“{name}” isn't a branch name git will accept."));
    }
    // Git is the authority on its own ref rules; reimplementing them
    // here would only drift.
    let reference = format!("refs/heads/{name}");
    let check = run_git(repo, &["check-ref-format", &reference], LOCAL_TIMEOUT)?;
    if !check.success {
        return Err(format!(
            "“{name}” isn't a branch name git will accept. Avoid .., ~, ^, :, ?, *, [ and trailing dots or slashes."
        ));
    }
    Ok(name.to_string())
}

pub fn git_branch_switch(root: &str, name: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let name = validate_branch_name(&repo, name)?;
    Ok(output_of(git_ok(&repo, &["switch", &name], LOCAL_TIMEOUT)?))
}

pub fn git_branch_create(root: &str, name: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let name = validate_branch_name(&repo, name)?;
    Ok(output_of(git_ok(
        &repo,
        &["switch", "-c", &name],
        LOCAL_TIMEOUT,
    )?))
}

/// Add the sentence git doesn't: a credential failure in a window with
/// no terminal prompt needs to say where credentials are supposed to
/// come from.
fn explain_credentials(error: String) -> String {
    let lowered = error.to_lowercase();
    let credential_shaped = [
        "authentication failed",
        "could not read username",
        "terminal prompts disabled",
        "permission denied (publickey",
        "invalid username or password",
    ]
    .iter()
    .any(|needle| lowered.contains(needle));
    if credential_shaped {
        format!(
            "{error}\n\nVelora never asks for git credentials itself. Sign in once from the terminal - Git Credential Manager on Windows, or an SSH key - and this will work from then on."
        )
    } else {
        error
    }
}

pub fn git_pull(root: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    if upstream_of(&repo).is_none() {
        return Err(
            "This branch has no upstream yet, so there is nothing to pull from. Push it first, and Velora will set the upstream while it does."
                .to_string(),
        );
    }
    // Plain pull: merge, rebase or fast-forward only is the person's
    // pull.rebase setting to decide, not Velora's.
    git_ok(&repo, &["pull"], NETWORK_TIMEOUT)
        .map(output_of)
        .map_err(explain_credentials)
}

pub fn git_push(root: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    if upstream_of(&repo).is_some() {
        return git_ok(&repo, &["push"], NETWORK_TIMEOUT)
            .map(output_of)
            .map_err(explain_credentials);
    }
    let remotes = git_text(&repo, &["remote"]).unwrap_or_default();
    if !remotes.lines().any(|line| line.trim() == "origin") {
        return Err(
            "This repository has no remote called “origin”, so there is nowhere to push. Add one from the terminal with git remote add origin <url>."
                .to_string(),
        );
    }
    git_ok(&repo, &["push", "-u", "origin", "HEAD"], NETWORK_TIMEOUT)
        .map(output_of)
        .map_err(explain_credentials)
}

// ---------------------------------------------------------------------------
// The rest of the everyday actions
// ---------------------------------------------------------------------------

pub fn git_fetch(root: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    if remotes_of(&repo).is_empty() {
        return Err("This repository has no remotes, so there is nothing to fetch.".to_string());
    }
    git_ok(&repo, &["fetch", "--all", "--prune"], NETWORK_TIMEOUT)
        .map(output_of)
        .map_err(explain_credentials)
}

/// Force-push, but only with a lease: if the remote moved since the
/// last fetch, git refuses instead of overwriting somebody else's work.
/// The interface confirms first; this is never the plain Push button.
pub fn git_push_force(root: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    if upstream_of(&repo).is_none() {
        return Err(
            "This branch has no upstream, so there is nothing to force-push over. Use Push first."
                .to_string(),
        );
    }
    git_ok(&repo, &["push", "--force-with-lease"], NETWORK_TIMEOUT)
        .map(output_of)
        .map_err(explain_credentials)
}

pub fn git_branch_delete(root: &str, name: &str, force: bool) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let name = validate_branch_name(&repo, name)?;
    let current =
        git_text(&repo, &["symbolic-ref", "--short", "HEAD"]).map(|v| v.trim().to_string());
    if current.as_deref() == Some(name.as_str()) {
        return Err("That is the branch you are on. Switch away before deleting it.".to_string());
    }
    let flag = if force { "-D" } else { "-d" };
    Ok(output_of(git_ok(
        &repo,
        &["branch", flag, "--", &name],
        LOCAL_TIMEOUT,
    )?))
}

fn integrate(root: &str, branch: &str, verb: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let branch = validate_branch_name(&repo, branch)?;
    if operation_of(&repo).is_some() {
        return Err(
            "Another git operation is already paused. Continue or abort it first.".to_string(),
        );
    }
    match git_ok(&repo, &[verb, "--", &branch], LOCAL_TIMEOUT) {
        Ok(run) => Ok(output_of(run)),
        Err(error) => {
            // A conflict is not a failure to hide: the operation stays
            // paused, the conflicted files are in status, and the panel
            // offers continue/abort. Say exactly that.
            if operation_of(&repo).is_some() {
                Err(format!(
                    "{error}\n\nThe {verb} is paused on conflicts. Open each conflicted file, fix it, stage it, then choose Continue - or Abort to go back to how things were."
                ))
            } else {
                Err(error)
            }
        }
    }
}

pub fn git_merge(root: &str, branch: &str) -> Result<GitOutput, String> {
    integrate(root, branch, "merge")
}

pub fn git_rebase(root: &str, branch: &str) -> Result<GitOutput, String> {
    integrate(root, branch, "rebase")
}

pub fn git_operation(root: &str, action: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let operation = operation_of(&repo).ok_or_else(|| {
        "Nothing is paused right now - no merge, rebase or cherry-pick to continue or abort."
            .to_string()
    })?;
    let flag = match action {
        "continue" => "--continue",
        "abort" => "--abort",
        _ => return Err("Velora only offers continue or abort here.".to_string()),
    };
    if action == "continue" {
        let conflicts = status_entries(&repo).iter().any(|e| {
            e.index_status == "U"
                || e.worktree_status == "U"
                || e.status == "AA"
                || e.status == "DD"
        });
        if conflicts {
            return Err(
                "Some files are still conflicted. Fix and stage each one, then continue."
                    .to_string(),
            );
        }
    }
    match git_ok(&repo, &[&operation, flag], LOCAL_TIMEOUT) {
        Ok(run) => Ok(output_of(run)),
        Err(error) if operation_of(&repo).is_some() && action == "continue" => Err(format!(
            "{error}\n\nStill paused - more conflicts may have appeared. Fix, stage, and continue again, or abort."
        )),
        Err(error) => Err(error),
    }
}

pub fn git_stash(root: &str, action: &str, message: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    match action {
        "push" => {
            let message = message.trim();
            if message.is_empty() {
                Ok(output_of(git_ok(
                    &repo,
                    &["stash", "push", "--include-untracked"],
                    LOCAL_TIMEOUT,
                )?))
            } else if message.chars().count() > 500 {
                Err("That stash message is longer than Velora will pass along.".to_string())
            } else {
                Ok(output_of(git_ok(
                    &repo,
                    &["stash", "push", "--include-untracked", "-m", message],
                    LOCAL_TIMEOUT,
                )?))
            }
        }
        "pop" => Ok(output_of(git_ok(&repo, &["stash", "pop"], LOCAL_TIMEOUT)?)),
        "list" => Ok(output_of(git_ok(&repo, &["stash", "list"], LOCAL_TIMEOUT)?)),
        _ => Err("Velora offers stash, pop and list.".to_string()),
    }
}

pub fn git_log(root: &str, limit: u32) -> Result<Vec<GitCommitInfo>, String> {
    let repo = require_repository(root)?;
    if !has_head(&repo) {
        return Ok(Vec::new());
    }
    let limit = limit.clamp(1, 200).to_string();
    let raw = git_text(
        &repo,
        &[
            "log",
            &format!("--max-count={limit}"),
            "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad",
            "--date=short",
        ],
    )
    .unwrap_or_default();
    Ok(raw
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\u{1f}');
            Some(GitCommitInfo {
                hash: parts.next()?.to_string(),
                short_hash: parts.next()?.to_string(),
                subject: parts.next()?.to_string(),
                author: parts.next()?.to_string(),
                date: parts.next()?.to_string(),
            })
        })
        .collect())
}

fn validate_remote_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty()
        || name.len() > 100
        || name.starts_with('-')
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(format!(
            "“{name}” isn't a remote name Velora will pass to git."
        ));
    }
    Ok(name.to_string())
}

pub fn git_remote_add(root: &str, name: &str, url: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let name = validate_remote_name(name)?;
    let url = url.trim();
    if url.is_empty()
        || url.len() > 2_000
        || url.starts_with('-')
        || url.contains(['\n', '\r', '\0', ' '])
    {
        return Err("That doesn't look like a remote URL.".to_string());
    }
    Ok(output_of(git_ok(
        &repo,
        &["remote", "add", &name, url],
        LOCAL_TIMEOUT,
    )?))
}

pub fn git_remote_remove(root: &str, name: &str) -> Result<GitOutput, String> {
    let repo = require_repository(root)?;
    let name = validate_remote_name(name)?;
    Ok(output_of(git_ok(
        &repo,
        &["remote", "remove", &name],
        LOCAL_TIMEOUT,
    )?))
}

/// The github.com address for this repository, or for one file in it,
/// derived from the origin remote. None when origin isn't GitHub -
/// Velora links only where it is sure.
pub fn git_github_url(root: &str, path: Option<&str>) -> Result<Option<String>, String> {
    let repo = require_repository(root)?;
    let Some(origin) = remotes_of(&repo).into_iter().find(|r| r.name == "origin") else {
        return Ok(None);
    };
    let Some(base) = github_base(&origin.url) else {
        return Ok(None);
    };
    match path {
        None => Ok(Some(base)),
        Some(path) => {
            literal_pathspec(path)?;
            let branch = git_text(&repo, &["symbolic-ref", "--short", "HEAD"])
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "HEAD".to_string());
            Ok(Some(format!(
                "{base}/blob/{branch}/{}",
                path.trim().trim_start_matches('/')
            )))
        }
    }
}

fn github_base(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/').trim_end_matches(".git");
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("http://github.com/"))
        .or_else(|| url.strip_prefix("git@github.com:"))
        .or_else(|| url.strip_prefix("ssh://git@github.com/"))?;
    let mut parts = rest.split('/');
    let owner = parts.next()?;
    let name = parts.next()?;
    if owner.is_empty() || name.is_empty() || parts.next().is_some() {
        return None;
    }
    Some(format!("https://github.com/{owner}/{name}"))
}

// ---------------------------------------------------------------------------
// Diffs
// ---------------------------------------------------------------------------

fn blob_text(repo: &Path, revision: &str, path: &str) -> Result<Option<String>, String> {
    let spec = format!("{revision}:{path}");
    let run = run_git(repo, &["cat-file", "-p", &spec], LOCAL_TIMEOUT)?;
    if !run.success {
        // Absent from HEAD, absent from the index, or no HEAD at all:
        // for a diff they all mean the same empty side.
        return Ok(None);
    }
    text_side(&run.stdout).map(Some)
}

fn text_side(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(
            "That file is past Velora's 5 MB text limit, so it won't open it as a diff."
                .to_string(),
        );
    }
    if looks_binary(bytes) {
        return Err(
            "That is a binary file. Git knows it changed, but there is no text diff to show."
                .to_string(),
        );
    }
    String::from_utf8(bytes.to_vec())
        .map_err(|_| "That file is not valid UTF-8, so Velora cannot diff it as text.".to_string())
}

/// The two sides of one file's diff.
///
/// Staged compares HEAD with the index; unstaged compares the index
/// with the worktree, which is what makes a file changed again after
/// staging show only the newer changes. An untracked file diffs against
/// nothing, a deleted one diffs to nothing, and a rename reads its
/// original side from the name it used to have.
pub fn git_diff(root: &str, path: &str, staged: bool) -> Result<GitDiff, String> {
    let repo = require_repository(root)?;
    literal_pathspec(path)?;
    let path = path.trim();
    if path.ends_with('/') {
        return Err("That is a folder. Open it and pick a file to diff.".to_string());
    }
    let entry = status_entries(&repo)
        .into_iter()
        .find(|entry| entry.path == path);
    let head_path = entry
        .as_ref()
        .and_then(|entry| entry.original_path.as_deref())
        .unwrap_or(path);

    let (original, modified) = if staged {
        (
            blob_text(&repo, "HEAD", head_path)?.unwrap_or_default(),
            blob_text(&repo, "", path)?.unwrap_or_default(),
        )
    } else {
        let original = blob_text(&repo, "", path)?.unwrap_or_default();
        let target = repo.join(path);
        let modified = match fs::metadata(&target) {
            Ok(metadata) if metadata.is_dir() => {
                return Err("That is a folder. Open it and pick a file to diff.".to_string());
            }
            Ok(metadata) if metadata.len() > MAX_FILE_BYTES => {
                return Err(
                    "That file is past Velora's 5 MB text limit, so it won't open it as a diff."
                        .to_string(),
                );
            }
            Ok(_) => {
                // Prove the worktree side is really inside before
                // reading it; the pathspec check already refused ..,
                // so this is the symlink half of the same rule.
                let resolved = fs::canonicalize(&target)
                    .map_err(|_| "That file is not there any more.".to_string())?;
                let repo_canonical = fs::canonicalize(&repo).unwrap_or_else(|_| repo.clone());
                if !resolved.starts_with(&repo_canonical) {
                    return Err(
                        "That path leads outside the repository, so Velora will not read it."
                            .to_string(),
                    );
                }
                let bytes = fs::read(&resolved)
                    .map_err(|error| format!("Velora could not read that file: {error}"))?;
                text_side(&bytes)?
            }
            Err(_) => String::new(), // deleted from the worktree
        };
        (original, modified)
    };

    let language = Path::new(path)
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    Ok(GitDiff {
        path: path.to_string(),
        original,
        modified,
        language,
    })
}

/// The identity commits will carry here: the effective user.name and
/// user.email git resolves for this repository, local over global.
pub fn git_identity(root: &str) -> Result<GitIdentity, String> {
    let repo = require_repository(root)?;
    let read = |key: &str| {
        git_text(&repo, &["config", "--get", key])
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    };
    Ok(GitIdentity {
        name: read("user.name"),
        email: read("user.email"),
    })
}

/// Set this repository's local identity from the signed-in GitHub
/// profile. Local only: Velora never rewrites the person's global
/// git configuration behind their back.
pub fn git_identity_set_local(root: &str, name: &str, email: &str) -> Result<GitIdentity, String> {
    let repo = require_repository(root)?;
    let name = name.trim();
    let email = email.trim();
    if name.is_empty() || name.len() > 200 || name.contains(['\n', '\r', '\0']) {
        return Err("That name is not one Velora will write into git config.".to_string());
    }
    if email.is_empty()
        || email.len() > 320
        || !email.contains('@')
        || email.contains(['\n', '\r', '\0', ' '])
    {
        return Err("That email is not one Velora will write into git config.".to_string());
    }
    git_ok(
        &repo,
        &["config", "--local", "user.name", name],
        LOCAL_TIMEOUT,
    )?;
    git_ok(
        &repo,
        &["config", "--local", "user.email", email],
        LOCAL_TIMEOUT,
    )?;
    git_identity(root)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tests::TempProject;

    /// A real repository in a temp folder, with an identity set locally
    /// so the tests never depend on whoever is running them.
    fn repo() -> TempProject {
        let project = TempProject::new();
        let root = project.root();
        git_init(&root).expect("init");
        for args in [
            ["config", "user.email", "velora@test.invalid"],
            ["config", "user.name", "Velora Test"],
            ["config", "commit.gpgsign", "false"],
            // Git for Windows often checks files out with CRLF. The
            // tests compare exact bytes, so they pin this locally
            // rather than depending on the machine's setting.
            ["config", "core.autocrlf", "false"],
        ] {
            git_ok(&project.0, &args, LOCAL_TIMEOUT).expect("config");
        }
        project
    }

    fn commit_all(project: &TempProject, message: &str) {
        git_stage(&project.root(), &[], true).expect("stage all");
        git_commit(&project.root(), message).expect("commit");
    }

    #[test]
    fn a_plain_folder_is_reported_as_not_a_repository() {
        let project = TempProject::new();
        project.write("a.txt", b"a");
        let status = git_status(&project.root()).expect("git status");
        assert!(!status.is_repository);
        assert!(status.entries.is_empty());
        assert!(git_stage(&project.root(), &[], true).is_err());
    }

    #[test]
    fn stage_commit_and_status_round_trip() {
        let project = repo();
        project.write("src/main.rs", b"fn main() {}\n");
        project.write("README.md", b"# Hi\n");

        let status = git_status(&project.root()).expect("status");
        assert!(status.is_repository);
        assert!(status.branch.is_some());
        assert_eq!(status.ahead, 0);
        assert!(status.upstream.is_none());
        assert!(status.entries.iter().all(|e| e.status == "??"));

        // Committing nothing, and committing without words, both refuse.
        assert!(git_commit(&project.root(), "too soon").is_err());
        git_stage(&project.root(), &["README.md".to_string()], false).expect("stage one");
        assert!(git_commit(&project.root(), "   ").is_err());
        let committed = git_commit(&project.root(), "docs: readme").expect("commit");
        assert!(committed.output.contains("readme"), "{}", committed.output);

        let status = git_status(&project.root()).expect("status");
        assert_eq!(status.entries.len(), 1);
        assert_eq!(status.entries[0].path, "src/");
        assert_eq!(status.branches.len(), 1);
    }

    #[test]
    fn unstaging_works_before_and_after_the_first_commit() {
        let project = repo();
        project.write("a.txt", b"one\n");
        git_stage(&project.root(), &["a.txt".to_string()], false).expect("stage");
        // No HEAD yet: restore --staged would be a fatal error here.
        git_unstage(&project.root(), &["a.txt".to_string()], false).expect("unstage unborn");
        assert_eq!(git_status(&project.root()).unwrap().entries[0].status, "??");

        commit_all(&project, "init");
        project.write("a.txt", b"two\n");
        git_stage(&project.root(), &[], true).expect("stage all");
        let entry = &git_status(&project.root()).unwrap().entries[0];
        assert_eq!(
            (entry.index_status.as_str(), entry.worktree_status.as_str()),
            ("M", " ")
        );
        git_unstage(&project.root(), &[], true).expect("unstage all");
        let entry = &git_status(&project.root()).unwrap().entries[0];
        assert_eq!(
            (entry.index_status.as_str(), entry.worktree_status.as_str()),
            (" ", "M")
        );
    }

    #[test]
    fn discard_covers_untracked_modified_and_renamed() {
        let project = repo();
        project.write("a.txt", b"original\n");
        commit_all(&project, "init");

        project.write("scratch/notes.txt", b"junk");
        git_discard(&project.root(), "scratch/").expect("discard untracked folder");
        assert!(!project.0.join("scratch").exists());

        project.write("a.txt", b"changed\n");
        git_stage(&project.root(), &["a.txt".to_string()], false).expect("stage");
        project.write("a.txt", b"changed again\n");
        git_discard(&project.root(), "a.txt").expect("discard both halves");
        assert_eq!(
            fs::read_to_string(project.0.join("a.txt")).unwrap(),
            "original\n"
        );
        assert!(git_status(&project.root()).unwrap().entries.is_empty());
        assert!(git_discard(&project.root(), "a.txt").is_err()); // nothing to discard

        git_ok(&project.0, &["mv", "a.txt", "renamed.txt"], LOCAL_TIMEOUT).expect("mv");
        let status = git_status(&project.root()).unwrap();
        assert_eq!(status.entries[0].original_path.as_deref(), Some("a.txt"));
        git_discard(&project.root(), "renamed.txt").expect("discard rename");
        assert!(project.0.join("a.txt").is_file());
        assert!(git_status(&project.root()).unwrap().entries.is_empty());
    }

    #[test]
    fn branches_create_switch_and_refuse_bad_names() {
        let project = repo();
        project.write("a.txt", b"one\n");
        commit_all(&project, "init");
        let first = git_status(&project.root()).unwrap().branch.unwrap();

        git_branch_create(&project.root(), "feature/terminal").expect("create");
        let status = git_status(&project.root()).unwrap();
        assert_eq!(status.branch.as_deref(), Some("feature/terminal"));
        assert_eq!(status.branches.len(), 2);

        git_branch_switch(&project.root(), &first).expect("switch back");
        assert_eq!(git_status(&project.root()).unwrap().branch, Some(first));
        for bad in ["-x", "a..b", "a b", "a~b", ""] {
            assert!(git_branch_create(&project.root(), bad).is_err(), "{bad}");
        }
        // Switching to a branch that doesn't exist carries git's words.
        let error = git_branch_switch(&project.root(), "nope").expect_err("missing branch");
        assert!(error.contains("nope"), "{error}");
    }

    #[test]
    fn diffs_show_the_right_two_sides() {
        let project = repo();
        project.write("a.ts", b"one\n");
        commit_all(&project, "init");

        project.write("a.ts", b"two\n");
        git_stage(&project.root(), &["a.ts".to_string()], false).expect("stage");
        project.write("a.ts", b"three\n");

        let staged = git_diff(&project.root(), "a.ts", true).expect("staged diff");
        assert_eq!(
            (staged.original.as_str(), staged.modified.as_str()),
            ("one\n", "two\n")
        );
        assert_eq!(staged.language, "ts");
        let unstaged = git_diff(&project.root(), "a.ts", false).expect("unstaged diff");
        assert_eq!(
            (unstaged.original.as_str(), unstaged.modified.as_str()),
            ("two\n", "three\n")
        );

        project.write("new.ts", b"fresh\n");
        let untracked = git_diff(&project.root(), "new.ts", false).expect("untracked");
        assert_eq!(
            (untracked.original.as_str(), untracked.modified.as_str()),
            ("", "fresh\n")
        );

        fs::remove_file(project.0.join("a.ts")).unwrap();
        let deleted = git_diff(&project.root(), "a.ts", false).expect("deleted");
        assert_eq!(deleted.modified, "");

        project.write("logo.png", &[0x89, b'P', b'N', b'G', 0, 0, 0, 13]);
        assert!(git_diff(&project.root(), "logo.png", false).is_err());
    }

    #[test]
    fn spaces_accents_and_brackets_in_names_survive() {
        let project = repo();
        project.write("my notes café.md", b"hi\n");
        project.write("a[b].txt", b"brackets\n");
        let status = git_status(&project.root()).unwrap();
        let paths: Vec<&str> = status.entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"my notes café.md"), "{paths:?}");
        assert!(paths.contains(&"a[b].txt"), "{paths:?}");
        git_stage(&project.root(), &["a[b].txt".to_string()], false).expect("literal stage");
        git_commit(&project.root(), "brackets").expect("commit");
    }

    #[test]
    fn a_project_below_the_top_level_still_works() {
        let project = repo();
        project.write("app/src/main.ts", b"x\n");
        let subdir = project.0.join("app").to_string_lossy().into_owned();
        let status = git_status(&subdir).expect("status from subdir");
        assert_eq!(status.entries[0].path, "app/");
        git_stage(&subdir, &["app/".to_string()], false).expect("stage from subdir");
        git_commit(&subdir, "app").expect("commit from subdir");
    }

    #[test]
    fn push_and_pull_explain_a_missing_remote() {
        let project = repo();
        project.write("a.txt", b"one\n");
        commit_all(&project, "init");
        let error = git_push(&project.root()).expect_err("no origin");
        assert!(error.contains("origin"), "{error}");
        let error = git_pull(&project.root()).expect_err("no upstream");
        assert!(error.contains("upstream"), "{error}");
    }

    #[test]
    fn ahead_and_behind_come_from_a_real_remote() {
        // A bare repository on disk is a real remote in every way that
        // matters here, and it needs no network or credentials.
        let bare = TempProject::new();
        git_ok(&bare.0, &["init", "--bare"], LOCAL_TIMEOUT).expect("bare");
        let project = repo();
        project.write("a.txt", b"one\n");
        commit_all(&project, "init");
        git_ok(
            &project.0,
            &["remote", "add", "origin", &bare.root()],
            LOCAL_TIMEOUT,
        )
        .expect("remote");

        // First push has no upstream, so Velora sets one.
        git_push(&project.root()).expect("push -u");
        let status = git_status(&project.root()).unwrap();
        assert!(status.upstream.is_some(), "upstream should be set");
        assert_eq!((status.ahead, status.behind), (0, 0));

        project.write("a.txt", b"two\n");
        commit_all(&project, "second");
        let status = git_status(&project.root()).unwrap();
        assert_eq!((status.ahead, status.behind), (1, 0));
        git_push(&project.root()).expect("push");
        git_pull(&project.root()).expect("pull up to date");
    }

    #[test]
    fn pathspecs_that_escape_or_look_like_options_are_refused() {
        for bad in [
            "../outside.txt",
            "a/../../b",
            "/etc/passwd",
            "-rf",
            "C:/windows",
            "",
        ] {
            assert!(literal_pathspec(bad).is_err(), "{bad}");
        }
        assert_eq!(
            literal_pathspec("src/a[b].ts").unwrap(),
            ":(literal)src/a[b].ts"
        );
    }
    #[test]
    fn merge_rebase_stash_log_and_remotes_round_trip() {
        let project = repo();
        project.write("a.txt", b"one\n");
        commit_all(&project, "init");
        let main_branch = git_status(&project.root()).unwrap().branch.unwrap();

        git_branch_create(&project.root(), "feature").expect("branch");
        project.write("b.txt", b"feature\n");
        commit_all(&project, "feature work");
        git_branch_switch(&project.root(), &main_branch).expect("switch back");
        git_merge(&project.root(), "feature").expect("merge");
        assert!(project.0.join("b.txt").is_file());

        let log = git_log(&project.root(), 10).expect("log");
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].subject, "feature work");

        project.write("a.txt", b"stashed\n");
        git_stash(&project.root(), "push", "work in progress").expect("stash");
        assert_eq!(
            fs::read_to_string(project.0.join("a.txt")).unwrap(),
            "one\n"
        );
        assert!(
            git_stash(&project.root(), "list", "")
                .unwrap()
                .output
                .contains("work in progress")
        );
        git_stash(&project.root(), "pop", "").expect("pop");
        assert_eq!(
            fs::read_to_string(project.0.join("a.txt")).unwrap(),
            "stashed\n"
        );
        git_discard(&project.root(), "a.txt").expect("discard");

        git_remote_add(
            &project.root(),
            "origin",
            "git@github.com:syedadilhassan/velora-ide.git",
        )
        .expect("remote add");
        assert_eq!(
            git_github_url(&project.root(), None).unwrap().as_deref(),
            Some("https://github.com/syedadilhassan/velora-ide")
        );
        assert!(
            git_github_url(&project.root(), Some("a.txt"))
                .unwrap()
                .unwrap()
                .ends_with("/a.txt")
        );
        git_remote_remove(&project.root(), "origin").expect("remote remove");
        assert!(git_github_url(&project.root(), None).unwrap().is_none());
        assert!(git_fetch(&project.root()).is_err()); // no remotes

        git_branch_delete(&project.root(), "feature", false).expect("delete merged branch");
        assert!(git_branch_delete(&project.root(), &main_branch, true).is_err());
    }

    #[test]
    fn a_conflicting_merge_pauses_and_aborts_cleanly() {
        let project = repo();
        project.write("a.txt", b"base\n");
        commit_all(&project, "init");
        let main_branch = git_status(&project.root()).unwrap().branch.unwrap();
        git_branch_create(&project.root(), "side").expect("branch");
        project.write("a.txt", b"side\n");
        commit_all(&project, "side");
        git_branch_switch(&project.root(), &main_branch).expect("switch");
        project.write("a.txt", b"main\n");
        commit_all(&project, "main");

        let error = git_merge(&project.root(), "side").expect_err("conflict");
        assert!(error.contains("paused"), "{error}");
        let status = git_status(&project.root()).unwrap();
        assert_eq!(status.operation.as_deref(), Some("merge"));
        assert!(status.entries.iter().any(|e| e.path == "a.txt"));
        assert!(git_operation(&project.root(), "continue").is_err()); // still conflicted

        git_operation(&project.root(), "abort").expect("abort");
        assert!(git_status(&project.root()).unwrap().operation.is_none());
        assert_eq!(
            fs::read_to_string(project.0.join("a.txt")).unwrap(),
            "main\n"
        );
    }

    #[test]
    fn github_urls_are_derived_only_from_github_remotes() {
        assert_eq!(
            github_base("https://github.com/a/b.git").as_deref(),
            Some("https://github.com/a/b")
        );
        assert_eq!(
            github_base("git@github.com:a/b").as_deref(),
            Some("https://github.com/a/b")
        );
        assert_eq!(
            github_base("ssh://git@github.com/a/b.git").as_deref(),
            Some("https://github.com/a/b")
        );
        assert!(github_base("https://gitlab.com/a/b").is_none());
        assert!(github_base("/tmp/bare").is_none());
    }
}
