use crate::commands::system::open_external;
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::sources::suwayomi_track::suwayomi_manga_id;
use crate::sources::SUWAYOMI_PREFIX;
use crate::AppState;
use serde_json::Value;
use std::time::Duration;
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// How long the OAuth login waits for the browser to come back.
const OAUTH_TIMEOUT: Duration = Duration::from_secs(300);

/// The Suwayomi manga id behind one of our entries, if it comes from a Suwayomi source.
pub(crate) fn suwayomi_id_of(state: &AppState, manga_id: i64) -> AppResult<Option<i64>> {
    let manga = state.db.with(|c| queries::get_manga_by_id(c, manga_id))?;
    if manga.source_id.starts_with(SUWAYOMI_PREFIX) {
        Ok(Some(suwayomi_manga_id(&manga.url)?))
    } else {
        Ok(None)
    }
}

/// Suwayomi chapter ids of the given chapters, grouped by Suwayomi manga id. Other sources are skipped.
pub(crate) fn suwayomi_chapters(state: &AppState, chapter_ids: &[i64]) -> AppResult<Vec<(i64, Vec<i64>)>> {
    let mut groups: Vec<(i64, Vec<i64>)> = Vec::new();
    for id in chapter_ids {
        let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, *id))?;
        if !source_id.starts_with(SUWAYOMI_PREFIX) {
            continue;
        }
        let Some(manga_sid) = suwayomi_id_of(state, chapter.manga_id)? else { continue };
        let Ok(chapter_sid) = chapter.url.parse::<i64>() else { continue };
        match groups.iter_mut().find(|(m, _)| *m == manga_sid) {
            Some((_, list)) => list.push(chapter_sid),
            None => groups.push((manga_sid, vec![chapter_sid])),
        }
    }
    Ok(groups)
}

#[tauri::command]
pub async fn get_trackers(state: State<'_, AppState>) -> AppResult<Vec<Tracker>> {
    state.sources.suwayomi_bridge().trackers().await
}

/// Opens the tracker's OAuth page in the system browser and waits for it to come back to a
/// one-shot loopback server. Suwayomi's registered redirect (suwayomi.org/tracker-oauth) forwards
/// the browser to the `redirectUrl` carried in `state`, appending the token/code as a query string.
#[tauri::command]
pub async fn tracker_login_oauth(state: State<'_, AppState>, tracker_id: i64) -> AppResult<bool> {
    let bridge = state.sources.suwayomi_bridge();
    let tracker = bridge
        .trackers()
        .await?
        .into_iter()
        .find(|t| t.id == tracker_id)
        .ok_or_else(|| AppError::NotFound(format!("tracker {tracker_id}")))?;
    let auth_url = tracker
        .auth_url
        .ok_or_else(|| AppError::InvalidInput(format!("{} logs in with a username and password", tracker.name)))?;

    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let redirect = format!("http://127.0.0.1:{port}/tracker-oauth");
    let oauth_state = serde_json::json!({ "redirectUrl": redirect, "clientName": "Mihon Desktop" }).to_string();
    let sep = if auth_url.contains('?') { '&' } else { '?' };
    open_external(&format!("{auth_url}{sep}state={}", percent_encode(&oauth_state)))?;

    let callback = tokio::time::timeout(OAUTH_TIMEOUT, wait_for_callback(listener, port))
        .await
        .map_err(|_| AppError::Source("Timed out waiting for the browser login".into()))??;
    let ok = bridge.login_tracker_oauth(tracker_id, &callback).await?;
    if !ok {
        return Err(AppError::Source(format!("{} did not accept the login", tracker.name)));
    }
    Ok(ok)
}

/// Fallback for when the browser can't reach the loopback server: the user pastes the URL the
/// browser ended on.
#[tauri::command]
pub async fn tracker_login_callback(state: State<'_, AppState>, tracker_id: i64, callback_url: String) -> AppResult<bool> {
    let url = callback_url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) || !url.contains(['?', '#']) {
        return Err(AppError::InvalidInput("paste the full address the browser ended on".into()));
    }
    // Suwayomi reads the token/code from the query string; implicit-grant trackers put it after '#'.
    let normalized = match url.split_once('#') {
        Some((base, frag)) if !base.contains('?') => format!("{base}?{frag}"),
        Some((base, frag)) => format!("{base}&{frag}"),
        None => url.to_string(),
    };
    state.sources.suwayomi_bridge().login_tracker_oauth(tracker_id, &normalized).await
}

#[tauri::command]
pub async fn tracker_login_credentials(
    state: State<'_, AppState>,
    tracker_id: i64,
    username: String,
    password: String,
) -> AppResult<bool> {
    let ok = state
        .sources
        .suwayomi_bridge()
        .login_tracker_credentials(tracker_id, username.trim(), &password)
        .await?;
    if !ok {
        return Err(AppError::Source("Login failed: check the username and password".into()));
    }
    Ok(ok)
}

#[tauri::command]
pub async fn tracker_logout(state: State<'_, AppState>, tracker_id: i64) -> AppResult<()> {
    state.sources.suwayomi_bridge().logout_tracker(tracker_id).await
}

#[tauri::command]
pub async fn get_manga_tracking(state: State<'_, AppState>, manga_id: i64) -> AppResult<MangaTracking> {
    let bridge = state.sources.suwayomi_bridge();
    let trackers = bridge.trackers().await.unwrap_or_default();
    let Some(sid) = suwayomi_id_of(&state, manga_id)? else {
        return Ok(MangaTracking { supported: false, trackers, records: Vec::new() });
    };
    let records = bridge.track_records(sid).await?;
    Ok(MangaTracking { supported: true, trackers, records })
}

#[tauri::command]
pub async fn search_tracker(state: State<'_, AppState>, tracker_id: i64, query: String) -> AppResult<Vec<TrackSearchResult>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    state.sources.suwayomi_bridge().search_tracker(tracker_id, q).await
}

#[tauri::command]
pub async fn bind_track(
    state: State<'_, AppState>,
    manga_id: i64,
    tracker_id: i64,
    remote_id: String,
    private: Option<bool>,
) -> AppResult<TrackRecord> {
    let sid = suwayomi_id_of(&state, manga_id)?
        .ok_or_else(|| AppError::InvalidInput("tracking needs an entry from a Suwayomi source".into()))?;
    let bridge = state.sources.suwayomi_bridge();
    let record = bridge.bind_track(sid, tracker_id, &remote_id, private.unwrap_or(false)).await?;
    // Like Mihon, a new binding starts from the progress already read here.
    let _ = push_read_state(&state, manga_id).await;
    let _ = bridge.track_progress(sid).await;
    Ok(record)
}

#[tauri::command]
pub async fn update_track(state: State<'_, AppState>, record_id: i64, patch: Value) -> AppResult<()> {
    state.sources.suwayomi_bridge().update_track(record_id, &patch).await
}

#[tauri::command]
pub async fn unbind_track(state: State<'_, AppState>, record_id: i64, delete_remote: Option<bool>) -> AppResult<()> {
    state
        .sources
        .suwayomi_bridge()
        .unbind_track(record_id, delete_remote.unwrap_or(false))
        .await
}

/// Sends this entry's read progress to all its bound trackers. Returns how many trackers it reached.
#[tauri::command]
pub async fn sync_tracking(state: State<'_, AppState>, manga_id: i64) -> AppResult<usize> {
    let Some(sid) = suwayomi_id_of(&state, manga_id)? else { return Ok(0) };
    let bridge = state.sources.suwayomi_bridge();
    let records = bridge.track_records(sid).await?;
    if records.is_empty() {
        return Ok(0);
    }
    push_read_state(&state, manga_id).await?;
    bridge.track_progress(sid).await?;
    Ok(records.len())
}

/// Suwayomi computes tracker progress from its own read flags, which only we update.
async fn push_read_state(state: &AppState, manga_id: i64) -> AppResult<()> {
    let chapters = state.db.with(|c| queries::get_chapters_by_manga(c, manga_id))?;
    let read: Vec<i64> = chapters.iter().filter(|c| c.read).filter_map(|c| c.url.parse().ok()).collect();
    state.sources.suwayomi_bridge().set_chapters_read(&read, true).await
}

async fn wait_for_callback(listener: TcpListener, port: u16) -> AppResult<String> {
    loop {
        let (mut sock, _) = listener.accept().await?;
        let mut buf = vec![0u8; 16 * 1024];
        let mut len = 0;
        while len < buf.len() {
            let n = sock.read(&mut buf[len..]).await?;
            if n == 0 {
                break;
            }
            len += n;
            if buf[..len].windows(4).any(|w| w == b"\r\n\r\n") {
                break;
            }
        }
        let request = String::from_utf8_lossy(&buf[..len]);
        let target = request
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("")
            .to_string();
        if !target.starts_with("/tracker-oauth") || !target.contains('?') {
            let _ = sock
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            continue;
        }
        let body = "<!doctype html><meta charset=utf-8><title>Mihon Desktop</title>\
            <body style=\"font-family:system-ui;background:#111414;color:#E1E3E3;display:grid;place-items:center;height:100vh;margin:0\">\
            <p>Logged in. You can close this tab and return to Mihon Desktop.</p></body>";
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = sock.write_all(resp.as_bytes()).await;
        let _ = sock.shutdown().await;
        return Ok(format!("http://127.0.0.1:{port}{target}"));
    }
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
