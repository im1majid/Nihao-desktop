import { listen } from "@tauri-apps/api/event";
import { isCloudflareError, localizeError, openCloudflareSettings } from "../lib/errors";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Copy,
  Download,
  FolderPlus,
  Globe,
  ListFilter,
  Loader2,
  MessageSquare,
  MoreVertical,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import KindTabs from "../components/KindTabs";
import MigrateDialog from "../components/MigrateDialog";
import Switch from "../components/Switch";
import { kindOf } from "../lib/novel";
import { api, getProxyUrl } from "../lib/tauri";
import { useAppStore, useM, useT, type BrowseView, type GlobalSearchRow } from "../store/useAppStore";
import type {
  BrowseTab,
  ExtensionItem,
  RemoteMangaItem,
  SourceInfo,
} from "../types/manga";

type MigrateSource = NonNullable<Extract<BrowseView, { kind: "globalSearch" }>["migrate"]>;

const LANG_NAMES: Record<string, string> = {
  all: "Multi",
  multi: "Multi",
  en: "English",
  ar: "العربية",
  ja: "日本語",
  ko: "한국어",
  zh: "中文",
  es: "Español",
  fr: "Français",
  pt: "Português",
  "pt-br": "Português (BR)",
  id: "Bahasa Indonesia",
  ru: "Русский",
  de: "Deutsch",
  it: "Italiano",
  tr: "Türkçe",
  vi: "Tiếng Việt",
  th: "ไทย",
  uk: "Українська",
  bn: "বাংলা",
  pl: "Polski",
  other: "Other",
};

const langLabel = (code: string) => LANG_NAMES[code.toLowerCase()] ?? code.toUpperCase();

function SourceBadge({ src }: { src: SourceInfo }) {
  const [err, setErr] = useState(false);
  if (src.iconUrl && !err) {
    return (
      <img
        src={src.iconUrl}
        alt=""
        className="size-10 shrink-0 rounded-lg bg-m-high object-cover"
        onError={() => setErr(true)}
      />
    );
  }
  return (
    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-m-pill text-sm font-bold text-m-primary">
      {src.name.slice(0, 2).toUpperCase()}
    </div>
  );
}

// ============================================================================
// Extension Stores Screen (⋮ -> Extension stores)
// ============================================================================
function ExtensionStoresView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const {
    browseKind,
    setBrowseKind,
    extensionRepos,
    loadExtensionRepos,
    addExtensionRepo,
    deleteExtensionRepo,
    novelRepos,
    loadNovelRepos,
    addNovelRepo,
    deleteNovelRepo,
    showToast,
  } = useAppStore();
  const isNovels = browseKind === "novels";
  const stores = isNovels ? (novelRepos ?? []).map((r) => ({ ...r, discord: null })) : extensionRepos;
  const hint = t(isNovels ? "novelStoreHint" : "storeIndexHint");
  const [addOpen, setAddOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void loadExtensionRepos();
    void loadNovelRepos();
  }, [loadExtensionRepos, loadNovelRepos]);

  const submit = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setErr(null);
    try {
      await (isNovels ? addNovelRepo(trimmed) : addExtensionRepo(trimmed));
      setUrl("");
      setAddOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-m-text">{t("extensionStores")}</h1>
      </header>
      <KindTabs value={browseKind} onChange={setBrowseKind} />

      <div className="flex-1 overflow-y-auto p-4 pb-24">
        {stores.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-3xl text-m-muted">(・_・;)</p>
            <p className="text-sm text-m-muted">{t("noExtensionStores")}</p>
            <p className="max-w-md text-xs text-m-muted">{hint}</p>
          </div>
        ) : (
          <ul className="mx-auto max-w-3xl space-y-2">
            {stores.map((r) => (
              <li
                key={r.id}
                className="flex items-center gap-3 rounded-xl border border-m-overlay/5 bg-m-surface px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-m-text">{r.name}</p>
                  <p className="truncate text-xs text-m-muted select-text">{r.indexUrl}</p>
                </div>
                <div className="flex items-center gap-1">
                  {r.website && (
                    <a
                      href={r.website}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-primary"
                      title={r.website}
                    >
                      <Globe className="size-4" />
                    </a>
                  )}
                  {r.discord && (
                    <a
                      href={r.discord}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-primary"
                      title="Discord"
                    >
                      <MessageSquare className="size-4" />
                    </a>
                  )}
                  <button
                    onClick={() => {
                      void navigator.clipboard?.writeText(r.indexUrl).catch(() => {});
                      showToast(t("copiedUrl"));
                    }}
                    className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-text"
                    title="Copy URL"
                  >
                    <Copy className="size-4" />
                  </button>
                  <button
                    onClick={() => void (isNovels ? deleteNovelRepo(r.id) : deleteExtensionRepo(r.id))}
                    className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-error"
                    title={t("delete")}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Floating + Add FAB */}
      <button
        onClick={() => {
          setErr(null);
          setAddOpen(true);
        }}
        className="absolute bottom-6 end-6 flex items-center gap-2 rounded-2xl bg-m-primary px-5 py-3.5 text-sm font-semibold text-m-on-primary shadow-xl transition hover:bg-m-primary-alt"
      >
        <Plus className="size-5" />
        {t("add")}
      </button>

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl bg-m-high p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-m-text">{t("addExtensionStore")}</h2>
            <p className="mt-1 text-xs text-m-muted">{hint}</p>
            <label className="mt-4 block text-xs font-medium text-m-primary">{t("storeIndexUrl")}</label>
            <input
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submit();
                if (e.key === "Escape") setAddOpen(false);
              }}
              placeholder={`https://raw.githubusercontent.com/.../${isNovels ? "plugins.min.json" : "index.pb"}`}
              dir="ltr"
              className="mt-1.5 w-full rounded-xl border border-m-overlay/10 bg-m-bg px-3.5 py-2.5 text-sm text-m-text outline-none select-text focus:border-m-primary"
            />
            {err && <p className="mt-2 text-xs text-m-error">{err}</p>}
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setAddOpen(false)}
                className="rounded-full px-4 py-2 text-sm font-medium text-m-primary hover:bg-m-overlay/5"
              >
                {t("cancel")}
              </button>
              <button
                onClick={() => void submit()}
                disabled={submitting || !url.trim()}
                className="flex items-center gap-2 rounded-full bg-m-primary px-5 py-2 text-sm font-semibold text-m-on-primary hover:bg-m-primary-alt disabled:opacity-50"
              >
                {submitting && <Loader2 className="size-4 animate-spin" />}
                {t("add")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Sources Filter Screen
// ============================================================================
function SourcesFilterView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { sources, disabledLanguages, disabledSourceIds, toggleLanguageEnabled, toggleSourceEnabled } =
    useAppStore();

  const byLang = useMemo(() => {
    const map = new Map<string, SourceInfo[]>();
    for (const s of sources) {
      const list = map.get(s.lang);
      if (list) list.push(s);
      else map.set(s.lang, [s]);
    }
    return Array.from(map.entries());
  }, [sources]);

  return (
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-m-text">{t("sourcesFilter")}</h1>
      </header>
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-2xl space-y-6">
          {byLang.map(([lang, list]) => {
            const langEnabled = !disabledLanguages.includes(lang);
            return (
              <div key={lang} className="overflow-hidden rounded-xl border border-m-overlay/5 bg-m-surface">
                <div className="flex items-center justify-between border-b border-m-overlay/5 px-4 py-3">
                  <span className="text-sm font-semibold text-m-primary">{langLabel(lang)}</span>
                  <Switch checked={langEnabled} onChange={() => toggleLanguageEnabled(lang)} />
                </div>
                {langEnabled && (
                  <div className="divide-y divide-m-overlay/5">
                    {list.map((s) => {
                      const enabled = !disabledSourceIds.includes(s.id);
                      return (
                        <label
                          key={s.id}
                          className="flex cursor-pointer items-center justify-between px-4 py-2.5 hover:bg-m-overlay/5"
                        >
                          <div className="flex items-center gap-3">
                            <SourceBadge src={s} />
                            <span className="text-sm text-m-text">{s.isLocal ? t("localSource") : s.name}</span>
                          </div>
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => toggleSourceEnabled(s.id)}
                            className="size-4 accent-m-primary"
                          />
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Global Search View
// ============================================================================
function GlobalSearchView({
  initialQuery = "",
  migrate,
  onBack,
}: {
  initialQuery?: string;
  migrate?: MigrateSource;
  onBack: () => void;
}) {
  const t = useT();
  const {
    pinnedSourceIds,
    globalSearch,
    openRemoteManga,
    setGlobalSearchQuery,
    setGlobalSearchChip,
    setGlobalSearchScroll,
    runGlobalSearch,
    hideInLibraryItems,
    language,
  } = useAppStore();
  const { query, submittedQuery, chip, rows, scrollTop, runId } = globalSearch;
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastScroll = useRef(scrollTop);
  const mountedRunId = useRef(runId);
  const [target, setTarget] = useState<RemoteMangaItem | null>(null);

  // Migrate passes a title in: search it once. Coming Back from a manga keeps the same
  // initialQuery, which already matches submittedQuery, so nothing is re-fetched.
  useEffect(() => {
    const q = initialQuery.trim();
    if (q && q !== submittedQuery) void runGlobalSearch(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  // Restore the scroll position before paint; save it when leaving (e.g. opening a manga).
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = lastScroll.current;
    return () => {
      // Skip when Back already cleared the search; otherwise remember where we were.
      if (useAppStore.getState().globalSearch.rows.length > 0) setGlobalSearchScroll(lastScroll.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new search (not the one we came Back to) starts again from the top.
  useEffect(() => {
    if (runId === mountedRunId.current) return;
    mountedRunId.current = runId;
    lastScroll.current = 0;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [runId]);

  const pendingCount = rows.filter((r) => r.status === "pending").length;
  const searching = pendingCount > 0;

  const displayed = useMemo(() => {
    const visible = rows.filter((r) => {
      if (chip === "pinned" && !pinnedSourceIds.includes(r.sourceId)) return false;
      if (chip === "hasResults" && (r.status !== "done" || r.items.length === 0)) return false;
      return true;
    });
    // Sources with results first, then still-loading ones, then empty/failed ones.
    const rank = (r: GlobalSearchRow) =>
      r.status === "done" && r.items.length > 0 ? 0 : r.status === "pending" ? 1 : 2;
    return visible
      .map((r, i) => ({ r, i }))
      .sort((x, y) => rank(x.r) - rank(y.r) || x.i - y.i)
      .map((x) => x.r);
  }, [rows, chip, pinnedSourceIds]);

  const chipBtn = (active: boolean) =>
    `rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
      active ? "bg-m-pill text-m-primary" : "bg-m-high text-m-muted hover:text-m-text"
    }`;

  return (
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <div className="flex flex-1 items-center gap-2 rounded-full bg-m-high px-4 py-1.5">
          <Search className="size-4 text-m-muted" />
          <input
            autoFocus={rows.length === 0}
            value={query}
            onChange={(e) => setGlobalSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void runGlobalSearch(query);
            }}
            placeholder={t("globalSearch")}
            className="flex-1 bg-transparent text-sm text-m-text outline-none select-text placeholder:text-m-muted"
          />
          {query && (
            <button
              onClick={() => setGlobalSearchQuery("")}
              className="rounded-full p-0.5 text-m-muted hover:text-m-text"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        <button
          onClick={() => void runGlobalSearch(query)}
          disabled={!query.trim()}
          className="rounded-full bg-m-primary px-4 py-1.5 text-xs font-semibold text-m-on-primary hover:bg-m-primary-alt disabled:opacity-50"
        >
          {t("search")}
        </button>
      </header>

      {migrate && (
        <p className="truncate border-b border-m-overlay/5 bg-m-pill/40 px-6 py-2 text-sm text-m-primary">
          {t("migrateFrom")} <span className="font-semibold">{migrate.title}</span>
        </p>
      )}
      {migrate && target && <MigrateDialog from={migrate} target={target} onClose={() => setTarget(null)} />}

      <div className="flex items-center gap-2 border-b border-m-overlay/5 px-6 py-2.5">
        <button onClick={() => setGlobalSearchChip("pinned")} className={chipBtn(chip === "pinned")}>
          {t("pinned")}
        </button>
        <button onClick={() => setGlobalSearchChip("all")} className={chipBtn(chip === "all")}>
          {t("all")}
        </button>
        <button onClick={() => setGlobalSearchChip("hasResults")} className={chipBtn(chip === "hasResults")}>
          {t("hasResults")}
        </button>
        {searching && (
          <span className="ms-auto flex items-center gap-1.5 text-xs text-m-muted">
            <Loader2 className="size-3.5 animate-spin text-m-primary" />
            {rows.length - pendingCount}/{rows.length}
          </span>
        )}
      </div>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          lastScroll.current = e.currentTarget.scrollTop;
        }}
        className="flex-1 overflow-y-auto p-6"
      >
        {displayed.length === 0 ? (
          searching ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="size-6 animate-spin text-m-primary" />
            </div>
          ) : (
            <p className="pt-16 text-center text-sm text-m-muted">{submittedQuery ? t("noResults") : ""}</p>
          )
        ) : (
          <div className="space-y-6">
            {displayed.map((r) => (
              <section key={r.sourceId}>
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-m-text">{r.sourceName}</h3>
                    <p className="text-xs text-m-muted">{langLabel(r.lang)}</p>
                  </div>
                  {r.status === "pending" ? (
                    <Loader2 className="size-4 animate-spin text-m-primary" />
                  ) : (
                    <span className="text-xs text-m-muted">{r.items.length}</span>
                  )}
                </div>
                {r.status === "pending" ? null : r.error ? (
                  <p className="text-xs text-m-error">
                    {localizeError(language, r.error)}
                    {isCloudflareError(r.error) && (
                      <button onClick={openCloudflareSettings} className="ms-2 font-medium text-m-primary hover:underline">
                        {t("openSettings")}
                      </button>
                    )}
                  </p>
                ) : r.items.length === 0 ? (
                  <p className="text-xs text-m-muted">{t("noResults")}</p>
                ) : (
                  <div className="flex gap-3 overflow-x-auto pb-2">
                    {r.items.filter((item) =>
                      migrate
                        ? item.sourceId !== migrate.sourceId || item.url !== migrate.url
                        : !hideInLibraryItems || !item.inLibrary,
                    ).map((item) => (
                      <button
                        key={item.url}
                        onClick={() => (migrate ? setTarget(item) : void openRemoteManga(item.sourceId, item.url))}
                        className="group relative w-32 shrink-0 overflow-hidden rounded-[12px] bg-m-surface text-start hover:ring-1 hover:ring-m-primary"
                      >
                        <div className="relative aspect-[2/3] w-full bg-m-high">
                          {item.cover && (
                            <img src={getProxyUrl(item.cover, item.sourceId)} alt={item.title} className="h-full w-full object-cover" loading="lazy" />
                          )}
                          {item.inLibrary && (
                            <span className="absolute start-1.5 top-1.5 rounded bg-m-primary px-1.5 py-0.5 text-[10px] font-bold text-m-on-primary">
                              {t("inLibrary")}
                            </span>
                          )}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-2 pt-6">
                            <p className="line-clamp-2 text-xs font-medium text-white">{item.title}</p>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Single Source Browse View
// ============================================================================
function SourceBrowseView({
  source,
  initialMode,
  onBack,
}: {
  source: SourceInfo;
  initialMode: "popular" | "latest";
  onBack: () => void;
}) {
  const t = useT();
  const { m } = useM();
  const { openRemoteManga, importFolder, hideInLibraryItems, language, showToast } = useAppStore();
  const [mode, setMode] = useState<"popular" | "latest" | "search">(initialMode);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<RemoteMangaItem[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = async (m: "popular" | "latest" | "search", q: string, p: number) => {
    if (source.isLocal) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.browseSource(source.id, m, q || undefined, p);
      setItems((prev) => (p === 1 ? res : [...prev, ...res]));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setPage(1);
    void load(mode, query, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.id, mode]);

  // The WebView shared new cookies with the engine: try again if the source had failed.
  const retry = useRef<() => void>(() => {});
  retry.current = () => {
    if (err && !busy) void load(mode, query, page);
  };
  useEffect(() => {
    const off = listen("webview:cookies", () => retry.current());
    return () => void off.then((f) => f()).catch(() => {});
  }, []);

  const openWebView = async () => {
    try {
      const url = await api.getSourceWebUrl(source.id);
      if (url) await api.openWebviewWindow(url, source.name);
      else showToast(t("sourceNoWebUrl"));
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
  };

  if (source.isLocal) {
    return (
      <div className="flex h-full flex-col bg-m-bg">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
          <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </button>
          <h1 className="text-lg font-semibold text-m-text">{t("localSource")}</h1>
        </header>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="max-w-md text-sm text-m-muted">{t("emptyLibraryHint")}</p>
          <button
            onClick={() => void importFolder()}
            className="flex items-center gap-2 rounded-full bg-m-primary px-5 py-2.5 text-sm font-semibold text-m-on-primary hover:bg-m-primary-alt"
          >
            <FolderPlus className="size-4" />
            {t("importFolder")}
          </button>
        </div>
      </div>
    );
  }

  const chip = (active: boolean) =>
    `rounded-full px-4 py-1.5 text-xs font-semibold transition ${
      active ? "bg-m-pill text-m-primary" : "bg-m-high text-m-muted hover:text-m-text"
    }`;

  return (
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="truncate text-lg font-semibold text-m-text">{source.name}</h1>
        <div className="ms-auto flex items-center gap-2 rounded-full bg-m-high px-3 py-1">
          <Search className="size-4 text-m-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                setMode("search");
                setPage(1);
                void load("search", query, 1);
              }
            }}
            placeholder={t("search")}
            className="w-44 bg-transparent text-sm text-m-text outline-none select-text placeholder:text-m-muted"
          />
        </div>
        <button
          onClick={() => void openWebView()}
          title={m("action_open_in_web_view")}
          aria-label={m("action_open_in_web_view")}
          className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
        >
          <Globe className="size-5" />
        </button>
      </header>

      <div className="flex items-center gap-2 border-b border-m-overlay/5 px-6 py-2.5">
        <button onClick={() => setMode("popular")} className={chip(mode === "popular")}>
          {t("popular")}
        </button>
        <button onClick={() => setMode("latest")} className={chip(mode === "latest")}>
          {t("latest")}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {err && (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-m-error/10 p-3 text-sm text-m-error">
            <p className="min-w-0 flex-1 break-words">{localizeError(language, err)}</p>
            {isCloudflareError(err) && (
              <button onClick={openCloudflareSettings} className="font-medium text-m-primary hover:underline">
                {t("openSettings")}
              </button>
            )}
            <button
              onClick={() => void openWebView()}
              className="flex items-center gap-2 rounded-full bg-m-primary px-4 py-1.5 text-xs font-semibold text-m-on-primary hover:bg-m-primary-alt"
            >
              <Globe className="size-4" />
              {m("action_open_in_web_view")}
            </button>
          </div>
        )}
        {busy && items.length === 0 ? (
          <div className="flex h-48 items-center justify-center">
            <Loader2 className="size-6 animate-spin text-m-primary" />
          </div>
        ) : items.length === 0 ? (
          !err && <p className="pt-16 text-center text-sm text-m-muted">{t("noResults")}</p>
        ) : (
          <>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
              {items.filter((item) => !hideInLibraryItems || !item.inLibrary).map((item) => (
                <button
                  key={item.url}
                  onClick={() => void openRemoteManga(item.sourceId, item.url)}
                  className="group relative overflow-hidden rounded-[12px] bg-m-surface text-start hover:ring-1 hover:ring-m-primary"
                >
                  <div className="relative aspect-[2/3] w-full bg-m-high">
                    {item.cover && (
                      <img
                        src={getProxyUrl(item.cover, item.sourceId)}
                        alt={item.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    )}
                    {item.inLibrary && (
                      <span className="absolute start-2 top-2 rounded-md bg-m-primary px-1.5 py-0.5 text-[11px] font-bold text-m-on-primary">
                        {t("inLibrary")}
                      </span>
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2.5 pt-8">
                      <p className="line-clamp-2 text-xs font-medium text-white">{item.title}</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
            <div className="mt-6 flex justify-center">
              <button
                onClick={() => {
                  const next = page + 1;
                  setPage(next);
                  void load(mode, query, next);
                }}
                disabled={busy}
                className="rounded-full bg-m-high px-6 py-2 text-sm font-medium text-m-primary hover:bg-m-highest disabled:opacity-50"
              >
                {busy ? t("loading") : "Load more"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Main Browse Page (Sources | Extensions | Migrate)
// ============================================================================
export default function BrowsePage() {
  const { browseView, setBrowseView, loadSources, resetGlobalSearch } = useAppStore();

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  if (browseView.kind === "stores") {
    return <ExtensionStoresView onBack={() => setBrowseView({ kind: "tabs" })} />;
  }
  if (browseView.kind === "sourcesFilter") {
    return <SourcesFilterView onBack={() => setBrowseView({ kind: "tabs" })} />;
  }
  if (browseView.kind === "globalSearch") {
    return (
      <GlobalSearchView
        initialQuery={browseView.initialQuery}
        migrate={browseView.migrate}
        onBack={() => {
          resetGlobalSearch();
          setBrowseView({ kind: "tabs" });
        }}
      />
    );
  }
  if (browseView.kind === "source") {
    return (
      <SourceBrowseView
        source={browseView.source}
        initialMode={browseView.mode}
        onBack={() => setBrowseView({ kind: "tabs" })}
      />
    );
  }

  return <BrowseTabsView />;
}

function BrowseTabsView() {
  const t = useT();
  const { m } = useM();
  const {
    sources: rawSources,
    library: rawLibrary,
    browseTab,
    browseKind,
    setBrowseKind,
    language,
    pinnedSourceIds: rawPinned,
    disabledSourceIds: rawDisabledSrc,
    disabledLanguages: rawDisabledLangs,
    extensionsPayload,
    loading,
    setBrowseTab,
    setBrowseView,
    loadExtensions,
    novelRepos,
    loadNovelRepos,
    installExtension,
    uninstallExtension,
    updateExtension,
    updateAllExtensions,
    extensionOps,
    togglePinSource,
    toggleLanguageEnabled,
    showToast,
  } = useAppStore();

  const sources = rawSources ?? [];
  const library = rawLibrary ?? [];
  const pinnedSourceIds = rawPinned ?? [];
  const disabledSourceIds = rawDisabledSrc ?? [];
  const disabledLanguages = rawDisabledLangs ?? [];

  const [extSearchOpen, setExtSearchOpen] = useState(false);
  const [extQuery, setExtQuery] = useState("");
  const [extMenuOpen, setExtMenuOpen] = useState(false);
  const [extFilterOpen, setExtFilterOpen] = useState(false);
  const [selectedExt, setSelectedExt] = useState<ExtensionItem | null>(null);
  const [migrateSort, setMigrateSort] = useState<"alpha" | "count">("alpha");
  const [migrateAsc, setMigrateAsc] = useState(true);
  const [selectedMigrateSource, setSelectedMigrateSource] = useState<string | null>(null);

  useEffect(() => {
    if (browseTab !== "extensions") return;
    void loadExtensions();
    void loadNovelRepos();
  }, [browseTab, loadExtensions, loadNovelRepos]);

  // ---- Sources Tab Data ----
  const visibleSources = sources.filter(
    (s) => kindOf(s.id) === browseKind && !disabledLanguages.includes(s.lang) && !disabledSourceIds.includes(s.id),
  );
  const pinnedSources = visibleSources.filter((s) => pinnedSourceIds.includes(s.id));
  const groupedSources = useMemo(() => {
    const map = new Map<string, SourceInfo[]>();
    for (const s of visibleSources) {
      const k = s.isLocal ? "other" : s.lang;
      const list = map.get(k);
      if (list) list.push(s);
      else map.set(k, [s]);
    }
    return Array.from(map.entries());
  }, [visibleSources]);

  // ---- Extensions Tab Data ----
  const extQ = extQuery.trim().toLowerCase();
  const allowedWarnings = useAppStore((s) => s.allowedContentWarnings);
  const isNovels = browseKind === "novels";
  const filterExt = (e: ExtensionItem) =>
    e.isNovel === isNovels &&
    !disabledLanguages.includes(e.lang) &&
    allowedWarnings.includes(e.nsfw ? "nsfw" : e.isMixed ? "mixed" : "safe") && (!extQ || e.name.toLowerCase().includes(extQ) || e.lang.includes(extQ));
  const installedExts = (extensionsPayload?.installed ?? []).filter(filterExt);
  const updatableExts = installedExts.filter((e) => e.hasUpdate);
  const upToDateExts = installedExts.filter((e) => !e.hasUpdate);
  const extUpdateCount = (extensionsPayload?.installed ?? []).filter((e) => e.hasUpdate).length;
  const renderInstalledExt = (ext: ExtensionItem) => (
    <div
      key={ext.pkgName}
      className="flex items-center gap-3.5 px-6 py-2.5 hover:bg-m-surface"
    >
      <img
        src={ext.iconUrl}
        alt=""
        className="size-10 shrink-0 rounded-lg bg-m-high object-cover"
        onError={(e) => (e.currentTarget.style.visibility = "hidden")}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium text-m-text">{ext.name}</p>
          <span className="rounded bg-m-high px-1.5 py-0.5 text-[10px] text-m-muted">
            {ext.repoName}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-m-muted">
          <span>{langLabel(ext.lang)}</span>
          <span>{ext.versionName}</span>
          {ext.isMixed && (
            <span className="rounded bg-m-highest px-1.5 py-0.5 text-[10px] text-m-text">
              {t("mixed")}
            </span>
          )}
          {ext.nsfw && (
            <span className="rounded bg-m-error/15 px-1.5 py-0.5 text-[10px] font-semibold text-m-error">
              {t("nsfw18")}
            </span>
          )}
        </div>
      </div>
      {extensionOps[ext.pkgName] ? (
        <Loader2 className="m-2 size-4 animate-spin text-m-primary" />
      ) : (
        ext.hasUpdate && (
          <button
            onClick={() => void updateExtension(ext.pkgName)}
            className="rounded-full px-3 py-1.5 text-xs font-semibold text-m-primary hover:bg-m-primary/15"
          >
            {m("ext_update")}
          </button>
        )
      )}
      <button
        onClick={() => setSelectedExt(ext)}
        disabled={!!extensionOps[ext.pkgName]}
        className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-text disabled:opacity-40"
        title={t("settings")}
      >
        <Settings className="size-4" />
      </button>
    </div>
  );

  const availableExtsByLang = useMemo(() => {
    const map = new Map<string, ExtensionItem[]>();
    for (const e of (extensionsPayload?.available ?? []).filter(filterExt)) {
      const list = map.get(e.lang);
      if (list) list.push(e);
      else map.set(e.lang, [e]);
    }
    const groups = Array.from(map.entries());
    // Novel plugins come in many languages: the app's own first, then English.
    const rank = (lang: string) => (lang === language ? 0 : lang === "en" ? 1 : 2);
    return isNovels ? groups.sort((a, b) => rank(a[0]) - rank(b[0])) : groups;
  }, [extensionsPayload, extQ, disabledLanguages, allowedWarnings, browseKind, language]);

  const allExtLangs = useMemo(() => {
    const set = new Set<string>();
    for (const e of [...(extensionsPayload?.installed ?? []), ...(extensionsPayload?.available ?? [])]) {
      set.add(e.lang);
    }
    return Array.from(set);
  }, [extensionsPayload]);

  // ---- Migrate Tab Data ----
  const migrateGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of library) {
      counts.set(m.sourceId, (counts.get(m.sourceId) ?? 0) + 1);
    }
    const items = Array.from(counts.entries()).map(([sourceId, count]) => {
      const info = sources.find((s) => s.id === sourceId);
      return {
        sourceId,
        name: info ? (info.isLocal ? t("localSource") : info.name) : sourceId,
        lang: info?.lang ?? "other",
        count,
        info,
      };
    });
    items.sort((a, b) => {
      const cmp = migrateSort === "count" ? a.count - b.count : a.name.localeCompare(b.name);
      return migrateAsc ? cmp : -cmp;
    });
    return items;
  }, [library, sources, migrateSort, migrateAsc, t]);

  const tabs: { id: BrowseTab; label: string }[] = [
    { id: "sources", label: t("sources") },
    { id: "extensions", label: t("extensions") },
    { id: "migrate", label: t("migrate") },
  ];

  return (
    <div className="flex h-full flex-col bg-m-bg">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-m-overlay/5 px-6">
        {browseTab === "extensions" && extSearchOpen ? (
          <div className="flex flex-1 items-center gap-2 rounded-full bg-m-high px-4 py-1.5">
            <Search className="size-4 text-m-muted" />
            <input
              autoFocus
              value={extQuery}
              onChange={(e) => setExtQuery(e.target.value)}
              placeholder={t("search")}
              className="flex-1 bg-transparent text-sm text-m-text outline-none select-text placeholder:text-m-muted"
            />
            <button
              onClick={() => {
                setExtQuery("");
                setExtSearchOpen(false);
              }}
              className="rounded-full p-1 text-m-muted hover:text-m-text"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-m-text">{t("browse")}</h1>
            <div className="ms-auto flex items-center gap-1">
              {browseTab === "sources" && (
                <>
                  <button
                    onClick={() => setBrowseView({ kind: "globalSearch" })}
                    className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                    title={t("globalSearch")}
                  >
                    <Search className="size-5" />
                  </button>
                  <button
                    onClick={() => setBrowseView({ kind: "sourcesFilter" })}
                    className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                    title={t("sourcesFilter")}
                  >
                    <ListFilter className="size-5" />
                  </button>
                </>
              )}
              {browseTab === "extensions" && (
                <>
                  <button
                    onClick={() => setExtSearchOpen(true)}
                    className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                    title={t("search")}
                  >
                    <Search className="size-5" />
                  </button>
                  <button
                    onClick={() => void loadExtensions(true)}
                    disabled={loading}
                    className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                    title={t("refreshLibrary")}
                  >
                    <RefreshCw className={`size-5 ${loading ? "animate-spin text-m-primary" : ""}`} />
                  </button>
                  <div className="relative">
                    <button
                      onClick={() => setExtMenuOpen((v) => !v)}
                      className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                      aria-label="Extensions menu"
                    >
                      <MoreVertical className="size-5" />
                    </button>
                    {extMenuOpen && (
                      <>
                        <div className="fixed inset-0 z-20" onClick={() => setExtMenuOpen(false)} />
                        <div className="absolute end-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-xl border border-m-overlay/10 bg-m-high py-1 shadow-2xl">
                          <button
                            onClick={() => {
                              setExtMenuOpen(false);
                              setExtFilterOpen(true);
                            }}
                            className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
                          >
                            <ListFilter className="size-4 text-m-primary" />
                            {t("filter")}
                          </button>
                          <button
                            onClick={() => {
                              setExtMenuOpen(false);
                              setBrowseView({ kind: "stores" });
                            }}
                            className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
                          >
                            <Globe className="size-4 text-m-primary" />
                            {t("extensionStores")}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </header>

      {/* 3 Sub-Tabs: Sources | Extensions | Migrate */}
      <div className="grid shrink-0 grid-cols-3 border-b border-m-overlay/5 bg-m-bg">
        {tabs.map((tab) => {
          const active = browseTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setBrowseTab(tab.id)}
              className={`relative py-3 text-sm font-medium transition-colors ${
                active ? "text-m-primary" : "text-m-muted hover:text-m-text"
              }`}
            >
              {tab.label}
              {tab.id === "extensions" && extUpdateCount > 0 && (
                <span className="ms-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-m-primary px-1.5 text-[11px] font-semibold leading-5 text-m-on-primary">
                  {extUpdateCount}
                </span>
              )}
              {active && <span className="absolute inset-x-10 bottom-0 h-0.5 rounded-full bg-m-primary" />}
            </button>
          );
        })}
      </div>

      {browseTab !== "migrate" && <KindTabs value={browseKind} onChange={setBrowseKind} />}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto">
        {browseTab === "sources" && (
          <div className="pb-6">
            {isNovels && visibleSources.length === 0 && (
              <div className="flex h-64 flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-sm text-m-muted">{t("noNovelSources")}</p>
                <button
                  onClick={() => setBrowseTab("extensions")}
                  className="rounded-full bg-m-primary px-5 py-2 text-sm font-semibold text-m-on-primary hover:bg-m-primary-alt"
                >
                  {t("browseNovelPlugins")}
                </button>
              </div>
            )}
            {pinnedSources.length > 0 && (
              <section>
                <h2 className="px-6 pb-1 pt-4 text-xs font-semibold text-m-muted">{t("pinned")}</h2>
                {pinnedSources.map((s) => (
                  <SourceRow
                    key={`pin-${s.id}`}
                    source={s}
                    pinned
                    onOpen={(mode) => setBrowseView({ kind: "source", source: s, mode })}
                    onTogglePin={() => togglePinSource(s.id)}
                  />
                ))}
              </section>
            )}
            {groupedSources.map(([lang, list]) => (
              <section key={lang}>
                <h2 className="px-6 pb-1 pt-4 text-xs font-semibold text-m-muted">
                  {langLabel(lang)}
                </h2>
                {list.map((s) => (
                  <SourceRow
                    key={s.id}
                    source={s}
                    pinned={pinnedSourceIds.includes(s.id)}
                    onOpen={(mode) => setBrowseView({ kind: "source", source: s, mode })}
                    onTogglePin={() => togglePinSource(s.id)}
                  />
                ))}
              </section>
            ))}
          </div>
        )}

        {browseTab === "extensions" && (
          <div className="pb-8">
            {extensionsPayload?.errors && extensionsPayload.errors.length > 0 && (
              <div className="mx-6 mt-4 rounded-xl border border-m-error/30 bg-m-error/10 px-4 py-2.5 text-xs text-m-error">
                {extensionsPayload.errors.join(" · ")}
              </div>
            )}

            {isNovels && novelRepos?.length === 0 && installedExts.length > 0 && (
              <div className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-xl border border-m-primary/20 bg-m-surface px-4 py-3 text-xs text-m-muted">
                <span>{t("noNovelStores")}</span>
                <button
                  onClick={() => setBrowseView({ kind: "stores" })}
                  className="shrink-0 font-semibold text-m-primary hover:underline"
                >
                  {t("extensionStores")}
                </button>
              </div>
            )}
            {!isNovels && !extensionsPayload?.suwayomiConnected && (
              <div className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-xl border border-m-primary/20 bg-m-surface px-4 py-3 text-xs text-m-muted">
                <span>{t("suwayomiRequired")}</span>
                <button
                  onClick={() => setBrowseView({ kind: "stores" })}
                  className="shrink-0 font-semibold text-m-primary hover:underline"
                >
                  {t("extensionStores")}
                </button>
              </div>
            )}

            {loading && !extensionsPayload ? (
              <div className="flex h-48 items-center justify-center">
                <Loader2 className="size-6 animate-spin text-m-primary" />
              </div>
            ) : installedExts.length === 0 && availableExtsByLang.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-3xl text-m-muted">(・_・;)</p>
                <p className="text-sm text-m-muted">{t("noExtensionStores")}</p>
                <button
                  onClick={() => setBrowseView({ kind: "stores" })}
                  className="rounded-full bg-m-primary px-5 py-2 text-sm font-semibold text-m-on-primary hover:bg-m-primary-alt"
                >
                  {t("extensionStores")}
                </button>
              </div>
            ) : (
              <>
                {updatableExts.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 px-6 pb-1 pt-3">
                      <h2 className="flex-1 text-xs font-semibold text-m-muted">{m("ext_updates_pending")}</h2>
                      <button
                        onClick={() => void updateAllExtensions()}
                        disabled={(!isNovels && !extensionsPayload?.suwayomiConnected) || updatableExts.every((e) => !!extensionOps[e.pkgName])}
                        className="rounded-full bg-m-primary px-4 py-1.5 text-xs font-semibold text-m-on-primary hover:bg-m-primary-alt disabled:opacity-40"
                      >
                        {m("ext_update_all")}
                      </button>
                    </div>
                    {updatableExts.map(renderInstalledExt)}
                  </section>
                )}
                {upToDateExts.length > 0 && (
                  <section>
                    <h2 className="px-6 pb-1 pt-4 text-xs font-semibold text-m-muted">{t("installed")}</h2>
                    {upToDateExts.map(renderInstalledExt)}
                  </section>
                )}

                {availableExtsByLang.map(([lang, list]) => (
                  <section key={lang}>
                    <h2 className="px-6 pb-1 pt-4 text-xs font-semibold text-m-muted">{langLabel(lang)}</h2>
                    {list.map((ext) => (
                      <div
                        key={ext.pkgName}
                        className="flex items-center gap-3.5 px-6 py-2.5 hover:bg-m-surface"
                      >
                        <img
                          src={ext.iconUrl}
                          alt=""
                          loading="lazy"
                          className="size-10 shrink-0 rounded-lg bg-m-high object-cover"
                          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-m-text">{ext.name}</p>
                          <div className="flex items-center gap-2 text-xs text-m-muted">
                            <span>{langLabel(ext.lang)}</span>
                            <span>{ext.versionName}</span>
                            {ext.nsfw && (
                              <span className="rounded bg-m-error/15 px-1.5 py-0.5 text-[10px] font-semibold text-m-error">
                                {t("nsfw18")}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            if (!ext.isNovel && !extensionsPayload?.suwayomiConnected) {
                              showToast(t("suwayomiRequired"));
                              return;
                            }
                            void installExtension(ext.pkgName, ext.apkUrl);
                          }}
                          disabled={!!extensionOps[ext.pkgName]}
                          title={t("install")}
                          className="rounded-full p-2 text-m-primary hover:bg-m-primary/15 disabled:cursor-wait"
                        >
                          {extensionOps[ext.pkgName] ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Download className="size-4" />
                          )}
                        </button>
                      </div>
                    ))}
                  </section>
                ))}
              </>
            )}
          </div>
        )}

        {browseTab === "migrate" && (
          <div className="pb-6">
            <div className="flex items-center gap-2 px-6 py-3">
              <p className="flex-1 text-sm font-semibold text-m-muted">{t("selectSourceMigrate")}</p>
              <button
                onClick={() => setMigrateSort((s) => (s === "alpha" ? "count" : "alpha"))}
                className="rounded-full px-2.5 py-1 text-xs font-medium text-m-text hover:bg-m-overlay/5"
                title={t("sort")}
              >
                {migrateSort === "alpha" ? "A-Z" : "#"}
              </button>
              <button
                onClick={() => setMigrateAsc((a) => !a)}
                className="rounded-full p-1.5 text-m-text hover:bg-m-overlay/5"
                title={t("sort")}
              >
                {migrateAsc ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
              </button>
            </div>
            {migrateGroups.length === 0 ? (
              <p className="pt-16 text-center text-sm text-m-muted">{t("noMigrateSources")}</p>
            ) : (
              <div>
                {migrateGroups.map((g) => {
                  const expanded = selectedMigrateSource === g.sourceId;
                  const entries = expanded ? library.filter((m) => m.sourceId === g.sourceId) : [];
                  return (
                    <div key={g.sourceId}>
                      <button
                        onClick={() => setSelectedMigrateSource(expanded ? null : g.sourceId)}
                        className="flex w-full items-center gap-3.5 px-6 py-3 text-start hover:bg-m-surface"
                      >
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-m-pill text-sm font-bold text-m-primary">
                          {g.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-m-text">{g.name}</p>
                          <p className="text-xs text-m-muted">{langLabel(g.lang)}</p>
                        </div>
                        <span className="rounded-full bg-m-primary px-2.5 py-0.5 text-xs font-bold text-m-on-primary">
                          {g.count}
                        </span>
                      </button>
                      {expanded && (
                        <div className="border-y border-m-overlay/5 bg-m-surface/60 px-6 py-2">
                          {entries.map((m) => (
                            <div key={m.id} className="flex items-center justify-between py-2">
                              <span className="truncate text-sm text-m-text">{m.title}</span>
                              <button
                                onClick={() => setBrowseView({ kind: "globalSearch", initialQuery: m.title, migrate: m })}
                                className="flex items-center gap-1.5 rounded-full bg-m-pill px-3 py-1 text-xs font-medium text-m-primary hover:bg-m-primary/20"
                              >
                                <ArrowUpDown className="size-3.5" />
                                {t("migrate")}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Extension Language Filter Modal */}
      {extFilterOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setExtFilterOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-m-high p-5 shadow-2xl">
            <h3 className="mb-3 text-base font-semibold text-m-text">{t("filter")}</h3>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {allExtLangs.map((lang) => {
                const enabled = !disabledLanguages.includes(lang);
                return (
                  <label key={lang} className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-2 hover:bg-m-overlay/5">
                    <span className="text-sm text-m-text">{langLabel(lang)}</span>
                    <Switch checked={enabled} onChange={() => toggleLanguageEnabled(lang)} />
                  </label>
                );
              })}
            </div>
            <div className="mt-4 flex justify-end">
              <button onClick={() => setExtFilterOpen(false)} className="rounded-full px-4 py-1.5 text-sm font-medium text-m-primary">
                {t("confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Installed Extension Details Modal */}
      {selectedExt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setSelectedExt(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-m-high p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <img src={selectedExt.iconUrl} alt="" className="size-12 rounded-xl bg-m-bg" />
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-base font-semibold text-m-text">{selectedExt.name}</h3>
                <p className="truncate text-xs text-m-muted">
                  {selectedExt.pkgName} · {selectedExt.versionName}
                </p>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setSelectedExt(null)}
                className="rounded-full px-4 py-2 text-sm font-medium text-m-primary hover:bg-m-overlay/5"
              >
                {t("cancel")}
              </button>
              <button
                onClick={() => {
                  const pkg = selectedExt.pkgName;
                  setSelectedExt(null);
                  void uninstallExtension(pkg);
                }}
                disabled={!!extensionOps[selectedExt.pkgName]}
                className="rounded-full bg-m-error px-4 py-2 text-sm font-semibold text-m-bg disabled:opacity-50"
              >
                {t("uninstall")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SourceRow({
  source,
  pinned,
  onOpen,
  onTogglePin,
}: {
  source: SourceInfo;
  pinned: boolean;
  onOpen: (mode: "popular" | "latest") => void;
  onTogglePin: () => void;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-3.5 px-6 py-2.5 transition-colors hover:bg-m-surface">
      <button onClick={() => onOpen("popular")} className="flex min-w-0 flex-1 items-center gap-3.5 text-start">
        <SourceBadge src={source} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-m-text">
            {source.isLocal ? t("localSource") : source.name}
          </p>
          <p className="text-xs text-m-muted">{langLabel(source.lang)}</p>
        </div>
      </button>
      {!source.isLocal && (
        <button
          onClick={() => onOpen("latest")}
          className="rounded-full px-3 py-1.5 text-xs font-semibold text-m-primary hover:bg-m-primary/15"
        >
          {t("latest")}
        </button>
      )}
      <button
        onClick={onTogglePin}
        title={t("pinned")}
        className={`rounded-full p-2 transition hover:bg-m-overlay/5 ${
          pinned ? "text-m-primary" : "text-m-muted"
        }`}
      >
        <Pin className={`size-4 ${pinned ? "fill-current" : ""}`} />
      </button>
    </div>
  );
}

