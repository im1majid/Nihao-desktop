use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::commands::tracking::{suwayomi_chapters, suwayomi_id_of};
use crate::sources::SUWAYOMI_PREFIX;
use crate::AppState;
use std::collections::HashMap;
use tauri::State;

#[tauri::command]
pub async fn get_chapters(state: State<'_, AppState>, manga_id: i64) -> AppResult<Vec<Chapter>> {
    state.db.with(|c| queries::get_chapters_by_manga(c, manga_id))
}

/// Lists a chapter's pages and warms the first few into the cache.
#[tauri::command]
pub async fn get_chapter_pages(state: State<'_, AppState>, chapter_id: i64) -> AppResult<Vec<Page>> {
    let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
    let source = state.sources.get(&source_id)?;
    let pages = source.get_page_list(&chapter.url).await?;
    state.db.with(|c| queries::set_page_count(c, chapter_id, pages.len() as i64))?;
    state.cache.prefetch_next(source, chapter_id, chapter.url, 0, pages.len());
    Ok(pages
        .into_iter()
        .map(|p| Page { index: p.index, chapter_id, filename: p.name })
        .collect())
}

#[tauri::command]
pub async fn update_progress(
    state: State<'_, AppState>,
    chapter_id: i64,
    page: i64,
    duration_secs: Option<i64>,
    incognito: Option<bool>,
) -> AppResult<bool> {
    if page < 0 {
        return Err(AppError::InvalidInput("page must be >= 0".into()));
    }
    let record_history = !incognito.unwrap_or(false);
    state.db.with(|c| {
        queries::update_chapter_progress(
            c,
            chapter_id,
            page,
            duration_secs.unwrap_or(0).clamp(0, 86_400),
            record_history,
        )
    })
}

#[tauri::command]
pub async fn toggle_chapter_bookmark(state: State<'_, AppState>, chapter_id: i64) -> AppResult<bool> {
    state.db.with(|c| queries::toggle_chapter_bookmark(c, chapter_id))
}

#[tauri::command]
pub async fn mark_chapter_read(state: State<'_, AppState>, chapter_id: i64, read: bool) -> AppResult<()> {
    state.db.with(|c| queries::mark_chapter_read(c, chapter_id, read))
}


/// Marks chapters read/unread here and mirrors it to Suwayomi, whose read flags drive tracker
/// progress. With `delete_downloaded`, downloads of chapters marked read are removed (Mihon's
/// "After manually marked as read").
#[tauri::command]
pub async fn set_chapters_read(
    state: State<'_, AppState>,
    chapter_ids: Vec<i64>,
    read: bool,
    delete_downloaded: Option<bool>,
) -> AppResult<()> {
    state.db.with(|c| queries::set_chapters_read(c, &chapter_ids, read))?;
    let bridge = state.sources.suwayomi_bridge();
    for (_, ids) in suwayomi_chapters(&state, &chapter_ids)? {
        // Suwayomi may be offline; the local state is what the app shows.
        let _ = bridge.set_chapters_read(&ids, read).await;
        if read && delete_downloaded.unwrap_or(false) && bridge.delete_downloads(&ids).await.is_ok() {
            let flags: HashMap<String, bool> = ids.iter().map(|id| (id.to_string(), false)).collect();
            for id in &chapter_ids {
                let manga_id = state.db.with(|c| queries::get_chapter_by_id(c, *id))?.manga_id;
                state.db.with(|c| queries::set_downloaded_flags(c, manga_id, &flags))?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn set_chapters_bookmark(state: State<'_, AppState>, chapter_ids: Vec<i64>, bookmark: bool) -> AppResult<()> {
    state.db.with(|c| queries::set_chapters_bookmark(c, &chapter_ids, bookmark))
}

/// Queues chapters in Suwayomi's downloader. Returns how many were queued.
#[tauri::command]
pub async fn download_chapters(state: State<'_, AppState>, chapter_ids: Vec<i64>) -> AppResult<usize> {
    let groups = suwayomi_chapters(&state, &chapter_ids)?;
    let ids: Vec<i64> = groups.into_iter().flat_map(|(_, ids)| ids).collect();
    if ids.is_empty() {
        return Err(AppError::InvalidInput(
            "Only chapters from Suwayomi sources can be downloaded (local chapters are already on disk)".into(),
        ));
    }
    state.sources.suwayomi_bridge().enqueue_downloads(&ids).await?;
    Ok(ids.len())
}

#[tauri::command]
pub async fn delete_downloaded_chapters(state: State<'_, AppState>, chapter_ids: Vec<i64>) -> AppResult<()> {
    let bridge = state.sources.suwayomi_bridge();
    for (_, ids) in suwayomi_chapters(&state, &chapter_ids)? {
        bridge.delete_downloads(&ids).await?;
    }
    Ok(())
}

/// Re-reads which chapters Suwayomi has downloaded for this entry.
#[tauri::command]
pub async fn refresh_download_state(state: State<'_, AppState>, manga_id: i64) -> AppResult<()> {
    let Some(sid) = suwayomi_id_of(&state, manga_id)? else { return Ok(()) };
    let flags = state.sources.suwayomi_bridge().downloaded_flags(sid).await?;
    state.db.with(|c| queries::set_downloaded_flags(c, manga_id, &flags))
}

/// The chapter's page on the source's website (Mihon's reader "Open in WebView/browser" and "Share").
#[tauri::command]
pub async fn get_chapter_web_url(state: State<'_, AppState>, chapter_id: i64) -> AppResult<Option<String>> {
    let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
    if source_id.starts_with(SUWAYOMI_PREFIX) {
        let Ok(sid) = chapter.url.parse::<i64>() else { return Ok(None) };
        return state.sources.suwayomi_bridge().chapter_web_url(sid).await;
    }
    Ok(match source_id.as_str() {
        "mangadex" => Some(format!("https://mangadex.org/chapter/{}", chapter.url)),
        _ => None,
    })
}
