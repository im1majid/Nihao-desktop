use crate::error::{AppError, AppResult};
use crate::sources::{ImageData, MangaSource};
use moka::future::Cache;
use std::{sync::Arc, time::Duration};

const MAX_CACHE_BYTES: u64 = 128 * 1024 * 1024;
const PREFETCH_PAGES: usize = 3;

#[derive(Clone)]
pub struct CachedImage {
    pub bytes: Arc<Vec<u8>>,
    pub mime_type: String,
}

impl From<ImageData> for CachedImage {
    fn from(d: ImageData) -> Self {
        Self { bytes: Arc::new(d.bytes), mime_type: d.mime.to_string() }
    }
}

/// Byte-weighted in-memory LRU for decoded-on-demand image bytes.
#[derive(Clone)]
pub struct PageCache {
    inner: Cache<String, CachedImage>,
}

impl PageCache {
    pub fn new() -> Self {
        let inner = Cache::builder()
            .max_capacity(MAX_CACHE_BYTES)
            .weigher(|_k: &String, v: &CachedImage| v.bytes.len().min(u32::MAX as usize) as u32)
            .time_to_idle(Duration::from_secs(600))
            .build();
        Self { inner }
    }

    pub fn page_key(chapter_id: i64, index: usize) -> String {
        format!("p:{chapter_id}:{index}")
    }

    pub fn cover_key(manga_id: i64, cover_ref: &str) -> String {
        format!("c:{manga_id}:{cover_ref}")
    }

    #[allow(dead_code)]
    pub async fn get(&self, key: &str) -> Option<CachedImage> {
        self.inner.get(key).await
    }

    #[allow(dead_code)]
    pub async fn insert(&self, key: String, value: CachedImage) {
        self.inner.insert(key, value).await;
    }

    pub fn clear(&self) {
        self.inner.invalidate_all();
    }

    /// Returns the cached value or loads it once (concurrent callers coalesce).
    pub async fn get_or_try_load<F>(&self, key: String, loader: F) -> AppResult<CachedImage>
    where
        F: std::future::Future<Output = AppResult<ImageData>>,
    {
        self.inner
            .try_get_with(key, async { loader.await.map(CachedImage::from).map_err(|e| e.to_string()) })
            .await
            .map_err(|e| AppError::Source((*e).clone()))
    }

    /// Warm the next pages in the background. `start` is the first page to fetch.
    pub fn prefetch_next(
        &self,
        source: Arc<dyn MangaSource>,
        chapter_id: i64,
        chapter_url: String,
        start: usize,
        total: usize,
    ) {
        for index in start..start.saturating_add(PREFETCH_PAGES).min(total) {
            let cache = self.clone();
            let (source, url) = (source.clone(), chapter_url.clone());
            tauri::async_runtime::spawn(async move {
                let key = Self::page_key(chapter_id, index);
                // Errors (e.g. page past the end) are irrelevant for prefetching.
                let _ = cache.get_or_try_load(key, async { source.get_page_bytes(&url, index).await }).await;
            });
        }
    }
}

