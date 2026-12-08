use crate::commands::system::open_external;
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::sources::suwayomi_track::suwayomi_manga_id;
use crate::sources::SUWAYOMI_PREFIX;
use crate::AppState;
use serde_json::{json, Value};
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
    let mut record = bridge.bind_track(sid, tracker_id, &remote_id, private.unwrap_or(false)).await?;

    // Mihon's SyncChapterProgressWithTrack: chapters the tracker has already counted become read
    // here, and if this entry was read further (counting only continuous reading), the tracker
    // gets that number.
    pull_progress(&state, manga_id, record.last_chapter_read).await?;
    let chapters = state.db.with(|c| queries::get_chapters_by_manga(c, manga_id))?;
    let local = continuous_read(&chapters);
    if local > record.last_chapter_read {
        match bridge.update_track(record.id, &json!({ "lastChapterRead": local })).await {
            Ok(()) => record.last_chapter_read = local,
            Err(e) => eprintln!("[tracking] could not send chapter {local} to tracker {tracker_id}: {e}"),
        }
    }
    Ok(record)
}

/// Updates a track record. When the chapter number changes, local chapters up to it become read,
/// as in Mihon. Returns how many local chapters that marked as read.
#[tauri::command]
pub async fn update_track(state: State<'_, AppState>, manga_id: i64, record_id: i64, patch: Value) -> AppResult<usize> {
    let bridge = state.sources.suwayomi_bridge();
    bridge.update_track(record_id, &patch).await?;
    let Some(last) = patch.get("lastChapterRead").and_then(Value::as_f64).filter(|n| *n > 0.0) else {
        return Ok(0);
    };
    Ok(pull_progress(&state, manga_id, last).await?)
}

#[tauri::command]
pub async fn unbind_track(state: State<'_, AppState>, record_id: i64, delete_remote: Option<bool>) -> AppResult<()> {
    state
        .sources
        .suwayomi_bridge()
        .unbind_track(record_id, delete_remote.unwrap_or(false))
        .await
}

/// What a tracker refresh did.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackRefresh {
    /// Local chapters that became read from the trackers' chapter numbers.
    pub marked: usize,
    /// Names of the trackers that could not be reached.
    pub failed: Vec<String>,
}

/// Mihon's RefreshTracks: pulls every bound record of a logged-in tracker from the tracker's site,
/// then marks local chapters the trackers have already counted as read.
#[tauri::command]
pub async fn refresh_tracking(state: State<'_, AppState>, manga_id: i64) -> AppResult<TrackRefresh> {
    let Some(sid) = suwayomi_id_of(&state, manga_id)? else {
        return Ok(TrackRefresh { marked: 0, failed: Vec::new() });
    };
    let bridge = state.sources.suwayomi_bridge();
    let trackers = bridge.trackers().await?;
    let records = bridge.track_records(sid).await?;
    let mut failed = Vec::new();
    let mut last = 0.0_f64;
    for record in &records {
        let Some(tracker) = trackers.iter().find(|t| t.id == record.tracker_id && t.is_logged_in) else { continue };
        match bridge.fetch_track(record.id).await {
            Ok(fresh) => last = last.max(fresh.last_chapter_read),
            Err(e) => {
                eprintln!("[tracking] could not refresh {}: {e}", tracker.name);
                failed.push(tracker.name.clone());
            }
        }
    }
    let marked = pull_progress(&state, manga_id, last).await?;
    Ok(TrackRefresh { marked, failed })
}

/// Sends this entry's progress to its bound trackers, as Mihon's TrackChapter does after reading
/// or marking chapters read: every logged-in tracker behind the highest read chapter number gets
/// it. Returns how many trackers were updated.
#[tauri::command]
pub async fn sync_tracking(state: State<'_, AppState>, manga_id: i64) -> AppResult<usize> {
    let Some(sid) = suwayomi_id_of(&state, manga_id)? else { return Ok(0) };
    let bridge = state.sources.suwayomi_bridge();
    let records = bridge.track_records(sid).await?;
    if records.is_empty() {
        return Ok(0);
    }
    let chapters = state.db.with(|c| queries::get_chapters_by_manga(c, manga_id))?;
    let highest = highest_read(&chapters);
    if highest <= 0.0 {
        return Ok(0);
    }
    let logged_in: Vec<i64> = bridge
        .trackers()
        .await?
        .into_iter()
        .filter(|t| t.is_logged_in)
        .map(|t| t.id)
        .collect();
    let mut updated = 0;
    for record in records
        .iter()
        .filter(|r| logged_in.contains(&r.tracker_id) && highest > r.last_chapter_read)
    {
        match bridge.update_track(record.id, &json!({ "lastChapterRead": highest })).await {
            Ok(()) => updated += 1,
            Err(e) => eprintln!("[tracking] could not send chapter {highest} to tracker {}: {e}", record.tracker_id),
        }
    }
    Ok(updated)
}

/// Highest numbered chapter read here. Unnumbered chapters (number <= 0) never count.
fn highest_read(chapters: &[Chapter]) -> f64 {
    chapters
        .iter()
        .filter(|c| c.read && c.chapter_number > 0.0)
        .map(|c| c.chapter_number)
        .fold(0.0, f64::max)
}

/// Mihon's "continuous reading": the last chapter of the unbroken read run from the first chapter.
fn continuous_read(chapters: &[Chapter]) -> f64 {
    let mut numbered: Vec<&Chapter> = chapters.iter().filter(|c| c.chapter_number > 0.0).collect();
    numbered.sort_by(|a, b| a.chapter_number.total_cmp(&b.chapter_number));
    numbered
        .iter()
        .take_while(|c| c.read)
        .last()
        .map(|c| c.chapter_number)
        .unwrap_or(0.0)
}

/// Marks local chapters numbered up to `last` as read, here and in Suwayomi. Returns how many.
async fn pull_progress(state: &AppState, manga_id: i64, last: f64) -> AppResult<usize> {
    if !(last > 0.0) {
        return Ok(0);
    }
    let ids = state.db.with(|c| queries::mark_read_up_to(c, manga_id, last))?;
    if ids.is_empty() {
        return Ok(0);
    }
    for (_, chapter_sids) in suwayomi_chapters(state, &ids)? {
        if let Err(e) = state.sources.suwayomi_bridge().set_chapters_read(&chapter_sids, true).await {
            eprintln!("[tracking] could not mark chapters read in Suwayomi: {e}");
        }
    }
    Ok(ids.len())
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
