import {
  ArrowLeft,
  Bookmark,
  BookmarkX,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronsDown,
  Circle,
  CircleAlert,
  Clock,
  Download,
  Filter,
  FlipHorizontal2,
  Globe,
  Heart,
  Hourglass,
  ListChecks,
  Loader2,
  MoreVertical,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TrackingSheet } from "../components/Tracking";
import { CheckboxRow, Dialog, Menu, MenuItem, RadioRow, TextButton, TriStateRow } from "../components/ui";
import type { TKey } from "../i18n";
import { countMissing, daysUntil, estimateSchedule } from "../lib/fetchInterval";
import { formatDate } from "../lib/format";
import { api, getCoverUrl } from "../lib/tauri";
import {
  DEFAULT_CHAPTER_SETTINGS,
  useAppStore,
  useM,
  useT,
  type ChapterSettings,
  type ChapterSort,
} from "../store/useAppStore";
import type { Chapter } from "../types/manga";
import { isNovelSource, kindOf } from "../lib/novel";
import { isExcludedScanlator, nextUnread, scanlatorsOf, sortChapters, visibleChapters } from "../lib/chapters";

type DownloadAction = 1 | 5 | 10 | 25 | "unread" | "bookmarked";


export default function MangaDetailPage() {
  const t = useT();
  const { m, mp } = useM();
  const store = useAppStore();
  const {
    detail,
    language,
    sources,
    refreshing,
    dateFormat,
    relativeTime,
    hideMissingChapters,
    defaultCategory,
    closeManga,
    openChapter,
    toggleFavorite,
    setMangaCategories,
    setChaptersRead,
    setChaptersBookmark,
    downloadChapters,
    downloadQueue,
    downloadsPaused,
    cancelDownloads,
    refreshManga,
    refreshDetail,
    chapterSettingsFor,
    setChapterSettings,
    showToast,
    setTab,
    setBrowseTab,
    setBrowseKind,
    setBrowseView,
    setMoreSection,
  } = store;

  const queue = useMemo(() => new Map(downloadQueue.map((d) => [d.chapterId, d])), [downloadQueue]);
  const [descExpanded, setDescExpanded] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const lastClicked = useRef<number | null>(null);
  const [menu, setMenu] = useState<"download" | "overflow" | null>(null);
  const [dialog, setDialog] = useState<"filter" | "categories" | "notes" | "interval" | "tracking" | null>(null);
  const [trackCount, setTrackCount] = useState(0);

  const mangaId = detail?.manga.id ?? -1;
  const isSuwayomi = !!detail?.manga.sourceId.startsWith("suwayomi:");
  const isNovel = isNovelSource(detail?.manga.sourceId);
  const canDownload = isSuwayomi || isNovel;

  const loadTrackCount = useCallback(() => {
    if (!isSuwayomi) return setTrackCount(0);
    api
      .getMangaTracking(mangaId)
      .then((d) => setTrackCount(d.records.length))
      .catch(() => setTrackCount(0));
  }, [isSuwayomi, mangaId]);

  useEffect(() => {
    setSelected(new Set());
  }, [mangaId]);

  const trackingRev = useAppStore((s) => s.trackingRev);
  useEffect(() => {
    loadTrackCount();
  }, [loadTrackCount, trackingRev]);

  const settings: ChapterSettings = detail ? chapterSettingsFor(detail.manga.id) : DEFAULT_CHAPTER_SETTINGS;
  const chapters = detail?.chapters ?? [];

  const visible = useMemo(() => visibleChapters(chapters, settings), [chapters, settings]);
  const scanlators = useMemo(() => scanlatorsOf(chapters), [chapters]);

  const schedule = useMemo(
    () => estimateSchedule(chapters, [2, 4, 5].includes(detail?.manga.status ?? 0)),
    [chapters, detail?.manga.status],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selected.size > 0 && !dialog) setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size, dialog]);

  if (!detail) return null;
  const { manga, categories = [] } = detail;
  const userCategories = categories.filter((c) => c.id > 0);
  const sourceName = sources.find((s) => s.id === manga.sourceId)?.name ?? (manga.sourceId === "local" ? "Local source" : manga.sourceId);
  // Mihon's Resume / Start: the next unread chapter of the list as shown (filters, excluded
  // scanlators and sort direction applied).
  const resume = nextUnread(visible, settings.sortDesc);
  const started = chapters.some((c) => c.read || c.lastPageRead > 0);
  const missing = countMissing(chapters.map((c) => c.chapterNumber));
  const filterActive =
    settings.downloaded !== 0 || settings.unread !== 0 || settings.bookmarked !== 0 || settings.excludedScanlators.length > 0;
  const selectionMode = selected.size > 0;
  const selectedChapters = chapters.filter((c) => selected.has(c.id));
  const fmt = (secs: number | null) => (secs ? formatDate(secs * 1000, dateFormat, relativeTime, language) : "");

  const toggleSelect = (c: Chapter, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && lastClicked.current !== null) {
        const a = visible.findIndex((x) => x.id === lastClicked.current);
        const b = visible.findIndex((x) => x.id === c.id);
        if (a >= 0 && b >= 0) {
          for (const x of visible.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x.id);
          return next;
        }
      }
      if (next.has(c.id)) next.delete(c.id);
      else next.add(c.id);
      return next;
    });
    lastClicked.current = c.id;
  };

  const onRowClick = (c: Chapter, e: React.MouseEvent) => {
    if (selectionMode || e.ctrlKey || e.metaKey || e.shiftKey) toggleSelect(c, e.shiftKey);
    else void openChapter(c);
  };

  const addToLibrary = async () => {
    const adding = !manga.favorite;
    await toggleFavorite(manga.id);
    if (!adding || userCategories.length === 0) return;
    if (defaultCategory === -1) setDialog("categories");
    else if (defaultCategory > 0 && userCategories.some((c) => c.id === defaultCategory))
      await setMangaCategories(manga.id, [defaultCategory]);
  };

  // Chapters in reading order (oldest first), for "next N" downloads.
  // Chapters from excluded scanlators are left out, as on Mihon.
  const readingOrder = sortChapters(
    chapters.filter((c) => !isExcludedScanlator(c, settings.excludedScanlators)),
    "source",
    false,
  );
  const runDownload = (action: DownloadAction) => {
    setMenu(null);
    const pending = readingOrder.filter((c) => !c.downloaded);
    const ids =
      action === "unread"
        ? pending.filter((c) => !c.read)
        : action === "bookmarked"
          ? pending.filter((c) => c.bookmark)
          : pending.filter((c) => !c.read).slice(0, action);
    void downloadChapters(ids.map((c) => c.id));
  };

  const webUrl = async () => {
    try {
      const url = await api.getMangaWebUrl(manga.id);
      if (!url) showToast(t("noWebUrl"));
      return url;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return null;
    }
  };

  const clearSelection = () => setSelected(new Set());
  const markPreviousRead = () => {
    const target = selectedChapters[0];
    const order = readingOrder.findIndex((c) => c.id === target.id);
    void setChaptersRead(readingOrder.slice(0, order).filter((c) => !c.read).map((c) => c.id), true);
    clearSelection();
  };

  return (
    <div className="relative flex h-full flex-col bg-m-bg">
      {/* Top app bar */}
      <header
        className={`z-20 flex h-16 shrink-0 items-center gap-1 px-2 ${selectionMode ? "bg-m-surface" : "bg-m-bg/90 backdrop-blur"}`}
      >
        {selectionMode ? (
          <>
            <IconBtn label={m("action_cancel")} onClick={clearSelection}>
              <X className="size-5" />
            </IconBtn>
            <span className="flex-1 px-2 text-lg text-m-text">{selected.size}</span>
            <IconBtn label={m("action_select_all")} onClick={() => setSelected(new Set(visible.map((c) => c.id)))}>
              <ListChecks className="size-5" />
            </IconBtn>
            <IconBtn
              label={m("action_select_inverse")}
              onClick={() => setSelected(new Set(visible.filter((c) => !selected.has(c.id)).map((c) => c.id)))}
            >
              <FlipHorizontal2 className="size-5" />
            </IconBtn>
          </>
        ) : (
          <>
            <IconBtn label={t("back")} onClick={closeManga}>
              <ArrowLeft className="size-5 rtl:rotate-180" />
            </IconBtn>
            <span className="min-w-0 flex-1 truncate px-2 text-lg text-m-text">{manga.title}</span>
            {canDownload && (
              <div className="relative">
                <IconBtn label={m("manga_download")} onClick={() => setMenu(menu === "download" ? null : "download")}>
                  <Download className="size-5" />
                </IconBtn>
                <Menu open={menu === "download"} onClose={() => setMenu(null)}>
                  {([1, 5, 10, 25] as const).map((n) => (
                    <MenuItem key={n} onClick={() => runDownload(n)}>
                      {mp("download_amount", n)}
                    </MenuItem>
                  ))}
                  <MenuItem onClick={() => runDownload("unread")}>{m("download_unread")}</MenuItem>
                  <MenuItem onClick={() => runDownload("bookmarked")}>{m("download_bookmarked")}</MenuItem>
                </Menu>
              </div>
            )}
            <IconBtn label={m("action_filter")} onClick={() => setDialog("filter")}>
              <Filter className={`size-5 ${filterActive ? "fill-current text-m-primary" : ""}`} />
            </IconBtn>
            <div className="relative">
              <IconBtn label={m("label_more")} onClick={() => setMenu(menu === "overflow" ? null : "overflow")}>
                <MoreVertical className="size-5" />
              </IconBtn>
              <Menu open={menu === "overflow"} onClose={() => setMenu(null)}>
                <MenuItem onClick={() => (setMenu(null), void refreshManga())}>{m("action_webview_refresh")}</MenuItem>
                {manga.favorite && (
                  <MenuItem onClick={() => (setMenu(null), setDialog("categories"))}>{m("action_edit_categories")}</MenuItem>
                )}
                {manga.favorite && (
                  <MenuItem
                    onClick={() => {
                      setMenu(null);
                      setTab("browse");
                      setBrowseTab("sources");
                      setBrowseView({ kind: "globalSearch", initialQuery: manga.title, migrate: manga });
                    }}
                  >
                    {m("action_migrate")}
                  </MenuItem>
                )}
                <MenuItem
                  onClick={() => {
                    setMenu(null);
                    void webUrl().then((url) => {
                      if (url) void navigator.clipboard.writeText(url).then(() => showToast(t("copiedToClipboard")));
                    });
                  }}
                >
                  {m("action_share")}
                </MenuItem>
                <MenuItem onClick={() => (setMenu(null), setDialog("notes"))}>{m("action_notes")}</MenuItem>
              </Menu>
            </div>
          </>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto pb-28">
        {/* Info header */}
        <div className="relative overflow-hidden">
          <img
            src={getCoverUrl(manga.id)}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-2xl"
            onError={(e) => (e.currentTarget.style.display = "none")}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent to-m-bg" />
          <div className="relative flex gap-5 px-6 pb-2 pt-2">
            <img
              src={getCoverUrl(manga.id)}
              alt={m("manga_cover")}
              draggable={false}
              className="aspect-[2/3] w-36 shrink-0 rounded-[8px] bg-m-high object-cover shadow-xl"
              onError={(e) => (e.currentTarget.style.visibility = "hidden")}
            />
            <div className="flex min-w-0 flex-1 flex-col justify-end gap-1 pb-1">
              <h1 className="text-2xl leading-tight text-m-text select-text">{manga.title || m("unknown_title")}</h1>
              <p className="text-sm text-m-muted">{manga.author || m("unknown_author")}</p>
              {manga.artist && manga.artist !== manga.author && <p className="text-sm text-m-muted">{manga.artist}</p>}
              <p className="text-sm text-m-muted">
                {t(`status${manga.status}` as TKey)} • {sourceName}
              </p>
              {manga.caughtUp && (
                <p className="flex items-center gap-1.5 text-sm font-medium text-m-primary" title={t("caughtUpHint")}>
                  <Check className="size-4" strokeWidth={3} />
                  {t("caughtUp")}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 4-button action row */}
        <div className="flex px-4 pt-2">
          <ActionButton
            active={manga.favorite}
            icon={<Heart className={`size-6 ${manga.favorite ? "fill-current" : ""}`} />}
            title={manga.favorite ? m("in_library") : m("add_to_library")}
            onClick={() => void addToLibrary()}
          />
          <ActionButton
            icon={<Hourglass className="size-6" />}
            title={
              schedule.nextUpdate === null
                ? m("not_applicable")
                : daysUntil(schedule.nextUpdate) === 0
                  ? m("manga_interval_expected_update_soon")
                  : mp("day", daysUntil(schedule.nextUpdate))
            }
            onClick={() => setDialog("interval")}
          />
          {!isNovel && (
            <ActionButton
              active={trackCount > 0}
              icon={trackCount > 0 ? <Check className="size-6" /> : <RefreshCw className="size-6" />}
              title={trackCount > 0 ? mp("num_trackers", trackCount) : m("manga_tracking_tab")}
              onClick={() => setDialog("tracking")}
            />
          )}
          {manga.sourceId !== "local" && (
            <ActionButton
              icon={<Globe className="size-6" />}
              title={m("action_web_view")}
              onClick={() =>
                void webUrl().then((url) => {
                  if (url) void api.openWebviewWindow(url, manga.title).catch((e) => showToast(e instanceof Error ? e.message : String(e)));
                })
              }
            />
          )}
        </div>

        {/* Description, genres, notes */}
        <div className="px-6 pt-3">
          <div className="relative cursor-pointer" onClick={() => setDescExpanded(!descExpanded)}>
            <p
              className={`whitespace-pre-line text-sm leading-relaxed text-m-muted select-text ${descExpanded ? "" : "line-clamp-3"}`}
            >
              {manga.description?.trim() || m("description_placeholder")}
            </p>
            <div className="flex justify-center">
              <ChevronsDown
                className={`size-5 text-m-text transition-transform ${descExpanded ? "rotate-180" : ""}`}
                aria-label={descExpanded ? m("manga_info_collapse") : m("manga_info_expand")}
              />
            </div>
          </div>
          {manga.notes && (
            <button
              onClick={() => setDialog("notes")}
              className="mt-2 w-full whitespace-pre-line rounded-xl bg-m-surface p-3 text-start text-sm text-m-text"
            >
              {manga.notes}
            </button>
          )}
          {manga.genres.length > 0 && (
            <div className={`mt-3 flex gap-1.5 ${descExpanded ? "flex-wrap" : "overflow-x-auto pb-1"}`}>
              {manga.genres.map((g) => (
                <button
                  key={g}
                  onClick={() => {
                    setTab("browse");
                    setBrowseTab("sources");
                    setBrowseKind(kindOf(manga.sourceId));
                    setBrowseView({ kind: "globalSearch", initialQuery: g });
                  }}
                  title={m("action_search")}
                  className="shrink-0 rounded-lg border border-m-overlay/15 px-2.5 py-1 text-xs text-m-text hover:bg-m-overlay/5"
                >
                  {g}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Chapter header */}
        <div className="flex items-center justify-between px-6 pb-1 pt-5">
          <span className="text-base text-m-text">
            {visible.length > 0 ? mp("manga_num_chapters", visible.length) : m("chapters")}
          </span>
          {!hideMissingChapters && missing > 0 && (
            <span className="text-sm text-m-error">{mp("missing_chapters", missing)}</span>
          )}
        </div>
        {chapters.length === 0 && <p className="px-6 py-4 text-sm text-m-muted">{t("noChapters")}</p>}

        <ul>
          {visible.map((c) => {
            const isSel = selected.has(c.id);
            const queued = queue.get(c.id);
            const title = settings.display === "number" ? m("display_mode_chapter", c.chapterNumber) : c.name;
            const position = isNovel ? `${c.lastPageRead}%` : m("chapter_progress", c.lastPageRead + 1);
            const progress = !c.read && c.lastPageRead > 0 ? position : null;
            return (
              <li
                key={c.id}
                onClick={(e) => onRowClick(c, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  toggleSelect(c, e.shiftKey);
                }}
                className={`group flex cursor-pointer items-center gap-3 px-6 py-2.5 ${isSel ? "bg-m-pill/60" : "hover:bg-m-surface"}`}
              >
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelect(c, e.shiftKey);
                  }}
                  className={`shrink-0 ${selectionMode ? "" : "hidden group-hover:block"}`}
                  aria-label={m("action_select_all")}
                >
                  <span
                    className={`flex size-5 items-center justify-center rounded-[4px] border-2 ${isSel ? "border-m-primary bg-m-primary" : "border-m-muted"}`}
                  >
                    {isSel && <Check className="size-4 text-m-on-primary" strokeWidth={3} />}
                  </span>
                </button>
                <div className={`min-w-0 flex-1 ${c.read ? "opacity-40" : ""}`}>
                  <p className="flex items-center gap-1.5 truncate text-sm text-m-text">
                    {!c.read && <Circle className="size-2 shrink-0 fill-m-primary text-m-primary" aria-label={m("unread")} />}
                    {c.bookmark && <Bookmark className="size-3.5 shrink-0 fill-m-primary text-m-primary" />}
                    <span className={`truncate ${c.bookmark ? "text-m-primary" : ""}`}>{title}</span>
                  </p>
                  <p className="truncate text-xs text-m-muted">
                    {[fmt(c.dateUpload), progress, c.scanlator].filter(Boolean).join(" • ")}
                  </p>
                </div>
                {canDownload && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (queued) void cancelDownloads([queued]);
                      else if (!c.downloaded) void downloadChapters([c.id]);
                    }}
                    title={
                      queued
                        ? `${t(queued.state === "error" ? "downloadFailed" : queued.state === "downloading" ? "downloading" : downloadsPaused ? "downloadsPaused" : "downloadWaiting")} (${m("action_cancel")})`
                        : c.downloaded
                          ? m("label_downloaded")
                          : m("action_download")
                    }
                    className="shrink-0 rounded-full p-1.5 text-m-muted hover:bg-m-overlay/10"
                  >
                    {queued?.state === "error" ? (
                      <CircleAlert className="size-5 text-m-error" />
                    ) : queued?.state === "downloading" ? (
                      <Loader2 className="size-5 animate-spin text-m-primary" />
                    ) : queued ? (
                      <Clock className="size-5 text-m-primary" />
                    ) : c.downloaded ? (
                      <CheckCircle2 className="size-5 text-m-text" />
                    ) : (
                      <Download className="size-5" />
                    )}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Resume / Start FAB */}
      {!selectionMode && resume && (
        <button
          onClick={() => void openChapter(resume)}
          className="absolute bottom-6 end-6 z-10 flex items-center gap-3 rounded-2xl bg-m-primary px-5 py-4 text-sm font-medium text-m-on-primary shadow-xl hover:opacity-90"
        >
          <Play className="size-5 fill-current rtl:rotate-180" />
          {started ? m("action_resume") : m("action_start")}
        </button>
      )}

      {/* Selection bottom action bar */}
      {selectionMode && (
        <div className="absolute inset-x-0 bottom-0 z-20 flex justify-center p-4">
          <div className="flex gap-1 rounded-2xl bg-m-highest p-2 shadow-2xl">
            {selectedChapters.some((c) => !c.bookmark) ? (
              <BarBtn label={m("action_bookmark")} onClick={() => (void setChaptersBookmark([...selected], true), clearSelection())}>
                <Bookmark className="size-5" />
              </BarBtn>
            ) : (
              <BarBtn label={m("action_remove_bookmark")} onClick={() => (void setChaptersBookmark([...selected], false), clearSelection())}>
                <BookmarkX className="size-5" />
              </BarBtn>
            )}
            {selectedChapters.some((c) => !c.read) ? (
              <BarBtn label={m("action_mark_as_read")} onClick={() => (void setChaptersRead([...selected], true), clearSelection())}>
                <CheckCheck className="size-5" />
              </BarBtn>
            ) : (
              <BarBtn label={m("action_mark_as_unread")} onClick={() => (void setChaptersRead([...selected], false), clearSelection())}>
                <Circle className="size-5" />
              </BarBtn>
            )}
            {selected.size === 1 && (
              <BarBtn label={m("action_mark_previous_as_read")} onClick={markPreviousRead}>
                <ChevronsDown className="size-5 rotate-180" />
              </BarBtn>
            )}
            {canDownload && selectedChapters.some((c) => !c.downloaded) && (
              <BarBtn
                label={m("action_download")}
                onClick={() => (void downloadChapters(selectedChapters.filter((c) => !c.downloaded).map((c) => c.id)), clearSelection())}
              >
                <Download className="size-5" />
              </BarBtn>
            )}
            {canDownload && selectedChapters.some((c) => c.downloaded) && (
              <BarBtn
                label={m("action_delete")}
                onClick={() => {
                  const ids = selectedChapters.filter((c) => c.downloaded).map((c) => c.id);
                  clearSelection();
                  void api
                    .deleteDownloadedChapters(ids)
                    .then(() => api.refreshDownloadState(manga.id))
                    .then(() => refreshDetail())
                    .catch((e) => showToast(String(e)));
                }}
              >
                <Trash2 className="size-5" />
              </BarBtn>
            )}
          </div>
        </div>
      )}

      {refreshing && (
        <div className="absolute start-1/2 top-20 z-30 -translate-x-1/2 rounded-full bg-m-highest p-2 shadow-xl rtl:translate-x-1/2">
          <Loader2 className="size-5 animate-spin text-m-primary" />
        </div>
      )}

      {dialog === "filter" && (
        <ChapterSettingsDialog
          mangaId={manga.id}
          scanlators={scanlators}
          showDownloaded={canDownload || manga.sourceId === "local"}
          settings={settings}
          onChange={(patch) => setChapterSettings(manga.id, patch)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "categories" && (
        <SetCategoriesDialog
          categories={userCategories}
          initial={manga.categoryIds}
          onEdit={() => {
            setDialog(null);
            closeManga();
            setTab("more");
            setMoreSection("categories");
          }}
          onClose={() => setDialog(null)}
          onConfirm={(ids) => {
            setDialog(null);
            void setMangaCategories(manga.id, ids);
          }}
        />
      )}
      {dialog === "notes" && (
        <NotesDialog
          initial={manga.notes}
          onClose={() => setDialog(null)}
          onSave={async (notes) => {
            setDialog(null);
            await api.setMangaNotes(manga.id, notes);
            await refreshDetail();
          }}
        />
      )}
      {dialog === "interval" && (
        <Dialog
          title={m("pref_library_update_smart_update")}
          onClose={() => setDialog(null)}
          actions={
            <>
              <TextButton onClick={() => setDialog(null)}>{m("action_cancel")}</TextButton>
              <TextButton onClick={() => setDialog(null)}>{m("action_ok")}</TextButton>
            </>
          }
        >
          <p className="text-m-text">
            {schedule.nextUpdate !== null
              ? m(
                  "manga_interval_expected_update",
                  mp("day", daysUntil(schedule.nextUpdate)),
                  mp("day", schedule.interval),
                )
              : m("manga_interval_expected_update_null")}
          </p>
        </Dialog>
      )}
      {dialog === "tracking" && (
        <TrackingSheet
          mangaId={manga.id}
          mangaTitle={manga.title}
          onClose={() => {
            setDialog(null);
            loadTrackCount();
          }}
        />
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className="rounded-full p-2.5 text-m-text hover:bg-m-overlay/10">
      {children}
    </button>
  );
}

function BarBtn({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={label}
      className="flex min-w-20 flex-col items-center gap-1 rounded-xl px-3 py-2 text-xs text-m-text hover:bg-m-overlay/10"
    >
      {children}
      <span className="max-w-28 truncate">{label}</span>
    </button>
  );
}

function ActionButton({
  icon,
  title,
  onClick,
  active = false,
}: {
  icon: ReactNode;
  title: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-1 flex-col items-center gap-1 rounded-xl py-2 text-xs hover:bg-m-overlay/5 ${
        active ? "text-m-primary" : "text-m-text/40"
      }`}
    >
      {icon}
      <span className="max-w-full truncate px-1">{title}</span>
    </button>
  );
}

/** Mihon's ChapterSettingsDialog: Filter / Sort / Display tabs plus an overflow menu. */
function ChapterSettingsDialog({
  mangaId,
  scanlators,
  showDownloaded,
  settings,
  onChange,
  onClose,
}: {
  mangaId: number;
  scanlators: string[];
  showDownloaded: boolean;
  settings: ChapterSettings;
  onChange: (patch: Partial<ChapterSettings>) => void;
  onClose: () => void;
}) {
  const { m } = useM();
  const { setPref, chapterSettings, library } = useAppStore();
  const [tab, setTab] = useState<"filter" | "sort" | "display">("filter");
  const [menuOpen, setMenuOpen] = useState(false);
  const [scanlatorDialog, setScanlatorDialog] = useState(false);
  // Only exclusions of scanlators this entry still has count (Mihon's scanlatorFilterActive).
  const scanlatorFilterActive = settings.excludedScanlators.some((s) => scanlators.includes(s));
  const [confirmDefault, setConfirmDefault] = useState(false);
  const [applyToLibrary, setApplyToLibrary] = useState(false);

  const sortItem = (sort: ChapterSort, label: string) => {
    const active = settings.sort === sort;
    return (
      <button
        key={sort}
        onClick={() => onChange(active ? { sortDesc: !settings.sortDesc } : { sort, sortDesc: true })}
        className="flex w-full items-center gap-4 px-6 py-3 text-start text-sm text-m-text hover:bg-m-overlay/5"
      >
        <span className="w-5 text-m-primary">{active ? (settings.sortDesc ? "↓" : "↑") : ""}</span>
        {label}
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onMouseDown={onClose}>
      <div onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-lg overflow-hidden rounded-t-[28px] bg-m-high pb-4 shadow-2xl sm:rounded-[28px]">
        <div className="flex items-center border-b border-m-overlay/10 pe-2">
          {(["filter", "sort", "display"] as const).map((id) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex-1 border-b-2 py-3.5 text-sm font-medium ${tab === id ? "border-m-primary text-m-primary" : "border-transparent text-m-muted"}`}
            >
              {m(id === "filter" ? "action_filter" : id === "sort" ? "action_sort" : "action_display")}
            </button>
          ))}
          <div className="relative">
            <button onClick={() => setMenuOpen(!menuOpen)} className="rounded-full p-2 text-m-text hover:bg-m-overlay/10" aria-label={m("label_more")}>
              <MoreVertical className="size-5" />
            </button>
            <Menu open={menuOpen} onClose={() => setMenuOpen(false)}>
              <MenuItem onClick={() => (setMenuOpen(false), setConfirmDefault(true))}>{m("set_chapter_settings_as_default")}</MenuItem>
              <MenuItem onClick={() => (setMenuOpen(false), onChange({ ...DEFAULT_CHAPTER_SETTINGS }))}>{m("action_reset")}</MenuItem>
            </Menu>
          </div>
        </div>
        <div className="pt-2">
          {tab === "filter" && (
            <>
              {showDownloaded && (
                <TriStateRow label={m("label_downloaded")} state={settings.downloaded} onChange={(downloaded) => onChange({ downloaded })} />
              )}
              <TriStateRow label={m("action_filter_unread")} state={settings.unread} onChange={(unread) => onChange({ unread })} />
              <TriStateRow label={m("action_filter_bookmarked")} state={settings.bookmarked} onChange={(bookmarked) => onChange({ bookmarked })} />
              {scanlators.length > 0 && (
                <button
                  onClick={() => setScanlatorDialog(true)}
                  className="flex w-full items-center gap-6 px-6 py-3 text-start text-sm text-m-text hover:bg-m-overlay/5"
                >
                  <Users className={`size-5 ${scanlatorFilterActive ? "text-m-primary" : "text-m-text"}`} />
                  {m("scanlator")}
                </button>
              )}
            </>
          )}
          {tab === "sort" && (
            <>
              {sortItem("source", m("sort_by_source"))}
              {sortItem("number", m("sort_by_number"))}
              {sortItem("upload", m("sort_by_upload_date"))}
            </>
          )}
          {tab === "display" && (
            <div className="px-4">
              <RadioRow label={m("show_title")} selected={settings.display === "title"} onClick={() => onChange({ display: "title" })} />
              <RadioRow label={m("show_chapter_number")} selected={settings.display === "number"} onClick={() => onChange({ display: "number" })} />
            </div>
          )}
        </div>
      </div>

      {scanlatorDialog && (
        <ScanlatorFilterDialog
          available={scanlators}
          excluded={settings.excludedScanlators}
          onClose={() => setScanlatorDialog(false)}
          onConfirm={(excludedScanlators) => onChange({ excludedScanlators })}
        />
      )}
      {confirmDefault && (
        <Dialog
          title={m("chapter_settings")}
          onClose={() => setConfirmDefault(false)}
          actions={
            <>
              <TextButton onClick={() => setConfirmDefault(false)}>{m("action_cancel")}</TextButton>
              <TextButton
                onClick={() => {
                  const { excludedScanlators: _skip, ...rest } = settings;
                  const defaults = { ...rest, excludedScanlators: [] };
                  setPref("chapterDefaults", defaults);
                  if (applyToLibrary) {
                    const next = { ...chapterSettings };
                    for (const entry of library) {
                      next[String(entry.id)] = { ...defaults, excludedScanlators: next[String(entry.id)]?.excludedScanlators ?? [] };
                    }
                    next[String(mangaId)] = settings;
                    setPref("chapterSettings", next);
                  }
                  setConfirmDefault(false);
                }}
              >
                {m("action_ok")}
              </TextButton>
            </>
          }
        >
          <p className="mb-3 text-m-text">{m("confirm_set_chapter_settings")}</p>
          <CheckboxRow label={m("also_set_chapter_settings_for_library")} checked={applyToLibrary} onChange={setApplyToLibrary} />
        </Dialog>
      )}
    </div>
  );
}

/** Mihon's ChangeCategoryDialog. */
function SetCategoriesDialog({
  categories,
  initial,
  onEdit,
  onClose,
  onConfirm,
}: {
  categories: { id: number; name: string }[];
  initial: number[];
  onEdit: () => void;
  onClose: () => void;
  onConfirm: (ids: number[]) => void;
}) {
  const { m } = useM();
  const [sel, setSel] = useState<number[]>(initial.filter((id) => id > 0));
  return (
    <Dialog
      title={m("action_move_category")}
      onClose={onClose}
      actions={
        <>
          <span className="me-auto">
            <TextButton onClick={onEdit}>
              <span className="flex items-center gap-1.5">
                <Pencil className="size-4" /> {m("action_edit")}
              </span>
            </TextButton>
          </span>
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <TextButton onClick={() => onConfirm(sel)}>{m("action_ok")}</TextButton>
        </>
      }
    >
      {categories.map((c) => (
        <CheckboxRow
          key={c.id}
          label={c.name}
          checked={sel.includes(c.id)}
          onChange={(v) => setSel(v ? [...sel, c.id] : sel.filter((x) => x !== c.id))}
        />
      ))}
    </Dialog>
  );
}

function NotesDialog({ initial, onClose, onSave }: { initial: string; onClose: () => void; onSave: (notes: string) => Promise<void> }) {
  const { m } = useM();
  const [text, setText] = useState(initial);
  return (
    <Dialog
      title={m("action_edit_notes")}
      onClose={onClose}
      wide
      actions={
        <>
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <TextButton onClick={() => void onSave(text)}>{m("action_save")}</TextButton>
        </>
      }
    >
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={m("notes_placeholder")}
        rows={10}
        className="w-full resize-y rounded-xl border border-m-overlay/15 bg-m-bg p-3 text-sm text-m-text outline-none select-text focus:border-m-primary"
      />
    </Dialog>
  );
}

/**
 * Mihon's ScanlatorFilterDialog: a checked row (teal box with an X) excludes that scanlator.
 * Changes apply on OK only.
 */
function ScanlatorFilterDialog({
  available,
  excluded,
  onClose,
  onConfirm,
}: {
  available: string[];
  excluded: string[];
  onClose: () => void;
  onConfirm: (excluded: string[]) => void;
}) {
  const { m } = useM();
  const [draft, setDraft] = useState<string[]>(() => excluded.filter((s) => available.includes(s)));
  const toggle = (s: string) => setDraft((d) => (d.includes(s) ? d.filter((x) => x !== s) : [...d, s]));
  return (
    <Dialog
      title={m("exclude_scanlators")}
      onClose={onClose}
      actions={
        available.length === 0 ? (
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
        ) : (
          <div className="flex w-full items-center gap-2">
            {draft.length === 0 ? (
              <TextButton onClick={() => setDraft([...available])}>{m("action_select_all")}</TextButton>
            ) : (
              <TextButton onClick={() => setDraft([])}>{m("action_reset")}</TextButton>
            )}
            <span className="flex-1" />
            <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
            <TextButton
              onClick={() => {
                // Keep exclusions of scanlators this entry no longer lists, as Mihon does.
                onConfirm([...excluded.filter((s) => !available.includes(s)), ...draft]);
                onClose();
              }}
            >
              {m("action_ok")}
            </TextButton>
          </div>
        )
      }
    >
      {available.length === 0 ? (
        <p className="text-m-text">{m("no_scanlators_found")}</p>
      ) : (
        <ul className="-mx-2">
          {available.map((s) => {
            const isExcluded = draft.includes(s);
            return (
              <li key={s}>
                <button
                  onClick={() => toggle(s)}
                  aria-pressed={isExcluded}
                  className="flex min-h-12 w-full items-center rounded-lg px-2 text-start text-sm text-m-text hover:bg-m-overlay/5"
                >
                  <span
                    className={`flex size-5 shrink-0 items-center justify-center rounded-[4px] border-2 ${
                      isExcluded ? "border-m-primary bg-m-primary" : "border-m-text"
                    }`}
                  >
                    {isExcluded && <X className="size-4 text-m-on-primary" strokeWidth={3} />}
                  </span>
                  <span className="ms-6 min-w-0 flex-1 break-words">{s}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
