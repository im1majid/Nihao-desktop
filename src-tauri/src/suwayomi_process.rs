use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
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
    pub status: String,
    pub message: Option<String>,
}

pub struct SuwayomiProcessManager {
    child: Mutex<Option<Child>>,
    status: RwLock<EngineStatus>,
}

impl SuwayomiProcessManager {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            status: RwLock::new(EngineStatus {
                status: "starting".into(),
                message: None,
            }),
        }
    }

    pub fn status(&self) -> EngineStatus {
        self.status
            .read()
            .map(|s| s.clone())
            .unwrap_or(EngineStatus {
                status: "error".into(),
                message: Some("engine lock poisoned".into()),
            })
    }

    fn set_status(&self, status: &str, message: Option<String>) {
        if let Ok(mut guard) = self.status.write() {
            *guard = EngineStatus {
                status: status.to_string(),
                message,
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

    pub fn resolve_suwayomi_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
        if let Ok(res_dir) = app.path().resource_dir() {
            for candidate in [res_dir.join("resources").join("suwayomi"), res_dir.join("suwayomi")] {
                if Self::is_valid_suwayomi_dir(&candidate) {
                    return Some(candidate);
                }
            }
        }
        let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("suwayomi");
        if Self::is_valid_suwayomi_dir(&dev) {
            return Some(dev);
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
                    || t.starts_with("server.port"))
            })
            .map(String::from)
            .collect();
        lines.push("server.initialOpenInBrowserEnabled = false".into());
        lines.push("server.systemTrayEnabled = false".into());
        lines.push("server.port = 4567".into());
        fs::write(&conf_path, lines.join("\n") + "\n")
    }

    pub fn start_in_background(
        self: &Arc<Self>,
        http: reqwest::Client,
        suwayomi_dir: Option<PathBuf>,
        data_dir: PathBuf,
        base_url: String,
    ) {
        let mgr = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let probe_url = format!("{}/api/graphql", base_url.trim_end_matches('/'));
            let probe_body = serde_json::json!({ "query": "{ aboutServer { version } }" });
            if let Ok(resp) = http.post(&probe_url).json(&probe_body).timeout(Duration::from_secs(2)).send().await {
                if resp.status().is_success() {
                    mgr.set_status("ready", None);
                    return;
                }
            }

            let Some(dir) = suwayomi_dir else {
                mgr.set_status("error", Some("Bundled Suwayomi-Server not found".into()));
                return;
            };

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

            if let Ok(mut guard) = mgr.child.lock() {
                *guard = Some(child);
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
        });
    }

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
}

