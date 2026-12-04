import {
  ArrowDown,
  ArrowUp,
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
import MangaCard from "../components/MangaCard";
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
    setCategory,
    setSearch,
    setDownloadedOnly,
    setLibrarySort,
    toggleLibrarySortDir,
    setLibraryFilterUnread,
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

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = library.filter((m) => {
      if (selectedCategoryId !== null && !m.categoryIds.includes(selectedCategoryId)) return false;
      if (q && !m.title.toLowerCase().includes(q)) return false;
      if (libraryFilterUnread && m.unreadCount === 0) return false;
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
  }, [library, selectedCategoryId, searchQuery, libraryFilterUnread, downloadedOnly, librarySort, librarySortAsc]);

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
    <div className="relative flex h-full flex-col bg-[#111414]">
      {/* App Bar */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/5 bg-[#111414] px-6">
        {searchOpen ? (
          <div className="flex flex-1 items-center gap-2 rounded-full bg-[#202626] px-4 py-1.5">
            <Search className="size-4 text-[#899391]" />
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchLibrary")}
              className="flex-1 bg-transparent text-sm text-[#E1E3E3] outline-none select-text placeholder:text-[#899391]"
            />
            <button
              onClick={() => {
                setSearch("");
                setSearchOpen(false);
              }}
              className="rounded-full p-1 text-[#899391] hover:bg-white/5 hover:text-[#E1E3E3]"
              aria-label="Close search"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-[#E1E3E3]">{t("library")}</h1>
            <span className="rounded-full bg-[#202626] px-2.5 py-0.5 text-xs font-medium text-[#4FD8EB]">
              {visible.length}
            </span>
            <div className="ms-auto flex items-center gap-1">
              <button
                onClick={() => setSearchOpen(true)}
                className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5"
                title={t("search")}
              >
                <Search className="size-5" />
              </button>
              <button
                onClick={() => setFilterOpen(true)}
                className={`rounded-full p-2 hover:bg-white/5 ${
                  libraryFilterUnread || downloadedOnly ? "text-[#4FD8EB]" : "text-[#E1E3E3]"
                }`}
                title={t("filter")}
              >
                <ListFilter className="size-5" />
              </button>
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5"
                  aria-label="More options"
                >
                  <MoreVertical className="size-5" />
                </button>
                {menuOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                    <div className="absolute end-0 top-full z-30 mt-1 w-52 overflow-hidden rounded-xl border border-white/10 bg-[#202626] py-1 shadow-2xl">
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          void importFolder();
                        }}
                        disabled={loading}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-[#E1E3E3] hover:bg-white/5"
                      >
                        {loading ? <Loader2 className="size-4 animate-spin text-[#4FD8EB]" /> : <FolderPlus className="size-4 text-[#4FD8EB]" />}
                        {loading ? t("importing") : t("importFolder")}
                      </button>
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          void refreshLibrary();
                        }}
                        disabled={refreshing}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-[#E1E3E3] hover:bg-white/5"
                      >
                        <RefreshCw className={`size-4 text-[#4FD8EB] ${refreshing ? "animate-spin" : ""}`} />
                        {t("refreshLibrary")}
                      </button>
                      <button
                        onClick={openRandom}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-[#E1E3E3] hover:bg-white/5"
                      >
                        <Shuffle className="size-4 text-[#4FD8EB]" />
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
        <div className="flex flex-wrap items-center gap-4 border-b border-white/5 bg-[#18544E]/40 px-6 py-1.5 text-xs text-[#4FD8EB]">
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

      {/* Category Tabs (shown when user categories exist) */}
      {userCategories.length > 0 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/5 bg-[#111414] px-6">
          <button
            onClick={() => setCategory(null)}
            className={`relative shrink-0 px-4 py-3 text-sm font-medium transition-colors ${
              selectedCategoryId === null ? "text-[#4FD8EB]" : "text-[#899391] hover:text-[#E1E3E3]"
            }`}
          >
            {t("all")}
            {selectedCategoryId === null && (
              <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-[#4FD8EB]" />
            )}
          </button>
          {userCategories.map((c) => {
            const active = selectedCategoryId === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setCategory(c.id)}
                className={`relative shrink-0 px-4 py-3 text-sm font-medium transition-colors ${
                  active ? "text-[#4FD8EB]" : "text-[#899391] hover:text-[#E1E3E3]"
                }`}
              >
                {c.name}
                {active && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-[#4FD8EB]" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Cover Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        {library.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="text-4xl text-[#899391]">(・_・;)</p>
            <p className="text-base font-medium text-[#E1E3E3]">{t("emptyLibrary")}</p>
            <p className="max-w-md text-sm text-[#899391]">{t("emptyLibraryHint")}</p>
            <button
              onClick={importFolder}
              disabled={loading}
              className="mt-2 flex items-center gap-2 rounded-full bg-[#4FD8EB] px-5 py-2.5 text-sm font-semibold text-[#00363D] transition hover:bg-[#52E0C4] disabled:opacity-60"
            >
              {loading ? <Loader2 className="size-4 animate-spin" /> : <FolderPlus className="size-4" />}
              {loading ? t("importing") : t("importFolder")}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <p className="pt-20 text-center text-sm text-[#899391]">{t("noResults")}</p>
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
            className="flex h-full w-80 flex-col border-s border-white/10 bg-[#1A1F1F] p-5 shadow-2xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#E1E3E3]">
                {t("filter")} & {t("sort")}
              </h2>
              <button onClick={() => setFilterOpen(false)} className="rounded-full p-1 text-[#899391] hover:bg-white/5">
                <X className="size-5" />
              </button>
            </div>

            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#4FD8EB]">{t("filter")}</p>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-2.5 hover:bg-white/5">
              <span className="text-sm text-[#E1E3E3]">{t("unreadOnly")}</span>
              <input
                type="checkbox"
                checked={libraryFilterUnread}
                onChange={(e) => setLibraryFilterUnread(e.target.checked)}
                className="size-4 accent-[#4FD8EB]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-2.5 hover:bg-white/5">
              <span className="text-sm text-[#E1E3E3]">{t("downloadedOnly")}</span>
              <input
                type="checkbox"
                checked={downloadedOnly}
                onChange={(e) => setDownloadedOnly(e.target.checked)}
                className="size-4 accent-[#4FD8EB]"
              />
            </label>

            <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-[#4FD8EB]">{t("sort")}</p>
            <div className="space-y-1">
              {sortOptions.map((opt) => {
                const active = librarySort === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => (active ? toggleLibrarySortDir() : setLibrarySort(opt.id))}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm ${
                      active ? "bg-[#18544E] text-[#4FD8EB]" : "text-[#E1E3E3] hover:bg-white/5"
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
