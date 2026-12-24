pub mod local;
pub mod novel;
pub mod suwayomi;
pub mod suwayomi_track;

use crate::error::{AppError, AppResult};
use crate::models::{RemoteMangaItem, SourceInfo};
use async_trait::async_trait;
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, RwLock},
};

#[derive(Debug, Clone)]
pub struct ScannedChapter {
    pub url: String,
    pub name: String,
    pub chapter_number: f64,
    pub date_upload: Option<i64>,
    pub order: i64,
    pub scanlator: Option<String>,
    pub downloaded: bool,
}

#[derive(Debug, Clone)]
pub struct ScannedManga {
    pub url: String,
    pub title: String,
    pub author: Option<String>,
    pub artist: Option<String>,
    pub description: Option<String>,
    pub genres: Vec<String>,
    pub status: i32,
    /// Source-defined cover reference (local: file path or `archive|entry`).
    pub cover: Option<String>,
    pub chapters: Vec<ScannedChapter>,
}

#[derive(Debug, Clone)]
pub struct PageDescriptor {
    pub index: usize,
    pub name: String,
}

pub struct ImageData {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

/// A provider of manga. Local CBZ/folder reading today; web/WASM scrapers can
/// implement the same trait later and be registered in `SourceRegistry`.
#[async_trait]
pub trait MangaSource: Send + Sync {
    fn id(&self) -> &str;
    fn name(&self) -> &str;
    fn lang(&self) -> &str;
    fn is_local(&self) -> bool;

    /// Discover manga (with chapters) at `location` (a folder path for local sources).
    async fn scan_library(&self, location: &str) -> AppResult<Vec<ScannedManga>>;
    async fn get_chapters(&self, manga_url: &str) -> AppResult<Vec<ScannedChapter>>;
    async fn get_page_list(&self, chapter_url: &str) -> AppResult<Vec<PageDescriptor>>;
    async fn get_page_bytes(&self, chapter_url: &str, index: usize) -> AppResult<ImageData>;
    async fn get_cover_bytes(&self, cover_ref: &str) -> AppResult<ImageData>;

    fn icon_url(&self) -> Option<String> {
        None
    }
    fn is_suwayomi(&self) -> bool {
        false
    }
    /// `mode` is "popular" | "latest" | "search". Local sources return nothing.
    async fn browse(&self, _mode: &str, _query: Option<&str>, _page: u32) -> AppResult<Vec<RemoteMangaItem>> {
        Ok(Vec::new())
    }
    /// Full manga metadata + chapters for an online source.
    async fn get_manga_info(&self, _manga_url: &str) -> AppResult<ScannedManga> {
        Err(AppError::Source("this source does not support online browsing".into()))
    }
}

pub const SUWAYOMI_PREFIX: &str = "suwayomi:";
pub const DEFAULT_SUWAYOMI_URL: &str = "http://127.0.0.1:4567";

pub struct SourceRegistry {
    sources: HashMap<String, Arc<dyn MangaSource>>,
    http: reqwest::Client,
    suwayomi_url: RwLock<String>,
    novels: Arc<novel::NovelPlugins>,
}

impl SourceRegistry {
    pub fn new(http: reqwest::Client, novels: Arc<novel::NovelPlugins>) -> Self {
        let mut r = Self {
            sources: HashMap::new(),
            http: http.clone(),
            suwayomi_url: RwLock::new(DEFAULT_SUWAYOMI_URL.to_string()),
            novels,
        };
        r.register(Arc::new(local::LocalSource));
        r
    }

    pub fn register(&mut self, source: Arc<dyn MangaSource>) {
        self.sources.insert(source.id().to_string(), source);
    }

    pub fn suwayomi_url(&self) -> String {
        self.suwayomi_url.read().map(|u| u.clone()).unwrap_or_else(|_| DEFAULT_SUWAYOMI_URL.into())
    }

    /// Validates and stores the Suwayomi-Server URL; returns the normalized value.
    pub fn set_suwayomi_url(&self, url: &str) -> AppResult<String> {
        let normalized = suwayomi::normalize_url(url)?;
        if let Ok(mut guard) = self.suwayomi_url.write() {
            *guard = normalized.clone();
        }
        Ok(normalized)
    }

    pub fn suwayomi_bridge(&self) -> suwayomi::SuwayomiBridge {
        suwayomi::SuwayomiBridge::new(self.http.clone(), self.suwayomi_url())
    }

    pub fn novels(&self) -> &Arc<novel::NovelPlugins> {
        &self.novels
    }

    /// The source as a novel plugin; `None` for sources with pages.
    pub fn novel(&self, id: &str) -> AppResult<Option<Arc<novel::NovelSource>>> {
        id.strip_prefix(novel::NOVEL_PREFIX).map(|raw| self.novels.source(raw)).transpose()
    }

    pub fn get(&self, id: &str) -> AppResult<Arc<dyn MangaSource>> {
        if let Some(raw) = id.strip_prefix(SUWAYOMI_PREFIX) {
            return Ok(Arc::new(suwayomi::SuwayomiSource::new(self.suwayomi_bridge(), raw.to_string())));
        }
        if let Some(source) = self.novel(id)? {
            return Ok(source);
        }
        self.sources
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::NotFound(format!("source '{id}'")))
    }

    pub fn list(&self) -> Vec<SourceInfo> {
        let mut v: Vec<SourceInfo> = self
            .sources
            .values()
            .map(|s| SourceInfo {
                id: s.id().into(),
                name: s.name().into(),
                lang: s.lang().into(),
                is_local: s.is_local(),
                icon_url: s.icon_url(),
                is_suwayomi: s.is_suwayomi(),
                is_novel: false,
            })
            .collect();
        v.extend(self.novels.sources());
        v.sort_by(|a, b| a.id.cmp(&b.id));
        v
    }
}

/// Detect an image MIME type from magic bytes.
pub fn sniff_mime(b: &[u8]) -> &'static str {
    if b.starts_with(&[0xFF, 0xD8]) {
        "image/jpeg"
    } else if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if b.starts_with(b"GIF8") {
        "image/gif"
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        "image/webp"
    } else if b.len() > 12 && &b[4..8] == b"ftyp" {
        "image/avif"
    } else {
        "image/jpeg"
    }
}

/// Download an image over HTTP(S) and sniff its type.
pub async fn fetch_image(http: &reqwest::Client, url: &str) -> AppResult<ImageData> {
    // A stuck download must not hold up the other covers and pages.
    let bytes = http
        .get(url)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?
        .to_vec();
    let mime = sniff_mime(&bytes);
    Ok(ImageData { bytes, mime })
}

fn extension(path: &str) -> Option<String> {
    Path::new(path).extension().map(|e| e.to_string_lossy().to_lowercase())
}

pub fn is_supported_image(name: &str) -> bool {
    matches!(
        extension(name).as_deref(),
        Some("jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" | "bmp")
    )
}

pub fn mime_for_path(path: &str) -> &'static str {
    match extension(path).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        _ => "application/octet-stream",
    }
}

/// Run blocking filesystem/archive work off the async executor.
pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

