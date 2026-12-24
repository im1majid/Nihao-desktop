// The parts of the web platform that LNReader plugins use and QuickJS doesn't have. The real work
// (network, URL parsing, text decoding, timers) is done by the app through `__native`.
const native = globalThis.__native;

const def = (name, value) => {
  if (globalThis[name] === undefined) {
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  }
};

def("global", globalThis);
def("self", globalThis);

const show = (v) => {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};
const log = (...args) => native.log(args.map(show).join(" "));
def("console", { log, info: log, debug: log, warn: log, error: log, trace: log });

// ---------- timers ----------

let nextTimer = 1;
const timers = new Map();
export function timerFired(id) {
  const t = timers.get(id);
  if (!t) return;
  if (t.every === undefined) timers.delete(id);
  else native.timer(id, t.every);
  t.fn(...t.args);
}
const addTimer = (fn, ms, args, repeat) => {
  const id = nextTimer++;
  const delay = Math.max(repeat ? 10 : 0, Number(ms) || 0);
  timers.set(id, { fn, args, every: repeat ? delay : undefined });
  native.timer(id, delay);
  return id;
};
def("setTimeout", (fn, ms, ...args) => addTimer(fn, ms, args, false));
def("setInterval", (fn, ms, ...args) => addTimer(fn, ms, args, true));
const clear = (id) => void timers.delete(id);
def("clearTimeout", clear);
def("clearInterval", clear);
def("queueMicrotask", (fn) => void Promise.resolve().then(fn));

// ---------- text and bytes ----------

const toBytes = (v) => {
  if (v instanceof Uint8Array) return v;
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return new Uint8Array(v ?? 0);
};
const exact = (bytes) =>
  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;

class TextEncoder {
  encoding = "utf-8";
  encode(s = "") {
    return new Uint8Array(native.encode(String(s), "utf-8"));
  }
}
class TextDecoder {
  constructor(encoding = "utf-8") {
    this.encoding = String(encoding).toLowerCase();
  }
  decode(v) {
    return v === undefined ? "" : native.decode(exact(toBytes(v)), this.encoding);
  }
}
def("TextEncoder", TextEncoder);
def("TextDecoder", TextDecoder);

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}
def("btoa", (s) => toBase64(Uint8Array.from(String(s), (c) => c.charCodeAt(0))));
def("atob", (s) => {
  const clean = String(s).replace(/[\s=]+/g, "");
  let out = "";
  let buf = 0;
  let bits = 0;
  for (const c of clean) {
    const v = B64.indexOf(c);
    if (v < 0) throw new Error("Invalid base64");
    buf = ((buf << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buf >> bits) & 255);
    }
  }
  return out;
});

// ---------- URL ----------

const encodeQuery = (s) =>
  encodeURIComponent(String(s).toWellFormed?.() ?? String(s))
    .replace(/%20/g, "+")
    .replace(/[!'()~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const decodeQuery = (s) => {
  const spaced = s.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
};

class URLSearchParams {
  #list = [];
  #changed;
  constructor(init, changed) {
    this.#changed = changed;
    if (init === undefined || init === null) return;
    if (typeof init === "object" && typeof init[Symbol.iterator] === "function") {
      for (const [k, v] of init) this.#list.push([String(k), String(v)]);
    } else if (typeof init === "object") {
      for (const k of Object.keys(init)) this.#list.push([k, String(init[k])]);
    } else {
      this.#parse(String(init));
    }
  }
  #parse(text) {
    this.#list = text
      .replace(/^\?/, "")
      .split("&")
      .filter(Boolean)
      .map((p) => {
        const i = p.indexOf("=");
        return i < 0 ? [decodeQuery(p), ""] : [decodeQuery(p.slice(0, i)), decodeQuery(p.slice(i + 1))];
      });
  }
  append(k, v) {
    this.#list.push([String(k), String(v)]);
    this.#changed?.(this.toString());
  }
  set(k, v) {
    const key = String(k);
    const i = this.#list.findIndex((e) => e[0] === key);
    if (i < 0) this.#list.push([key, String(v)]);
    else this.#list = this.#list.filter((e, j) => j <= i || e[0] !== key).map((e, j) => (j === i ? [key, String(v)] : e));
    this.#changed?.(this.toString());
  }
  delete(k) {
    this.#list = this.#list.filter((e) => e[0] !== String(k));
    this.#changed?.(this.toString());
  }
  get(k) {
    return this.#list.find((e) => e[0] === String(k))?.[1] ?? null;
  }
  getAll(k) {
    return this.#list.filter((e) => e[0] === String(k)).map((e) => e[1]);
  }
  has(k) {
    return this.#list.some((e) => e[0] === String(k));
  }
  sort() {
    this.#list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    this.#changed?.(this.toString());
  }
  forEach(fn, self) {
    for (const [k, v] of [...this.#list]) fn.call(self, v, k, this);
  }
  *entries() {
    for (const e of this.#list) yield [e[0], e[1]];
  }
  *keys() {
    for (const e of this.#list) yield e[0];
  }
  *values() {
    for (const e of this.#list) yield e[1];
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  get size() {
    return this.#list.length;
  }
  toString() {
    return this.#list.map(([k, v]) => `${encodeQuery(k)}=${encodeQuery(v)}`).join("&");
  }
}
def("URLSearchParams", URLSearchParams);

class URL {
  #u;
  #params;
  constructor(url, base) {
    const parsed = native.urlParse(String(url), base === undefined ? undefined : String(base));
    if (!parsed) throw new TypeError(`Invalid URL: ${url}`);
    this.#u = JSON.parse(parsed);
  }
  static canParse(url, base) {
    return !!native.urlParse(String(url), base === undefined ? undefined : String(base));
  }
  #set(part, value) {
    this.#u = JSON.parse(native.urlSet(this.#u.href, part, String(value)));
    if (part !== "query") this.#params = undefined;
  }
  get searchParams() {
    this.#params ??= new URLSearchParams(this.#u.search, (q) => this.#set("query", q));
    return this.#params;
  }
  toString() {
    return this.#u.href;
  }
  toJSON() {
    return this.#u.href;
  }
  static {
    for (const part of ["protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash"]) {
      Object.defineProperty(this.prototype, part, {
        get() {
          return this.#u[part];
        },
        set(v) {
          this.#set(part, v);
        },
        enumerable: true,
        configurable: true,
      });
    }
  }
  get origin() {
    return this.#u.origin;
  }
  get href() {
    return this.#u.href;
  }
  set href(v) {
    const parsed = native.urlParse(String(v), undefined);
    if (!parsed) throw new TypeError(`Invalid URL: ${v}`);
    this.#u = JSON.parse(parsed);
    this.#params = undefined;
  }
}
def("URL", URL);

// ---------- events and abort ----------

class EventTarget {
  #on = new Map();
  addEventListener(type, fn) {
    if (!this.#on.has(type)) this.#on.set(type, new Set());
    this.#on.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this.#on.get(type)?.delete(fn);
  }
  dispatchEvent(event) {
    this[`on${event.type}`]?.(event);
    for (const fn of [...(this.#on.get(event.type) ?? [])]) (fn.handleEvent ?? fn).call(fn.handleEvent ? fn : this, event);
    return true;
  }
}
def("EventTarget", EventTarget);

const abortError = (message = "The operation was aborted.", name = "AbortError") => {
  const e = new Error(message);
  e.name = name;
  return e;
};
class AbortSignal extends EventTarget {
  aborted = false;
  reason = undefined;
  onabort = null;
  _abort(reason) {
    if (this.aborted) return;
    this.aborted = true;
    this.reason = reason ?? abortError();
    this.dispatchEvent({ type: "abort", target: this });
  }
  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }
  static abort(reason) {
    const s = new AbortSignal();
    s._abort(reason);
    return s;
  }
  static timeout(ms) {
    const s = new AbortSignal();
    setTimeout(() => s._abort(abortError("The operation timed out.", "TimeoutError")), ms);
    return s;
  }
}
class AbortController {
  signal = new AbortSignal();
  abort(reason) {
    this.signal._abort(reason);
  }
}
def("AbortSignal", AbortSignal);
def("AbortController", AbortController);

// ---------- fetch ----------

class Headers {
  #map = new Map();
  constructor(init) {
    if (!init) return;
    const entries = typeof init[Symbol.iterator] === "function" ? init : Object.entries(init);
    for (const [k, v] of entries) if (v !== undefined && v !== null) this.append(k, v);
  }
  append(k, v) {
    const key = String(k).toLowerCase();
    const old = this.#map.get(key);
    this.#map.set(key, old === undefined ? String(v) : `${old}, ${v}`);
  }
  set(k, v) {
    this.#map.set(String(k).toLowerCase(), String(v));
  }
  get(k) {
    return this.#map.get(String(k).toLowerCase()) ?? null;
  }
  has(k) {
    return this.#map.has(String(k).toLowerCase());
  }
  delete(k) {
    this.#map.delete(String(k).toLowerCase());
  }
  forEach(fn, self) {
    for (const [k, v] of this.#map) fn.call(self, v, k, this);
  }
  entries() {
    return this.#map.entries();
  }
  keys() {
    return this.#map.keys();
  }
  values() {
    return this.#map.values();
  }
  [Symbol.iterator]() {
    return this.#map.entries();
  }
}
def("Headers", Headers);

class Blob {
  #bytes;
  constructor(parts = [], { type = "" } = {}) {
    const chunks = parts.map((p) =>
      p instanceof Blob ? p._bytes() : typeof p === "string" ? new TextEncoder().encode(p) : toBytes(p),
    );
    this.#bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      this.#bytes.set(c, at);
      at += c.length;
    }
    this.type = type;
  }
  get size() {
    return this.#bytes.length;
  }
  _bytes() {
    return this.#bytes;
  }
  async arrayBuffer() {
    return this.#bytes.slice().buffer;
  }
  async text() {
    return new TextDecoder().decode(this.#bytes);
  }
}
def("Blob", Blob);

class FileReader extends EventTarget {
  result = null;
  error = null;
  #finish(make) {
    void Promise.resolve().then(() => {
      try {
        this.result = make();
        this.dispatchEvent({ type: "load", target: this });
      } catch (e) {
        this.error = e;
        this.dispatchEvent({ type: "error", target: this });
      }
      this.dispatchEvent({ type: "loadend", target: this });
    });
  }
  readAsText(blob, encoding) {
    this.#finish(() => new TextDecoder(encoding).decode(blob._bytes()));
  }
  readAsDataURL(blob) {
    this.#finish(() => `data:${blob.type || "application/octet-stream"};base64,${toBase64(blob._bytes())}`);
  }
  readAsArrayBuffer(blob) {
    this.#finish(() => blob._bytes().slice().buffer);
  }
}
def("FileReader", FileReader);

class FormData {
  #list = [];
  append(k, v, filename) {
    this.#list.push([String(k), v instanceof Blob ? v : String(v), filename]);
  }
  set(k, v, filename) {
    this.delete(k);
    this.append(k, v, filename);
  }
  delete(k) {
    this.#list = this.#list.filter((e) => e[0] !== String(k));
  }
  get(k) {
    return this.#list.find((e) => e[0] === String(k))?.[1] ?? null;
  }
  getAll(k) {
    return this.#list.filter((e) => e[0] === String(k)).map((e) => e[1]);
  }
  has(k) {
    return this.#list.some((e) => e[0] === String(k));
  }
  *entries() {
    for (const [k, v] of this.#list) yield [k, v];
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  forEach(fn, self) {
    for (const [k, v] of this.#list) fn.call(self, v, k, this);
  }
  _encode() {
    const boundary = `----nihao${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const quote = (s) => s.replace(/"/g, "%22").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
    const parts = [];
    for (const [k, v, filename] of this.#list) {
      const file = v instanceof Blob ? `; filename="${quote(filename ?? "blob")}"` : "";
      const type = v instanceof Blob ? `\r\nContent-Type: ${v.type || "application/octet-stream"}` : "";
      parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(k)}"${file}${type}\r\n\r\n`, v, "\r\n");
    }
    parts.push(`--${boundary}--\r\n`);
    return { bytes: new Blob(parts)._bytes(), type: `multipart/form-data; boundary=${boundary}` };
  }
}
def("FormData", FormData);

class Response {
  #body;
  bodyUsed = false;
  constructor(body, { status = 200, statusText = "", headers, url = "", redirected = false } = {}) {
    this.#body = typeof body === "string" ? new TextEncoder().encode(body) : toBytes(body);
    this.status = status;
    this.statusText = statusText;
    this.ok = status >= 200 && status < 300;
    this.headers = headers instanceof Headers ? headers : new Headers(headers);
    this.url = url;
    this.redirected = redirected;
    this.type = "basic";
  }
  _bytes() {
    this.bodyUsed = true;
    return this.#body;
  }
  async text() {
    return new TextDecoder().decode(this._bytes());
  }
  async json() {
    return JSON.parse(await this.text());
  }
  async arrayBuffer() {
    return this._bytes().slice().buffer;
  }
  async blob() {
    return new Blob([this._bytes()], { type: this.headers.get("content-type") ?? "" });
  }
  clone() {
    const { status, statusText, headers, url, redirected } = this;
    return new Response(this.#body, { status, statusText, headers: new Headers(headers), url, redirected });
  }
}
def("Response", Response);

let nextFetch = 1;
const fetches = new Map();
/** The app answers a `native.fetch`: `error`, or the response's description and body. */
export function fetchDone(id, error, meta, body) {
  const pending = fetches.get(id);
  if (!pending) return;
  fetches.delete(id);
  if (error) pending.reject(new TypeError(error));
  else pending.resolve(new Response(new Uint8Array(body), JSON.parse(meta)));
}

export function fetch(input, init = {}) {
  return new Promise((resolve, reject) => {
    const headers = new Headers(init.headers);
    let body = init.body;
    let type;
    if (body === undefined || body === null) body = undefined;
    else if (body instanceof FormData) ({ bytes: body, type } = body._encode());
    else if (body instanceof Blob) [body, type] = [body._bytes(), body.type];
    else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) body = toBytes(body);
    else {
      type = body instanceof URLSearchParams ? "application/x-www-form-urlencoded;charset=UTF-8" : "text/plain;charset=UTF-8";
      body = new TextEncoder().encode(String(body));
    }
    // A multipart body needs the boundary it was made with, whatever the plugin set.
    if (type && (type.startsWith("multipart/") || !headers.has("content-type"))) headers.set("content-type", type);
    const signal = init.signal;
    if (signal?.aborted) return reject(signal.reason);
    const id = nextFetch++;
    fetches.set(id, { resolve, reject });
    signal?.addEventListener("abort", () => {
      if (fetches.delete(id)) reject(signal.reason);
    });
    native.fetch(
      id,
      String(input?.url ?? input),
      String(init.method ?? "GET").toUpperCase(),
      JSON.stringify([...headers]),
      body === undefined ? undefined : exact(body),
      init.redirect !== "manual",
    );
  });
}
def("fetch", fetch);
