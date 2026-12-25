//! Novels: LNReader plugins (https://github.com/lnreader/lnreader-plugins) as sources.
//!
//! An installed plugin is a source with the id `ln:<plugin id>`, so browsing, the library, updates,
//! search and migration treat it like any other. Its chapters are text instead of pages.

mod net;
mod runtime;

pub use net::Net;

use super::{sniff_mime, ImageData, MangaSource, PageDescriptor, ScannedChapter, ScannedManga};
use crate::engine_cookies::belongs_to;
use crate::error::{AppError, AppResult};
use crate::models::{ExtensionItem, NovelRepo, RemoteMangaItem, SourceInfo};
use async_trait::async_trait;
use runtime::Handle;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

pub const NOVEL_PREFIX: &str = "ln:";
/// A novel chapter's progress is kept in percent, as if it had this many pages.
pub const NOVEL_PAGE_COUNT: i64 = 101;

const INDEX_MAX_AGE: Duration = Duration::from_secs(15 * 60);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_PLUGIN: usize = 4 << 20;

const CALL_LIMIT: Duration = Duration::from_secs(60);
/// Some novels list thousands of chapters over many pages.
const NOVEL_LIMIT: Duration = Duration::from_secs(240);

/// A plugin as a store's `plugins.min.json` lists it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMeta {
    pub id: String,
    pub name: String,
    pub site: String,
    pub lang: String,
    pub version: String,
    pub url: String,
    #[serde(default)]
    pub icon_url: String,
    /// The store it comes from: its link and its name. Not part of the list itself.
    #[serde(default)]
    store_url: String,
    #[serde(default)]
    store_name: String,
}

/// Finds the store behind a link: the link in one form, a name for it and its page.
fn describe_store(link: &str) -> AppResult<(String, String, String)> {
    let bad = || AppError::InvalidInput("the store link must lead to a plugins.min.json".into());
    let mut url = url::Url::parse(link.trim()).map_err(|_| bad())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(bad());
    }
    url.set_fragment(None);
    let parts: Vec<String> = url.path_segments().map(|p| p.map(String::from).collect()).unwrap_or_default();
    // A file opened on GitHub's site: take the file itself.
    if url.host_str() == Some("github.com") && parts.len() > 4 && matches!(parts[2].as_str(), "blob" | "raw") {
        let raw = format!("https://raw.githubusercontent.com/{}/{}/{}", parts[0], parts[1], parts[3..].join("/"));
        return describe_store(&raw);
    }
    let host = url.host_str().ok_or_else(bad)?.trim_start_matches("www.").to_string();
    let (name, website) = match (host.as_str(), parts.as_slice()) {
        ("raw.githubusercontent.com", [owner, repo, ..]) if owner.eq_ignore_ascii_case("lnreader") => {
            ("LNReader".into(), format!("https://github.com/{owner}/{repo}"))
        }
        ("raw.githubusercontent.com", [owner, repo, ..]) => {
            (format!("{owner}/{repo}"), format!("https://github.com/{owner}/{repo}"))
        }
        _ => (host.clone(), format!("{}://{}", url.scheme(), url.authority())),
    };
    Ok((url.into(), name, website))
}

#[derive(Clone)]
struct Running {
    handle: Handle,
    info: Arc<Info>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    image_headers: Vec<(String, String)>,
}

pub struct NovelPlugins {
    dir: PathBuf,
    http: reqwest::Client,
    net: Arc<Net>,
    installed: RwLock<Vec<PluginMeta>>,
    running: Mutex<HashMap<String, Running>>,
    /// The stores' lists, by link.
    indexes: tokio::sync::Mutex<HashMap<String, (Instant, Vec<PluginMeta>)>>,
    /// Loading or replacing plugins happens one at a time.
    changing: tokio::sync::Mutex<()>,
}

/// The index names languages; the rest of the app uses codes.
fn lang_code(name: &str) -> &'static str {
    // The Arabic name starts with a direction mark.
    let name = name.trim_matches(|c: char| c == '\u{200e}' || c == '\u{200f}' || c.is_whitespace());
    match name {
        "العربية" => "ar",
        "English" => "en",
        "Español" => "es",
        "Français" => "fr",
        "Português" => "pt",
        "Русский" => "ru",
        "Türkçe" => "tr",
        "Bahasa Indonesia" => "id",
        "Tiếng Việt" => "vi",
        "ไทย" => "th",
        "日本語" => "ja",
        "Українська" => "uk",
        "বাংলা" => "bn",
        "Polski" => "pl",
        "Multi" => "all",
        n if n.starts_with("中文") => "zh",
        n if n.contains("한국어") => "ko",
        _ => "other",
    }
}

/// Ids become file names, so only plain ones are accepted.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && !id.starts_with('.')
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn newer(a: &str, b: &str) -> bool {
    let nums = |v: &str| -> Vec<u64> { v.split('.').map(|p| p.parse().unwrap_or(0)).collect() };
    nums(a) > nums(b)
}

impl NovelPlugins {
    pub fn new(dir: PathBuf, http: reqwest::Client) -> AppResult<Self> {
        std::fs::create_dir_all(&dir)?;
        let installed: Vec<PluginMeta> = std::fs::read(dir.join("installed.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Ok(Self {
            net: Arc::new(Net::new(dir.join("site-cookies.json"))?),
            installed: RwLock::new(installed.into_iter().filter(|p: &PluginMeta| valid_id(&p.id)).collect()),
            running: Mutex::default(),
            indexes: tokio::sync::Mutex::default(),
            changing: tokio::sync::Mutex::default(),
            dir,
            http,
        })
    }

    pub fn net(&self) -> &Net {
        &self.net
    }

    fn installed(&self) -> Vec<PluginMeta> {
        self.installed.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn set_installed(&self, list: Vec<PluginMeta>) -> AppResult<()> {
        let json = serde_json::to_vec_pretty(&list).map_err(|e| AppError::Internal(e.to_string()))?;
        std::fs::write(self.dir.join("installed.json"), json)?;
        *self.installed.write().unwrap_or_else(|e| e.into_inner()) = list;
        Ok(())
    }

    fn running(&self) -> std::sync::MutexGuard<'_, HashMap<String, Running>> {
        self.running.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn code_file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.js"))
    }

    fn storage_file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.storage.json"))
    }

    pub fn sources(&self) -> Vec<SourceInfo> {
        self.installed()
            .into_iter()
            .map(|p| SourceInfo {
                id: format!("{NOVEL_PREFIX}{}", p.id),
                name: p.name,
                lang: lang_code(&p.lang).into(),
                is_local: false,
                icon_url: Some(p.icon_url),
                is_suwayomi: false,
                is_novel: true,
            })
            .collect()
    }

    /// Whether an installed plugin reads from the website at `host`.
    pub fn uses_site(&self, host: &str) -> bool {
        self.installed()
            .iter()
            .filter_map(|p| url::Url::parse(&p.site).ok()?.host_str().map(String::from))
            .any(|site| belongs_to(&site, host) || belongs_to(host, &site))
    }

    pub fn site_of(&self, id: &str) -> Option<String> {
        self.installed().into_iter().find(|p| p.id == id).map(|p| p.site)
    }

    pub fn source(self: &Arc<Self>, id: &str) -> AppResult<Arc<NovelSource>> {
        let meta = self
            .installed()
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| AppError::NotFound(format!("novel plugin '{id}' (is it still installed?)")))?;
        Ok(Arc::new(NovelSource { id: format!("{NOVEL_PREFIX}{id}"), meta, plugins: self.clone() }))
    }

    async fn download(&self, url: &str) -> AppResult<Vec<u8>> {
        let mut res = self.http.get(url).timeout(DOWNLOAD_TIMEOUT).send().await?.error_for_status()?;
        let mut body = Vec::new();
        while let Some(chunk) = res.chunk().await? {
            if body.len() + chunk.len() > MAX_PLUGIN {
                return Err(AppError::Source("the download is too large".into()));
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }

    async fn index(&self, store: &NovelRepo, force: bool) -> AppResult<Vec<PluginMeta>> {
        let mut indexes = self.indexes.lock().await;
        if let Some((at, list)) = indexes.get(&store.index_url) {
            if !force && at.elapsed() < INDEX_MAX_AGE {
                return Ok(list.clone());
            }
        }
        let list = self.fetch_index(&store.index_url, &store.name).await?;
        indexes.insert(store.index_url.clone(), (Instant::now(), list.clone()));
        Ok(list)
    }

    async fn fetch_index(&self, url: &str, name: &str) -> AppResult<Vec<PluginMeta>> {
        let body = self.download(url).await?;
        let list: Vec<PluginMeta> = serde_json::from_slice(&body)
            .map_err(|_| AppError::Source("this isn't a list of LNReader plugins (plugins.min.json)".into()))?;
        // Plugins without a website need settings the app has no screen for.
        Ok(list
            .into_iter()
            .filter(|p| valid_id(&p.id) && p.site.starts_with("http"))
            .map(|p| PluginMeta { store_url: url.into(), store_name: name.into(), ..p })
            .collect())
    }

    /// Checks a link the user wants to add: the store's link, name and page.
    pub async fn check_store(&self, link: &str) -> AppResult<(String, String, String)> {
        let (url, name, website) = describe_store(link)?;
        self.fetch_index(&url, &name).await?;
        Ok((url, name, website))
    }

    /// What the stores offer, plus what went wrong with them. The first store wins when two have
    /// a plugin with the same id, except that an installed plugin stays with its own store: an
    /// update must not quietly come from someone else.
    async fn offers(&self, stores: &[NovelRepo], force: bool) -> (Vec<PluginMeta>, Vec<String>) {
        let mut offers: Vec<PluginMeta> = Vec::new();
        let mut errors = Vec::new();
        let installed = self.installed();
        for store in stores {
            match self.index(store, force).await {
                Ok(list) => {
                    for p in list {
                        let elsewhere = installed
                            .iter()
                            .any(|i| i.id == p.id && !i.store_url.is_empty() && i.store_url != p.store_url);
                        if !elsewhere && !offers.iter().any(|o| o.id == p.id) {
                            offers.push(p);
                        }
                    }
                }
                Err(e) => errors.push(format!("{}: {e}", store.name)),
            }
        }
        (offers, errors)
    }

    /// Installed and available plugins, plus what went wrong with the stores.
    pub async fn extensions(&self, stores: &[NovelRepo], force: bool) -> (Vec<ExtensionItem>, Vec<String>) {
        let (offers, errors) = self.offers(stores, force).await;
        let installed = self.installed();
        let mut items: Vec<ExtensionItem> = installed
            .iter()
            .map(|p| {
                let update = offers.iter().any(|i| i.id == p.id && newer(&i.version, &p.version));
                item(p, true, update)
            })
            .collect();
        items.extend(offers.iter().filter(|i| !installed.iter().any(|p| p.id == i.id)).map(|p| item(p, false, false)));
        (items, errors)
    }

    /// Installs a plugin from the stores, or updates it.
    pub async fn install(&self, stores: &[NovelRepo], id: &str) -> AppResult<()> {
        let _one = self.changing.lock().await;
        let (offers, errors) = self.offers(stores, false).await;
        let meta = offers.into_iter().find(|p| p.id == id).ok_or_else(|| match errors.into_iter().next() {
            Some(e) => AppError::Source(e),
            None => AppError::NotFound(format!("novel plugin '{id}' in your stores")),
        })?;
        let code = String::from_utf8(self.download(&meta.url).await?)
            .map_err(|_| AppError::Source("the plugin isn't text".into()))?;
        // Run it before saving anything, so a broken one can't replace one that works.
        let running = self.load(id, code.clone()).await?;
        std::fs::write(self.code_file(id), code)?;
        let mut list = self.installed();
        match list.iter_mut().find(|p| p.id == id) {
            Some(old) => *old = meta,
            None => list.push(meta),
        }
        self.set_installed(list)?;
        self.running().insert(id.into(), running);
        Ok(())
    }

    pub async fn uninstall(&self, id: &str) -> AppResult<()> {
        let _one = self.changing.lock().await;
        let mut list = self.installed();
        list.retain(|p| p.id != id);
        self.set_installed(list)?;
        self.running().remove(id);
        if valid_id(id) {
            let _ = std::fs::remove_file(self.code_file(id));
            let _ = std::fs::remove_file(self.storage_file(id));
        }
        Ok(())
    }

    async fn load(&self, id: &str, code: String) -> AppResult<Running> {
        let handle = Handle::start(code, self.storage_file(id), self.net.clone()).await?;
        let info = handle
            .call("info", &json!({}), Duration::from_secs(10))
            .await
            .ok_or_else(|| AppError::Internal("the plugin stopped while loading".into()))??;
        Ok(Running { handle, info: Arc::new(parse(&info)?) })
    }

    async fn plugin(&self, id: &str) -> AppResult<Running> {
        if let Some(r) = self.running().get(id) {
            return Ok(r.clone());
        }
        let _one = self.changing.lock().await;
        if let Some(r) = self.running().get(id) {
            return Ok(r.clone());
        }
        let code = std::fs::read_to_string(self.code_file(id))
            .map_err(|_| AppError::NotFound(format!("novel plugin '{id}' (is it still installed?)")))?;
        let running = self.load(id, code).await?;
        self.running().insert(id.into(), running.clone());
        Ok(running)
    }

    async fn call<T: serde::de::DeserializeOwned>(
        &self,
        id: &str,
        method: &str,
        args: serde_json::Value,
        limit: Duration,
    ) -> AppResult<T> {
        // An idle plugin unloads itself; the second try starts it again.
        for _ in 0..2 {
            match self.plugin(id).await?.handle.call(method, &args, limit).await {
                Some(answer) => return parse(&answer?),
                None => drop(self.running().remove(id)),
            }
        }
        Err(AppError::Source("the plugin stopped working".into()))
    }
}

fn parse<T: serde::de::DeserializeOwned>(json: &str) -> AppResult<T> {
    serde_json::from_str(json).map_err(|e| AppError::Source(format!("unexpected answer from the plugin: {e}")))
}

fn item(p: &PluginMeta, installed: bool, has_update: bool) -> ExtensionItem {
    ExtensionItem {
        name: p.name.clone(),
        pkg_name: format!("{NOVEL_PREFIX}{}", p.id),
        apk_url: String::new(),
        icon_url: p.icon_url.clone(),
        version_name: p.version.clone(),
        version_code: 0,
        lang: lang_code(&p.lang).into(),
        nsfw: false,
        is_mixed: false,
        repo_name: if p.store_name.is_empty() { "LNReader".into() } else { p.store_name.clone() },
        installed,
        has_update,
        sources: Vec::new(),
        is_novel: true,
    }
}

// ---------- the source ----------

pub struct NovelSource {
    id: String,
    meta: PluginMeta,
    plugins: Arc<NovelPlugins>,
}

#[derive(Deserialize)]
struct Item {
    url: String,
    title: String,
    cover: Option<String>,
}

#[derive(Deserialize)]
struct Novel {
    title: Option<String>,
    cover: Option<String>,
    author: Option<String>,
    artist: Option<String>,
    summary: Option<String>,
    status: Option<String>,
    genres: Vec<String>,
    chapters: Vec<NovelChapter>,
}

#[derive(Deserialize)]
struct NovelChapter {
    url: String,
    name: String,
    number: f64,
    date: Option<i64>,
    scanlator: Option<String>,
}

fn status_code(status: Option<&str>) -> i32 {
    match status {
        Some("Ongoing") => 1,
        Some("Completed") => 2,
        Some("Licensed") => 3,
        Some("Publishing Finished") => 4,
        Some("Cancelled" | "Inactive" | "STUB") => 5,
        Some("On Hiatus") => 6,
        _ => 0,
    }
}

/// `data:image/png;base64,...`, which some plugins use as covers.
fn data_url(url: &str) -> Option<Vec<u8>> {
    let (head, data) = url.strip_prefix("data:")?.split_once(',')?;
    if !head.ends_with(";base64") {
        return None;
    }
    let mut out = Vec::with_capacity(data.len() / 4 * 3);
    let (mut buf, mut bits) = (0u32, 0);
    for c in data.bytes().filter(|c| *c != b'=' && !c.is_ascii_whitespace()) {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        buf = (buf << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

impl NovelSource {
    async fn call<T: serde::de::DeserializeOwned>(
        &self,
        method: &str,
        args: serde_json::Value,
        limit: Duration,
    ) -> AppResult<T> {
        self.plugins.call(&self.meta.id, method, args, limit).await
    }

    /// Covers may be written relative to the site.
    fn absolute(&self, address: &str) -> String {
        if address.starts_with("data:") {
            return address.into();
        }
        url::Url::parse(&self.meta.site)
            .and_then(|site| site.join(address))
            .map(String::from)
            .unwrap_or_else(|_| address.into())
    }

    /// A chapter's text, as the HTML the plugin returns.
    pub async fn chapter_html(&self, chapter_url: &str) -> AppResult<String> {
        let html: String = self.call("chapter", json!({ "path": chapter_url }), CALL_LIMIT).await?;
        if html.trim().is_empty() {
            return Err(AppError::Source("this chapter is empty (it may be locked on the site)".into()));
        }
        Ok(html)
    }

    /// The page of a novel or chapter on the site.
    pub async fn web_url(&self, path: &str, is_novel: bool) -> AppResult<String> {
        self.call("webUrl", json!({ "path": path, "isNovel": is_novel }), CALL_LIMIT).await
    }
}

#[async_trait]
impl MangaSource for NovelSource {
    fn id(&self) -> &str {
        &self.id
    }
    fn name(&self) -> &str {
        &self.meta.name
    }
    fn lang(&self) -> &str {
        lang_code(&self.meta.lang)
    }
    fn is_local(&self) -> bool {
        false
    }
    fn icon_url(&self) -> Option<String> {
        Some(self.meta.icon_url.clone())
    }

    async fn scan_library(&self, _location: &str) -> AppResult<Vec<ScannedManga>> {
        Ok(Vec::new())
    }
    async fn get_chapters(&self, manga_url: &str) -> AppResult<Vec<ScannedChapter>> {
        Ok(self.get_manga_info(manga_url).await?.chapters)
    }
    async fn get_page_list(&self, _chapter_url: &str) -> AppResult<Vec<PageDescriptor>> {
        Err(AppError::Source("novel chapters have no pages".into()))
    }
    async fn get_page_bytes(&self, _chapter_url: &str, _index: usize) -> AppResult<ImageData> {
        Err(AppError::Source("novel chapters have no pages".into()))
    }

    async fn get_cover_bytes(&self, cover_ref: &str) -> AppResult<ImageData> {
        let bytes = match data_url(cover_ref) {
            Some(bytes) => bytes,
            None => {
                let info = self.plugins.plugin(&self.meta.id).await?.info;
                self.plugins.net.image(&self.absolute(cover_ref), &info.image_headers).await?
            }
        };
        let mime = sniff_mime(&bytes);
        Ok(ImageData { bytes, mime })
    }

    async fn browse(&self, mode: &str, query: Option<&str>, page: u32) -> AppResult<Vec<RemoteMangaItem>> {
        let args = json!({ "mode": mode, "query": query.unwrap_or(""), "page": page });
        let items: Vec<Item> = self.call("browse", args, CALL_LIMIT).await?;
        Ok(items
            .into_iter()
            .map(|i| RemoteMangaItem {
                source_id: self.id.clone(),
                url: i.url,
                title: i.title,
                cover: i.cover.map(|c| self.absolute(&c)),
                in_library: false,
            })
            .collect())
    }

    async fn get_manga_info(&self, manga_url: &str) -> AppResult<ScannedManga> {
        let novel: Novel = self.call("novel", json!({ "path": manga_url }), NOVEL_LIMIT).await?;
        let title = novel.title.ok_or_else(|| AppError::Source("the site didn't return this novel".into()))?;
        Ok(ScannedManga {
            url: manga_url.into(),
            title,
            author: novel.author,
            artist: novel.artist,
            description: novel.summary,
            genres: novel.genres,
            status: status_code(novel.status.as_deref()),
            cover: novel.cover.map(|c| self.absolute(&c)),
            chapters: novel
                .chapters
                .into_iter()
                .enumerate()
                .map(|(i, c)| ScannedChapter {
                    url: c.url,
                    name: c.name,
                    chapter_number: c.number,
                    date_upload: c.date,
                    order: i as i64,
                    scanlator: c.scanlator,
                    downloaded: false,
                })
                .collect(),
        })
    }
}

/// Where plugins live inside the app's data folder.
pub fn plugins_dir(data: &Path) -> PathBuf {
    data.join("novel-plugins")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Written like LNReader's compiled plugins: CommonJS with bare `exports`.
    const PLUGIN: &str = r#"
        Object.defineProperty(exports, "__esModule", { value: true });
        var cheerio = require("cheerio"), net = require("@libs/fetch"), store = require("@libs/storage").storage;
        var site = "SITE";
        exports.default = {
            id: "demo", name: "Demo", version: "1.0.0", site: site + "/",
            filters: { order: { type: "Picker", value: "popular", options: [] } },
            imageRequestInit: { headers: { Referer: site } },
            popularNovels: async function (page, o) {
                var url = new URL("list", this.site);
                url.searchParams.set("q", o.showLatestNovels ? "جديد" : o.filters.order.value);
                url.searchParams.append("page", page);
                var $ = cheerio.load(await (await net.fetchApi(url.toString())).text());
                return $("a").map(function (i, e) {
                    return { name: $(e).text(), path: $(e).attr("href"), cover: "/c.jpg" };
                }).get();
            },
            searchNovels: async function (term) {
                var body = new FormData();
                body.append("term", term);
                var r = await net.fetchApi(site + "/search", { method: "POST", body: body });
                return [{ name: (await r.json()).echo, path: "x" }];
            },
            parseNovel: async function (path) {
                store.set("last", path);
                return { path: path, name: "رواية", status: "Completed", genres: "أكشن, خيال", totalPages: 3, chapters: [] };
            },
            parsePage: async function (path, page) {
                await new Promise(function (r) { setTimeout(r, 10); });
                return { chapters: [{ name: "الفصل " + ["١", "٢", "٣"][page - 1], path: path + page, releaseTime: "2026-01-0" + page }] };
            },
            parseChapter: async function (path) {
                if (path === "loop") for (;;) {}
                if (path === "locked") return null + null;
                return "<p>" + store.get("last") + "</p>";
            },
        };
    "#;

    /// A tiny site: echoes the request's first line, or its body for POST.
    async fn site() -> String {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0; 8192];
                let mut n = s.read(&mut buf).await.unwrap();
                let mut text = String::from_utf8_lossy(&buf[..n]).into_owned();
                while text.starts_with("POST") && !text.ends_with("--\r\n") {
                    n = s.read(&mut buf).await.unwrap();
                    text.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                let path = text.split_whitespace().nth(1).unwrap_or("");
                let (status, body) = if text.starts_with("POST") {
                    let ok = text.contains("multipart/form-data; boundary=") && text.contains("name=\"term\"\r\n\r\nبحث");
                    ("200 OK", format!("{{\"echo\":\"{}\"}}", if ok { "بحث" } else { "?" }))
                } else if path.contains("page=9") {
                    ("403 Forbidden\r\ncf-mitigated: challenge", "<title>Just a moment...</title>".into())
                } else {
                    ("200 OK", format!("<a href='/novel/1'>{path}</a>"))
                };
                let _ = s
                    .write_all(
                        format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                            .as_bytes(),
                    )
                    .await;
            }
        });
        base
    }

    fn plugins(name: &str) -> Arc<NovelPlugins> {
        std::env::set_var("NIHAO_PLUGINS_ALLOW_LOCAL", "1");
        let dir = std::env::temp_dir().join(format!("nihao-novels-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Arc::new(NovelPlugins::new(dir, reqwest::Client::new()).unwrap())
    }

    fn meta(id: &str, site: &str) -> PluginMeta {
        PluginMeta {
            id: id.into(),
            name: "Demo".into(),
            site: format!("{site}/"),
            lang: "\u{200e}العربية".into(),
            version: "1.0.0".into(),
            url: String::new(),
            icon_url: String::new(),
            store_url: String::new(),
            store_name: String::new(),
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn runs_a_plugin() {
        let site = site().await;
        let plugins = plugins("run");
        std::fs::write(plugins.code_file("demo"), PLUGIN.replace("SITE", &site)).unwrap();
        plugins.set_installed(vec![meta("demo", &site)]).unwrap();
        let source = plugins.source("demo").unwrap();
        assert_eq!((source.id(), source.lang()), ("ln:demo", "ar"));

        let items = source.browse("latest", None, 2).await.unwrap();
        assert_eq!(items[0].url, "/novel/1");
        assert_eq!(items[0].title, "/list?q=%D8%AC%D8%AF%D9%8A%D8%AF&page=2");
        assert_eq!(items[0].cover.as_deref(), Some(format!("{site}/c.jpg").as_str()));
        assert_eq!(source.browse("popular", None, 1).await.unwrap()[0].title, "/list?q=popular&page=1");
        assert_eq!(source.browse("search", Some("بحث"), 1).await.unwrap()[0].title, "بحث");
        // Page 9 answers with a Cloudflare check, which the plugin can't see.
        let blocked = source.browse("popular", None, 9).await.unwrap_err().to_string();
        assert!(blocked.contains("wants a site check"), "{blocked}");

        let novel = source.get_manga_info("n/").await.unwrap();
        assert_eq!((novel.title.as_str(), novel.status), ("رواية", 2));
        assert_eq!(novel.genres, ["أكشن", "خيال"]);
        let chapters: Vec<_> = novel.chapters.iter().map(|c| (c.url.as_str(), c.chapter_number, c.order)).collect();
        assert_eq!(chapters, [("n/1", 1.0, 0), ("n/2", 2.0, 1), ("n/3", 3.0, 2)]);
        assert_eq!(novel.chapters[0].date_upload.map(|d| d / 86_400), Some(20_454));
        assert_eq!(source.chapter_html("a").await.unwrap(), "<p>n/</p>");
        // One that never stops is ended, and the next call starts it again.
        assert!(source.chapter_html("loop").await.is_err());
        assert!(source.chapter_html("locked").await.is_err());
        assert_eq!(source.chapter_html("a").await.unwrap(), "<p>n/</p>");
        assert_eq!(source.web_url("n/1", true).await.unwrap(), format!("{site}/n/1"));
        plugins.uninstall("demo").await.unwrap();
        assert!(plugins.source("demo").is_err());
        let _ = std::fs::remove_dir_all(&plugins.dir);
    }

    #[test]
    fn understands_store_links() {
        let raw = "https://raw.githubusercontent.com/lnreader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json";
        let (url, name, site) = describe_store(&format!("  {raw}#top ")).unwrap();
        assert_eq!((url.as_str(), name.as_str()), (raw, "LNReader"));
        assert_eq!(site, "https://github.com/lnreader/lnreader-plugins");
        let page = "https://github.com/lnreader/lnreader-plugins/blob/plugins/v3.0.0/.dist/plugins.min.json";
        assert_eq!(describe_store(page).unwrap().0, raw);
        assert_eq!(describe_store("https://raw.githubusercontent.com/a/b/main/plugins.min.json").unwrap().1, "a/b");
        assert_eq!(describe_store("https://www.example.org/plugins.min.json").unwrap().1, "example.org");
        assert!(describe_store("file:///etc/passwd").is_err() && describe_store("plugins").is_err());
    }

    #[test]
    fn reads_the_index_and_versions() {
        assert_eq!(lang_code("\u{200e}العربية"), "ar");
        assert!(newer("1.10.0", "1.9.3") && !newer("1.0.0", "1.0.0"));
        assert!(valid_id("FWN.com") && !valid_id("../x") && !valid_id(""));
        assert_eq!(data_url("data:image/png;base64,aGkh").unwrap(), b"hi!");
    }

    /// Loads every plugin file in `NIHAO_PLUGINS_DIR`.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs downloaded plugins"]
    async fn loads_real_plugins() {
        let plugins = plugins("all");
        let (mut ok, mut slowest) = (0, Duration::ZERO);
        for file in std::fs::read_dir(std::env::var("NIHAO_PLUGINS_DIR").unwrap()).unwrap() {
            let file = file.unwrap();
            let id = file.path().file_stem().unwrap().to_string_lossy().into_owned();
            let start = Instant::now();
            match plugins.load(&id, std::fs::read_to_string(file.path()).unwrap()).await {
                Ok(_) => ok += 1,
                Err(e) => println!("{id}: {e}"),
            }
            slowest = slowest.max(start.elapsed());
        }
        println!("{ok} loaded, slowest {slowest:?}");
        let _ = std::fs::remove_dir_all(&plugins.dir);
    }
}
