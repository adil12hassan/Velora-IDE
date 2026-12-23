//! A real terminal, because a fake one helps nobody.
//!
//! Each session is a genuine pseudo-terminal from `portable-pty` -
//! ConPTY on Windows, a Unix pty elsewhere - with the person's own
//! shell running inside it: PowerShell on Windows (`pwsh` when it's
//! installed, the built-in one otherwise), `$SHELL` elsewhere. Colours,
//! prompts, Ctrl+C, full-screen programs and interactive prompts all
//! work for the unglamorous reason that nothing is being imitated.
//!
//! Output travels as raw bytes, base64-wrapped for the trip through
//! JSON, because a terminal stream is not text: it is escape sequences
//! and whatever encoding the program felt like, and xterm.js on the
//! other side wants the bytes exactly as they came.
//!
//! The manager here knows nothing about Tauri. It reports data and exits
//! through a callback, which keeps it unit testable with a real shell
//! and keeps the event names in one place in `lib.rs`.

#[cfg(windows)]
use crate::core::find_on_path;
use crate::termtint::{self, ColorSupport};
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Enough tabs for anyone, few enough that a stuck interface cannot
/// fork shells forever.
const MAX_SESSIONS: usize = 16;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub id: String,
    /// What actually started, for the tab to say honestly:
    /// "PowerShell", "pwsh", "bash", "zsh"…
    pub shell: String,
    pub cwd: String,
    /// TermTint welcome line, display only, never shell input.
    pub welcome: String,
}

/// How a new terminal should start. One struct rather than a row of
/// loose arguments, so callers name what they mean.
pub struct TerminalOptions<'a> {
    pub cwd: Option<&'a str>,
    pub cols: u32,
    pub rows: u32,
    pub colors_enabled: bool,
    pub accent_hex: Option<&'a str>,
}

pub enum TerminalEvent {
    Data { id: String, bytes: Vec<u8> },
    Exit { id: String, code: Option<i32> },
}

pub type EventSink = Arc<dyn Fn(TerminalEvent) + Send + Sync>;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    next_id: AtomicU64,
}

/// The shell to start: a program, its arguments, and a name a person
/// recognises.
struct ShellChoice {
    program: String,
    args: Vec<String>,
    name: String,
}

/// The Windows half is deliberately plain - pick a program that's on
/// the PATH, add `-NoLogo`, and let ConPTY do the rest. It is type
/// checked against the MSVC target, but it has not run on Windows yet,
/// so plain is a feature here.
fn default_shell() -> ShellChoice {
    #[cfg(windows)]
    {
        if let Some(pwsh) = find_on_path("pwsh") {
            return ShellChoice {
                program: pwsh.to_string_lossy().into_owned(),
                args: vec!["-NoLogo".to_string()],
                name: "pwsh".to_string(),
            };
        }
        // powershell.exe ships with Windows; the PATH lookup just finds
        // its real location, and the bare name is a sensible last word.
        let program = find_on_path("powershell")
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|| "powershell.exe".to_string());
        ShellChoice {
            program,
            args: vec!["-NoLogo".to_string()],
            name: "PowerShell".to_string(),
        }
    }
    #[cfg(not(windows))]
    {
        let chosen = std::env::var("SHELL")
            .ok()
            .filter(|shell| PathBuf::from(shell).is_file())
            .or_else(|| {
                ["/bin/bash", "/bin/zsh", "/bin/sh"]
                    .iter()
                    .find(|shell| PathBuf::from(shell).is_file())
                    .map(|shell| shell.to_string())
            })
            .unwrap_or_else(|| "/bin/sh".to_string());
        let name = PathBuf::from(&chosen)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "shell".to_string());
        ShellChoice {
            program: chosen,
            args: Vec::new(),
            name,
        }
    }
}

fn starting_directory(cwd: Option<&str>) -> Result<PathBuf, String> {
    if let Some(cwd) = cwd.map(str::trim).filter(|cwd| !cwd.is_empty()) {
        let path = PathBuf::from(cwd);
        if !path.is_dir() {
            return Err(format!(
                "“{cwd}” isn't a folder that's there any more, so the terminal has nowhere to start."
            ));
        }
        // Kept as given rather than canonicalised: on Windows the
        // canonical form starts \\?\ , and nobody wants that in a prompt.
        return Ok(path);
    }
    let home = if cfg!(windows) {
        std::env::var("USERPROFILE").ok()
    } else {
        std::env::var("HOME").ok()
    };
    Ok(home
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from(".")))
}

fn size(cols: u32, rows: u32) -> PtySize {
    PtySize {
        rows: rows.clamp(1, 500) as u16,
        cols: cols.clamp(1, 1_000) as u16,
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl Terminals {
    pub fn create(
        &self,
        options: TerminalOptions<'_>,
        sink: EventSink,
    ) -> Result<TerminalInfo, String> {
        self.create_with(options, sink, &default_shell())
    }

    fn create_with(
        &self,
        options: TerminalOptions<'_>,
        sink: EventSink,
        shell: &ShellChoice,
    ) -> Result<TerminalInfo, String> {
        let TerminalOptions {
            cwd,
            cols,
            rows,
            colors_enabled,
            accent_hex,
        } = options;
        let (program, args, name) = (&shell.program, &shell.args, &shell.name);
        let directory = starting_directory(cwd)?;
        {
            let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            if sessions.len() >= MAX_SESSIONS {
                return Err(format!(
                    "Velora already has {MAX_SESSIONS} terminals open. Close one before starting another."
                ));
            }
        }

        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|error| format!("Velora could not open a terminal: {error}"))?;

        let mut command = CommandBuilder::new(program);
        command.args(args);
        command.cwd(&directory);
        // What xterm.js on the other side really speaks. Tools that
        // check - git, cargo, npm - colour and page accordingly.
        command.env("TERM", "xterm-256color");
        command.env("TERM_PROGRAM", "Velora");
        // Colours are on by default so git, cargo, npm and Python
        // programs using TermTint can colour their own output.
        // NO_COLOR in the inherited environment is respected, and
        // the Preferences toggle sets it for new sessions.
        if colors_enabled && std::env::var_os("NO_COLOR").is_none() {
            command.env("COLORTERM", "truecolor");
            command.env("CLICOLOR", "1");
            command.env_remove("NO_COLOR");
        } else {
            command.env("NO_COLOR", "1");
            command.env("CLICOLOR", "0");
            command.env_remove("COLORTERM");
            command.env_remove("FORCE_COLOR");
        }

        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| format!("Velora could not start {name}: {error}"))?;
        // Our copy of the slave end closes now; holding it open would
        // mean the reader never sees end-of-file when the shell exits.
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| format!("Velora could not read from the terminal: {error}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| format!("Velora could not write to the terminal: {error}"))?;
        let killer = child.clone_killer();

        let id = format!("term-{}", self.next_id.fetch_add(1, Ordering::SeqCst) + 1);

        // Register before the waiter starts. A shell that exits immediately
        // must be able to remove its session instead of racing this insert.
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(
                id.clone(),
                Session {
                    master: pair.master,
                    writer: Mutex::new(writer),
                    killer,
                },
            );

        // The reader and the waiter coordinate through this channel so
        // the last bytes of output arrive before the exit does. A
        // background process can hold the pty open past the shell's
        // death, though, so the waiter only gives it a moment.
        let (drained_tx, drained_rx) = std::sync::mpsc::channel::<()>();
        {
            let sink = Arc::clone(&sink);
            let id = id.clone();
            std::thread::spawn(move || {
                let mut buffer = [0_u8; 8_192];
                loop {
                    match reader.read(&mut buffer) {
                        Ok(0) | Err(_) => break,
                        Ok(read) => sink(TerminalEvent::Data {
                            id: id.clone(),
                            bytes: buffer[..read].to_vec(),
                        }),
                    }
                }
                let _ = drained_tx.send(());
            });
        }
        {
            let id = id.clone();
            let sessions = Arc::clone(&self.sessions);
            std::thread::spawn(move || {
                let code = child.wait().ok().and_then(|status| {
                    // A shell killed by a signal has no exit code, and
                    // inventing one would be a small lie in the tab.
                    status
                        .signal()
                        .is_none()
                        .then(|| i32::try_from(status.exit_code()).unwrap_or(-1))
                });
                let _ = drained_rx.recv_timeout(Duration::from_millis(500));
                // The session cleans itself up, so exited tabs never
                // count against the limit on new ones.
                sessions
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&id);
                sink(TerminalEvent::Exit { id, code });
            });
        }

        Ok(TerminalInfo {
            id,
            shell: name.to_string(),
            cwd: directory.to_string_lossy().into_owned(),
            welcome: termtint::welcome_line(
                name,
                accent_hex,
                ColorSupport::for_velora(colors_enabled),
            ),
        })
    }

    /// Keystrokes and pasted text, exactly as xterm.js produced them.
    /// An unknown id is not an error: a shell that exited a heartbeat
    /// before a keystroke arrived shouldn't earn anyone a toast.
    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let Some(session) = sessions.get(id) else {
            return Ok(());
        };
        let mut writer = session.writer.lock().unwrap_or_else(|e| e.into_inner());
        writer
            .write_all(data.as_bytes())
            .and_then(|()| writer.flush())
            .map_err(|error| format!("Velora could not write to the terminal: {error}"))
    }

    pub fn resize(&self, id: &str, cols: u32, rows: u32) -> Result<(), String> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let Some(session) = sessions.get(id) else {
            return Ok(());
        };
        session
            .master
            .resize(size(cols, rows))
            .map_err(|error| format!("Velora could not resize the terminal: {error}"))
    }

    /// Close one session and actually end its shell. Dropping the
    /// master afterwards closes the pseudo-terminal itself, which is
    /// what tells anything still attached to it that the session is
    /// over. The waiter thread still reports the exit; the interface
    /// has usually closed the tab by then and ignores it.
    pub fn close(&self, id: &str) {
        let session = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(id);
        if let Some(mut session) = session {
            let _ = session.killer.kill();
        }
    }

    /// Every shell, on the way out. Idempotent, because Tauri reports
    /// both "exit requested" and "exit" and both call this.
    pub fn close_all(&self) {
        let sessions: Vec<Session> = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
            .map(|(_, session)| session)
            .collect();
        for mut session in sessions {
            let _ = session.killer.kill();
        }
    }
}

/// Base64 for the byte stream. Twenty lines here beat a dependency, and
/// the test below pins the alphabet and padding to the standard vectors.
pub(crate) fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(ALPHABET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::sync::mpsc;

    #[test]
    fn base64_matches_the_standard_vectors() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xff, 0x00, 0x1b, 0x5b]), "/wAbWw==");
    }

    #[test]
    fn a_missing_starting_folder_is_a_sentence() {
        let terminals = Terminals::default();
        let sink: EventSink = Arc::new(|_| {});
        assert!(
            terminals
                .create(
                    TerminalOptions {
                        cwd: Some("/velora/definitely/not/here"),
                        cols: 80,
                        rows: 24,
                        colors_enabled: true,
                        accent_hex: None,
                    },
                    sink,
                )
                .is_err()
        );
    }

    /// A real shell in a real pty: type a command whose output can't be
    /// the echo of the typing itself, and wait for the answer.
    #[cfg(unix)]
    #[test]
    fn a_shell_answers_resizes_and_exits() {
        let terminals = Terminals::default();
        let (tx, rx) = mpsc::channel::<TerminalEvent>();
        let sink: EventSink = Arc::new(move |event| {
            let _ = tx.send(event);
        });
        let info = terminals
            .create_with(
                TerminalOptions {
                    cwd: None,
                    cols: 80,
                    rows: 24,
                    colors_enabled: true,
                    accent_hex: None,
                },
                sink,
                &ShellChoice {
                    program: "/bin/sh".into(),
                    args: vec![],
                    name: "sh".into(),
                },
            )
            .expect("spawn sh");
        assert_eq!(info.shell, "sh");

        terminals.resize(&info.id, 120, 40).expect("resize");
        terminals
            .write(&info.id, "echo velora-$((6*7))-done; pwd\r")
            .expect("write");

        let mut seen = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while !String::from_utf8_lossy(&seen).contains("velora-42-done") {
            assert!(std::time::Instant::now() < deadline, "shell never answered");
            if let Ok(TerminalEvent::Data { bytes, .. }) =
                rx.recv_timeout(Duration::from_millis(200))
            {
                seen.extend_from_slice(&bytes);
            }
        }

        terminals.write(&info.id, "exit 3\r").expect("exit");
        let mut code = None;
        while std::time::Instant::now() < deadline && code.is_none() {
            if let Ok(TerminalEvent::Exit { code: exit, .. }) =
                rx.recv_timeout(Duration::from_millis(200))
            {
                code = exit;
            }
        }
        assert_eq!(code, Some(3));

        // Writing to a session that's gone is quiet, not an error.
        terminals.close(&info.id);
        terminals.write(&info.id, "x").expect("write after close");
        terminals
            .resize(&info.id, 80, 24)
            .expect("resize after close");
        terminals.close(&info.id);
    }

    #[cfg(unix)]
    #[test]
    fn closing_a_session_kills_a_shell_that_would_not_leave() {
        let terminals = Terminals::default();
        let (tx, rx) = mpsc::channel::<TerminalEvent>();
        let sink: EventSink = Arc::new(move |event| {
            let _ = tx.send(event);
        });
        let info = terminals
            .create_with(
                TerminalOptions {
                    cwd: None,
                    cols: 80,
                    rows: 24,
                    colors_enabled: true,
                    accent_hex: None,
                },
                sink,
                &ShellChoice {
                    program: "/bin/sh".into(),
                    args: vec![],
                    name: "sh".into(),
                },
            )
            .expect("spawn sh");
        terminals.write(&info.id, "sleep 60\r").expect("sleep");
        std::thread::sleep(Duration::from_millis(300));
        terminals.close_all();

        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        let mut exited = false;
        while std::time::Instant::now() < deadline && !exited {
            if let Ok(TerminalEvent::Exit { .. }) = rx.recv_timeout(Duration::from_millis(200)) {
                exited = true;
            }
        }
        assert!(
            exited,
            "the shell should have been killed, not left sleeping"
        );
    }
}
