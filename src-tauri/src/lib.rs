mod cache;
mod commands;
mod db;
mod downloads;
mod discord_rpc;
mod engine_cookies;
mod engine_setup;
mod error;
mod extensions;
mod flaresolverr;
mod legacy_migration;
mod models;
mod reader_assets;
mod sources;
mod suwayomi_process;

use cache::{CoverDisk, PageCache};
use commands::{downloads as download_cmds, extensions as ext_cmds, library, reader, system, tracking, window};
use db::{queries, Db};
use discord_rpc::DiscordRpc;
use downloads::Downloads;
use error::{AppError, AppResult};
use reader_assets::ReaderAssets;
use sources::novel::{self, NovelPlugins};
use sources::{MangaSource, SourceRegistry};
use std::sync::Arc;
use suwayomi_process::{EngineStatus, LaunchConfig, SuwayomiProcessManager};
use tauri::{http, Manager};

#[tauri::command]
fn get_engine_status(engine: tauri::State<'_, Arc<SuwayomiProcessManager>>) -> EngineStatus {
    engine.status()
}

/// Retries the first-run engine setup (or launch) after it failed.
#[tauri::command]
fn retry_engine_setup(engine: tauri::State<'_, Arc<SuwayomiProcessManager>>) {
    engine.retry();
}

pub struct AppState {
    pub db: Arc<Db>,
    pub sources: Arc<SourceRegistry>,
    pub cache: PageCache,
    /// Covers and Browse thumbnails on disk, so they show at once on the next launch.
    pub covers: CoverDisk,
    pub http: reqwest::Client,
    /// Serializes Suwayomi extension install/uninstall/update and repo syncs, so the server never
    /// writes or deletes extension `.jar` files concurrently (Windows file-lock errors).
    pub ext_lock: tokio::sync::Mutex<()>,
}

struct Served {
    bytes: Arc<Vec<u8>>,
    mime: String,
    cache_control: &'static str,
}

/// Minimal percent-decoder for `/proxy?url=...`.
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_param(query: Option<&str>, key: &str) -> Option<String> {
    query?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| percent_decode(v))
    })
}

/// Resolves `/cover/{manga_id}`, `/page/{chapter_id}/{index}`, and `/proxy?url=...` to raw image bytes.
async fn serve(state: &AppState, path: &str, query: Option<&str>) -> AppResult<Served> {
    let seg: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let bad = || AppError::InvalidInput(format!("bad path: {path}"));
    match seg.as_slice() {
        ["proxy"] => {
            let url = query_param(query, "url").ok_or_else(bad)?;
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err(bad());
            }
            let key = format!("x:{url}");
            let http = state.http.clone();
            let disk = state.covers.clone();
            let disk_key = key.clone();
            // Novel plugins say how their site wants image requests.
            let novel = query_param(query, "source").and_then(|id| state.sources.novel(&id).ok().flatten());
            let img = state
                .cache
                .get_or_try_load(key, async move {
                    if let Some(hit) = disk.get(&disk_key).await {
                        return Ok(hit);
                    }
                    let fresh = match novel {
                        Some(source) => source.get_cover_bytes(&url).await?,
                        None => sources::fetch_image(&http, &url).await?,
                    };
                    disk.put(&disk_key, &fresh.bytes).await;
                    Ok(fresh)
                })
                .await?;
            Ok(Served { bytes: img.bytes, mime: img.mime_type, cache_control: "public, max-age=86400" })
        }
        ["cover", id] => {
            let id: i64 = id.parse().map_err(|_| bad())?;
            let manga = state.db.with(|c| queries::get_manga_by_id(c, id))?;
            let cover = manga.cover.ok_or_else(|| AppError::NotFound("cover".into()))?;
            let source = state.sources.get(&manga.source_id)?;
            let key = PageCache::cover_key(id, &cover);
            let disk = state.covers.clone();
            let disk_key = key.clone();
            let img = state
                .cache
                .get_or_try_load(key, async move {
                    if let Some(hit) = disk.get(&disk_key).await {
                        return Ok(hit);
                    }
                    let fresh = source.get_cover_bytes(&cover).await?;
                    disk.put(&disk_key, &fresh.bytes).await;
                    Ok(fresh)
                })
                .await?;
            Ok(Served { bytes: img.bytes, mime: img.mime_type, cache_control: "public, max-age=86400" })
        }
        ["page", chapter_id, index] => {
            let chapter_id: i64 = chapter_id.parse().map_err(|_| bad())?;
            let index: usize = index.parse().map_err(|_| bad())?;
            let (chapter, source_id) = state.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
            let source = state.sources.get(&source_id)?;
            let key = PageCache::page_key(chapter_id, index);
            let img = state
                .cache
                .get_or_try_load(key, async { source.get_page_bytes(&chapter.url, index).await })
                .await?;
            let total = if chapter.page_count > 0 { chapter.page_count as usize } else { usize::MAX };
            state.cache.prefetch_next(source, chapter_id, chapter.url, index + 1, total);
            Ok(Served { bytes: img.bytes, mime: img.mime_type, cache_control: "private, max-age=3600" })
        }
        _ => Err(bad()),
    }
}

fn respond(result: AppResult<Served>) -> http::Response<Vec<u8>> {
    let builder = http::Response::builder().header("Access-Control-Allow-Origin", "*");
    let response = match result {
        Ok(s) => builder
            .status(200)
            .header("Content-Type", s.mime)
            .header("Cache-Control", s.cache_control)
            .body(s.bytes.as_ref().clone()),
        Err(e) => {
            let status = match e {
                AppError::NotFound(_) => 404,
                AppError::InvalidInput(_) => 400,
                _ => 500,
            };
            builder.status(status).header("Content-Type", "text/plain").body(e.to_string().into_bytes())
        }
    };
    response.unwrap_or_else(|_| http::Response::new(Vec::new()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    // Before any window opens: carry over data saved under the app's old name.
    legacy_migration::migrate(&context.config().identifier);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let http = reqwest::Client::builder()
                .user_agent(concat!("Nihao/", env!("CARGO_PKG_VERSION")))
                // Compression and HTTP/2 are for the novel plugins' own client.
                .no_gzip()
                .no_brotli()
                .no_deflate()
                .http1_only()
                .build()?;
            let db = Arc::new(Db::open(&dir.join(legacy_migration::DB_FILE))?);
            let novels = Arc::new(NovelPlugins::new(novel::plugins_dir(&dir), http.clone())?);
            let sources = Arc::new(SourceRegistry::new(http.clone(), novels));
            if let Ok(Some(saved_url)) = db.with(|c| queries::get_setting(c, "suwayomi_url")) {
                let _ = sources.set_suwayomi_url(&saved_url);
            }
            let suwayomi_url = sources.suwayomi_url();
            let engine = Arc::new(SuwayomiProcessManager::new());
            app.manage(engine.clone());
            // Discord Rich Presence: idle until Settings turns it on.
            app.manage(Arc::new(DiscordRpc::new()));
            engine.start_in_background(LaunchConfig {
                http: http.clone(),
                bundled_dir: SuwayomiProcessManager::resolve_bundled_dir(app.handle()),
                engine_dir: dir.join("engine"),
                data_dir: dir.join("suwayomi-data"),
                base_url: suwayomi_url,
            });
            let downloads = Arc::new(Downloads::new(db.clone(), &dir));
            app.manage(downloads.clone());
            app.manage(ReaderAssets { dir: dir.join("reader-assets") });
            app.manage(AppState {
                db,
                sources,
                cache: PageCache::new(),
                covers: {
                    let covers = CoverDisk::new(dir.join("cover-cache"));
                    covers.prune_older_than(std::time::Duration::from_secs(30 * 86_400));
                    covers
                },
                http,
                ext_lock: tokio::sync::Mutex::new(()),
            });
            downloads.resume_last_run(app.handle());
            app.manage(window::WebviewCookies::default());
            let cloudflare = Arc::new(flaresolverr::FlareSolverrManager::new(&dir));
            app.manage(cloudflare.clone());
            flaresolverr::resume_on_startup(&app.state::<AppState>(), &cloudflare);
            Ok(())
        })
        // Closing the main window quits the app, pop-out reader and WebView windows included.
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                // A closed window (e.g. the pop-out reader) takes its Discord presence with it.
                if let Some(rpc) = window.app_handle().try_state::<Arc<DiscordRpc>>() {
                    rpc.clear(window.label());
                }
                if window.label() == "main" {
                    window.app_handle().exit(0);
                }
            }
        })
        // Zero-Base64 image delivery: <img src="manga://localhost/page/{chapter}/{index}">
        // (http://manga.localhost/... on Windows).
        .register_asynchronous_uri_scheme_protocol("manga", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            let query = request.uri().query().map(str::to_string);
            tauri::async_runtime::spawn(async move {
                let result = match path.strip_prefix("/asset/") {
                    Some(file) => {
                        let assets = ReaderAssets { dir: app.state::<ReaderAssets>().dir.clone() };
                        let file = percent_decode(file);
                        sources::blocking(move || assets.read(&file)).await.map(|(bytes, mime)| Served {
                            bytes: Arc::new(bytes),
                            mime,
                            // The name changes with the contents.
                            cache_control: "public, max-age=31536000",
                        })
                    }
                    None => serve(&app.state::<AppState>(), &path, query.as_deref()).await,
                };
                responder.respond(respond(result));
            });
        })
        .invoke_handler(tauri::generate_handler![
            library::get_library,
            library::get_manga_detail,
            library::add_local_folder,
            library::toggle_favorite,
            library::get_categories,
            library::create_category,
            library::delete_category,
            library::rename_category,
            library::set_manga_categories,
            library::get_history,
            library::delete_history_entry,
            library::clear_history,
            library::get_updates,
            library::get_sources,
            library::get_library_stats,
            library::get_last_library_update,
            library::refresh_library,
            library::clear_image_cache,
            library::refresh_manga,
            library::migrate_manga,
            library::get_manga_web_url,
            library::set_manga_notes,
            library::clear_database,
            library::export_backup,
            library::import_backup,
            reader::get_chapters,
            reader::get_chapter_pages,
            reader::get_chapter_text,
            reader::update_progress,
            reader::toggle_chapter_bookmark,
            reader::mark_chapter_read,
            reader::set_chapters_read,
            reader::set_chapters_bookmark,
            download_cmds::download_chapters,
            download_cmds::get_download_queue,
            download_cmds::set_downloads_paused,
            download_cmds::cancel_downloads,
            download_cmds::get_downloaded,
            download_cmds::delete_downloads,
            download_cmds::delete_downloaded_chapters,
            download_cmds::refresh_download_state,
            download_cmds::open_downloads_folder,
            reader::get_chapter_web_url,
            reader_assets::list_reader_assets,
            reader_assets::add_reader_asset,
            reader_assets::delete_reader_asset,
            window::open_reader_window,
            window::open_webview_window,
            window::get_source_web_url,
            tracking::get_trackers,
            tracking::tracker_login_oauth,
            tracking::tracker_login_callback,
            tracking::tracker_login_credentials,
            tracking::tracker_logout,
            tracking::get_manga_tracking,
            tracking::search_tracker,
            tracking::bind_track,
            tracking::update_track,
            tracking::unbind_track,
            tracking::sync_tracking,
            tracking::refresh_tracking,
            system::open_url,
            system::pick_save_file,
            system::pick_open_file,
            system::write_text_file,
            system::read_text_file,
            system::set_secure_screen,
            ext_cmds::get_extension_repos,
            ext_cmds::add_extension_repo,
            ext_cmds::delete_extension_repo,
            ext_cmds::get_novel_repos,
            ext_cmds::add_novel_repo,
            ext_cmds::delete_novel_repo,
            ext_cmds::fetch_extensions,
            ext_cmds::install_extension,
            ext_cmds::uninstall_extension,
            ext_cmds::update_extension,
            ext_cmds::search_source,
            ext_cmds::get_suwayomi_url,
            ext_cmds::set_suwayomi_url,
            ext_cmds::check_suwayomi_status,
            ext_cmds::browse_source,
            ext_cmds::global_search,
            ext_cmds::open_remote_manga,
            get_engine_status,
            retry_engine_setup,
            flaresolverr::get_cloudflare_status,
            flaresolverr::set_cloudflare_bypass,
            discord_rpc::set_discord_rpc_enabled,
            discord_rpc::update_discord_presence,
            discord_rpc::clear_discord_presence,
        ])
        .build(context)
        .expect("error while building Nihao")
        .run(|app_handle, event| {
            // Stop java.exe however the app ends: last window closed (main or pop-out reader),
            // app.exit(), or the OS asking it to quit. ExitRequested comes first; Exit always.
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
                if let Some(engine) = app_handle.try_state::<Arc<SuwayomiProcessManager>>() {
                    engine.shutdown();
                }
                if let Some(cloudflare) = app_handle.try_state::<Arc<flaresolverr::FlareSolverrManager>>() {
                    cloudflare.shutdown();
                }
                // Clears the Discord activity (bounded wait, never blocks quitting).
                if let Some(rpc) = app_handle.try_state::<Arc<DiscordRpc>>() {
                    rpc.shutdown();
                }
            }
        });
}

