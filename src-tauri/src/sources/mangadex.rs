//! Native MangaDex (API v5) source: works out of the box, no Android runtime needed.

use super::*;
use crate::models::RemoteMangaItem;
use serde_json::Value;
use tokio::sync::RwLock as AsyncRwLock;

const API: &str = "https://api.mangadex.org";
const PAGE_SIZE: u32 = 24;
const LANGS: [&str; 2] = ["en", "ar"];

pub struct MangaDexSource {
    http: reqwest::Client,
    /// chapter uuid -> resolved page image URLs (the at-home call is rate limited).
    pages: AsyncRwLock<HashMap<String, Vec<String>>>,
}

impl MangaDexSource {
    pub fn new(http: reqwest::Client) -> Self {
        Self { http, pages: AsyncRwLock::new(HashMap::new()) }
    }

    async fn api_get(&self, path: &str, query: &[(&str, String)]) -> AppResult<Value> {
        let resp = self.http.get(format!("{API}{path}")).query(query).send().await?.error_for_status()?;
        Ok(resp.json::<Value>().await?)
    }

    async fn chapter_pages(&self, chapter_id: &str) -> AppResult<Vec<String>> {
        if let Some(p) = self.pages.read().await.get(chapter_id) {
            return Ok(p.clone());
        }
        let v = self.api_get(&format!("/at-home/server/{chapter_id}"), &[]).await?;
        let base = v["baseUrl"].as_str().ok_or_else(|| AppError::Source("missing baseUrl".into()))?;
        let hash = v["chapter"]["hash"].as_str().ok_or_else(|| AppError::Source("missing hash".into()))?;
        let files = v["chapter"]["data"]
            .as_array()
            .ok_or_else(|| AppError::Source("missing page list".into()))?;
        let urls: Vec<String> = files
            .iter()
            .filter_map(|f| f.as_str())
            .map(|f| format!("{base}/data/{hash}/{f}"))
            .collect();
        self.pages.write().await.insert(chapter_id.to_string(), urls.clone());
        Ok(urls)
    }

    async fn feed(&self, manga_id: &str) -> AppResult<Vec<ScannedChapter>> {
        let mut out: Vec<ScannedChapter> = Vec::new();
        let mut offset = 0u32;
        loop {
            let mut q = vec![
                ("limit", "500".to_string()),
                ("offset", offset.to_string()),
                ("order[chapter]", "asc".to_string()),
                ("includeExternalUrl", "0".to_string()),
            ];
            q.extend(LANGS.iter().map(|l| ("translatedLanguage[]", l.to_string())));
            let v = self.api_get(&format!("/manga/{manga_id}/feed"), &q).await?;
            let data = v["data"].as_array().cloned().unwrap_or_default();
            let total = v["total"].as_u64().unwrap_or(0) as u32;
            for c in &data {
                let a = &c["attributes"];
                if a["pages"].as_i64().unwrap_or(1) == 0 {
                    continue;
                }
                let Some(id) = c["id"].as_str() else { continue };
                let number = a["chapter"].as_str().and_then(|s| s.parse::<f64>().ok());
                let title = a["title"].as_str().filter(|s| !s.is_empty());
                let name = match (a["chapter"].as_str(), title) {
                    (Some(n), Some(t)) => format!("Ch. {n} - {t}"),
                    (Some(n), None) => format!("Ch. {n}"),
                    (None, Some(t)) => t.to_string(),
                    (None, None) => "Oneshot".to_string(),
                };
                let idx = out.len() as i64;
                out.push(ScannedChapter {
                    url: id.to_string(),
                    name,
                    chapter_number: number.unwrap_or(-1.0),
                    date_upload: a["publishAt"].as_str().and_then(parse_iso),
                    order: idx,
                    scanlator: None,
                    downloaded: false,
                });
            }
            offset += data.len() as u32;
            if data.is_empty() || offset >= total || offset >= 2500 {
                break;
            }
        }
        Ok(out)
    }
}

fn pick_lang(obj: &Value) -> Option<String> {
    let m = obj.as_object()?;
    for k in ["en", "ar"] {
        if let Some(s) = m.get(k).and_then(|v| v.as_str()) {
            return Some(s.to_string());
        }
    }
    m.values().find_map(|v| v.as_str()).map(String::from)
}

fn cover_of(m: &Value) -> Option<String> {
    let id = m["id"].as_str()?;
    m["relationships"].as_array()?.iter().find_map(|r| {
        (r["type"] == "cover_art")
            .then(|| r["attributes"]["fileName"].as_str())
            .flatten()
            .map(|f| format!("https://uploads.mangadex.org/covers/{id}/{f}.256.jpg"))
    })
}

fn person(m: &Value, kind: &str) -> Option<String> {
    m["relationships"].as_array()?.iter().find_map(|r| {
        (r["type"] == kind).then(|| r["attributes"]["name"].as_str()).flatten().map(String::from)
    })
}

/// "2024-05-01T12:30:00+00:00" -> unix seconds (UTC, offset ignored).
fn parse_iso(s: &str) -> Option<i64> {
    let (y, mo, d) = (s.get(0..4)?.parse::<i64>().ok()?, s.get(5..7)?.parse::<i64>().ok()?, s.get(8..10)?.parse::<i64>().ok()?);
    let (h, mi, se) = (
        s.get(11..13)?.parse::<i64>().ok()?,
        s.get(14..16)?.parse::<i64>().ok()?,
        s.get(17..19)?.parse::<i64>().ok()?,
    );
    // days from civil (Howard Hinnant)
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if mo > 2 { mo - 3 } else { mo + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + h * 3600 + mi * 60 + se)
}

#[async_trait]
impl MangaSource for MangaDexSource {
    fn id(&self) -> &str {
        "mangadex"
    }
    fn name(&self) -> &str {
        "MangaDex"
    }
    fn lang(&self) -> &str {
        "multi"
    }
    fn is_local(&self) -> bool {
        false
    }
    fn icon_url(&self) -> Option<String> {
        Some("https://mangadex.org/favicon.ico".into())
    }

    async fn scan_library(&self, _location: &str) -> AppResult<Vec<ScannedManga>> {
        Err(AppError::InvalidInput("MangaDex cannot import folders".into()))
    }

    async fn get_chapters(&self, manga_url: &str) -> AppResult<Vec<ScannedChapter>> {
        self.feed(manga_url).await
    }

    async fn get_page_list(&self, chapter_url: &str) -> AppResult<Vec<PageDescriptor>> {
        Ok(self
            .chapter_pages(chapter_url)
            .await?
            .into_iter()
            .enumerate()
            .map(|(index, u)| PageDescriptor { index, name: u.rsplit('/').next().unwrap_or("").to_string() })
            .collect())
    }

    async fn get_page_bytes(&self, chapter_url: &str, index: usize) -> AppResult<ImageData> {
        let pages = self.chapter_pages(chapter_url).await?;
        let url = pages.get(index).ok_or_else(|| AppError::NotFound(format!("page {index}")))?;
        fetch_image(&self.http, url).await
    }

    async fn get_cover_bytes(&self, cover_ref: &str) -> AppResult<ImageData> {
        fetch_image(&self.http, cover_ref).await
    }

    async fn browse(&self, mode: &str, query: Option<&str>, page: u32) -> AppResult<Vec<RemoteMangaItem>> {
        let mut q = vec![
            ("limit", PAGE_SIZE.to_string()),
            ("offset", (page.max(1) - 1).saturating_mul(PAGE_SIZE).to_string()),
            ("includes[]", "cover_art".to_string()),
            ("contentRating[]", "safe".to_string()),
            ("contentRating[]", "suggestive".to_string()),
        ];
        match mode {
            "latest" => q.push(("order[latestUploadedChapter]", "desc".into())),
            "search" => {
                q.push(("title", query.unwrap_or("").trim().to_string()));
                q.push(("order[relevance]", "desc".into()));
            }
            _ => q.push(("order[followedCount]", "desc".into())),
        }
        let v = self.api_get("/manga", &q).await?;
        Ok(v["data"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|m| {
                        Some(RemoteMangaItem {
                            source_id: "mangadex".into(),
                            url: m["id"].as_str()?.to_string(),
                            title: pick_lang(&m["attributes"]["title"])?,
                            cover: cover_of(m),
                            in_library: false,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    async fn get_manga_info(&self, manga_url: &str) -> AppResult<ScannedManga> {
        let q = [
            ("includes[]", "cover_art".to_string()),
            ("includes[]", "author".to_string()),
            ("includes[]", "artist".to_string()),
        ];
        let v = self.api_get(&format!("/manga/{manga_url}"), &q).await?;
        let m = &v["data"];
        let a = &m["attributes"];
        let status = match a["status"].as_str() {
            Some("ongoing") => 1,
            Some("completed") => 2,
            Some("hiatus") => 6,
            Some("cancelled") => 5,
            _ => 0,
        };
        let genres = a["tags"]
            .as_array()
            .map(|t| t.iter().filter_map(|x| pick_lang(&x["attributes"]["name"])).collect())
            .unwrap_or_default();
        let chapters = self.feed(manga_url).await?;
        Ok(ScannedManga {
            url: manga_url.to_string(),
            title: pick_lang(&a["title"]).unwrap_or_else(|| "Untitled".into()),
            author: person(m, "author"),
            artist: person(m, "artist"),
            description: pick_lang(&a["description"]),
            genres,
            status,
            cover: cover_of(m),
            chapters,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::parse_iso;

    #[test]
    fn iso_dates() {
        assert_eq!(parse_iso("1970-01-02T00:00:01+00:00"), Some(86_401));
        assert_eq!(parse_iso("2000-03-01T00:00:00+00:00"), Some(951_868_800));
    }
}

