//! Extra windows: the pop-out reader and the in-app WebView.

use crate::engine_cookies::{self, EngineCookie};
use crate::error::{AppError, AppResult};
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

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
        .title(title.unwrap_or_else(|| "Nihao".into()))
        .inner_size(640.0, 900.0)
        .min_inner_size(320.0, 360.0)
        .resizable(true)
        .initialization_script(&script)
        .build()
        .map_err(internal)?;
    Ok(())
}

/// What the open WebView shares with the engine.
#[derive(Default)]
pub struct WebviewCookies {
    /// The website the window was opened for. Only its cookies are shared.
    host: Mutex<String>,
    /// The app's own browser identity, the same WebView2 the site sees.
    user_agent: Mutex<String>,
    /// The cookies the engine already has; also makes hand-overs run one at a time.
    sent: tokio::sync::Mutex<Vec<EngineCookie>>,
}

fn lock(m: &Mutex<String>) -> std::sync::MutexGuard<'_, String> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Copies the opened site's cookies to the engine, then tells the UI, which retries the source.
/// Does nothing when they haven't changed.
async fn share_cookies(window: &WebviewWindow) -> AppResult<()> {
    let app = window.app_handle();
    let shared = app.state::<WebviewCookies>();
    let mut sent = shared.sent.lock().await;
    let host = lock(&shared.host).clone();
    let user_agent = lock(&shared.user_agent).clone();

    // Reading cookies blocks until the main thread answers, so it needs a thread of its own.
    let reader = window.clone();
    let all = tauri::async_runtime::spawn_blocking(move || reader.cookies())
        .await
        .map_err(internal)?
        .map_err(internal)?;
    let mut cookies: Vec<EngineCookie> = all
        .iter()
        .filter_map(|c| {
            let domain = c.domain().filter(|d| engine_cookies::belongs_to(d, &host))?;
            Some(EngineCookie {
                name: c.name().to_string(),
                value: c.value().to_string(),
                domain: domain.to_string(),
                path: c.path().unwrap_or("/").to_string(),
                expires: c.expires_datetime().map(|t| t.unix_timestamp()),
                http_only: c.http_only().unwrap_or(false),
                secure: c.secure().unwrap_or(false),
            })
        })
        .collect();
    cookies.sort_by(|a, b| (&a.domain, &a.name, &a.path).cmp(&(&b.domain, &b.name, &b.path)));
    if cookies.is_empty() || *sent == cookies {
        return Ok(());
    }
    let state = app.state::<AppState>();
    let novels = state.sources.novels();
    let for_novels = novels.uses_site(&host);
    if for_novels {
        novels.net().share(&host, &user_agent, &cookies);
        // The novel source can go on right away; the engine may take a while.
        let _ = app.emit("webview:cookies", ());
    }
    let engine = state.sources.suwayomi_bridge();
    match engine_cookies::hand_over(&engine, &cookies, &user_agent).await {
        Err(e) if !for_novels => return Err(e),
        // Only a novel plugin may be using this site, so the engine not taking them is no failure.
        Err(e) => eprintln!("[webview] {e}"),
        Ok(()) => {}
    }
    *sent = cookies;
    let _ = app.emit("webview:cookies", ());
    Ok(())
}

async fn share_cookies_or_report(window: &WebviewWindow) {
    // A closed window has already shared its cookies on the way out.
    let is_open = || window.app_handle().get_webview_window(WEBVIEW_LABEL).is_some();
    if !is_open() {
        return;
    }
    if let Err(e) = share_cookies(window).await {
        if is_open() {
            let _ = window.app_handle().emit("webview:cookies-failed", e.to_string());
        }
    }
}

/// The source's website, for "Open in WebView" while browsing it.
#[tauri::command]
pub async fn get_source_web_url(state: State<'_, AppState>, source_id: String) -> AppResult<Option<String>> {
    match source_id.strip_prefix(crate::sources::SUWAYOMI_PREFIX) {
        Some(id) => state.sources.suwayomi_bridge().source_web_url(id).await,
        None => {
            let novel = source_id.strip_prefix(crate::sources::novel::NOVEL_PREFIX);
            Ok(novel.and_then(|id| state.sources.novels().site_of(id)))
        }
    }
}

/// Mihon's "Open in WebView": the page in a plain browser window inside the app. The window gets
/// no capabilities, so the site can't reach any command. Like on Android, the site's cookies are
/// shared with the extensions: after each page load and once more when the window is closed.
#[tauri::command]
pub async fn open_webview_window(
    app: AppHandle,
    shared: State<'_, WebviewCookies>,
    url: String,
    title: Option<String>,
    user_agent: String,
) -> AppResult<()> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(AppError::InvalidInput(format!("not a web address: {url}")));
    }
    let parsed: tauri::Url = url.parse().map_err(|_| AppError::InvalidInput(format!("bad address: {url}")))?;
    *lock(&shared.host) = parsed.host_str().unwrap_or_default().to_string();
    *lock(&shared.user_agent) = user_agent;
    // Opened again: share even unchanged cookies, in case the engine has lost them since.
    shared.sent.lock().await.clear();
    if let Some(window) = app.get_webview_window(WEBVIEW_LABEL) {
        window.navigate(parsed).map_err(internal)?;
        if let Some(t) = title {
            let _ = window.set_title(&t);
        }
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(&app, WEBVIEW_LABEL, WebviewUrl::External(parsed))
        .title(title.unwrap_or_else(|| "WebView".into()))
        .inner_size(1100.0, 820.0)
        .resizable(true)
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                tauri::async_runtime::spawn(async move {
                    // Give the page's scripts a moment to set their cookies.
                    tokio::time::sleep(Duration::from_millis(1200)).await;
                    share_cookies_or_report(&window).await;
                });
            }
        })
        .build()
        .map_err(internal)?;

    // The cookies can only be read while the window exists: on close, hide it, share, then close.
    let closing = Arc::new(AtomicBool::new(false));
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if closing.swap(true, Ordering::SeqCst) {
                return;
            }
            let window = handle.clone();
            let _ = window.hide();
            tauri::async_runtime::spawn(async move {
                // A task of its own: past the limit it still finishes and restores the engine's settings.
                let last = window.clone();
                let share = tauri::async_runtime::spawn(async move { share_cookies_or_report(&last).await });
                let _ = tokio::time::timeout(Duration::from_secs(10), share).await;
                let _ = window.destroy();
            });
        }
    });
    Ok(())
}
