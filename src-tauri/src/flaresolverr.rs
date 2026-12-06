//! Optional Cloudflare bypass.
//!
//! Suwayomi-Server only gets past Cloudflare challenges through FlareSolverr
//! (https://github.com/FlareSolverr/FlareSolverr), a separate helper that drives a headless Chrome.
//! It is large (~380 MB), so it is opt-in: turning on "Cloudflare bypass" in Settings downloads the
//! pinned Windows build into `%APPDATA%\app.mihon.desktop\flaresolverr\`, runs it on
//! 127.0.0.1:8191 alongside the engine (killed with the app through a job object) and switches
//! Suwayomi's `flareSolverrEnabled` setting on.

use crate::db::queries;
use crate::engine_setup;
use crate::error::{AppError, AppResult};
use crate::AppState;
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tauri::State;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Pinned FlareSolverr release. URL, size and SHA-256 from the GitHub release API for
/// https://github.com/FlareSolverr/FlareSolverr/releases/tag/v3.5.2.
const VERSION: &str = "v3.5.2";
const ZIP_URL: &str =
    "https://github.com/FlareSolverr/FlareSolverr/releases/download/v3.5.2/flaresolverr_windows_x64.zip";
const ZIP_SHA256: &str = "309abd7c821546325ae6c509b40d969c5e39034be2314d21b3f5e0517feda7a7";
const ZIP_SIZE: u64 = 378_135_875;

const HOST: &str = "127.0.0.1";
const PORT: u16 = 8191;
const MARKER: &str = ".installed";
/// `app_settings` key; "1" when the user turned the bypass on.
const SETTING: &str = "cloudflare_bypass";

fn base_url() -> String {
    format!("http://{HOST}:{PORT}")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudflareStatus {
    /// Whether the user turned the bypass on (saved setting).
    pub enabled: bool,
    /// `off`, `downloading`, `extracting`, `starting`, `running` or `error`.
    pub state: String,
    /// Percent of the current stage while downloading or extracting.
    pub progress: Option<f64>,
    pub done_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub message: Option<String>,
}

pub struct FlareSolverrManager {
    dir: PathBuf,
    child: Mutex<Option<Child>>,
    status: RwLock<CloudflareStatus>,
    /// A download/start is in progress; a second toggle waits for it instead of racing it.
    busy: AtomicBool,
    #[cfg(windows)]
    job: Option<crate::suwayomi_process::job::Job>,
}

impl FlareSolverrManager {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            dir: app_data_dir.join("flaresolverr"),
            child: Mutex::new(None),
            status: RwLock::new(CloudflareStatus {
                enabled: false,
                state: "off".into(),
                progress: None,
                done_bytes: None,
                total_bytes: None,
                message: None,
            }),
            busy: AtomicBool::new(false),
            #[cfg(windows)]
            job: crate::suwayomi_process::job::Job::new(),
        }
    }

    pub fn status(&self) -> CloudflareStatus {
        self.status.read().map(|s| s.clone()).unwrap_or_else(|_| CloudflareStatus {
            enabled: false,
            state: "error".into(),
            progress: None,
            done_bytes: None,
            total_bytes: None,
            message: Some("status lock poisoned".into()),
        })
    }

    fn set(&self, enabled: bool, state: &str, message: Option<String>) {
        if let Ok(mut s) = self.status.write() {
            *s = CloudflareStatus {
                enabled,
                state: state.into(),
                progress: None,
                done_bytes: None,
                total_bytes: None,
                message,
            };
        }
    }

    fn set_progress(&self, state: &str, pct: f64, done: u64, total: u64) {
        if let Ok(mut s) = self.status.write() {
            s.state = state.into();
            s.progress = Some(pct.clamp(0.0, 100.0));
            s.done_bytes = Some(done);
            s.total_bytes = Some(total);
        }
    }

    fn exe(&self) -> PathBuf {
        self.dir.join("app").join("flaresolverr.exe")
    }

    fn is_installed(&self) -> bool {
        self.exe().is_file() && fs::read_to_string(self.dir.join(MARKER)).map(|m| m.trim() == VERSION).unwrap_or(false)
    }

    async fn install(self: &Arc<Self>) -> Result<(), String> {
        let downloads = self.dir.join("downloads");
        fs::create_dir_all(&downloads).map_err(|e| format!("Couldn't create {}: {e}", downloads.display()))?;
        let client = reqwest::Client::builder()
            .user_agent(concat!("MihonDesktop/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(30))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| e.to_string())?;
        let zip = downloads.join("flaresolverr.zip");
        let mgr = Arc::clone(self);
        let progress = move |stage: &str, pct: f64, done: u64, total: u64| {
            let state = if stage == "download" { "downloading" } else { "extracting" };
            mgr.set_progress(state, pct, done, total);
        };
        progress("download", 0.0, 0, ZIP_SIZE);
        engine_setup::download(&client, ZIP_URL, &zip, ZIP_SHA256, ZIP_SIZE, 0, ZIP_SIZE, &progress).await?;

        let dir = self.dir.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let _ = fs::remove_file(dir.join(MARKER));
            let tmp = dir.join("app.tmp");
            let app = dir.join("app");
            let _ = fs::remove_dir_all(&tmp);
            engine_setup::extract_zip_strip_top(&zip, &tmp, &progress)?;
            if !tmp.join("flaresolverr.exe").is_file() {
                return Err("The FlareSolverr archive didn't contain flaresolverr.exe".into());
            }
            let _ = fs::remove_dir_all(&app);
            fs::rename(&tmp, &app).map_err(|e| format!("Couldn't install FlareSolverr: {e}"))?;
            let _ = fs::remove_dir_all(dir.join("downloads"));
            fs::write(dir.join(MARKER), VERSION).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| format!("Setup task failed: {e}"))?
    }

    /// True when a FlareSolverr (ours or one the user runs) answers on 127.0.0.1:8191.
    async fn is_up(http: &reqwest::Client) -> bool {
        match http.get(base_url()).timeout(Duration::from_secs(2)).send().await {
            Ok(r) => r.status().is_success() && r.text().await.map(|t| t.contains("FlareSolverr")).unwrap_or(false),
            Err(_) => false,
        }
    }

    fn spawn(&self) -> Result<(), String> {
        let exe = self.exe();
        let mut cmd = Command::new(&exe);
        cmd.current_dir(exe.parent().unwrap_or(&self.dir))
            .env("HOST", HOST)
            .env("PORT", PORT.to_string())
            .env("HEADLESS", "true")
            .env("LOG_LEVEL", "info")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let child = cmd.spawn().map_err(|e| format!("Failed to launch FlareSolverr: {e}"))?;
        #[cfg(windows)]
        if let Some(job) = &self.job {
            job.assign(&child);
        }
        if let Ok(mut guard) = self.child.lock() {
            *guard = Some(child);
        }
        Ok(())
    }

    /// Installs (first time) and starts FlareSolverr, then waits until it answers.
    async fn ensure_running(self: &Arc<Self>, http: &reqwest::Client) -> Result<(), String> {
        if Self::is_up(http).await {
            return Ok(());
        }
        if !self.is_installed() {
            self.install().await?;
        }
        self.set(true, "starting", None);
        self.spawn()?;
        // Its first start unpacks and launches Chrome; give it time.
        for _ in 0..90 {
            if Self::is_up(http).await {
                return Ok(());
            }
            if self.has_exited() {
                return Err("FlareSolverr stopped right after starting".into());
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        Err("FlareSolverr didn't start within 90 seconds".into())
    }

    fn has_exited(&self) -> bool {
        self.child
            .lock()
            .ok()
            .and_then(|mut g| g.as_mut().map(|c| c.try_wait().map(|s| s.is_some()).unwrap_or(true)))
            .unwrap_or(false)
    }

    /// Stops our FlareSolverr (and its Chrome). Safe to call more than once.
    pub fn shutdown(&self) {
        let taken = self.child.lock().ok().and_then(|mut g| g.take());
        if let Some(mut child) = taken {
            #[cfg(windows)]
            {
                let pid = child.id().to_string();
                let _ = Command::new("taskkill")
                    .args(["/F", "/T", "/PID", &pid])
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// Turns the bypass on (install + start + engine setting) or off (engine setting + stop).
    /// Runs in the background; the UI polls `status`.
    pub fn apply(self: &Arc<Self>, enabled: bool, http: reqwest::Client, engine: crate::sources::suwayomi::SuwayomiBridge) {
        let mgr = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            // One change at a time: wait for a running download/start to finish first.
            while mgr.busy.swap(true, Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            if enabled {
                mgr.set(true, "starting", None);
                let result = match mgr.ensure_running(&http).await {
                    Ok(()) => set_engine_setting(&engine, true).await,
                    Err(e) => Err(e),
                };
                match result {
                    Ok(()) => mgr.set(true, "running", None),
                    Err(e) => mgr.set(true, "error", Some(e)),
                }
            } else {
                let _ = set_engine_setting(&engine, false).await;
                mgr.shutdown();
                mgr.set(false, "off", None);
            }
            mgr.busy.store(false, Ordering::SeqCst);
        });
    }
}

/// Points Suwayomi at our FlareSolverr. The engine may still be starting at app launch, so retry.
async fn set_engine_setting(engine: &crate::sources::suwayomi::SuwayomiBridge, enabled: bool) -> Result<(), String> {
    let q = "mutation($on: Boolean!, $url: String!) { setSettings(input: { settings: { flareSolverrEnabled: $on, flareSolverrUrl: $url } }) { settings { flareSolverrEnabled } } }";
    let mut last = String::new();
    for _ in 0..60 {
        match engine.graphql(q, json!({ "on": enabled, "url": base_url() }), Duration::from_secs(10)).await {
            Ok(_) => return Ok(()),
            Err(e) => last = e.to_string(),
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
    Err(format!("Couldn't update the engine's Cloudflare setting: {last}"))
}

/// At app start: bring FlareSolverr back up when the user had the bypass on.
pub fn resume_on_startup(state: &AppState, mgr: &Arc<FlareSolverrManager>) {
    let on = state
        .db
        .with(|c| queries::get_setting(c, SETTING))
        .ok()
        .flatten()
        .is_some_and(|v| v == "1");
    if on {
        mgr.apply(true, state.http.clone(), state.sources.suwayomi_bridge());
    }
}

#[tauri::command]
pub fn get_cloudflare_status(mgr: State<'_, Arc<FlareSolverrManager>>) -> CloudflareStatus {
    mgr.status()
}

#[tauri::command]
pub fn set_cloudflare_bypass(
    state: State<'_, AppState>,
    mgr: State<'_, Arc<FlareSolverrManager>>,
    enabled: bool,
) -> AppResult<CloudflareStatus> {
    if !cfg!(windows) && enabled {
        return Err(AppError::InvalidInput("Cloudflare bypass is only available on Windows".into()));
    }
    state
        .db
        .with(|c| queries::set_setting(c, SETTING, if enabled { "1" } else { "0" }))?;
    mgr.set(enabled, if enabled { "starting" } else { "off" }, None);
    mgr.apply(enabled, state.http.clone(), state.sources.suwayomi_bridge());
    Ok(mgr.status())
}

