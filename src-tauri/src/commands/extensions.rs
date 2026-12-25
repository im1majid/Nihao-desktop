use crate::db::queries;
use crate::error::AppResult;
use crate::extensions as ext_repo;
use crate::models::*;
use crate::sources::novel::NOVEL_PREFIX;
use crate::sources::suwayomi::{self, SuwayomiBridge};
use crate::AppState;
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, State};
use tokio::task::JoinSet;

/// Per-source search budget: slow or Cloudflare-blocked sources fail fast instead of hanging
/// the whole Global Search.
const SEARCH_TIMEOUT: Duration = Duration::from_secs(15);

/// Runs one source search under `SEARCH_TIMEOUT`.
async fn search_with_timeout(
    source: std::sync::Arc<dyn crate::sources::MangaSource>,
    query: &str,
) -> AppResult<Vec<RemoteMangaItem>> {
    match tokio::time::timeout(SEARCH_TIMEOUT, source.browse("search", Some(query), 1)).await {
        Ok(res) => res,
        Err(_) => Err(crate::error::AppError::Source(format!(
            "Timed out after {}s",
            SEARCH_TIMEOUT.as_secs()
        ))),
    }
}

/// Re-sends the saved store URLs to Suwayomi. Holds the extension lock so a repo sync never
/// overlaps an install/uninstall/update.
async fn sync_repos(state: &AppState) {
    let _guard = state.ext_lock.lock().await;
    let _ = sync_repos_locked(state).await;
}

/// Same as `sync_repos`, for callers that already hold `ext_lock`.
async fn sync_repos_locked(state: &AppState) -> AppResult<()> {
    let urls: Vec<String> = state
        .db
        .with(|c| queries::get_extension_repos(c))?
        .into_iter()
        .map(|r| r.index_url)
        .collect();
    state.sources.suwayomi_bridge().sync_extension_repos(&urls).await
}

#[tauri::command]
pub async fn get_extension_repos(state: State<'_, AppState>) -> AppResult<Vec<ExtensionRepo>> {
    state.db.with(|c| queries::get_extension_repos(c))
}

#[tauri::command]
pub async fn add_extension_repo(state: State<'_, AppState>, index_url: String) -> AppResult<ExtensionRepo> {
    let repo = ext_repo::fetch_and_validate_repo(&state.http, &index_url).await?;
    let inserted = state.db.with(|c| queries::insert_extension_repo(c, &repo))?;
    sync_repos(&state).await;
    Ok(inserted)
}

#[tauri::command]
pub async fn delete_extension_repo(state: State<'_, AppState>, repo_id: i64) -> AppResult<()> {
    state.db.with(|c| queries::delete_extension_repo(c, repo_id))?;
    sync_repos(&state).await;
    Ok(())
}

/// How often opening the Extensions screen asks the engine to re-check the stores for updates.
const UPDATE_CHECK_INTERVAL: Duration = Duration::from_secs(15 * 60);
static LAST_UPDATE_CHECK: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);

fn update_check_due(force: bool) -> bool {
    force
        || LAST_UPDATE_CHECK
            .lock()
            .map(|last| (*last).map_or(true, |t| t.elapsed() >= UPDATE_CHECK_INTERVAL))
            .unwrap_or(true)
}

fn mark_update_checked() {
    if let Ok(mut t) = LAST_UPDATE_CHECK.lock() {
        *t = Some(Instant::now());
    }
}

/// `force`: re-check the stores for extension updates now (Mihon's pull-to-refresh) instead of
/// at most every `UPDATE_CHECK_INTERVAL`.
#[tauri::command]
pub async fn fetch_extensions(state: State<'_, AppState>, force: Option<bool>) -> AppResult<ExtensionsPayload> {
    let repos = state.db.with(|c| queries::get_extension_repos(c))?;
    let novels = state.sources.novels().clone();
    let novel_repos = state.db.with(|c| queries::get_novel_repos(c))?;
    let force = force.unwrap_or(false);
    let novel_exts = tauri::async_runtime::spawn(async move { novels.extensions(&novel_repos, force).await });
    let mut set = JoinSet::new();
    for repo in repos {
        let http = state.http.clone();
        set.spawn(async move {
            let name = repo.name.clone();
            let res = ext_repo::fetch_repo_extensions(&http, &repo).await;
            (name, res)
        });
    }

    let mut by_pkg: HashMap<String, ExtensionItem> = HashMap::new();
    let mut errors = Vec::new();
    while let Some(joined) = set.join_next().await {
        match joined {
            Ok((_, Ok(items))) => {
                for item in items {
                    by_pkg.entry(item.pkg_name.clone()).or_insert(item);
                }
            }
            Ok((name, Err(e))) => errors.push(format!("{name}: {e}")),
            Err(e) => errors.push(e.to_string()),
        }
    }

    let bridge = state.sources.suwayomi_bridge();
    let mut suwayomi_exts = bridge.list_extensions().await;
    if let Ok(list) = &suwayomi_exts {
        let known: HashSet<&str> = list.iter().map(|e| e.pkg_name.as_str()).collect();
        // The engine knows none of the stores' packages: the stores were never synced to it (e.g. a
        // store added while the engine was still downloading or starting on first run). Sync now, or
        // installs would have to fall back to the APK upload, which produces broken extensions.
        let never_synced = !by_pkg.is_empty() && by_pkg.keys().all(|k| !known.contains(k.as_str()));
        // Suwayomi only recomputes `hasUpdate` when it re-fetches the stores, so do that now and
        // then (Mihon checks for extension updates the same way) or when asked to refresh.
        if never_synced || update_check_due(force) {
            sync_repos(&state).await;
            mark_update_checked();
            suwayomi_exts = bridge.list_extensions().await;
        }
    }
    let suwayomi_connected = suwayomi_exts.is_ok();
    if let Ok(list) = suwayomi_exts {
        for se in list {
            if let Some(existing) = by_pkg.get_mut(&se.pkg_name) {
                existing.installed = se.installed;
                if se.installed {
                    // A store lists its newest build; Suwayomi keeps the installed one's version.
                    let store_code = existing.version_code;
                    existing.has_update =
                        se.has_update || (se.version_code > 0 && store_code > se.version_code);
                    if !se.version_name.is_empty() {
                        existing.version_name = se.version_name;
                        existing.version_code = se.version_code;
                    }
                } else {
                    existing.has_update = false;
                }
            } else {
                by_pkg.insert(
                    se.pkg_name.clone(),
                    ExtensionItem {
                        name: se.name,
                        pkg_name: se.pkg_name,
                        apk_url: String::new(),
                        icon_url: se.icon_url,
                        version_name: se.version_name,
                        version_code: se.version_code,
                        lang: se.lang,
                        nsfw: se.nsfw,
                        is_mixed: false,
                        repo_name: "Suwayomi".into(),
                        installed: se.installed,
                        has_update: se.has_update,
                        sources: Vec::new(),
                        is_novel: false,
                    },
                );
            }
        }
    }

    let mut installed = Vec::new();
    let mut available = Vec::new();
    let novel_exts = match novel_exts.await {
        Ok((items, novel_errors)) => {
            errors.extend(novel_errors);
            items
        }
        Err(e) => {
            errors.push(e.to_string());
            Vec::new()
        }
    };
    for item in by_pkg.into_values().chain(novel_exts) {
        if item.installed {
            installed.push(item);
        } else {
            available.push(item);
        }
    }
    installed.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    available.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    Ok(ExtensionsPayload {
        installed,
        available,
        suwayomi_connected,
        errors,
    })
}

#[tauri::command]
pub async fn get_novel_repos(state: State<'_, AppState>) -> AppResult<Vec<NovelRepo>> {
    state.db.with(|c| queries::get_novel_repos(c))
}

#[tauri::command]
pub async fn add_novel_repo(state: State<'_, AppState>, index_url: String) -> AppResult<NovelRepo> {
    let (url, name, website) = state.sources.novels().check_store(&index_url).await?;
    state.db.with(|c| queries::insert_novel_repo(c, &url, &name, &website))
}

/// Plugins installed from the store keep working.
#[tauri::command]
pub async fn delete_novel_repo(state: State<'_, AppState>, repo_id: i64) -> AppResult<()> {
    state.db.with(|c| queries::delete_novel_repo(c, repo_id))
}

async fn install_novel_plugin(state: &AppState, id: &str) -> AppResult<()> {
    let stores = state.db.with(|c| queries::get_novel_repos(c))?;
    state.sources.novels().install(&stores, id).await
}

#[tauri::command]
pub async fn install_extension(
    state: State<'_, AppState>,
    pkg_name: String,
    apk_url: Option<String>,
) -> AppResult<()> {
    if let Some(id) = pkg_name.strip_prefix(NOVEL_PREFIX) {
        return install_novel_plugin(&state, id).await;
    }
    // Serialize every extension file operation: Suwayomi writing two `.jar`s at once (or one
    // while another request deletes it) fails on Windows with a sharing violation.
    let _guard = state.ext_lock.lock().await;
    let bridge = state.sources.suwayomi_bridge();
    // A store package the engine does not know yet means the stores are not synced to it: sync
    // first so the engine installs the store's prebuilt `.jar` instead of converting the APK.
    if !bridge.knows_extension(&pkg_name).await {
        let _ = sync_repos_locked(&state).await;
    }
    bridge.install_extension(&pkg_name, apk_url.as_deref()).await
}

#[tauri::command]
pub async fn uninstall_extension(state: State<'_, AppState>, pkg_name: String) -> AppResult<()> {
    if let Some(id) = pkg_name.strip_prefix(NOVEL_PREFIX) {
        return state.sources.novels().uninstall(id).await;
    }
    let _guard = state.ext_lock.lock().await;
    state.sources.suwayomi_bridge().uninstall_extension(&pkg_name).await
}

#[tauri::command]
pub async fn update_extension(state: State<'_, AppState>, pkg_name: String) -> AppResult<()> {
    if let Some(id) = pkg_name.strip_prefix(NOVEL_PREFIX) {
        return install_novel_plugin(&state, id).await;
    }
    let _guard = state.ext_lock.lock().await;
    state.sources.suwayomi_bridge().update_extension(&pkg_name).await
}

#[tauri::command]
pub async fn get_suwayomi_url(state: State<'_, AppState>) -> AppResult<String> {
    Ok(state.sources.suwayomi_url())
}

#[tauri::command]
pub async fn set_suwayomi_url(state: State<'_, AppState>, url: String) -> AppResult<String> {
    let normalized = state.sources.set_suwayomi_url(&url)?;
    state
        .db
        .with(|c| queries::set_setting(c, "suwayomi_url", &normalized))?;
    Ok(normalized)
}

#[tauri::command]
pub async fn check_suwayomi_status(
    state: State<'_, AppState>,
    url: Option<String>,
) -> AppResult<SuwayomiStatus> {
    let bridge = match url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(u) => SuwayomiBridge::new(state.http.clone(), suwayomi::normalize_url(u)?),
        None => state.sources.suwayomi_bridge(),
    };
    Ok(bridge.check_status().await)
}

#[tauri::command]
pub async fn browse_source(
    state: State<'_, AppState>,
    source_id: String,
    mode: String,
    query: Option<String>,
    page: Option<u32>,
) -> AppResult<Vec<RemoteMangaItem>> {
    let source = state.sources.get(&source_id)?;
    let mut items = source.browse(&mode, query.as_deref(), page.unwrap_or(1)).await?;
    let favs = state.db.with(|c| queries::favorite_urls(c, &source_id))?;
    for item in &mut items {
        item.in_library = favs.contains(&item.url);
    }
    Ok(items)
}

#[tauri::command]
pub async fn global_search(
    state: State<'_, AppState>,
    query: String,
    source_ids: Vec<String>,
) -> AppResult<Vec<GlobalSearchResult>> {
    let q = query.trim().to_string();
    if q.is_empty() {
        return Ok(Vec::new());
    }

    let mut all_sources = state.sources.list();
    if let Ok(suwayomi) = state.sources.suwayomi_bridge().list_sources().await {
        all_sources.extend(suwayomi);
    }
    let meta: HashMap<String, SourceInfo> = all_sources.into_iter().map(|s| (s.id.clone(), s)).collect();

    let targets: Vec<String> = if source_ids.is_empty() {
        meta.values().filter(|s| !s.is_local).map(|s| s.id.clone()).collect()
    } else {
        source_ids
    };

    let mut set = JoinSet::new();
    for (idx, sid) in targets.into_iter().enumerate() {
        let Ok(source) = state.sources.get(&sid) else {
            continue;
        };
        if source.is_local() {
            continue;
        }
        let info = meta.get(&sid).cloned();
        let query_clone = q.clone();
        set.spawn(async move {
            let res = search_with_timeout(source, &query_clone).await;
            (idx, sid, info, res)
        });
    }

    let mut collected: Vec<(usize, GlobalSearchResult)> = Vec::new();
    let mut fav_cache: HashMap<String, HashSet<String>> = HashMap::new();
    while let Some(joined) = set.join_next().await {
        let Ok((idx, sid, info, res)) = joined else { continue };
        let (source_name, lang) = info
            .map(|i| (i.name, i.lang))
            .unwrap_or_else(|| (sid.clone(), "other".into()));
        let result = match res {
            Ok(mut items) => {
                let favs = match fav_cache.get(&sid) {
                    Some(f) => f,
                    None => {
                        let f = state.db.with(|c| queries::favorite_urls(c, &sid))?;
                        fav_cache.entry(sid.clone()).or_insert(f)
                    }
                };
                for item in &mut items {
                    item.in_library = favs.contains(&item.url);
                }
                GlobalSearchResult {
                    source_id: sid,
                    source_name,
                    lang,
                    items,
                    error: None,
                }
            }
            Err(e) => GlobalSearchResult {
                source_id: sid,
                source_name,
                lang,
                items: Vec::new(),
                error: Some(e.to_string()),
            },
        };
        collected.push((idx, result));
    }

    collected.sort_by_key(|(idx, _)| *idx);
    Ok(collected.into_iter().map(|(_, r)| r).collect())
}

/// Searches a single source (with the per-source timeout). The frontend fires one call per
/// enabled source concurrently so each row renders as soon as its own source answers.
#[tauri::command]
pub async fn search_source(
    state: State<'_, AppState>,
    source_id: String,
    query: String,
) -> AppResult<GlobalSearchResult> {
    let q = query.trim().to_string();
    let source = state.sources.get(&source_id)?;
    let res = if q.is_empty() {
        Ok(Vec::new())
    } else {
        search_with_timeout(source, &q).await
    };
    Ok(match res {
        Ok(mut items) => {
            let favs = state.db.with(|c| queries::favorite_urls(c, &source_id))?;
            for item in &mut items {
                item.in_library = favs.contains(&item.url);
            }
            GlobalSearchResult {
                source_id,
                source_name: String::new(),
                lang: String::new(),
                items,
                error: None,
            }
        }
        Err(e) => GlobalSearchResult {
            source_id,
            source_name: String::new(),
            lang: String::new(),
            items: Vec::new(),
            error: Some(e.to_string()),
        },
    })
}

#[tauri::command]
pub async fn open_remote_manga(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    source_id: String,
    manga_url: String,
) -> AppResult<MangaDetail> {
    // Seen before: show the saved copy at once and refresh it from the source in the background.
    if let Some(id) = state.db.with(|c| queries::find_manga_id(c, &source_id, &manga_url))? {
        let detail = state.db.with(|c| queries::get_manga_detail(c, id))?;
        if !detail.chapters.is_empty() {
            let (sid, url) = (source_id.clone(), manga_url.clone());
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                let Ok(source) = state.sources.get(&sid) else { return };
                if let Ok(info) = source.get_manga_info(&url).await {
                    if let Ok(id) = state.db.with(|c| queries::upsert_manga(c, &sid, &info, false)) {
                        let _ = app.emit("manga:refreshed", id);
                    }
                }
            });
            return Ok(detail);
        }
    }
    let source = state.sources.get(&source_id)?;
    let info = source.get_manga_info(&manga_url).await?;
    state.db.with(|c| {
        let id = queries::upsert_manga(c, &source_id, &info, false)?;
        queries::get_manga_detail(c, id)
    })
}
