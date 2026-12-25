use crate::commands::tracking::{suwayomi_chapters, suwayomi_id_of};
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::sources::local::LOCAL_SOURCE_ID;
use crate::sources::novel::NOVEL_PREFIX;
use crate::AppState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub async fn get_library(
    state: State<'_, AppState>,
    category_id: Option<i64>,
    search: Option<String>,
    favorites_only: Option<bool>,
) -> AppResult<Vec<MangaWithCounts>> {
    state
        .db
        .with(|c| queries::get_library(c, category_id, search, favorites_only.unwrap_or(true)))
}

#[tauri::command]
pub async fn get_manga_detail(state: State<'_, AppState>, manga_id: i64) -> AppResult<MangaDetail> {
    state.db.with(|c| queries::get_manga_detail(c, manga_id))
}

/// Import a manga folder or a library folder of manga; returns the refreshed library.
#[tauri::command]
pub async fn add_local_folder(state: State<'_, AppState>, path: String) -> AppResult<Vec<MangaWithCounts>> {
    if !Path::new(&path).is_dir() {
        return Err(AppError::InvalidInput(format!("not a directory: {path}")));
    }
    let source = state.sources.get(LOCAL_SOURCE_ID)?;
    let scanned = source.scan_library(&path).await?;
    if scanned.is_empty() {
        return Err(AppError::InvalidInput("no manga found in that folder".into()));
    }
    state.db.with(|c| {
        for m in &scanned {
            queries::upsert_manga(c, LOCAL_SOURCE_ID, m, true)?;
        }
        queries::get_library(c, None, None, true)
    })
}

#[tauri::command]
pub async fn toggle_favorite(state: State<'_, AppState>, manga_id: i64) -> AppResult<bool> {
    state.db.with(|c| queries::toggle_favorite(c, manga_id))
}

#[tauri::command]
pub async fn get_categories(state: State<'_, AppState>) -> AppResult<Vec<Category>> {
    state.db.with(|c| queries::get_categories(c))
}

#[tauri::command]
pub async fn create_category(state: State<'_, AppState>, name: String) -> AppResult<Category> {
    state.db.with(|c| queries::create_category(c, &name))
}

#[tauri::command]
pub async fn set_manga_categories(
    state: State<'_, AppState>,
    manga_id: i64,
    category_ids: Vec<i64>,
) -> AppResult<()> {
    state.db.with(|c| queries::set_manga_categories(c, manga_id, &category_ids))
}

#[tauri::command]
pub async fn get_history(state: State<'_, AppState>, limit: Option<i64>) -> AppResult<Vec<HistoryEntry>> {
    state.db.with(|c| queries::get_history(c, limit.unwrap_or(100).clamp(1, 500)))
}

#[tauri::command]
pub async fn get_updates(state: State<'_, AppState>, limit: Option<i64>) -> AppResult<Vec<UpdateEntry>> {
    state.db.with(|c| queries::get_recent_updates(c, limit.unwrap_or(100).clamp(1, 500)))
}

#[tauri::command]
pub async fn get_sources(state: State<'_, AppState>) -> AppResult<Vec<SourceInfo>> {
    let mut sources = state.sources.list();
    if let Ok(suwayomi) = state.sources.suwayomi_bridge().list_sources().await {
        sources.extend(suwayomi);
    }
    Ok(sources)
}

#[tauri::command]
pub async fn delete_category(state: State<'_, AppState>, category_id: i64) -> AppResult<()> {
    state.db.with(|c| queries::delete_category(c, category_id))
}

#[tauri::command]
pub async fn rename_category(state: State<'_, AppState>, category_id: i64, name: String) -> AppResult<()> {
    state.db.with(|c| queries::rename_category(c, category_id, &name))
}

#[tauri::command]
pub async fn delete_history_entry(state: State<'_, AppState>, history_id: i64) -> AppResult<()> {
    state.db.with(|c| queries::delete_history_entry(c, history_id))
}

#[tauri::command]
pub async fn clear_history(state: State<'_, AppState>) -> AppResult<()> {
    state.db.with(|c| queries::clear_history(c))
}

#[tauri::command]
pub async fn get_library_stats(state: State<'_, AppState>) -> AppResult<LibraryStats> {
    state.db.with(|c| queries::get_library_stats(c))
}

#[tauri::command]
pub async fn get_last_library_update(state: State<'_, AppState>) -> AppResult<Option<i64>> {
    state
        .db
        .with(|c| queries::get_setting(c, "last_library_update"))
        .map(|v| v.and_then(|s| s.parse::<i64>().ok()))
}

/// Mihon's "Skip updating entries" restrictions.
const SKIP_HAS_UNREAD: &str = "has_unread";
const SKIP_NOT_STARTED: &str = "not_started";
const SKIP_COMPLETED: &str = "completed";

#[tauri::command]
pub async fn refresh_library(state: State<'_, AppState>, skip: Option<Vec<String>>) -> AppResult<LibraryUpdateResult> {
    let skip = skip.unwrap_or_default();
    let favorites = state.db.with(|c| queries::get_library(c, None, None, true))?;
    let (mut new_chapter_ids, mut new_novel_chapter_ids) = (Vec::new(), Vec::new());
    for entry in favorites {
        let read_any = entry.chapter_count > entry.unread_count;
        if (skip.iter().any(|s| s == SKIP_HAS_UNREAD) && entry.unread_count > 0)
            || (skip.iter().any(|s| s == SKIP_NOT_STARTED) && entry.chapter_count > 0 && !read_any)
            || (skip.iter().any(|s| s == SKIP_COMPLETED) && entry.manga.status == 2)
        {
            continue;
        }
        if let Ok(ids) = refresh_one(&state, &entry.manga).await {
            if entry.manga.source_id.starts_with(NOVEL_PREFIX) {
                new_novel_chapter_ids.extend(ids);
            } else {
                new_chapter_ids.extend(ids);
            }
        }
    }
    let now = queries::now_secs();
    state
        .db
        .with(|c| queries::set_setting(c, "last_library_update", &now.to_string()))?;
    Ok(LibraryUpdateResult { timestamp: now, new_chapter_ids, new_novel_chapter_ids })
}

/// Re-fetches one entry from its source. Returns the ids of chapters that weren't known before.
async fn refresh_one(state: &AppState, m: &Manga) -> AppResult<Vec<i64>> {
    let source = state.sources.get(&m.source_id)?;
    let before = state.db.with(|c| queries::chapter_ids_by_url(c, m.id))?;
    let info = if source.is_local() {
        source
            .scan_library(&m.url)
            .await?
            .into_iter()
            .find(|s| s.url == m.url)
            .ok_or_else(|| AppError::NotFound(m.url.clone()))?
    } else {
        source.get_manga_info(&m.url).await?
    };
    state.db.with(|c| queries::upsert_manga(c, &m.source_id, &info, m.favorite))?;
    let after = state.db.with(|c| queries::chapter_ids_by_url(c, m.id))?;
    // A first fetch isn't "new chapters".
    if before.is_empty() {
        return Ok(Vec::new());
    }
    Ok(after.into_iter().filter(|(url, _)| !before.contains_key(url)).map(|(_, id)| id).collect())
}

#[tauri::command]
pub async fn refresh_manga(state: State<'_, AppState>, manga_id: i64) -> AppResult<MangaDetail> {
    let manga = state.db.with(|c| queries::get_manga_by_id(c, manga_id))?;
    refresh_one(&state, &manga).await?;
    state.db.with(|c| queries::get_manga_detail(c, manga_id))
}

/// Moves a library entry to `to_id`, the same series on another source, with everything the user
/// had on it. Without `replace`, both stay in the library.
#[tauri::command]
pub async fn migrate_manga(
    state: State<'_, AppState>,
    from_id: i64,
    to_id: i64,
    replace: bool,
) -> AppResult<MigrateResult> {
    let target = state.db.with(|c| queries::get_manga_by_id(c, to_id))?;
    // The saved copy may be old; without the latest chapters some progress would be missed.
    if let Err(e) = refresh_one(&state, &target).await {
        eprintln!("[migrate] using the saved chapters: {e}");
    }
    let read = state.db.with(|c| queries::migrate_entry(c, from_id, to_id, replace))?;
    let bridge = state.sources.suwayomi_bridge();
    for (_, ids) in suwayomi_chapters(&state, &read)? {
        // Suwayomi may be offline; the local state is what the app shows.
        let _ = bridge.set_chapters_read(&ids, true).await;
    }
    let failed_trackers = move_trackers(&state, from_id, to_id, replace).await.unwrap_or_else(|e| {
        eprintln!("[migrate] could not read the trackers: {e}");
        Vec::new()
    });
    Ok(MigrateResult { manga_id: to_id, failed_trackers })
}

/// Links the trackers of `from` to `to`; with `unlink_old`, also drops the old links (never the
/// entry on the tracker's site). Returns the names of trackers that failed.
async fn move_trackers(state: &AppState, from: i64, to: i64, unlink_old: bool) -> AppResult<Vec<String>> {
    let (Some(from), Some(to)) = (suwayomi_id_of(state, from)?, suwayomi_id_of(state, to)?) else {
        return Ok(Vec::new());
    };
    let bridge = state.sources.suwayomi_bridge();
    let records = bridge.track_records(from).await?;
    if records.is_empty() {
        return Ok(Vec::new());
    }
    let linked = bridge.track_records(to).await?;
    let trackers = bridge.trackers().await?;
    let mut failed = Vec::new();
    for record in records {
        if !linked.iter().any(|l| l.tracker_id == record.tracker_id) {
            if let Err(e) = bridge.bind_track(to, record.tracker_id, &record.remote_id, record.private).await {
                let name = trackers.iter().find(|t| t.id == record.tracker_id).map(|t| t.name.clone());
                let name = name.unwrap_or_else(|| record.tracker_id.to_string());
                eprintln!("[migrate] could not move {name}: {e}");
                failed.push(name);
                continue;
            }
        }
        if unlink_old {
            let _ = bridge.unbind_track(record.id, false).await;
        }
    }
    Ok(failed)
}

/// The entry's page on its source website (Mihon's WebView / Share).
#[tauri::command]
pub async fn get_manga_web_url(state: State<'_, AppState>, manga_id: i64) -> AppResult<Option<String>> {
    if let Some(sid) = suwayomi_id_of(&state, manga_id)? {
        return state.sources.suwayomi_bridge().manga_web_url(sid).await;
    }
    let manga = state.db.with(|c| queries::get_manga_by_id(c, manga_id))?;
    if let Some(source) = state.sources.novel(&manga.source_id)? {
        return source.web_url(&manga.url, true).await.map(Some);
    }
    Ok(None)
}

#[tauri::command]
pub async fn set_manga_notes(state: State<'_, AppState>, manga_id: i64, notes: String) -> AppResult<()> {
    state.db.with(|c| queries::set_manga_notes(c, manga_id, notes.trim_end()))
}

/// Mihon's "Clear database": removes entries that aren't in the library.
#[tauri::command]
pub async fn clear_database(state: State<'_, AppState>) -> AppResult<usize> {
    state.db.with(|c| queries::clear_non_library(c))
}

#[tauri::command]
pub async fn export_backup(state: State<'_, AppState>) -> AppResult<String> {
    let backup = state.db.with(|c| crate::db::backup::export(c))?;
    serde_json::to_string_pretty(&backup).map_err(|e| AppError::Internal(e.to_string()))
}

/// Restores a backup made by `export_backup`, merging into the current library. Returns the number of entries.
#[tauri::command]
pub async fn import_backup(state: State<'_, AppState>, json: String) -> AppResult<usize> {
    let backup: crate::db::backup::Backup =
        serde_json::from_str(&json).map_err(|e| AppError::InvalidInput(format!("not a Nihao backup: {e}")))?;
    state.db.with(|c| crate::db::backup::import(c, &backup))
}

#[tauri::command]
pub async fn clear_image_cache(state: State<'_, AppState>) -> AppResult<()> {
    state.cache.clear();
    Ok(())
}

