//! Crash recovery snapshots kept outside project folders.
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MANIFEST_VERSION: u32 = 1;
const MAX_MANIFEST_BYTES: u64 = 2 * 1024 * 1024;
const MAX_BACKUP_BYTES: u64 = 5 * 1024 * 1024;
static BACKUP_LOCK: Mutex<()> = Mutex::new(());
static NEXT_TEMP: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn temp_suffix() -> String {
    format!(
        "{}-{}",
        std::process::id(),
        NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub path: String,
    pub modified_ms: Option<u64>,
    pub size: u64,
    pub backup_ms: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    version: u32,
    root: String,
    entries: Vec<BackupEntry>,
}

fn hash(value: &str) -> String {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in value.as_bytes() {
        hash = (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn project_dir(base: &Path, root: &str) -> PathBuf {
    base.join(hash(root))
}
fn manifest_path(dir: &Path) -> PathBuf {
    dir.join("manifest.json")
}

fn load_manifest(base: &Path, root: &str) -> Result<Manifest, String> {
    let path = manifest_path(&project_dir(base, root));
    let metadata = match fs::metadata(&path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Manifest {
                version: MANIFEST_VERSION,
                root: root.to_string(),
                entries: Vec::new(),
            });
        }
        Err(error) => {
            return Err(format!(
                "Velora could not inspect its recovery list: {error}"
            ));
        }
    };
    if metadata.len() > MAX_MANIFEST_BYTES {
        return Err("Velora's recovery list is too large to read safely.".to_string());
    }
    let bytes = fs::read(path)
        .map_err(|error| format!("Velora could not read its recovery list: {error}"))?;
    let manifest: Manifest = serde_json::from_slice(&bytes)
        .map_err(|_| "Velora's recovery list is damaged, so it was left untouched.".to_string())?;
    if manifest.version != MANIFEST_VERSION || manifest.root != root {
        return Err(
            "Velora's recovery list is from another project or version, so it was left untouched."
                .to_string(),
        );
    }
    Ok(manifest)
}

fn save_manifest(base: &Path, manifest: &Manifest) -> Result<(), String> {
    let dir = project_dir(base, &manifest.root);
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Velora could not prepare recovery storage: {error}"))?;
    let temp = dir.join(format!("manifest.{}.tmp", temp_suffix()));
    let bytes = serde_json::to_vec(manifest)
        .map_err(|error| format!("Velora could not prepare its recovery list: {error}"))?;
    fs::write(&temp, bytes)
        .map_err(|error| format!("Velora could not write its recovery list: {error}"))?;
    fs::rename(&temp, manifest_path(&dir)).map_err(|error| {
        let _ = fs::remove_file(&temp);
        format!("Velora could not finish its recovery list: {error}")
    })
}

pub fn list(base: &Path, root: &str) -> Result<Vec<BackupEntry>, String> {
    let _guard = BACKUP_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    Ok(load_manifest(base, root)?.entries)
}

pub fn write(
    base: &Path,
    root: &str,
    path: &str,
    content: &str,
    modified_ms: Option<u64>,
    size: u64,
) -> Result<(), String> {
    let _guard = BACKUP_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if content.len() as u64 > MAX_BACKUP_BYTES {
        return Err("This document is over Velora's 5 MB recovery limit.".to_string());
    }
    let mut manifest = load_manifest(base, root)?;
    let dir = project_dir(base, root);
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Velora could not prepare recovery storage: {error}"))?;
    let file = dir.join(format!("{}.buffer", hash(path)));
    if let Some(existing) = manifest
        .entries
        .iter()
        .find(|entry| hash(&entry.path) == hash(path) && entry.path != path)
    {
        return Err(format!(
            "A recovery path collision was detected with {}. Existing work was preserved.",
            existing.path
        ));
    }
    let temp = dir.join(format!("{}.{}.tmp", hash(path), temp_suffix()));
    fs::write(&temp, content.as_bytes())
        .map_err(|error| format!("Velora could not write a recovery copy: {error}"))?;
    fs::rename(&temp, &file).map_err(|error| {
        let _ = fs::remove_file(&temp);
        format!("Velora could not finish a recovery copy: {error}")
    })?;
    manifest.entries.retain(|entry| entry.path != path);
    manifest.entries.push(BackupEntry {
        path: path.to_string(),
        modified_ms,
        size,
        backup_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
    });
    save_manifest(base, &manifest)
}

pub fn read(base: &Path, root: &str, path: &str) -> Result<String, String> {
    let _guard = BACKUP_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let manifest = load_manifest(base, root)?;
    if !manifest.entries.iter().any(|entry| entry.path == path) {
        return Err("Velora could not find that recovery copy.".to_string());
    }
    let bytes = fs::read(project_dir(base, root).join(format!("{}.buffer", hash(path))))
        .map_err(|error| format!("Velora could not read that recovery copy: {error}"))?;
    String::from_utf8(bytes)
        .map_err(|_| "That recovery copy is not valid text and was left untouched.".to_string())
}

pub fn discard(base: &Path, root: &str, path: &str) -> Result<(), String> {
    let _guard = BACKUP_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let mut manifest = load_manifest(base, root)?;
    manifest.entries.retain(|entry| entry.path != path);
    let _ = fs::remove_file(project_dir(base, root).join(format!("{}.buffer", hash(path))));
    if manifest.entries.is_empty() {
        let _ = fs::remove_file(manifest_path(&project_dir(base, root)));
        return Ok(());
    }
    save_manifest(base, &manifest)
}

pub fn clear(base: &Path, root: &str) -> Result<(), String> {
    let _guard = BACKUP_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let dir = project_dir(base, root);
    if dir.exists() {
        fs::remove_dir_all(dir)
            .map_err(|error| format!("Velora could not clear recovery copies: {error}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    fn temp() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "velora-backup-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }
    #[test]
    fn round_trip_and_project_isolation() {
        let dir = temp();
        write(&dir, "project-a", "a.txt", "hello", Some(2), 4).unwrap();
        write(&dir, "project-a", "a.txt", "hello again", Some(3), 5).unwrap();
        assert_eq!(list(&dir, "project-a").unwrap().len(), 1);
        assert!(list(&dir, "project-b").unwrap().is_empty());
        assert_eq!(read(&dir, "project-a", "a.txt").unwrap(), "hello again");
        discard(&dir, "project-a", "a.txt").unwrap();
        assert!(list(&dir, "project-a").unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn corrupt_manifest_is_reported_without_deletion() {
        let dir = temp();
        let project = project_dir(&dir, "project-a");
        fs::create_dir_all(&project).unwrap();
        fs::write(manifest_path(&project), b"broken").unwrap();
        assert!(list(&dir, "project-a").is_err());
        assert_eq!(fs::read(manifest_path(&project)).unwrap(), b"broken");
        let _ = fs::remove_dir_all(dir);
    }
}
