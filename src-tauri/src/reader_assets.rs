//! Pictures and fonts the user adds to the novel reader, copied into `<app data>/reader-assets`
//! so they keep working when the original is moved.

use crate::error::{AppError, AppResult};
use crate::sources::blocking;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use tauri::State;
use tauri_plugin_dialog::DialogExt;

const MAX_SIZE: u64 = 40 << 20;
const IMAGES: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"];
const FONTS: &[&str] = &["ttf", "otf", "woff", "woff2"];

pub struct ReaderAssets {
    pub dir: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReaderAsset {
    /// `<name>.<hash>.<ext>` in the folder.
    file: String,
    name: String,
    kind: &'static str,
}

/// The type of a picture or font, by its first bytes: its kind, extension and MIME type.
fn sniff(b: &[u8]) -> Option<(&'static str, &'static str, &'static str)> {
    let at = |i: usize, magic: &[u8]| b.get(i..i + magic.len()) == Some(magic);
    Some(match () {
        _ if at(0, &[0xFF, 0xD8, 0xFF]) => ("image", "jpg", "image/jpeg"),
        _ if at(0, b"\x89PNG") => ("image", "png", "image/png"),
        _ if at(0, b"GIF8") => ("image", "gif", "image/gif"),
        _ if at(0, b"RIFF") && at(8, b"WEBP") => ("image", "webp", "image/webp"),
        _ if at(4, b"ftypavi") => ("image", "avif", "image/avif"),
        _ if at(0, b"BM") => ("image", "bmp", "image/bmp"),
        _ if at(0, &[0, 1, 0, 0]) || at(0, b"true") => ("font", "ttf", "font/ttf"),
        _ if at(0, b"OTTO") => ("font", "otf", "font/otf"),
        _ if at(0, b"wOFF") => ("font", "woff", "font/woff"),
        _ if at(0, b"wOF2") => ("font", "woff2", "font/woff2"),
        _ => return None,
    })
}

fn describe(file: &str) -> Option<ReaderAsset> {
    let mut parts = file.rsplitn(3, '.');
    let (ext, _hash, name) = (parts.next()?, parts.next()?, parts.next()?);
    let kind = if IMAGES.contains(&ext) {
        "image"
    } else if FONTS.contains(&ext) {
        "font"
    } else {
        return None;
    };
    Some(ReaderAsset { file: file.into(), name: name.into(), kind })
}

impl ReaderAssets {
    fn list(&self) -> Vec<ReaderAsset> {
        let mut files: Vec<_> = std::fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, describe(&e.file_name().to_string_lossy())?)))
            .collect();
        files.sort_by_key(|(added, _)| *added);
        files.into_iter().map(|(_, asset)| asset).collect()
    }

    /// Only names that `list` gives lead to a file.
    fn path(&self, file: &str) -> AppResult<PathBuf> {
        let known = self.list().iter().any(|a| a.file == file);
        known.then(|| self.dir.join(file)).ok_or_else(|| AppError::NotFound(format!("reader file {file}")))
    }

    pub fn read(&self, file: &str) -> AppResult<(Vec<u8>, String)> {
        let bytes = std::fs::read(self.path(file)?)?;
        let mime = sniff(&bytes).map(|s| s.2).unwrap_or("application/octet-stream");
        Ok((bytes, mime.into()))
    }

    fn add(&self, source: &std::path::Path, kind: &str) -> AppResult<ReaderAsset> {
        if std::fs::metadata(source)?.len() > MAX_SIZE {
            return Err(AppError::InvalidInput("this file is too large (40 MB at most)".into()));
        }
        let bytes = std::fs::read(source)?;
        let ext = match sniff(&bytes) {
            Some((k, ext, _)) if k == kind => ext,
            _ => return Err(AppError::InvalidInput(format!("this file isn't a supported {kind}"))),
        };
        let name: String = source
            .file_stem()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
            .chars()
            .map(|c| if c.is_control() || "\"*/:<>?\\|.%#".contains(c) { ' ' } else { c })
            .take(60)
            .collect();
        let name = if name.trim().is_empty() { kind } else { name.trim() };
        let hash: String = Sha256::digest(&bytes).iter().take(6).map(|b| format!("{b:02x}")).collect();
        // The same file again: use the copy there is.
        if let Some(same) = self.list().into_iter().find(|a| a.file.ends_with(&format!(".{hash}.{ext}"))) {
            return Ok(same);
        }
        let file = format!("{name}.{hash}.{ext}");
        std::fs::create_dir_all(&self.dir)?;
        std::fs::write(self.dir.join(&file), bytes)?;
        Ok(ReaderAsset { file, name: name.into(), kind: if kind == "font" { "font" } else { "image" } })
    }
}

#[tauri::command]
pub async fn list_reader_assets(assets: State<'_, ReaderAssets>) -> AppResult<Vec<ReaderAsset>> {
    Ok(assets.list())
}

/// Lets the user choose a picture (`image`) or font (`font`) and keeps a copy. `None`: cancelled.
#[tauri::command]
pub async fn add_reader_asset(
    window: tauri::WebviewWindow,
    assets: State<'_, ReaderAssets>,
    kind: String,
) -> AppResult<Option<ReaderAsset>> {
    let types = match kind.as_str() {
        "image" => IMAGES,
        "font" => FONTS,
        _ => return Err(AppError::InvalidInput(format!("unknown kind of file: {kind}"))),
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    window.dialog().file().set_parent(&window).add_filter(types.join(", "), types).pick_file(move |p| {
        let _ = tx.send(p);
    });
    let Some(path) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let assets = ReaderAssets { dir: assets.dir.clone() };
    blocking(move || assets.add(&path, &kind).map(Some)).await
}

#[tauri::command]
pub async fn delete_reader_asset(assets: State<'_, ReaderAssets>, file: String) -> AppResult<()> {
    std::fs::remove_file(assets.path(&file)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_pictures_and_fonts_only() {
        let dir = std::env::temp_dir().join(format!("nihao-assets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let assets = ReaderAssets { dir: dir.join("assets") };
        let write = |name: &str, bytes: &[u8]| {
            std::fs::write(dir.join(name), bytes).unwrap();
            dir.join(name)
        };
        // Named as a jpg, but it's a png.
        let sky = write("سماء v1.2.jpg", b"\x89PNG....");
        let added = assets.add(&sky, "image").unwrap();
        assert_eq!(added.name, "سماء v1 2");
        assert!(added.file.ends_with(".png"));
        assert_eq!(assets.add(&sky, "image").unwrap(), added);
        assert_eq!(assets.list(), [added.clone()]);
        assert_eq!(assets.read(&added.file).unwrap().1, "image/png");

        assert!(assets.add(&sky, "font").is_err());
        assert!(assets.add(&write("x.png", b"<svg onload=1>"), "image").is_err());
        assert!(assets.read("../x.png").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
