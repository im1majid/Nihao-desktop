use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manga {
    pub id: i64,
    pub source_id: String,
    pub url: String,
    pub title: String,
    pub author: Option<String>,
    pub artist: Option<String>,
    pub description: Option<String>,
    pub genres: Vec<String>,
    /// Mihon status codes: 0 unknown, 1 ongoing, 2 completed, 3 licensed,
    /// 4 publishing finished, 5 cancelled, 6 on hiatus.
    pub status: i32,
    pub cover: Option<String>,
    pub favorite: bool,
    pub favorite_at: Option<i64>,
    pub added_at: i64,
    /// Free-form user notes, shown under the description (Mihon's "Notes").
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MangaWithCounts {
    #[serde(flatten)]
    pub manga: Manga,
    pub unread_count: i64,
    pub chapter_count: i64,
    pub category_ids: Vec<i64>,
    /// The newest chapter out so far has been read.
    pub caught_up: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    pub id: i64,
    pub manga_id: i64,
    pub url: String,
    pub name: String,
    pub chapter_number: f64,
    pub date_upload: Option<i64>,
    pub sort_order: i64,
    pub read: bool,
    pub bookmark: bool,
    pub last_page_read: i64,
    pub page_count: i64,
    pub scanlator: Option<String>,
    /// Stored locally (local source) or downloaded by Suwayomi.
    pub downloaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub index: usize,
    pub chapter_id: i64,
    pub filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub sort_order: i64,
    pub flags: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MangaDetail {
    pub manga: MangaWithCounts,
    pub chapters: Vec<Chapter>,
    pub categories: Vec<Category>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: i64,
    pub manga_id: i64,
    pub manga_title: String,
    pub chapter_id: i64,
    pub chapter_name: String,
    pub chapter_number: f64,
    pub read_at: Option<i64>,
    pub read_duration: i64,
    pub in_library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEntry {
    pub manga_id: i64,
    pub manga_title: String,
    pub chapter_id: i64,
    pub chapter_name: String,
    pub chapter_number: f64,
    pub date_upload: Option<i64>,
    pub downloaded: bool,
}

/// Persisted by the frontend (localStorage); mirrored here as the shared contract.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderSettings {
    /// "webtoon" | "rtl" | "ltr"
    pub mode: String,
    /// "width" | "height" | "original"
    pub fit_mode: String,
    /// "en" | "ar"
    pub language: String,
    pub preload_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub id: String,
    pub name: String,
    pub lang: String,
    pub is_local: bool,
    pub icon_url: Option<String>,
    pub is_suwayomi: bool,
    /// Its entries are novels: text chapters instead of pages.
    pub is_novel: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionRepo {
    pub id: i64,
    pub base_url: String,
    pub index_url: String,
    pub name: String,
    pub short_name: Option<String>,
    pub website: String,
    pub discord: Option<String>,
    pub signing_key: String,
    pub added_at: i64,
}

/// A store of novel plugins: a link to an LNReader `plugins.min.json`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NovelRepo {
    pub id: i64,
    pub index_url: String,
    pub name: String,
    pub website: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSourceEntry {
    pub id: i64,
    pub name: String,
    pub lang: String,
    pub base_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionItem {
    pub name: String,
    pub pkg_name: String,
    pub apk_url: String,
    pub icon_url: String,
    pub version_name: String,
    pub version_code: i64,
    pub lang: String,
    pub nsfw: bool,
    pub is_mixed: bool,
    pub repo_name: String,
    pub installed: bool,
    pub has_update: bool,
    pub sources: Vec<ExtensionSourceEntry>,
    /// An LNReader plugin rather than a Mihon extension.
    pub is_novel: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionsPayload {
    pub installed: Vec<ExtensionItem>,
    pub available: Vec<ExtensionItem>,
    pub suwayomi_connected: bool,
    /// Per-store fetch failures, so the UI can say why a store is empty.
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMangaItem {
    pub source_id: String,
    pub url: String,
    pub title: String,
    pub cover: Option<String>,
    pub in_library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalSearchResult {
    pub source_id: String,
    pub source_name: String,
    pub lang: String,
    pub items: Vec<RemoteMangaItem>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuwayomiStatus {
    pub connected: bool,
    pub url: String,
    pub version: Option<String>,
    pub extension_count: usize,
    pub source_count: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub manga_count: i64,
    pub chapter_count: i64,
    pub read_count: i64,
    pub unread_count: i64,
    pub total_read_duration_secs: i64,
    pub local_count: i64,
}


#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackStatus {
    pub name: String,
    pub value: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tracker {
    pub id: i64,
    pub name: String,
    pub icon_url: String,
    pub is_logged_in: bool,
    /// OAuth trackers have one; the others log in with a username/e-mail and password.
    pub auth_url: Option<String>,
    pub supports_reading_dates: bool,
    pub supports_private_tracking: bool,
    pub supports_track_deletion: bool,
    pub scores: Vec<String>,
    pub statuses: Vec<TrackStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackRecord {
    pub id: i64,
    pub tracker_id: i64,
    pub remote_id: String,
    pub remote_url: String,
    pub title: String,
    pub status: i64,
    pub last_chapter_read: f64,
    pub total_chapters: i64,
    pub score: f64,
    pub display_score: String,
    /// Unix milliseconds; 0 when unset.
    pub start_date: i64,
    pub finish_date: i64,
    pub private: bool,
}

/// What moving an entry to another source did.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrateResult {
    pub manga_id: i64,
    /// Trackers whose link couldn't be moved to the new entry.
    pub failed_trackers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackSearchResult {
    pub tracker_id: i64,
    pub remote_id: String,
    pub title: String,
    pub cover_url: String,
    pub summary: String,
    pub publishing_status: String,
    pub publishing_type: String,
    pub start_date: String,
    pub total_chapters: i64,
    pub tracking_url: String,
}

/// What the Manga Details tracking sheet needs in one call.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MangaTracking {
    /// False for local entries: Suwayomi can only track its own entries.
    pub supported: bool,
    pub trackers: Vec<Tracker>,
    pub records: Vec<TrackRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryUpdateResult {
    pub timestamp: i64,
    pub new_chapter_ids: Vec<i64>,
    /// New chapters of novels, which have their own download setting.
    pub new_novel_chapter_ids: Vec<i64>,
}
