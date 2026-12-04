use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::sources::local::LOCAL_SOURCE_ID;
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

#[tauri::command]
pub async fn refresh_library(state: State<'_, AppState>) -> AppResult<i64> {
    let favorites = state.db.with(|c| queries::get_library(c, None, None, true))?;
    for entry in favorites {
        let m = entry.manga;
        let Ok(source) = state.sources.get(&m.source_id) else {
            continue;
        };
        if source.is_local() {
            if let Ok(scanned) = source.scan_library(&m.url).await {
                if let Some(first) = scanned.into_iter().find(|s| s.url == m.url).or_else(|| None) {
                    let _ = state.db.with(|c| queries::upsert_manga(c, &m.source_id, &first, true));
                }
            }
        } else if let Ok(info) = source.get_manga_info(&m.url).await {
            let _ = state.db.with(|c| queries::upsert_manga(c, &m.source_id, &info, true));
        }
    }
    let now = queries::now_secs();
    state
        .db
        .with(|c| queries::set_setting(c, "last_library_update", &now.to_string()))?;
    Ok(now)
}

#[tauri::command]
pub async fn clear_image_cache(state: State<'_, AppState>) -> AppResult<()> {
    state.cache.clear();
    Ok(())
}

