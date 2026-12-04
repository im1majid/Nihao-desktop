import { X } from "lucide-react";
import { useEffect } from "react";
import Sidebar from "./components/Sidebar";
import LibraryPage from "./pages/LibraryPage";
import { BrowsePage, HistoryPage, SettingsPage, UpdatesPage } from "./pages/ListPages";
import MangaDetailPage from "./pages/MangaDetailPage";
import ReaderPage from "./pages/ReaderPage";
import { useAppStore } from "./store/useAppStore";

export default function App() {
  const { language, reader, selectedMangaId, activeTab, error, clearError, loadLibrary, loadCategories } =
    useAppStore();

  // Keep <html dir/lang> in sync so Tailwind's logical/rtl: utilities follow the language.
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  useEffect(() => {
    void loadLibrary();
    void loadCategories();
  }, [loadLibrary, loadCategories]);

  // The reader takes the whole window (no sidebar).
  if (reader) {
    return (
      <div className="h-full">
        <ReaderPage />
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
      <SettingsPage />
    );

  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="relative min-w-0 flex-1">
        {main}
        <ErrorBanner error={error} onClose={clearError} />
      </main>
    </div>
  );
}

function ErrorBanner({ error, onClose }: { error: string | null; onClose: () => void }) {
  if (!error) return null;
  return (
    <div className="absolute bottom-4 start-1/2 z-50 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2.5 text-sm text-red-100 shadow-xl rtl:translate-x-1/2">
      <span className="select-text">{error}</span>
      <button onClick={onClose} className="rounded p-0.5 hover:bg-white/10" aria-label="Dismiss">
        <X className="size-4" />
      </button>
    </div>
  );
}

