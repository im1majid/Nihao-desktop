//! First-run engine bootstrapper.
//!
//! The installer no longer ships Suwayomi-Server and a Java runtime. On first launch they are
//! downloaded from their official GitHub releases into `%APPDATA%\app.mihon.desktop\engine\`,
//! checked against pinned SHA-256 sums, and laid out exactly like the old bundled folder:
//!
//! ```text
//! engine\bin\Suwayomi-Server.jar
//! engine\jre\bin\java.exe
//! engine\.installed          (written last; names the pinned versions)
//! ```

use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

/// Pinned Suwayomi-Server release. URL and checksum taken from
/// https://github.com/Suwayomi/Suwayomi-Server/releases/tag/v2.4.2373 (Checksums.sha256).
pub const SERVER_VERSION: &str = "v2.4.2373";
const SERVER_URL: &str =
    "https://github.com/Suwayomi/Suwayomi-Server/releases/download/v2.4.2373/Suwayomi-Server-v2.4.2373.jar";
const SERVER_SHA256: &str = "dd05d523cc785b7acf90c9feac0bc84c53d5fb3af5ab2a33653646e2076e5217";
const SERVER_SIZE: u64 = 182_957_524;

/// Pinned Eclipse Temurin JRE (Windows x64), the same Java 25 build Suwayomi was tested with.
/// URL and checksum taken from
/// https://github.com/adoptium/temurin25-binaries/releases/tag/jdk-25.0.5.1%2B2 (.sha256.txt).
pub const JRE_VERSION: &str = "jdk-25.0.5.1+2";
const JRE_URL: &str = "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip";
const JRE_SHA256: &str = "3260a1b9899f30ac80d737daafc053042c525249f52d066101fbf81d78d73f25";
const JRE_SIZE: u64 = 58_599_439;

const MARKER: &str = ".installed";

/// Progress callback: `(stage, percent 0..=100, done bytes, total bytes)`.
pub trait Progress: Fn(&str, f64, u64, u64) + Send + Sync {}
impl<T: Fn(&str, f64, u64, u64) + Send + Sync> Progress for T {}

fn marker_text() -> String {
    format!("suwayomi={SERVER_VERSION}\njre={JRE_VERSION}\n")
}

/// True when `engine_dir` holds a complete install of the pinned versions.
pub fn is_installed(engine_dir: &Path, java_rel: &str) -> bool {
    engine_dir.join(java_rel).is_file()
        && engine_dir.join("bin").join("Suwayomi-Server.jar").is_file()
        && fs::read_to_string(engine_dir.join(MARKER)).map(|m| m == marker_text()).unwrap_or(false)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

/// Downloads `url` to `dest` (via `dest.part`), verifying size and SHA-256. A file already at
/// `dest` with the right checksum (an earlier, interrupted setup) is reused.
pub(crate) async fn download(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    sha256: &str,
    size: u64,
    offset: u64,
    grand_total: u64,
    progress: &impl Progress,
) -> Result<(), String> {
    if dest.is_file() && sha256_file(dest).map(|h| h == sha256).unwrap_or(false) {
        return Ok(());
    }
    let part = dest.with_extension("part");
    let _ = fs::remove_file(&part);

    let mut resp = client
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Couldn't reach GitHub ({e})"))?;

    let mut file = File::create(&part).map_err(|e| format!("Couldn't write {}: {e}", part.display()))?;
    let mut hasher = Sha256::new();
    let mut done: u64 = 0;
    let mut last_report = 0u64;
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Download interrupted ({e})"))? {
        file.write_all(&chunk).map_err(|e| format!("Couldn't write {}: {e}", part.display()))?;
        hasher.update(&chunk);
        done += chunk.len() as u64;
        if done - last_report >= 512 * 1024 || done == size {
            last_report = done;
            let all = offset + done;
            progress("download", all as f64 * 100.0 / grand_total as f64, all, grand_total);
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    if done != size {
        let _ = fs::remove_file(&part);
        return Err(format!("Download incomplete ({done} of {size} bytes)"));
    }
    let got = hex(&hasher.finalize());
    if got != sha256 {
        let _ = fs::remove_file(&part);
        return Err(format!("Checksum mismatch for {url}"));
    }
    let _ = fs::remove_file(dest);
    fs::rename(&part, dest).map_err(|e| format!("Couldn't move download into place: {e}"))
}

/// Extracts the Temurin zip into `target`, dropping its single top-level folder
/// (`jdk-25.0.5.1+2-jre/`).
fn extract_jre(zip_path: &Path, target: &Path, progress: &impl Progress) -> Result<(), String> {
    extract_zip_strip_top(zip_path, target, progress)
}

/// Extracts a zip whose entries all sit in one top-level folder into `target`, dropping that folder.
pub(crate) fn extract_zip_strip_top(zip_path: &Path, target: &Path, progress: &impl Progress) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Bad archive: {e}"))?;
    let count = archive.len();
    for i in 0..count {
        let mut entry = archive.by_index(i).map_err(|e| format!("Bad archive: {e}"))?;
        let Some(inner) = entry.enclosed_name() else { continue };
        // Strip the top-level folder; refuse anything that isn't a plain relative path.
        let rel: PathBuf = inner.components().skip(1).collect();
        if rel.as_os_str().is_empty() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
            continue;
        }
        let out = target.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut f = File::create(&out).map_err(|e| format!("Couldn't write {}: {e}", out.display()))?;
            io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
        }
        if i % 25 == 0 || i + 1 == count {
            progress("extract", (i + 1) as f64 * 100.0 / count as f64, (i + 1) as u64, count as u64);
        }
    }
    Ok(())
}

/// Downloads, verifies and installs the engine into `engine_dir`.
pub async fn install(engine_dir: &Path, java_rel: &str, progress: impl Progress + 'static) -> Result<(), String> {
    let downloads = engine_dir.join("downloads");
    fs::create_dir_all(&downloads).map_err(|e| format!("Couldn't create {}: {e}", downloads.display()))?;

    let client = reqwest::Client::builder()
        .user_agent(concat!("MihonDesktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    let total = SERVER_SIZE + JRE_SIZE;
    let jre_zip = downloads.join("jre.zip");
    let jar_dl = downloads.join("Suwayomi-Server.jar");
    progress("download", 0.0, 0, total);
    download(&client, JRE_URL, &jre_zip, JRE_SHA256, JRE_SIZE, 0, total, &progress).await?;
    download(&client, SERVER_URL, &jar_dl, SERVER_SHA256, SERVER_SIZE, JRE_SIZE, total, &progress).await?;

    // Unpack and move into place on a blocking thread.
    let engine = engine_dir.to_path_buf();
    let java_rel = java_rel.to_string();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let _ = fs::remove_file(engine.join(MARKER));
        let jre_tmp = engine.join("jre.tmp");
        let jre = engine.join("jre");
        let _ = fs::remove_dir_all(&jre_tmp);
        extract_jre(&jre_zip, &jre_tmp, &progress)?;
        // `java_rel` is relative to the engine folder (`jre/bin/java.exe`); check it inside jre.tmp.
        let java_in_jre = Path::new(&java_rel).strip_prefix("jre").unwrap_or(Path::new(&java_rel));
        if !jre_tmp.join(java_in_jre).is_file() {
            return Err("The Java runtime archive didn't contain bin/java.exe".into());
        }
        progress("verify", 100.0, 0, 0);
        let _ = fs::remove_dir_all(&jre);
        fs::rename(&jre_tmp, &jre).map_err(|e| format!("Couldn't install the Java runtime: {e}"))?;

        let bin = engine.join("bin");
        fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
        let jar = bin.join("Suwayomi-Server.jar");
        let _ = fs::remove_file(&jar);
        fs::rename(&jar_dl, &jar).map_err(|e| format!("Couldn't install Suwayomi-Server: {e}"))?;
        if sha256_file(&jar).map(|h| h != SERVER_SHA256).unwrap_or(true) {
            return Err("Suwayomi-Server failed verification after install".into());
        }

        let _ = fs::remove_dir_all(engine.join("downloads"));
        fs::write(engine.join(MARKER), marker_text()).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Setup task failed: {e}"))?
}
