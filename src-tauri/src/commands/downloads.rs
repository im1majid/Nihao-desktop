use crate::commands::system::open_folder;
use crate::commands::tracking::{suwayomi_chapters, suwayomi_id_of};
use crate::db::queries;
use crate::downloads::{folder_size, Downloads, QueueItem};
use crate::error::{AppError, AppResult};
use crate::sources::{blocking, novel::NOVEL_PREFIX, SUWAYOMI_PREFIX};
use crate::AppState;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;
use tauri::{AppHandle, State};

type Manager<'a> = State<'a, Arc<Downloads>>;

/// Queues chapters. `auto`: the app decided to, not the user, so a paused queue stays paused.
/// Returns how many were queued.
#[tauri::command]
pub async fn download_chapters(
    app: AppHandle,
    state: State<'_, AppState>,
    downloads: Manager<'_>,
    chapter_ids: Vec<i64>,
    auto: Option<bool>,
) -> AppResult<usize> {
    if !auto.unwrap_or(false) && downloads.paused() {
        downloads.set_paused(&app, false);
    }
    let novels = downloads.add(&app, &chapter_ids)?;
    let ids: Vec<i64> = suwayomi_chapters(&state, &chapter_ids)?.into_iter().flat_map(|(_, ids)| ids).collect();
    if ids.is_empty() {
        if novels > 0 {
            return Ok(novels);
        }
        return Err(AppError::InvalidInput("These chapters are already downloaded, or are local files".into()));
    }
    let bridge = state.sources.suwayomi_bridge();
    // Chapters that failed stay in Suwayomi's queue and would be ignored.
    let failed: Vec<i64> = bridge
        .download_queue()
        .await
        .map(|q| q.items.iter().filter(|i| i.failed && ids.contains(&i.chapter_id)).map(|i| i.chapter_id).collect())
        .unwrap_or_default();
    bridge.dequeue_downloads(&failed).await?;
    bridge.enqueue_downloads(&ids).await?;
    if downloads.paused() {
        bridge.pause_downloads(true).await?;
    }
    Ok(ids.len() + novels)
}

#[derive(Serialize)]
pub struct DownloadQueue {
    paused: bool,
    items: Vec<QueueItem>,
}

/// Everything waiting to be downloaded: novels, then comics.
#[tauri::command]
pub async fn get_download_queue(state: State<'_, AppState>, downloads: Manager<'_>) -> AppResult<DownloadQueue> {
    let mut items = downloads.items();
    // Without the engine there are no comics to show.
    if let Ok(queue) = state.sources.suwayomi_bridge().download_queue().await {
        state.db.with(|c| {
            for i in queue.items {
                let source_id = format!("{SUWAYOMI_PREFIX}{}", i.source_id);
                let ours = queries::find_chapter(c, &source_id, &i.manga_id.to_string(), &i.chapter_id.to_string())?;
                items.push(i.into_item(ours));
            }
            Ok(())
        })?;
    }
    Ok(DownloadQueue { paused: downloads.paused(), items })
}

#[tauri::command]
pub async fn set_downloads_paused(
    app: AppHandle,
    state: State<'_, AppState>,
    downloads: Manager<'_>,
    paused: bool,
) -> AppResult<()> {
    downloads.set_paused(&app, paused);
    let bridge = state.sources.suwayomi_bridge();
    match bridge.download_queue().await {
        Ok(q) if q.running == paused && q.items.iter().any(|i| !i.failed) => bridge.pause_downloads(paused).await,
        // Nothing to pause or resume there, or the engine is off.
        _ => Ok(()),
    }
}

/// Takes chapters out of the queue; without any ids, all of them.
#[tauri::command]
pub async fn cancel_downloads(
    state: State<'_, AppState>,
    downloads: Manager<'_>,
    chapter_ids: Option<Vec<i64>>,
    engine_ids: Option<Vec<i64>>,
) -> AppResult<()> {
    let bridge = state.sources.suwayomi_bridge();
    if chapter_ids.is_none() && engine_ids.is_none() {
        downloads.cancel(None);
        return match bridge.download_queue().await {
            Ok(q) if !q.items.is_empty() => bridge.clear_downloads().await,
            _ => Ok(()),
        };
    }
    downloads.cancel(Some(&chapter_ids.unwrap_or_default()));
    let wanted = engine_ids.unwrap_or_default();
    if wanted.is_empty() {
        return Ok(());
    }
    let queued = bridge.download_queue().await?.items;
    let ids: Vec<i64> = queued.iter().map(|i| i.chapter_id).filter(|id| wanted.contains(id)).collect();
    bridge.dequeue_downloads(&ids).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedChapter {
    chapter_id: Option<i64>,
    engine_id: Option<i64>,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedManga {
    /// `None`: Suwayomi has it, but the app no longer knows the entry.
    manga_id: Option<i64>,
    title: String,
    source_name: String,
    is_novel: bool,
    bytes: u64,
    /// What `open_downloads_folder` opens for it.
    folder: String,
    chapters: Vec<DownloadedChapter>,
}

#[derive(Serialize)]
pub struct DownloadedList {
    entries: Vec<DownloadedManga>,
    /// Why comics are missing from the list (the engine isn't running).
    error: Option<String>,
}

/// Everything that is downloaded, by entry.
#[tauri::command]
pub async fn get_downloaded(state: State<'_, AppState>, downloads: Manager<'_>) -> AppResult<DownloadedList> {
    let mut entries: Vec<DownloadedManga> = Vec::new();
    let names: std::collections::HashMap<String, String> =
        state.sources.list().into_iter().map(|s| (s.id, s.name)).collect();
    for (manga, id, name, path) in state.db.with(|c| queries::downloaded_novel_chapters(c))? {
        let bytes = std::fs::metadata(downloads.novels_dir().join(&path)).map(|m| m.len()).unwrap_or(0);
        if entries.last().is_none_or(|e| e.manga_id != Some(manga.id)) {
            entries.push(DownloadedManga {
                manga_id: Some(manga.id),
                source_name: names.get(&manga.source_id).cloned().unwrap_or_else(|| manga.source_id.trim_start_matches(NOVEL_PREFIX).into()),
                title: manga.title,
                is_novel: true,
                bytes: 0,
                folder: path.rsplit_once('/').map(|(dir, _)| dir.to_string()).unwrap_or_default(),
                chapters: Vec::new(),
            });
        }
        if let Some(entry) = entries.last_mut() {
            entry.bytes += bytes;
            entry.chapters.push(DownloadedChapter { chapter_id: Some(id), engine_id: None, name });
        }
    }

    let error = match state.sources.suwayomi_bridge().downloaded_chapters().await {
        Ok(list) => {
            let mut comics: BTreeMap<i64, DownloadedManga> = BTreeMap::new();
            state.db.with(|c| {
                let mut ours = Vec::new();
                for d in list {
                    let source_id = format!("{SUWAYOMI_PREFIX}{}", d.source_id);
                    let found =
                        queries::find_chapter(c, &source_id, &d.manga_id.to_string(), &d.chapter_id.to_string())?;
                    ours.extend(found.map(|(_, chapter)| chapter));
                    let entry = comics.entry(d.manga_id).or_insert_with(|| {
                        let dir = downloads.comic_dir(&d.source_name, &d.manga_title);
                        DownloadedManga {
                            manga_id: None,
                            title: d.manga_title,
                            source_name: d.source_name,
                            is_novel: false,
                            bytes: 0,
                            folder: dir
                                .strip_prefix(downloads.comics_dir())
                                .map(|p| p.to_string_lossy().into_owned())
                                .unwrap_or_default(),
                            chapters: Vec::new(),
                        }
                    });
                    entry.manga_id = entry.manga_id.or(found.map(|(manga, _)| manga));
                    entry.chapters.push(DownloadedChapter {
                        chapter_id: found.map(|(_, chapter)| chapter),
                        engine_id: Some(d.chapter_id),
                        name: d.chapter_name,
                    });
                }
                queries::sync_downloaded(c, SUWAYOMI_PREFIX, &ours)
            })?;
            let root = downloads.comics_dir().to_path_buf();
            let comics: Vec<DownloadedManga> = comics.into_values().collect();
            entries.extend(
                blocking(move || {
                    Ok(comics
                        .into_iter()
                        .map(|mut m| {
                            m.bytes = folder_size(&root.join(&m.folder));
                            m
                        })
                        .collect::<Vec<_>>())
                })
                .await?,
            );
            None
        }
        Err(e) => Some(e.to_string()),
    };
    entries.sort_by_key(|e| e.title.to_lowercase());
    Ok(DownloadedList { entries, error })
}

/// Deletes downloads. `engine_ids`: Suwayomi's ids of comic chapters, from `get_downloaded`.
#[tauri::command]
pub async fn delete_downloads(
    state: State<'_, AppState>,
    downloads: Manager<'_>,
    chapter_ids: Vec<i64>,
    engine_ids: Vec<i64>,
) -> AppResult<()> {
    downloads.delete_chapters(&chapter_ids)?;
    state.sources.suwayomi_bridge().delete_downloads(&engine_ids).await?;
    state.db.with(|c| {
        for id in &chapter_ids {
            c.execute("UPDATE chapters SET downloaded = 0 WHERE id = ?", [id])?;
        }
        Ok(())
    })
}

/// Deletes the downloads of these chapters, whichever way they were downloaded.
#[tauri::command]
pub async fn delete_downloaded_chapters(
    state: State<'_, AppState>,
    downloads: Manager<'_>,
    chapter_ids: Vec<i64>,
) -> AppResult<()> {
    let engine_ids = suwayomi_chapters(&state, &chapter_ids)?.into_iter().flat_map(|(_, ids)| ids).collect();
    delete_downloads(state, downloads, chapter_ids, engine_ids).await
}

/// Re-reads which chapters Suwayomi has downloaded for this entry.
#[tauri::command]
pub async fn refresh_download_state(state: State<'_, AppState>, manga_id: i64) -> AppResult<()> {
    let Some(sid) = suwayomi_id_of(&state, manga_id)? else { return Ok(()) };
    let flags = state.sources.suwayomi_bridge().downloaded_flags(sid).await?;
    state.db.with(|c| queries::set_downloaded_flags(c, manga_id, &flags))
}

/// Shows downloads in the file manager. `folder`: one entry's, from `get_downloaded`.
#[tauri::command]
pub async fn open_downloads_folder(downloads: Manager<'_>, novels: bool, folder: Option<String>) -> AppResult<()> {
    let root = if novels { downloads.novels_dir() } else { downloads.comics_dir() };
    std::fs::create_dir_all(root)?;
    let root = root.canonicalize()?;
    // An entry's folder may be named differently than expected; the downloads folder is the next best.
    let dir = folder
        .and_then(|f| root.join(f).canonicalize().ok())
        .filter(|d| d.is_dir() && d.starts_with(&root))
        .unwrap_or(root);
    open_folder(&dir)
}
