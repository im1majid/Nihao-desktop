//! Extra windows: the pop-out reader and the in-app WebView.

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// Label of the pop-out reader window (also named in capabilities/default.json).
pub const READER_LABEL: &str = "reader";
const WEBVIEW_LABEL: &str = "webview";

/// What the pop-out reader opens: sent as `window.__READER_REQUEST__` when the window is made,
/// or as a `reader:open` event when it is already open.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderRequest {
    manga_id: i64,
    chapter_id: i64,
    page: i64,
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(e.to_string())
}

/// Opens (or reuses) the pop-out reader window at the given chapter and page. Async so the
/// window is built off the main thread (building one from a sync command deadlocks on Windows).
#[tauri::command]
pub async fn open_reader_window(
    app: AppHandle,
    manga_id: i64,
    chapter_id: i64,
    page: i64,
    title: Option<String>,
) -> AppResult<()> {
    let request = ReaderRequest { manga_id, chapter_id, page: page.max(0) };
    if let Some(window) = app.get_webview_window(READER_LABEL) {
        app.emit_to(READER_LABEL, "reader:open", &request).map_err(internal)?;
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let script = format!(
        "window.__READER_REQUEST__ = {};",
        serde_json::to_string(&request).map_err(internal)?
    );
    WebviewWindowBuilder::new(&app, READER_LABEL, WebviewUrl::App("index.html".into()))
        .title(title.unwrap_or_else(|| "Mihon Desktop".into()))
        .inner_size(640.0, 900.0)
        .min_inner_size(320.0, 360.0)
        .resizable(true)
        .initialization_script(&script)
        .build()
        .map_err(internal)?;
    Ok(())
}

/// Mihon's "Open in WebView": the page in a plain browser window inside the app. The window gets
/// no capabilities, so the site can't reach any command.
#[tauri::command]
pub async fn open_webview_window(app: AppHandle, url: String, title: Option<String>) -> AppResult<()> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(AppError::InvalidInput(format!("not a web address: {url}")));
    }
    let parsed: tauri::Url = url.parse().map_err(|_| AppError::InvalidInput(format!("bad address: {url}")))?;
    if let Some(window) = app.get_webview_window(WEBVIEW_LABEL) {
        window.navigate(parsed).map_err(internal)?;
        if let Some(t) = title {
            let _ = window.set_title(&t);
        }
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, WEBVIEW_LABEL, WebviewUrl::External(parsed))
        .title(title.unwrap_or_else(|| "WebView".into()))
        .inner_size(1100.0, 820.0)
        .resizable(true)
        .build()
        .map_err(internal)?;
    Ok(())
}
