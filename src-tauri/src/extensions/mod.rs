//! Mihon extension store support: parses both Mihon 0.20.1+ Protobuf stores
//! (`index.pb`) and legacy JSON stores (`index.min.json` / `repo.json`).

mod proto;

use crate::error::{AppError, AppResult};
use crate::models::{ExtensionItem, ExtensionRepo, ExtensionSourceEntry};
use flate2::read::GzDecoder;
use serde::Deserialize;
use std::io::Read;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Deserialize)]
struct LegacySource {
    id: serde_json::Value,
    #[serde(default)]
    lang: String,
    #[serde(default)]
    name: String,
    #[serde(default, rename = "baseUrl")]
    base_url: String,
}

#[derive(Deserialize)]
struct LegacyExtension {
    name: String,
    pkg: String,
    apk: String,
    #[serde(default)]
    lang: String,
    #[serde(default)]
    code: i64,
    #[serde(default)]
    version: String,
    #[serde(default)]
    nsfw: i32,
    #[serde(default)]
    sources: Option<Vec<LegacySource>>,
}

#[derive(Deserialize)]
struct RepoMeta {
    name: String,
    #[serde(default, rename = "shortName")]
    short_name: Option<String>,
    #[serde(default)]
    website: String,
    #[serde(default, rename = "signingKeyFingerprint")]
    signing_key_fingerprint: String,
}

#[derive(Deserialize)]
struct RepoJson {
    #[serde(default)]
    index_v2: Option<String>,
    meta: RepoMeta,
}

#[derive(Deserialize)]
struct JsonStoreContact {
    #[serde(default)]
    website: String,
    #[serde(default)]
    discord: Option<String>,
}

#[derive(Deserialize)]
struct JsonStoreResources {
    #[serde(default, rename = "apkUrl")]
    apk_url: String,
    #[serde(default, rename = "iconUrl")]
    icon_url: String,
}

#[derive(Deserialize)]
struct JsonStoreSource {
    #[serde(default)]
    id: i64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    language: String,
    #[serde(default, rename = "homeUrl")]
    home_url: String,
}

#[derive(Deserialize)]
struct JsonStoreExtension {
    #[serde(default)]
    name: String,
    #[serde(default, rename = "packageName")]
    package_name: String,
    resources: JsonStoreResources,
    #[serde(default, rename = "versionCode")]
    version_code: i64,
    #[serde(default, rename = "versionName")]
    version_name: String,
    #[serde(default, rename = "contentWarning")]
    content_warning: serde_json::Value,
    #[serde(default)]
    sources: Vec<JsonStoreSource>,
}

#[derive(Deserialize)]
struct JsonStoreList {
    #[serde(default)]
    extensions: Vec<JsonStoreExtension>,
}

#[derive(Deserialize)]
struct JsonStore {
    name: String,
    #[serde(default, rename = "badgeLabel")]
    badge_label: String,
    #[serde(default, rename = "signingKey")]
    signing_key: String,
    contact: Option<JsonStoreContact>,
    #[serde(default, rename = "extensionList")]
    extension_list: Option<JsonStoreList>,
    #[serde(default, rename = "extensionListUrl")]
    extension_list_url: Option<String>,
}

fn normalize_url(input: &str) -> AppResult<String> {
    let u = input.trim();
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.contains(char::is_whitespace) {
        return Err(AppError::InvalidInput(
            "store URL must be an http(s) link to an index.pb or index.min.json".into(),
        ));
    }
    let u = u.split('#').next().unwrap_or(u).trim_end_matches('/');
    Ok(u.to_string())
}

/// Derives the repository base URL (without `/index.pb`, `/index.min.json`, or `/repo.json`).
fn base_of(index_url: &str) -> String {
    let no_query = index_url.split(['?', '#']).next().unwrap_or(index_url).trim_end_matches('/');
    for suffix in ["/index.pb", "/index.min.json", "/index.json", "/repo.json"] {
        if let Some(b) = no_query.strip_suffix(suffix) {
            return b.trim_end_matches('/').to_string();
        }
    }
    if no_query.ends_with(".pb") || no_query.ends_with(".json") {
        if let Some((parent, _)) = no_query.rsplit_once('/') {
            return parent.trim_end_matches('/').to_string();
        }
    }
    no_query.to_string()
}

fn fallback_name(base: &str) -> String {
    let rest = base.split("://").nth(1).unwrap_or(base);
    let mut seg = rest.split('/');
    let host = seg.next().unwrap_or("Store");
    let name = if host == "raw.githubusercontent.com" { seg.next().unwrap_or(host) } else { host };
    let mut c = name.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_else(|| "Store".into())
}

fn maybe_gunzip(bytes: &[u8]) -> AppResult<Vec<u8>> {
    if bytes.len() >= 2 && bytes[0] == 0x1F && bytes[1] == 0x8B {
        let mut decoder = GzDecoder::new(bytes);
        let mut out = Vec::new();
        decoder
            .read_to_end(&mut out)
            .map_err(|e| AppError::InvalidInput(format!("failed to decompress gzip store index: {e}")))?;
        Ok(out)
    } else {
        Ok(bytes.to_vec())
    }
}

fn first_non_ws(bytes: &[u8]) -> Option<u8> {
    bytes.iter().copied().find(|b| !b.is_ascii_whitespace())
}

async fn fetch_raw(http: &reqwest::Client, url: &str) -> AppResult<Vec<u8>> {
    let raw = http.get(url).timeout(TIMEOUT).send().await?.error_for_status()?.bytes().await?;
    maybe_gunzip(&raw)
}

fn resolve_resource_url(base: &str, url: &str) -> String {
    if url.starts_with("http://") || url.starts_with("https://") {
        url.to_string()
    } else {
        format!("{}/{}", base.trim_end_matches('/'), url.trim_start_matches('/'))
    }
}

fn legacy_to_items(exts: Vec<LegacyExtension>, base: &str, label: &str) -> Vec<ExtensionItem> {
    exts.into_iter()
        .map(|e| {
            let sources: Vec<ExtensionSourceEntry> = e
                .sources
                .unwrap_or_default()
                .into_iter()
                .map(|s| ExtensionSourceEntry {
                    id: s.id.as_i64().or_else(|| s.id.as_str().and_then(|x| x.parse().ok())).unwrap_or(0),
                    name: s.name,
                    lang: s.lang,
                    base_url: s.base_url,
                })
                .collect();
            let mut langs: Vec<&str> = sources.iter().map(|s| s.lang.as_str()).collect();
            langs.sort_unstable();
            langs.dedup();
            ExtensionItem {
                name: e.name.strip_prefix("Tachiyomi: ").unwrap_or(&e.name).to_string(),
                icon_url: format!("{base}/icon/{}.png", e.pkg),
                apk_url: format!("{base}/apk/{}", e.apk),
                is_mixed: e.lang == "all" || langs.len() > 1,
                pkg_name: e.pkg,
                version_name: e.version,
                version_code: e.code,
                lang: e.lang,
                nsfw: e.nsfw == 1,
                repo_name: label.to_string(),
                installed: false,
                has_update: false,
                is_novel: false,
                sources,
            }
        })
        .collect()
}

fn proto_list_to_items(exts: Vec<proto::ProtoExtension>, base: &str, label: &str) -> Vec<ExtensionItem> {
    exts.into_iter()
        .map(|e| {
            let mut langs: Vec<&str> = e.sources.iter().map(|s| s.language.as_str()).collect();
            langs.sort_unstable();
            langs.dedup();
            let lang_count = langs.len();
            let lang = if lang_count == 1 {
                langs[0].to_string()
            } else {
                "all".to_string()
            };
            let sources = e
                .sources
                .into_iter()
                .map(|s| ExtensionSourceEntry {
                    id: s.id,
                    name: s.name,
                    lang: s.language,
                    base_url: s.home_url,
                })
                .collect();
            ExtensionItem {
                name: e.name.strip_prefix("Tachiyomi: ").unwrap_or(&e.name).to_string(),
                pkg_name: e.package_name,
                apk_url: resolve_resource_url(base, &e.resources.apk_url),
                icon_url: resolve_resource_url(base, &e.resources.icon_url),
                version_name: e.version_name,
                version_code: e.version_code,
                lang,
                nsfw: e.content_warning == 3,
                is_mixed: e.content_warning == 2 || lang_count > 1,
                repo_name: label.to_string(),
                installed: false,
                has_update: false,
                is_novel: false,
                sources,
            }
        })
        .collect()
}

fn json_list_to_items(exts: Vec<JsonStoreExtension>, base: &str, label: &str) -> Vec<ExtensionItem> {
    exts.into_iter()
        .map(|e| {
            let mut langs: Vec<&str> = e.sources.iter().map(|s| s.language.as_str()).collect();
            langs.sort_unstable();
            langs.dedup();
            let lang_count = langs.len();
            let lang = if lang_count == 1 {
                langs[0].to_string()
            } else {
                "all".to_string()
            };
            let cw_str = e.content_warning.as_str().unwrap_or("");
            let cw_num = e.content_warning.as_i64().unwrap_or(0);
            let nsfw = cw_num == 3 || cw_str == "CONTENT_WARNING_NSFW";
            let is_mixed = cw_num == 2 || cw_str == "CONTENT_WARNING_MIXED" || lang_count > 1;
            let sources = e
                .sources
                .into_iter()
                .map(|s| ExtensionSourceEntry {
                    id: s.id,
                    name: s.name,
                    lang: s.language,
                    base_url: s.home_url,
                })
                .collect();
            ExtensionItem {
                name: e.name.strip_prefix("Tachiyomi: ").unwrap_or(&e.name).to_string(),
                pkg_name: e.package_name,
                apk_url: resolve_resource_url(base, &e.resources.apk_url),
                icon_url: resolve_resource_url(base, &e.resources.icon_url),
                version_name: e.version_name,
                version_code: e.version_code,
                lang,
                nsfw,
                is_mixed,
                repo_name: label.to_string(),
                installed: false,
                has_update: false,
                is_novel: false,
                sources,
            }
        })
        .collect()
}

/// Fetches and validates a store (`index.pb`, `index.min.json`, or `repo.json`) before saving.
pub async fn fetch_and_validate_repo(http: &reqwest::Client, input_url: &str) -> AppResult<ExtensionRepo> {
    let mut current_url = normalize_url(input_url)?;
    // If the user pasted a bare repo directory URL without a filename, try index.pb then index.min.json.
    if !current_url.ends_with(".pb") && !current_url.ends_with(".json") {
        let pb_url = format!("{current_url}/index.pb");
        if http.head(&pb_url).timeout(TIMEOUT).send().await.map(|r| r.status().is_success()).unwrap_or(false) {
            current_url = pb_url;
        } else {
            current_url = format!("{current_url}/index.min.json");
        }
    }

    for _hop in 0..2 {
        let bytes = fetch_raw(http, &current_url).await?;
        let base = base_of(&current_url);
        match first_non_ws(&bytes) {
            Some(b'[') => {
                let index: Vec<LegacyExtension> = serde_json::from_slice(&bytes)
                    .map_err(|_| AppError::InvalidInput(format!("{current_url} is not a valid Mihon extension index")))?;
                if index.is_empty() {
                    return Err(AppError::InvalidInput("this store contains no extensions".into()));
                }
                let meta = async {
                    let r = http.get(format!("{base}/repo.json")).timeout(TIMEOUT).send().await.ok()?.error_for_status().ok()?;
                    r.json::<RepoJson>().await.ok().map(|j| j.meta)
                }
                .await;
                let (name, short_name, website, signing_key) = match meta {
                    Some(m) => (m.name, m.short_name, m.website, m.signing_key_fingerprint),
                    None => (fallback_name(&base), None, String::new(), String::new()),
                };
                return Ok(ExtensionRepo {
                    id: 0,
                    index_url: current_url,
                    base_url: base,
                    name,
                    short_name,
                    website,
                    discord: None,
                    signing_key,
                    added_at: 0,
                });
            }
            Some(b'{') => {
                if let Ok(repo_json) = serde_json::from_slice::<RepoJson>(&bytes) {
                    if let Some(v2) = repo_json.index_v2 {
                        current_url = resolve_resource_url(&base, &v2);
                        continue;
                    }
                    return Ok(ExtensionRepo {
                        id: 0,
                        index_url: format!("{base}/index.min.json"),
                        base_url: base,
                        name: repo_json.meta.name,
                        short_name: repo_json.meta.short_name,
                        website: repo_json.meta.website,
                        discord: None,
                        signing_key: repo_json.meta.signing_key_fingerprint,
                        added_at: 0,
                    });
                }
                let store: JsonStore = serde_json::from_slice(&bytes)
                    .map_err(|_| AppError::InvalidInput(format!("{current_url} is not a valid Mihon extension store")))?;
                return Ok(ExtensionRepo {
                    id: 0,
                    index_url: current_url,
                    base_url: base,
                    name: store.name,
                    short_name: (!store.badge_label.is_empty()).then_some(store.badge_label),
                    website: store.contact.as_ref().map(|c| c.website.clone()).unwrap_or_default(),
                    discord: store.contact.and_then(|c| c.discord),
                    signing_key: store.signing_key,
                    added_at: 0,
                });
            }
            _ => {
                let store = proto::decode_store(&bytes)?;
                let has_list = store.extension_list.as_ref().map(|l| !l.extensions.is_empty()).unwrap_or(false)
                    || store.extension_list_url.is_some();
                if store.name.is_empty() || !has_list {
                    return Err(AppError::InvalidInput(format!(
                        "{current_url} does not contain a valid Mihon extension store"
                    )));
                }
                return Ok(ExtensionRepo {
                    id: 0,
                    index_url: current_url,
                    base_url: base,
                    name: store.name,
                    short_name: (!store.badge_label.is_empty()).then_some(store.badge_label),
                    website: store.contact.website,
                    discord: store.contact.discord,
                    signing_key: store.signing_key,
                    added_at: 0,
                });
            }
        }
    }

    Err(AppError::InvalidInput("too many store redirects".into()))
}

pub async fn fetch_repo_extensions(http: &reqwest::Client, repo: &ExtensionRepo) -> AppResult<Vec<ExtensionItem>> {
    let base = &repo.base_url;
    let label = repo.short_name.as_deref().unwrap_or(&repo.name);
    let bytes = fetch_raw(http, &repo.index_url).await?;

    match first_non_ws(&bytes) {
        Some(b'[') => {
            let exts: Vec<LegacyExtension> = serde_json::from_slice(&bytes)
                .map_err(|_| AppError::InvalidInput(format!("{} is not a valid Mihon extension index", repo.index_url)))?;
            Ok(legacy_to_items(exts, base, label))
        }
        Some(b'{') => {
            let store: JsonStore = serde_json::from_slice(&bytes)
                .map_err(|_| AppError::InvalidInput(format!("{} is not a valid Mihon extension store", repo.index_url)))?;
            if let Some(list) = store.extension_list {
                return Ok(json_list_to_items(list.extensions, base, label));
            }
            if let Some(list_url) = store.extension_list_url {
                let list_bytes = fetch_raw(http, &resolve_resource_url(base, &list_url)).await?;
                if first_non_ws(&list_bytes) == Some(b'{') {
                    let list: JsonStoreList = serde_json::from_slice(&list_bytes)
                        .map_err(|e| AppError::InvalidInput(format!("invalid extension list JSON: {e}")))?;
                    return Ok(json_list_to_items(list.extensions, base, label));
                }
                let list = proto::decode_extension_list(&list_bytes)?;
                return Ok(proto_list_to_items(list.extensions, base, label));
            }
            Ok(Vec::new())
        }
        _ => {
            let store = proto::decode_store(&bytes)?;
            if let Some(list) = store.extension_list {
                return Ok(proto_list_to_items(list.extensions, base, label));
            }
            if let Some(list_url) = store.extension_list_url {
                let list_bytes = fetch_raw(http, &resolve_resource_url(base, &list_url)).await?;
                if first_non_ws(&list_bytes) == Some(b'{') {
                    let list: JsonStoreList = serde_json::from_slice(&list_bytes)
                        .map_err(|e| AppError::InvalidInput(format!("invalid extension list JSON: {e}")))?;
                    return Ok(json_list_to_items(list.extensions, base, label));
                }
                let list = proto::decode_extension_list(&list_bytes)?;
                return Ok(proto_list_to_items(list.extensions, base, label));
            }
            Ok(Vec::new())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_url_variants() {
        let want = "https://raw.githubusercontent.com/keiyoushi/extensions/repo";
        assert_eq!(base_of(&format!("{want}/index.pb")), want);
        assert_eq!(base_of(&format!("{want}/index.min.json")), want);
        assert_eq!(base_of(&format!("{want}/repo.json")), want);
        assert_eq!(base_of(&format!("{want}/")), want);
        assert!(normalize_url("ftp://x").is_err());
        assert_eq!(fallback_name(want), "Keiyoushi");
    }

    #[test]
    fn parses_index_entry() {
        let j = r#"[{"name":"Tachiyomi: Foo","pkg":"a.b","apk":"a.apk","lang":"en","code":3,"version":"1.4.3","nsfw":1,"sources":[{"name":"Foo","lang":"en","id":123,"baseUrl":"https://x"}]}]"#;
        let v: Vec<LegacyExtension> = serde_json::from_str(j).unwrap();
        assert_eq!(v[0].sources.as_ref().unwrap()[0].id.as_i64(), Some(123));
    }
}
