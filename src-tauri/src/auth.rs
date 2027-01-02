//! GitHub sign-in, the way a desktop editor should do it.
//!
//! Velora uses GitHub's OAuth device flow: the app asks GitHub for a
//! short code, the person types that code at github.com/login/device
//! and approves, and Velora polls until GitHub hands over a token.
//! No password is ever typed into Velora, and there is no client
//! secret in the app - device flow doesn't need one.
//!
//! The token lives in exactly one place: the operating system's
//! credential store (Windows Credential Manager, macOS Keychain, the
//! Linux Secret Service). It is never written to a file, never put in
//! `.git/config` or a remote URL, never logged, and never sent
//! anywhere except api.github.com. Signing out deletes it.
//!
//! Git transport (push/pull/fetch) still goes through the system
//! git's own credentials. Passing Velora's token to git would mean
//! either putting it in a process argument, a config value or a URL -
//! all places it could leak into logs and screenshots - so Velora
//! doesn't. Sign-in gates the actions and powers the GitHub features;
//! transport stays git's business, and the panel says so plainly.
//!
//! The public profile (login, name, avatar) is cached in a second
//! credential-store entry next to the token. It is not a secret; it
//! exists so reopening Velora offline still shows who is signed in
//! instead of demanding a fresh sign-in whenever GitHub cannot be
//! reached to confirm the token. Only a 401 from GitHub, or signing
//! out, deletes token and profile together.
//!
//! If the GitHub CLI (`gh`) is installed and already signed in,
//! Velora recognises that sign-in too. It asks `gh` who is signed in
//! and never reads or copies gh's token.

use crate::core::hide_console;
use serde::{Deserialize, Serialize};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

/// ------------------------------------------------------------------
/// ADIL: paste the OAuth App client ID here.
///
/// Create it at GitHub → Settings → Developer settings → OAuth Apps →
/// New OAuth App. Application name "Velora", homepage
/// https://velora-website-rho-three.vercel.app, authorization callback
/// URL anything (device flow doesn't use it - the homepage again is
/// fine). Then open the app's settings and enable **Device flow**.
/// Copy the Client ID (it is public and safe to ship) into the string
/// below. Full steps: docs/github-sign-in.md.
/// ------------------------------------------------------------------
pub const GITHUB_CLIENT_ID: &str = "Ov23liN4BSoir4z7zcqr";

/// The minimum Velora asks GitHub for: `repo` so private repositories
/// and pushes work, `read:user` so the studio can show who is signed
/// in. Nothing else.
const SCOPES: &str = "repo read:user";
const KEYRING_SERVICE: &str = "com.arqyon.velora";
const KEYRING_USER: &str = "github-token";
const KEYRING_PROFILE_USER: &str = "github-profile";
const USER_AGENT: &str = "Velora-IDE";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GithubProfile {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub email: Option<String>,
    /// The address commits should carry when the profile email is
    /// private: GitHub's noreply form, derived from the account id.
    pub noreply_email: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AuthState {
    /// False until Adil pastes the OAuth App client ID above.
    pub configured: bool,
    pub signed_in: bool,
    pub profile: Option<GithubProfile>,
    /// "velora" when the token is Velora's own, "gh" when the sign-in
    /// belongs to the GitHub CLI.
    pub source: Option<String>,
    pub gh_available: bool,
    /// Why a saved sign-in could not be confirmed, when that happens.
    /// The token is kept unless GitHub itself rejects it.
    pub note: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStart {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DevicePoll {
    /// "pending", "slow-down", "authorized", "expired", "denied".
    pub status: String,
    pub profile: Option<GithubProfile>,
    /// Seconds to wait before polling again.
    pub interval: u64,
}

/// Managed state: the pending device code (kept in Rust, never sent
/// to the interface) and the cached profile, so checking the gate on
/// every git action doesn't mean a network call every time.
#[derive(Default)]
pub struct Auth {
    pending: Mutex<Option<PendingDevice>>,
    cached: Mutex<Option<(GithubProfile, String)>>,
    note: Mutex<Option<String>>,
}

struct PendingDevice {
    device_code: String,
    interval: u64,
}

// ---------------------------------------------------------------------------
// Token storage
// ---------------------------------------------------------------------------

trait TokenStore {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, token: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

struct KeyringStore;

impl KeyringStore {
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|error| {
            format!("Velora could not reach the operating system's credential store: {error}")
        })
    }
}

impl TokenStore for KeyringStore {
    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(token) if !token.is_empty() => Ok(Some(token)),
            Ok(_) => Ok(None),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(format!(
                "Velora could not read its saved GitHub sign-in: {error}"
            )),
        }
    }

    fn set(&self, token: &str) -> Result<(), String> {
        Self::entry()?
            .set_password(token)
            .map_err(|error| format!("Velora could not save the GitHub sign-in: {error}"))
    }

    fn delete(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!(
                "Velora could not remove the saved GitHub sign-in: {error}"
            )),
        }
    }
}

/// The cached public profile, stored beside the token. Reading it
/// never proves the token still works - it only says who signed in
/// last time, which is exactly what an offline reopen needs.
fn cached_profile() -> Option<GithubProfile> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_PROFILE_USER).ok()?;
    let raw = entry.get_password().ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_cached_profile(profile: &GithubProfile) {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_PROFILE_USER)
        && let Ok(raw) = serde_json::to_string(profile)
    {
        let _ = entry.set_password(&raw);
    }
}

fn delete_cached_profile() {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_PROFILE_USER) {
        let _ = entry.delete_credential();
    }
}

// ---------------------------------------------------------------------------
// GitHub HTTP
// ---------------------------------------------------------------------------

fn http() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| format!("Velora could not start its GitHub connection: {error}"))
}

#[derive(Deserialize)]
struct DeviceCodeResponse {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Deserialize)]
struct ProfileResponse {
    id: u64,
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
    email: Option<String>,
}

impl From<ProfileResponse> for GithubProfile {
    fn from(raw: ProfileResponse) -> Self {
        GithubProfile {
            noreply_email: format!("{}+{}@users.noreply.github.com", raw.id, raw.login),
            login: raw.login,
            name: raw.name.filter(|value| !value.trim().is_empty()),
            avatar_url: raw.avatar_url,
            email: raw.email.filter(|value| !value.trim().is_empty()),
        }
    }
}

/// Why asking GitHub who is signed in failed. Only `Rejected` means
/// the saved token is dead. Everything else - no network yet at
/// startup, a timeout, a rate limit, a GitHub 5xx - is transient and
/// must never cost the person their sign-in.
#[derive(Debug, PartialEq)]
enum ProfileError {
    Rejected,
    Transient(String),
}

impl ProfileError {
    fn message(&self) -> String {
        match self {
            ProfileError::Rejected => {
                "GitHub no longer accepts the saved sign-in. Sign in again.".to_string()
            }
            ProfileError::Transient(message) => message.clone(),
        }
    }
}

/// Only 401 proves GitHub rejects the token itself.
fn profile_error_for_status(status: reqwest::StatusCode) -> Option<ProfileError> {
    if status == reqwest::StatusCode::UNAUTHORIZED {
        Some(ProfileError::Rejected)
    } else if status.is_success() {
        None
    } else {
        Some(ProfileError::Transient(format!(
            "GitHub answered {status} when Velora asked who is signed in."
        )))
    }
}

fn fetch_profile(token: &str) -> Result<GithubProfile, ProfileError> {
    let response = http()
        .map_err(ProfileError::Transient)?
        .get("https://api.github.com/user")
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .map_err(|error| {
            ProfileError::Transient(format!("Velora could not reach GitHub: {error}"))
        })?;
    if let Some(error) = profile_error_for_status(response.status()) {
        return Err(error);
    }
    let raw: ProfileResponse = response.json().map_err(|error| {
        ProfileError::Transient(format!(
            "GitHub's answer was not what Velora expected: {error}"
        ))
    })?;
    Ok(raw.into())
}

/// What one poll of the token endpoint means. Kept separate from the
/// HTTP call so the states are testable without a network.
#[derive(Debug, PartialEq)]
enum PollOutcome {
    Pending,
    SlowDown,
    Authorized(String),
    Expired,
    Denied,
    Failed(String),
}

fn classify_poll(response: &TokenResponse) -> PollOutcome {
    if let Some(token) = &response.access_token
        && !token.is_empty()
    {
        return PollOutcome::Authorized(token.clone());
    }
    match response.error.as_deref() {
        Some("authorization_pending") => PollOutcome::Pending,
        Some("slow_down") => PollOutcome::SlowDown,
        Some("expired_token") => PollOutcome::Expired,
        Some("access_denied") => PollOutcome::Denied,
        Some(other) => PollOutcome::Failed(
            response
                .error_description
                .clone()
                .unwrap_or_else(|| format!("GitHub refused the sign-in ({other}).")),
        ),
        None => PollOutcome::Failed(
            "GitHub's answer was not what Velora expected. Try signing in again.".to_string(),
        ),
    }
}

/// What GitHub's refusal to start device flow means, in plain words.
/// Kept separate from HTTP so it is testable. The common case is the
/// OAuth App existing but Device Flow not being enabled on it.
fn device_start_error(status: u16, body: Option<&TokenResponse>) -> String {
    match body.and_then(|b| b.error.as_deref()) {
        Some("device_flow_disabled") => "GitHub refused the sign-in code because Device Flow is not enabled on Velora's OAuth App. On GitHub: Settings, Developer settings, OAuth Apps, Velora, tick Enable Device Flow, then try again.".to_string(),
        Some("incorrect_client_credentials") | Some("invalid_client") => "GitHub does not recognise Velora's OAuth App client ID. Check GITHUB_CLIENT_ID in src-tauri/src/auth.rs matches the Client ID on GitHub.".to_string(),
        Some(other) => body
            .and_then(|b| b.error_description.clone())
            .unwrap_or_else(|| format!("GitHub refused the sign-in code ({other}).")),
        None => format!(
            "GitHub answered {status} when Velora asked for a sign-in code. Check the OAuth App has Device Flow enabled, then try again."
        ),
    }
}

// ---------------------------------------------------------------------------
// The GitHub CLI, when it is already signed in
// ---------------------------------------------------------------------------

/// Run `gh` with a hard deadline. `gh api user` talks to the network
/// and can stall on a credential prompt; without a timeout that one
/// subprocess kept the whole sign-in card on "Checking…" forever.
fn run_gh(args: &[&str], deadline: Duration) -> Option<String> {
    let mut command = Command::new("gh");
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env("GH_PROMPT_DISABLED", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    hide_console(&mut command);
    let mut child = command.spawn().ok()?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut out = String::new();
                if let Some(mut stdout) = child.stdout.take() {
                    use std::io::Read;
                    let _ = stdout.read_to_string(&mut out);
                }
                return Some(out);
            }
            Ok(None) => {
                if started.elapsed() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return None,
        }
    }
}

fn gh_profile() -> Option<GithubProfile> {
    // `gh api user` uses gh's own token; Velora only ever sees the
    // public profile it prints.
    let raw = run_gh(&["api", "user"], Duration::from_secs(6))?;
    let parsed: ProfileResponse = serde_json::from_str(&raw).ok()?;
    Some(parsed.into())
}

fn gh_available() -> bool {
    run_gh(&["--version"], Duration::from_secs(3)).is_some()
}

// ---------------------------------------------------------------------------
// The public surface
// ---------------------------------------------------------------------------

fn configured() -> bool {
    !GITHUB_CLIENT_ID.trim().is_empty()
}

impl Auth {
    fn cache(&self, profile: GithubProfile, source: &str) {
        if let Ok(mut cached) = self.cached.lock() {
            *cached = Some((profile, source.to_string()));
        }
    }

    fn cached(&self) -> Option<(GithubProfile, String)> {
        self.cached.lock().ok().and_then(|cached| cached.clone())
    }

    fn clear_cache(&self) {
        if let Ok(mut cached) = self.cached.lock() {
            *cached = None;
        }
    }

    fn set_note(&self, note: Option<String>) {
        if let Ok(mut slot) = self.note.lock() {
            *slot = note;
        }
    }

    /// Who is signed in, from cache, Velora's token, or gh - in that
    /// order. A saved token is deleted only when GitHub itself
    /// rejects it (401). A transient failure - network not ready at
    /// startup, timeout, rate limit - keeps the token and leaves a
    /// note for the panel, so reopening Velora offline or on a slow
    /// connection never signs the person out.
    fn resolve(&self) -> Option<(GithubProfile, String)> {
        if let Some(found) = self.cached() {
            return Some(found);
        }
        match KeyringStore.get() {
            Ok(Some(token)) => match fetch_profile(&token) {
                Ok(profile) => {
                    self.set_note(None);
                    save_cached_profile(&profile);
                    self.cache(profile.clone(), "velora");
                    return Some((profile, "velora".to_string()));
                }
                Err(ProfileError::Rejected) => {
                    let _ = KeyringStore.delete();
                    delete_cached_profile();
                    self.set_note(Some(ProfileError::Rejected.message()));
                }
                Err(ProfileError::Transient(message)) => {
                    self.set_note(Some(format!(
                        "Signed in from your saved sign-in. Velora could not confirm it with GitHub just now: {message} Local Git works offline either way."
                    )));
                    // The token is still here; only confirmation
                    // failed. Show the saved profile as signed in
                    // rather than pretending nobody is.
                    if let Some(profile) = cached_profile() {
                        self.cache(profile.clone(), "velora");
                        return Some((profile, "velora".to_string()));
                    }
                }
            },
            Ok(None) => {}
            Err(message) => {
                self.set_note(Some(format!(
                    "Your saved GitHub sign-in could not be read just now, so it has been left untouched: {message}"
                )));
            }
        }
        if let Some(profile) = gh_profile() {
            self.cache(profile.clone(), "gh");
            return Some((profile, "gh".to_string()));
        }
        None
    }

    pub fn state(&self) -> AuthState {
        let found = self.resolve();
        AuthState {
            configured: configured(),
            signed_in: found.is_some(),
            profile: found.as_ref().map(|(profile, _)| profile.clone()),
            source: found.map(|(_, source)| source),
            gh_available: gh_available(),
            note: self.note.lock().ok().and_then(|note| note.clone()),
        }
    }

    /// The gate, for network actions only: push, pull, fetch and
    /// GitHub features. Local Git - commit, branch, merge, rebase,
    /// stash, remotes - never calls this; it works signed out and
    /// offline, the way git itself does.
    pub fn require_signed_in(&self, action: &str) -> Result<(), String> {
        if self.resolve().is_some() {
            return Ok(());
        }
        if configured() {
            Err(format!(
                "Sign in to GitHub before you {action}. Velora asks once, the token stays in your operating system's credential store, and your password never touches the app."
            ))
        } else {
            Err(format!(
                "Sign in to GitHub before you {action}. Sign-in is not configured in this build yet - the OAuth App client ID still needs pasting into src-tauri/src/auth.rs (docs/github-sign-in.md). Signing in with the GitHub CLI (`gh auth login`) also works."
            ))
        }
    }

    pub fn device_start(&self) -> Result<DeviceStart, String> {
        if !configured() {
            return Err(
                "GitHub sign-in is not configured in this build yet. The OAuth App client ID still needs pasting into src-tauri/src/auth.rs - see docs/github-sign-in.md. Signing in with the GitHub CLI (`gh auth login`) works today."
                    .to_string(),
            );
        }
        let response = http()?
            .post("https://github.com/login/device/code")
            .header("Accept", "application/json")
            .form(&[("client_id", GITHUB_CLIENT_ID), ("scope", SCOPES)])
            .send()
            .map_err(|error| format!("Velora could not reach GitHub: {error}"))?;
        if !response.status().is_success() {
            let status = response.status();
            let body: Option<TokenResponse> = response.json().ok();
            return Err(device_start_error(status.as_u16(), body.as_ref()));
        }
        let raw: DeviceCodeResponse = response
            .json()
            .map_err(|error| format!("GitHub's answer was not what Velora expected: {error}"))?;
        let start = DeviceStart {
            user_code: raw.user_code,
            verification_uri: raw.verification_uri,
            expires_in: raw.expires_in,
            interval: raw.interval.max(5),
        };
        if let Ok(mut pending) = self.pending.lock() {
            *pending = Some(PendingDevice {
                device_code: raw.device_code,
                interval: start.interval,
            });
        }
        Ok(start)
    }

    pub fn device_poll(&self) -> Result<DevicePoll, String> {
        let (device_code, interval) = {
            let pending = self
                .pending
                .lock()
                .map_err(|_| "Velora lost track of the sign-in. Start again.".to_string())?;
            match pending.as_ref() {
                Some(pending) => (pending.device_code.clone(), pending.interval),
                None => {
                    return Err("No sign-in is in progress. Start one first.".to_string());
                }
            }
        };
        let response = http()?
            .post("https://github.com/login/oauth/access_token")
            .header("Accept", "application/json")
            .form(&[
                ("client_id", GITHUB_CLIENT_ID),
                ("device_code", device_code.as_str()),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ])
            .send()
            .map_err(|error| format!("Velora could not reach GitHub: {error}"))?;
        let raw: TokenResponse = response
            .json()
            .map_err(|error| format!("GitHub's answer was not what Velora expected: {error}"))?;

        let finish = |status: &str, profile: Option<GithubProfile>, interval: u64| DevicePoll {
            status: status.to_string(),
            profile,
            interval,
        };
        match classify_poll(&raw) {
            PollOutcome::Pending => Ok(finish("pending", None, interval)),
            PollOutcome::SlowDown => {
                let slower = interval + 5;
                if let Ok(mut pending) = self.pending.lock()
                    && let Some(pending) = pending.as_mut()
                {
                    pending.interval = slower;
                }
                Ok(finish("slow-down", None, slower))
            }
            PollOutcome::Authorized(token) => {
                let profile = fetch_profile(&token).map_err(|error| error.message())?;
                KeyringStore.set(&token)?;
                save_cached_profile(&profile);
                self.cache(profile.clone(), "velora");
                if let Ok(mut pending) = self.pending.lock() {
                    *pending = None;
                }
                Ok(finish("authorized", Some(profile), interval))
            }
            PollOutcome::Expired => {
                if let Ok(mut pending) = self.pending.lock() {
                    *pending = None;
                }
                Ok(finish("expired", None, interval))
            }
            PollOutcome::Denied => {
                if let Ok(mut pending) = self.pending.lock() {
                    *pending = None;
                }
                Ok(finish("denied", None, interval))
            }
            PollOutcome::Failed(message) => Err(message),
        }
    }

    pub fn device_cancel(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            *pending = None;
        }
    }

    /// Deletes Velora's token. A gh sign-in belongs to gh, so that
    /// one is left alone and the returned state still shows it.
    pub fn sign_out(&self) -> Result<AuthState, String> {
        KeyringStore.delete()?;
        delete_cached_profile();
        self.clear_cache();
        self.set_note(None);
        self.device_cancel();
        Ok(self.state())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex as StdMutex;

    #[derive(Default)]
    struct MemoryStore(StdMutex<HashMap<String, String>>);

    impl TokenStore for MemoryStore {
        fn get(&self) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().get("token").cloned())
        }
        fn set(&self, token: &str) -> Result<(), String> {
            self.0
                .lock()
                .unwrap()
                .insert("token".to_string(), token.to_string());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            self.0.lock().unwrap().remove("token");
            Ok(())
        }
    }

    fn token_response(access_token: Option<&str>, error: Option<&str>) -> TokenResponse {
        TokenResponse {
            access_token: access_token.map(str::to_string),
            error: error.map(str::to_string),
            error_description: None,
        }
    }

    #[test]
    fn poll_states_are_classified_honestly() {
        assert_eq!(
            classify_poll(&token_response(None, Some("authorization_pending"))),
            PollOutcome::Pending
        );
        assert_eq!(
            classify_poll(&token_response(None, Some("slow_down"))),
            PollOutcome::SlowDown
        );
        assert_eq!(
            classify_poll(&token_response(None, Some("expired_token"))),
            PollOutcome::Expired
        );
        assert_eq!(
            classify_poll(&token_response(None, Some("access_denied"))),
            PollOutcome::Denied
        );
        assert_eq!(
            classify_poll(&token_response(Some("gho_example"), None)),
            PollOutcome::Authorized("gho_example".to_string())
        );
        assert!(matches!(
            classify_poll(&token_response(None, None)),
            PollOutcome::Failed(_)
        ));
        // An empty token is never a sign-in.
        assert!(matches!(
            classify_poll(&token_response(Some(""), None)),
            PollOutcome::Failed(_)
        ));
    }

    #[test]
    fn only_401_means_the_saved_token_is_dead() {
        assert_eq!(
            profile_error_for_status(reqwest::StatusCode::UNAUTHORIZED),
            Some(ProfileError::Rejected)
        );
        assert_eq!(profile_error_for_status(reqwest::StatusCode::OK), None);
        // Rate limits and GitHub outages are transient: the token
        // must survive them.
        for status in [
            reqwest::StatusCode::FORBIDDEN,
            reqwest::StatusCode::TOO_MANY_REQUESTS,
            reqwest::StatusCode::INTERNAL_SERVER_ERROR,
            reqwest::StatusCode::BAD_GATEWAY,
        ] {
            assert!(matches!(
                profile_error_for_status(status),
                Some(ProfileError::Transient(_))
            ));
        }
    }

    #[test]
    fn device_start_errors_are_named_honestly() {
        let disabled = TokenResponse {
            access_token: None,
            error: Some("device_flow_disabled".to_string()),
            error_description: None,
        };
        assert!(device_start_error(400, Some(&disabled)).contains("Enable Device Flow"));
        let bad_client = TokenResponse {
            access_token: None,
            error: Some("incorrect_client_credentials".to_string()),
            error_description: None,
        };
        assert!(device_start_error(401, Some(&bad_client)).contains("client ID"));
        assert!(device_start_error(404, None).contains("404"));
    }

    #[test]
    fn token_store_round_trips_and_deletes() {
        let store = MemoryStore::default();
        assert_eq!(store.get().unwrap(), None);
        store.set("gho_example").unwrap();
        assert_eq!(store.get().unwrap().as_deref(), Some("gho_example"));
        store.delete().unwrap();
        assert_eq!(store.get().unwrap(), None);
        // Deleting twice is fine; sign-out must not fail on it.
        store.delete().unwrap();
    }

    #[test]
    fn profile_derives_the_noreply_email() {
        let profile: GithubProfile = ProfileResponse {
            id: 42,
            login: "syedadilhassan".to_string(),
            name: Some("  ".to_string()),
            avatar_url: None,
            email: None,
        }
        .into();
        assert_eq!(
            profile.noreply_email,
            "42+syedadilhassan@users.noreply.github.com"
        );
        assert_eq!(profile.name, None);
    }

    #[test]
    fn cached_profile_round_trips_through_json() {
        let profile = GithubProfile {
            login: "syedadilhassan".to_string(),
            name: Some("Adil".to_string()),
            avatar_url: None,
            email: None,
            noreply_email: "42+syedadilhassan@users.noreply.github.com".to_string(),
        };
        let raw = serde_json::to_string(&profile).unwrap();
        let back: GithubProfile = serde_json::from_str(&raw).unwrap();
        assert_eq!(back, profile);
    }

    #[test]
    fn gate_refuses_when_nobody_is_signed_in() {
        // No cache, and this test machine has no Velora token or gh
        // sign-in to find. If it ever does, resolve() would succeed
        // and this assertion is the thing to revisit.
        let auth = Auth::default();
        if auth.resolve().is_none() {
            let message = auth.require_signed_in("push").unwrap_err();
            assert!(message.contains("Sign in to GitHub before you push"));
        }
    }
}
