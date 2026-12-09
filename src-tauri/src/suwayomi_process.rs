use crate::engine_setup;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tauri::Manager;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    /// `starting`, `setup` (first-run download/install), `ready`, `error`, or `setup_error`.
    pub status: String,
    pub message: Option<String>,
    /// During `setup`: `download`, `extract` or `verify`.
    pub stage: Option<String>,
    /// During `setup`: percent of the current stage, 0..=100.
    pub progress: Option<f64>,
    pub done_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
}

impl EngineStatus {
    fn simple(status: &str, message: Option<String>) -> Self {
        Self { status: status.into(), message, stage: None, progress: None, done_bytes: None, total_bytes: None }
    }
}

/// Everything needed to (re)start the engine; kept so the setup screen can retry.
#[derive(Clone)]
pub struct LaunchConfig {
    pub http: reqwest::Client,
    /// A complete bundled (or dev-tree) Suwayomi folder, if one exists.
    pub bundled_dir: Option<PathBuf>,
    /// `%APPDATA%\app.nihao.desktop\engine`, where the first-run setup installs the engine.
    pub engine_dir: PathBuf,
    pub data_dir: PathBuf,
    pub base_url: String,
}

pub struct SuwayomiProcessManager {
    child: Mutex<Option<Child>>,
    status: RwLock<EngineStatus>,
    config: Mutex<Option<LaunchConfig>>,
    running: AtomicBool,
    shutting_down: AtomicBool,
    /// Windows job object that owns java.exe: if this app dies in any way, Windows kills java too.
    #[cfg(windows)]
    job: Mutex<Option<job::Job>>,
}

impl SuwayomiProcessManager {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            status: RwLock::new(EngineStatus::simple("starting", None)),
            config: Mutex::new(None),
            running: AtomicBool::new(false),
            shutting_down: AtomicBool::new(false),
            #[cfg(windows)]
            job: Mutex::new(job::Job::new()),
        }
    }

    pub fn status(&self) -> EngineStatus {
        self.status
            .read()
            .map(|s| s.clone())
            .unwrap_or(EngineStatus::simple("error", Some("engine lock poisoned".into())))
    }

    fn set_status(&self, status: &str, message: Option<String>) {
        if let Ok(mut guard) = self.status.write() {
            *guard = EngineStatus::simple(status, message);
        }
    }

    fn set_setup_progress(&self, stage: &str, progress: f64, done: u64, total: u64) {
        if let Ok(mut guard) = self.status.write() {
            *guard = EngineStatus {
                status: "setup".into(),
                message: None,
                stage: Some(stage.into()),
                progress: Some(progress.clamp(0.0, 100.0)),
                done_bytes: Some(done),
                total_bytes: Some(total),
            };
        }
    }

    fn java_rel_path() -> &'static str {
        if cfg!(windows) {
            "jre/bin/java.exe"
        } else {
            "jre/bin/java"
        }
    }

    fn is_valid_suwayomi_dir(dir: &Path) -> bool {
        dir.join(Self::java_rel_path()).is_file() && dir.join("bin").join("Suwayomi-Server.jar").is_file()
    }

    /// A complete Suwayomi folder shipped next to the app (portable builds) or, in debug builds
    /// only, the dev tree's `src-tauri/resources/suwayomi`. Release installers ship neither: the
    /// engine is installed on first run instead (see `engine_setup`).
    pub fn resolve_bundled_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
        if let Ok(res_dir) = app.path().resource_dir() {
            for candidate in [res_dir.join("resources").join("suwayomi"), res_dir.join("suwayomi")] {
                if Self::is_valid_suwayomi_dir(&candidate) {
                    return Some(candidate);
                }
            }
        }
        #[cfg(debug_assertions)]
        {
            let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("suwayomi");
            if Self::is_valid_suwayomi_dir(&dev) {
                return Some(dev);
            }
        }
        None
    }

    fn ensure_server_conf(data_dir: &Path) -> std::io::Result<()> {
        fs::create_dir_all(data_dir)?;
        let conf_path = data_dir.join("server.conf");
        let existing = fs::read_to_string(&conf_path).unwrap_or_default();
        let mut lines: Vec<String> = existing
            .lines()
            .filter(|l| {
                let t = l.trim();
                !(t.starts_with("server.initialOpenInBrowserEnabled")
                    || t.starts_with("server.systemTrayEnabled")
                    || t.starts_with("server.port")
                    || t.starts_with("server.ip"))
            })
            .map(String::from)
            .collect();
        lines.push("server.initialOpenInBrowserEnabled = false".into());
        lines.push("server.systemTrayEnabled = false".into());
        lines.push("server.port = 4567".into());
        // Listen on this computer only. Suwayomi's default (0.0.0.0) would let anyone on the same
        // network use the engine, which has no password, and install extensions through it.
        lines.push("server.ip = \"127.0.0.1\"".into());
        fs::write(&conf_path, lines.join("\n") + "\n")
    }

    /// Starts the engine with `config` (remembered for `retry`).
    pub fn start_in_background(self: &Arc<Self>, config: LaunchConfig) {
        if let Ok(mut guard) = self.config.lock() {
            *guard = Some(config.clone());
        }
        self.launch(config);
    }

    /// Runs the start-up again after a failed first-run setup or launch.
    pub fn retry(self: &Arc<Self>) {
        let config = self.config.lock().ok().and_then(|g| g.clone());
        if let Some(config) = config {
            self.launch(config);
        }
    }

    fn launch(self: &Arc<Self>, config: LaunchConfig) {
        if self.running.swap(true, Ordering::SeqCst) {
            return;
        }
        let mgr = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            mgr.run(config).await;
            mgr.running.store(false, Ordering::SeqCst);
        });
    }

    async fn run(self: &Arc<Self>, config: LaunchConfig) {
        let mgr = self;
        let LaunchConfig { http, bundled_dir, engine_dir, data_dir, base_url } = config;
        mgr.set_status("starting", None);
        {
            let probe_url = format!("{}/api/graphql", base_url.trim_end_matches('/'));
            let probe_body = serde_json::json!({ "query": "{ aboutServer { version } }" });
            if let Ok(resp) = http.post(&probe_url).json(&probe_body).timeout(Duration::from_secs(2)).send().await {
                if resp.status().is_success() {
                    mgr.set_status("ready", None);
                    return;
                }
            }

            let dir = if let Some(dir) = bundled_dir {
                dir
            } else {
                if !engine_setup::is_installed(&engine_dir, Self::java_rel_path()) {
                    let progress_mgr = Arc::clone(mgr);
                    let result = engine_setup::install(&engine_dir, Self::java_rel_path(), move |stage, pct, done, total| {
                        progress_mgr.set_setup_progress(stage, pct, done, total);
                    })
                    .await;
                    if let Err(e) = result {
                        mgr.set_status("setup_error", Some(e));
                        return;
                    }
                    mgr.set_status("starting", None);
                }
                engine_dir
            };
            if mgr.shutting_down.load(Ordering::SeqCst) {
                return;
            }

            if let Err(e) = Self::ensure_server_conf(&data_dir) {
                mgr.set_status("error", Some(format!("Failed to write server.conf: {e}")));
                return;
            }

            let java_exe = dir.join(Self::java_rel_path());
            let jar_path = dir.join("bin").join("Suwayomi-Server.jar");

            let mut cmd = Command::new(&java_exe);
            cmd.arg("-XX:+UnlockDiagnosticVMOptions")
                .arg("-XX:-BytecodeVerificationRemote")
                .arg("-XX:-BytecodeVerificationLocal")
                .arg("--add-exports=java.desktop/sun.awt=ALL-UNNAMED")
                .arg(format!("-Dsuwayomi.tachidesk.config.server.rootDir={}", data_dir.display()))
                .arg("-Djava.awt.headless=true")
                .arg("-jar")
                .arg(&jar_path)
                .current_dir(&dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());

            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);

            let child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    mgr.set_status("error", Some(format!("Failed to launch Suwayomi-Server: {e}")));
                    return;
                }
            };

            #[cfg(windows)]
            if let Ok(guard) = mgr.job.lock() {
                if let Some(job) = guard.as_ref() {
                    job.assign(&child);
                }
            }

            if let Ok(mut guard) = mgr.child.lock() {
                *guard = Some(child);
            }
            // The app began quitting while java was being spawned: stop it now.
            if mgr.shutting_down.load(Ordering::SeqCst) {
                mgr.shutdown();
                return;
            }

            for _ in 0..60 {
                tokio::time::sleep(Duration::from_secs(1)).await;

                if let Ok(mut guard) = mgr.child.lock() {
                    if let Some(c) = guard.as_mut() {
                        if let Ok(Some(exit)) = c.try_wait() {
                            mgr.set_status("error", Some(format!("Suwayomi-Server exited early ({exit})")));
                            return;
                        }
                    }
                }

                if let Ok(resp) = http.post(&probe_url).json(&probe_body).timeout(Duration::from_secs(2)).send().await {
                    if resp.status().is_success() {
                        mgr.set_status("ready", None);
                        return;
                    }
                }
            }

            mgr.set_status("error", Some("Timed out waiting for Suwayomi-Server".into()));
        }
    }

    /// Stops java.exe (and anything it started). Safe to call more than once.
    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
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
}


/// A job object with KILL_ON_JOB_CLOSE. Its handle is closed by Windows when this process ends
/// (normal exit, crash or End Task), which kills every process in the job.
#[cfg(windows)]
pub(crate) mod job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub struct Job(HANDLE);

    // The handle is only used through thread-safe Win32 calls.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    return None;
                }
                Some(Self(handle))
            }
        }

        pub fn assign(&self, child: &Child) {
            unsafe {
                AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE);
            }
        }
    }
}
