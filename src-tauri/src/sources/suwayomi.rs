//! Bridge to our bundled Suwayomi-Server (https://github.com/Suwayomi/Suwayomi-Server).
//! Uses Suwayomi's GraphQL API (`/api/graphql`) for all source, manga, chapter, page,
//! and extension operations, plus multipart APK upload for external extensions.

use super::*;
use crate::models::{RemoteMangaItem, SuwayomiStatus};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;
use tokio::sync::RwLock as AsyncRwLock;

const SHORT: Duration = Duration::from_secs(4);
const LONG: Duration = Duration::from_secs(60);

pub fn normalize_url(input: &str) -> AppResult<String> {
    let u = input.trim().trim_end_matches('/');
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.contains(char::is_whitespace) {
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

/// Allow only English, Arabic, and multi-language sources/extensions.
fn is_allowed_lang(lang: &str) -> bool {
    let l = lang.trim().to_lowercase();
    matches!(l.as_str(), "en" | "ar" | "all" | "multi")
        || l.starts_with("en-")
        || l.starts_with("ar-")
}

/// Strip noisy Java stacktraces from Suwayomi GraphQL errors to a concise 1-line message.
fn clean_graphql_error(raw: &str) -> String {
    let first_line = raw.lines().next().unwrap_or(raw).trim();
    let without_trace = first_line.split(" at ").next().unwrap_or(first_line).trim();
    let cleaned = if let Some((_, rest)) = without_trace.split_once(") : ") {
        rest.trim()
    } else {
        without_trace
    };
    let mut short: String = cleaned.chars().take(180).collect();
    if cleaned.chars().count() > 180 {
        short.push_str("...");
    }
    short
}

/// Windows refuses to overwrite/delete a `.jar` another handle still has open.
fn is_file_lock_error(msg: &str) -> bool {
    let m = msg.to_lowercase();
    m.contains("being used by another process") || (m.contains("filesystemexception") && m.contains(".jar"))
}

/// A bytecode failure inside an extension (Suwayomi's APK→JAR conversion of an R8-minified APK,
/// Suwayomi issue #2298) reaches us as a JVM linkage error, or as nothing but a class name such as
/// `eu.kanade.tachiyomi.source.model.Filter$Text` (an `InstantiationError`'s message).
fn is_broken_extension_error(msg: &str) -> bool {
    let m = msg.trim();
    let lower = m.to_lowercase();
    const LINKAGE: [&str; 6] = [
        "instantiationerror",
        "verifyerror",
        "abstractmethoderror",
        "incompatibleclasschangeerror",
        "nosuchmethoderror",
        "nosuchfielderror",
    ];
    if LINKAGE.iter().any(|k| lower.contains(k)) {
        return true;
    }
    let parts: Vec<&str> = m.split('.').collect();
    parts.len() >= 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '$')))
        && parts.last().is_some_and(|s| s.starts_with(|c: char| c.is_ascii_uppercase()))
}

/// Turns raw engine errors the user cannot act on into ones they can. The advice comes first
/// because toasts truncate long messages; the raw detail follows for bug reports.
fn explain_engine_error(msg: String) -> String {
    if is_broken_extension_error(&msg) {
        format!(
            "Broken extension install: uninstall this extension and install it again from Browse → Extensions. \
             (Engine error: {msg})"
        )
    } else if msg.contains("Cloudflare bypass currently disabled") {
        // Matched in the UI (src/lib/errors.ts) to show it in the app language.
        "This source is protected by Cloudflare. Turn on Cloudflare bypass in Settings → Advanced, then try again.".into()
    } else if is_file_lock_error(&msg) {
        format!("Extension file still in use: restart Nihao, then try again. ({msg})")
    } else {
        msg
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

    pub(crate) fn abs(&self, p: &str) -> String {
        if p.starts_with("http") {
            p.to_string()
        } else {
            format!("{}{}", self.base, p)
        }
    }

    pub(crate) async fn graphql(&self, query: &str, variables: Value, timeout: Duration) -> AppResult<Value> {
        let resp = self
            .http
            .post(format!("{}/api/graphql", self.base))
            .timeout(timeout)
            .json(&json!({ "query": query, "variables": variables }))
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Suwayomi-Server unreachable at {}: {e}", self.base)))?;
        let resp = ensure_ok(resp).await?;
        let v: Value = resp.json().await?;
        if let Some(err_msg) = v["errors"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|e| e["message"].as_str())
        {
            return Err(AppError::Source(explain_engine_error(clean_graphql_error(err_msg))));
        }
        Ok(v["data"].clone())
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
        let q = "query { aboutServer { version } sources { nodes { id } } extensions { nodes { pkgName isInstalled } } }";
        match self.graphql(q, json!({}), SHORT).await {
            Ok(d) => {
                s.connected = true;
                s.version = d["aboutServer"]["version"].as_str().map(String::from);
                s.source_count = d["sources"]["nodes"].as_array().map(|a| a.len()).unwrap_or(0);
                s.extension_count = d["extensions"]["nodes"]
                    .as_array()
                    .map(|a| a.iter().filter(|e| e["isInstalled"] == true).count())
                    .unwrap_or(0);
            }
            Err(e) => {
                s.error = Some(e.to_string());
            }
        }
        s
    }

    pub async fn list_extensions(&self) -> AppResult<Vec<SuwayomiExtension>> {
        let q = "query { extensions { nodes { pkgName name lang versionName versionCode iconUrl isInstalled hasUpdate isNsfw } } }";
        let d = self.graphql(q, json!({}), LONG).await?;
        Ok(d["extensions"]["nodes"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|e| {
                        let installed = e["isInstalled"].as_bool().unwrap_or(false);
                        let lang = e["lang"].as_str().unwrap_or("all").to_string();
                        if !installed && !is_allowed_lang(&lang) {
                            return None;
                        }
                        Some(SuwayomiExtension {
                            pkg_name: e["pkgName"].as_str()?.to_string(),
                            name: e["name"].as_str().unwrap_or("").trim_start_matches("Tachiyomi: ").to_string(),
                            lang,
                            version_name: e["versionName"].as_str().unwrap_or("").to_string(),
                            version_code: e["versionCode"].as_i64().unwrap_or(0),
                            icon_url: self.abs(e["iconUrl"].as_str().unwrap_or("")),
                            installed,
                            has_update: e["hasUpdate"].as_bool().unwrap_or(false),
                            nsfw: e["isNsfw"].as_bool().unwrap_or(false),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Installs an extension.
    ///
    /// When Suwayomi knows the package (it came from a synced store), always uses its native
    /// `updateExtension(install: true)`: the server then downloads the store's prebuilt `.jar`.
    /// Never fall back to uploading the APK for such a package: Suwayomi's APK→JAR conversion emits
    /// broken bytecode for current R8-minified keiyoushi extensions (`InstantiationError`, Suwayomi
    /// issue #2298), and when the broken jar fails to load the server cannot delete it, which
    /// surfaces as "file is being used by another process". The multipart `installExternalExtension`
    /// upload is only for standalone `.apk` URLs no synced store lists. Callers must make sure the
    /// stores are synced first and serialize calls (see `AppState::ext_lock`).
    pub async fn install_extension(&self, pkg_name: &str, apk_url: Option<&str>) -> AppResult<()> {
        let pkg = safe_segment(pkg_name)?;
        let apk = apk_url.filter(|u| u.starts_with("http"));

        match apk {
            Some(apk) if !self.knows_extension(pkg).await => self.install_external_apk(pkg, apk).await,
            _ => {
                let q = "mutation($id: String!) { updateExtension(input: { id: $id, patch: { install: true } }) { extension { pkgName isInstalled } } }";
                self.graphql_retry_locked(q, json!({ "id": pkg })).await.map(|_| ())
            }
        }
    }

    /// Updates an installed extension through Suwayomi's own repository data.
    pub async fn update_extension(&self, pkg_name: &str) -> AppResult<()> {
        let pkg = safe_segment(pkg_name)?;
        let q = "mutation($id: String!) { updateExtension(input: { id: $id, patch: { update: true } }) { extension { pkgName isInstalled hasUpdate } } }";
        self.graphql_retry_locked(q, json!({ "id": pkg })).await?;
        Ok(())
    }

    /// Whether Suwayomi has this package in its (repo-synced) extension list. Uses the long timeout:
    /// a cold engine can take several seconds, and a false "unknown" would send the install down
    /// the APK-upload path.
    pub async fn knows_extension(&self, pkg: &str) -> bool {
        let Ok(pkg) = safe_segment(pkg) else { return false };
        let q = "query($pkg: String!) { extension(pkgName: $pkg) { pkgName } }";
        match self.graphql(q, json!({ "pkg": pkg }), LONG).await {
            Ok(d) => d["extension"]["pkgName"].as_str() == Some(pkg),
            Err(_) => false,
        }
    }

    /// Runs an extension mutation, retrying a couple of times when Windows still holds a lock on
    /// the extension's `.jar` (e.g. right after an uninstall, before the class loader releases it).
    async fn graphql_retry_locked(&self, query: &str, variables: Value) -> AppResult<Value> {
        let mut attempt = 0;
        loop {
            match self.graphql(query, variables.clone(), LONG).await {
                Err(AppError::Source(ref msg)) if attempt < 2 && is_file_lock_error(msg) => {
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(1500 * attempt)).await;
                }
                other => return other,
            }
        }
    }

    /// Downloads a standalone `.apk`, verifies it is a real APK/ZIP, and uploads it to Suwayomi
    /// with GraphQL multipart `installExternalExtension`.
    async fn install_external_apk(&self, pkg: &str, apk: &str) -> AppResult<()> {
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

        let operations = json!({
            "query": "mutation($file: Upload!) { installExternalExtension(input: { extensionFile: $file }) { extension { pkgName isInstalled } } }",
            "variables": { "file": null }
        })
        .to_string();
        let map = r#"{"0":["variables.file"]}"#;

        let boundary = "----nihaoboundary7MA4YWxkTrZu0gW";
        let mut body: Vec<u8> = Vec::with_capacity(bytes.len() + 512);
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"operations\"\r\nContent-Type: application/json\r\n\r\n{operations}\r\n\
                 --{boundary}\r\nContent-Disposition: form-data; name=\"map\"\r\nContent-Type: application/json\r\n\r\n{map}\r\n\
                 --{boundary}\r\nContent-Disposition: form-data; name=\"0\"; filename=\"{apk_filename}\"\r\nContent-Type: application/vnd.android.package-archive\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(&bytes);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        let resp = self
            .http
            .post(format!("{}/api/graphql", self.base))
            .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
            .timeout(LONG)
            .body(body)
            .send()
            .await
            .map_err(|e| AppError::Source(format!("Suwayomi-Server unreachable: {e}")))?;
        let resp = ensure_ok(resp).await?;
        let v: Value = resp.json().await?;
        if let Some(err_msg) = v["errors"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|e| e["message"].as_str())
        {
            return Err(AppError::Source(explain_engine_error(clean_graphql_error(err_msg))));
        }
        Ok(())
    }

    pub async fn uninstall_extension(&self, pkg_name: &str) -> AppResult<()> {
        let pkg = safe_segment(pkg_name)?;
        let q = "mutation($id: String!) { updateExtension(input: { id: $id, patch: { uninstall: true } }) { extension { pkgName isInstalled } } }";
        self.graphql_retry_locked(q, json!({ "id": pkg })).await?;
        Ok(())
    }

    /// Syncs saved extension store URLs with Suwayomi-Server via GraphQL (`setSettings` + `fetchExtensions`).
    pub async fn sync_extension_repos(&self, repo_urls: &[String]) -> AppResult<()> {
        let set_q = "mutation($repos: [String!]!) { setSettings(input: { settings: { extensionRepos: $repos } }) { settings { extensionRepos } } }";
        self.graphql(set_q, json!({ "repos": repo_urls }), LONG).await?;
        let fetch_q = "mutation { fetchExtensions(input: {}) { extensions { pkgName } } }";
        self.graphql(fetch_q, json!({}), LONG).await?;
        Ok(())
    }

    pub async fn list_sources(&self) -> AppResult<Vec<SourceInfo>> {
        let q = "query { sources { nodes { id name displayName lang iconUrl } } }";
        let d = self.graphql(q, json!({}), SHORT).await?;
        Ok(d["sources"]["nodes"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| {
                        let id = s["id"].as_str().map(String::from).or_else(|| s["id"].as_i64().map(|i| i.to_string()))?;
                        if id == "0" {
                            return None; // Suwayomi's own local source
                        }
                        let lang = s["lang"].as_str().unwrap_or("other").to_string();
                        if !is_allowed_lang(&lang) {
                            return None;
                        }
                        let name = s["displayName"].as_str().or_else(|| s["name"].as_str())?.to_string();
                        Some(SourceInfo {
                            id: format!("{SUWAYOMI_PREFIX}{id}"),
                            name,
                            lang,
                            is_local: false,
                            icon_url: s["iconUrl"].as_str().map(|u| self.abs(u)),
                            is_suwayomi: true,
                            is_novel: false,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    pub async fn browse(&self, source: &str, mode: &str, query: Option<&str>, page: u32) -> AppResult<Vec<RemoteMangaItem>> {
        let src = safe_segment(source)?;
        let kind = match mode {
            "search" => "SEARCH",
            "latest" => "LATEST",
            _ => "POPULAR",
        };
        let q = "mutation($source: LongString!, $type: FetchSourceMangaType!, $page: Int!, $query: String) {
            fetchSourceManga(input: { source: $source, type: $type, page: $page, query: $query }) {
                mangas { id title thumbnailUrl }
            }
        }";
        let vars = json!({
            "source": src,
            "type": kind,
            "page": page.max(1) as i32,
            "query": query.map(str::trim).filter(|s| !s.is_empty()),
        });
        let d = self.graphql(q, vars, LONG).await?;
        Ok(d["fetchSourceManga"]["mangas"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|m| {
                        let id = m["id"].as_i64()?;
                        let thumb = m["thumbnailUrl"].as_str().map(|u| self.abs(u));
                        Some(RemoteMangaItem {
                            source_id: format!("{SUWAYOMI_PREFIX}{src}"),
                            url: id.to_string(),
                            title: m["title"].as_str()?.to_string(),
                            cover: thumb,
                            in_library: false,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    async fn chapters(&self, manga_id: &str) -> AppResult<Vec<ScannedChapter>> {
        let id: i64 = safe_segment(manga_id)?.parse().map_err(|_| AppError::InvalidInput("bad manga id".into()))?;
        let q = "mutation($mangaId: Int!) {
            fetchChapters(input: { mangaId: $mangaId }) {
                chapters { id name chapterNumber uploadDate sourceOrder scanlator isDownloaded }
            }
        }";
        let d = match self.graphql(q, json!({ "mangaId": id }), LONG).await {
            Ok(d) => d,
            Err(AppError::Source(ref msg)) if msg.contains("No chapters found") => {
                return Ok(Vec::new());
            }
            Err(e) => return Err(e),
        };
        let mut list: Vec<&Value> = d["fetchChapters"]["chapters"]
            .as_array()
            .map(|a| a.iter().collect())
            .unwrap_or_default();
        list.sort_by_key(|c| c["sourceOrder"].as_i64().unwrap_or(0));
        Ok(list
            .iter()
            .enumerate()
            .filter_map(|(i, c)| {
                let cid = c["id"].as_i64()?;
                let upload = c["uploadDate"]
                    .as_i64()
                    .or_else(|| c["uploadDate"].as_str().and_then(|s| s.parse::<i64>().ok()))
                    .filter(|d| *d > 0)
                    .map(|d| if d > 10_000_000_000 { d / 1000 } else { d });
                Some(ScannedChapter {
                    url: cid.to_string(),
                    name: c["name"].as_str().unwrap_or("Chapter").to_string(),
                    chapter_number: c["chapterNumber"].as_f64().unwrap_or(-1.0),
                    date_upload: upload,
                    order: i as i64,
                    scanlator: c["scanlator"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from),
                    downloaded: c["isDownloaded"].as_bool().unwrap_or(false),
                })
            })
            .collect())
    }

    pub async fn manga_info(&self, manga_id: &str) -> AppResult<ScannedManga> {
        let id: i64 = safe_segment(manga_id)?.parse().map_err(|_| AppError::InvalidInput("bad manga id".into()))?;
        let q = "mutation($id: Int!) {
            fetchManga(input: { id: $id }) {
                manga { id title author artist description genre status thumbnailUrl }
            }
        }";
        // Details and chapters come from the source independently: fetch both at once.
        let (d, chapters) = tokio::try_join!(self.graphql(q, json!({ "id": id }), LONG), self.chapters(manga_id))?;
        let m = &d["fetchManga"]["manga"];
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
        let thumb = m["thumbnailUrl"].as_str().map(|u| self.abs(u));
        Ok(ScannedManga {
            url: id.to_string(),
            title: text("title").unwrap_or_else(|| "Untitled".into()),
            author: text("author"),
            artist: text("artist"),
            description: text("description"),
            genres: m["genre"].as_array().map(|g| g.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
            status,
            cover: thumb,
            chapters,
        })
    }

    pub async fn fetch_chapter_pages(&self, chapter_id: &str) -> AppResult<Vec<String>> {
        let id: i64 = safe_segment(chapter_id)?
            .parse()
            .map_err(|_| AppError::InvalidInput(format!("bad chapter id: {chapter_id}")))?;
        let q = "mutation($chapterId: Int!) { fetchChapterPages(input: { chapterId: $chapterId }) { pages } }";
        let d = self.graphql(q, json!({ "chapterId": id }), LONG).await?;
        Ok(d["fetchChapterPages"]["pages"]
            .as_array()
            .map(|a| a.iter().filter_map(|p| p.as_str()).map(|u| self.abs(u)).collect())
            .unwrap_or_default())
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
    pages: AsyncRwLock<HashMap<String, Vec<String>>>,
}

impl SuwayomiSource {
    pub fn new(bridge: SuwayomiBridge, raw_id: String) -> Self {
        let id = format!("{SUWAYOMI_PREFIX}{raw_id}");
        Self {
            bridge,
            raw_id,
            id,
            pages: AsyncRwLock::new(HashMap::new()),
        }
    }

    async fn chapter_pages(&self, chapter_url: &str) -> AppResult<Vec<String>> {
        if let Some(cached) = self.pages.read().await.get(chapter_url) {
            return Ok(cached.clone());
        }
        let urls = self.bridge.fetch_chapter_pages(chapter_url).await?;
        self.pages.write().await.insert(chapter_url.to_string(), urls.clone());
        Ok(urls)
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
        let urls = self.chapter_pages(chapter_url).await?;
        Ok((0..urls.len())
            .map(|index| PageDescriptor { index, name: format!("{index}") })
            .collect())
    }

    async fn get_page_bytes(&self, chapter_url: &str, index: usize) -> AppResult<ImageData> {
        let urls = self.chapter_pages(chapter_url).await?;
        let url = urls.get(index).ok_or_else(|| AppError::NotFound(format!("page {index}")))?;
        self.bridge.image(url).await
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
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_broken_extension_errors() {
        assert!(is_broken_extension_error("eu.kanade.tachiyomi.source.model.Filter$Text"));
        assert!(is_broken_extension_error("java.lang.InstantiationError: java.lang.Enum"));
        assert!(!is_broken_extension_error("No chapters found"));
        assert!(!is_broken_extension_error("Timed out after 15s"));
        assert!(!is_broken_extension_error("HTTP error 403"));
        assert!(!is_broken_extension_error("Source does not support latest"));
    }

    #[test]
    fn explains_lock_errors() {
        let raw = r"C:\x\extensions\tachiyomi-ar.manga3asq-v1.6.67.jar: The process cannot access the file because it is being used by another process".to_string();
        let out = explain_engine_error(raw);
        assert!(out.starts_with("Extension file still in use: restart Nihao"));
        assert!(is_file_lock_error(&out));
    }
}
