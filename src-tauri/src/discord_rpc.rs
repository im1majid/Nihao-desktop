//! Discord Rich Presence: shows what is being read on the user's Discord profile.
//!
//! A small native client for Discord's local IPC (a named pipe on Windows, a Unix socket
//! elsewhere), so every newer activity field (type, image links, buttons) is under our control.
//!
//! It is fully optional and never in the way: nothing connects until the setting is on, all I/O
//! happens on one background thread, every failure (Discord not installed, not running, closed
//! mid-session) is silent, and a missing Discord is retried every few seconds so starting Discord
//! after Nihao just works.
//!
//! Each app window (the main window and the pop-out reader) reports its own state; the most
//! recent reader wins, and a window that closes takes its presence with it.

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

// ============================================================================================
//  PASTE YOUR DISCORD APPLICATION ID HERE
//  (Discord Developer Portal -> your "Nihao" application -> General Information ->
//  Application ID). While it is empty, Rich Presence stays off and nothing ever connects.
// ============================================================================================
pub const DISCORD_CLIENT_ID: &str = "1580170408253071382";

/// The app logo, served from GitHub so it shows without uploading any Art Asset to the portal.
const LOGO_ASSET: &str = "https://raw.githubusercontent.com/im1majid/Nihao-desktop/main/src-tauri/icons/128x128@2x.png";
const APP_NAME: &str = "Nihao";
const GITHUB_URL: &str = "https://github.com/im1majid/Nihao-desktop";
const BUTTON_LABEL: &str = "Download it for yourself";

/// Discord activity types: 0 Playing, 2 Listening, 3 Watching, 5 Competing ("Reading" doesn't exist).
const ACTIVITY_WATCHING: u8 = 3;

/// Wait between connection attempts while Discord isn't running.
const RECONNECT_EVERY: Duration = Duration::from_secs(15);
/// Smallest gap between two activity updates (Discord allows about 5 per 20 seconds).
const MIN_GAP: Duration = Duration::from_millis(1200);
/// Page-only changes are batched into one update at most this often.
const PAGE_GAP: Duration = Duration::from_secs(10);
/// How long closing the app waits for the presence to be cleared.
const SHUTDOWN_WAIT: Duration = Duration::from_millis(400);

/// What a reader window reports (`update_discord_presence`).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscordPresencePayload {
    pub manga_title: String,
    pub chapter_number: f64,
    #[serde(default)]
    pub chapter_title: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    /// The app's manga id, used to find a public cover (tracker links) when `cover_url` is local.
    #[serde(default)]
    pub manga_id: Option<i64>,
    /// 1-based page being read.
    #[serde(default)]
    pub page: u32,
    #[serde(default)]
    pub total_pages: u32,
    pub is_reading: bool,
}

struct WindowPresence {
    payload: DiscordPresencePayload,
    /// Unix milliseconds the chapter was opened (Discord's elapsed timer).
    started: u64,
    /// Order of the last chapter change, so the most recent reader wins.
    seq: u64,
}

#[derive(Default)]
struct Shared {
    enabled: bool,
    show_idle: bool,
    windows: HashMap<String, WindowPresence>,
    idle_since: u64,
    seq: u64,
    /// Something changed that should show right away (chapter, window, setting).
    urgent: bool,
    /// Only the page changed: sent with the next batch.
    dirty: bool,
    shutdown: bool,
    worker_running: bool,
    /// Set by the worker once it has cleared and closed after `shutdown`.
    finished: bool,
    /// Public cover per manga title: Some(url) found, None looked up without a match.
    covers: HashMap<String, Option<String>>,
}

/// Tauri managed state: `Arc<DiscordRpc>`.
#[derive(Default)]
pub struct DiscordRpc {
    inner: Arc<(Mutex<Shared>, Condvar)>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn client_id() -> &'static str {
    if cfg!(test) {
        "1234567890"
    } else {
        DISCORD_CLIENT_ID.trim()
    }
}

fn client_id_set() -> bool {
    let id = client_id();
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())
}

impl DiscordRpc {
    pub fn new() -> Self {
        Self::default()
    }

    fn with<R>(&self, f: impl FnOnce(&mut Shared) -> R) -> R {
        let (lock, cvar) = &*self.inner;
        let mut s = lock.lock().unwrap_or_else(|e| e.into_inner());
        let r = f(&mut s);
        cvar.notify_all();
        r
    }

    /// Turns Rich Presence on or off. The worker thread starts on the first enable (lazy).
    pub fn set_enabled(&self, enabled: bool, show_idle: bool) {
        let spawn = self.with(|s| {
            if s.enabled != enabled || s.show_idle != show_idle {
                s.urgent = true;
            }
            if !s.enabled && enabled {
                s.idle_since = now_ms();
            }
            s.enabled = enabled;
            s.show_idle = show_idle;
            let spawn = enabled && !s.worker_running && !s.shutdown && client_id_set();
            if spawn {
                s.worker_running = true;
            }
            spawn
        });
        if spawn {
            let inner = self.inner.clone();
            let ok = std::thread::Builder::new()
                .name("discord-rpc".into())
                .spawn(move || worker(inner))
                .is_ok();
            if !ok {
                self.with(|s| s.worker_running = false);
            }
        }
    }

    /// A window's reader state. Opening another chapter restarts the elapsed timer.
    pub fn update(&self, window: &str, payload: DiscordPresencePayload) {
        self.with(|s| {
            let now = now_ms();
            let seq = s.seq + 1;
            match s.windows.get_mut(window) {
                Some(w) if w.payload == payload => {}
                Some(w)
                    if w.payload.manga_title == payload.manga_title
                        && w.payload.chapter_number == payload.chapter_number
                        && w.payload.chapter_title == payload.chapter_title
                        && w.payload.is_reading == payload.is_reading
                        && w.payload.cover_url == payload.cover_url =>
                {
                    w.payload = payload;
                    s.dirty = true;
                }
                _ => {
                    s.windows.insert(window.to_string(), WindowPresence { payload, started: now, seq });
                    s.seq = seq;
                    s.urgent = true;
                }
            }
        });
    }

    /// Whether a public cover still has to be looked up for this title (marks it as started).
    fn needs_cover(&self, title: &str) -> bool {
        self.with(|s| {
            if s.covers.contains_key(title) {
                return false;
            }
            s.covers.insert(title.to_string(), None);
            true
        })
    }

    /// A looked-up cover arrived: show it if that manga is still on screen.
    fn set_cover(&self, title: &str, url: Option<String>) {
        self.with(|s| {
            let shown = url.is_some() && s.windows.values().any(|w| w.payload.manga_title == title);
            s.covers.insert(title.to_string(), url);
            if shown {
                s.urgent = true;
            }
        });
    }

    /// Clears what `window` reported (reader closed, or the window itself was closed).
    pub fn clear(&self, window: &str) {
        self.with(|s| {
            if s.windows.remove(window).is_some() {
                s.idle_since = now_ms();
                s.urgent = true;
            }
        });
    }

    /// On app exit: clear the activity and close the pipe, waiting at most a moment.
    pub fn shutdown(&self) {
        let (lock, cvar) = &*self.inner;
        let mut s = lock.lock().unwrap_or_else(|e| e.into_inner());
        if s.shutdown {
            return;
        }
        s.shutdown = true;
        cvar.notify_all();
        if !s.worker_running {
            return;
        }
        let deadline = Instant::now() + SHUTDOWN_WAIT;
        while !s.finished {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            s = cvar.wait_timeout(s, left).map(|(g, _)| g).unwrap_or_else(|e| e.into_inner().0);
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Activity layout
// ---------------------------------------------------------------------------------------------

fn fmt_number(n: f64) -> String {
    if n < 0.0 || !n.is_finite() {
        return String::new();
    }
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        let s = format!("{n:.2}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/// Discord wants 2..=128 characters in text fields.
fn fit(s: &str) -> String {
    let s = s.trim();
    let mut out: String = if s.chars().count() > 128 {
        s.chars().take(127).collect::<String>() + "…"
    } else {
        s.to_string()
    };
    while out.chars().count() < 2 {
        out.push(' ');
    }
    out
}

/// True when the chapter name only restates the number ("Chapter 185", "Ch. 185", "185").
fn repeats_number(title: &str, number: &str) -> bool {
    let t = title.to_lowercase();
    let mut rest = t.trim();
    for prefix in ["chapter", "chap.", "chap", "ch.", "ch", "episode", "ep.", "ep", "#"] {
        if let Some(r) = rest.strip_prefix(prefix) {
            rest = r.trim_start();
            break;
        }
    }
    let rest = rest.trim_end_matches(|c: char| c == ':' || c == '.' || c == '-' || c.is_whitespace());
    rest.is_empty() || (!number.is_empty() && rest == number)
}

/// Strips a leading "Chapter 185 -" / "Ch. 185:" so the title isn't shown twice.
fn strip_number_prefix(title: &str, number: &str) -> String {
    if number.is_empty() {
        return title.trim().to_string();
    }
    let lower = title.to_lowercase();
    for prefix in ["chapter ", "chapter", "chap. ", "chap ", "ch. ", "ch.", "ch ", "episode ", "ep. ", "ep "] {
        let with_num = format!("{prefix}{number}");
        if lower.trim_start().starts_with(&with_num) {
            let skip = title.len() - title.trim_start().len() + with_num.len();
            if let Some(rest) = title.get(skip..) {
                let rest = rest.trim_start_matches(|c: char| {
                    c.is_whitespace() || matches!(c, ':' | '-' | '–' | '—' | '.' | '|')
                });
                // "Chapter 18" must not match "Chapter 185".
                if rest.len() < title.len() - skip || !rest.starts_with(|c: char| c.is_ascii_digit()) {
                    return rest.trim().to_string();
                }
            }
        }
    }
    title.trim().to_string()
}

/// Line 2: `Ch. 185 — The Beginning`, or `Chapter 185` when the name is only the number.
pub fn chapter_line(number: f64, title: Option<&str>) -> String {
    let num = fmt_number(number);
    let title = title.map(str::trim).filter(|t| !t.is_empty());
    match title {
        Some(t) if !repeats_number(t, &num) => {
            let clean = strip_number_prefix(t, &num);
            if num.is_empty() {
                clean
            } else if clean.is_empty() || repeats_number(&clean, &num) {
                format!("Chapter {num}")
            } else {
                format!("Ch. {num} — {clean}")
            }
        }
        Some(t) if num.is_empty() => t.to_string(),
        _ if num.is_empty() => "Reading".to_string(),
        _ => format!("Chapter {num}"),
    }
}

/// Only a public https image can be shown by Discord (not the local Suwayomi server).
fn public_image(url: Option<&str>) -> Option<String> {
    let url = url?.trim();
    let rest = url.strip_prefix("https://")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("").to_lowercase();
    let host = host.rsplit('@').next().unwrap_or("");
    let host = host.split(':').next().unwrap_or("");
    let private = host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with('[');
    (!private && url.len() <= 256).then(|| url.to_string())
}

fn buttons() -> Value {
    json!([{ "label": BUTTON_LABEL, "url": GITHUB_URL }])
}

fn reading_activity(p: &DiscordPresencePayload, started: u64, found: Option<&str>) -> Value {
    let title = fit(&p.manga_title);
    let large = public_image(p.cover_url.as_deref())
        .or_else(|| found.map(str::to_string))
        .unwrap_or_else(|| LOGO_ASSET.to_string());
    let mut activity = json!({
        "type": ACTIVITY_WATCHING,
        "details": title,
        "state": fit(&chapter_line(p.chapter_number, p.chapter_title.as_deref())),
        "timestamps": { "start": started },
        "assets": {
            "large_image": large,
            "large_text": title,
            "large_url": GITHUB_URL,
            "small_image": LOGO_ASSET,
            "small_text": APP_NAME,
            "small_url": GITHUB_URL,
        },
        "buttons": buttons(),
        "instance": false,
    });
    if p.total_pages > 0 && p.page > 0 {
        activity["party"] = json!({ "id": "nihao-reader", "size": [p.page.min(p.total_pages), p.total_pages] });
    }
    activity
}

fn idle_activity(since: u64) -> Value {
    json!({
        "type": ACTIVITY_WATCHING,
        "details": "Browsing Library",
        "timestamps": { "start": since },
        "assets": {
            "large_image": LOGO_ASSET,
            "large_text": APP_NAME,
            "large_url": GITHUB_URL,
        },
        "buttons": buttons(),
        "instance": false,
    })
}

/// What Discord should show now, or None to clear it.
fn desired(s: &Shared) -> Option<Value> {
    if !s.enabled {
        return None;
    }
    let reading = s
        .windows
        .values()
        .filter(|w| w.payload.is_reading && !w.payload.manga_title.trim().is_empty())
        .max_by_key(|w| w.seq);
    match reading {
        Some(w) => {
            let found = s.covers.get(&w.payload.manga_title).and_then(|c| c.as_deref());
            Some(reading_activity(&w.payload, w.started, found))
        }
        None if s.show_idle => Some(idle_activity(s.idle_since)),
        None => None,
    }
}

/// Older Discord clients may reject the newer link fields: drop them and retry.
fn legacy(mut activity: Value) -> Value {
    if let Some(assets) = activity.get_mut("assets").and_then(Value::as_object_mut) {
        assets.remove("large_url");
        assets.remove("small_url");
    }
    activity
}

// ---------------------------------------------------------------------------------------------
// IPC transport
// ---------------------------------------------------------------------------------------------

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;
const OP_PING: u32 = 3;
const OP_PONG: u32 = 4;

trait Pipe: Read + Write + Send {}
impl<T: Read + Write + Send> Pipe for T {}

struct Conn {
    pipe: Box<dyn Pipe>,
    nonce: u64,
    /// The client rejected the newer fields once: keep sending the plain layout.
    legacy: bool,
}

#[cfg(windows)]
fn open_pipe(i: u8) -> Option<Box<dyn Pipe>> {
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(format!(r"\\?\pipe\discord-ipc-{i}"))
        .ok()
        .map(|f| Box::new(f) as Box<dyn Pipe>)
}

#[cfg(unix)]
fn open_pipe(i: u8) -> Option<Box<dyn Pipe>> {
    use std::os::unix::net::UnixStream;
    let mut dirs: Vec<std::path::PathBuf> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
        .iter()
        .filter_map(|k| std::env::var_os(k).map(Into::into))
        .collect();
    dirs.push("/tmp".into());
    let extra: Vec<std::path::PathBuf> = dirs
        .iter()
        .flat_map(|d| ["app/com.discordapp.Discord", "snap.discord"].map(|s| d.join(s)))
        .collect();
    dirs.extend(extra);
    dirs.into_iter().find_map(|d| {
        let s = UnixStream::connect(d.join(format!("discord-ipc-{i}"))).ok()?;
        let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
        let _ = s.set_write_timeout(Some(Duration::from_secs(5)));
        Some(Box::new(s) as Box<dyn Pipe>)
    })
}

#[cfg(not(any(windows, unix)))]
fn open_pipe(_: u8) -> Option<Box<dyn Pipe>> {
    None
}

fn write_frame(pipe: &mut dyn Pipe, op: u32, body: &Value) -> std::io::Result<()> {
    let data = serde_json::to_vec(body)?;
    let mut buf = Vec::with_capacity(8 + data.len());
    buf.extend_from_slice(&op.to_le_bytes());
    buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
    buf.extend_from_slice(&data);
    pipe.write_all(&buf)?;
    pipe.flush()
}

fn read_frame(pipe: &mut dyn Pipe) -> std::io::Result<(u32, Value)> {
    let mut head = [0u8; 8];
    pipe.read_exact(&mut head)?;
    let op = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    if len > 1 << 20 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut data = vec![0u8; len];
    pipe.read_exact(&mut data)?;
    Ok((op, serde_json::from_slice(&data).unwrap_or(Value::Null)))
}

fn broken(msg: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::ConnectionAborted, msg.to_string())
}

impl Conn {
    /// Finds Discord's pipe and completes the handshake (READY).
    fn connect() -> Option<Conn> {
        for i in 0..10 {
            let Some(mut pipe) = open_pipe(i) else { continue };
            let hello = json!({ "v": 1, "client_id": client_id() });
            if write_frame(pipe.as_mut(), OP_HANDSHAKE, &hello).is_err() {
                continue;
            }
            match read_frame(pipe.as_mut()) {
                Ok((OP_FRAME, v)) if v["evt"] == "READY" => {
                    return Some(Conn { pipe, nonce: 0, legacy: false });
                }
                _ => continue,
            }
        }
        None
    }

    /// Sends a command and waits for its answer. Err = the connection is gone.
    fn command(&mut self, args: Value) -> std::io::Result<Value> {
        self.nonce += 1;
        let nonce = format!("nihao-{}", self.nonce);
        let body = json!({ "cmd": "SET_ACTIVITY", "args": args, "nonce": nonce });
        write_frame(self.pipe.as_mut(), OP_FRAME, &body)?;
        loop {
            let (op, v) = read_frame(self.pipe.as_mut())?;
            match op {
                OP_PING => write_frame(self.pipe.as_mut(), OP_PONG, &v)?,
                OP_CLOSE => return Err(broken("closed by Discord")),
                OP_FRAME if v["nonce"] == nonce.as_str() => return Ok(v),
                _ => {}
            }
        }
    }

    fn set_activity(&mut self, activity: Option<Value>) -> std::io::Result<()> {
        let pid = std::process::id();
        let send = |a: &Option<Value>, legacy_mode: bool| match a {
            Some(a) if legacy_mode => json!({ "pid": pid, "activity": legacy(a.clone()) }),
            Some(a) => json!({ "pid": pid, "activity": a }),
            None => json!({ "pid": pid }),
        };
        let reply = self.command(send(&activity, self.legacy))?;
        if reply["evt"] == "ERROR" && activity.is_some() && !self.legacy {
            self.legacy = true;
            self.command(send(&activity, true))?;
        }
        Ok(())
    }

    fn close(mut self) {
        let _ = write_frame(self.pipe.as_mut(), OP_CLOSE, &json!({}));
    }
}

// ---------------------------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------------------------

fn worker(inner: Arc<(Mutex<Shared>, Condvar)>) {
    let (lock, cvar) = &*inner;
    let mut conn: Option<Conn> = None;
    let mut last_sent: Option<Instant> = None;
    let mut last_value: Option<Value> = None;
    let mut retry_at: Option<Instant> = None;

    loop {
        // Decide what to do while holding the lock; do the I/O without it.
        let (want, shutdown) = {
            let mut s = lock.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if s.shutdown {
                    break;
                }
                let now = Instant::now();
                let since = last_sent.map(|t| now.duration_since(t)).unwrap_or(Duration::MAX);
                let mut wait: Option<Duration> = None;
                if s.urgent {
                    if since >= MIN_GAP {
                        break;
                    }
                    wait = Some(MIN_GAP - since);
                } else if s.dirty {
                    if since >= PAGE_GAP {
                        break;
                    }
                    wait = Some(PAGE_GAP - since);
                }
                // Discord wasn't there: try again later if there is something to show.
                if let Some(at) = retry_at {
                    if at <= now {
                        retry_at = None;
                        s.urgent = true;
                        break;
                    }
                    let left = at - now;
                    wait = Some(wait.map_or(left, |w| w.min(left)));
                }
                s = match wait {
                    Some(w) => cvar.wait_timeout(s, w).map(|(g, _)| g).unwrap_or_else(|e| e.into_inner().0),
                    None => cvar.wait(s).unwrap_or_else(|e| e.into_inner()),
                };
            }
            s.urgent = false;
            s.dirty = false;
            (if s.shutdown { None } else { desired(&s) }, s.shutdown)
        };

        if shutdown {
            if let Some(mut c) = conn.take() {
                let _ = c.set_activity(None);
                c.close();
            }
            let mut s = lock.lock().unwrap_or_else(|e| e.into_inner());
            s.finished = true;
            s.worker_running = false;
            cvar.notify_all();
            return;
        }

        match want {
            None => {
                // Nothing to show: clear and disconnect (reconnects lazily when needed again).
                retry_at = None;
                last_value = None;
                if let Some(mut c) = conn.take() {
                    let _ = c.set_activity(None);
                    c.close();
                    last_sent = Some(Instant::now());
                }
            }
            Some(activity) => {
                if conn.is_some() && last_value.as_ref() == Some(&activity) {
                    continue;
                }
                if conn.is_none() {
                    conn = Conn::connect();
                }
                let Some(c) = conn.as_mut() else {
                    retry_at = Some(Instant::now() + RECONNECT_EVERY);
                    continue;
                };
                last_sent = Some(Instant::now());
                if c.set_activity(Some(activity.clone())).is_ok() {
                    last_value = Some(activity);
                    retry_at = None;
                } else {
                    // Discord went away: reconnect later.
                    conn = None;
                    last_value = None;
                    retry_at = Some(Instant::now() + RECONNECT_EVERY);
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------------------------

/// Settings -> Discord Rich Presence (already off while Incognito is on; the UI handles that).
#[tauri::command]
pub fn set_discord_rpc_enabled(rpc: tauri::State<'_, Arc<DiscordRpc>>, enabled: bool, show_idle: Option<bool>) {
    rpc.set_enabled(enabled, show_idle.unwrap_or(false));
}

/// The calling window's reader state (chapter opened, continuous reading moved on, page turned).
#[tauri::command]
pub fn update_discord_presence(
    window: tauri::Window,
    rpc: tauri::State<'_, Arc<DiscordRpc>>,
    payload: DiscordPresencePayload,
) {
    if !payload.is_reading {
        rpc.clear(window.label());
        return;
    }
    // Suwayomi only serves covers from the local server, which Discord can't load: find the
    // manga's public cover once in the background (the logo shows meanwhile).
    let title = payload.manga_title.trim().to_string();
    if public_image(payload.cover_url.as_deref()).is_none() && !title.is_empty() && rpc.needs_cover(&title) {
        let app = window.app_handle().clone();
        let rpc = rpc.inner().clone();
        let manga_id = payload.manga_id;
        tauri::async_runtime::spawn(async move {
            let Some(state) = app.try_state::<crate::AppState>() else { return };
            let url = cover::find(&state, manga_id, &title).await;
            rpc.set_cover(&title, url);
        });
    }
    rpc.update(window.label(), payload);
}

/// The calling window left the reader.
#[tauri::command]
pub fn clear_discord_presence(window: tauri::Window, rpc: tauri::State<'_, Arc<DiscordRpc>>) {
    rpc.clear(window.label());
}

/// Finds a public https cover for a manga: its AniList / MyAnimeList tracker link first (exact),
/// then a title search on AniList, then MangaDex. Only runs while Rich Presence is on; any
/// failure just leaves the logo.
mod cover {
    use super::public_image;
    use crate::AppState;
    use serde_json::{json, Value};
    use std::time::Duration;

    const TIMEOUT: Duration = Duration::from_secs(8);
    const ANILIST: &str = "https://graphql.anilist.co";
    const ANILIST_QUERY: &str = "query($id:Int,$mal:Int,$s:String){Media(id:$id,idMal:$mal,search:$s,type:MANGA){\
        title{romaji english native} synonyms coverImage{extraLarge large}}}";

    pub async fn find(state: &AppState, manga_id: Option<i64>, title: &str) -> Option<String> {
        if let Some(id) = manga_id {
            for (anilist, mal) in tracker_ids(state, id).await {
                if let Some((url, _)) = anilist_media(state, json!({ "id": anilist, "mal": mal })).await {
                    return Some(url);
                }
            }
        }
        if let Some((url, names)) = anilist_media(state, json!({ "s": title })).await {
            if names.iter().any(|n| same_title(n, title)) {
                return Some(url);
            }
        }
        mangadex(state, title).await
    }

    /// (AniList id, MAL id) from this manga's tracker links in Suwayomi.
    async fn tracker_ids(state: &AppState, manga_id: i64) -> Vec<(Option<i64>, Option<i64>)> {
        let Ok(Some(sid)) = crate::commands::tracking::suwayomi_id_of(state, manga_id) else { return Vec::new() };
        let bridge = state.sources.suwayomi_bridge();
        let Ok(Ok(records)) = tokio::time::timeout(TIMEOUT, bridge.track_records(sid)).await else { return Vec::new() };
        records
            .iter()
            .filter_map(|r| {
                let url = r.remote_url.to_lowercase();
                let id_after = |key: &str| -> Option<i64> {
                    let rest = &url[url.find(key)? + key.len()..];
                    rest.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
                };
                if let Some(id) = id_after("anilist.co/manga/") {
                    Some((Some(id), None))
                } else {
                    id_after("myanimelist.net/manga/").map(|id| (None, Some(id)))
                }
            })
            .collect()
    }

    async fn get_json(req: reqwest::RequestBuilder) -> Option<Value> {
        let res = req.timeout(TIMEOUT).send().await.ok()?.error_for_status().ok()?;
        res.json().await.ok()
    }

    /// AniList's cover and every name of the matched entry.
    async fn anilist_media(state: &AppState, variables: Value) -> Option<(String, Vec<String>)> {
        let body = json!({ "query": ANILIST_QUERY, "variables": variables });
        let v = get_json(state.http.post(ANILIST).json(&body)).await?;
        let m = &v["data"]["Media"];
        let url = m["coverImage"]["extraLarge"].as_str().or_else(|| m["coverImage"]["large"].as_str())?;
        let mut names: Vec<String> = ["romaji", "english", "native"]
            .iter()
            .filter_map(|k| m["title"][k].as_str().map(str::to_string))
            .collect();
        if let Some(syn) = m["synonyms"].as_array() {
            names.extend(syn.iter().filter_map(|x| x.as_str().map(str::to_string)));
        }
        Some((public_image(Some(url))?, names))
    }

    async fn mangadex(state: &AppState, title: &str) -> Option<String> {
        let req = state.http.get("https://api.mangadex.org/manga").query(&[
            ("title", title),
            ("limit", "5"),
            ("includes[]", "cover_art"),
            ("order[relevance]", "desc"),
        ]);
        let v = get_json(req).await?;
        v["data"].as_array()?.iter().find_map(|m| {
            let a = &m["attributes"];
            let mut names: Vec<&str> = a["title"].as_object()?.values().filter_map(Value::as_str).collect();
            if let Some(alts) = a["altTitles"].as_array() {
                names.extend(alts.iter().filter_map(|o| o.as_object()).flat_map(|o| o.values().filter_map(Value::as_str)));
            }
            if !names.iter().any(|n| same_title(n, title)) {
                return None;
            }
            let id = m["id"].as_str()?;
            let file = m["relationships"]
                .as_array()?
                .iter()
                .find(|r| r["type"] == "cover_art")?["attributes"]["fileName"]
                .as_str()?;
            public_image(Some(&format!("https://uploads.mangadex.org/covers/{id}/{file}.512.jpg")))
        })
    }

    fn norm(s: &str) -> String {
        s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
    }

    /// Loose match, so a search hit for a different series never shows its cover.
    pub fn same_title(a: &str, b: &str) -> bool {
        let (a, b) = (norm(a), norm(b));
        if a.is_empty() || b.is_empty() {
            return false;
        }
        a == b || (a.chars().count().min(b.chars().count()) >= 6 && (a.contains(&b) || b.contains(&a)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chapter_lines() {
        assert_eq!(chapter_line(185.0, Some("The Beginning")), "Ch. 185 — The Beginning");
        assert_eq!(chapter_line(185.0, Some("Chapter 185")), "Chapter 185");
        assert_eq!(chapter_line(185.0, Some("Ch. 185")), "Chapter 185");
        assert_eq!(chapter_line(185.0, Some("185")), "Chapter 185");
        assert_eq!(chapter_line(185.0, None), "Chapter 185");
        assert_eq!(chapter_line(185.0, Some("Chapter 185 - The Beginning")), "Ch. 185 — The Beginning");
        assert_eq!(chapter_line(185.0, Some("Chapter 185: The Beginning")), "Ch. 185 — The Beginning");
        assert_eq!(chapter_line(18.0, Some("Chapter 185")), "Ch. 18 — Chapter 185");
        assert_eq!(chapter_line(10.5, Some("Chapter 10.5")), "Chapter 10.5");
        assert_eq!(chapter_line(-1.0, Some("Oneshot")), "Oneshot");
    }

    #[test]
    fn title_match() {
        assert!(cover::same_title("The Beginning After the End", "the beginning after the end!"));
        assert!(cover::same_title("Solo Leveling", "Solo Leveling (Webtoon)"));
        assert!(!cover::same_title("Solo", "Solo Leveling"));
        assert!(!cover::same_title("One Piece", "Two Piece"));
    }

    #[test]
    fn images() {
        assert_eq!(public_image(Some("https://cdn.example.com/a.jpg")).as_deref(), Some("https://cdn.example.com/a.jpg"));
        assert_eq!(public_image(Some("http://cdn.example.com/a.jpg")), None);
        assert_eq!(public_image(Some("https://127.0.0.1:4567/api/v1/manga/1/thumbnail")), None);
        assert_eq!(public_image(Some("https://localhost/x")), None);
        assert_eq!(public_image(None), None);
    }

    /// Talks to a fake Discord over a Unix socket: handshake, reading layout, clear on exit.
    #[cfg(unix)]
    #[test]
    fn ipc_round_trip() {
        use std::os::unix::net::UnixListener;
        let dir = std::env::temp_dir().join(format!("nihao-rpc-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let sock = dir.join("discord-ipc-0");
        let _ = std::fs::remove_file(&sock);
        std::env::set_var("XDG_RUNTIME_DIR", &dir);
        let listener = UnixListener::bind(&sock).unwrap();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut seen = Vec::new();
            let (op, hello) = read_frame(&mut s).unwrap();
            assert_eq!(op, OP_HANDSHAKE);
            assert_eq!(hello["client_id"], "1234567890");
            write_frame(&mut s, OP_FRAME, &json!({ "cmd": "DISPATCH", "evt": "READY" })).unwrap();
            while let Ok((op, v)) = read_frame(&mut s) {
                if op == OP_CLOSE {
                    break;
                }
                seen.push(v["args"].clone());
                write_frame(&mut s, OP_FRAME, &json!({ "cmd": "SET_ACTIVITY", "evt": null, "nonce": v["nonce"] })).unwrap();
            }
            seen
        });

        let rpc = DiscordRpc::new();
        rpc.set_enabled(true, false);
        rpc.update(
            "main",
            DiscordPresencePayload {
                manga_title: "The Beginning After the End".into(),
                chapter_number: 185.0,
                chapter_title: Some("Chapter 185".into()),
                cover_url: Some("http://127.0.0.1:4567/api/v1/manga/1/thumbnail".into()),
                manga_id: None,
                page: 3,
                total_pages: 20,
                is_reading: true,
            },
        );
        std::thread::sleep(Duration::from_millis(500));
        rpc.shutdown();
        let seen = server.join().unwrap();
        assert_eq!(seen.len(), 2, "{seen:?}");
        let a = &seen[0]["activity"];
        assert_eq!(a["details"], "The Beginning After the End");
        assert_eq!(a["state"], "Chapter 185");
        assert_eq!(a["type"], 3);
        assert_eq!(a["assets"]["large_image"], LOGO_ASSET);
        assert_eq!(a["buttons"][0]["label"], BUTTON_LABEL);
        assert_eq!(a["buttons"][0]["url"], GITHUB_URL);
        assert_eq!(a["party"]["size"], json!([3, 20]));
        assert!(seen[1].get("activity").is_none(), "cleared on exit");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
