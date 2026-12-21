//! A tiny static server for previews, and nothing more.
//!
//! HTML preview and Markdown images need relative paths to mean
//! something - `../assets/logo.png`, `./style.css` - and the honest way
//! to give them that is a real HTTP origin serving the project folder.
//! So Velora runs one, on `127.0.0.1` only, on a port the operating
//! system picks, behind a random token that is the first segment of
//! every URL.
//!
//! The token matters even on localhost. Any program on the machine -
//! and, through a browser, any website that guesses a port - can talk
//! to 127.0.0.1, so the port alone must not be the key to someone's
//! project. Without the token every request is a 404, which also keeps
//! the server from confirming that it exists.
//!
//! This is `std::net` and threads on purpose. The job is GET and HEAD
//! for files inside one folder; a web framework would bring an async
//! runtime, a router and a dependency tree to do it, and Velora's core
//! has stayed small by refusing exactly that trade. The one dependency
//! is `getrandom`, because the token has to come from the operating
//! system's random source and std doesn't offer one.

use crate::core::{canonical_root, display_root};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

/// Generous for images, fonts and the odd video, while still refusing
/// to stream something absurd. Files are copied through in chunks, so
/// this is a sanity bound, not a memory one.
const MAX_PREVIEW_BYTES: u64 = 256 * 1024 * 1024;
const MAX_REQUEST_BYTES: usize = 16 * 1024;
const MAX_CONNECTIONS: usize = 32;
const MAX_REQUEST_LOGS: usize = 200;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRequestLog {
    pub id: u64,
    pub method: String,
    pub path: String,
    pub status: u16,
}

#[derive(Default)]
struct RequestLogs {
    next_id: u64,
    entries: VecDeque<PreviewRequestLog>,
}

impl RequestLogs {
    fn push(&mut self, method: &str, path: &str, status: u16) {
        self.next_id = self.next_id.wrapping_add(1).max(1);
        self.entries.push_back(PreviewRequestLog {
            id: self.next_id,
            method: method.to_string(),
            path: path.to_string(),
            status,
        });
        while self.entries.len() > MAX_REQUEST_LOGS {
            self.entries.pop_front();
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PreviewServer {
    /// `http://127.0.0.1:<port>/<token>/` - token included, trailing
    /// slash included, so the interface only appends a relative path.
    pub base_url: String,
    pub port: u16,
}

struct Running {
    root_canonical: PathBuf,
    info: PreviewServer,
    stop: Arc<AtomicBool>,
    reload: Arc<ReloadSignal>,
    connections: Arc<Mutex<HashMap<usize, TcpStream>>>,
    request_logs: Arc<Mutex<RequestLogs>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

struct ReloadSignal {
    sequence: Mutex<u64>,
    changed: Condvar,
}

impl ReloadSignal {
    fn new() -> Self {
        Self {
            sequence: Mutex::new(0),
            changed: Condvar::new(),
        }
    }
    fn notify(&self) {
        let mut sequence = self
            .sequence
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        *sequence = sequence.wrapping_add(1);
        self.changed.notify_all();
    }
    fn wake(&self) {
        self.changed.notify_all();
    }
}

#[derive(Default)]
pub struct Preview {
    running: Mutex<Option<Running>>,
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0_u8; 24];
    getrandom::fill(&mut bytes)
        .map_err(|_| "Velora couldn't get randomness from the operating system, so it won't start a preview server without a proper token.".to_string())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

impl Preview {
    /// Start serving a project, or keep serving it if that's already
    /// happening. A different root replaces the old server outright -
    /// old listener closed, new token, new port - so a URL from the
    /// previous project can never quietly serve this one.
    pub fn start(&self, root: &str) -> Result<PreviewServer, String> {
        let root_canonical = canonical_root(root)?;
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(current) = running.as_ref()
            && current.root_canonical == root_canonical
        {
            return Ok(current.info.clone());
        }
        if let Some(previous) = running.take() {
            stop_running(previous);
        }

        // Port 0 lets the operating system choose a free one. Nothing
        // is configured, nothing collides with a dev server.
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .map_err(|error| format!("Velora could not open a preview port: {error}"))?;
        let port = listener
            .local_addr()
            .map_err(|error| format!("Velora could not read its preview port: {error}"))?
            .port();
        let token = new_token()?;
        let info = PreviewServer {
            base_url: format!("http://127.0.0.1:{port}/{token}/"),
            port,
        };

        let stop = Arc::new(AtomicBool::new(false));
        let reload = Arc::new(ReloadSignal::new());
        let connections = Arc::new(Mutex::new(HashMap::new()));
        let request_logs = Arc::new(Mutex::new(RequestLogs::default()));
        let next_connection = Arc::new(AtomicUsize::new(0));
        let thread = {
            let stop = Arc::clone(&stop);
            let reload = Arc::clone(&reload);
            let connections = Arc::clone(&connections);
            let request_logs = Arc::clone(&request_logs);
            let next_connection = Arc::clone(&next_connection);
            let root_display = PathBuf::from(display_root(root));
            let root_canonical = root_canonical.clone();
            std::thread::spawn(move || {
                let active = Arc::new(AtomicUsize::new(0));
                for stream in listener.incoming() {
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    let Ok(stream) = stream else { continue };
                    if active.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                        continue; // dropped, which closes it
                    }
                    active.fetch_add(1, Ordering::SeqCst);
                    let active = Arc::clone(&active);
                    let token = token.clone();
                    let root_display = root_display.clone();
                    let root_canonical = root_canonical.clone();
                    let reload = Arc::clone(&reload);
                    let stop = Arc::clone(&stop);
                    let connections = Arc::clone(&connections);
                    let request_logs = Arc::clone(&request_logs);
                    let connection_id = next_connection.fetch_add(1, Ordering::Relaxed);
                    if let Ok(tracked) = stream.try_clone() {
                        connections
                            .lock()
                            .unwrap_or_else(|error| error.into_inner())
                            .insert(connection_id, tracked);
                    }
                    std::thread::spawn(move || {
                        let _ = handle(
                            stream,
                            &token,
                            &root_display,
                            &root_canonical,
                            &reload,
                            &stop,
                            &request_logs,
                        );
                        connections
                            .lock()
                            .unwrap_or_else(|error| error.into_inner())
                            .remove(&connection_id);
                        active.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                // The listener drops here, which frees the port.
            })
        };

        *running = Some(Running {
            root_canonical,
            info: info.clone(),
            stop,
            reload,
            connections,
            request_logs,
            thread: Some(thread),
        });
        Ok(info)
    }

    pub fn stop(&self) {
        if let Some(previous) = self
            .running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
        {
            stop_running(previous);
        }
    }

    pub fn reload(&self) {
        if let Some(running) = self
            .running
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_ref()
        {
            running.reload.notify();
        }
    }

    pub fn request_logs(&self, since: u64) -> Vec<PreviewRequestLog> {
        self.running
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_ref()
            .map(|running| {
                running
                    .request_logs
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .entries
                    .iter()
                    .filter(|entry| entry.id > since)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    }
}

fn stop_running(mut previous: Running) {
    previous.stop.store(true, Ordering::SeqCst);
    previous.reload.wake();
    for stream in previous
        .connections
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .values()
    {
        let _ = stream.shutdown(std::net::Shutdown::Both);
    }
    // The accept loop is blocked in incoming(); one connection to
    // ourselves wakes it so it can see the flag and leave. Connection
    // threads are short-lived and timed, so nothing here can keep the
    // application alive past its exit.
    let _ = TcpStream::connect(("127.0.0.1", previous.info.port));
    if let Some(thread) = previous.thread.take() {
        let _ = thread.join();
    }
}

// ---------------------------------------------------------------------------
// One request
// ---------------------------------------------------------------------------

fn read_request_head(stream: &mut TcpStream) -> Option<String> {
    let mut buffer = Vec::new();
    let mut chunk = [0_u8; 2_048];
    loop {
        if buffer.windows(4).any(|w| w == b"\r\n\r\n") || buffer.len() >= MAX_REQUEST_BYTES {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(read) => buffer.extend_from_slice(&chunk[..read]),
        }
    }
    let text = String::from_utf8_lossy(&buffer).into_owned();
    text.lines().next().map(str::to_string)
}

fn respond(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8], head_only: bool) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    if !head_only {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn not_found(stream: &mut TcpStream, head_only: bool) {
    // One answer for a wrong token, a missing file and a path that
    // tried to leave: the server confirms nothing it doesn't have to.
    respond(
        stream,
        "404 Not Found",
        "text/plain; charset=utf-8",
        b"Not found.\n",
        head_only,
    );
}

/// Percent-decoding for a URL path. `+` stays a plus - that rule is for
/// query strings, and files do have pluses in their names.
fn percent_decode(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = path.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    if out.contains(&0) {
        return None;
    }
    String::from_utf8(out).ok()
}

fn content_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        // text/javascript, because nosniff plus a module script means
        // the type has to be one browsers accept for modules.
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "md" | "markdown" => "text/markdown; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

/// Turn a URL path into a file inside the project, or nothing.
///
/// The token must be the first segment, every later component must be
/// ordinary, and the canonical target must live inside the canonical
/// root - the same rule as every other command, so `..`, encoded
/// variants of it, and symlinks pointing out all end at the same 404.
/// A folder serves its `index.html` when it has one and is otherwise
/// simply not found; there is no listing to leak a project's shape.
enum Resolved {
    File(PathBuf),
    /// A folder asked for without its trailing slash. Redirecting
    /// matters: relative links inside the page resolve against the
    /// URL, so `/docs` would look for styles in the wrong place.
    AddSlash,
}

fn resolve(
    token: &str,
    root_display: &Path,
    root_canonical: &Path,
    url_path: &str,
) -> Option<Resolved> {
    let decoded = percent_decode(url_path)?;
    let mut segments = decoded.split('/').filter(|segment| !segment.is_empty());
    if segments.next()? != token {
        return None;
    }
    let mut target = root_display.to_path_buf();
    for segment in segments {
        // One segment at a time, so a decoded %2F or a backslash can't
        // smuggle in structure the component check didn't see.
        if segment.contains('\\') {
            return None;
        }
        let mut components = Path::new(segment).components();
        match (components.next(), components.next()) {
            (Some(Component::Normal(part)), None) => target.push(part),
            (Some(Component::CurDir), None) => {}
            _ => return None,
        }
    }

    let resolved = fs::canonicalize(&target).ok()?;
    if !resolved.starts_with(root_canonical) {
        return None;
    }
    if resolved.is_dir() {
        if !url_path.ends_with('/') {
            return Some(Resolved::AddSlash);
        }
        let index = fs::canonicalize(resolved.join("index.html")).ok()?;
        // index.html could itself be a symlink out of the project.
        return (index.starts_with(root_canonical) && index.is_file())
            .then_some(Resolved::File(index));
    }
    resolved.is_file().then_some(Resolved::File(resolved))
}

fn handle(
    mut stream: TcpStream,
    token: &str,
    root_display: &Path,
    root_canonical: &Path,
    reload: &ReloadSignal,
    stop: &AtomicBool,
    request_logs: &Mutex<RequestLogs>,
) -> std::io::Result<()> {
    let result = serve(
        &mut stream,
        token,
        root_display,
        root_canonical,
        reload,
        stop,
        request_logs,
    );
    // Close politely. Dropping the socket straight after the last write
    // is fine on Linux, but Windows may answer the client with a reset
    // (10054) instead of a clean end of stream, and a reader that is
    // still draining the response sees an error where the response
    // actually arrived whole. Flushing and shutting down the write side
    // sends a proper FIN, and the tracked clone in `connections` can't
    // hold the connection open past it.
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Write);
    result
}

fn serve(
    stream: &mut TcpStream,
    token: &str,
    root_display: &Path,
    root_canonical: &Path,
    reload: &ReloadSignal,
    stop: &AtomicBool,
    request_logs: &Mutex<RequestLogs>,
) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    let Some(request_line) = read_request_head(stream) else {
        return Ok(());
    };
    let mut parts = request_line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        record_request(request_logs, "?", "/", 404);
        not_found(stream, false);
        return Ok(());
    };
    let url_path = target.split(['?', '#']).next().unwrap_or_default();
    let request_path = url_path.strip_prefix(&format!("/{token}")).unwrap_or("/");
    let request_path = if request_path.is_empty() {
        "/"
    } else {
        request_path
    };
    let record = |status| record_request(request_logs, method, request_path, status);
    if percent_decode(url_path)
        .and_then(|path| {
            path.split('/')
                .find(|segment| !segment.is_empty())
                .map(str::to_string)
        })
        .as_deref()
        != Some(token)
    {
        record(404);
        not_found(stream, method == "HEAD");
        return Ok(());
    }
    let head_only = match method {
        "GET" => false,
        "HEAD" => true,
        _ => {
            record(405);
            respond(
                stream,
                "405 Method Not Allowed",
                "text/plain; charset=utf-8",
                b"Velora's preview server only serves GET and HEAD.\n",
                false,
            );
            return Ok(());
        }
    };

    // Query strings carry cache-busters, not meaning; no-store already
    // does that job, so the path is all that counts.
    let route = url_path.trim_matches('/').split('/').collect::<Vec<_>>();
    if route.len() == 3 && route[0] == token && route[1] == "__velora" && route[2] == "reload" {
        let since = target
            .split_once("since=")
            .and_then(|(_, value)| value.split('&').next())
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(-1);
        let mut sequence = reload
            .sequence
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if (*sequence as i64) <= since && !stop.load(Ordering::SeqCst) {
            let waited =
                reload
                    .changed
                    .wait_timeout_while(sequence, Duration::from_secs(20), |current| {
                        (*current as i64) <= since && !stop.load(Ordering::SeqCst)
                    });
            sequence = waited.unwrap_or_else(|error| error.into_inner()).0;
        }
        let body = sequence.to_string();
        respond(
            stream,
            "200 OK",
            "text/plain; charset=utf-8",
            body.as_bytes(),
            head_only,
        );
        record(200);
        return Ok(());
    }
    let file = match resolve(token, root_display, root_canonical, url_path) {
        Some(Resolved::File(file)) => file,
        Some(Resolved::AddSlash) => {
            record(301);
            let header = format!(
                "HTTP/1.1 301 Moved Permanently\r\nLocation: {url_path}/\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(header.as_bytes())?;
            return stream.flush();
        }
        None => {
            record(404);
            not_found(stream, head_only);
            return Ok(());
        }
    };
    let metadata = match fs::metadata(&file) {
        Ok(metadata) if metadata.len() <= MAX_PREVIEW_BYTES => metadata,
        _ => {
            record(404);
            not_found(stream, head_only);
            return Ok(());
        }
    };

    let mut html = None;
    if content_type(&file).starts_with("text/html")
        && metadata.len() <= 5 * 1024 * 1024
        && let Ok(mut contents) = fs::read(&file)
    {
        let marker = b"<!-- velora-live-reload -->";
        if !contents
            .windows(marker.len())
            .any(|window| window == marker)
        {
            let client = r#"<!-- velora-live-reload --><script>(()=>{if(document.documentElement.hasAttribute('data-server-no-reload'))return;const base=location.pathname.replace(/[^/]*$/, '');let seq=-1;const key='velora-preview-scroll:'+location.pathname;try{const saved=sessionStorage.getItem(key);if(saved){sessionStorage.removeItem(key);addEventListener('load',()=>scrollTo(0,Number(saved)),{once:true})}}catch{}async function poll(){try{const r=await fetch(base+'__velora/reload?since='+seq,{cache:'no-store'});const n=Number(await r.text());if(seq>=0&&n!==seq){try{sessionStorage.setItem(key,String(scrollY))}catch{}location.reload();return}seq=n}catch{}setTimeout(poll,400)}poll()})();</script>"#;
            let insert = contents
                .windows(7)
                .rposition(|window| window.eq_ignore_ascii_case(b"</body>"));
            if let Some(index) = insert {
                contents.splice(index..index, client.as_bytes().iter().copied());
            } else {
                contents.extend_from_slice(client.as_bytes());
            }
        }
        html = Some(contents);
    }
    let length = html
        .as_ref()
        .map_or(metadata.len(), |contents| contents.len() as u64);
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        content_type(&file),
        length
    );
    stream.write_all(header.as_bytes())?;
    if !head_only {
        // Streamed, not loaded: a 40 MB image costs a buffer, not 40 MB.
        if let Some(contents) = html {
            stream.write_all(&contents)?;
        } else {
            let mut contents = fs::File::open(&file)?;
            std::io::copy(&mut contents, stream)?;
        }
    }
    stream.flush()?;
    record(200);
    Ok(())
}

fn record_request(logs: &Mutex<RequestLogs>, method: &str, path: &str, status: u16) {
    logs.lock()
        .unwrap_or_else(|error| error.into_inner())
        .push(method, path, status);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tests::TempProject;

    /// Raw HTTP over a TcpStream, so the tests need no client dependency
    /// and see exactly what a browser would.
    fn request(port: u16, method: &str, path: &str) -> (String, Vec<u8>) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        write!(
            stream,
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        // Read the head, then exactly the body the head promised.
        // `read_to_end` also waits on how the connection closes, and
        // Windows sometimes closes with a reset after the response has
        // already arrived whole, which failed these tests on CI while
        // Linux stayed quiet. Content-Length is the actual contract.
        let mut raw = Vec::new();
        let mut chunk = [0_u8; 4096];
        let head_end = loop {
            if let Some(at) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                break at + 4;
            }
            let read = stream.read(&mut chunk).expect("read head");
            assert!(read > 0, "connection closed before the head arrived");
            raw.extend_from_slice(&chunk[..read]);
        };
        let length = String::from_utf8_lossy(&raw[..head_end])
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.eq_ignore_ascii_case("content-length")
                    .then(|| value.trim().parse::<usize>().ok())?
            })
            .unwrap_or(0);
        while raw.len() < head_end + length {
            match stream.read(&mut chunk) {
                Ok(0) => break,
                Ok(read) => raw.extend_from_slice(&chunk[..read]),
                Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => break,
                Err(error) => panic!("read body: {error}"),
            }
        }
        raw.truncate(head_end + length);
        let split = raw
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .map(|at| at + 4)
            .unwrap_or(raw.len());
        (
            String::from_utf8_lossy(&raw[..split]).into_owned(),
            raw[split..].to_vec(),
        )
    }

    fn token_path(info: &PreviewServer, relative: &str) -> String {
        // baseUrl is http://127.0.0.1:port/token/ ; the path is from the
        // third slash onward.
        let after_scheme = info.base_url.split_once("://").unwrap().1;
        let slash = after_scheme.find('/').unwrap();
        format!("{}{}", &after_scheme[slash..], relative)
    }

    #[test]
    fn files_serve_with_their_types_and_no_caching() {
        let project = TempProject::new();
        project.write("index.html", b"<h1>hi</h1>");
        project.write("css/site.css", b"body{}");
        project.write("app.mjs", b"export {}");
        project.write("logo.svg", b"<svg/>");
        project.write("photo.png", &[0x89, b'P', b'N', b'G']);
        let preview = Preview::default();
        let info = preview.start(&project.root()).expect("start");
        assert!(info.base_url.starts_with("http://127.0.0.1:"));
        assert!(info.base_url.ends_with('/'));

        for (path, kind) in [
            ("index.html", "text/html"),
            ("css/site.css", "text/css"),
            ("app.mjs", "text/javascript"),
            ("logo.svg", "image/svg+xml"),
            ("photo.png", "image/png"),
        ] {
            let (head, body) = request(info.port, "GET", &token_path(&info, path));
            assert!(head.contains("200 OK"), "{path}: {head}");
            assert!(head.contains(kind), "{path}: {head}");
            assert!(head.contains("Cache-Control: no-store"), "{path}");
            assert!(!body.is_empty(), "{path}");
        }

        // Reload-on-save: the second read is the new file.
        project.write("index.html", b"<h1>changed</h1>");
        let (_, body) = request(info.port, "GET", &token_path(&info, "index.html?v=2"));
        assert!(body.starts_with(b"<h1>changed</h1>"));

        // HEAD answers with headers only.
        let (head, body) = request(info.port, "HEAD", &token_path(&info, "index.html"));
        assert!(head.contains("Content-Length:"), "{head}");
        assert!(body.is_empty());

        let (head, _) = request(info.port, "POST", &token_path(&info, "index.html"));
        assert!(head.contains("405"), "{head}");
        let logs = preview.request_logs(0);
        assert!(logs.len() >= 8);
        assert!(logs.iter().any(|entry| {
            entry.method == "GET" && entry.path == "/css/site.css" && entry.status == 200
        }));
        assert!(
            logs.iter()
                .any(|entry| entry.method == "POST" && entry.status == 405)
        );
        preview.stop();
    }

    #[test]
    fn the_token_and_the_project_boundary_are_both_real() {
        let project = TempProject::new();
        project.write("index.html", b"<h1>hi</h1>");
        project.write("sub/page.html", b"page");
        let outside = TempProject::new();
        outside.write("secret.txt", b"private");
        let preview = Preview::default();
        let info = preview.start(&project.root()).expect("start");

        for path in [
            "/index.html".to_string(),
            "/wrongtoken/index.html".to_string(),
            "/".to_string(),
            token_path(&info, "../secret.txt"),
            token_path(&info, "sub/../../secret.txt"),
            token_path(&info, "%2e%2e/secret.txt"),
            token_path(&info, "..%2fsecret.txt"),
            token_path(&info, "missing.html"),
            token_path(&info, "sub/"), // a folder with no index, no listing
        ] {
            let (head, body) = request(info.port, "GET", &path);
            assert!(head.contains("404"), "{path}: {head}");
            assert!(
                !String::from_utf8_lossy(&body).contains("private"),
                "{path}"
            );
        }
        preview.stop();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_cannot_smuggle_files_in() {
        let project = TempProject::new();
        project.write("index.html", b"hi");
        let outside = TempProject::new();
        let secret = outside.write("secret.txt", b"private");
        std::os::unix::fs::symlink(&secret, project.0.join("linked.txt")).unwrap();
        std::os::unix::fs::symlink(&outside.0, project.0.join("linked-dir")).unwrap();
        let preview = Preview::default();
        let info = preview.start(&project.root()).expect("start");
        for path in ["linked.txt", "linked-dir/secret.txt"] {
            let (head, _) = request(info.port, "GET", &token_path(&info, path));
            assert!(head.contains("404"), "{path}: {head}");
        }
        preview.stop();
    }

    #[test]
    fn folders_serve_their_index_and_names_decode() {
        let project = TempProject::new();
        project.write("index.html", b"root page");
        project.write("docs/index.html", b"docs page");
        project.write("my file + notes.md", b"# notes");
        let preview = Preview::default();
        let info = preview.start(&project.root()).expect("start");

        let (_, body) = request(info.port, "GET", &token_path(&info, ""));
        assert!(body.starts_with(b"root page"));
        let (_, body) = request(info.port, "GET", &token_path(&info, "docs/"));
        assert!(body.starts_with(b"docs page"));
        // Without the slash, a redirect keeps relative links honest.
        let (head, _) = request(info.port, "GET", &token_path(&info, "docs"));
        assert!(head.contains("301"), "{head}");
        assert!(head.contains("/docs/"), "{head}");
        let (head, body) = request(
            info.port,
            "GET",
            &token_path(&info, "my%20file%20+%20notes.md"),
        );
        assert!(head.contains("text/markdown"), "{head}");
        assert_eq!(body, b"# notes");
        preview.stop();
    }

    #[test]
    fn reload_route_is_token_guarded_and_html_injection_stays_in_memory() {
        let project = TempProject::new();
        let original = b"<!doctype html><html><body><h1>Velora</h1></body></html>";
        project.write("index.html", original);
        project.write("style.css", b"body { color: red; }");
        let preview = Preview::default();
        let info = preview.start(&project.root()).expect("start");
        let (_, html) = request(info.port, "GET", &token_path(&info, "index.html"));
        let html = String::from_utf8(html).unwrap();
        assert_eq!(html.matches("velora-live-reload").count(), 1);
        assert!(html.contains("__velora/reload"));
        assert_eq!(fs::read(project.0.join("index.html")).unwrap(), original);
        let (_, css) = request(info.port, "GET", &token_path(&info, "style.css"));
        assert!(!String::from_utf8_lossy(&css).contains("velora-live-reload"));
        let (authorized, _) = request(info.port, "GET", &token_path(&info, "__velora/reload"));
        assert!(authorized.contains("200 OK"));
        let (unauthorized, _) = request(info.port, "GET", "/wrongtoken/__velora/reload");
        assert!(unauthorized.contains("404"));
        preview.reload();
        let (_, sequence) = request(info.port, "GET", &token_path(&info, "__velora/reload"));
        assert_eq!(sequence, b"1");
        let port = info.port;
        let long_poll_path = format!("{}?since=1", token_path(&info, "__velora/reload"));
        let waiting = std::thread::spawn(move || request(port, "GET", &long_poll_path));
        std::thread::sleep(Duration::from_millis(60));
        preview.reload();
        let (_, sequence) = waiting.join().unwrap();
        assert_eq!(sequence, b"2");
        let logs = preview.request_logs(0);
        assert!(logs.iter().any(|entry| {
            entry.method == "GET" && entry.path == "/index.html" && entry.status == 200
        }));
        assert!(logs.iter().any(|entry| entry.status == 404));
        preview.stop();
    }

    #[test]
    fn request_logs_are_bounded_and_can_be_read_incrementally() {
        let mut logs = RequestLogs::default();
        for _ in 0..(MAX_REQUEST_LOGS + 20) {
            logs.push("GET", "/asset.css", 200);
        }
        assert_eq!(logs.entries.len(), MAX_REQUEST_LOGS);
        let first_id = logs.entries.front().unwrap().id;
        assert_eq!(first_id, 21);
        let newer = logs.entries.iter().filter(|entry| entry.id > 220).count();
        assert_eq!(newer, 0);
        assert_eq!(logs.entries.back().unwrap().id, 220);
    }

    #[test]
    fn starting_twice_is_idempotent_and_a_new_root_replaces() {
        let first = TempProject::new();
        first.write("index.html", b"first");
        let second = TempProject::new();
        second.write("index.html", b"second");
        let preview = Preview::default();

        let info = preview.start(&first.root()).expect("start");
        let again = preview.start(&first.root()).expect("start again");
        assert_eq!(info.base_url, again.base_url);

        let moved = preview.start(&second.root()).expect("new root");
        assert_ne!(info.base_url, moved.base_url);
        let (_, body) = request(moved.port, "GET", &token_path(&moved, "index.html"));
        assert!(body.starts_with(b"second"));
        // The old listener is really gone, not just forgotten. (The port
        // could in principle be reused by the new server; only assert
        // when it wasn't.)
        if moved.port != info.port {
            assert!(TcpStream::connect(("127.0.0.1", info.port)).is_err());
        }
        preview.stop();
        preview.stop(); // stopping twice is fine
    }
}
