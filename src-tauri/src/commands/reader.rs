use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::commands::tracking::suwayomi_chapters;
use crate::downloads::Downloads;
use crate::sources::novel::NOVEL_PAGE_COUNT;
use crate::sources::SUWAYOMI_PREFIX;
use crate::AppState;
use std::collections::HashMap;
use std::sync::Arc;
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

/// A novel chapter's text, as HTML from its source. The reader cleans it before showing it.
#[tauri::command]
pub async fn get_chapter_text(
    state: State<'_, AppState>,
    downloads: State<'_, Arc<Downloads>>,
    chapter_id: i64,
) -> AppResult<String> {
    let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
    let html = match downloads.read_chapter(chapter_id)? {
        Some(saved) => saved,
        None => {
            let source = state
                .sources
                .novel(&source_id)?
                .ok_or_else(|| AppError::InvalidInput("this chapter is not a novel chapter".into()))?;
            source.chapter_html(&chapter.url).await?
        }
    };
    if chapter.page_count != NOVEL_PAGE_COUNT {
        state.db.with(|c| queries::set_page_count(c, chapter_id, NOVEL_PAGE_COUNT))?;
    }
    Ok(html)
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
    downloads: State<'_, Arc<Downloads>>,
    chapter_ids: Vec<i64>,
    read: bool,
    delete_downloaded: Option<bool>,
) -> AppResult<()> {
    state.db.with(|c| queries::set_chapters_read(c, &chapter_ids, read))?;
    if read && delete_downloaded.unwrap_or(false) {
        downloads.delete_chapters(&chapter_ids)?;
    }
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

/// The chapter's page on the source's website (Mihon's reader "Open in WebView/browser" and "Share").
#[tauri::command]
pub async fn get_chapter_web_url(state: State<'_, AppState>, chapter_id: i64) -> AppResult<Option<String>> {
    let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
    if source_id.starts_with(SUWAYOMI_PREFIX) {
        let Ok(sid) = chapter.url.parse::<i64>() else { return Ok(None) };
        return state.sources.suwayomi_bridge().chapter_web_url(sid).await;
    }
    if let Some(source) = state.sources.novel(&source_id)? {
        return source.web_url(&chapter.url, false).await.map(Some);
    }
    Ok(None)
}
