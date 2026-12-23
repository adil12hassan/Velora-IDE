//! Velora's desktop shell.
//!
//! This file is intentionally thin. It names the commands the interface
//! may call and hands each one to the module that owns the work -
//! [`core`] for the filesystem, [`git`], [`runner`] for running files,
//! [`terminal`] for real shells and [`preview`] for the localhost
//! preview server. If you are looking for behaviour, look there. What
//! does live here is the wiring only Tauri can do: managed state, the
//! terminal's events, and making sure shells and the server die with
//! the application.

mod auth;
mod backup;
mod core;
mod extensions;
mod git;
mod preview;
mod runner;
mod terminal;
mod termtint;
mod watcher;

use auth::{Auth, AuthState, DevicePoll, DeviceStart};
use core::{
    CoreInfo, FileBaseline, FileContent, ImageContent, ReplaceResult, SavedFile, SearchResult,
    Workspace, WriteOutcome,
};
use extensions::ExtensionInfo;
use git::{GitCommitInfo, GitDiff, GitIdentity, GitOutput, GitStatus};
use preview::{Preview, PreviewRequestLog, PreviewServer};
use runner::RunPlan;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use terminal::{TerminalEvent, TerminalInfo, TerminalOptions, Terminals};
use watcher::Watcher;

/// The opened project, held by Rust. Commands resolve against this
/// root and never against a root value sent by the interface, so a
/// compromised or confused frontend cannot point Velora at a folder
/// the person never opened. Set only by `open_workspace`.
#[derive(Default)]
struct ProjectRoot(std::sync::Mutex<Option<String>>);

impl ProjectRoot {
    fn set(&self, root: String) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(root);
    }
    fn clear(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    fn root(&self) -> Result<String, String> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .ok_or_else(|| "No project is open in Velora yet.".to_string())
    }
    /// Backup snapshots are keyed by root, including the scratch note's
    /// virtual root. Accept only the open project or that one virtual
    /// root, nothing the interface invents.
    fn check_backup_root(&self, root: &str) -> Result<(), String> {
        if root == "velora://scratch" {
            return Ok(());
        }
        let open = self.root()?;
        let same = core::canonical_root(root)
            .ok()
            .zip(core::canonical_root(&open).ok())
            .is_some_and(|(a, b)| a == b);
        if same {
            Ok(())
        } else {
            Err("That recovery folder does not belong to the open project.".to_string())
        }
    }
}

/// A whole-project check in flight. One at a time; the cancel flag is
/// set by the cancel command and by closing or switching project, so
/// a check never outlives the project it was checking.
#[derive(Default)]
struct CheckState {
    cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl CheckState {
    fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
fn list_extensions(app: AppHandle) -> Result<Vec<ExtensionInfo>, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Velora could not find its data folder: {error}"))?;
    Ok(extensions::list_extensions(&app_data))
}

#[tauri::command]
fn open_extensions_folder(app: AppHandle) -> Result<String, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Velora could not find its data folder: {error}"))?;
    extensions::open_extensions_folder(&app_data)
}

#[tauri::command]
fn uninstall_extension(app: AppHandle, folder: String) -> Result<(), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Velora could not find its data folder: {error}"))?;
    extensions::uninstall_user_extension(&app_data, &folder)
}

#[tauri::command]
fn core_info() -> CoreInfo {
    core::core_info(env!("CARGO_PKG_VERSION"))
}

// The commands that touch the disk or start git are async so Tauri runs
// them away from the main thread: scanning a large project, or a push
// on a slow network, should never freeze the window.

#[tauri::command]
async fn open_workspace(
    path: String,
    project: State<'_, ProjectRoot>,
    check: State<'_, CheckState>,
) -> Result<Workspace, String> {
    // Switching project cancels a check for the old one; rescanning
    // the same project does not.
    let same_project = project
        .root()
        .ok()
        .zip(core::canonical_root(&path).ok())
        .is_some_and(|(held, next)| core::canonical_root(&held).is_ok_and(|held| held == next));
    if !same_project {
        check.cancel();
    }
    let workspace = core::open_workspace(&path)?;
    project.set(workspace.path.clone());
    Ok(workspace)
}

/// One level of a lazy folder (node_modules, gitignored folders):
/// the tree shows everything, but heavy folders are only ever listed
/// a level at a time, when the person expands them.
#[tauri::command]
async fn list_directory(
    path: String,
    project: State<'_, ProjectRoot>,
) -> Result<Vec<core::FileNode>, String> {
    let root = project.root()?;
    core::list_directory(&root, &path)
}

#[tauri::command]
fn close_workspace(
    project: State<'_, ProjectRoot>,
    watcher: State<'_, Watcher>,
    preview: State<'_, Preview>,
    check: State<'_, CheckState>,
) {
    check.cancel();
    watcher.stop();
    preview.stop();
    project.clear();
}

/// The root `.editorconfig` text, or null. The interface parses it;
/// Rust only does the checked, bounded read.
#[tauri::command]
async fn read_editorconfig(project: State<'_, ProjectRoot>) -> Result<Option<String>, String> {
    let root = project.root()?;
    core::read_editorconfig(&root)
}

/// Format a Rust buffer through the system rustfmt on stdin. The file
/// on disk is not touched; the formatted text comes back as an edit.
#[tauri::command]
async fn format_rust(
    path: String,
    content: String,
    project: State<'_, ProjectRoot>,
) -> Result<String, String> {
    let root = project.root()?;
    core::format_rust(&root, &path, &content)
}

/// Check the whole open project with its own tsc and cargo check.
/// Long-running by nature - a first cargo build takes minutes - so
/// it is async like the other disk commands, one at a time, and
/// cancellable through `cancel_check_project`.
#[tauri::command]
async fn check_project(
    project: State<'_, ProjectRoot>,
    check: State<'_, CheckState>,
) -> Result<core::CheckResult, String> {
    if check.running.swap(true, Ordering::SeqCst) {
        return Err(
            "A project check is already running. Wait for it, or cancel it first.".to_string(),
        );
    }
    check.cancel.store(false, Ordering::SeqCst);
    let result = project
        .root()
        .and_then(|root| core::check_project(&root, &check.cancel));
    check.running.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
fn cancel_check_project(check: State<'_, CheckState>) {
    check.cancel();
}

#[tauri::command]
async fn read_file(path: String, project: State<'_, ProjectRoot>) -> Result<FileContent, String> {
    let root = project.root()?;
    core::read_file(&root, &path)
}

#[tauri::command]
async fn read_image(path: String, project: State<'_, ProjectRoot>) -> Result<ImageContent, String> {
    let root = project.root()?;
    core::read_image(&root, &path)
}

#[tauri::command]
async fn write_file(
    path: String,
    content: String,
    expected_modified_ms: Option<u64>,
    expected_size: Option<u64>,
    force: bool,
    project: State<'_, ProjectRoot>,
) -> Result<WriteOutcome, String> {
    let root = project.root()?;
    core::write_file(
        &root,
        &path,
        &content,
        expected_modified_ms,
        expected_size,
        force,
    )
}

#[tauri::command]
async fn stat_files(
    paths: Vec<String>,
    project: State<'_, ProjectRoot>,
) -> Result<Vec<FileBaseline>, String> {
    let root = project.root()?;
    core::stat_files(&root, &paths)
}

fn backup_root(root: &str) -> Result<String, String> {
    if root.starts_with("velora://") {
        return Ok(root.to_string());
    }
    Ok(core::canonical_root(root)?.to_string_lossy().into_owned())
}

#[tauri::command]
fn backup_list(
    app: AppHandle,
    project: State<'_, ProjectRoot>,
    root: String,
) -> Result<Vec<backup::BackupEntry>, String> {
    project.check_backup_root(&root)?;
    backup::list(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
    )
}

#[tauri::command]
fn backup_read(
    app: AppHandle,
    project: State<'_, ProjectRoot>,
    root: String,
    path: String,
) -> Result<String, String> {
    project.check_backup_root(&root)?;
    backup::read(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
        &path,
    )
}

#[tauri::command]
fn backup_write(
    app: AppHandle,
    project: State<'_, ProjectRoot>,
    root: String,
    path: String,
    content: String,
    modified_ms: Option<u64>,
    size: u64,
) -> Result<(), String> {
    project.check_backup_root(&root)?;
    backup::write(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
        &path,
        &content,
        modified_ms,
        size,
    )
}

#[tauri::command]
fn backup_discard(
    app: AppHandle,
    project: State<'_, ProjectRoot>,
    root: String,
    path: String,
) -> Result<(), String> {
    project.check_backup_root(&root)?;
    backup::discard(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
        &path,
    )
}

#[tauri::command]
fn backup_clear(
    app: AppHandle,
    project: State<'_, ProjectRoot>,
    root: String,
) -> Result<(), String> {
    project.check_backup_root(&root)?;
    backup::clear(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
    )
}

#[tauri::command]
async fn create_entry(
    relative_path: String,
    kind: String,
    project: State<'_, ProjectRoot>,
) -> Result<SavedFile, String> {
    let root = project.root()?;
    core::create_entry(&root, &relative_path, &kind)
}

#[tauri::command]
async fn rename_entry(
    path: String,
    new_name: String,
    project: State<'_, ProjectRoot>,
) -> Result<SavedFile, String> {
    let root = project.root()?;
    core::rename_entry(&root, &path, &new_name)
}

#[tauri::command]
async fn delete_entry(path: String, project: State<'_, ProjectRoot>) -> Result<SavedFile, String> {
    let root = project.root()?;
    core::delete_entry(&root, &path)
}

#[tauri::command]
async fn search_workspace(
    query: String,
    case_sensitive: bool,
    whole_word: bool,
    use_regex: bool,
    project: State<'_, ProjectRoot>,
) -> Result<SearchResult, String> {
    let root = project.root()?;
    core::search_workspace(&root, &query, case_sensitive, whole_word, use_regex)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn replace_workspace(
    query: String,
    replacement: String,
    case_sensitive: bool,
    whole_word: bool,
    use_regex: bool,
    paths: Vec<String>,
    all_files: bool,
    exclude_paths: Vec<String>,
    project: State<'_, ProjectRoot>,
) -> Result<ReplaceResult, String> {
    let root = project.root()?;
    core::replace_workspace(
        &root,
        &query,
        &replacement,
        case_sensitive,
        whole_word,
        use_regex,
        &paths,
        all_files,
        &exclude_paths,
    )
}

// ---------------------------------------------------------------------------
// GitHub sign-in
// ---------------------------------------------------------------------------

// Auth does blocking work: a blocking HTTP client, the credential
// store, and a `gh` subprocess. Running that inside Tauri's async
// runtime stalls it (reqwest's blocking client cannot live there),
// which left the sign-in card loading forever. Every auth command
// therefore runs on a blocking thread.
#[tauri::command]
async fn auth_state(auth: State<'_, std::sync::Arc<Auth>>) -> Result<AuthState, String> {
    let auth = auth.inner().clone();
    tauri::async_runtime::spawn_blocking(move || auth.state())
        .await
        .map_err(|_| "Velora could not check the GitHub sign-in. Try again.".to_string())
}

#[tauri::command]
async fn auth_device_start(auth: State<'_, std::sync::Arc<Auth>>) -> Result<DeviceStart, String> {
    let auth = auth.inner().clone();
    tauri::async_runtime::spawn_blocking(move || auth.device_start())
        .await
        .map_err(|_| "Velora could not start GitHub sign-in. Try again.".to_string())?
}

#[tauri::command]
async fn auth_device_poll(auth: State<'_, std::sync::Arc<Auth>>) -> Result<DevicePoll, String> {
    let auth = auth.inner().clone();
    tauri::async_runtime::spawn_blocking(move || auth.device_poll())
        .await
        .map_err(|_| "Velora lost track of the sign-in. Start again.".to_string())?
}

#[tauri::command]
fn auth_device_cancel(auth: State<'_, std::sync::Arc<Auth>>) {
    auth.device_cancel();
}

#[tauri::command]
async fn auth_sign_out(auth: State<'_, std::sync::Arc<Auth>>) -> Result<AuthState, String> {
    let auth = auth.inner().clone();
    tauri::async_runtime::spawn_blocking(move || auth.sign_out())
        .await
        .map_err(|_| "Velora could not sign out. Try again.".to_string())?
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------
// Commit and every GitHub action require sign-in, enforced here in
// Rust as well as in the panel. Status, diffs, history and staging
// stay available signed-out; editing, terminal and previews are
// never gated. Abort stays available too: escaping a paused merge
// must never wait on a sign-in.

#[tauri::command]
async fn git_status(project: State<'_, ProjectRoot>) -> Result<GitStatus, String> {
    let root = project.root()?;
    git::git_status(&root)
}

#[tauri::command]
async fn git_init(project: State<'_, ProjectRoot>) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_init(&root)
}

#[tauri::command]
async fn git_stage(
    paths: Vec<String>,
    all: bool,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_stage(&root, &paths, all)
}

#[tauri::command]
async fn git_unstage(
    paths: Vec<String>,
    all: bool,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_unstage(&root, &paths, all)
}

#[tauri::command]
async fn git_discard(path: String, project: State<'_, ProjectRoot>) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_discard(&root, &path)
}

#[tauri::command]
async fn git_commit(
    message: String,
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("commit")?;
    git::git_commit(&root, &message)
}

#[tauri::command]
async fn git_branch_switch(
    name: String,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_branch_switch(&root, &name)
}

#[tauri::command]
async fn git_branch_create(
    name: String,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_branch_create(&root, &name)
}

#[tauri::command]
async fn git_pull(
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("pull")?;
    git::git_pull(&root)
}

#[tauri::command]
async fn git_push(
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("push")?;
    git::git_push(&root)
}

#[tauri::command]
async fn git_diff(
    path: String,
    staged: bool,
    project: State<'_, ProjectRoot>,
) -> Result<GitDiff, String> {
    let root = project.root()?;
    git::git_diff(&root, &path, staged)
}

#[tauri::command]
async fn git_fetch(
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("fetch")?;
    git::git_fetch(&root)
}
#[tauri::command]
async fn git_push_force(
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("force-push")?;
    git::git_push_force(&root)
}
#[tauri::command]
async fn git_branch_delete(
    name: String,
    force: bool,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_branch_delete(&root, &name, force)
}
#[tauri::command]
async fn git_merge(
    branch: String,
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("merge")?;
    git::git_merge(&root, &branch)
}
#[tauri::command]
async fn git_rebase(
    branch: String,
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("rebase")?;
    git::git_rebase(&root, &branch)
}
#[tauri::command]
async fn git_operation(
    action: String,
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    if action == "continue" {
        auth.require_signed_in("continue this operation")?;
    }
    git::git_operation(&root, &action)
}
#[tauri::command]
async fn git_stash(
    action: String,
    message: String,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    git::git_stash(&root, &action, &message)
}
#[tauri::command]
async fn git_log(
    limit: u32,
    project: State<'_, ProjectRoot>,
) -> Result<Vec<GitCommitInfo>, String> {
    let root = project.root()?;
    git::git_log(&root, limit)
}
#[tauri::command]
async fn git_remote_add(
    name: String,
    url: String,
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("change remotes")?;
    git::git_remote_add(&root, &name, &url)
}
#[tauri::command]
async fn git_remote_remove(
    name: String,
    auth: State<'_, std::sync::Arc<Auth>>,
    project: State<'_, ProjectRoot>,
) -> Result<GitOutput, String> {
    let root = project.root()?;
    auth.require_signed_in("change remotes")?;
    git::git_remote_remove(&root, &name)
}
#[tauri::command]
async fn git_identity(project: State<'_, ProjectRoot>) -> Result<GitIdentity, String> {
    let root = project.root()?;
    git::git_identity(&root)
}

#[tauri::command]
async fn git_identity_set_local(
    name: String,
    email: String,
    project: State<'_, ProjectRoot>,
) -> Result<GitIdentity, String> {
    let root = project.root()?;
    git::git_identity_set_local(&root, &name, &email)
}

#[tauri::command]
async fn git_github_url(
    path: Option<String>,
    project: State<'_, ProjectRoot>,
) -> Result<Option<String>, String> {
    let root = project.root()?;
    git::git_github_url(&root, path.as_deref())
}

// ---------------------------------------------------------------------------
// Running files, previews and links
// ---------------------------------------------------------------------------

#[tauri::command]
async fn plan_run(
    path: String,
    colors_enabled: Option<bool>,
    accent_hex: Option<String>,
    project: State<'_, ProjectRoot>,
) -> Result<RunPlan, String> {
    let root = project.root()?;
    runner::plan_run_styled(
        &root,
        &path,
        colors_enabled.unwrap_or(true),
        accent_hex.as_deref(),
    )
}

/// Style one Velora-owned terminal line with the TermTint Rust
/// port. Display only: the interface writes the result to xterm.js,
/// never to shell input. Text is sanitized in the core.
#[tauri::command]
fn terminal_style_message(
    kind: String,
    text: String,
    timestamp: Option<String>,
    colors_enabled: Option<bool>,
    accent_hex: Option<String>,
) -> String {
    let support = termtint::ColorSupport::for_velora(colors_enabled.unwrap_or(true));
    match kind.as_str() {
        "exit" => termtint::exit_line(text.parse::<i32>().ok(), support),
        "exit-none" => termtint::exit_line(None, support),
        _ => termtint::log_line(
            &kind,
            timestamp.as_deref().unwrap_or(""),
            &text,
            accent_hex.as_deref(),
            support,
        ),
    }
}

#[tauri::command]
async fn open_in_browser(
    path: String,
    project: State<'_, ProjectRoot>,
) -> Result<SavedFile, String> {
    let root = project.root()?;
    runner::open_in_browser(&root, &path)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    runner::open_external_url(&url)
}

#[tauri::command]
fn preview_server_start(
    preview: State<'_, Preview>,
    project: State<'_, ProjectRoot>,
) -> Result<PreviewServer, String> {
    let root = project.root()?;
    preview.start(&root)
}

#[tauri::command]
fn preview_server_stop(preview: State<'_, Preview>) {
    preview.stop();
}

#[tauri::command]
fn preview_server_reload(preview: State<'_, Preview>) {
    preview.reload();
}

#[tauri::command]
fn preview_server_logs(since: u64, preview: State<'_, Preview>) -> Vec<PreviewRequestLog> {
    preview.request_logs(since)
}

// ---------------------------------------------------------------------------
// Terminal
// ---------------------------------------------------------------------------

/// Raw pty bytes, base64 because JSON can't carry them as they are.
/// The interface decodes straight back to bytes for xterm.js.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalData {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExit {
    id: String,
    code: Option<i32>,
}

/// What the interface asks for when it opens a terminal. One struct
/// argument keeps the command signature honest and readable.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalCreateArgs {
    cwd: Option<String>,
    cols: u32,
    rows: u32,
    colors_enabled: Option<bool>,
    accent_hex: Option<String>,
}

#[tauri::command]
fn terminal_create(
    args: TerminalCreateArgs,
    app: AppHandle,
    terminals: State<'_, Terminals>,
    project: State<'_, ProjectRoot>,
) -> Result<TerminalInfo, String> {
    let TerminalCreateArgs {
        cwd,
        cols,
        rows,
        colors_enabled,
        accent_hex,
    } = args;
    // A terminal is the person's own shell, but its starting folder
    // still comes from the project Rust has open, not from a path the
    // interface invents. No project open: home, as before.
    let cwd = match (project.root(), cwd) {
        (Ok(root), Some(requested)) => {
            core::resolve_inside(&root, &requested)?;
            Some(requested)
        }
        (Ok(root), None) => Some(root),
        (Err(_), _) => None,
    };
    let sink: terminal::EventSink = Arc::new(move |event| match event {
        TerminalEvent::Data { id, bytes } => {
            let _ = app.emit(
                "terminal-data",
                TerminalData {
                    id,
                    data: terminal::base64(&bytes),
                },
            );
        }
        TerminalEvent::Exit { id, code } => {
            let _ = app.emit("terminal-exit", TerminalExit { id, code });
        }
    });
    terminals.create(
        TerminalOptions {
            cwd: cwd.as_deref(),
            cols,
            rows,
            colors_enabled: colors_enabled.unwrap_or(true),
            accent_hex: accent_hex.as_deref(),
        },
        sink,
    )
}

#[tauri::command]
fn terminal_write(id: String, data: String, terminals: State<'_, Terminals>) -> Result<(), String> {
    terminals.write(&id, &data)
}

#[tauri::command]
fn terminal_resize(
    id: String,
    cols: u32,
    rows: u32,
    terminals: State<'_, Terminals>,
) -> Result<(), String> {
    terminals.resize(&id, cols, rows)
}

#[tauri::command]
fn terminal_close(id: String, terminals: State<'_, Terminals>) {
    terminals.close(&id);
}

#[tauri::command]
fn watch_files(
    app: AppHandle,
    paths: Vec<String>,
    watcher: State<'_, Watcher>,
    project: State<'_, ProjectRoot>,
) -> Result<(), String> {
    let root = project.root()?;
    watcher.start(
        &root,
        &paths,
        std::sync::Arc::new(move |event| {
            let _ = app.emit("file-changed", event);
        }),
    )
}

#[tauri::command]
fn watch_stop(watcher: State<'_, Watcher>) {
    watcher.stop();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // Only the folder picker. Velora deliberately does not ship a
        // general filesystem plugin, because every disk operation should
        // go through the checked commands above.
        .plugin(tauri_plugin_dialog::init())
        .manage(ProjectRoot::default())
        .manage(CheckState::default())
        .manage(std::sync::Arc::new(Auth::default()))
        .manage(Terminals::default())
        .manage(Preview::default())
        .manage(Watcher::default())
        .invoke_handler(tauri::generate_handler![
            core_info,
            open_workspace,
            list_directory,
            close_workspace,
            read_editorconfig,
            format_rust,
            check_project,
            cancel_check_project,
            read_file,
            read_image,
            write_file,
            stat_files,
            backup_list,
            backup_read,
            backup_write,
            backup_discard,
            backup_clear,
            create_entry,
            rename_entry,
            delete_entry,
            search_workspace,
            replace_workspace,
            auth_state,
            auth_device_start,
            auth_device_poll,
            auth_device_cancel,
            auth_sign_out,
            git_status,
            git_init,
            git_stage,
            git_unstage,
            git_discard,
            git_commit,
            git_branch_switch,
            git_branch_create,
            git_pull,
            git_push,
            git_diff,
            git_fetch,
            git_push_force,
            git_branch_delete,
            git_merge,
            git_rebase,
            git_operation,
            git_stash,
            git_log,
            git_remote_add,
            git_remote_remove,
            git_identity,
            git_identity_set_local,
            git_github_url,
            plan_run,
            open_in_browser,
            open_external_url,
            preview_server_start,
            preview_server_stop,
            preview_server_reload,
            preview_server_logs,
            terminal_create,
            terminal_style_message,
            terminal_write,
            terminal_resize,
            terminal_close,
            watch_files,
            watch_stop,
            list_extensions,
            open_extensions_folder,
            uninstall_extension
        ])
        .build(tauri::generate_context!())
        .expect("error while building Velora");

    app.run(|handle, event| {
        // Both events, because they don't always arrive together and
        // the cleanup is idempotent. A shell or a listening port that
        // outlives the window it belonged to would be a real bug, not
        // a cosmetic one.
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            handle.state::<Terminals>().close_all();
            handle.state::<Preview>().stop();
            handle.state::<Watcher>().stop();
        }
    });
}
