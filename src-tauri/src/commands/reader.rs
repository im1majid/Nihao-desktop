use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::commands::tracking::{suwayomi_chapters, suwayomi_id_of};
use crate::sources::novel::{NOVEL_PAGE_COUNT, NOVEL_PREFIX};
use crate::sources::SUWAYOMI_PREFIX;
use crate::AppState;
use std::collections::HashMap;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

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
pub async fn get_chapter_text(state: State<'_, AppState>, chapter_id: i64) -> AppResult<String> {
    load_chapter_text(&state, chapter_id).await
}

async fn load_chapter_text(state: &AppState, chapter_id: i64) -> AppResult<String> {
    let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
    let html = match state.db.with(|c| queries::chapter_text(c, chapter_id))? {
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

/// Of `chapter_ids`, those of novels that are not downloaded yet, with their entries' ids.
fn novel_chapters(state: &AppState, chapter_ids: &[i64]) -> AppResult<Vec<(i64, i64)>> {
    state.db.with(|c| {
        let mut out = Vec::new();
        for id in chapter_ids {
            let (chapter, source_id) = queries::get_chapter_context(c, *id)?;
            if source_id.starts_with(NOVEL_PREFIX) && !chapter.downloaded {
                out.push((*id, chapter.manga_id));
            }
        }
        Ok(out)
    })
}

/// Pause between two chapters, to go easy on the sites.
const NOVEL_DOWNLOAD_PAUSE: Duration = Duration::from_millis(700);
/// How many downloaded chapters the open screen may lag behind.
const NOVEL_REFRESH_EVERY: usize = 5;
static NOVEL_DOWNLOADS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Saves novel chapters one after the other in the background.
fn download_novel_chapters(app: AppHandle, chapters: Vec<(i64, i64)>) {
    tauri::async_runtime::spawn(async move {
        let _one = NOVEL_DOWNLOADS.lock().await;
        let state = app.state::<AppState>();
        let mut failed: Option<AppError> = None;
        let count = chapters.len();
        for (i, (id, manga_id)) in chapters.into_iter().enumerate() {
            let saved = match load_chapter_text(&state, id).await {
                Ok(html) => state.db.with(|c| queries::save_chapter_text(c, id, &html)),
                Err(e) => Err(e),
            };
            if let Err(e) = saved {
                failed.get_or_insert(e);
            }
            if (i + 1) % NOVEL_REFRESH_EVERY == 0 || i + 1 == count {
                let _ = app.emit("manga:refreshed", manga_id);
            }
            if i + 1 < count {
                tokio::time::sleep(NOVEL_DOWNLOAD_PAUSE).await;
            }
        }
        if let Some(e) = failed {
            let _ = app.emit("novel:download-failed", e.to_string());
        }
    });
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
    if read && delete_downloaded.unwrap_or(false) {
        state.db.with(|c| queries::delete_chapter_texts(c, &chapter_ids))?;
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

/// Queues chapters in Suwayomi's downloader; the app saves novel chapters itself. Returns how many
/// were queued.
#[tauri::command]
pub async fn download_chapters(
    app: AppHandle,
    state: State<'_, AppState>,
    chapter_ids: Vec<i64>,
) -> AppResult<usize> {
    let novels = novel_chapters(&state, &chapter_ids)?;
    let novel_count = novels.len();
    if novel_count > 0 {
        download_novel_chapters(app, novels);
    }
    let groups = suwayomi_chapters(&state, &chapter_ids)?;
    let ids: Vec<i64> = groups.into_iter().flat_map(|(_, ids)| ids).collect();
    if ids.is_empty() {
        if novel_count > 0 {
            return Ok(novel_count);
        }
        return Err(AppError::InvalidInput(
            "These chapters are already downloaded, or are local files".into(),
        ));
    }
    state.sources.suwayomi_bridge().enqueue_downloads(&ids).await?;
    Ok(ids.len() + novel_count)
}

#[tauri::command]
pub async fn delete_downloaded_chapters(state: State<'_, AppState>, chapter_ids: Vec<i64>) -> AppResult<()> {
    state.db.with(|c| queries::delete_chapter_texts(c, &chapter_ids))?;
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
    if let Some(source) = state.sources.novel(&source_id)? {
        return source.web_url(&chapter.url, false).await.map(Some);
    }
    Ok(None)
}
