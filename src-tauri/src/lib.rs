//! Velora's desktop shell.
//!
//! This file is intentionally thin. It names the commands the interface may
//! call and hands each one to [`core`], where the real work and every safety
//! check live. If you are looking for behaviour, look there.

mod core;

use core::{CoreInfo, FileContent, GitStatus, SavedFile, SearchResult, Workspace};

#[tauri::command]
fn core_info() -> CoreInfo {
    core::core_info(env!("CARGO_PKG_VERSION"))
}

// The filesystem commands are async so Tauri runs them away from the main
// thread: scanning a large project should never freeze the window.

#[tauri::command]
async fn open_workspace(path: String) -> Result<Workspace, String> {
    core::open_workspace(&path)
}

#[tauri::command]
async fn read_file(root: String, path: String) -> Result<FileContent, String> {
    core::read_file(&root, &path)
}

#[tauri::command]
async fn write_file(root: String, path: String, content: String) -> Result<SavedFile, String> {
    core::write_file(&root, &path, &content)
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
async fn search_workspace(
    root: String,
    query: String,
    case_sensitive: bool,
) -> Result<SearchResult, String> {
    core::search_workspace(&root, &query, case_sensitive)
}

#[tauri::command]
async fn git_status(root: String) -> Result<GitStatus, String> {
    core::git_status(&root)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Only the folder picker. Velora deliberately does not ship a
        // general filesystem plugin, because every disk operation should
        // go through the checked commands above.
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            core_info,
            open_workspace,
            read_file,
            write_file,
            create_entry,
            search_workspace,
            git_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running Velora");
}
