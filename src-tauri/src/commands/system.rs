use crate::error::{AppError, AppResult};
use std::process::Command;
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

#[tauri::command]
pub async fn open_url(url: String) -> AppResult<()> {
    open_external(&url)
}

#[tauri::command]
pub async fn write_text_file(path: String, contents: String) -> AppResult<()> {
    tokio::fs::write(&path, contents).await?;
    Ok(())
}

#[tauri::command]
pub async fn read_text_file(path: String) -> AppResult<String> {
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
