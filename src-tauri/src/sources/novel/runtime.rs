//! Runs one LNReader plugin in its own QuickJS engine on its own thread. The plugin only sees what
//! `plugin-host/host.js` gives it: no files, no app commands, and the network through `Net`.

use super::net::{Net, Request, Response};
use crate::error::{AppError, AppResult};
use rquickjs::{ArrayBuffer, CatchResultExt, Context, Ctx, Function, Object, Runtime};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

/// Built from `plugin-host/src` with `npm run build`.
const HOST_JS: &str = include_str!("../../../plugin-host/host.js");
const MEMORY_LIMIT: usize = 512 << 20;
const JS_STACK: usize = 2 << 20;
const THREAD_STACK: usize = 16 << 20;
/// Longest the plugin may compute without waiting for anything.
const CPU_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 3 } else { 20 });
/// A plugin nobody has used for this long is unloaded.
const IDLE: Duration = Duration::from_secs(300);
const MAX_STORAGE: usize = 1 << 20;

type Reply = oneshot::Sender<Result<String, String>>;

enum Msg {
    Call { method: String, args: String, reply: Reply },
    Fetched { id: u32, result: Result<Response, String> },
    Timer(u32),
}

/// A loaded plugin. Dropping every handle ends its thread.
#[derive(Clone)]
pub struct Handle {
    tx: Sender<Msg>,
}

impl Handle {
    /// Loads the plugin; fails if its code doesn't run or isn't a novel plugin.
    pub async fn start(code: String, storage: PathBuf, net: Arc<Net>) -> AppResult<Self> {
        let (tx, rx) = channel();
        let (ready_tx, ready) = oneshot::channel();
        let weak = Arc::new(tx.clone());
        std::thread::Builder::new()
            .name("novel-plugin".into())
            .stack_size(THREAD_STACK)
            .spawn(move || run(code, storage, net, weak, rx, ready_tx))?;
        ready
            .await
            .map_err(|_| AppError::Internal("the plugin stopped while loading".into()))?
            .map_err(AppError::Source)?;
        Ok(Self { tx })
    }

    /// `None` when the plugin's thread has ended and it must be started again.
    pub async fn call(&self, method: &str, args: &serde_json::Value, limit: Duration) -> Option<AppResult<String>> {
        let (reply, answer) = oneshot::channel();
        self.tx.send(Msg::Call { method: method.into(), args: args.to_string(), reply }).ok()?;
        match tokio::time::timeout(limit, answer).await {
            Ok(Ok(result)) => Some(result.map_err(AppError::Source)),
            Ok(Err(_)) => None,
            Err(_) => Some(Err(AppError::Source(format!("Timed out after {}s", limit.as_secs())))),
        }
    }
}

fn parts(url: &url::Url) -> String {
    use url::Position::{AfterFragment, AfterPath, AfterPort, AfterQuery, BeforeHost};
    let hash = &url[AfterQuery..AfterFragment];
    let search = &url[AfterPath..AfterQuery];
    serde_json::json!({
        "href": url.as_str(),
        "origin": url.origin().ascii_serialization(),
        "protocol": format!("{}:", url.scheme()),
        "username": url.username(),
        "password": url.password().unwrap_or(""),
        "host": &url[BeforeHost..AfterPort],
        "hostname": url.host_str().unwrap_or(""),
        "port": url.port().map(|p| p.to_string()).unwrap_or_default(),
        "pathname": url.path(),
        "search": if search.len() > 1 { search } else { "" },
        "hash": if hash.len() > 1 { hash } else { "" },
    })
    .to_string()
}

fn url_parse(input: String, base: Option<String>) -> Option<String> {
    let url = match base {
        Some(b) => url::Url::parse(&b).ok()?.join(&input).ok()?,
        None => url::Url::parse(&input).ok()?,
    };
    Some(parts(&url))
}

/// The setters of `URL`: a value that doesn't fit leaves the address as it was.
fn url_set(href: String, part: String, value: String) -> String {
    let Ok(mut url) = url::Url::parse(&href) else { return "{}".into() };
    let some = |s: &'static str| value.strip_prefix(s).unwrap_or(&value).to_string();
    match part.as_str() {
        "protocol" => drop(url.set_scheme(value.trim_end_matches(':'))),
        "username" => drop(url.set_username(&value)),
        "password" => drop(url.set_password((!value.is_empty()).then_some(&value))),
        "hostname" => drop(url.set_host(Some(&value))),
        "host" => {
            let (host, port) = match value.rsplit_once(':') {
                Some((h, p)) if p.parse::<u16>().is_ok() => (h, p.parse().ok()),
                _ => (value.as_str(), None),
            };
            if url.set_host(Some(host)).is_ok() && port.is_some() {
                let _ = url.set_port(port);
            }
        }
        "port" => drop(url.set_port(value.parse().ok())),
        "pathname" => url.set_path(&value),
        "search" | "query" => {
            let q = some("?");
            url.set_query((!q.is_empty()).then_some(&q));
        }
        "hash" => {
            let h = some("#");
            url.set_fragment((!h.is_empty()).then_some(&h));
        }
        _ => {}
    }
    parts(&url)
}

fn copy_of(bytes: &ArrayBuffer) -> Vec<u8> {
    // SAFETY: the slice is copied before any JavaScript runs again.
    unsafe { bytes.as_bytes() }.map(<[u8]>::to_vec).unwrap_or_default()
}

/// Everything the plugin's side of the runtime can ask the app for.
fn add_native<'js>(
    ctx: &Ctx<'js>,
    net: &Arc<Net>,
    storage: &std::path::Path,
    tx: &Arc<Sender<Msg>>,
    calls: &Rc<RefCell<HashMap<u32, Reply>>>,
) -> rquickjs::Result<()> {
    let native = Object::new(ctx.clone())?;

    native.set("log", Function::new(ctx.clone(), |s: String| eprintln!("[novels] {s}")))?;
    native.set("urlParse", Function::new(ctx.clone(), url_parse))?;
    native.set("urlSet", Function::new(ctx.clone(), url_set))?;
    native.set(
        "encode",
        Function::new(ctx.clone(), |ctx: Ctx<'js>, text: String, label: String| {
            let enc = encoding_rs::Encoding::for_label(label.as_bytes()).unwrap_or(encoding_rs::UTF_8);
            ArrayBuffer::new(ctx, enc.encode(&text).0.into_owned())
        }),
    )?;
    native.set(
        "decode",
        Function::new(ctx.clone(), |bytes: ArrayBuffer<'js>, label: String| {
            let enc = encoding_rs::Encoding::for_label(label.as_bytes()).unwrap_or(encoding_rs::UTF_8);
            enc.decode(&copy_of(&bytes)).0.into_owned()
        }),
    )?;

    let n = net.clone();
    native.set("userAgent", Function::new(ctx.clone(), move || n.user_agent()))?;
    let file = storage.to_path_buf();
    native.set("storageLoad", Function::new(ctx.clone(), move || std::fs::read_to_string(&file).unwrap_or_default()))?;
    let file = storage.to_path_buf();
    native.set(
        "storageSave",
        Function::new(ctx.clone(), move |json: String| {
            if json.len() <= MAX_STORAGE {
                let _ = std::fs::write(&file, json);
            }
        }),
    )?;

    let t = tx.clone();
    native.set(
        "timer",
        Function::new(ctx.clone(), move |id: u32, ms: f64| {
            let tx = Arc::downgrade(&t);
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(ms.clamp(0.0, 600_000.0) as u64)).await;
                if let Some(tx) = tx.upgrade() {
                    let _ = tx.send(Msg::Timer(id));
                }
            });
        }),
    )?;
    let (t, n) = (tx.clone(), net.clone());
    native.set(
        "fetch",
        Function::new(
            ctx.clone(),
            move |id: u32, url: String, method: String, headers: String, body: Option<ArrayBuffer<'js>>, follow: bool| {
                let req = Request {
                    url,
                    method,
                    headers: serde_json::from_str(&headers).unwrap_or_default(),
                    body: body.map(|b| copy_of(&b)),
                    follow,
                };
                let (tx, net) = (Arc::downgrade(&t), n.clone());
                tauri::async_runtime::spawn(async move {
                    let result = net.send(req).await;
                    if let Some(tx) = tx.upgrade() {
                        let _ = tx.send(Msg::Fetched { id, result });
                    }
                });
            },
        ),
    )?;
    let calls = calls.clone();
    native.set(
        "done",
        Function::new(ctx.clone(), move |id: u32, ok: bool, value: String| {
            if let Some(reply) = calls.borrow_mut().remove(&id) {
                let _ = reply.send(if ok { Ok(value) } else { Err(value) });
            }
        }),
    )?;
    ctx.globals().set("__native", native)
}

fn host_fn<'js>(ctx: &Ctx<'js>, name: &str) -> rquickjs::Result<Function<'js>> {
    ctx.globals().get::<_, Object>("__host")?.get(name)
}

fn run(
    code: String,
    storage: PathBuf,
    net: Arc<Net>,
    tx: Arc<Sender<Msg>>,
    rx: Receiver<Msg>,
    ready: oneshot::Sender<Result<(), String>>,
) {
    // When the plugin has to give the thread back; `None` while it isn't running.
    let until: Arc<Mutex<Option<Instant>>> = Arc::default();
    let set_until = |v: Option<Instant>| *until.lock().unwrap_or_else(|e| e.into_inner()) = v;
    let calls: Rc<RefCell<HashMap<u32, Reply>>> = Rc::default();

    let loaded = (|| -> Result<Context, String> {
        let rt = Runtime::new().map_err(|e| e.to_string())?;
        rt.set_memory_limit(MEMORY_LIMIT);
        rt.set_max_stack_size(JS_STACK);
        let until = until.clone();
        rt.set_interrupt_handler(Some(Box::new(move || {
            until.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| Instant::now() > t)
        })));
        let context = Context::full(&rt).map_err(|e| e.to_string())?;
        set_until(Some(Instant::now() + CPU_LIMIT));
        context.with(|ctx| -> Result<(), String> {
            add_native(&ctx, &net, &storage, &tx, &calls).map_err(|e| e.to_string())?;
            ctx.eval::<(), _>(HOST_JS).catch(&ctx).map_err(|e| format!("plugin runtime: {e}"))?;
            // Plugins have no use for these any more; the runtime keeps its own references.
            let _ = ctx.globals().remove("__native");
            let load = host_fn(&ctx, "load").map_err(|e| e.to_string())?;
            load.call::<_, ()>((code,)).catch(&ctx).map_err(|e| e.to_string())
        })?;
        Ok(context)
    })();
    let context = match loaded {
        Ok(v) => {
            let _ = ready.send(Ok(()));
            v
        }
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };

    let mut next_call = 1u32;
    let mut last_used = Instant::now();
    loop {
        set_until(None);
        let msg = match rx.recv_timeout(IDLE) {
            Ok(m) => m,
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => break,
        };
        // Timers a plugin left running don't count as use.
        if calls.borrow().is_empty() && last_used.elapsed() > IDLE && !matches!(msg, Msg::Call { .. }) {
            break;
        }
        let deadline = Instant::now() + CPU_LIMIT;
        set_until(Some(deadline));
        context.with(|ctx| {
            let result = match msg {
                Msg::Call { method, args, reply } => {
                    last_used = Instant::now();
                    let id = next_call;
                    next_call += 1;
                    calls.borrow_mut().insert(id, reply);
                    host_fn(&ctx, "call").and_then(|f| f.call::<_, ()>((id, method, args)))
                }
                Msg::Timer(id) => host_fn(&ctx, "timerFired").and_then(|f| f.call::<_, ()>((id,))),
                Msg::Fetched { id, result } => host_fn(&ctx, "fetchDone").and_then(|f| match result {
                    Ok(r) => f.call::<_, ()>((id, None::<String>, r.meta, ArrayBuffer::new(ctx.clone(), r.body)?)),
                    Err(e) => f.call::<_, ()>((id, e)),
                }),
            };
            if let Err(e) = result.catch(&ctx) {
                eprintln!("[novels] {e}");
            }
            // An error in a job is an unhandled one of the plugin's; its calls still get their answers.
            while Instant::now() < deadline && ctx.drain_jobs().is_err() {}
        });
        if Instant::now() >= deadline {
            for (_, reply) in calls.borrow_mut().drain() {
                let _ = reply.send(Err("The plugin took too long".into()));
            }
            break;
        }
        // Callers that gave up waiting.
        calls.borrow_mut().retain(|_, reply| !reply.is_closed());
    }
}
