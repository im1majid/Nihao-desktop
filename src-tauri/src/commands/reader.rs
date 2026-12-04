use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::AppState;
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
) -> AppResult<()> {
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

