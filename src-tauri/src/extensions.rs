//! Declarative extensions: themes, fonts, snippets, language packs
//! and file icon packs.
//!
//! An extension is a folder with a `velora-extension.json` manifest.
//! Step 1 extensions declare contributions; they never run code. This
//! module discovers them (built-in official ones compiled into the app,
//! plus whatever the person dropped into the per-user extensions
//! folder), validates every manifest strictly, and hands the interface
//! plain data. Nothing here executes, fetches, or trusts a path that
//! escapes its own extension folder.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

const MANIFEST_NAME: &str = "velora-extension.json";
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_CONTRIBUTION_BYTES: u64 = 256 * 1024;
const MAX_EXTENSIONS: usize = 200;
const MAX_SNIPPETS_PER_FILE: usize = 500;

/// Permissions an extension may declare. Declarative extensions need
/// none of these; the field exists from day one so the model is honest
/// when code extensions arrive. Anything declared today is shown to
/// the person and granted nothing.
const KNOWN_PERMISSIONS: &[&str] = &[
    "filesystem.read",
    "filesystem.write",
    "network",
    "terminal",
    "git",
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    id: String,
    name: String,
    publisher: String,
    version: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    permissions: Vec<String>,
    #[serde(default)]
    contributes: Contributes,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Contributes {
    #[serde(default)]
    themes: Vec<ThemeRef>,
    #[serde(default)]
    snippets: Vec<SnippetRef>,
    #[serde(default)]
    languages: Vec<LanguageRef>,
    #[serde(default)]
    fonts: Vec<FontRef>,
    #[serde(default)]
    file_icons: Vec<FileIconRef>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ThemeRef {
    id: String,
    label: String,
    path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SnippetRef {
    language: String,
    path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LanguageRef {
    id: String,
    extensions: Vec<String>,
}

/// A bundled code font an extension offers. The font files ship with
/// the app (official Fonts extension); a manifest only declares the
/// choice, it cannot point Velora at arbitrary font files on disk.
#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FontRef {
    pub id: String,
    pub label: String,
    pub family: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub ligatures: bool,
}

/// A bundled file icon pack an extension offers. The artwork ships
/// with the app (official VS Icons extension); a manifest only
/// declares the pack, it cannot point Velora at arbitrary files on
/// disk, the same rule fonts follow.
#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileIconRef {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeColors {
    pub accent: String,
    pub background: String,
    pub text: String,
    pub surface: String,
    #[serde(default)]
    pub editor: BTreeMap<String, String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snippet {
    pub prefix: String,
    #[serde(default)]
    pub label: Option<String>,
    pub body: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionTheme {
    pub id: String,
    pub label: String,
    pub colors: ThemeColors,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSnippets {
    pub language: String,
    pub items: Vec<Snippet>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionLanguage {
    pub id: String,
    pub extensions: Vec<String>,
}

/// One discovered extension, valid or not. Invalid ones carry the
/// folder name and a plain reason so the panel can show what to fix
/// instead of silently dropping someone's work.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionInfo {
    pub id: Option<String>,
    pub name: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub description: String,
    pub source: String, // "builtin" | "user"
    pub official: bool,
    pub folder: String,
    pub permissions: Vec<String>,
    pub themes: Vec<ExtensionTheme>,
    pub snippets: Vec<ExtensionSnippets>,
    pub languages: Vec<ExtensionLanguage>,
    pub fonts: Vec<FontRef>,
    pub file_icons: Vec<FileIconRef>,
    pub error: Option<String>,
}

fn invalid(folder: &str, source: &str, reason: String) -> ExtensionInfo {
    ExtensionInfo {
        id: None,
        name: folder.to_string(),
        publisher: None,
        version: None,
        description: String::new(),
        source: source.to_string(),
        official: false,
        folder: folder.to_string(),
        permissions: Vec::new(),
        themes: Vec::new(),
        snippets: Vec::new(),
        languages: Vec::new(),
        fonts: Vec::new(),
        file_icons: Vec::new(),
        error: Some(reason),
    }
}

fn valid_id(id: &str) -> bool {
    // publisher.name shape, lowercase letters, digits, dots, hyphens.
    id.len() >= 3
        && id.len() <= 100
        && id.contains('.')
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
        && !id.starts_with('.')
        && !id.ends_with('.')
}

fn valid_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
}

fn valid_hex_color(value: &str) -> bool {
    let hex = value.strip_prefix('#').unwrap_or(value);
    (hex.len() == 6 || hex.len() == 3) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

fn validate_manifest(manifest: &Manifest) -> Result<(), String> {
    if !valid_id(&manifest.id) {
        return Err(format!(
            "Extension id \"{}\" must look like publisher.name, lowercase.",
            manifest.id
        ));
    }
    if manifest.name.trim().is_empty() || manifest.name.len() > 100 {
        return Err("Extension name is missing or too long.".to_string());
    }
    if manifest.publisher.trim().is_empty() || manifest.publisher.len() > 100 {
        return Err("Extension publisher is missing or too long.".to_string());
    }
    if !valid_version(&manifest.version) {
        return Err(format!(
            "Version \"{}\" must be three numbers, like 1.0.0.",
            manifest.version
        ));
    }
    if manifest.description.len() > 500 {
        return Err("Description is longer than 500 characters.".to_string());
    }
    for permission in &manifest.permissions {
        if !KNOWN_PERMISSIONS.contains(&permission.as_str()) {
            return Err(format!("Unknown permission \"{permission}\"."));
        }
    }
    let c = &manifest.contributes;
    if c.themes.len() > 20
        || c.snippets.len() > 50
        || c.languages.len() > 50
        || c.fonts.len() > 50
        || c.file_icons.len() > 50
    {
        return Err("This extension declares more contributions than Velora allows.".to_string());
    }
    for language in &c.languages {
        if language.id.is_empty()
            || language.id.len() > 40
            || !language
                .id
                .chars()
                .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
        {
            return Err(format!("Language id \"{}\" is not valid.", language.id));
        }
        for ext in &language.extensions {
            let clean = ext.trim_start_matches('.');
            if clean.is_empty()
                || clean.len() > 20
                || !clean.chars().all(|ch| ch.is_ascii_alphanumeric())
            {
                return Err(format!("File extension \"{ext}\" is not valid."));
            }
        }
    }
    for font in &c.fonts {
        let clean_id = !font.id.is_empty()
            && font.id.len() <= 60
            && font
                .id
                .chars()
                .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-');
        if !clean_id || font.label.trim().is_empty() || font.label.len() > 80 {
            return Err(format!("Font \"{}\" is not valid.", font.id));
        }
        // Family names become a CSS font stack in the interface, so
        // keep them to plain name characters.
        if font.family.trim().is_empty()
            || font.family.len() > 80
            || !font
                .family
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == ' ' || ch == '-')
        {
            return Err(format!("Font family \"{}\" is not valid.", font.family));
        }
        if font.note.len() > 200 {
            return Err(format!("Font note for \"{}\" is too long.", font.id));
        }
    }
    for pack in &c.file_icons {
        let clean_id = !pack.id.is_empty()
            && pack.id.len() <= 60
            && pack
                .id
                .chars()
                .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-');
        if !clean_id || pack.label.trim().is_empty() || pack.label.len() > 80 {
            return Err(format!("File icon pack \"{}\" is not valid.", pack.id));
        }
        if pack.note.len() > 200 {
            return Err(format!("File icon note for \"{}\" is too long.", pack.id));
        }
    }
    Ok(())
}

fn validate_theme(colors: &ThemeColors) -> Result<(), String> {
    for (label, value) in [
        ("accent", &colors.accent),
        ("background", &colors.background),
        ("text", &colors.text),
        ("surface", &colors.surface),
    ] {
        if !valid_hex_color(value) {
            return Err(format!(
                "Theme colour {label} \"{value}\" is not a hex colour."
            ));
        }
    }
    for (token, value) in &colors.editor {
        if token.len() > 40 || !valid_hex_color(value) {
            return Err(format!(
                "Editor colour for \"{token}\" is not a hex colour."
            ));
        }
    }
    Ok(())
}

fn validate_snippets(items: &[Snippet]) -> Result<(), String> {
    if items.len() > MAX_SNIPPETS_PER_FILE {
        return Err("A snippets file holds more snippets than Velora allows.".to_string());
    }
    for item in items {
        if item.prefix.is_empty() || item.prefix.len() > 50 || item.body.len() > 10_000 {
            return Err(format!(
                "Snippet \"{}\" is empty or too large.",
                item.prefix
            ));
        }
    }
    Ok(())
}

/// A contribution path must stay inside its extension folder: relative,
/// no parent hops, no absolute paths, no drive tricks.
fn safe_relative(path: &str) -> Result<PathBuf, String> {
    let candidate = Path::new(path);
    if path.is_empty() || path.len() > 200 || candidate.is_absolute() {
        return Err(format!("Contribution path \"{path}\" is not allowed."));
    }
    let mut out = PathBuf::new();
    for part in candidate.components() {
        match part {
            Component::Normal(piece) => out.push(piece),
            Component::CurDir => {}
            _ => return Err(format!("Contribution path \"{path}\" escapes its folder.")),
        }
    }
    if out.as_os_str().is_empty() {
        return Err(format!("Contribution path \"{path}\" is not allowed."));
    }
    Ok(out)
}

fn read_capped(path: &Path, cap: u64) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|_| {
        format!(
            "{} is missing.",
            path.file_name().unwrap_or_default().to_string_lossy()
        )
    })?;
    if meta.len() > cap {
        return Err(format!(
            "{} is larger than Velora allows here.",
            path.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    std::fs::read_to_string(path)
        .map_err(|_| format!("{} could not be read as text.", path.display()))
}

/// Load one user extension folder. Every failure becomes a plain
/// reason on the returned entry, never a panic or a silent skip.
fn load_user_extension(folder: &Path) -> ExtensionInfo {
    let folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "extension".to_string());
    match load_user_extension_inner(folder) {
        Ok(info) => info,
        Err(reason) => invalid(&folder_name, "user", reason),
    }
}

fn load_user_extension_inner(folder: &Path) -> Result<ExtensionInfo, String> {
    let folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "extension".to_string());
    let manifest_text = read_capped(&folder.join(MANIFEST_NAME), MAX_MANIFEST_BYTES)?;
    let manifest: Manifest = serde_json::from_str(&manifest_text)
        .map_err(|error| format!("{MANIFEST_NAME} is not valid: {error}"))?;
    validate_manifest(&manifest)?;

    let canonical_folder = folder
        .canonicalize()
        .map_err(|_| "Extension folder could not be resolved.".to_string())?;
    let read_contribution = |relative: &str| -> Result<String, String> {
        let joined = canonical_folder.join(safe_relative(relative)?);
        let canonical = joined
            .canonicalize()
            .map_err(|_| format!("{relative} is missing."))?;
        if !canonical.starts_with(&canonical_folder) {
            return Err(format!("{relative} escapes its extension folder."));
        }
        read_capped(&canonical, MAX_CONTRIBUTION_BYTES)
    };

    build_info(manifest, "user", false, &folder_name, &read_contribution)
}

fn build_info(
    manifest: Manifest,
    source: &str,
    official: bool,
    folder: &str,
    read_contribution: &dyn Fn(&str) -> Result<String, String>,
) -> Result<ExtensionInfo, String> {
    let mut themes = Vec::new();
    for theme in &manifest.contributes.themes {
        let text = read_contribution(&theme.path)?;
        let colors: ThemeColors = serde_json::from_str(&text)
            .map_err(|error| format!("Theme {} is not valid: {error}", theme.path))?;
        validate_theme(&colors)?;
        themes.push(ExtensionTheme {
            id: theme.id.clone(),
            label: theme.label.clone(),
            colors,
        });
    }
    let mut snippets = Vec::new();
    for group in &manifest.contributes.snippets {
        let text = read_contribution(&group.path)?;
        let items: Vec<Snippet> = serde_json::from_str(&text)
            .map_err(|error| format!("Snippets {} are not valid: {error}", group.path))?;
        validate_snippets(&items)?;
        snippets.push(ExtensionSnippets {
            language: group.language.clone(),
            items,
        });
    }
    let languages = manifest
        .contributes
        .languages
        .iter()
        .map(|language| ExtensionLanguage {
            id: language.id.clone(),
            extensions: language
                .extensions
                .iter()
                .map(|ext| ext.trim_start_matches('.').to_lowercase())
                .collect(),
        })
        .collect();

    Ok(ExtensionInfo {
        id: Some(manifest.id),
        name: manifest.name,
        publisher: Some(manifest.publisher),
        version: Some(manifest.version),
        description: manifest.description,
        source: source.to_string(),
        official,
        folder: folder.to_string(),
        permissions: manifest.permissions,
        themes,
        snippets,
        languages,
        fonts: manifest.contributes.fonts.clone(),
        file_icons: manifest.contributes.file_icons.clone(),
        error: None,
    })
}

/// One built-in extension pack: folder name, manifest text, and the
/// contribution files it carries as (relative path, text) pairs.
type BuiltinPack = (
    &'static str,
    &'static str,
    &'static [(&'static str, &'static str)],
);

/// Official extensions compiled into the app, so the panel is never
/// empty and the format has real working examples. Their source lives
/// in the repo under `extensions/`.
fn builtin_extensions() -> Vec<ExtensionInfo> {
    let packs: &[BuiltinPack] = &[
        (
            "arqyon-themes",
            include_str!("../../extensions/arqyon-themes/velora-extension.json"),
            &[
                (
                    "aurora-dusk.json",
                    include_str!("../../extensions/arqyon-themes/aurora-dusk.json"),
                ),
                (
                    "jade-studio.json",
                    include_str!("../../extensions/arqyon-themes/jade-studio.json"),
                ),
                (
                    "champagne-evening.json",
                    include_str!("../../extensions/arqyon-themes/champagne-evening.json"),
                ),
                (
                    "rose-quartz.json",
                    include_str!("../../extensions/arqyon-themes/rose-quartz.json"),
                ),
            ],
        ),
        (
            "arqyon-fonts",
            include_str!("../../extensions/arqyon-fonts/velora-extension.json"),
            &[],
        ),
        (
            "arqyon-everyday-snippets",
            include_str!("../../extensions/arqyon-everyday-snippets/velora-extension.json"),
            &[
                (
                    "typescript.json",
                    include_str!("../../extensions/arqyon-everyday-snippets/typescript.json"),
                ),
                (
                    "rust.json",
                    include_str!("../../extensions/arqyon-everyday-snippets/rust.json"),
                ),
                (
                    "python.json",
                    include_str!("../../extensions/arqyon-everyday-snippets/python.json"),
                ),
            ],
        ),
        (
            "arqyon-vs-icons",
            include_str!("../../extensions/arqyon-vs-icons/velora-extension.json"),
            &[],
        ),
        (
            "arqyon-language-pack",
            include_str!("../../extensions/arqyon-language-pack/velora-extension.json"),
            &[],
        ),
    ];

    packs
        .iter()
        .map(|(folder, manifest_text, files)| {
            let parsed = serde_json::from_str::<Manifest>(manifest_text)
                .map_err(|error| error.to_string())
                .and_then(|manifest| {
                    validate_manifest(&manifest)?;
                    let read = |relative: &str| -> Result<String, String> {
                        files
                            .iter()
                            .find(|(name, _)| *name == relative)
                            .map(|(_, text)| text.to_string())
                            .ok_or_else(|| format!("{relative} is missing."))
                    };
                    build_info(manifest, "builtin", true, folder, &read)
                });
            parsed.unwrap_or_else(|reason| invalid(folder, "builtin", reason))
        })
        .collect()
}

/// The per-user extensions folder inside Velora's app data.
pub fn extensions_dir(app_data: &Path) -> PathBuf {
    app_data.join("extensions")
}

pub fn list_extensions(app_data: &Path) -> Vec<ExtensionInfo> {
    let mut out = builtin_extensions();
    let dir = extensions_dir(app_data);
    let _ = std::fs::create_dir_all(&dir);
    let mut folders: Vec<PathBuf> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            // Symlinks are not followed into discovery: an extension
            // lives in its own real folder or it does not load.
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                folders.push(path);
            }
        }
    }
    folders.sort();
    for folder in folders.into_iter().take(MAX_EXTENSIONS) {
        out.push(load_user_extension(&folder));
    }
    out
}

/// Uninstall a user extension: its folder goes to the Recycle Bin,
/// never a permanent delete. The folder name is a single path
/// component inside the extensions folder - anything else is refused,
/// and built-in official extensions have no folder here to remove.
pub fn uninstall_user_extension(app_data: &Path, folder: &str) -> Result<(), String> {
    let clean = safe_relative(folder)?;
    if clean.components().count() != 1 {
        return Err("That extension folder is not valid.".to_string());
    }
    let dir = extensions_dir(app_data);
    let target = dir.join(&clean);
    let canonical_dir = dir
        .canonicalize()
        .map_err(|_| "The extensions folder could not be resolved.".to_string())?;
    let canonical = target
        .canonicalize()
        .map_err(|_| "That extension is not installed.".to_string())?;
    if canonical.parent() != Some(canonical_dir.as_path()) || !canonical.is_dir() {
        return Err("That extension folder is not valid.".to_string());
    }
    trash::delete(&canonical)
        .map_err(|error| format!("Velora could not uninstall that extension: {error}"))
}

/// Open the extensions folder in the OS file manager so a person can
/// drop a custom extension folder in. Argument arrays only, no shell.
pub fn open_extensions_folder(app_data: &Path) -> Result<String, String> {
    let dir = extensions_dir(app_data);
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("Velora could not create the extensions folder: {error}"))?;
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut c = std::process::Command::new("explorer");
        c.arg(&dir);
        c
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut c = std::process::Command::new("open");
        c.arg(&dir);
        c
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(&dir);
        c
    };
    command
        .spawn()
        .map_err(|error| format!("Velora could not open the extensions folder: {error}"))?;
    Ok(dir.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_versions_are_checked() {
        assert!(valid_id("arqyon.aurora-dusk"));
        assert!(!valid_id("Aurora Dusk"));
        assert!(!valid_id("nodot"));
        assert!(valid_version("1.0.0"));
        assert!(!valid_version("1.0"));
        assert!(!valid_version("v1.0.0"));
    }

    #[test]
    fn contribution_paths_cannot_escape() {
        assert!(safe_relative("theme.json").is_ok());
        assert!(safe_relative("themes/dusk.json").is_ok());
        assert!(safe_relative("../secret.json").is_err());
        assert!(safe_relative("/etc/passwd").is_err());
        assert!(safe_relative("").is_err());
    }

    #[test]
    fn builtin_extensions_are_valid_and_official() {
        let builtins = builtin_extensions();
        assert_eq!(builtins.len(), 5);
        for ext in &builtins {
            assert!(ext.error.is_none(), "{:?}", ext.error);
            assert!(ext.official);
            assert!(ext.permissions.is_empty());
        }
        assert!(builtins.iter().any(|e| !e.themes.is_empty()));
        assert!(builtins.iter().any(|e| !e.snippets.is_empty()));
        assert!(builtins.iter().any(|e| !e.languages.is_empty()));
        let fonts = builtins
            .iter()
            .find(|e| e.id.as_deref() == Some("arqyon.fonts"))
            .expect("official Fonts extension");
        assert_eq!(fonts.fonts.len(), 10);
        let icons = builtins
            .iter()
            .find(|e| e.id.as_deref() == Some("arqyon.vs-icons"))
            .expect("official VS Icons extension");
        assert_eq!(icons.file_icons.len(), 1);
        let themes = builtins
            .iter()
            .find(|e| e.id.as_deref() == Some("arqyon.themes"))
            .expect("official Themes extension");
        assert_eq!(themes.themes.len(), 4);
    }

    #[test]
    fn invalid_manifest_reports_a_reason() {
        let dir = std::env::temp_dir().join(format!("velora-ext-test-{}", std::process::id()));
        let ext_dir = dir.join("broken");
        std::fs::create_dir_all(&ext_dir).unwrap();
        std::fs::write(
            ext_dir.join(MANIFEST_NAME),
            r#"{"id":"Bad Id","name":"Broken","publisher":"Me","version":"1.0.0"}"#,
        )
        .unwrap();
        let info = load_user_extension(&ext_dir);
        assert!(info.error.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn uninstall_refuses_paths_outside_extensions_folder() {
        let dir = std::env::temp_dir().join(format!("velora-ext-uninstall-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(extensions_dir(&dir)).unwrap();
        assert!(uninstall_user_extension(&dir, "../outside").is_err());
        assert!(uninstall_user_extension(&dir, "nested/folder").is_err());
        assert!(uninstall_user_extension(&dir, "missing").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_permissions_are_rejected() {
        let manifest: Manifest = serde_json::from_str(
            r#"{"id":"me.test","name":"Test","publisher":"Me","version":"0.1.0","permissions":["everything"]}"#,
        )
        .unwrap();
        assert!(validate_manifest(&manifest).is_err());
    }
}
