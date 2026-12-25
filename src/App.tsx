import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { useEffect } from "react";
import EngineSetupScreen from "./components/EngineSetupScreen";
import ErrorBoundary from "./components/ErrorBoundary";
import { ConfirmHost } from "./components/ui";
import type { ReaderChanged, ReaderRequest } from "./lib/readerWindow";
import { useDiscordPresence } from "./lib/discordPresence";
import { isCloudflareError, localizeError, openCloudflareSettings } from "./lib/errors";
import { api } from "./lib/tauri";
import { t as translate } from "./i18n";
import { applyTheme } from "./theme/applyTheme";
import Sidebar from "./components/Sidebar";
import UpdateDialog from "./components/UpdateDialog";
import BrowsePage from "./pages/BrowsePage";
import HistoryPage from "./pages/HistoryPage";
import LibraryPage from "./pages/LibraryPage";
import MangaDetailPage from "./pages/MangaDetailPage";
import MorePage from "./pages/MorePage";
import ReaderPage from "./pages/ReaderPage";
import UpdatesPage from "./pages/UpdatesPage";
import { useAppStore, useT } from "./store/useAppStore";

export default function App() {
  const {
    language,
    reader,
    selectedMangaId,
    activeTab,
    browseView,
    moreSection,
    error,
    toast,
    clearError,
    clearToast,
    loadLibrary,
    loadCategories,
    closeReader,
    closeManga,
    setBrowseView,
    setMoreSection,
    loadLastLibraryUpdate,
    pollDownloads,
    refreshLibrary,
    themeId,
    themeMode,
    pureBlack,
    secureScreen,
    incognitoMode,
    libraryUpdateInterval,
  } = useAppStore();

  // Settings → Advanced → Discord Rich Presence (main window's reader).
  useDiscordPresence();

  // Keep <html dir/lang> in sync so Tailwind's logical/rtl: utilities follow the language.
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  useEffect(() => {
    void loadLibrary();
    void loadCategories();
    void loadLastLibraryUpdate();
    void pollDownloads();
    if (useAppStore.getState().autoClearChapterCache) void api.clearImageCache().catch(() => {});
  }, [loadLibrary, loadCategories, loadLastLibraryUpdate, pollDownloads]);

  // Theme (Settings → Appearance), following the OS when set to System.
  useEffect(() => {
    applyTheme(themeId, themeMode, pureBlack);
    if (themeMode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(themeId, themeMode, pureBlack);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeId, themeMode, pureBlack]);

  // Settings → Security and privacy → Secure screen.
  useEffect(() => {
    const on = secureScreen === "always" || (secureScreen === "incognito" && incognitoMode);
    void api.setSecureScreen(on).catch(() => {});
  }, [secureScreen, incognitoMode]);

  // Settings → Library → Automatic updates, while the app is open.
  useEffect(() => {
    if (libraryUpdateInterval <= 0) return;
    const check = () => {
      const { lastLibraryUpdate, refreshing } = useAppStore.getState();
      const due = !lastLibraryUpdate || Date.now() / 1000 - lastLibraryUpdate >= libraryUpdateInterval * 3600;
      if (due && !refreshing) void refreshLibrary();
    };
    // First check after a minute, once the library and Suwayomi have had time to load.
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, [libraryUpdateInterval, refreshLibrary]);

  // The pop-out reader window reports what reading changed, and can hand its chapter back.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offs = [
      listen<ReaderChanged>("reader:changed", (e) => {
        void useAppStore.getState().pollDownloads();
        if (e.payload.downloads) return;
        if (e.payload.tracking) useAppStore.setState((s) => ({ trackingRev: s.trackingRev + 1 }));
        clearTimeout(timer);
        timer = setTimeout(() => {
          const st = useAppStore.getState();
          if (st.detail?.manga.id === e.payload.mangaId) void st.refreshDetail();
          void st.loadLibrary();
          void st.loadHistory();
          void st.loadUpdates();
        }, 400);
      }),
      listen<ReaderRequest>("reader:dock", async (e) => {
        const { mangaId, chapterId, page } = e.payload;
        await useAppStore.getState().openManga(mangaId);
        const chapter = useAppStore.getState().detail?.chapters.find((c) => c.id === chapterId);
        if (chapter) await useAppStore.getState().openChapter(chapter, page);
        void getCurrentWindow()
          .setFocus()
          .catch(() => {});
      }),
      // A manga opened from its saved copy was refreshed from the source in the background.
      listen<number>("manga:refreshed", (e) => {
        const st = useAppStore.getState();
        if (st.detail?.manga.id === e.payload) void st.refreshDetail();
      }),
      listen<number>("downloads:changed", (e) => {
        const st = useAppStore.getState();
        void st.pollDownloads();
        if (st.detail?.manga.id === e.payload) void st.refreshDetail();
      }),
      listen<string>("webview:cookies-failed", (e) => {
        const st = useAppStore.getState();
        st.showToast(`${translate(st.language, "webviewCookiesFailed")}: ${e.payload}`);
      }),
    ];
    return () => {
      clearTimeout(timer);
      offs.forEach((off) => void off.then((f) => f()).catch(() => {}));
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => clearToast(), 2800);
    return () => clearTimeout(id);
  }, [toast, clearToast]);

  const resetKey = `${activeTab}:${selectedMangaId ?? ""}:${browseView.kind}:${moreSection}`;

  if (reader) {
    return (
      <div className="h-full bg-black">
        <ErrorBoundary resetKey={`reader:${reader.chapter.id}`} onReset={() => void closeReader()}>
          <ReaderPage />
        </ErrorBoundary>
        <ErrorBanner error={error} onClose={clearError} />
        <ConfirmHost />
      </div>
    );
  }

  const main =
    selectedMangaId !== null ? (
      <MangaDetailPage />
    ) : activeTab === "library" ? (
      <LibraryPage />
    ) : activeTab === "updates" ? (
      <UpdatesPage />
    ) : activeTab === "history" ? (
      <HistoryPage />
    ) : activeTab === "browse" ? (
      <BrowsePage />
    ) : (
      <MorePage />
    );

  return (
    <div className="flex h-full bg-m-bg">
      <Sidebar />
      <main className="relative min-w-0 flex-1">
        <ErrorBoundary
          resetKey={resetKey}
          onReset={() => {
            if (selectedMangaId !== null) closeManga();
            else if (activeTab === "browse") setBrowseView({ kind: "tabs" });
            else if (activeTab === "more") setMoreSection("root");
          }}
        >
          {main}
        </ErrorBoundary>
        <ErrorBanner error={error} onClose={clearError} />
        <ToastBanner toast={toast} />
        <ConfirmHost />
      </main>
      <EngineSetupScreen />
      <UpdateDialog />
    </div>
  );
}

function ErrorBanner({ error, onClose }: { error: string | null; onClose: () => void }) {
  const language = useAppStore((s) => s.language);
  const t = useT();
  if (!error) return null;
  return (
    <div className="absolute bottom-4 start-1/2 z-50 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-xl border border-m-error/40 bg-m-high px-4 py-2.5 text-sm text-m-error shadow-xl rtl:translate-x-1/2">
      <span className="select-text">{localizeError(language, error)}</span>
      {isCloudflareError(error) && (
        <button onClick={openCloudflareSettings} className="shrink-0 rounded-full px-2 py-1 font-medium text-m-primary hover:bg-m-overlay/10">
          {t("openSettings")}
        </button>
      )}
      <button onClick={onClose} className="rounded-full p-0.5 hover:bg-m-overlay/10" aria-label="Dismiss">
        <X className="size-4" />
      </button>
    </div>
  );
}

function ToastBanner({ toast }: { toast: string | null }) {
  if (!toast) return null;
  return (
    <div className="pointer-events-none absolute bottom-4 start-1/2 z-50 -translate-x-1/2 rounded-full bg-m-pill px-5 py-2 text-sm font-medium text-m-primary shadow-xl rtl:translate-x-1/2">
      {toast}
    </div>
  );
}
