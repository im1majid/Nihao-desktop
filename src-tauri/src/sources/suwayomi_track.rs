//! Suwayomi-Server GraphQL calls for trackers (login, search, bind, update) and for the chapter
//! state Suwayomi has to know about: read flags (tracker progress is computed from them) and
//! downloads.

use super::suwayomi::SuwayomiBridge;
use crate::downloads::{DownloadState, QueueItem};
use crate::error::{AppError, AppResult};
use crate::models::{TrackRecord, TrackSearchResult, TrackStatus, Tracker};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

const SHORT: Duration = Duration::from_secs(8);
const LONG: Duration = Duration::from_secs(60);

const TRACKER_FIELDS: &str = "id name icon isLoggedIn authUrl supportsReadingDates supportsPrivateTracking \
     supportsTrackDeletion scores statuses { name value }";
const RECORD_FIELDS: &str = "id trackerId mangaId remoteId remoteUrl title status lastChapterRead totalChapters \
     score displayScore startDate finishDate private";

/// Suwayomi serializes `LongString` as a JSON string.
fn long(v: &Value) -> i64 {
    v.as_i64()
        .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
        .unwrap_or(0)
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// Suwayomi's own download queue.
pub struct EngineQueue {
    pub running: bool,
    pub items: Vec<EngineDownload>,
}

pub struct EngineDownload {
    pub chapter_id: i64,
    pub chapter_name: String,
    pub manga_id: i64,
    pub manga_title: String,
    pub source_id: String,
    pub progress: f64,
    pub downloading: bool,
    pub failed: bool,
}

impl EngineDownload {
    /// `ours`: the app's entry and chapter ids.
    pub fn into_item(self, ours: Option<(i64, i64)>) -> QueueItem {
        QueueItem {
            chapter_id: ours.map(|(_, chapter)| chapter),
            engine_id: Some(self.chapter_id),
            manga_id: ours.map(|(manga, _)| manga),
            manga_title: self.manga_title,
            chapter_name: self.chapter_name,
            state: match (self.failed, self.downloading) {
                (true, _) => DownloadState::Error,
                (_, true) => DownloadState::Downloading,
                _ => DownloadState::Queued,
            },
            progress: Some(self.progress),
            error: None,
        }
    }
}

/// A chapter Suwayomi has downloaded.
pub struct EngineChapter {
    pub chapter_id: i64,
    pub chapter_name: String,
    pub manga_id: i64,
    pub manga_title: String,
    pub source_id: String,
    pub source_name: String,
}

pub fn suwayomi_manga_id(url: &str) -> AppResult<i64> {
    url.parse()
        .map_err(|_| AppError::InvalidInput(format!("not a Suwayomi manga id: {url}")))
}

impl SuwayomiBridge {
    fn map_tracker(&self, t: &Value) -> Tracker {
        Tracker {
            id: t["id"].as_i64().unwrap_or(0),
            name: text(&t["name"]),
            icon_url: self.abs(t["icon"].as_str().unwrap_or("")),
            is_logged_in: t["isLoggedIn"].as_bool().unwrap_or(false),
            auth_url: t["authUrl"].as_str().filter(|u| !u.is_empty()).map(String::from),
            supports_reading_dates: t["supportsReadingDates"].as_bool().unwrap_or(false),
            supports_private_tracking: t["supportsPrivateTracking"].as_bool().unwrap_or(false),
            supports_track_deletion: t["supportsTrackDeletion"].as_bool().unwrap_or(false),
            scores: t["scores"]
                .as_array()
                .map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect())
                .unwrap_or_default(),
            statuses: t["statuses"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|s| TrackStatus { name: text(&s["name"]), value: s["value"].as_i64().unwrap_or(0) })
                        .collect()
                })
                .unwrap_or_default(),
        }
    }

    fn map_record(r: &Value) -> TrackRecord {
        TrackRecord {
            id: r["id"].as_i64().unwrap_or(0),
            tracker_id: r["trackerId"].as_i64().unwrap_or(0),
            remote_id: long(&r["remoteId"]).to_string(),
            remote_url: text(&r["remoteUrl"]),
            title: text(&r["title"]),
            status: r["status"].as_i64().unwrap_or(0),
            last_chapter_read: r["lastChapterRead"].as_f64().unwrap_or(0.0),
            total_chapters: r["totalChapters"].as_i64().unwrap_or(0),
            score: r["score"].as_f64().unwrap_or(0.0),
            display_score: text(&r["displayScore"]),
            start_date: long(&r["startDate"]),
            finish_date: long(&r["finishDate"]),
            private: r["private"].as_bool().unwrap_or(false),
        }
    }

    pub async fn trackers(&self) -> AppResult<Vec<Tracker>> {
        let q = format!("query {{ trackers {{ nodes {{ {TRACKER_FIELDS} }} }} }}");
        let d = self.graphql(&q, json!({}), SHORT).await?;
        Ok(d["trackers"]["nodes"]
            .as_array()
            .map(|a| a.iter().map(|t| self.map_tracker(t)).collect())
            .unwrap_or_default())
    }

    pub async fn track_records(&self, manga_id: i64) -> AppResult<Vec<TrackRecord>> {
        let q = format!("query($id: Int!) {{ manga(id: $id) {{ trackRecords {{ nodes {{ {RECORD_FIELDS} }} }} }} }}");
        let d = self.graphql(&q, json!({ "id": manga_id }), SHORT).await?;
        Ok(d["manga"]["trackRecords"]["nodes"]
            .as_array()
            .map(|a| a.iter().map(Self::map_record).collect())
            .unwrap_or_default())
    }

    pub async fn login_tracker_oauth(&self, tracker_id: i64, callback_url: &str) -> AppResult<bool> {
        let q = "mutation($id: Int!, $cb: String!) { loginTrackerOAuth(input: { trackerId: $id, callbackUrl: $cb }) { isLoggedIn } }";
        let d = self.graphql(q, json!({ "id": tracker_id, "cb": callback_url }), LONG).await?;
        Ok(d["loginTrackerOAuth"]["isLoggedIn"].as_bool().unwrap_or(false))
    }

    pub async fn login_tracker_credentials(&self, tracker_id: i64, username: &str, password: &str) -> AppResult<bool> {
        let q = "mutation($id: Int!, $u: String!, $p: String!) { loginTrackerCredentials(input: { trackerId: $id, username: $u, password: $p }) { isLoggedIn } }";
        let d = self
            .graphql(q, json!({ "id": tracker_id, "u": username, "p": password }), LONG)
            .await?;
        Ok(d["loginTrackerCredentials"]["isLoggedIn"].as_bool().unwrap_or(false))
    }

    pub async fn logout_tracker(&self, tracker_id: i64) -> AppResult<()> {
        let q = "mutation($id: Int!) { logoutTracker(input: { trackerId: $id }) { tracker { id } } }";
        self.graphql(q, json!({ "id": tracker_id }), SHORT).await?;
        Ok(())
    }

    pub async fn search_tracker(&self, tracker_id: i64, query: &str) -> AppResult<Vec<TrackSearchResult>> {
        let q = "query($id: Int!, $q: String!) { searchTracker(input: { trackerId: $id, query: $q }) {
            trackSearches { trackerId remoteId title coverUrl summary publishingStatus publishingType startDate totalChapters trackingUrl }
        } }";
        let d = self.graphql(q, json!({ "id": tracker_id, "q": query }), LONG).await?;
        Ok(d["searchTracker"]["trackSearches"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|s| TrackSearchResult {
                        tracker_id: s["trackerId"].as_i64().unwrap_or(tracker_id),
                        remote_id: long(&s["remoteId"]).to_string(),
                        title: text(&s["title"]),
                        cover_url: text(&s["coverUrl"]),
                        summary: text(&s["summary"]),
                        publishing_status: text(&s["publishingStatus"]),
                        publishing_type: text(&s["publishingType"]),
                        start_date: text(&s["startDate"]),
                        total_chapters: s["totalChapters"].as_i64().unwrap_or(0),
                        tracking_url: text(&s["trackingUrl"]),
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    pub async fn bind_track(&self, manga_id: i64, tracker_id: i64, remote_id: &str, private: bool) -> AppResult<TrackRecord> {
        let q = format!(
            "mutation($m: Int!, $t: Int!, $r: LongString!, $p: Boolean) {{
                bindTrack(input: {{ mangaId: $m, trackerId: $t, remoteId: $r, private: $p }}) {{ trackRecord {{ {RECORD_FIELDS} }} }}
            }}"
        );
        let d = self
            .graphql(&q, json!({ "m": manga_id, "t": tracker_id, "r": remote_id, "p": private }), LONG)
            .await?;
        Ok(Self::map_record(&d["bindTrack"]["trackRecord"]))
    }

    /// `patch` holds any of: status, lastChapterRead, scoreString, startDate, finishDate, private.
    pub async fn update_track(&self, record_id: i64, patch: &Value) -> AppResult<()> {
        let mut input = json!({ "recordId": record_id });
        for key in ["status", "lastChapterRead", "scoreString", "startDate", "finishDate", "private"] {
            if let Some(v) = patch.get(key).filter(|v| !v.is_null()) {
                // LongString dates travel as strings.
                input[key] = match (key, v) {
                    ("startDate" | "finishDate", Value::Number(n)) => Value::String(n.to_string()),
                    _ => v.clone(),
                };
            }
        }
        let q = "mutation($input: UpdateTrackInput!) { updateTrack(input: $input) { trackRecord { id } } }";
        self.graphql(q, json!({ "input": input }), LONG).await?;
        Ok(())
    }

    /// Pulls the record's current state (status, chapters, score, dates) from the tracker's site.
    pub async fn fetch_track(&self, record_id: i64) -> AppResult<TrackRecord> {
        let q = format!("mutation($id: Int!) {{ fetchTrack(input: {{ recordId: $id }}) {{ trackRecord {{ {RECORD_FIELDS} }} }} }}");
        let d = self.graphql(&q, json!({ "id": record_id }), LONG).await?;
        Ok(Self::map_record(&d["fetchTrack"]["trackRecord"]))
    }

    pub async fn unbind_track(&self, record_id: i64, delete_remote: bool) -> AppResult<()> {
        let q = "mutation($id: Int!, $d: Boolean) { unbindTrack(input: { recordId: $id, deleteRemoteTrack: $d }) { trackRecord { id } } }";
        self.graphql(q, json!({ "id": record_id, "d": delete_remote }), LONG).await?;
        Ok(())
    }

    /// Pushes the latest read chapter of a manga to every tracker it is bound to.
    pub async fn track_progress(&self, manga_id: i64) -> AppResult<()> {
        let q = "mutation($m: Int!) { trackProgress(input: { mangaId: $m }) { trackRecords { id } } }";
        self.graphql(q, json!({ "m": manga_id }), LONG).await?;
        Ok(())
    }

    pub async fn set_chapters_read(&self, chapter_ids: &[i64], read: bool) -> AppResult<()> {
        if chapter_ids.is_empty() {
            return Ok(());
        }
        let q = "mutation($ids: [Int!]!, $r: Boolean) { updateChapters(input: { ids: $ids, patch: { isRead: $r } }) { chapters { id } } }";
        self.graphql(q, json!({ "ids": chapter_ids, "r": read }), LONG).await?;
        Ok(())
    }

    pub async fn enqueue_downloads(&self, chapter_ids: &[i64]) -> AppResult<()> {
        if chapter_ids.is_empty() {
            return Ok(());
        }
        let q = "mutation($ids: [Int!]!) { enqueueChapterDownloads(input: { ids: $ids }) { downloadStatus { state } } }";
        // Suwayomi starts downloading by itself.
        self.graphql(q, json!({ "ids": chapter_ids }), LONG).await?;
        Ok(())
    }

    pub async fn delete_downloads(&self, chapter_ids: &[i64]) -> AppResult<()> {
        if chapter_ids.is_empty() {
            return Ok(());
        }
        let q = "mutation($ids: [Int!]!) { deleteDownloadedChapters(input: { ids: $ids }) { chapters { id } } }";
        self.graphql(q, json!({ "ids": chapter_ids }), LONG).await?;
        Ok(())
    }

    pub async fn download_queue(&self) -> AppResult<EngineQueue> {
        let q = "query { downloadStatus { state queue { state progress chapter { id name } manga { id title sourceId } } } }";
        let d = self.graphql(q, json!({}), SHORT).await?;
        let status = &d["downloadStatus"];
        Ok(EngineQueue {
            running: status["state"].as_str() == Some("STARTED"),
            items: status["queue"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|i| {
                    let state = i["state"].as_str()?;
                    (state != "FINISHED").then_some(())?;
                    Some(EngineDownload {
                        chapter_id: i["chapter"]["id"].as_i64()?,
                        chapter_name: i["chapter"]["name"].as_str().unwrap_or_default().into(),
                        manga_id: i["manga"]["id"].as_i64()?,
                        manga_title: i["manga"]["title"].as_str().unwrap_or_default().into(),
                        source_id: text(&i["manga"]["sourceId"]),
                        progress: i["progress"].as_f64().unwrap_or(0.0),
                        downloading: state == "DOWNLOADING",
                        failed: state == "ERROR",
                    })
                })
                .collect(),
        })
    }

    /// Only call it when it changes something: Suwayomi answers once its state has changed.
    pub async fn pause_downloads(&self, pause: bool) -> AppResult<()> {
        let q = if pause {
            "mutation { stopDownloader(input: {}) { downloadStatus { state } } }"
        } else {
            "mutation { startDownloader(input: {}) { downloadStatus { state } } }"
        };
        self.graphql(q, json!({}), LONG).await?;
        Ok(())
    }

    /// Takes chapters that are in the queue out of it.
    pub async fn dequeue_downloads(&self, chapter_ids: &[i64]) -> AppResult<()> {
        if chapter_ids.is_empty() {
            return Ok(());
        }
        let q = "mutation($ids: [Int!]!) { dequeueChapterDownloads(input: { ids: $ids }) { downloadStatus { state } } }";
        self.graphql(q, json!({ "ids": chapter_ids }), LONG).await?;
        Ok(())
    }

    pub async fn clear_downloads(&self) -> AppResult<()> {
        let q = "mutation { clearDownloader(input: {}) { downloadStatus { state } } }";
        self.graphql(q, json!({}), LONG).await?;
        Ok(())
    }

    /// Every chapter Suwayomi has downloaded, in reading order.
    pub async fn downloaded_chapters(&self) -> AppResult<Vec<EngineChapter>> {
        let q = "query { chapters(condition: { isDownloaded: true }, order: [{ by: SOURCE_ORDER }]) {
            nodes { id name manga { id title sourceId source { displayName } } } } }";
        let d = self.graphql(q, json!({}), LONG).await?;
        Ok(d["chapters"]["nodes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| {
                let m = &c["manga"];
                Some(EngineChapter {
                    chapter_id: c["id"].as_i64()?,
                    chapter_name: c["name"].as_str().unwrap_or_default().into(),
                    manga_id: m["id"].as_i64()?,
                    manga_title: m["title"].as_str().unwrap_or_default().into(),
                    source_id: text(&m["sourceId"]),
                    source_name: m["source"]["displayName"].as_str().unwrap_or_default().into(),
                })
            })
            .collect())
    }

    /// Suwayomi chapter id (as our chapter url) -> downloaded.
    pub async fn downloaded_flags(&self, manga_id: i64) -> AppResult<HashMap<String, bool>> {
        let q = "query($id: Int!) { manga(id: $id) { chapters { nodes { id isDownloaded } } } }";
        let d = self.graphql(q, json!({ "id": manga_id }), SHORT).await?;
        Ok(d["manga"]["chapters"]["nodes"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|c| Some((c["id"].as_i64()?.to_string(), c["isDownloaded"].as_bool().unwrap_or(false))))
                    .collect()
            })
            .unwrap_or_default())
    }

    /// The entry's page on the source's website.
    pub async fn manga_web_url(&self, manga_id: i64) -> AppResult<Option<String>> {
        let q = "query($id: Int!) { manga(id: $id) { realUrl } }";
        let d = self.graphql(q, json!({ "id": manga_id }), SHORT).await?;
        Ok(d["manga"]["realUrl"].as_str().filter(|u| u.starts_with("http")).map(String::from))
    }

    /// The source's own website.
    pub async fn source_web_url(&self, source_id: &str) -> AppResult<Option<String>> {
        let q = "query($id: LongString!) { source(id: $id) { homeUrl baseUrl } }";
        let d = self.graphql(q, json!({ "id": source_id }), SHORT).await?;
        Ok(["homeUrl", "baseUrl"]
            .iter()
            .filter_map(|k| d["source"][k].as_str())
            .find(|u| u.starts_with("http"))
            .map(String::from))
    }

    /// The chapter's page on the source's website.
    pub async fn chapter_web_url(&self, chapter_id: i64) -> AppResult<Option<String>> {
        let q = "query($id: Int!) { chapter(id: $id) { realUrl } }";
        let d = self.graphql(q, json!({ "id": chapter_id }), SHORT).await?;
        Ok(d["chapter"]["realUrl"].as_str().filter(|u| u.starts_with("http")).map(String::from))
    }
}
