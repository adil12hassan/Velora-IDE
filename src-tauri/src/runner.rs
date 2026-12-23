//! Planning how a file runs, without running it.
//!
//! [`plan_run`] answers one question - "what single line, typed into
//! Velora's own terminal, runs this file?" - and the interface types
//! that line where the person can see it, read it, and press Ctrl+C.
//! Nothing here spawns a hidden process, which is why the output,
//! prompts and failures all behave like a real terminal's.
//!
//! Honesty is the whole design. Toolchains are looked up on the real
//! `PATH` before a command is offered, TypeScript only runs through a
//! `tsx` or `ts-node` the project itself installed (never a surprise
//! `npx` download), C and C++ are plain single-file compiles - proper
//! project configuration is later work, and the labels say so - and a
//! language Velora cannot run gets a sentence, not a guess.
//!
//! Command selection takes its platform and its `PATH` lookup as
//! parameters, so the Windows PowerShell quoting is unit tested on a
//! Linux machine that could never execute it.

#[cfg(not(windows))]
use crate::core::hide_console;
use crate::core::{SavedFile, find_on_path, resolve_inside};
use crate::termtint::{self, ColorSupport};
use serde::Serialize;
use std::path::{Path, PathBuf};
#[cfg(not(windows))]
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunPlan {
    /// "terminal", "browser" or "unsupported".
    pub kind: String,
    /// One line for the shell Velora spawns, when kind is "terminal".
    pub command: Option<String>,
    pub label: String,
    /// Why not, when kind is "unsupported".
    pub message: Option<String>,
    /// A styled line the terminal shows before the command runs,
    /// produced by the TermTint Rust port. Display only - it is
    /// never typed into the shell.
    pub banner: Option<String>,
}

/// The shell a command line is being written for. Velora spawns
/// PowerShell on Windows and the person's `$SHELL` elsewhere, and the
/// two disagree about quoting, chaining and how you invoke a path.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Shell {
    PowerShell,
    Posix,
}

impl Shell {
    fn current() -> Self {
        if cfg!(windows) {
            Shell::PowerShell
        } else {
            Shell::Posix
        }
    }

    /// Single-quote a path or argument. Single quotes are the one form
    /// neither shell expands anything inside; only the escape for a
    /// quote in the name itself differs.
    fn quote(self, value: &str) -> String {
        match self {
            Shell::PowerShell => format!("'{}'", value.replace('\'', "''")),
            Shell::Posix => format!("'{}'", value.replace('\'', "'\\''")),
        }
    }

    /// Invoke a program by path. PowerShell will not run a quoted string
    /// without the call operator, and a path with a space in it must be
    /// quoted, so the operator always comes along.
    fn invoke_path(self, program: &str, args: &[String]) -> String {
        let mut line = match self {
            Shell::PowerShell => format!("& {}", self.quote(program)),
            Shell::Posix => self.quote(program),
        };
        for arg in args {
            line.push(' ');
            line.push_str(arg);
        }
        line
    }

    /// `first`, and `second` only if it succeeded. Windows PowerShell
    /// 5.1 - still the one built into Windows 11 - has no `&&`, so the
    /// exit code is checked the long way there.
    fn and_then(self, first: String, second: String) -> String {
        match self {
            Shell::PowerShell => format!("{first}; if ($LASTEXITCODE -eq 0) {{ {second} }}"),
            Shell::Posix => format!("{first} && {second}"),
        }
    }

    fn in_directory(self, directory: &str, command: &str) -> String {
        match self {
            // -LiteralPath because [ and ] are wildcards to PowerShell
            // even inside quotes, and folders do get named like that.
            Shell::PowerShell => format!(
                "Set-Location -LiteralPath {}; if ($?) {{ {command} }}",
                self.quote(directory)
            ),
            Shell::Posix => format!("cd {} && {command}", self.quote(directory)),
        }
    }
}

fn terminal_styled(
    command: String,
    label: String,
    colors_enabled: bool,
    accent_hex: Option<&str>,
) -> RunPlan {
    // The banner is Velora speaking in its own terminal, styled by
    // the TermTint Rust port. It is written to the terminal display
    // by the interface, never sent to the shell as input.
    let banner = termtint::run_banner(&label, accent_hex, ColorSupport::for_velora(colors_enabled));
    RunPlan {
        kind: "terminal".to_string(),
        command: Some(command),
        label,
        message: None,
        banner: Some(banner),
    }
}

fn unsupported(label: String, message: String) -> RunPlan {
    RunPlan {
        kind: "unsupported".to_string(),
        command: None,
        label,
        message: Some(message),
        banner: None,
    }
}

/// Where a single-file compile puts its program: a Velora folder in the
/// system temp directory, named after the source plus a short hash of
/// its full path, so two projects with a `main.cpp` each never run each
/// other's binary and the project tree stays clean.
fn temp_output(temp: &Path, source: &Path, shell: Shell) -> PathBuf {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325; // FNV-1a, plenty for a name
    for byte in source.to_string_lossy().as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    let stem = source
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "program".to_string());
    let stem: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let name = if shell == Shell::PowerShell {
        format!("{stem}-{:08x}.exe", hash as u32)
    } else {
        format!("{stem}-{:08x}", hash as u32)
    };
    temp.join("velora-run").join(name)
}

/// The nearest ancestor of the file, up to and including the project
/// root, that holds a `Cargo.toml`. Stopping at the root matters: a
/// Cargo project the folder happens to sit inside is not this project's
/// business.
fn cargo_project(root: &Path, file: &Path) -> Option<PathBuf> {
    let mut directory = file.parent()?;
    loop {
        if directory.join("Cargo.toml").is_file() {
            return Some(directory.to_path_buf());
        }
        if directory == root {
            return None;
        }
        directory = directory.parent()?;
        if !directory.starts_with(root) && directory != root {
            return None;
        }
    }
}

/// A tool the project installed itself, searched from the file's folder
/// up to the root so a package inside a monorepo finds its own.
fn local_bin(root: &Path, file: &Path, tool: &str, shell: Shell) -> Option<PathBuf> {
    let names: Vec<String> = match shell {
        Shell::PowerShell => vec![
            format!("{tool}.cmd"),
            format!("{tool}.exe"),
            tool.to_string(),
        ],
        Shell::Posix => vec![tool.to_string()],
    };
    let mut directory = file.parent()?;
    loop {
        for name in &names {
            let candidate = directory.join("node_modules").join(".bin").join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        if directory == root {
            return None;
        }
        directory = directory.parent()?;
    }
}

struct Planner<'a> {
    root: &'a Path,
    file: &'a Path,
    file_text: String,
    name: String,
    shell: Shell,
    temp: &'a Path,
    which: &'a dyn Fn(&str) -> Option<PathBuf>,
    colors_enabled: bool,
    accent_hex: Option<&'a str>,
}

impl Planner<'_> {
    fn terminal_plan(&self, command: String, label: String) -> RunPlan {
        terminal_styled(command, label, self.colors_enabled, self.accent_hex)
    }

    fn quoted_file(&self) -> String {
        self.shell.quote(&self.file_text)
    }

    /// The first of these programs that really exists, by the name the
    /// shell would use for it.
    fn tool(&self, candidates: &[&str]) -> Option<String> {
        candidates
            .iter()
            .find(|candidate| (self.which)(candidate).is_some())
            .map(|candidate| candidate.to_string())
    }

    fn missing(&self, what: &str, install: &str) -> RunPlan {
        unsupported(
            format!("Run {}", self.name),
            format!(
                "{what} isn't on the PATH Velora inherited, so there is nothing to run this with yet. {install}"
            ),
        )
    }

    /// `program 'file'`, the shape most interpreters share.
    fn interpret(&self, candidates: &[&str], what: &str, install: &str) -> RunPlan {
        match self.tool(candidates) {
            Some(program) => self.terminal_plan(
                format!("{program} {}", self.quoted_file()),
                format!("Run {} with {program}", self.name),
            ),
            None => self.missing(what, install),
        }
    }

    fn compile_and_run(&self, compile: String, output: &Path, label: String) -> RunPlan {
        let run = self.shell.invoke_path(&output.to_string_lossy(), &[]);
        self.terminal_plan(self.shell.and_then(compile, run), label)
    }

    fn python(&self) -> RunPlan {
        // The py launcher first on Windows, because it is the one
        // Python that is never the Microsoft Store stub. That stub -
        // python.exe under WindowsApps - opens the Store instead of
        // running anything, so finding it counts as finding nothing.
        let candidates: &[&str] = match self.shell {
            Shell::PowerShell => &["py", "python", "python3"],
            Shell::Posix => &["python3", "python"],
        };
        let found = candidates.iter().find(|candidate| {
            (self.which)(candidate).is_some_and(|path| {
                !path
                    .to_string_lossy()
                    .to_lowercase()
                    .contains("windowsapps")
            })
        });
        match found {
            Some(program) => self.terminal_plan(
                format!("{program} {}", self.quoted_file()),
                format!("Run {} with Python", self.name),
            ),
            None => self.missing(
                "Python",
                "Install Python from python.org and tick “Add python.exe to PATH”, then reopen Velora.",
            ),
        }
    }

    fn typescript(&self) -> RunPlan {
        for tool in ["tsx", "ts-node"] {
            if let Some(program) = local_bin(self.root, self.file, tool, self.shell) {
                return self.terminal_plan(
                    self.shell
                        .invoke_path(&program.to_string_lossy(), &[self.quoted_file()]),
                    format!("Run {} with {tool}", self.name),
                );
            }
        }
        unsupported(
            format!("Run {}", self.name),
            "TypeScript needs a runner this project hasn't installed. Add one with npm install -D tsx and Velora will use it - it won't download anything through npx behind your back."
                .to_string(),
        )
    }

    fn rust(&self) -> RunPlan {
        if let Some(project) = cargo_project(self.root, self.file) {
            if self.tool(&["cargo"]).is_none() {
                return self.missing("Cargo", "Install Rust from rustup.rs, then reopen Velora.");
            }
            // A file inside a Cargo project runs as the project, from
            // the project's own folder, whatever the terminal was doing.
            return self.terminal_plan(
                self.shell
                    .in_directory(&project.to_string_lossy(), "cargo run"),
                "cargo run".to_string(),
            );
        }
        if self.tool(&["rustc"]).is_none() {
            return self.missing("rustc", "Install Rust from rustup.rs, then reopen Velora.");
        }
        let output = temp_output(self.temp, self.file, self.shell);
        // --edition because rustc alone still defaults to 2015, which
        // would reject code Cargo accepts without blinking.
        let compile = format!(
            "rustc --edition=2021 {} -o {}",
            self.quoted_file(),
            self.shell.quote(&output.to_string_lossy())
        );
        self.compile_and_run(compile, &output, format!("Compile and run {}", self.name))
    }

    fn c_like(&self, cpp: bool) -> RunPlan {
        let (gnu, clang, language) = if cpp {
            ("g++", "clang++", "C++")
        } else {
            ("gcc", "clang", "C")
        };
        let mut candidates = vec![gnu, clang];
        if !cpp && self.shell == Shell::Posix {
            candidates.push("cc");
        }
        if self.shell == Shell::PowerShell {
            // MSVC last: cl only works from a shell the Developer
            // PowerShell set up, so a MinGW or LLVM install that works
            // anywhere should win when both exist.
            candidates.push("cl");
        }
        let Some(compiler) = self.tool(&candidates) else {
            return self.missing(
                &format!("A {language} compiler ({})", candidates.join(", ")),
                if self.shell == Shell::PowerShell {
                    "Install MinGW-w64 or LLVM and put it on the PATH, then reopen Velora. Proper C++ project configuration is later work; this runs one file."
                } else {
                    "Install gcc or clang, then reopen Velora."
                },
            );
        };
        let output = temp_output(self.temp, self.file, self.shell);
        let quoted_output = self.shell.quote(&output.to_string_lossy());
        let compile = if compiler == "cl" {
            // /Fe: takes its value attached, and the object file is
            // sent to temp too so the project doesn't collect .obj files.
            let standard = if cpp { " /std:c++17 /EHsc" } else { "" };
            format!(
                "cl /nologo{standard} {} /Fe:{quoted_output} /Fo:{}",
                self.quoted_file(),
                self.shell
                    .quote(&output.with_extension("obj").to_string_lossy())
            )
        } else {
            let standard = if cpp { "-std=c++17" } else { "-std=c11" };
            format!(
                "{compiler} {standard} -Wall -Wextra {} -o {quoted_output}",
                self.quoted_file()
            )
        };
        self.compile_and_run(
            compile,
            &output,
            format!("Compile and run {} (single file)", self.name),
        )
    }

    fn shell_script(&self) -> RunPlan {
        match self.shell {
            Shell::Posix => {
                self.interpret(&["bash", "sh"], "A POSIX shell", "That would be unusual.")
            }
            Shell::PowerShell => {
                // C:\Windows\System32\bash.exe is WSL, and a Windows
                // path means nothing inside it, so it doesn't count.
                // Git Bash does understand C:/ paths.
                let bash = (self.which)("bash").filter(|path| {
                    !path
                        .to_string_lossy()
                        .to_lowercase()
                        .contains("\\system32\\")
                });
                match bash {
                    Some(_) => {
                        let posix_path = self.file_text.replace('\\', "/");
                        self.terminal_plan(
                            format!("bash {}", self.shell.quote(&posix_path)),
                            format!("Run {} with bash", self.name),
                        )
                    }
                    None => unsupported(
                        format!("Run {}", self.name),
                        "Shell scripts need bash, and the only bash Windows ships is WSL's, which can't take a Windows path. Install Git for Windows - its bash works here - or run the script inside WSL from the terminal."
                            .to_string(),
                    ),
                }
            }
        }
    }

    fn powershell_script(&self) -> RunPlan {
        match self.shell {
            Shell::PowerShell => {
                let host = self
                    .tool(&["pwsh"])
                    .unwrap_or_else(|| "powershell".to_string());
                // -ExecutionPolicy Bypass is scoped to this one process.
                // The person clicked Run on their own file in their own
                // project; making them change a machine-wide policy to
                // do it would be the worse outcome.
                self.terminal_plan(
                    format!(
                        "{host} -NoProfile -ExecutionPolicy Bypass -File {}",
                        self.quoted_file()
                    ),
                    format!("Run {} with PowerShell", self.name),
                )
            }
            Shell::Posix => match self.tool(&["pwsh"]) {
                Some(_) => self.terminal_plan(
                    format!("pwsh -NoProfile -File {}", self.quoted_file()),
                    format!("Run {} with PowerShell", self.name),
                ),
                None => self.missing("PowerShell", "Install pwsh if you need .ps1 files here."),
            },
        }
    }

    fn plan(&self, extension: &str) -> RunPlan {
        match extension {
            "js" | "mjs" | "cjs" => {
                self.interpret(&["node"], "Node.js", "Install Node.js from nodejs.org, then reopen Velora.")
            }
            "ts" | "tsx" | "mts" | "cts" => self.typescript(),
            "py" => self.python(),
            "rs" => self.rust(),
            "c" => self.c_like(false),
            "cpp" | "cc" | "cxx" | "c++" => self.c_like(true),
            "go" => match self.tool(&["go"]) {
                Some(_) => self.terminal_plan(
                    format!("go run {}", self.quoted_file()),
                    format!("Run {} with Go", self.name),
                ),
                None => self.missing("Go", "Install Go from go.dev, then reopen Velora."),
            },
            "java" => self.interpret(
                &["java"],
                "A JDK",
                "Install a JDK (11 or newer runs a single source file directly), then reopen Velora.",
            ),
            "php" => self.interpret(&["php"], "PHP", "Install PHP and put it on the PATH, then reopen Velora."),
            "rb" => self.interpret(&["ruby"], "Ruby", "Install Ruby, then reopen Velora."),
            "lua" => self.interpret(&["lua"], "Lua", "Install Lua, then reopen Velora."),
            "ps1" => self.powershell_script(),
            "sh" | "bash" => self.shell_script(),
            "html" | "htm" => RunPlan {
                kind: "browser".to_string(),
                command: None,
                label: format!("Open {} in the browser", self.name),
                message: None,
                banner: None,
            },
            "" => unsupported(
                format!("Run {}", self.name),
                "This file has no extension, so Velora won't guess what would run it. The terminal is right there if you know."
                    .to_string(),
            ),
            other => unsupported(
                format!("Run {}", self.name),
                format!(
                    "Velora doesn't know how to run .{other} files yet. It runs JavaScript, TypeScript with a local tsx, Python, Rust, C, C++, Go, Java, PHP, Ruby, Lua and shell scripts, and opens HTML in the browser."
                ),
            ),
        }
    }
}

pub fn plan_run(root: &str, path: &str) -> Result<RunPlan, String> {
    plan_run_styled(root, path, true, None)
}

pub fn plan_run_styled(
    root: &str,
    path: &str,
    colors_enabled: bool,
    accent_hex: Option<&str>,
) -> Result<RunPlan, String> {
    let target = resolve_inside(root, path)?;
    if !target.is_file() {
        return Err("That is a folder. Open a file to run it.".to_string());
    }
    // Plan with the paths as the interface knows them. The canonical
    // form on Windows starts \\?\ , which no one wants typed into their
    // terminal.
    let root_path = PathBuf::from(crate::core::display_root(root));
    let file = PathBuf::from(path);
    let temp = std::env::temp_dir();
    // The compile commands write here; creating it now keeps the typed
    // line about the program, not about mkdir.
    let _ = std::fs::create_dir_all(temp.join("velora-run"));
    let planner = Planner {
        root: &root_path,
        file: &file,
        file_text: path.to_string(),
        name: file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string()),
        shell: Shell::current(),
        temp: &temp,
        which: &find_on_path,
        colors_enabled,
        accent_hex,
    };
    let extension = file
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    Ok(planner.plan(&extension))
}

// ---------------------------------------------------------------------------
// Opening things outside Velora
// ---------------------------------------------------------------------------

/// Hand one target to the operating system - a file path or an http(s)
/// URL - with explicit arguments and no shell anywhere near it.
///
/// Windows gets `ShellExecuteW`, the documented way, rather than
/// `cmd /C start`: cmd would re-parse the target, and a Markdown link
/// like `https://x.test/?a=1&calc` must stay a URL, never become two
/// commands.
#[cfg(windows)]
fn os_open(target: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }

    let wide = |text: &str| -> Vec<u16> {
        std::ffi::OsStr::new(text)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    };
    let operation = wide("open");
    let target = wide(target);
    // SAFETY: both buffers are NUL-terminated and outlive the call, and
    // the null pointers are the documented "not used" values.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1, // SW_SHOWNORMAL
        )
    };
    if result > 32 {
        Ok(())
    } else {
        Err("Windows couldn't open that. No program may be registered for it.".to_string())
    }
}

#[cfg(not(windows))]
fn os_open(target: &str) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut command = Command::new(opener);
    command.arg(target);
    hide_console(&mut command);
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Velora could not start {opener}: {error}"))
}

pub fn open_in_browser(root: &str, path: &str) -> Result<SavedFile, String> {
    let target = resolve_inside(root, path)?;
    if !target.is_file() {
        return Err("That is a folder, not a page.".to_string());
    }
    let extension = Path::new(path)
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if extension != "html" && extension != "htm" {
        return Err("Only .html and .htm files open in the browser from here.".to_string());
    }
    os_open(path)?;
    Ok(SavedFile {
        path: path.to_string(),
        size: 0,
    })
}

/// Open a web link in the person's browser. http and https are the whole
/// list: a Markdown file somebody else wrote doesn't get to launch
/// `file:` paths, protocol handlers, or anything else by being clicked.
pub fn open_external_url(url: &str) -> Result<(), String> {
    let url = url.trim();
    validate_external_url(url)?;
    os_open(url)
}

fn validate_external_url(url: &str) -> Result<(), String> {
    let refuse = |why: &str| Err(format!("Velora won't open that link. {why}"));
    if url.is_empty() || url.len() > 8_192 {
        return refuse("It isn't a web address of any sensible length.");
    }
    if url
        .chars()
        .any(|c| c.is_control() || c == ' ' || c == '"' || c == '\\')
    {
        return refuse(
            "It contains spaces, quotes or backslashes, which a real web address doesn't.",
        );
    }
    let Some((scheme, rest)) = url.split_once("://") else {
        return refuse("Only http:// and https:// links open outside Velora.");
    };
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return refuse(&format!(
            "“{scheme}:” isn't http or https, and those two are the whole list."
        ));
    }
    // A host has to be there, and it ends at the first path, query or
    // fragment character.
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = host.rsplit('@').next().unwrap_or_default();
    if host.is_empty() {
        return refuse("It has no host name in it.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tests::TempProject;
    use std::collections::HashMap;

    /// A planner whose PATH contains exactly what the test says, so no
    /// test depends on the toolchains of the machine running it.
    struct Fixture {
        project: TempProject,
        installed: HashMap<String, PathBuf>,
    }

    impl Fixture {
        fn new(tools: &[&str]) -> Self {
            Self {
                project: TempProject::new(),
                installed: tools
                    .iter()
                    .map(|t| (t.to_string(), PathBuf::from(format!("/tools/{t}"))))
                    .collect(),
            }
        }

        fn plan(&self, shell: Shell, relative: &str) -> RunPlan {
            let file = self.project.0.join(relative);
            if let Some(parent) = file.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            if !file.exists() {
                std::fs::write(&file, b"x").unwrap();
            }
            let temp = PathBuf::from("/tmp");
            let which = |name: &str| self.installed.get(name).cloned();
            let planner = Planner {
                root: &self.project.0,
                file: &file,
                file_text: file.to_string_lossy().into_owned(),
                name: file.file_name().unwrap().to_string_lossy().into_owned(),
                shell,
                temp: &temp,
                which: &which,
                colors_enabled: true,
                accent_hex: None,
            };
            let extension = file
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            planner.plan(&extension)
        }
    }

    #[test]
    fn quoting_matches_each_shell() {
        assert_eq!(
            Shell::PowerShell.quote(r"C:\My Project\it's.js"),
            r"'C:\My Project\it''s.js'"
        );
        assert_eq!(
            Shell::Posix.quote("/my project/it's.js"),
            r"'/my project/it'\''s.js'"
        );
        // $ and ` stay literal inside single quotes in both shells.
        assert_eq!(Shell::PowerShell.quote("$home`x"), "'$home`x'");
        assert_eq!(Shell::Posix.quote("$home`x"), "'$home`x'");
    }

    #[test]
    fn powershell_lines_avoid_operators_51_does_not_have() {
        let fixture = Fixture::new(&["g++", "node"]);
        let plan = fixture.plan(Shell::PowerShell, "main.cpp");
        let command = plan.command.unwrap();
        assert!(command.starts_with("g++ -std=c++17"), "{command}");
        assert!(
            command.contains("; if ($LASTEXITCODE -eq 0) { & '"),
            "{command}"
        );
        assert!(command.contains(".exe' }"), "{command}");
        assert!(!command.contains("&&"), "5.1 has no &&: {command}");
        assert!(plan.label.contains("single file"));

        let posix = fixture.plan(Shell::Posix, "main.cpp").command.unwrap();
        // The temp path itself wears the host's separators, so the
        // shape is what's asserted, not the spelling.
        assert!(
            posix.contains(" && '") && posix.contains("velora-run"),
            "{posix}"
        );
        assert!(posix.contains("main-"), "{posix}");
        assert!(!posix.contains(".exe"), "{posix}");
    }

    #[test]
    fn missing_toolchains_are_sentences_not_commands() {
        let fixture = Fixture::new(&[]);
        for file in ["a.js", "a.py", "a.go", "a.cpp", "a.java"] {
            let plan = fixture.plan(Shell::PowerShell, file);
            assert_eq!(plan.kind, "unsupported", "{file}");
            assert!(plan.command.is_none());
            assert!(plan.message.unwrap().contains("PATH"), "{file}");
        }
        let plan = fixture.plan(Shell::Posix, "data.xyz");
        assert_eq!(plan.kind, "unsupported");
        assert!(plan.message.unwrap().contains(".xyz"));
        assert_eq!(fixture.plan(Shell::Posix, "index.html").kind, "browser");
        assert_eq!(fixture.plan(Shell::Posix, "Makefile").kind, "unsupported");
    }

    #[test]
    fn the_store_stub_is_not_a_python() {
        let mut fixture = Fixture::new(&[]);
        fixture.installed.insert(
            "python".to_string(),
            PathBuf::from(r"C:\Users\a\AppData\Local\Microsoft\WindowsApps\python.exe"),
        );
        assert_eq!(fixture.plan(Shell::PowerShell, "a.py").kind, "unsupported");
        fixture
            .installed
            .insert("py".to_string(), PathBuf::from(r"C:\Windows\py.exe"));
        let command = fixture.plan(Shell::PowerShell, "a.py").command.unwrap();
        assert!(command.starts_with("py '"), "{command}");
    }

    #[test]
    fn typescript_only_runs_through_what_the_project_installed() {
        let fixture = Fixture::new(&["node"]);
        let plan = fixture.plan(Shell::PowerShell, "src/a.ts");
        assert_eq!(plan.kind, "unsupported");
        assert!(plan.message.unwrap().contains("npm install -D tsx"));

        fixture
            .project
            .write("node_modules/.bin/tsx.cmd", b"@echo off");
        let command = fixture.plan(Shell::PowerShell, "src/a.ts").command.unwrap();
        assert!(command.starts_with("& '"), "{command}");
        assert!(command.contains("tsx.cmd' '"), "{command}");
        assert!(!command.contains("npx"), "{command}");
    }

    #[test]
    fn rust_prefers_the_cargo_project_it_lives_in() {
        let fixture = Fixture::new(&["cargo", "rustc"]);
        let lone = fixture.plan(Shell::Posix, "scratch.rs").command.unwrap();
        assert!(lone.starts_with("rustc --edition=2021"), "{lone}");

        fixture.project.write("app/Cargo.toml", b"[package]");
        let command = fixture
            .plan(Shell::Posix, "app/src/main.rs")
            .command
            .unwrap();
        assert!(command.starts_with("cd '"), "{command}");
        assert!(command.ends_with("app' && cargo run"), "{command}");
        let command = fixture
            .plan(Shell::PowerShell, "app/src/main.rs")
            .command
            .unwrap();
        assert!(command.contains("Set-Location -LiteralPath '"), "{command}");
        assert!(command.ends_with("if ($?) { cargo run }"), "{command}");
    }

    #[test]
    fn wsl_bash_does_not_count_on_windows() {
        let mut fixture = Fixture::new(&[]);
        fixture.installed.insert(
            "bash".to_string(),
            PathBuf::from(r"C:\Windows\System32\bash.exe"),
        );
        let plan = fixture.plan(Shell::PowerShell, "deploy.sh");
        assert_eq!(plan.kind, "unsupported");
        assert!(plan.message.unwrap().contains("WSL"));
        fixture.installed.insert(
            "bash".to_string(),
            PathBuf::from(r"C:\Program Files\Git\bin\bash.exe"),
        );
        assert_eq!(
            fixture.plan(Shell::PowerShell, "deploy.sh").kind,
            "terminal"
        );
    }

    #[test]
    fn msvc_sends_its_object_file_to_temp_too() {
        let fixture = Fixture::new(&["cl"]);
        let command = fixture.plan(Shell::PowerShell, "main.cpp").command.unwrap();
        assert!(
            command.starts_with("cl /nologo /std:c++17 /EHsc"),
            "{command}"
        );
        assert!(command.contains("/Fe:'"), "{command}");
        assert!(command.contains(".obj'"), "{command}");
    }

    #[test]
    fn interpreters_get_one_quoted_path() {
        let fixture = Fixture::new(&["node", "php", "ruby", "lua", "go", "java"]);
        for (file, prefix) in [
            ("a.mjs", "node '"),
            ("a.php", "php '"),
            ("a.rb", "ruby '"),
            ("a.lua", "lua '"),
            ("a.go", "go run '"),
            ("Main.java", "java '"),
        ] {
            let command = fixture.plan(Shell::Posix, file).command.unwrap();
            assert!(command.starts_with(prefix), "{file}: {command}");
        }
    }

    #[test]
    fn plan_run_proves_the_file_is_inside_first() {
        let project = TempProject::new();
        let outside = TempProject::new();
        let secret = outside.write("a.js", b"x");
        assert!(plan_run(&project.root(), &secret.to_string_lossy()).is_err());
        let inside = project.write("page.html", b"<p>hi");
        assert_eq!(
            plan_run(&project.root(), &inside.to_string_lossy())
                .unwrap()
                .kind,
            "browser"
        );
    }

    #[test]
    fn external_links_are_http_and_https_only() {
        assert!(validate_external_url("https://example.com/a?b=1&c=2#d").is_ok());
        assert!(validate_external_url("http://127.0.0.1:5173/").is_ok());
        assert!(validate_external_url("HTTPS://Example.COM").is_ok());
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "vscode://file/x",
            "https://",
            "https:///path",
            "https://exa mple.com",
            "https://example.com\\@evil.test",
            "//example.com",
            "example.com",
            "",
        ] {
            assert!(validate_external_url(bad).is_err(), "{bad}");
        }
    }
}
