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
mod git;
mod preview;
mod runner;
mod terminal;
mod watcher;

use auth::{Auth, AuthState, DevicePoll, DeviceStart};
use core::{
    CoreInfo, FileBaseline, FileContent, ImageContent, ReplaceResult, SavedFile, SearchResult,
    Workspace, WriteOutcome,
};
use git::{GitCommitInfo, GitDiff, GitIdentity, GitOutput, GitStatus};
use preview::{Preview, PreviewRequestLog, PreviewServer};
use runner::RunPlan;
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use terminal::{TerminalEvent, TerminalInfo, Terminals};
use watcher::Watcher;

#[tauri::command]
fn core_info() -> CoreInfo {
    core::core_info(env!("CARGO_PKG_VERSION"))
}

// The commands that touch the disk or start git are async so Tauri runs
// them away from the main thread: scanning a large project, or a push
// on a slow network, should never freeze the window.

#[tauri::command]
async fn open_workspace(path: String) -> Result<Workspace, String> {
    core::open_workspace(&path)
}

#[tauri::command]
async fn read_file(root: String, path: String) -> Result<FileContent, String> {
    core::read_file(&root, &path)
}

#[tauri::command]
async fn read_image(root: String, path: String) -> Result<ImageContent, String> {
    core::read_image(&root, &path)
}

#[tauri::command]
async fn write_file(
    root: String,
    path: String,
    content: String,
    expected_modified_ms: Option<u64>,
    expected_size: Option<u64>,
    force: bool,
) -> Result<WriteOutcome, String> {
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
async fn stat_files(root: String, paths: Vec<String>) -> Result<Vec<FileBaseline>, String> {
    core::stat_files(&root, &paths)
}

fn backup_root(root: &str) -> Result<String, String> {
    if root.starts_with("velora://") {
        return Ok(root.to_string());
    }
    Ok(core::canonical_root(root)?.to_string_lossy().into_owned())
}

#[tauri::command]
fn backup_list(app: AppHandle, root: String) -> Result<Vec<backup::BackupEntry>, String> {
    backup::list(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
    )
}

#[tauri::command]
fn backup_read(app: AppHandle, root: String, path: String) -> Result<String, String> {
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
    root: String,
    path: String,
    content: String,
    modified_ms: Option<u64>,
    size: u64,
) -> Result<(), String> {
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
fn backup_discard(app: AppHandle, root: String, path: String) -> Result<(), String> {
    backup::discard(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
        &path,
    )
}

#[tauri::command]
fn backup_clear(app: AppHandle, root: String) -> Result<(), String> {
    backup::clear(
        &app.path()
            .app_data_dir()
            .map_err(|error| format!("Velora could not find its recovery folder: {error}"))?,
        &backup_root(&root)?,
    )
}

#[tauri::command]
async fn create_entry(
    root: String,
    relative_path: String,
    kind: String,
) -> Result<SavedFile, String> {
    core::create_entry(&root, &relative_path, &kind)
}

#[tauri::command]
async fn rename_entry(root: String, path: String, new_name: String) -> Result<SavedFile, String> {
    core::rename_entry(&root, &path, &new_name)
}

#[tauri::command]
async fn delete_entry(root: String, path: String) -> Result<SavedFile, String> {
    core::delete_entry(&root, &path)
}

#[tauri::command]
async fn search_workspace(
    root: String,
    query: String,
    case_sensitive: bool,
    whole_word: bool,
    use_regex: bool,
) -> Result<SearchResult, String> {
    core::search_workspace(&root, &query, case_sensitive, whole_word, use_regex)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn replace_workspace(
    root: String,
    query: String,
    replacement: String,
    case_sensitive: bool,
    whole_word: bool,
    use_regex: bool,
    paths: Vec<String>,
    all_files: bool,
    exclude_paths: Vec<String>,
) -> Result<ReplaceResult, String> {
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
async fn git_status(root: String) -> Result<GitStatus, String> {
    git::git_status(&root)
}

#[tauri::command]
async fn git_init(root: String) -> Result<GitOutput, String> {
    git::git_init(&root)
}

#[tauri::command]
async fn git_stage(root: String, paths: Vec<String>, all: bool) -> Result<GitOutput, String> {
    git::git_stage(&root, &paths, all)
}

#[tauri::command]
async fn git_unstage(root: String, paths: Vec<String>, all: bool) -> Result<GitOutput, String> {
    git::git_unstage(&root, &paths, all)
}

#[tauri::command]
async fn git_discard(root: String, path: String) -> Result<GitOutput, String> {
    git::git_discard(&root, &path)
}

#[tauri::command]
async fn git_commit(
    root: String,
    message: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("commit")?;
    git::git_commit(&root, &message)
}

#[tauri::command]
async fn git_branch_switch(root: String, name: String) -> Result<GitOutput, String> {
    git::git_branch_switch(&root, &name)
}

#[tauri::command]
async fn git_branch_create(root: String, name: String) -> Result<GitOutput, String> {
    git::git_branch_create(&root, &name)
}

#[tauri::command]
async fn git_pull(
    root: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("pull")?;
    git::git_pull(&root)
}

#[tauri::command]
async fn git_push(
    root: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("push")?;
    git::git_push(&root)
}

#[tauri::command]
async fn git_diff(root: String, path: String, staged: bool) -> Result<GitDiff, String> {
    git::git_diff(&root, &path, staged)
}

#[tauri::command]
async fn git_fetch(
    root: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("fetch")?;
    git::git_fetch(&root)
}
#[tauri::command]
async fn git_push_force(
    root: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("force-push")?;
    git::git_push_force(&root)
}
#[tauri::command]
async fn git_branch_delete(root: String, name: String, force: bool) -> Result<GitOutput, String> {
    git::git_branch_delete(&root, &name, force)
}
#[tauri::command]
async fn git_merge(
    root: String,
    branch: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("merge")?;
    git::git_merge(&root, &branch)
}
#[tauri::command]
async fn git_rebase(
    root: String,
    branch: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("rebase")?;
    git::git_rebase(&root, &branch)
}
#[tauri::command]
async fn git_operation(
    root: String,
    action: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    if action == "continue" {
        auth.require_signed_in("continue this operation")?;
    }
    git::git_operation(&root, &action)
}
#[tauri::command]
async fn git_stash(root: String, action: String, message: String) -> Result<GitOutput, String> {
    git::git_stash(&root, &action, &message)
}
#[tauri::command]
async fn git_log(root: String, limit: u32) -> Result<Vec<GitCommitInfo>, String> {
    git::git_log(&root, limit)
}
#[tauri::command]
async fn git_remote_add(
    root: String,
    name: String,
    url: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("change remotes")?;
    git::git_remote_add(&root, &name, &url)
}
#[tauri::command]
async fn git_remote_remove(
    root: String,
    name: String,
    auth: State<'_, std::sync::Arc<Auth>>,
) -> Result<GitOutput, String> {
    auth.require_signed_in("change remotes")?;
    git::git_remote_remove(&root, &name)
}
#[tauri::command]
async fn git_identity(root: String) -> Result<GitIdentity, String> {
    git::git_identity(&root)
}

#[tauri::command]
async fn git_identity_set_local(
    root: String,
    name: String,
    email: String,
) -> Result<GitIdentity, String> {
    git::git_identity_set_local(&root, &name, &email)
}

#[tauri::command]
async fn git_github_url(root: String, path: Option<String>) -> Result<Option<String>, String> {
    git::git_github_url(&root, path.as_deref())
}

// ---------------------------------------------------------------------------
// Running files, previews and links
// ---------------------------------------------------------------------------

#[tauri::command]
async fn plan_run(root: String, path: String) -> Result<RunPlan, String> {
    runner::plan_run(&root, &path)
}

#[tauri::command]
async fn open_in_browser(root: String, path: String) -> Result<SavedFile, String> {
    runner::open_in_browser(&root, &path)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    runner::open_external_url(&url)
}

#[tauri::command]
fn preview_server_start(
    root: String,
    preview: State<'_, Preview>,
) -> Result<PreviewServer, String> {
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

#[tauri::command]
fn terminal_create(
    cwd: Option<String>,
    cols: u32,
    rows: u32,
    app: AppHandle,
    terminals: State<'_, Terminals>,
) -> Result<TerminalInfo, String> {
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
    terminals.create(cwd.as_deref(), cols, rows, sink)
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
    root: String,
    paths: Vec<String>,
    watcher: State<'_, Watcher>,
) -> Result<(), String> {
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
        .manage(std::sync::Arc::new(Auth::default()))
        .manage(Terminals::default())
        .manage(Preview::default())
        .manage(Watcher::default())
        .invoke_handler(tauri::generate_handler![
            core_info,
            open_workspace,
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
            terminal_write,
            terminal_resize,
            terminal_close,
            watch_files,
            watch_stop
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
