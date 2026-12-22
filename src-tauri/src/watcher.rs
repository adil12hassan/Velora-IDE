//! A small, honest file watcher.
//!
//! Velora only needs to know when the handful of files it is showing
//! live - SVGs and images - change on disk. Rather than a platform
//! watcher crate and recursive handles over a whole project, one
//! thread polls the watched paths' size and modification time every
//! 400 ms, debounces a burst of writes into one event, and stops the
//! moment a new project replaces it or the app exits. Paths are
//! proven inside the project before they are watched, exactly like
//! every other disk operation.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};

const POLL: Duration = Duration::from_millis(400);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChanged {
    pub path: String,
}

type Sink = Arc<dyn Fn(FileChanged) + Send + Sync>;

#[derive(Default)]
pub struct Watcher {
    running: Mutex<Option<Arc<AtomicBool>>>,
}

impl Watcher {
    /// Watch `paths` inside `root`, replacing any previous watch.
    /// One thread, one project: starting a new watch stops the old.
    pub fn start(&self, root: &str, paths: &[String], sink: Sink) -> Result<(), String> {
        self.stop();
        let mut watched: Vec<(String, PathBuf)> = Vec::new();
        for path in paths.iter().take(64) {
            let resolved = crate::core::resolve_inside(root, path)?;
            watched.push((path.clone(), resolved));
        }
        if watched.is_empty() {
            return Ok(());
        }
        let alive = Arc::new(AtomicBool::new(true));
        *self.running.lock().unwrap_or_else(|e| e.into_inner()) = Some(alive.clone());
        std::thread::spawn(move || {
            let mut seen: HashMap<String, (u64, Option<u64>)> = watched
                .iter()
                .map(|(path, resolved)| (path.clone(), stamp(resolved)))
                .collect();
            while alive.load(Ordering::SeqCst) {
                std::thread::sleep(POLL);
                if !alive.load(Ordering::SeqCst) {
                    break;
                }
                for (path, resolved) in &watched {
                    let now = stamp(resolved);
                    if seen.get(path) != Some(&now) {
                        // Debounce: let a writer finish its burst, then
                        // report once with the settled stamp.
                        std::thread::sleep(Duration::from_millis(250));
                        let settled = stamp(resolved);
                        seen.insert(path.clone(), settled);
                        sink(FileChanged { path: path.clone() });
                    }
                }
            }
        });
        Ok(())
    }

    pub fn stop(&self) {
        if let Some(alive) = self
            .running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
        {
            alive.store(false, Ordering::SeqCst);
        }
    }
}

fn stamp(path: &PathBuf) -> (u64, Option<u64>) {
    match fs::metadata(path) {
        Ok(metadata) => (
            metadata.len(),
            metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|duration| duration.as_millis() as u64),
        ),
        Err(_) => (0, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tests::TempProject;
    use std::sync::mpsc;

    #[test]
    fn a_change_on_disk_is_reported_once() {
        let project = TempProject::new();
        let file = project.write("mark.svg", b"<svg/>");
        let (sender, receiver) = mpsc::channel();
        let watcher = Watcher::default();
        watcher
            .start(
                &project.root(),
                &[file.to_string_lossy().into_owned()],
                Arc::new(move |event| {
                    let _ = sender.send(event.path);
                }),
            )
            .expect("watch");
        std::thread::sleep(Duration::from_millis(500));
        fs::write(&file, b"<svg><circle r=\"4\"/></svg>").expect("rewrite");
        let reported = receiver
            .recv_timeout(Duration::from_secs(5))
            .expect("change reported");
        assert!(reported.ends_with("mark.svg"));
        watcher.stop();
    }

    #[test]
    fn paths_outside_the_project_are_refused() {
        let project = TempProject::new();
        let outside = TempProject::new();
        let secret = outside.write("secret.svg", b"<svg/>");
        let watcher = Watcher::default();
        assert!(
            watcher
                .start(
                    &project.root(),
                    &[secret.to_string_lossy().into_owned()],
                    Arc::new(|_| {}),
                )
                .is_err()
        );
    }
}
