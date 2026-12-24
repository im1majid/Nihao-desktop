//! HTTP for novel plugins. They get a client of their own: it keeps cookies (including the ones
//! from the in-app WebView) and can't reach this computer or the local network.

use crate::engine_cookies::{belongs_to, EngineCookie};
use crate::error::{AppError, AppResult};
use reqwest::cookie::Jar;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, USER_AGENT};
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// What plugins look like to sites until the WebView has shared its own identity.
const DEFAULT_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const MAX_BODY: usize = 32 << 20;
const MAX_REDIRECTS: usize = 10;

pub struct Request {
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub follow: bool,
}

pub struct Response {
    /// Status, final address and headers as JSON, the way the plugin runtime expects them.
    pub meta: String,
    pub status: u16,
    pub body: Vec<u8>,
}

/// A site's cookies from the WebView, kept so its check needn't be passed again after a restart.
#[derive(Clone, Serialize, Deserialize)]
struct Shared {
    host: String,
    user_agent: String,
    cookies: Vec<EngineCookie>,
}

pub struct Net {
    follow: reqwest::Client,
    manual: reqwest::Client,
    jar: Arc<Jar>,
    shared: Mutex<Vec<Shared>>,
    file: PathBuf,
}

/// Addresses that belong to this computer or the local network.
fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_private() || v4.is_loopback() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast()
        }
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_private(IpAddr::V4(v4)),
            None => {
                let first = v6.segments()[0];
                v6.is_loopback() || v6.is_unspecified() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
            }
        },
    }
}

/// Debug builds can point plugins at a test server on this computer.
fn local_allowed() -> bool {
    cfg!(debug_assertions) && std::env::var_os("NIHAO_PLUGINS_ALLOW_LOCAL").is_some()
}

fn check_url(url: &Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("address not allowed: {url}"));
    }
    let private = match url.host() {
        Some(url::Host::Ipv4(ip)) => is_private(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => is_private(IpAddr::V6(ip)),
        Some(url::Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        None => true,
    };
    if private && !local_allowed() {
        return Err(format!("address not allowed: {url}"));
    }
    Ok(())
}

/// The system's DNS, without answers that point into the local network.
struct PublicDns;

impl reqwest::dns::Resolve for PublicDns {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            let allowed: Vec<SocketAddr> =
                found.into_iter().filter(|a| local_allowed() || !is_private(a.ip())).collect();
            if allowed.is_empty() {
                return Err(format!("no public address for {}", name.as_str()).into());
            }
            Ok(Box::new(allowed.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

fn client(jar: &Arc<Jar>, follow: bool) -> AppResult<reqwest::Client> {
    let redirects = if follow {
        reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > MAX_REDIRECTS {
                attempt.error("too many redirects")
            } else if let Err(e) = check_url(attempt.url()) {
                attempt.error(e)
            } else {
                attempt.follow()
            }
        })
    } else {
        reqwest::redirect::Policy::none()
    };
    Ok(reqwest::Client::builder()
        .cookie_provider(jar.clone())
        .dns_resolver(Arc::new(PublicDns))
        .redirect(redirects)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(45))
        .build()?)
}

/// The whole story of a failed request; reqwest's own message leaves out the reason.
fn explain(e: reqwest::Error) -> String {
    if e.is_timeout() {
        return "The site took too long to answer".into();
    }
    let mut out = e.to_string();
    let mut cause = std::error::Error::source(&e);
    while let Some(c) = cause {
        out = format!("{out}: {c}");
        cause = c.source();
    }
    out
}

impl Net {
    pub fn new(file: PathBuf) -> AppResult<Self> {
        let jar = Arc::new(Jar::default());
        let net = Self {
            follow: client(&jar, true)?,
            manual: client(&jar, false)?,
            jar,
            shared: Mutex::new(Vec::new()),
            file,
        };
        let saved: Vec<Shared> =
            std::fs::read(&net.file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        for s in &saved {
            net.add_to_jar(s);
        }
        *net.lock() = saved;
        Ok(net)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<Shared>> {
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn add_to_jar(&self, s: &Shared) {
        for c in &s.cookies {
            let domain = c.domain.trim_start_matches('.');
            let Ok(url) = Url::parse(&format!("https://{domain}/")) else { continue };
            let secure = if c.secure { "; Secure" } else { "" };
            self.jar.add_cookie_str(&format!("{}={}; Domain={domain}; Path={}{secure}", c.name, c.value, c.path), &url);
        }
    }

    /// Takes over the cookies and browser identity the WebView has for the site at `host`.
    pub fn share(&self, host: &str, user_agent: &str, cookies: &[EngineCookie]) {
        let entry = Shared { host: host.into(), user_agent: user_agent.into(), cookies: cookies.to_vec() };
        self.add_to_jar(&entry);
        let mut shared = self.lock();
        shared.retain(|s| s.host != host);
        shared.push(entry);
        if let Ok(json) = serde_json::to_vec(&*shared) {
            if let Err(e) = std::fs::write(&self.file, json) {
                eprintln!("[novels] could not save the site cookies: {e}");
            }
        }
    }

    pub fn user_agent(&self) -> String {
        self.lock().last().map(|s| s.user_agent.clone()).unwrap_or_else(|| DEFAULT_USER_AGENT.into())
    }

    /// A site ties its clearance cookie to the browser that earned it.
    fn user_agent_for(&self, host: &str) -> Option<String> {
        self.lock().iter().rev().find(|s| belongs_to(host, &s.host)).map(|s| s.user_agent.clone())
    }

    pub async fn send(&self, req: Request) -> Result<Response, String> {
        let url = Url::parse(&req.url).map_err(|_| format!("Invalid URL: {}", req.url))?;
        check_url(&url)?;
        let method = Method::from_bytes(req.method.as_bytes()).map_err(|e| e.to_string())?;
        let mut headers = HeaderMap::new();
        for (name, value) in &req.headers {
            // The client manages these itself.
            if matches!(name.as_str(), "accept-encoding" | "connection" | "content-length" | "host") {
                continue;
            }
            if let (Ok(n), Ok(v)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_str(value)) {
                headers.insert(n, v);
            }
        }
        if let Some(ua) = url.host_str().and_then(|h| self.user_agent_for(h)) {
            if let Ok(v) = HeaderValue::from_str(&ua) {
                headers.insert(USER_AGENT, v);
            }
        }
        let client = if req.follow { &self.follow } else { &self.manual };
        let mut builder = client.request(method, url.clone()).headers(headers);
        if let Some(body) = req.body {
            builder = builder.body(body);
        }
        let mut res = builder.send().await.map_err(explain)?;
        let status = res.status();
        let list: Vec<(&str, String)> = res
            .headers()
            .iter()
            .map(|(k, v)| (k.as_str(), String::from_utf8_lossy(v.as_bytes()).into_owned()))
            .collect();
        let meta = serde_json::json!({
            "status": status.as_u16(),
            "statusText": status.canonical_reason().unwrap_or(""),
            "url": res.url().as_str(),
            "redirected": *res.url() != url,
            "headers": list,
        })
        .to_string();
        let mut body = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(explain)? {
            if body.len() + chunk.len() > MAX_BODY {
                return Err("The site's answer is too large".into());
            }
            body.extend_from_slice(&chunk);
        }
        Ok(Response { meta, status: status.as_u16(), body })
    }

    /// Downloads an image with the headers the plugin wants for them.
    pub async fn image(&self, url: &str, headers: &[(String, String)]) -> AppResult<Vec<u8>> {
        let mut headers = headers.to_vec();
        if !headers.iter().any(|(k, _)| k == "user-agent") {
            headers.push(("user-agent".into(), self.user_agent()));
        }
        let req = Request { url: url.into(), method: "GET".into(), headers, body: None, follow: true };
        let res = self.send(req).await.map_err(AppError::Source)?;
        if !(200..300).contains(&res.status) {
            return Err(AppError::Source(format!("HTTP {}", res.status)));
        }
        Ok(res.body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn plugins_cannot_reach_the_local_network() {
        for url in [
            "http://127.0.0.1:4567/api",
            "http://localhost/",
            "http://192.168.1.1/",
            "http://10.0.0.2/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://2130706433/",
            "file:///C:/Windows/win.ini",
        ] {
            assert!(check_url(&Url::parse(url).unwrap()).is_err(), "{url}");
        }
        assert!(check_url(&Url::parse("https://rewayat.club/").unwrap()).is_ok());
        assert!(!is_private(IpAddr::V4(Ipv4Addr::new(104, 16, 1, 1))));
    }
}
