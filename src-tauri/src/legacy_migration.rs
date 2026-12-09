//! Moves data kept by the app before it was renamed from "Mihon Desktop" to Nihao.
//!
//! The bundle identifier changed from `app.mihon.desktop` to `app.nihao.desktop`, which moves the
//! app's folders (`%APPDATA%` for the library, engine and extensions, `%LOCALAPPDATA%` for the
//! WebView data where settings are saved). This runs before any window opens: an old folder is
//! renamed to the new name once, only when the new one doesn't exist yet, so nothing is ever
//! overwritten. Any failure is ignored and the app starts as a fresh install.

use std::fs;
use std::path::{Path, PathBuf};

const OLD_IDENTIFIER: &str = "app.mihon.desktop";
const OLD_DB: &str = "mihon.db";
/// The library database's file name inside the app data folder.
pub const DB_FILE: &str = "nihao.db";

/// Runs the one-time migration for the app with bundle identifier `identifier`.
pub fn migrate(identifier: &str) {
    for base in base_dirs() {
        let (old, new) = (base.join(OLD_IDENTIFIER), base.join(identifier));
        if old.is_dir() && !new.exists() {
            if fs::rename(&old, &new).is_err() {
                // Renaming fails while the old app still holds a file; copy instead.
                let _ = copy_dir(&old, &new);
            }
        }
        // The library database was called mihon.db.
        if new.join(OLD_DB).is_file() && !new.join(DB_FILE).exists() {
            for suffix in ["", "-wal", "-shm"] {
                let from = new.join(format!("{OLD_DB}{suffix}"));
                if from.is_file() {
                    let _ = fs::rename(&from, new.join(format!("{DB_FILE}{suffix}")));
                }
            }
        }
    }
}

/// The folders Tauri puts `app_data_dir` and `app_local_data_dir` under on this OS.
fn base_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        dirs.extend(["APPDATA", "LOCALAPPDATA"].iter().filter_map(|v| std::env::var_os(v)).map(PathBuf::from));
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(home).join("Library/Application Support"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        match std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            Some(d) => dirs.push(PathBuf::from(d)),
            None => {
                if let Some(home) = std::env::var_os("HOME") {
                    dirs.push(PathBuf::from(home).join(".local/share"));
                }
            }
        }
    }
    dirs.dedup();
    dirs
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    for entry in walkdir::WalkDir::new(from) {
        let entry = entry.map_err(std::io::Error::other)?;
        let rel = entry.path().strip_prefix(from).map_err(std::io::Error::other)?;
        let target = to.join(rel);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target)?;
        } else if entry.file_type().is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_dir_copies_nested_files() {
        let root = std::env::temp_dir().join(format!("nihao-migrate-test-{}", std::process::id()));
        let (old, new) = (root.join("old"), root.join("new"));
        fs::create_dir_all(old.join("engine/sub")).unwrap();
        fs::write(old.join(OLD_DB), b"db").unwrap();
        fs::write(old.join("engine/sub/a.txt"), b"a").unwrap();
        copy_dir(&old, &new).unwrap();
        assert_eq!(fs::read(new.join(OLD_DB)).unwrap(), b"db");
        assert_eq!(fs::read(new.join("engine/sub/a.txt")).unwrap(), b"a");
        let _ = fs::remove_dir_all(&root);
    }
}
