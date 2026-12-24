// The modules a plugin can `require`, after LNReader (https://github.com/lnreader/lnreader, MIT).
import "./web.js";
import { fetch, toBase64 } from "./web.js";
import { gcm } from "@noble/ciphers/aes.js";
import { bytesToUtf8, utf8ToBytes } from "@noble/ciphers/utils.js";
import { Buffer } from "buffer";
import * as cheerio from "cheerio";
import dayjs from "dayjs";
import * as htmlparser2 from "htmlparser2";

const native = globalThis.__native;
if (globalThis.Buffer === undefined) globalThis.Buffer = Buffer;

const NovelStatus = {
  Unknown: "Unknown",
  Ongoing: "Ongoing",
  Completed: "Completed",
  Licensed: "Licensed",
  PublishingFinished: "Publishing Finished",
  Cancelled: "Cancelled",
  OnHiatus: "On Hiatus",
  STUB: "STUB",
  Inactive: "Inactive",
};

const FilterTypes = {
  TextInput: "Text",
  Picker: "Picker",
  CheckboxGroup: "Checkbox",
  Switch: "Switch",
  ExcludableCheckboxGroup: "XCheckbox",
  MultiText: "MultiText",
};

const isUrlAbsolute = (url) => {
  if (!url) return false;
  if (url.indexOf("//") === 0) return true;
  if (url.indexOf("://") === -1 || url.indexOf(".") === -1 || url.indexOf("/") === -1) return false;
  if (url.indexOf(":") > url.indexOf("/")) return false;
  return url.indexOf("://") < url.indexOf(".");
};

// ---------- errors ----------

const PluginError = {
  Captcha: "Captcha error, please open in webview",
  Cloudflare: "Cloudflare is blocking requests. Try again later.",
  RateLimited: "Too many requests (429). Please try again later.",
  NotFound: "Content not found (404), it may have been removed from this source.",
  NovelNotFound: "Novel not found (404), it may have been removed from this source.",
  ChapterNotFound: "Chapter not found (404), it may have been removed from this source.",
  AuthRequired: "Authentication required. Please log in via WebView.",
  EmptyContent: "No readable content was found.",
  InvalidResponse: "Invalid response from source.",
  NetworkError: "Could not reach site, please try to open in webview.",
};
const STATUS_TO_CODE = {
  401: PluginError.AuthRequired,
  403: PluginError.Cloudflare,
  404: PluginError.NotFound,
  429: PluginError.RateLimited,
  503: PluginError.Cloudflare,
};
const CHALLENGE_TITLES = [
  "bot verification",
  "you are being redirected...",
  "un instant...",
  "one moment...",
  "just a moment...",
  "redirecting...",
  "attention required! | cloudflare",
];
const isAppStore = (url) => !!url && /^https?:\/\/(?:play\.google\.com|apps\.apple\.com)(?:[/?#]|$)/i.test(url);
const siteName = (url) => {
  const parts = (url.match(/^https?:\/\/([^/?#]+)/i)?.[1] ?? "").toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length > 1) parts.pop();
  return parts.join(".");
};
function createPluginError(code, options) {
  const error = new Error(options?.message || code);
  error.name = "PluginError";
  error.code = code;
  if (options?.status !== undefined) error.status = options.status;
  if (options?.url) error.url = options.url;
  return error;
}
function httpError(status, message, url) {
  const code = STATUS_TO_CODE[status] ?? PluginError.NetworkError;
  const fallback =
    code === PluginError.NetworkError && status
      ? `Could not reach site (${status}), please try to open in webview.`
      : code;
  return createPluginError(code, { status, message: message || fallback, url });
}
function checkResponse(response, options) {
  if (response.ok || (options?.search && response.status === 404)) return response;
  const { status, url } = response;
  if (status === 404 && options?.notFoundCode) {
    throw createPluginError(options.notFoundCode, { status, message: options.message, url: url || undefined });
  }
  throw httpError(status, options?.message, url || undefined);
}
function isChallengeHtml(html, requestUrl, responseUrl) {
  if (isAppStore(responseUrl)) return false;
  if (requestUrl && responseUrl) {
    const [from, to] = [siteName(requestUrl), siteName(responseUrl)];
    if (from && to && from !== to) return true;
  }
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "").trim().toLowerCase();
  return !!title && (CHALLENGE_TITLES.includes(title) || /\bcloudflare\b/i.test(title));
}
function assertNoChallenge(html, requestUrl, responseUrl, message) {
  if (isAppStore(responseUrl)) {
    throw createPluginError(PluginError.InvalidResponse, {
      message: message || "Site redirected to an app store; content is unavailable on the web.",
      url: responseUrl,
    });
  }
  if (isChallengeHtml(html, requestUrl, responseUrl)) {
    throw createPluginError(PluginError.Captcha, { status: 403, message, url: responseUrl || requestUrl });
  }
}
const isPluginError = (e) => e instanceof Error && Object.values(PluginError).includes(e.code);

// ---------- fetch ----------

/** Set when a site answered with a Cloudflare check, so the app can say so whatever the plugin throws. */
export const blocked = { host: null };

async function isChallengeResponse(res) {
  if (res.headers.get("cf-mitigated") === "challenge") return true;
  if (![403, 429, 503].includes(res.status)) return false;
  if (!(res.headers.get("server") ?? "").toLowerCase().includes("cloudflare")) return false;
  return isChallengeHtml(await res.clone().text());
}

const withDefaults = (init = {}) => {
  const headers = new Headers({
    Accept: "*/*",
    "Accept-Language": "*",
    "Sec-Fetch-Mode": "cors",
    "Cache-Control": "max-age=0",
    "User-Agent": native.userAgent(),
  });
  new Headers(init.headers).forEach((v, k) => headers.set(k, v));
  return { ...init, headers };
};

async function fetchApi(url, init) {
  const res = await fetch(url, withDefaults(init));
  if (await isChallengeResponse(res)) blocked.host = new URL(res.url || url).hostname;
  return res;
}

async function fetchText(url, init, encoding) {
  try {
    const res = await fetchApi(url, init);
    return res.ok ? new TextDecoder(encoding ?? "utf-8").decode(await res.arrayBuffer()) : "";
  } catch {
    return "";
  }
}

async function fetchProto(protoInit, url, init) {
  const { parse } = require("protobufjs");
  const { root } = parse(protoInit.proto);
  const Request = root.lookupType(protoInit.requestType);
  if (Request.verify(protoInit.requestData)) throw new Error("Invalid Proto");
  const message = Request.encode(protoInit.requestData).finish();
  const body = new Uint8Array(5 + message.length);
  new DataView(body.buffer).setUint32(1, message.length);
  body.set(message, 5);
  const res = await fetchApi(url, { method: "POST", ...init, body });
  const payload = new Uint8Array(await res.arrayBuffer());
  const length = new DataView(payload.buffer).getUint32(1);
  return root.lookupType(protoInit.responseType).decode(payload.slice(5, 5 + length));
}

// ---------- storage ----------

const saved = new Map(Object.entries(JSON.parse(native.storageLoad() || "{}")));
const save = () => native.storageSave(JSON.stringify(Object.fromEntries(saved)));
const storage = {
  set(key, value, expires) {
    saved.set(key, { created: Date.now(), value, expires: expires instanceof Date ? expires.getTime() : expires });
    save();
  },
  get(key, raw) {
    const item = saved.get(key);
    if (!item) return undefined;
    if (item.expires && Date.now() > item.expires) {
      this.delete(key);
      return undefined;
    }
    return raw ? { ...item, created: new Date(item.created) } : item.value;
  },
  delete(key) {
    if (saved.delete(key)) save();
  },
  clearAll() {
    saved.clear();
    save();
  },
  getAllKeys: () => [...saved.keys()],
};
// LNReader fills these from its WebView's page; plugins treat "nothing there" as signed out.
const webStorage = { get: () => undefined };

/** The `urlencode` package: percent-encoding in other charsets, such as GBK. */
const urlencode = {
  encode: (text, charset = "utf-8") =>
    /^utf-?8$/i.test(charset)
      ? encodeURIComponent(text)
      : [...new Uint8Array(native.encode(String(text), charset))]
          .map((b) => (/[\w.~-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`))
          .join(""),
  decode: (text, charset = "utf-8") => {
    const bytes = String(text).replace(/%([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    return new TextDecoder(charset).decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0)));
  },
};

const modules = {
  htmlparser2,
  cheerio,
  dayjs,
  urlencode,
  "@libs/novelStatus": { NovelStatus },
  "@libs/pluginError": {
    PluginError,
    createPluginError,
    httpError,
    checkResponse,
    isChallengeHtml,
    assertNoChallenge,
    isPluginError,
  },
  "@libs/fetch": {
    fetchApi,
    fetchText,
    fetchProto,
    // LNReader falls back to a hidden browser page here; the app has the visible WebView instead.
    fetchViaWebview: async (url) => (await fetchApi(url)).text(),
  },
  "@libs/isAbsoluteUrl": { isUrlAbsolute },
  "@libs/filterInputs": { FilterTypes },
  "@libs/defaultCover": { defaultCover: "" },
  "@libs/aes": { gcm },
  "@libs/utils": { utf8ToBytes, bytesToUtf8 },
  "@libs/storage": { storage, localStorage: webStorage, sessionStorage: webStorage },
};

export function requireModule(name) {
  const found = modules[name];
  if (!found) throw new Error(`This plugin needs "${name}", which the app doesn't have`);
  return found;
}

export { dayjs, isUrlAbsolute, toBase64 };
