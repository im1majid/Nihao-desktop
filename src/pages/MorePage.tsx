import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Check,
  ChevronRight,
  CloudOff,
  Code2,
  Compass,
  Database,
  Download,
  Edit3,
  EyeOff,
  Globe,
  HardDrive,
  HeartHandshake,
  HelpCircle,
  Info,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Tag,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import MihonLogo from "../components/MihonLogo";
import Switch from "../components/Switch";
import { api } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { FitMode, Language, LibrarySort, ReaderMode } from "../types/manga";

type SettingsSection =
  | "appearance"
  | "library"
  | "reader"
  | "downloads"
  | "tracking"
  | "browse"
  | "storage"
  | "security"
  | "advanced";

async function exportLibraryBackup() {
  const [library, categories] = await Promise.all([api.getLibrary(), api.getCategories()]);
  const payload = JSON.stringify({ exportedAt: new Date().toISOString(), library, categories }, null, 2);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mihon-desktop-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// Download Queue Sub-screen
// ============================================================================
function DownloadQueueView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { downloadQueue: rawQueue, clearDownloadQueue } = useAppStore();
  const downloadQueue = rawQueue ?? [];

  return (
    <div className="flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-[#E1E3E3]">{t("downloadQueue")}</h1>
        {downloadQueue.length > 0 && (
          <button
            onClick={clearDownloadQueue}
            className="ms-auto rounded-full px-3 py-1.5 text-xs font-medium text-[#4FD8EB] hover:bg-white/5"
          >
            {t("clearQueue")}
          </button>
        )}
      </header>
      {downloadQueue.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-4xl text-[#899391]">(╬ಠ益ಠ)</p>
          <p className="text-sm text-[#899391]">{t("noDownloads")}</p>
        </div>
      ) : (
        <ul className="flex-1 divide-y divide-white/5 overflow-y-auto p-4">
          {downloadQueue.map((d) => (
            <li key={d.chapterId} className="flex items-center justify-between px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[#E1E3E3]">{d.mangaTitle}</p>
                <p className="truncate text-xs text-[#899391]">{d.chapterName}</p>
              </div>
              <span className="rounded-full bg-[#18544E] px-2.5 py-0.5 text-xs text-[#4FD8EB]">{d.status}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ============================================================================
// Categories Sub-screen
// ============================================================================
function CategoriesView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { categories: rawCats, createCategory, deleteCategory, renameCategory } = useAppStore();
  const userCategories = (rawCats ?? []).filter((c) => c.id > 0);

  const [modalMode, setModalMode] = useState<{ kind: "create" } | { kind: "rename"; id: number; name: string } | null>(
    null,
  );
  const [nameInput, setNameInput] = useState("");

  const submit = async () => {
    const name = nameInput.trim();
    if (!name || !modalMode) return;
    if (modalMode.kind === "create") await createCategory(name);
    else await renameCategory(modalMode.id, name);
    setModalMode(null);
    setNameInput("");
  };

  return (
    <div className="relative flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-[#E1E3E3]">{t("editCategories")}</h1>
      </header>

      {userCategories.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-4xl text-[#899391]">ಠ_ಠ</p>
          <p className="max-w-sm text-sm text-[#899391]">{t("emptyCategoriesHint")}</p>
        </div>
      ) : (
        <ul className="mx-auto w-full max-w-2xl flex-1 space-y-2 overflow-y-auto p-6 pb-24">
          {userCategories.map((c) => (
            <li
              key={c.id}
              className="flex items-center gap-3 rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3"
            >
              <Tag className="size-4 shrink-0 text-[#4FD8EB]" />
              <span className="flex-1 text-sm font-medium text-[#E1E3E3]">{c.name}</span>
              <button
                onClick={() => {
                  setNameInput(c.name);
                  setModalMode({ kind: "rename", id: c.id, name: c.name });
                }}
                className="rounded-full p-2 text-[#899391] hover:bg-white/5 hover:text-[#E1E3E3]"
                title={t("rename")}
              >
                <Edit3 className="size-4" />
              </button>
              <button
                onClick={() => void deleteCategory(c.id)}
                className="rounded-full p-2 text-[#899391] hover:bg-white/5 hover:text-[#F28B82]"
                title={t("delete")}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <button
        onClick={() => {
          setNameInput("");
          setModalMode({ kind: "create" });
        }}
        className="absolute bottom-6 end-6 flex items-center gap-2 rounded-2xl bg-[#4FD8EB] px-5 py-3.5 text-sm font-semibold text-[#00363D] shadow-xl hover:bg-[#52E0C4]"
      >
        <Plus className="size-5" />
        {t("add")}
      </button>

      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#202626] p-6 shadow-2xl">
            <h2 className="text-base font-semibold text-[#E1E3E3]">
              {modalMode.kind === "create" ? t("newCategory") : t("rename")}
            </h2>
            <input
              autoFocus
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submit();
                if (e.key === "Escape") setModalMode(null);
              }}
              className="mt-4 w-full rounded-xl border border-white/10 bg-[#111414] px-3.5 py-2.5 text-sm text-[#E1E3E3] outline-none select-text focus:border-[#4FD8EB]"
            />
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setModalMode(null)}
                className="rounded-full px-4 py-2 text-sm font-medium text-[#4FD8EB] hover:bg-white/5"
              >
                {t("cancel")}
              </button>
              <button
                onClick={() => void submit()}
                disabled={!nameInput.trim()}
                className="rounded-full bg-[#4FD8EB] px-5 py-2 text-sm font-semibold text-[#00363D] hover:bg-[#52E0C4] disabled:opacity-50"
              >
                {t("confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Statistics Sub-screen
// ============================================================================
function StatisticsView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { libraryStats, loadLibraryStats } = useAppStore();

  useEffect(() => {
    void loadLibraryStats();
  }, [loadLibraryStats]);

  const fmtDuration = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const hrs = Math.floor(mins / 60);
    return hrs > 0 ? `${hrs}h ${mins % 60}m` : `${mins}m`;
  };

  const cards = libraryStats
    ? [
        { label: t("inLibraryTotal"), value: libraryStats.mangaCount },
        { label: t("chapters"), value: libraryStats.chapterCount },
        { label: t("chaptersRead"), value: libraryStats.readCount },
        { label: t("chaptersUnread"), value: libraryStats.unreadCount },
        { label: t("totalReadTime"), value: fmtDuration(libraryStats.totalReadDurationSecs) },
        { label: t("localManga"), value: libraryStats.localCount },
      ]
    : [];

  return (
    <div className="flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-[#E1E3E3]">{t("statistics")}</h1>
      </header>
      <div className="grid max-w-3xl grid-cols-2 gap-4 p-6 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-white/5 bg-[#1A1F1F] p-5">
            <p className="text-2xl font-bold text-[#4FD8EB]">{c.value}</p>
            <p className="mt-1 text-xs text-[#899391]">{c.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// Data & Storage Sub-screen
// ============================================================================
function DataStorageView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { libraryStats, loadLibraryStats, showToast } = useAppStore();

  useEffect(() => {
    void loadLibraryStats();
  }, [loadLibraryStats]);

  return (
    <div className="flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-[#E1E3E3]">{t("dataAndStorage")}</h1>
      </header>
      <div className="max-w-xl space-y-3 p-6">
        {libraryStats && (
          <div className="rounded-xl border border-white/5 bg-[#1A1F1F] p-4 text-xs text-[#899391]">
            {libraryStats.mangaCount} {t("inLibraryTotal")} · {libraryStats.chapterCount} {t("chapters")} · 128 MB LRU Cache
          </div>
        )}
        <button
          onClick={() => {
            void api
              .clearImageCache()
              .then(() => showToast(t("cacheCleared")))
              .catch((e) => showToast(String(e)));
          }}
          className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3.5 text-sm font-medium text-[#E1E3E3] hover:bg-[#202626]"
        >
          <span>{t("clearImageCache")}</span>
          <Trash2 className="size-4 text-[#4FD8EB]" />
        </button>
        <button
          onClick={() => {
            void exportLibraryBackup()
              .then(() => showToast("Backup exported"))
              .catch((e) => showToast(String(e)));
          }}
          className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3.5 text-sm font-medium text-[#E1E3E3] hover:bg-[#202626]"
        >
          <span>Export library backup (JSON)</span>
          <Download className="size-4 text-[#4FD8EB]" />
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// Settings Screen (Two-Pane Desktop Adaptation)
// ============================================================================
function SettingsView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const {
    language,
    setLanguage,
    defaultMode,
    setDefaultMode,
    defaultFit,
    setDefaultFit,
    downloadedOnly,
    setDownloadedOnly,
    incognitoMode,
    setIncognitoMode,
    librarySort,
    setLibrarySort,
    showUnreadBadge,
    setShowUnreadBadge,
    autoDownloadNewChapters,
    setAutoDownloadNewChapters,
    downloadAheadCount,
    setDownloadAheadCount,
    enableNsfw,
    setEnableNsfw,
    suwayomiUrl,
    suwayomiStatus,
    saveSuwayomiUrl,
    checkSuwayomi,
    clearHistory,
    setTab,
    setBrowseTab,
    setBrowseView,
    setMoreSection,
    showToast,
  } = useAppStore();

  const [section, setSection] = useState<SettingsSection>("appearance");
  const [urlDraft, setUrlDraft] = useState(suwayomiUrl);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void api
      .getSuwayomiUrl()
      .then((u) => setUrlDraft(u))
      .catch(() => {});
    void checkSuwayomi();
  }, [checkSuwayomi]);

  const sections: { id: SettingsSection; title: string; summary: string; Icon: ComponentType<{ className?: string }> }[] = [
    { id: "appearance", title: t("prefAppearance"), summary: t("prefAppearanceSummary"), Icon: Palette },
    { id: "library", title: t("prefLibrary"), summary: t("prefLibrarySummary"), Icon: BookOpen },
    { id: "reader", title: t("prefReader"), summary: t("prefReaderSummary"), Icon: Settings },
    { id: "downloads", title: t("prefDownloads"), summary: t("prefDownloadsSummary"), Icon: Download },
    { id: "tracking", title: t("prefTracking"), summary: t("prefTrackingSummary"), Icon: RefreshCw },
    { id: "browse", title: t("prefBrowse"), summary: t("prefBrowseSummary"), Icon: Compass },
    { id: "storage", title: t("dataAndStorage"), summary: t("prefBackupSummary"), Icon: Database },
    { id: "security", title: t("prefSecurity"), summary: t("prefSecuritySummary"), Icon: Shield },
    { id: "advanced", title: t("prefAdvanced"), summary: t("prefAdvancedSummary"), Icon: Code2 },
  ];

  const selectCls =
    "rounded-xl border border-white/10 bg-[#111414] px-3 py-2 text-sm text-[#E1E3E3] outline-none focus:border-[#4FD8EB]";

  const testAndSave = async () => {
    setTesting(true);
    try {
      await saveSuwayomiUrl(urlDraft);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-[#E1E3E3]">{t("settings")}</h1>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Left pane */}
        <nav className="w-72 shrink-0 space-y-1 overflow-y-auto border-e border-white/5 bg-[#1A1F1F]/60 p-2.5">
          {sections.map(({ id, title, summary, Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                onClick={() => setSection(id)}
                className={`flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-start transition ${
                  active ? "bg-[#18544E] text-[#4FD8EB]" : "text-[#E1E3E3] hover:bg-white/5"
                }`}
              >
                <Icon className="size-5 shrink-0 text-[#4FD8EB]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{title}</p>
                  <p className="truncate text-xs text-[#899391]">{summary}</p>
                </div>
              </button>
            );
          })}
        </nav>

        {/* Right pane */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-xl space-y-4">
            <h2 className="text-lg font-semibold text-[#4FD8EB]">
              {sections.find((s) => s.id === section)?.title}
            </h2>

            {section === "appearance" && (
              <>
                <label className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">{t("language")}</span>
                  <select className={selectCls} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                    <option value="en">English</option>
                    <option value="ar">العربية</option>
                  </select>
                </label>
                <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">Theme</span>
                  <span className="rounded-full bg-[#18544E] px-3 py-1 text-xs font-medium text-[#4FD8EB]">
                    Material 3 Dark Teal
                  </span>
                </div>
              </>
            )}

            {section === "library" && (
              <>
                <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <div>
                    <p className="text-sm text-[#E1E3E3]">{t("downloadedOnly")}</p>
                    <p className="text-xs text-[#899391]">{t("downloadedOnlySummary")}</p>
                  </div>
                  <Switch checked={downloadedOnly} onChange={setDownloadedOnly} />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">Show unread count badge</span>
                  <Switch checked={showUnreadBadge} onChange={setShowUnreadBadge} />
                </div>
                <label className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">{t("sort")}</span>
                  <select
                    className={selectCls}
                    value={librarySort}
                    onChange={(e) => setLibrarySort(e.target.value as LibrarySort)}
                  >
                    <option value="title">{t("sortAlpha")}</option>
                    <option value="unread">{t("sortUnread")}</option>
                    <option value="added">{t("sortAdded")}</option>
                  </select>
                </label>
                <button
                  onClick={() => setMoreSection("categories")}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm text-[#E1E3E3] hover:bg-[#202626]"
                >
                  <span>{t("editCategories")}</span>
                  <ChevronRight className="size-4 text-[#899391] rtl:rotate-180" />
                </button>
              </>
            )}

            {section === "reader" && (
              <>
                <label className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">{t("readerMode")}</span>
                  <select
                    className={selectCls}
                    value={defaultMode}
                    onChange={(e) => setDefaultMode(e.target.value as ReaderMode)}
                  >
                    <option value="webtoon">{t("webtoon")}</option>
                    <option value="rtl">{t("rtl")}</option>
                    <option value="ltr">{t("ltr")}</option>
                  </select>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">{t("fitMode")}</span>
                  <select
                    className={selectCls}
                    value={defaultFit}
                    onChange={(e) => setDefaultFit(e.target.value as FitMode)}
                  >
                    <option value="width">{t("fitWidth")}</option>
                    <option value="height">{t("fitHeight")}</option>
                    <option value="original">{t("fitOriginal")}</option>
                  </select>
                </label>
                <p className="rounded-xl border border-white/5 bg-[#1A1F1F] p-4 text-xs text-[#899391]">
                  {t("shortcuts")}
                </p>
              </>
            )}

            {section === "downloads" && (
              <>
                <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">Auto-download new chapters</span>
                  <Switch checked={autoDownloadNewChapters} onChange={setAutoDownloadNewChapters} />
                </div>
                <label className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">Download ahead while reading</span>
                  <select
                    className={selectCls}
                    value={downloadAheadCount}
                    onChange={(e) => setDownloadAheadCount(Number(e.target.value))}
                  >
                    <option value={0}>None</option>
                    <option value={2}>2 chapters</option>
                    <option value={3}>3 chapters</option>
                    <option value={5}>5 chapters</option>
                  </select>
                </label>
                <button
                  onClick={() => setMoreSection("downloads")}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm text-[#E1E3E3] hover:bg-[#202626]"
                >
                  <span>{t("downloadQueue")}</span>
                  <ChevronRight className="size-4 text-[#899391] rtl:rotate-180" />
                </button>
              </>
            )}

            {section === "tracking" && (
              <div className="space-y-2">
                {["MyAnimeList", "AniList", "Kitsu"].map((name) => (
                  <div
                    key={name}
                    className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3"
                  >
                    <span className="text-sm font-medium text-[#E1E3E3]">{name}</span>
                    <span className="rounded-full bg-[#202626] px-2.5 py-0.5 text-xs text-[#899391]">
                      Desktop tracker
                    </span>
                  </div>
                ))}
              </div>
            )}

            {section === "browse" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-white/5 bg-[#1A1F1F] p-4">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-[#E1E3E3]">{t("suwayomiServerUrl")}</label>
                    <span
                      className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        suwayomiStatus?.connected
                          ? "bg-[#18544E] text-[#4FD8EB]"
                          : "bg-[#F28B82]/15 text-[#F28B82]"
                      }`}
                    >
                      <span
                        className={`size-2 rounded-full ${
                          suwayomiStatus?.connected ? "bg-[#4FD8EB]" : "bg-[#F28B82]"
                        }`}
                      />
                      {suwayomiStatus?.connected ? t("suwayomiConnected") : t("suwayomiDisconnected")}
                    </span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input
                      value={urlDraft}
                      onChange={(e) => setUrlDraft(e.target.value)}
                      placeholder="http://127.0.0.1:4567"
                      className="flex-1 rounded-xl border border-white/10 bg-[#111414] px-3.5 py-2 text-sm text-[#E1E3E3] outline-none select-text focus:border-[#4FD8EB]"
                    />
                    <button
                      onClick={() => void testAndSave()}
                      disabled={testing}
                      className="flex items-center gap-2 rounded-xl bg-[#4FD8EB] px-4 py-2 text-sm font-semibold text-[#00363D] hover:bg-[#52E0C4] disabled:opacity-50"
                    >
                      {testing ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                      {t("save")}
                    </button>
                  </div>
                  {suwayomiStatus?.connected ? (
                    <p className="mt-2 text-xs text-[#899391]">
                      {suwayomiStatus.sourceCount} {t("sources")} · {suwayomiStatus.extensionCount} {t("installed")}
                      {suwayomiStatus.version ? ` · v${suwayomiStatus.version}` : ""}
                    </p>
                  ) : (
                    suwayomiStatus?.error && <p className="mt-2 text-xs text-[#899391]">{suwayomiStatus.error}</p>
                  )}
                </div>

                <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <span className="text-sm text-[#E1E3E3]">Show 18+ extensions</span>
                  <Switch checked={enableNsfw} onChange={setEnableNsfw} />
                </div>

                <button
                  onClick={() => {
                    setTab("browse");
                    setBrowseTab("extensions");
                    setBrowseView({ kind: "stores" });
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm text-[#E1E3E3] hover:bg-[#202626]"
                >
                  <span className="flex items-center gap-3">
                    <Globe className="size-4 text-[#4FD8EB]" />
                    {t("extensionStores")}
                  </span>
                  <ChevronRight className="size-4 text-[#899391] rtl:rotate-180" />
                </button>
              </div>
            )}

            {section === "storage" && (
              <div className="space-y-3">
                <button
                  onClick={() => {
                    void api
                      .clearImageCache()
                      .then(() => showToast(t("cacheCleared")))
                      .catch((e) => showToast(String(e)));
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm font-medium text-[#4FD8EB] hover:bg-[#202626]"
                >
                  <span>{t("clearImageCache")}</span>
                  <Trash2 className="size-4" />
                </button>
                <button
                  onClick={() => {
                    void exportLibraryBackup()
                      .then(() => showToast("Backup exported"))
                      .catch((e) => showToast(String(e)));
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm font-medium text-[#E1E3E3] hover:bg-[#202626]"
                >
                  <span>Export library backup (JSON)</span>
                  <Download className="size-4 text-[#4FD8EB]" />
                </button>
              </div>
            )}

            {section === "security" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3">
                  <div>
                    <p className="text-sm text-[#E1E3E3]">{t("incognitoMode")}</p>
                    <p className="text-xs text-[#899391]">{t("incognitoModeSummary")}</p>
                  </div>
                  <Switch checked={incognitoMode} onChange={setIncognitoMode} />
                </div>
                <button
                  onClick={() => {
                    void clearHistory().then(() => showToast(t("clearHistory")));
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm font-medium text-[#F28B82] hover:bg-[#202626]"
                >
                  <span>{t("clearHistory")}</span>
                  <Trash2 className="size-4" />
                </button>
              </div>
            )}

            {section === "advanced" && (
              <div className="space-y-3">
                <button
                  onClick={() => {
                    void api
                      .clearImageCache()
                      .then(() => showToast(t("cacheCleared")))
                      .catch((e) => showToast(String(e)));
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm font-medium text-[#4FD8EB] hover:bg-[#202626]"
                >
                  <span>{t("clearImageCache")}</span>
                  <Trash2 className="size-4" />
                </button>
                <button
                  onClick={() => {
                    localStorage.removeItem("mihon-desktop-settings");
                    showToast("UI preferences reset");
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-[#1A1F1F] px-4 py-3 text-sm font-medium text-[#E1E3E3] hover:bg-[#202626]"
                >
                  <span>Reset UI preferences</span>
                  <RefreshCw className="size-4 text-[#4FD8EB]" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Main More Page
// ============================================================================
export default function MorePage() {
  const t = useT();
  const {
    downloadedOnly,
    incognitoMode,
    downloadQueue: rawQueue,
    moreSection,
    setDownloadedOnly,
    setIncognitoMode,
    setMoreSection,
  } = useAppStore();

  const downloadQueue = rawQueue ?? [];

  if (moreSection === "downloads") return <DownloadQueueView onBack={() => setMoreSection("root")} />;
  if (moreSection === "categories") return <CategoriesView onBack={() => setMoreSection("root")} />;
  if (moreSection === "stats") return <StatisticsView onBack={() => setMoreSection("root")} />;
  if (moreSection === "storage") return <DataStorageView onBack={() => setMoreSection("root")} />;
  if (moreSection === "settings") return <SettingsView onBack={() => setMoreSection("root")} />;

  if (moreSection === "support" || moreSection === "about" || moreSection === "help") {
    const title =
      moreSection === "support" ? t("supportUs") : moreSection === "about" ? t("about") : t("help");
    return (
      <div className="flex h-full flex-col bg-[#111414]">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/5 px-4">
          <button onClick={() => setMoreSection("root")} className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5">
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </button>
          <h1 className="text-lg font-semibold text-[#E1E3E3]">{title}</h1>
        </header>
        <div className="max-w-lg space-y-4 p-6">
          <div className="flex items-center gap-4">
            <MihonLogo className="size-12 text-[#4FD8EB]" />
            <div>
              <p className="text-lg font-semibold text-[#E1E3E3]">Mihon Desktop</p>
              <p className="text-xs text-[#899391]">v0.1.0 · Tauri v2 + Rust</p>
            </div>
          </div>
          {moreSection === "support" ? (
            <p className="text-sm text-[#899391]">
              Support the official Mihon project at{" "}
              <a href="https://mihon.app/support" target="_blank" rel="noreferrer" className="text-[#4FD8EB] underline">
                mihon.app/support
              </a>
              .
            </p>
          ) : (
            <p className="text-sm text-[#899391]">{t("shortcuts")}</p>
          )}
        </div>
      </div>
    );
  }

  const navRow = (
    title: string,
    Icon: ComponentType<{ className?: string }>,
    onClick: () => void,
    subtitle?: string,
  ) => (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-4 px-6 py-3.5 text-start transition-colors hover:bg-[#1A1F1F]"
    >
      <Icon className="size-5 shrink-0 text-[#4FD8EB]" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-[#E1E3E3]">{title}</p>
        {subtitle && <p className="text-xs text-[#899391]">{subtitle}</p>}
      </div>
    </button>
  );

  return (
    <div className="h-full overflow-y-auto bg-[#111414]">
      <div className="mx-auto max-w-2xl pb-8">
        {/* Centered Mihon み Logo Header */}
        <div className="flex flex-col items-center justify-center border-b border-white/5 py-8">
          <MihonLogo className="size-16 text-[#E1E3E3]" />
        </div>

        {/* Toggles */}
        <div className="py-1">
          <div
            onClick={() => setDownloadedOnly(!downloadedOnly)}
            className="flex cursor-pointer items-center gap-4 px-6 py-3.5 hover:bg-[#1A1F1F]"
          >
            <CloudOff className="size-5 shrink-0 text-[#4FD8EB]" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#E1E3E3]">{t("downloadedOnly")}</p>
              <p className="text-xs text-[#899391]">{t("downloadedOnlySummary")}</p>
            </div>
            <Switch checked={downloadedOnly} onChange={setDownloadedOnly} ariaLabel={t("downloadedOnly")} />
          </div>

          <div
            onClick={() => setIncognitoMode(!incognitoMode)}
            className="flex cursor-pointer items-center gap-4 px-6 py-3.5 hover:bg-[#1A1F1F]"
          >
            <EyeOff className="size-5 shrink-0 text-[#4FD8EB]" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#E1E3E3]">{t("incognitoMode")}</p>
              <p className="text-xs text-[#899391]">{t("incognitoModeSummary")}</p>
            </div>
            <Switch checked={incognitoMode} onChange={setIncognitoMode} ariaLabel={t("incognitoMode")} />
          </div>
        </div>

        <hr className="border-white/5" />

        {/* Data / Management Rows */}
        <div className="py-1">
          {navRow(
            t("downloadQueue"),
            Download,
            () => setMoreSection("downloads"),
            downloadQueue.length > 0 ? `${downloadQueue.length}` : undefined,
          )}
          {navRow(t("categories"), Tag, () => setMoreSection("categories"))}
          {navRow(t("statistics"), BarChart3, () => setMoreSection("stats"))}
          {navRow(t("dataAndStorage"), HardDrive, () => setMoreSection("storage"))}
        </div>

        <hr className="border-white/5" />

        {/* Settings / Support / About / Help */}
        <div className="py-1">
          {navRow(t("settings"), Settings, () => setMoreSection("settings"))}
          {navRow(t("supportUs"), HeartHandshake, () => setMoreSection("support"))}
          {navRow(t("about"), Info, () => setMoreSection("about"))}
          {navRow(t("help"), HelpCircle, () => setMoreSection("help"))}
        </div>
      </div>
    </div>
  );
}
