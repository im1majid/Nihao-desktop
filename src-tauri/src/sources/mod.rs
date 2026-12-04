pub mod local;

use crate::error::{AppError, AppResult};
use crate::models::SourceInfo;
use async_trait::async_trait;
use std::{collections::HashMap, path::Path, sync::Arc};

#[derive(Debug, Clone)]
pub struct ScannedChapter {
    pub url: String,
    pub name: String,
    pub chapter_number: f64,
    pub date_upload: Option<i64>,
    pub order: i64,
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
}

pub struct SourceRegistry {
    sources: HashMap<String, Arc<dyn MangaSource>>,
}

impl SourceRegistry {
    pub fn new() -> Self {
        let mut r = Self { sources: HashMap::new() };
        r.register(Arc::new(local::LocalSource));
        r
    }

    pub fn register(&mut self, source: Arc<dyn MangaSource>) {
        self.sources.insert(source.id().to_string(), source);
    }

    pub fn get(&self, id: &str) -> AppResult<Arc<dyn MangaSource>> {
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
            })
            .collect();
        v.sort_by(|a, b| a.id.cmp(&b.id));
        v
    }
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

