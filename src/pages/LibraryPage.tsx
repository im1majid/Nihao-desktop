import {
  ArrowDown,
  ArrowUp,
  BookOpenText,
  CloudOff,
  EyeOff,
  FolderPlus,
  ListFilter,
  Loader2,
  MoreVertical,
  RefreshCw,
  Search,
  Shuffle,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import KindTabs from "../components/KindTabs";
import MangaCard from "../components/MangaCard";
import { kindOf } from "../lib/novel";
import { useAppStore, useT } from "../store/useAppStore";
import type { LibrarySort } from "../types/manga";

export default function LibraryPage() {
  const t = useT();
  const {
    library: rawLibrary,
    categories: rawCategories,
    selectedCategoryId,
    searchQuery,
    loading,
    refreshing,
    downloadedOnly,
    incognitoMode,
    librarySort,
    librarySortAsc,
    libraryFilterUnread,
    libraryFilterCaughtUp,
    libraryKind,
    setLibraryKind,
    setTab,
    setBrowseTab,
    setBrowseKind,
    setCategory,
    setSearch,
    setDownloadedOnly,
    setLibrarySort,
    toggleLibrarySortDir,
    setLibraryFilterUnread,
    setLibraryFilterCaughtUp,
    importFolder,
    refreshLibrary,
    openManga,
  } = useAppStore();

  const library = rawLibrary ?? [];
  const categories = rawCategories ?? [];

  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const userCategories = categories.filter((c) => c.id > 0);

  const counts = useMemo(() => {
    const novels = library.filter((m) => kindOf(m.sourceId) === "novels").length;
    return { comics: library.length - novels, novels };
  }, [library]);

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = library.filter((m) => {
      if (kindOf(m.sourceId) !== libraryKind) return false;
      if (selectedCategoryId !== null && !m.categoryIds.includes(selectedCategoryId)) return false;
      if (q && !m.title.toLowerCase().includes(q)) return false;
      if (libraryFilterUnread && m.unreadCount === 0) return false;
      if (libraryFilterCaughtUp && !m.caughtUp) return false;
      if (downloadedOnly && m.sourceId !== "local") return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (librarySort === "unread") cmp = a.unreadCount - b.unreadCount;
      else if (librarySort === "added") cmp = a.addedAt - b.addedAt;
      else cmp = a.title.localeCompare(b.title);
      return librarySortAsc ? cmp : -cmp;
    });
  }, [library, libraryKind, selectedCategoryId, searchQuery, libraryFilterUnread, libraryFilterCaughtUp, downloadedOnly, librarySort, librarySortAsc]);

  const sortOptions: { id: LibrarySort; label: string }[] = [
    { id: "title", label: t("sortAlpha") },
    { id: "unread", label: t("sortUnread") },
    { id: "added", label: t("sortAdded") },
  ];

  const openRandom = () => {
    setMenuOpen(false);
    if (visible.length === 0) return;
    const pick = visible[Math.floor(Math.random() * visible.length)];
    void openManga(pick.id);
  };

  return (
    <div className="relative flex h-full flex-col bg-m-bg">
      {/* App Bar */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-m-overlay/5 bg-m-bg px-6">
        {searchOpen ? (
          <div className="flex flex-1 items-center gap-2 rounded-full bg-m-high px-4 py-1.5">
            <Search className="size-4 text-m-muted" />
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchLibrary")}
              className="flex-1 bg-transparent text-sm text-m-text outline-none select-text placeholder:text-m-muted"
            />
            <button
              onClick={() => {
                setSearch("");
                setSearchOpen(false);
              }}
              className="rounded-full p-1 text-m-muted hover:bg-m-overlay/5 hover:text-m-text"
              aria-label="Close search"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-m-text">{t("library")}</h1>
            <span className="rounded-full bg-m-high px-2.5 py-0.5 text-xs font-medium text-m-primary">
              {visible.length}
            </span>
            <div className="ms-auto flex items-center gap-1">
              <button
                onClick={() => setSearchOpen(true)}
                className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                title={t("search")}
              >
                <Search className="size-5" />
              </button>
              <button
                onClick={() => setFilterOpen(true)}
                className={`rounded-full p-2 hover:bg-m-overlay/5 ${
                  libraryFilterUnread || libraryFilterCaughtUp || downloadedOnly ? "text-m-primary" : "text-m-text"
                }`}
                title={t("filter")}
              >
                <ListFilter className="size-5" />
              </button>
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  className="rounded-full p-2 text-m-text hover:bg-m-overlay/5"
                  aria-label="More options"
                >
                  <MoreVertical className="size-5" />
                </button>
                {menuOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                    <div className="absolute end-0 top-full z-30 mt-1 w-52 overflow-hidden rounded-xl border border-m-overlay/10 bg-m-high py-1 shadow-2xl">
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          void importFolder();
                        }}
                        disabled={loading}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
                      >
                        {loading ? <Loader2 className="size-4 animate-spin text-m-primary" /> : <FolderPlus className="size-4 text-m-primary" />}
                        {loading ? t("importing") : t("importFolder")}
                      </button>
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          void refreshLibrary();
                        }}
                        disabled={refreshing}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
                      >
                        <RefreshCw className={`size-4 text-m-primary ${refreshing ? "animate-spin" : ""}`} />
                        {t("refreshLibrary")}
                      </button>
                      <button
                        onClick={openRandom}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
                      >
                        <Shuffle className="size-4 text-m-primary" />
                        {t("openRandom")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </header>

      {/* Active Mode Banners */}
      {(downloadedOnly || incognitoMode) && (
        <div className="flex flex-wrap items-center gap-4 border-b border-m-overlay/5 bg-m-pill/40 px-6 py-1.5 text-xs text-m-primary">
          {downloadedOnly && (
            <span className="flex items-center gap-1.5">
              <CloudOff className="size-3.5" /> {t("downloadedOnly")}
            </span>
          )}
          {incognitoMode && (
            <span className="flex items-center gap-1.5">
              <EyeOff className="size-3.5" /> {t("incognitoMode")}
            </span>
          )}
        </div>
      )}

      {/* The library's two sections */}
      <KindTabs value={libraryKind} onChange={setLibraryKind} counts={counts} />

      {/* Category Tabs (shown when user categories exist) */}
      {userCategories.length > 0 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-m-overlay/5 bg-m-bg px-6">
          <button
            onClick={() => setCategory(null)}
            className={`relative shrink-0 px-4 py-3 text-sm font-medium transition-colors ${
              selectedCategoryId === null ? "text-m-primary" : "text-m-muted hover:text-m-text"
            }`}
          >
            {t("all")}
            {selectedCategoryId === null && (
              <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-m-primary" />
            )}
          </button>
          {userCategories.map((c) => {
            const active = selectedCategoryId === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setCategory(c.id)}
                className={`relative shrink-0 px-4 py-3 text-sm font-medium transition-colors ${
                  active ? "text-m-primary" : "text-m-muted hover:text-m-text"
                }`}
              >
                {c.name}
                {active && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-m-primary" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Cover Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        {libraryKind === "novels" && counts.novels === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <BookOpenText className="size-12 text-m-muted" />
            <p className="text-base font-medium text-m-text">{t("noNovels")}</p>
            <p className="max-w-md text-sm text-m-muted">{t("noNovelsHint")}</p>
            <button
              onClick={() => {
                setTab("browse");
                setBrowseTab("extensions");
                setBrowseKind("novels");
              }}
              className="mt-2 rounded-full bg-m-primary px-5 py-2.5 text-sm font-semibold text-m-on-primary transition hover:bg-m-primary-alt"
            >
              {t("browseNovelPlugins")}
            </button>
          </div>
        ) : counts[libraryKind] === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="text-4xl text-m-muted">(・_・;)</p>
            <p className="text-base font-medium text-m-text">{t("emptyLibrary")}</p>
            <p className="max-w-md text-sm text-m-muted">{t("emptyLibraryHint")}</p>
            <button
              onClick={importFolder}
              disabled={loading}
              className="mt-2 flex items-center gap-2 rounded-full bg-m-primary px-5 py-2.5 text-sm font-semibold text-m-on-primary transition hover:bg-m-primary-alt disabled:opacity-60"
            >
              {loading ? <Loader2 className="size-4 animate-spin" /> : <FolderPlus className="size-4" />}
              {loading ? t("importing") : t("importFolder")}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <p className="pt-20 text-center text-sm text-m-muted">{t("noResults")}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
            {visible.map((m) => (
              <MangaCard key={m.id} manga={m} onOpen={openManga} />
            ))}
          </div>
        )}
      </div>

      {/* Filter / Sort Drawer */}
      {filterOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/60" onClick={() => setFilterOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-80 flex-col border-s border-m-overlay/10 bg-m-surface p-5 shadow-2xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-base font-semibold text-m-text">
                {t("filter")} & {t("sort")}
              </h2>
              <button onClick={() => setFilterOpen(false)} className="rounded-full p-1 text-m-muted hover:bg-m-overlay/5">
                <X className="size-5" />
              </button>
            </div>

            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-m-primary">{t("filter")}</p>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-2.5 hover:bg-m-overlay/5">
              <span className="text-sm text-m-text">{t("unreadOnly")}</span>
              <input
                type="checkbox"
                checked={libraryFilterUnread}
                onChange={(e) => setLibraryFilterUnread(e.target.checked)}
                className="size-4 accent-m-primary"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-2.5 hover:bg-m-overlay/5">
              <span className="text-sm text-m-text">{t("caughtUp")}</span>
              <input
                type="checkbox"
                checked={libraryFilterCaughtUp}
                onChange={(e) => setLibraryFilterCaughtUp(e.target.checked)}
                className="size-4 accent-m-primary"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-2.5 hover:bg-m-overlay/5">
              <span className="text-sm text-m-text">{t("downloadedOnly")}</span>
              <input
                type="checkbox"
                checked={downloadedOnly}
                onChange={(e) => setDownloadedOnly(e.target.checked)}
                className="size-4 accent-m-primary"
              />
            </label>

            <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-m-primary">{t("sort")}</p>
            <div className="space-y-1">
              {sortOptions.map((opt) => {
                const active = librarySort === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => (active ? toggleLibrarySortDir() : setLibrarySort(opt.id))}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm ${
                      active ? "bg-m-pill text-m-primary" : "text-m-text hover:bg-m-overlay/5"
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && (librarySortAsc ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
