//! Bridge to a local Suwayomi-Server (https://github.com/Suwayomi/Suwayomi-Server).
//! It runs the official Mihon `.apk` extensions, and we talk to it over its REST API.

use super::*;
use crate::models::{RemoteMangaItem, SuwayomiStatus};
use serde_json::Value;
use std::time::Duration;

const SHORT: Duration = Duration::from_secs(4);
const LONG: Duration = Duration::from_secs(60);

pub fn normalize_url(input: &str) -> AppResult<String> {
    let u = input.trim().trim_end_matches('/');
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.len() < 10 || u.contains(char::is_whitespace) {
        return Err(AppError::InvalidInput("server URL must start with http:// or https://".into()));
    }
    Ok(u.to_string())
}

/// Package names / ids are interpolated into URL paths: allow only safe characters.
fn safe_segment(s: &str) -> AppResult<&str> {
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        Ok(s)
    } else {
        Err(AppError::InvalidInput(format!("invalid identifier: {s}")))
    }
}

async fn ensure_ok(resp: reqwest::Response) -> AppResult<reqwest::Response> {
    if resp.status().is_success() {
        return Ok(resp);
    }
    let status = resp.status();
    let url = resp.url().clone();
    let body = resp.text().await.unwrap_or_default();
    let preview: String = body.chars().take(500).collect();
    Err(AppError::Source(format!("Suwayomi HTTP {status} ({url}): {preview}")))
}

#[derive(Clone)]
pub struct SuwayomiBridge {
    http: reqwest::Client,
    base: String,
}

pub struct SuwayomiExtension {
    pub pkg_name: String,
    pub name: String,
    pub lang: String,
    pub version_name: String,
    pub version_code: i64,
    pub icon_url: String,
    pub installed: bool,
    pub has_update: bool,
    pub nsfw: bool,
}

impl SuwayomiBridge {
    pub fn new(http: reqwest::Client, base: String) -> Self {
        Self { http, base }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    fn abs(&self, p: &str) -> String {
        if p.starts_with("http") {
            p.to_string()
        } else {
            format!("{}{}", self.base, p)
        }
    }

    async fn get_json(&self, path: &str, query: &[(&str, String)], timeout: Duration) -> AppResult<Value> {
        let r = self
            .http
            .get(format!("{}{}", self.base, path))
            .query(query)
            .timeout(timeout)
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Suwayomi-Server unreachable at {}: {e}", self.base)))?;
        let r = ensure_ok(r).await?;
        Ok(r.json::<Value>().await?)
    }

    pub async fn check_status(&self) -> SuwayomiStatus {
        let mut s = SuwayomiStatus {
            connected: false,
            url: self.base.clone(),
            version: None,
            extension_count: 0,
            source_count: 0,
            error: None,
        };
        match self.get_json("/api/v1/source/list", &[], SHORT).await {
            Ok(v) => {
                s.connected = true;
                s.source_count = v.as_array().map(|a| a.len()).unwrap_or(0);
            }
            Err(e) => {
                s.error = Some(e.to_string());
                return s;
            }
        }
        if let Ok(v) = self.get_json("/api/v1/extension/list", &[], SHORT).await {
            s.extension_count = v.as_array().map(|a| a.iter().filter(|e| e["installed"] == true).count()).unwrap_or(0);
        }
        if let Ok(v) = self.get_json("/api/v1/settings/about", &[], SHORT).await {
            s.version = v["version"].as_str().map(String::from);
        }
        s
    }

    pub async fn list_extensions(&self) -> AppResult<Vec<SuwayomiExtension>> {
        let v = self.get_json("/api/v1/extension/list", &[], LONG).await?;
        Ok(v.as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|e| {
                        Some(SuwayomiExtension {
                            pkg_name: e["pkgName"].as_str()?.to_string(),
                            name: e["name"].as_str().unwrap_or("").trim_start_matches("Tachiyomi: ").to_string(),
                            lang: e["lang"].as_str().unwrap_or("all").to_string(),
                            version_name: e["versionName"].as_str().unwrap_or("").to_string(),
                            version_code: e["versionCode"].as_i64().unwrap_or(0),
                            icon_url: self.abs(e["iconUrl"].as_str().unwrap_or("")),
                            installed: e["installed"].as_bool().unwrap_or(false),
                            has_update: e["hasUpdate"].as_bool().unwrap_or(false),
                            nsfw: e["isNsfw"].as_bool().unwrap_or(false),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Installs an extension. With an `.apk` URL (from a Mihon store) the file is downloaded
    /// here, verified as a valid APK/ZIP, and uploaded to Suwayomi; otherwise Suwayomi installs
    /// from its own repository.
    pub async fn install_extension(&self, pkg_name: &str, apk_url: Option<&str>) -> AppResult<()> {
        let pkg = safe_segment(pkg_name)?;
        let Some(apk) = apk_url.filter(|u| u.starts_with("http")) else {
            self.get_json(&format!("/api/v1/extension/install/{pkg}"), &[], LONG).await?;
            return Ok(());
        };
        let dl = self
            .http
            .get(apk)
            .timeout(LONG)
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Failed to download APK from {apk}: {e}")))?;
        let status = dl.status();
        let bytes = dl.bytes().await?;
        if !status.is_success() || !bytes.starts_with(b"PK\x03\x04") {
            let preview: String = String::from_utf8_lossy(&bytes).chars().take(200).collect();
            return Err(AppError::Source(format!(
                "Invalid APK downloaded from {apk} (HTTP {status}): {preview}"
            )));
        }

        let apk_filename = apk
            .split(['?', '#'])
            .next()
            .and_then(|u| u.rsplit('/').next())
            .filter(|name| {
                name.ends_with(".apk")
                    && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
            })
            .map(String::from)
            .unwrap_or_else(|| format!("{pkg}.apk"));

        let boundary = "----mihondesktopboundary7MA4YWxkTrZu0gW";
        let mut body: Vec<u8> = Vec::with_capacity(bytes.len() + 256);
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{apk_filename}\"\r\nContent-Type: application/vnd.android.package-archive\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(&bytes);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        let resp = self
            .http
            .post(format!("{}/api/v1/extension/install", self.base))
            .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
            .timeout(LONG)
            .body(body)
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Suwayomi-Server unreachable: {e}")))?;
        ensure_ok(resp).await?;
        Ok(())
    }

    pub async fn uninstall_extension(&self, pkg_name: &str) -> AppResult<()> {
        let pkg = safe_segment(pkg_name)?;
        self.get_json(&format!("/api/v1/extension/uninstall/{pkg}"), &[], LONG).await.ok();
        Ok(())
    }

    /// Syncs saved extension store URLs with Suwayomi-Server via GraphQL (`setSettings` + `fetchExtensions`).
    pub async fn sync_extension_repos(&self, repo_urls: &[String]) -> AppResult<()> {
        let endpoint = format!("{}/api/graphql", self.base);
        let set_payload = serde_json::json!({
            "query": "mutation($repos: [String!]!) { setSettings(input: { settings: { extensionRepos: $repos } }) { settings { extensionRepos } } }",
            "variables": { "repos": repo_urls }
        });
        let r1 = self
            .http
            .post(&endpoint)
            .timeout(LONG)
            .json(&set_payload)
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Suwayomi-Server GraphQL unreachable: {e}")))?;
        ensure_ok(r1).await?;

        let fetch_payload = serde_json::json!({
            "query": "mutation { fetchExtensions(input: {}) { extensions { pkgName } } }"
        });
        let r2 = self
            .http
            .post(&endpoint)
            .timeout(LONG)
            .json(&fetch_payload)
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Suwayomi-Server GraphQL unreachable: {e}")))?;
        ensure_ok(r2).await?;
        Ok(())
    }

    pub async fn list_sources(&self) -> AppResult<Vec<SourceInfo>> {
        let v = self.get_json("/api/v1/source/list", &[], SHORT).await?;
        Ok(v.as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| {
                        let id = s["id"].as_str().map(String::from).or_else(|| s["id"].as_i64().map(|i| i.to_string()))?;
                        if id == "0" {
                            return None; // Suwayomi's own local source
                        }
                        let name = s["displayName"].as_str().or_else(|| s["name"].as_str())?.to_string();
                        Some(SourceInfo {
                            id: format!("{SUWAYOMI_PREFIX}{id}"),
                            name,
                            lang: s["lang"].as_str().unwrap_or("other").to_string(),
                            is_local: false,
                            icon_url: s["iconUrl"].as_str().map(|u| self.abs(u)),
                            is_suwayomi: true,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    fn manga_items(&self, source_id: &str, v: &Value) -> Vec<RemoteMangaItem> {
        v["mangaList"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|m| {
                        let id = m["id"].as_i64()?;
                        Some(RemoteMangaItem {
                            source_id: format!("{SUWAYOMI_PREFIX}{source_id}"),
                            url: id.to_string(),
                            title: m["title"].as_str()?.to_string(),
                            cover: Some(self.abs(m["thumbnailUrl"].as_str().unwrap_or(&format!("/api/v1/manga/{id}/thumbnail")))),
                            in_library: false,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    pub async fn browse(&self, source: &str, mode: &str, query: Option<&str>, page: u32) -> AppResult<Vec<RemoteMangaItem>> {
        let src = safe_segment(source)?;
        let page = page.max(1);
        let v = match mode {
            "search" => {
                let q = [("searchTerm", query.unwrap_or("").trim().to_string()), ("pageNum", page.to_string())];
                self.get_json(&format!("/api/v1/source/{src}/search"), &q, LONG).await?
            }
            "latest" => self.get_json(&format!("/api/v1/source/{src}/latest/{page}"), &[], LONG).await?,
            _ => self.get_json(&format!("/api/v1/source/{src}/popular/{page}"), &[], LONG).await?,
        };
        Ok(self.manga_items(src, &v))
    }

    async fn chapters(&self, manga_id: &str) -> AppResult<Vec<ScannedChapter>> {
        let id = safe_segment(manga_id)?;
        let q = [("onlineFetch", "true".to_string())];
        let v = self.get_json(&format!("/api/v1/manga/{id}/chapters"), &q, LONG).await?;
        let mut list: Vec<&Value> = v.as_array().map(|a| a.iter().collect()).unwrap_or_default();
        list.sort_by_key(|c| c["index"].as_i64().unwrap_or(0));
        Ok(list
            .iter()
            .enumerate()
            .filter_map(|(i, c)| {
                let idx = c["index"].as_i64()?;
                Some(ScannedChapter {
                    url: format!("{id}|{idx}"),
                    name: c["name"].as_str().unwrap_or("Chapter").to_string(),
                    chapter_number: c["chapterNumber"].as_f64().unwrap_or(-1.0),
                    date_upload: c["uploadDate"].as_i64().filter(|d| *d > 0).map(|d| d / 1000),
                    order: i as i64,
                })
            })
            .collect())
    }

    pub async fn manga_info(&self, manga_id: &str) -> AppResult<ScannedManga> {
        let id = safe_segment(manga_id)?;
        let q = [("onlineFetch", "true".to_string())];
        let m = self.get_json(&format!("/api/v1/manga/{id}/"), &q, LONG).await?;
        let status = match m["status"].as_str() {
            Some("ONGOING") => 1,
            Some("COMPLETED") => 2,
            Some("LICENSED") => 3,
            Some("PUBLISHING_FINISHED") => 4,
            Some("CANCELLED") => 5,
            Some("ON_HIATUS") => 6,
            _ => 0,
        };
        let text = |k: &str| m[k].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        Ok(ScannedManga {
            url: id.to_string(),
            title: text("title").unwrap_or_else(|| "Untitled".into()),
            author: text("author"),
            artist: text("artist"),
            description: text("description"),
            genres: m["genre"].as_array().map(|g| g.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
            status,
            cover: Some(self.abs(m["thumbnailUrl"].as_str().unwrap_or(&format!("/api/v1/manga/{id}/thumbnail")))),
            chapters: self.chapters(id).await?,
        })
    }

    fn split_chapter(chapter_url: &str) -> AppResult<(&str, &str)> {
        let (m, c) = chapter_url
            .split_once('|')
            .ok_or_else(|| AppError::InvalidInput(format!("bad chapter ref: {chapter_url}")))?;
        Ok((safe_segment(m)?, safe_segment(c)?))
    }

    pub async fn page_count(&self, chapter_url: &str) -> AppResult<usize> {
        let (m, c) = Self::split_chapter(chapter_url)?;
        let v = self.get_json(&format!("/api/v1/manga/{m}/chapter/{c}"), &[], LONG).await?;
        Ok(v["pageCount"].as_i64().unwrap_or(0).max(0) as usize)
    }

    pub async fn page_bytes(&self, chapter_url: &str, index: usize) -> AppResult<ImageData> {
        let (m, c) = Self::split_chapter(chapter_url)?;
        fetch_image(&self.http, &format!("{}/api/v1/manga/{m}/chapter/{c}/page/{index}", self.base)).await
    }

    pub async fn image(&self, url: &str) -> AppResult<ImageData> {
        fetch_image(&self.http, &self.abs(url)).await
    }
}

/// One Suwayomi-hosted source (Mihon extension source) behind our `MangaSource` trait.
pub struct SuwayomiSource {
    bridge: SuwayomiBridge,
    raw_id: String,
    id: String,
}

impl SuwayomiSource {
    pub fn new(bridge: SuwayomiBridge, raw_id: String) -> Self {
        let id = format!("{SUWAYOMI_PREFIX}{raw_id}");
        Self { bridge, raw_id, id }
    }
}

#[async_trait]
impl MangaSource for SuwayomiSource {
    fn id(&self) -> &str {
        &self.id
    }
    fn name(&self) -> &str {
        "Suwayomi"
    }
    fn lang(&self) -> &str {
        "other"
    }
    fn is_local(&self) -> bool {
        false
    }
    fn is_suwayomi(&self) -> bool {
        true
    }

    async fn scan_library(&self, _location: &str) -> AppResult<Vec<ScannedManga>> {
        Err(AppError::InvalidInput("cannot import folders into a Suwayomi source".into()))
    }

    async fn get_chapters(&self, manga_url: &str) -> AppResult<Vec<ScannedChapter>> {
        self.bridge.chapters(manga_url).await
    }

    async fn get_page_list(&self, chapter_url: &str) -> AppResult<Vec<PageDescriptor>> {
        let n = self.bridge.page_count(chapter_url).await?;
        Ok((0..n).map(|index| PageDescriptor { index, name: format!("{index}") }).collect())
    }

    async fn get_page_bytes(&self, chapter_url: &str, index: usize) -> AppResult<ImageData> {
        self.bridge.page_bytes(chapter_url, index).await
    }

    async fn get_cover_bytes(&self, cover_ref: &str) -> AppResult<ImageData> {
        self.bridge.image(cover_ref).await
    }

    async fn browse(&self, mode: &str, query: Option<&str>, page: u32) -> AppResult<Vec<RemoteMangaItem>> {
        self.bridge.browse(&self.raw_id, mode, query, page).await
    }

    async fn get_manga_info(&self, manga_url: &str) -> AppResult<ScannedManga> {
        self.bridge.manga_info(manga_url).await
    }
}

