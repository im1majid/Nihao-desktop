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
    Ok(state.sources.list())
}

