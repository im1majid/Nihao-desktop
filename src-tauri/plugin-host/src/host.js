// Entry point of the plugin runtime: loads one LNReader plugin and answers the app's calls to it.
import { fetchDone, timerFired } from "./web.js";
import { blocked, dayjs, isUrlAbsolute, requireModule } from "./libs.js";

const native = globalThis.__native;
let plugin;

const text = (v) => (v === undefined || v === null ? undefined : String(v).trim() || undefined);
const errorText = (e) => (e instanceof Error ? e.message || e.name : String(e));

/** Filters at their default values, the way LNReader passes them on first open. */
const defaultFilters = () => (plugin.filters ? JSON.parse(JSON.stringify(plugin.filters)) : undefined);

const toItems = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((n) => n && text(n.path) && text(n.name))
    .map((n) => ({ url: String(n.path), title: text(n.name), cover: text(n.cover) }));

const DIGITS = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
/** The chapter number in a chapter's name, or undefined. */
export function numberIn(name) {
  const plain = String(name)
    .replace(/[٠-٩۰-۹]/g, (d) => String(DIGITS.indexOf(d) % 10))
    .replace(/(\d)[,٬](?=\d{3}\b)/g, "$1");
  const marked = plain.match(/(?:chapter|chap|ch|episode|ep|الفصل|فصل|الحلقة|глава|capítulo|chapitre|第)[\s.:#\-_]*(\d+(?:\.\d+)?)/i);
  const found = marked ?? plain.match(/(\d+(?:\.\d+)?)/);
  return found ? Number(found[1]) : undefined;
}

/**
 * Chapter numbers in list order. Novels number chapters in all kinds of ways (per volume, not at
 * all), so numbers that don't keep rising are replaced by the position in the list.
 */
function numbered(chapters) {
  const given = chapters.map((c) =>
    typeof c.chapterNumber === "number" && c.chapterNumber >= 0 ? c.chapterNumber : numberIn(c.name),
  );
  let last = -1;
  const rising = given.every((n) => {
    if (n === undefined) return false;
    const ok = n >= last;
    last = n;
    return ok;
  });
  return chapters.map((c, i) => ({ ...c, chapterNumber: rising ? given[i] : i + 1 }));
}

function toSeconds(v) {
  if (!v) return undefined;
  const d = dayjs(v);
  return d.isValid() ? Math.floor(d.valueOf() / 1000) : undefined;
}

const PAGE_LIMIT = 500;
const PAGES_AT_ONCE = 4;

async function allChapters(path, novel) {
  const first = Array.isArray(novel.chapters) ? novel.chapters : [];
  const total = Math.min(Number(novel.totalPages) || 0, PAGE_LIMIT);
  if (typeof plugin.parsePage !== "function" || total === 0) return first;
  const pages = [];
  for (let p = first.length ? 2 : 1; p <= total; p++) pages.push(p);
  const results = new Map();
  // One failed page fails the whole refresh: a list with a hole would drop those chapters' progress.
  const worker = async () => {
    for (let p = pages.shift(); p !== undefined; p = pages.shift()) {
      results.set(p, (await plugin.parsePage(path, String(p)))?.chapters ?? []);
    }
  };
  await Promise.all(Array.from({ length: PAGES_AT_ONCE }, worker));
  return [first, ...[...results.keys()].sort((a, b) => a - b).map((p) => results.get(p))].flat();
}

const methods = {
  info: () => ({
    id: plugin.id,
    name: plugin.name,
    site: plugin.site,
    version: plugin.version,
    imageHeaders: [...new Headers(plugin.imageRequestInit?.headers)],
  }),
  browse: async ({ mode, query, page }) =>
    toItems(
      mode === "search"
        ? await plugin.searchNovels(query, page)
        : await plugin.popularNovels(page, { showLatestNovels: mode === "latest", filters: defaultFilters() }),
    ),
  novel: async ({ path }) => {
    const novel = await plugin.parseNovel(path);
    const seen = new Set();
    const chapters = (await allChapters(path, novel)).filter(
      (c) => c && text(c.path) && !seen.has(String(c.path)) && seen.add(String(c.path)),
    );
    return {
      title: text(novel.name),
      cover: text(novel.cover),
      author: text(novel.author),
      artist: text(novel.artist),
      summary: text(novel.summary),
      status: text(novel.status),
      genres: (Array.isArray(novel.genres) ? novel.genres : String(novel.genres ?? "").split(","))
        .map((g) => String(g).trim())
        .filter(Boolean),
      chapters: numbered(chapters).map((c) => ({
        url: String(c.path),
        name: text(c.name) ?? String(c.chapterNumber),
        number: c.chapterNumber,
        date: toSeconds(c.releaseTime),
        scanlator: text(Array.isArray(c.scanlator) ? c.scanlator.join(", ") : c.scanlator),
      })),
    };
  },
  chapter: async ({ path }) => {
    const html = await plugin.parseChapter(path);
    // Pieces that weren't on the page, such as a locked chapter's: null + null is 0, `${null}` "null".
    if (typeof html !== "string") return "";
    return /^\s*(null|undefined)*\s*$/.test(html) ? "" : html;
  },
  webUrl: ({ path, isNovel }) => {
    if (typeof plugin.resolveUrl === "function") return String(plugin.resolveUrl(path, isNovel));
    return isUrlAbsolute(path) ? path : `${plugin.site}${path}`;
  },
};

globalThis.__host = {
  load(code) {
    // Same wrapper as LNReader's: plugins are CommonJS and refer to a bare `exports`.
    plugin = Function("require", "module", `const exports = module.exports = {};\n${code};\nreturn exports.default`)(
      requireModule,
      {},
    );
    if (!plugin?.id || typeof plugin.popularNovels !== "function") throw new Error("This is not a novel plugin");
  },
  call(id, method, args) {
    blocked.host = null;
    const fail = (e) =>
      native.done(
        id,
        false,
        blocked.host
          ? `${blocked.host} wants a site check. Open it in WebView, pass the check, then try again.`
          : errorText(e),
      );
    void (async () => methods[method](JSON.parse(args)))().then((v) => {
      // Many plugins read a check page as "nothing here".
      const empty = Array.isArray(v) ? v.length === 0 : method === "novel" ? !v.title : v === "";
      if (empty && blocked.host) fail();
      else native.done(id, true, JSON.stringify(v ?? null));
    }, fail);
  },
  fetchDone,
  timerFired,
};
