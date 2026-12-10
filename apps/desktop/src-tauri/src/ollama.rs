//! Starting the local Ollama service for the user.
//!
//! Ollama is often not running: its menu-bar app does not start at login unless the user turns that on,
//! and quitting it stops the service, so the assistant's local models vanish without a word. When the
//! studio finds it stopped, it offers to start it. This looks for Ollama only in fixed, well-known places
//! (never a path from a page or a project), starts it with no arguments anyone else chose, and waits until
//! it answers.

use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Default URL where the studio talks to Ollama (`ai::PRESETS`).
pub const BASE: &str = "http://127.0.0.1:11434";
/// How long a start may take before the studio gives up waiting (the first start after an update is slow).
const WAIT: Duration = Duration::from_secs(40);
/// If opening the desktop app has not brought the server up after this long, fall back to `ollama serve`.
const APP_FALLBACK_AFTER: Duration = Duration::from_secs(12);

/// Resolves the Ollama base URL from `OLLAMA_HOST`, strictly keeping requests on loopback.
pub fn base_url_from(raw: Option<&str>) -> String {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return BASE.to_string();
    };
    let rest = s.strip_prefix("http://").unwrap_or(s).trim_end_matches('/');
    if rest.contains('/') || rest.contains('@') || rest.contains('?') || rest.contains('#') || rest.contains("://") {
        return BASE.to_string();
    }
    let (host, port) = if let Some(after) = rest.strip_prefix('[') {
        let Some((h, tail)) = after.split_once(']') else { return BASE.to_string() };
        let port = match tail {
            "" => 11434u16,
            t => match t.strip_prefix(':').and_then(|p| p.parse::<u16>().ok()).filter(|p| *p > 0) {
                Some(p) => p,
                None => return BASE.to_string(),
            },
        };
        (h, port)
    } else if let Some((h, p)) = rest.rsplit_once(':') {
        match p.parse::<u16>().ok().filter(|p| *p > 0) {
            Some(port) => (h, port),
            None => return BASE.to_string(),
        }
    } else {
        (rest, 11434u16)
    };
    let normalized = match host.to_ascii_lowercase().as_str() {
        "" | "0.0.0.0" | "127.0.0.1" => "127.0.0.1",
        "localhost" => "localhost",
        "::" | "::1" => "[::1]",
        _ => return BASE.to_string(),
    };
    format!("http://{normalized}:{port}")
}

/// Where the studio talks to Ollama, respecting loopback `OLLAMA_HOST` overrides.
pub fn base_url() -> String {
    base_url_from(std::env::var("OLLAMA_HOST").ok().as_deref())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Install {
    /// The desktop app (Ollama.app on macOS, `ollama app.exe` on Windows): opening it starts the service.
    App(PathBuf),
    /// Only the command-line program: `ollama serve` runs the service.
    Cli(PathBuf),
}

/// What `ollama_start` did, for the page.
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartOutcome {
    /// Ollama answers now.
    pub running: bool,
    /// It was already running; nothing was started.
    pub already: bool,
    pub message: String,
}

/// The places Ollama installs itself, in the order to try them.
pub fn candidates(home: Option<&Path>, local_app_data: Option<&Path>) -> Vec<Install> {
    let mut out = vec![];
    if cfg!(target_os = "macos") {
        out.push(Install::App(PathBuf::from("/Applications/Ollama.app")));
        if let Some(h) = home {
            out.push(Install::App(h.join("Applications/Ollama.app")));
        }
        out.push(Install::Cli(PathBuf::from("/opt/homebrew/bin/ollama")));
        out.push(Install::Cli(PathBuf::from("/usr/local/bin/ollama")));
        out.push(Install::Cli(PathBuf::from("/Applications/Ollama.app/Contents/Resources/ollama")));
        if let Some(h) = home {
            out.push(Install::Cli(h.join("Applications/Ollama.app/Contents/Resources/ollama")));
        }
    } else if cfg!(target_os = "windows") {
        if let Some(l) = local_app_data {
            out.push(Install::App(l.join("Programs\\Ollama\\ollama app.exe")));
            out.push(Install::Cli(l.join("Programs\\Ollama\\ollama.exe")));
        }
    } else {
        out.push(Install::Cli(PathBuf::from("/usr/local/bin/ollama")));
        out.push(Install::Cli(PathBuf::from("/usr/bin/ollama")));
        if let Some(h) = home {
            out.push(Install::Cli(h.join(".local/bin/ollama")));
        }
    }
    out
}

fn present(i: &Install) -> bool {
    match i {
        // An app bundle is a folder with the program inside.
        Install::App(p) if p.extension().is_some_and(|e| e == "app") => p.join("Contents/MacOS").is_dir(),
        Install::App(p) | Install::Cli(p) => p.is_file(),
    }
}

/// The installed Ollama to start, if any.
pub fn find() -> Option<Install> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    candidates(home.as_deref(), local.as_deref()).into_iter().find(present)
}

/// A CLI binary to fall back to (`ollama serve`) if launching the desktop app does not start the server.
fn find_cli() -> Option<Install> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    candidates(home.as_deref(), local.as_deref()).into_iter().find(|c| matches!(c, Install::Cli(_)) && present(c))
}

/// Starts the installed Ollama in the background. Returns as soon as it is launched.
fn launch(install: &Install) -> AppResult<()> {
    let spawned = match install {
        // `open -g` starts the app without bringing its window to the front; the app starts the service.
        Install::App(p) if cfg!(target_os = "macos") => Command::new("/usr/bin/open").arg("-g").arg(p).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn(),
        Install::App(p) => Command::new(p).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn(),
        Install::Cli(p) => Command::new(p).arg("serve").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn(),
    };
    let mut child = spawned.map_err(|e| AppError::Unavailable(format!("Could not start Ollama: {e}")))?;
    // Reap it when it ends (`open` ends at once; `ollama serve` runs until Ollama is quit).
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

async fn answers(client: &reqwest::Client) -> bool {
    matches!(client.get(format!("{}/api/tags", base_url())).timeout(Duration::from_secs(2)).send().await, Ok(r) if r.status().is_success())
}

/// Starts Ollama unless it already answers, then waits until it does.
pub async fn start(_client: &reqwest::Client) -> AppResult<StartOutcome> {
    let local = crate::ai::local_client();
    if answers(local).await {
        return Ok(StartOutcome { running: true, already: true, message: "Ollama is already running.".into() });
    }
    let Some(install) = find() else {
        return Ok(StartOutcome { running: false, already: false, message: "Ollama is not installed on this computer. Get it free from ollama.com, then come back and press Start Ollama.".into() });
    };
    let mut tried_cli = matches!(install, Install::Cli(_));
    launch(&install)?;
    let began = Instant::now();
    while began.elapsed() < WAIT {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if answers(local).await {
            return Ok(StartOutcome { running: true, already: false, message: "Ollama is running.".into() });
        }
        if !tried_cli && began.elapsed() >= APP_FALLBACK_AFTER {
            tried_cli = true;
            if let Some(cli) = find_cli() {
                let _ = launch(&cli);
            }
        }
    }
    Ok(StartOutcome { running: false, already: false, message: format!("Ollama was started but did not answer within {} seconds. Open the Ollama app yourself, then press Refresh.", WAIT.as_secs()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_only_in_fixed_places() {
        let all = candidates(Some(Path::new("/Users/someone")), Some(Path::new("C:\\Users\\someone\\AppData\\Local")));
        assert!(!all.is_empty());
        for c in &all {
            let p = match c {
                Install::App(p) | Install::Cli(p) => p,
            };
            assert!(p.is_absolute() || p.to_string_lossy().starts_with("C:\\"), "{p:?}");
            assert!(p.to_string_lossy().to_lowercase().contains("ollama"), "{p:?}");
        }
        #[cfg(target_os = "macos")]
        {
            assert_eq!(all[0], Install::App(PathBuf::from("/Applications/Ollama.app")));
            assert!(all.contains(&Install::App(PathBuf::from("/Users/someone/Applications/Ollama.app"))));
        }
    }

    /// Run with OLLAMA_LIVE=1: cargo test live_ollama_start -- --ignored. With Ollama quit first, it is started
    /// the way the Start Ollama button starts it; with Ollama running, nothing is started a second time.
    #[tokio::test]
    #[ignore]
    async fn live_ollama_start() {
        if std::env::var_os("OLLAMA_LIVE").is_none() {
            return;
        }
        let client = reqwest::Client::new();
        let was_running = answers(&client).await;
        let outcome = start(&client).await.unwrap();
        assert!(outcome.running, "{}", outcome.message);
        assert_eq!(outcome.already, was_running, "{}", outcome.message);
        assert!(answers(&client).await);
        println!("was running: {was_running}; {}", outcome.message);
    }

    #[test]
    fn base_url_keeps_ollama_on_loopback() {
        assert_eq!(base_url_from(None), BASE);
        assert_eq!(base_url_from(Some("")), BASE);
        assert_eq!(base_url_from(Some("127.0.0.1:11435")), "http://127.0.0.1:11435");
        assert_eq!(base_url_from(Some("http://localhost:11435/")), "http://localhost:11435");
        assert_eq!(base_url_from(Some("0.0.0.0:11434")), "http://127.0.0.1:11434");
        assert_eq!(base_url_from(Some("[::]:11435")), "http://[::1]:11435");
        assert_eq!(base_url_from(Some("localhost")), "http://localhost:11434");
        // Never follow non-loopback hosts or paths.
        assert_eq!(base_url_from(Some("https://example.com:11434")), BASE);
        assert_eq!(base_url_from(Some("192.168.1.5:11434")), BASE);
        assert_eq!(base_url_from(Some("http://127.0.0.1:11434/extra")), BASE);
    }

    #[test]
    fn a_missing_install_is_not_present() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!present(&Install::App(dir.path().join("Ollama.app"))));
        assert!(!present(&Install::Cli(dir.path().join("ollama"))));
        std::fs::write(dir.path().join("ollama"), b"").unwrap();
        assert!(present(&Install::Cli(dir.path().join("ollama"))));
        // A bundle needs its program folder, not just the name.
        std::fs::create_dir_all(dir.path().join("Ollama.app")).unwrap();
        assert!(!present(&Install::App(dir.path().join("Ollama.app"))));
        std::fs::create_dir_all(dir.path().join("Ollama.app/Contents/MacOS")).unwrap();
        assert!(present(&Install::App(dir.path().join("Ollama.app"))));
    }
}
