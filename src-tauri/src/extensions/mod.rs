//! Mihon extension store support: parses the standard `index.min.json` / `repo.json`
//! format used by Keiyoushi and other community repositories.

use crate::error::{AppError, AppResult};
use crate::models::{ExtensionItem, ExtensionRepo, ExtensionSourceEntry};
use serde::Deserialize;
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
    meta: RepoMeta,
}

/// Strips `/index.min.json`, `/repo.json` and trailing slashes.
fn base_of(input: &str) -> AppResult<String> {
    let u = input.trim();
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.contains(char::is_whitespace) {
        return Err(AppError::InvalidInput("store URL must be an http(s) link to an index.min.json".into()));
    }
    let u = u.split(['?', '#']).next().unwrap_or(u).trim_end_matches('/');
    let u = u.strip_suffix("/index.min.json").or_else(|| u.strip_suffix("/repo.json")).unwrap_or(u);
    Ok(u.trim_end_matches('/').to_string())
}

fn fallback_name(base: &str) -> String {
    let rest = base.split("://").nth(1).unwrap_or(base);
    let mut seg = rest.split('/');
    let host = seg.next().unwrap_or("Store");
    let name = if host == "raw.githubusercontent.com" { seg.next().unwrap_or(host) } else { host };
    let mut c = name.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_else(|| "Store".into())
}

async fn fetch_index(http: &reqwest::Client, base: &str) -> AppResult<Vec<LegacyExtension>> {
    let url = format!("{base}/index.min.json");
    let bytes = http.get(&url).timeout(TIMEOUT).send().await?.error_for_status()?.bytes().await?;
    serde_json::from_slice(&bytes)
        .map_err(|_| AppError::InvalidInput(format!("{url} is not a valid Mihon extension index")))
}

/// Fetches and validates a store before it is saved.
pub async fn fetch_and_validate_repo(http: &reqwest::Client, input_url: &str) -> AppResult<ExtensionRepo> {
    let base = base_of(input_url)?;
    let index = fetch_index(http, &base).await?;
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
    Ok(ExtensionRepo {
        id: 0,
        index_url: format!("{base}/index.min.json"),
        base_url: base,
        name,
        short_name,
        website,
        discord: None,
        signing_key,
        added_at: 0,
    })
}

pub async fn fetch_repo_extensions(http: &reqwest::Client, repo: &ExtensionRepo) -> AppResult<Vec<ExtensionItem>> {
    let base = &repo.base_url;
    let label = repo.short_name.clone().unwrap_or_else(|| repo.name.clone());
    Ok(fetch_index(http, base)
        .await?
        .into_iter()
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
                repo_name: label.clone(),
                installed: false,
                has_update: false,
                sources,
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_url_variants() {
        let want = "https://raw.githubusercontent.com/keiyoushi/extensions/repo";
        assert_eq!(base_of(&format!("{want}/index.min.json")).unwrap(), want);
        assert_eq!(base_of(&format!("{want}/repo.json")).unwrap(), want);
        assert_eq!(base_of(&format!("{want}/")).unwrap(), want);
        assert!(base_of("ftp://x").is_err());
        assert_eq!(fallback_name(want), "Keiyoushi");
    }

    #[test]
    fn parses_index_entry() {
        let j = r#"[{"name":"Tachiyomi: Foo","pkg":"a.b","apk":"a.apk","lang":"en","code":3,"version":"1.4.3","nsfw":1,"sources":[{"name":"Foo","lang":"en","id":123,"baseUrl":"https://x"}]}]"#;
        let v: Vec<LegacyExtension> = serde_json::from_str(j).unwrap();
        assert_eq!(v[0].sources.as_ref().unwrap()[0].id.as_i64(), Some(123));
    }
}

