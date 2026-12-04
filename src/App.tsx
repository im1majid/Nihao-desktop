import { X } from "lucide-react";
import { useEffect } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import Sidebar from "./components/Sidebar";
import BrowsePage from "./pages/BrowsePage";
import HistoryPage from "./pages/HistoryPage";
import LibraryPage from "./pages/LibraryPage";
import MangaDetailPage from "./pages/MangaDetailPage";
import MorePage from "./pages/MorePage";
import ReaderPage from "./pages/ReaderPage";
import UpdatesPage from "./pages/UpdatesPage";
import { useAppStore } from "./store/useAppStore";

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
  } = useAppStore();

  // Keep <html dir/lang> in sync so Tailwind's logical/rtl: utilities follow the language.
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  useEffect(() => {
    void loadLibrary();
    void loadCategories();
  }, [loadLibrary, loadCategories]);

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
    <div className="flex h-full bg-[#111414]">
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
      </main>
    </div>
  );
}

function ErrorBanner({ error, onClose }: { error: string | null; onClose: () => void }) {
  if (!error) return null;
  return (
    <div className="absolute bottom-4 start-1/2 z-50 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-xl border border-[#F28B82]/40 bg-[#202626] px-4 py-2.5 text-sm text-[#F28B82] shadow-xl rtl:translate-x-1/2">
      <span className="select-text">{error}</span>
      <button onClick={onClose} className="rounded-full p-0.5 hover:bg-white/10" aria-label="Dismiss">
        <X className="size-4" />
      </button>
    </div>
  );
}

function ToastBanner({ toast }: { toast: string | null }) {
  if (!toast) return null;
  return (
    <div className="pointer-events-none absolute bottom-4 start-1/2 z-50 -translate-x-1/2 rounded-full bg-[#18544E] px-5 py-2 text-sm font-medium text-[#4FD8EB] shadow-xl rtl:translate-x-1/2">
      {toast}
    </div>
  );
}
