import {
  ArrowLeft,
  BarChart3,
  CloudOff,
  Download,
  Edit3,
  EyeOff,
  HardDrive,
  HeartHandshake,
  HelpCircle,
  Info,
  Plus,
  Settings,
  Tag,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import MihonLogo from "../components/MihonLogo";
import SettingsPage from "./SettingsPage";
import Switch from "../components/Switch";
import { useAppStore, useT } from "../store/useAppStore";

// ============================================================================
// Download Queue Sub-screen
// ============================================================================
function DownloadQueueView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { downloadQueue: rawQueue, clearDownloadQueue } = useAppStore();
  const downloadQueue = rawQueue ?? [];

  return (
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-m-text">{t("downloadQueue")}</h1>
        {downloadQueue.length > 0 && (
          <button
            onClick={clearDownloadQueue}
            className="ms-auto rounded-full px-3 py-1.5 text-xs font-medium text-m-primary hover:bg-m-overlay/5"
          >
            {t("clearQueue")}
          </button>
        )}
      </header>
      {downloadQueue.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-4xl text-m-muted">(╬ಠ益ಠ)</p>
          <p className="text-sm text-m-muted">{t("noDownloads")}</p>
        </div>
      ) : (
        <ul className="flex-1 divide-y divide-m-overlay/5 overflow-y-auto p-4">
          {downloadQueue.map((d) => (
            <li key={d.chapterId} className="flex items-center justify-between px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-m-text">{d.mangaTitle}</p>
                <p className="truncate text-xs text-m-muted">{d.chapterName}</p>
              </div>
              <span className="rounded-full bg-m-pill px-2.5 py-0.5 text-xs text-m-primary">{d.status}</span>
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
    <div className="relative flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-m-text">{t("editCategories")}</h1>
      </header>

      {userCategories.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-4xl text-m-muted">ಠ_ಠ</p>
          <p className="max-w-sm text-sm text-m-muted">{t("emptyCategoriesHint")}</p>
        </div>
      ) : (
        <ul className="mx-auto w-full max-w-2xl flex-1 space-y-2 overflow-y-auto p-6 pb-24">
          {userCategories.map((c) => (
            <li
              key={c.id}
              className="flex items-center gap-3 rounded-xl border border-m-overlay/5 bg-m-surface px-4 py-3"
            >
              <Tag className="size-4 shrink-0 text-m-primary" />
              <span className="flex-1 text-sm font-medium text-m-text">{c.name}</span>
              <button
                onClick={() => {
                  setNameInput(c.name);
                  setModalMode({ kind: "rename", id: c.id, name: c.name });
                }}
                className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-text"
                title={t("rename")}
              >
                <Edit3 className="size-4" />
              </button>
              <button
                onClick={() => void deleteCategory(c.id)}
                className="rounded-full p-2 text-m-muted hover:bg-m-overlay/5 hover:text-m-error"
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
        className="absolute bottom-6 end-6 flex items-center gap-2 rounded-2xl bg-m-primary px-5 py-3.5 text-sm font-semibold text-m-on-primary shadow-xl hover:bg-m-primary-alt"
      >
        <Plus className="size-5" />
        {t("add")}
      </button>

      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-m-high p-6 shadow-2xl">
            <h2 className="text-base font-semibold text-m-text">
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
              className="mt-4 w-full rounded-xl border border-m-overlay/10 bg-m-bg px-3.5 py-2.5 text-sm text-m-text outline-none select-text focus:border-m-primary"
            />
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setModalMode(null)}
                className="rounded-full px-4 py-2 text-sm font-medium text-m-primary hover:bg-m-overlay/5"
              >
                {t("cancel")}
              </button>
              <button
                onClick={() => void submit()}
                disabled={!nameInput.trim()}
                className="rounded-full bg-m-primary px-5 py-2 text-sm font-semibold text-m-on-primary hover:bg-m-primary-alt disabled:opacity-50"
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
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-m-text">{t("statistics")}</h1>
      </header>
      <div className="grid max-w-3xl grid-cols-2 gap-4 p-6 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-m-overlay/5 bg-m-surface p-5">
            <p className="text-2xl font-bold text-m-primary">{c.value}</p>
            <p className="mt-1 text-xs text-m-muted">{c.label}</p>
          </div>
        ))}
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
    setSettingsSection,
  } = useAppStore();

  const downloadQueue = rawQueue ?? [];

  if (moreSection === "downloads") return <DownloadQueueView onBack={() => setMoreSection("root")} />;
  if (moreSection === "categories") return <CategoriesView onBack={() => setMoreSection("root")} />;
  if (moreSection === "stats") return <StatisticsView onBack={() => setMoreSection("root")} />;
  if (moreSection === "settings" || moreSection === "storage" || moreSection === "about")
    return <SettingsPage onBack={() => setMoreSection("root")} />;

  if (moreSection === "support" || moreSection === "help") {
    const title = moreSection === "support" ? t("supportUs") : t("help");
    return (
      <div className="flex h-full flex-col bg-m-bg">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-m-overlay/5 px-4">
          <button onClick={() => setMoreSection("root")} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </button>
          <h1 className="text-lg font-semibold text-m-text">{title}</h1>
        </header>
        <div className="max-w-lg space-y-4 p-6">
          <div className="flex items-center gap-4">
            <MihonLogo className="size-12 text-m-primary" />
            <div>
              <p className="text-lg font-semibold text-m-text">Mihon Desktop</p>
              <p className="text-xs text-m-muted">v0.1.0 · Tauri v2 + Rust</p>
            </div>
          </div>
          {moreSection === "support" ? (
            <p className="text-sm text-m-muted">
              Support the official Mihon project at{" "}
              <a href="https://mihon.app/support" target="_blank" rel="noreferrer" className="text-m-primary underline">
                mihon.app/support
              </a>
              .
            </p>
          ) : (
            <p className="text-sm text-m-muted">{t("shortcuts")}</p>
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
      className="flex w-full items-center gap-4 px-6 py-3.5 text-start transition-colors hover:bg-m-surface"
    >
      <Icon className="size-5 shrink-0 text-m-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-m-text">{title}</p>
        {subtitle && <p className="text-xs text-m-muted">{subtitle}</p>}
      </div>
    </button>
  );

  return (
    <div className="h-full overflow-y-auto bg-m-bg">
      <div className="mx-auto max-w-2xl pb-8">
        {/* Centered Mihon み Logo Header */}
        <div className="flex flex-col items-center justify-center border-b border-m-overlay/5 py-8">
          <MihonLogo className="size-16 text-m-text" />
        </div>

        {/* Toggles */}
        <div className="py-1">
          <div
            onClick={() => setDownloadedOnly(!downloadedOnly)}
            className="flex cursor-pointer items-center gap-4 px-6 py-3.5 hover:bg-m-surface"
          >
            <CloudOff className="size-5 shrink-0 text-m-primary" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-m-text">{t("downloadedOnly")}</p>
              <p className="text-xs text-m-muted">{t("downloadedOnlySummary")}</p>
            </div>
            <Switch checked={downloadedOnly} onChange={setDownloadedOnly} ariaLabel={t("downloadedOnly")} />
          </div>

          <div
            onClick={() => setIncognitoMode(!incognitoMode)}
            className="flex cursor-pointer items-center gap-4 px-6 py-3.5 hover:bg-m-surface"
          >
            <EyeOff className="size-5 shrink-0 text-m-primary" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-m-text">{t("incognitoMode")}</p>
              <p className="text-xs text-m-muted">{t("incognitoModeSummary")}</p>
            </div>
            <Switch checked={incognitoMode} onChange={setIncognitoMode} ariaLabel={t("incognitoMode")} />
          </div>
        </div>

        <hr className="border-m-overlay/5" />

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
          {navRow(t("dataAndStorage"), HardDrive, () => {
            setSettingsSection("data");
            setMoreSection("storage");
          })}
        </div>

        <hr className="border-m-overlay/5" />

        {/* Settings / Support / About / Help */}
        <div className="py-1">
          {navRow(t("settings"), Settings, () => {
            setSettingsSection("main");
            setMoreSection("settings");
          })}
          {navRow(t("supportUs"), HeartHandshake, () => setMoreSection("support"))}
          {navRow(t("about"), Info, () => {
            setSettingsSection("about");
            setMoreSection("about");
          })}
          {navRow(t("help"), HelpCircle, () => setMoreSection("help"))}
        </div>
      </div>
    </div>
  );
}
