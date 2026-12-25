use crate::error::{AppError, AppResult};
use std::collections::HashSet;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use tauri_plugin_dialog::DialogExt;
use tauri::Manager;

/// Opens an http(s) URL in the user's default browser.
pub fn open_external(url: &str) -> AppResult<()> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(AppError::InvalidInput(format!("not a web address: {url}")));
    }
    #[cfg(target_os = "windows")]
    let result = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // rundll32 passes the URL through untouched, unlike `cmd /c start`, which splits on '&'.
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
    };
    #[cfg(target_os = "macos")]
    let result = Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = Command::new("xdg-open").arg(url).spawn();
    result.map(|_| ()).map_err(AppError::from)
}

/// Shows a folder in the file manager.
pub fn open_folder(dir: &std::path::Path) -> AppResult<()> {
    #[cfg(target_os = "windows")]
    let result = {
        // Explorer doesn't take the `\\\\?\\` form that `canonicalize` returns.
        let dir = dir.to_string_lossy();
        Command::new("explorer").arg(dir.strip_prefix(r"\\?\").unwrap_or(&dir)).spawn()
    };
    #[cfg(target_os = "macos")]
    let result = Command::new("open").arg(dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = Command::new("xdg-open").arg(dir).spawn();
    result.map(|_| ()).map_err(AppError::from)
}

#[tauri::command]
pub async fn open_url(url: String) -> AppResult<()> {
    open_external(&url)
}

/// Files the user picked in a save or open dialog, and so may be written or read once.
/// `write_text_file` and `read_text_file` only touch a path from here, so the page can't reach
/// any other file on the computer, even if something injected script into it.
#[derive(Default)]
struct PickedFiles {
    save: HashSet<PathBuf>,
    open: HashSet<PathBuf>,
}

fn picked() -> &'static Mutex<PickedFiles> {
    static PICKED: OnceLock<Mutex<PickedFiles>> = OnceLock::new();
    PICKED.get_or_init(|| Mutex::new(PickedFiles::default()))
}

fn not_picked() -> AppError {
    AppError::InvalidInput("Choose the file again".into())
}

/// Shows a save dialog for one file type. The chosen path may then be written once.
#[tauri::command]
pub async fn pick_save_file(window: tauri::WebviewWindow, default_name: String, ext: String) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(default_name)
        .add_filter(ext.to_uppercase(), &[ext.as_str()])
        .save_file(move |p| {
            let _ = tx.send(p);
        });
    let Some(path) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    picked().lock().map_err(|_| not_picked())?.save.insert(path.clone());
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Shows an open dialog for one file type. The chosen file may then be read once.
#[tauri::command]
pub async fn pick_open_file(window: tauri::WebviewWindow, ext: String) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(ext.to_uppercase(), &[ext.as_str()])
        .pick_file(move |p| {
            let _ = tx.send(p);
        });
    let Some(path) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    picked().lock().map_err(|_| not_picked())?.open.insert(path.clone());
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Writes a file the user just chose in `pick_save_file`.
#[tauri::command]
pub async fn write_text_file(path: String, contents: String) -> AppResult<()> {
    let path = PathBuf::from(path);
    if !picked().lock().map_err(|_| not_picked())?.save.remove(&path) {
        return Err(not_picked());
    }
    tokio::fs::write(&path, contents).await?;
    Ok(())
}

/// Reads a file the user just chose in `pick_open_file`.
#[tauri::command]
pub async fn read_text_file(path: String) -> AppResult<String> {
    let path = PathBuf::from(path);
    if !picked().lock().map_err(|_| not_picked())?.open.remove(&path) {
        return Err(not_picked());
    }
    Ok(tokio::fs::read_to_string(&path).await?)
}

/// Mihon's "Secure screen": hides the window from screenshots and screen sharing.
#[tauri::command]
pub async fn set_secure_screen(app: tauri::AppHandle, enabled: bool) -> AppResult<()> {
    // Every app window, so the pop-out reader is covered too.
    for window in app.webview_windows().values() {
        window
            .set_content_protected(enabled)
            .map_err(|e| AppError::Internal(e.to_string()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn only_a_picked_file_can_be_read_or_written_once() {
        let dir = std::env::temp_dir().join(format!("nihao-picked-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("backup.json");
        let path = file.to_string_lossy().into_owned();

        // Not chosen in a dialog: refused.
        assert!(write_text_file(path.clone(), "{}".into()).await.is_err());
        assert!(!file.exists());

        // Chosen in the save dialog: written once, then refused again.
        picked().lock().unwrap().save.insert(file.clone());
        write_text_file(path.clone(), "{\"a\":1}".into()).await.unwrap();
        assert!(write_text_file(path.clone(), "{}".into()).await.is_err());

        // A save choice doesn't allow reading; an open choice does, once.
        assert!(read_text_file(path.clone()).await.is_err());
        picked().lock().unwrap().open.insert(file.clone());
        assert_eq!(read_text_file(path.clone()).await.unwrap(), "{\"a\":1}");
        assert!(read_text_file(path).await.is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
