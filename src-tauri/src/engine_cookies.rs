//! Hands cookies from the in-app WebView to the engine, so extensions can use them.
//!
//! On Android, Mihon's WebView and its extensions share one cookie store. Here the site opens in
//! WebView2 while extensions run inside Suwayomi-Server, which has no API for adding cookies. It
//! does take cookies (and the matching user agent) from a FlareSolverr helper, so for the length
//! of one hand-over this module plays that helper on a random 127.0.0.1 port:
//!
//! 1. the engine's FlareSolverr address is pointed at us (the user's own values are put back after);
//! 2. the engine is made to request a page from us (a KOReader Sync login that always fails, which
//!    stores nothing), and we answer like a Cloudflare challenge;
//! 3. the engine asks its "FlareSolverr" to solve it, and we reply with the WebView's cookies.
//!
//! Every path carries a one-time token, so nothing else on the computer can read the cookies.

use crate::error::{AppError, AppResult};
use crate::sources::suwayomi::SuwayomiBridge;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::hash::{BuildHasher, Hasher};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const SETTINGS_TIMEOUT: Duration = Duration::from_secs(10);
/// Long enough for a real FlareSolverr solve that is already running: the engine does one at a time.
const HANDOVER_TIMEOUT: Duration = Duration::from_secs(75);
/// Cookies the site only meant for one browser session are kept this long, so the user doesn't
/// have to open the WebView again after every restart.
const SESSION_COOKIE_SECS: i64 = 30 * 86_400;
const CLEARANCE: &str = "cf_clearance";

/// One cookie, in the form FlareSolverr reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineCookie {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub path: String,
    /// Unix time in seconds; `None` for a session cookie.
    pub expires: Option<i64>,
    pub http_only: bool,
    pub secure: bool,
}

/// Whether a cookie for `domain` belongs to the website at `host` (its subdomains included).
pub fn belongs_to(domain: &str, host: &str) -> bool {
    let domain = domain.trim_start_matches('.').to_ascii_lowercase();
    let host = host.to_ascii_lowercase();
    let site = host.strip_prefix("www.").unwrap_or(&host);
    !domain.is_empty()
        && (domain == site
            || domain.ends_with(&format!(".{site}"))
            || (domain.contains('.') && site.ends_with(&format!(".{domain}"))))
}

fn is_local(base: &str) -> bool {
    base.parse::<tauri::Url>()
        .ok()
        .and_then(|u| u.host_str().map(|h| matches!(h, "127.0.0.1" | "localhost" | "[::1]")))
        .unwrap_or(false)
}

fn one_time_token() -> String {
    // RandomState is seeded from the OS's random source.
    (0..2)
        .map(|_| format!("{:016x}", std::collections::hash_map::RandomState::new().build_hasher().finish()))
        .collect()
}

fn solver_reply(cookies: &[EngineCookie], user_agent: &str, url: &str) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let mut list: Vec<Value> = cookies
        .iter()
        .map(|c| {
            json!({
                "name": c.name.trim(),
                "value": c.value.trim(),
                // The leading dot makes the cookie valid for subdomains too.
                "domain": format!(".{}", c.domain.trim_start_matches('.')),
                "path": if c.path.starts_with('/') { c.path.as_str() } else { "/" },
                "expires": c.expires.unwrap_or(now + SESSION_COOKIE_SECS),
                "httpOnly": c.http_only,
                "secure": c.secure,
            })
        })
        .collect();
    // The engine drops the whole reply unless it holds a Cloudflare cookie. Sites without
    // Cloudflare have none, so add one that has expired and belongs to no website.
    if !cookies.iter().any(|c| c.name == CLEARANCE) {
        list.push(json!({ "name": CLEARANCE, "value": "0", "domain": "nihao.invalid", "path": "/", "expires": 1 }));
    }
    json!({
        "status": "ok",
        "message": "Challenge solved!",
        "startTimestamp": 0,
        "endTimestamp": 0,
        "version": "3.0.0",
        "solution": { "url": url, "status": 200, "cookies": list, "userAgent": user_agent },
    })
    .to_string()
}

/// Reads one HTTP request (headers and body) and returns its path.
async fn read_request(stream: &mut TcpStream) -> Option<String> {
    const MAX: usize = 1 << 20;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let head_end = loop {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 || buf.len() + n > MAX {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let length: usize = head
        .lines()
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.trim().parse().ok())
        .unwrap_or(0);
    let mut left = length.min(MAX).saturating_sub(buf.len() - head_end);
    while left > 0 {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            break;
        }
        left = left.saturating_sub(n);
    }
    head.split_whitespace().nth(1).map(String::from)
}

/// Answers the engine during one hand-over. `delivered` turns true once the cookies were sent.
async fn answer(mut stream: TcpStream, token: Arc<String>, reply: Arc<String>, delivered: Arc<AtomicBool>) {
    let Ok(Some(path)) = tokio::time::timeout(Duration::from_secs(10), read_request(&mut stream)).await else {
        return;
    };
    let solve = path == format!("/{token}/v1");
    let (status, extra, body) = if solve {
        ("200 OK", "Content-Type: application/json\r\n", reply.as_str())
    } else if path.starts_with(&format!("/{token}/")) && !delivered.load(Ordering::SeqCst) {
        ("403 Forbidden", "Server: cloudflare\r\n", "")
    } else {
        ("404 Not Found", "", "")
    };
    let response = format!(
        "HTTP/1.1 {status}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    if stream.write_all(response.as_bytes()).await.is_ok() && solve {
        delivered.store(true, Ordering::SeqCst);
    }
    let _ = stream.shutdown().await;
}

async fn set_solver(engine: &SuwayomiBridge, enabled: bool, url: &str) -> AppResult<()> {
    let q = "mutation($on: Boolean!, $url: String!) { setSettings(input: { settings: { flareSolverrEnabled: $on, flareSolverrUrl: $url } }) { settings { flareSolverrEnabled } } }";
    engine.graphql(q, json!({ "on": enabled, "url": url }), SETTINGS_TIMEOUT).await.map(|_| ())
}

/// Adds `cookies` to the engine's cookie store and makes extensions use `user_agent` (Cloudflare
/// ties its cookie to the browser that earned it). Callers must run one hand-over at a time.
pub async fn hand_over(engine: &SuwayomiBridge, cookies: &[EngineCookie], user_agent: &str) -> AppResult<()> {
    if cookies.is_empty() {
        return Ok(());
    }
    if !is_local(engine.base()) {
        return Err(AppError::Source("cookies can only be shared with an engine on this computer".into()));
    }

    let q = "query { settings { flareSolverrEnabled flareSolverrUrl } }";
    let before = engine.graphql(q, json!({}), SETTINGS_TIMEOUT).await?;
    let was_on = before["settings"]["flareSolverrEnabled"].as_bool().unwrap_or(false);
    let was_url = before["settings"]["flareSolverrUrl"].as_str().unwrap_or("http://localhost:8191").to_string();

    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let token = Arc::new(one_time_token());
    let base = format!("http://127.0.0.1:{}/{token}", listener.local_addr()?.port());
    let reply = Arc::new(solver_reply(cookies, user_agent, &base));
    let delivered = Arc::new(AtomicBool::new(false));
    let server = tauri::async_runtime::spawn({
        let delivered = delivered.clone();
        async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(answer(stream, token.clone(), reply.clone(), delivered.clone()));
            }
        }
    });

    let result = async {
        set_solver(engine, true, &base).await?;
        let q = "mutation($url: String!) { connectKoSyncAccount(input: { serverAddress: $url, username: \"nihao\", password: \"nihao\" }) { message } }";
        engine.graphql(q, json!({ "url": base }), HANDOVER_TIMEOUT).await.map(|_| ())
    }
    .await;

    // Always put the user's own settings back, whatever happened above.
    let mut restored = set_solver(engine, was_on, &was_url).await;
    for _ in 0..2 {
        if restored.is_ok() {
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
        restored = set_solver(engine, was_on, &was_url).await;
    }
    server.abort();
    result?;
    restored?;
    if delivered.load(Ordering::SeqCst) {
        Ok(())
    } else {
        Err(AppError::Source("the engine didn't take the cookies".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_sites_cookies() {
        assert!(belongs_to(".webnovel.com", "www.webnovel.com"));
        assert!(belongs_to("www.webnovel.com", "www.webnovel.com"));
        assert!(belongs_to("api.webnovel.com", "www.webnovel.com"));
        assert!(belongs_to("example.com", "read.example.com"));
        assert!(!belongs_to("google.com", "www.webnovel.com"));
        assert!(!belongs_to("notwebnovel.com", "www.webnovel.com"));
        assert!(!belongs_to("com", "www.webnovel.com"));
        assert!(!belongs_to("", "www.webnovel.com"));
    }

    #[test]
    fn only_a_local_engine_gets_cookies() {
        assert!(is_local("http://127.0.0.1:4567"));
        assert!(is_local("http://localhost:4567"));
        assert!(!is_local("http://192.168.1.5:4567"));
    }

    /// Needs Suwayomi-Server on 127.0.0.1:4567: `cargo test -- --ignored hands_cookies`.
    #[tokio::test]
    #[ignore]
    async fn hands_cookies_to_a_running_engine() {
        let engine = SuwayomiBridge::new(reqwest::Client::new(), "http://127.0.0.1:4567".into());
        let q = "query { settings { flareSolverrEnabled flareSolverrUrl } }";
        let before = engine.graphql(q, json!({}), SETTINGS_TIMEOUT).await.unwrap();
        let cookie = EngineCookie {
            name: "_csrfToken".into(),
            value: "abc123".into(),
            domain: "webnovel.com".into(),
            path: "/".into(),
            expires: None,
            http_only: false,
            secure: false,
        };
        hand_over(&engine, &[cookie], "Mozilla/5.0 NihaoTest").await.unwrap();
        assert_eq!(before, engine.graphql(q, json!({}), SETTINGS_TIMEOUT).await.unwrap());
    }
}
