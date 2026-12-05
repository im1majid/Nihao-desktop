import { create } from "zustand";
import { persist } from "zustand/middleware";
import { t, type TKey } from "../i18n";
import { api, pickLocalFolder } from "../lib/tauri";
import type {
  BrowseTab,
  Category,
  Chapter,
  DownloadItem,
  ExtensionRepo,
  ExtensionsPayload,
  FitMode,
  GlobalSearchResult,
  HistoryEntry,
  Language,
  LibrarySort,
  LibraryStats,
  MangaDetail,
  MangaWithCounts,
  NavTab,
  Page,
  ReaderMode,
  RemoteMangaItem,
  SourceInfo,
  SuwayomiStatus,
  UpdateEntry,
} from "../types/manga";

export type MoreSection =
  | "root"
  | "downloads"
  | "categories"
  | "stats"
  | "storage"
  | "settings"
  | "support"
  | "about"
  | "help";

export type BrowseView =
  | { kind: "tabs" }
  | { kind: "stores" }
  | { kind: "globalSearch"; initialQuery?: string }
  | { kind: "sourcesFilter" }
  | { kind: "source"; source: SourceInfo; mode: "popular" | "latest" };

export type GlobalSearchChip = "pinned" | "all" | "hasResults";

/** One source row in Global Search; `pending` rows render a spinner until that source answers. */
export interface GlobalSearchRow {
  sourceId: string;
  sourceName: string;
  lang: string;
  status: "pending" | "done" | "error";
  items: RemoteMangaItem[];
  error: string | null;
}

/**
 * Global Search lives in the store (not component state) so opening a manga and pressing Back
 * returns to the exact same results, filters and scroll position without re-fetching.
 */
export interface GlobalSearchState {
  query: string;
  submittedQuery: string;
  chip: GlobalSearchChip;
  rows: GlobalSearchRow[];
  scrollTop: number;
  /** Bumped per search so late answers from an older search are ignored. */
  runId: number;
}

export type ExtensionOp = "install" | "uninstall" | "update";

const emptyGlobalSearch = (): GlobalSearchState => ({
  query: "",
  submittedQuery: "",
  chip: "all",
  rows: [],
  scrollTop: 0,
  runId: 0,
});

interface ReaderState {
  chapter: Chapter;
  pages: Page[];
  page: number;
  mode: ReaderMode;
  fit: FitMode;
}

interface AppStore {
  // persisted settings
  language: Language;
  defaultMode: ReaderMode;
  defaultFit: FitMode;
  sidebarCollapsed: boolean;
  downloadedOnly: boolean;
  incognitoMode: boolean;
  pinnedSourceIds: string[];
  disabledSourceIds: string[];
  disabledLanguages: string[];
  librarySort: LibrarySort;
  librarySortAsc: boolean;
  libraryFilterUnread: boolean;
  suwayomiUrl: string;
  autoDownloadNewChapters: boolean;
  downloadAheadCount: number;
  showUnreadBadge: boolean;
  enableNsfw: boolean;

  // data
  library: MangaWithCounts[];
  categories: Category[];
  history: HistoryEntry[];
  updates: UpdateEntry[];
  sources: SourceInfo[];
  extensionRepos: ExtensionRepo[];
  extensionsPayload: ExtensionsPayload | null;
  suwayomiStatus: SuwayomiStatus | null;
  libraryStats: LibraryStats | null;
  lastLibraryUpdate: number | null;
  downloadQueue: DownloadItem[];
  globalSearch: GlobalSearchState;
  /** In-flight extension operations by pkgName; their buttons stay disabled until done. */
  extensionOps: Record<string, ExtensionOp>;

  // navigation / ui
  activeTab: NavTab;
  browseTab: BrowseTab;
  browseView: BrowseView;
  moreSection: MoreSection;
  selectedCategoryId: number | null;
  searchQuery: string;
  selectedMangaId: number | null;
  detail: MangaDetail | null;
  reader: ReaderState | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  toast: string | null;

  // setters
  setLanguage: (l: Language) => void;
  setDefaultMode: (m: ReaderMode) => void;
  setDefaultFit: (f: FitMode) => void;
  toggleSidebar: () => void;
  setDownloadedOnly: (v: boolean) => void;
  setIncognitoMode: (v: boolean) => void;
  togglePinSource: (id: string) => void;
  toggleSourceEnabled: (id: string) => void;
  toggleLanguageEnabled: (lang: string) => void;
  setLibrarySort: (s: LibrarySort) => void;
  toggleLibrarySortDir: () => void;
  setLibraryFilterUnread: (v: boolean) => void;
  setAutoDownloadNewChapters: (v: boolean) => void;
  setDownloadAheadCount: (n: number) => void;
  setShowUnreadBadge: (v: boolean) => void;
  setEnableNsfw: (v: boolean) => void;
  setTab: (t: NavTab) => void;
  setBrowseTab: (t: BrowseTab) => void;
  setBrowseView: (v: BrowseView) => void;
  setMoreSection: (s: MoreSection) => void;
  setCategory: (id: number | null) => void;
  setSearch: (q: string) => void;
  clearError: () => void;
  showToast: (msg: string) => void;
  clearToast: () => void;

  // async data actions
  loadLibrary: () => Promise<void>;
  loadCategories: () => Promise<void>;
  loadHistory: () => Promise<void>;
  loadUpdates: () => Promise<void>;
  loadSources: () => Promise<void>;
  loadLastLibraryUpdate: () => Promise<void>;
  loadLibraryStats: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  importFolder: () => Promise<void>;
  createCategory: (name: string) => Promise<void>;
  deleteCategory: (id: number) => Promise<void>;
  renameCategory: (id: number, name: string) => Promise<void>;
  toggleFavorite: (mangaId: number) => Promise<void>;
  setMangaCategories: (mangaId: number, ids: number[]) => Promise<void>;
  deleteHistoryEntry: (id: number) => Promise<void>;
  clearHistory: () => Promise<void>;
  queueDownload: (u: UpdateEntry) => void;
  clearDownloadQueue: () => void;

  // extensions & suwayomi
  loadExtensionRepos: () => Promise<void>;
  addExtensionRepo: (url: string) => Promise<void>;
  deleteExtensionRepo: (id: number) => Promise<void>;
  loadExtensions: () => Promise<void>;
  installExtension: (pkgName: string, apkUrl?: string) => Promise<void>;
  uninstallExtension: (pkgName: string) => Promise<void>;
  updateExtension: (pkgName: string) => Promise<void>;
  saveSuwayomiUrl: (url: string) => Promise<void>;
  checkSuwayomi: (url?: string) => Promise<SuwayomiStatus | null>;

  // global search
  setGlobalSearchQuery: (q: string) => void;
  setGlobalSearchChip: (c: GlobalSearchChip) => void;
  setGlobalSearchScroll: (top: number) => void;
  runGlobalSearch: (q: string) => Promise<void>;
  resetGlobalSearch: () => void;

  // manga & reader
  openManga: (id: number) => Promise<void>;
  openRemoteManga: (sourceId: string, mangaUrl: string) => Promise<void>;
  closeManga: () => void;
  refreshDetail: () => Promise<void>;
  openChapter: (chapter: Chapter) => Promise<void>;
  openAdjacentChapter: (delta: 1 | -1) => Promise<boolean>;
  closeReader: () => Promise<void>;
  setPage: (page: number) => void;
  setReaderMode: (m: ReaderMode) => void;
  setReaderFit: (f: FitMode) => void;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Slightly above the backend's 15s per-source timeout, in case the IPC call itself stalls. */
const CLIENT_SEARCH_TIMEOUT_MS = 17_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`Timed out after ${Math.round(ms / 1000)}s`)), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

export const useAppStore = create<AppStore>()(
  persist(
    (set, get) => {
      const guard = async (fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (e) {
          set({ error: errMsg(e) });
        }
      };

      /** Runs one extension action, ignoring repeat clicks while the same package is busy. */
      const runExtensionOp = async (pkgName: string, op: ExtensionOp, fn: () => Promise<void>) => {
        if (get().extensionOps[pkgName]) return;
        set((s) => ({ extensionOps: { ...s.extensionOps, [pkgName]: op } }));
        try {
          await guard(async () => {
            await fn();
            await Promise.all([get().loadExtensions(), get().loadSources()]);
          });
        } finally {
          set((s) => {
            const { [pkgName]: _done, ...rest } = s.extensionOps;
            return { extensionOps: rest };
          });
        }
      };

      const toggleInList = (list: string[], item: string) =>
        list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

      return {
        language: "en",
        defaultMode: "rtl",
        defaultFit: "height",
        sidebarCollapsed: false,
        downloadedOnly: false,
        incognitoMode: false,
        pinnedSourceIds: ["mangadex"],
        disabledSourceIds: [],
        disabledLanguages: [],
        librarySort: "title",
        librarySortAsc: true,
        libraryFilterUnread: false,
        suwayomiUrl: "http://127.0.0.1:4567",
        autoDownloadNewChapters: false,
        downloadAheadCount: 2,
        showUnreadBadge: true,
        enableNsfw: true,

        library: [],
        categories: [],
        history: [],
        updates: [],
        sources: [],
        extensionRepos: [],
        extensionsPayload: null,
        suwayomiStatus: null,
        libraryStats: null,
        lastLibraryUpdate: null,
        downloadQueue: [],
        globalSearch: emptyGlobalSearch(),
        extensionOps: {},

        activeTab: "library",
        browseTab: "sources",
        browseView: { kind: "tabs" },
        moreSection: "root",
        selectedCategoryId: null,
        searchQuery: "",
        selectedMangaId: null,
        detail: null,
        reader: null,
        loading: false,
        refreshing: false,
        error: null,
        toast: null,

        setLanguage: (language) => set({ language }),
        setDefaultMode: (defaultMode) => set({ defaultMode }),
        setDefaultFit: (defaultFit) => set({ defaultFit }),
        toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
        setDownloadedOnly: (downloadedOnly) => set({ downloadedOnly }),
        setIncognitoMode: (incognitoMode) => set({ incognitoMode }),
        togglePinSource: (id) => set((s) => ({ pinnedSourceIds: toggleInList(s.pinnedSourceIds, id) })),
        toggleSourceEnabled: (id) => set((s) => ({ disabledSourceIds: toggleInList(s.disabledSourceIds, id) })),
        toggleLanguageEnabled: (lang) => set((s) => ({ disabledLanguages: toggleInList(s.disabledLanguages, lang) })),
        setLibrarySort: (librarySort) => set({ librarySort }),
        toggleLibrarySortDir: () => set((s) => ({ librarySortAsc: !s.librarySortAsc })),
        setLibraryFilterUnread: (libraryFilterUnread) => set({ libraryFilterUnread }),
        setAutoDownloadNewChapters: (autoDownloadNewChapters) => set({ autoDownloadNewChapters }),
        setDownloadAheadCount: (downloadAheadCount) => set({ downloadAheadCount }),
        setShowUnreadBadge: (showUnreadBadge) => set({ showUnreadBadge }),
        setEnableNsfw: (enableNsfw) => set({ enableNsfw }),
        setTab: (activeTab) =>
          set({
            activeTab,
            selectedMangaId: null,
            detail: null,
            ...(activeTab === "more" ? { moreSection: "root" as const } : {}),
            ...(activeTab === "browse" ? { browseView: { kind: "tabs" as const } } : {}),
          }),
        setBrowseTab: (browseTab) => set({ browseTab, browseView: { kind: "tabs" } }),
        setBrowseView: (browseView) => set({ browseView }),
        setMoreSection: (moreSection) => set({ moreSection }),
        setCategory: (selectedCategoryId) => set({ selectedCategoryId }),
        setSearch: (searchQuery) => set({ searchQuery }),
        clearError: () => set({ error: null }),
        showToast: (toast) => set({ toast }),
        clearToast: () => set({ toast: null }),

        loadLibrary: () => guard(async () => { set({ library: (await api.getLibrary()) ?? [] }); }),
        loadCategories: () => guard(async () => { set({ categories: (await api.getCategories()) ?? [] }); }),
        loadHistory: () => guard(async () => { set({ history: (await api.getHistory()) ?? [] }); }),
        loadUpdates: () => guard(async () => { set({ updates: (await api.getUpdates()) ?? [] }); }),
        loadSources: () => guard(async () => { set({ sources: (await api.getSources()) ?? [] }); }),
        loadLastLibraryUpdate: () =>
          guard(async () => { set({ lastLibraryUpdate: await api.getLastLibraryUpdate() }); }),
        loadLibraryStats: () =>
          guard(async () => { set({ libraryStats: await api.getLibraryStats() }); }),

        refreshLibrary: () =>
          guard(async () => {
            set({ refreshing: true });
            try {
              const ts = await api.refreshLibrary();
              set({ lastLibraryUpdate: ts });
              await Promise.all([get().loadLibrary(), get().loadUpdates()]);
            } finally {
              set({ refreshing: false });
            }
          }),

        importFolder: () =>
          guard(async () => {
            const path = await pickLocalFolder();
            if (!path) return;
            set({ loading: true });
            try {
              set({ library: await api.addLocalFolder(path) });
            } finally {
              set({ loading: false });
            }
          }),

        createCategory: (name) =>
          guard(async () => {
            await api.createCategory(name);
            set({ categories: await api.getCategories() });
          }),
        deleteCategory: (id) =>
          guard(async () => {
            await api.deleteCategory(id);
            const selectedCategoryId = get().selectedCategoryId === id ? null : get().selectedCategoryId;
            set({ categories: await api.getCategories(), selectedCategoryId });
            await get().loadLibrary();
          }),
        renameCategory: (id, name) =>
          guard(async () => {
            await api.renameCategory(id, name);
            set({ categories: await api.getCategories() });
          }),

        toggleFavorite: (mangaId) =>
          guard(async () => {
            await api.toggleFavorite(mangaId);
            await Promise.all([
              get().loadLibrary(),
              get().loadHistory(),
              get().selectedMangaId === mangaId ? get().refreshDetail() : null,
            ]);
          }),

        setMangaCategories: (mangaId, ids) =>
          guard(async () => {
            await api.setMangaCategories(mangaId, ids);
            await Promise.all([get().loadLibrary(), get().refreshDetail()]);
          }),

        deleteHistoryEntry: (id) =>
          guard(async () => {
            await api.deleteHistoryEntry(id);
            await get().loadHistory();
          }),
        clearHistory: () =>
          guard(async () => {
            await api.clearHistory();
            set({ history: [] });
          }),

        queueDownload: (u) =>
          set((s) =>
            s.downloadQueue.some((d) => d.chapterId === u.chapterId)
              ? s
              : {
                  downloadQueue: [
                    ...s.downloadQueue,
                    {
                      chapterId: u.chapterId,
                      mangaId: u.mangaId,
                      mangaTitle: u.mangaTitle,
                      chapterName: u.chapterName,
                      status: "queued",
                      addedAt: Date.now(),
                    },
                  ],
                },
          ),
        clearDownloadQueue: () => set({ downloadQueue: [] }),

        loadExtensionRepos: () =>
          guard(async () => { set({ extensionRepos: (await api.getExtensionRepos()) ?? [] }); }),
        addExtensionRepo: async (url) => {
          await api.addExtensionRepo(url);
          set({ extensionRepos: (await api.getExtensionRepos()) ?? [] });
          await Promise.all([get().loadExtensions(), get().loadSources()]);
        },
        deleteExtensionRepo: (id) =>
          guard(async () => {
            await api.deleteExtensionRepo(id);
            set({ extensionRepos: (await api.getExtensionRepos()) ?? [] });
            await Promise.all([get().loadExtensions(), get().loadSources()]);
          }),
        loadExtensions: () =>
          guard(async () => {
            set({ loading: true });
            try {
              set({ extensionsPayload: await api.fetchExtensions() });
            } finally {
              set({ loading: false });
            }
          }),
        installExtension: (pkgName, apkUrl) =>
          runExtensionOp(pkgName, "install", () => api.installExtension(pkgName, apkUrl)),
        uninstallExtension: (pkgName) =>
          runExtensionOp(pkgName, "uninstall", () => api.uninstallExtension(pkgName)),
        updateExtension: (pkgName) =>
          runExtensionOp(pkgName, "update", () => api.updateExtension(pkgName)),
        saveSuwayomiUrl: (url) =>
          guard(async () => {
            const normalized = await api.setSuwayomiUrl(url);
            set({ suwayomiUrl: normalized });
            await get().checkSuwayomi(normalized);
            await get().loadSources();
          }),
        checkSuwayomi: async (url) => {
          try {
            const status = await api.checkSuwayomiStatus(url);
            set({ suwayomiStatus: status });
            return status;
          } catch (e) {
            set({ error: errMsg(e) });
            return null;
          }
        },

        setGlobalSearchQuery: (query) => set((s) => ({ globalSearch: { ...s.globalSearch, query } })),
        setGlobalSearchChip: (chip) => set((s) => ({ globalSearch: { ...s.globalSearch, chip } })),
        setGlobalSearchScroll: (scrollTop) => set((s) => ({ globalSearch: { ...s.globalSearch, scrollTop } })),
        resetGlobalSearch: () => set({ globalSearch: emptyGlobalSearch() }),
        runGlobalSearch: async (qStr) => {
          const query = qStr.trim();
          if (!query) return;
          const { sources, disabledLanguages, disabledSourceIds, pinnedSourceIds, globalSearch } = get();
          const targets = sources
            .filter((s) => !s.isLocal && !disabledLanguages.includes(s.lang) && !disabledSourceIds.includes(s.id))
            .filter((s) => (globalSearch.chip === "pinned" ? pinnedSourceIds.includes(s.id) : true));
          const runId = globalSearch.runId + 1;
          set({
            globalSearch: {
              ...globalSearch,
              query: qStr,
              submittedQuery: query,
              scrollTop: 0,
              runId,
              rows: targets.map((s) => ({
                sourceId: s.id,
                sourceName: s.name,
                lang: s.lang,
                status: "pending",
                items: [],
                error: null,
              })),
            },
          });

          const apply = (sourceId: string, res: Pick<GlobalSearchResult, "items" | "error">) =>
            set((s) => {
              if (s.globalSearch.runId !== runId) return s; // a newer search replaced this one
              return {
                globalSearch: {
                  ...s.globalSearch,
                  rows: s.globalSearch.rows.map((r) =>
                    r.sourceId === sourceId
                      ? { ...r, status: res.error ? "error" : "done", items: res.items ?? [], error: res.error }
                      : r,
                  ),
                },
              };
            });

          // All sources fire at once; each row fills in as soon as its own source answers.
          // The backend enforces a 15s per-source timeout; this is only a safety net.
          await Promise.allSettled(
            targets.map(async (s) => {
              try {
                const res = await withTimeout(api.searchSource(s.id, query), CLIENT_SEARCH_TIMEOUT_MS);
                apply(s.id, res);
              } catch (e) {
                apply(s.id, { items: [], error: errMsg(e) });
              }
            }),
          );
        },

        openManga: (id) =>
          guard(async () => {
            const detail = await api.getMangaDetail(id);
            set({ selectedMangaId: id, detail });
          }),
        openRemoteManga: (sourceId, mangaUrl) =>
          guard(async () => {
            set({ loading: true });
            try {
              const detail = await api.openRemoteManga(sourceId, mangaUrl);
              set({ selectedMangaId: detail.manga.id, detail });
            } finally {
              set({ loading: false });
            }
          }),
        closeManga: () => set({ selectedMangaId: null, detail: null }),
        refreshDetail: () =>
          guard(async () => {
            const id = get().selectedMangaId;
            if (id !== null) set({ detail: await api.getMangaDetail(id) });
          }),

        openChapter: (chapter) =>
          guard(async () => {
            const pages = await api.getChapterPages(chapter.id);
            if (pages.length === 0) throw new Error("This chapter has no readable pages");
            const resume = chapter.read ? 0 : Math.min(chapter.lastPageRead, pages.length - 1);
            const { defaultMode, defaultFit } = get();
            set({ reader: { chapter, pages, page: resume, mode: defaultMode, fit: defaultFit } });
          }),

        openAdjacentChapter: async (delta) => {
          const { reader, detail } = get();
          if (!reader || !detail) return false;
          const list = detail.chapters;
          const next = list[list.findIndex((c) => c.id === reader.chapter.id) + delta];
          if (!next) return false;
          await get().openChapter(next);
          return true;
        },

        closeReader: async () => {
          set({ reader: null });
          await Promise.all([get().refreshDetail(), get().loadLibrary(), get().loadHistory()]);
        },

        setPage: (page) => set((s) => (s.reader ? { reader: { ...s.reader, page } } : s)),
        setReaderMode: (mode) => set((s) => (s.reader ? { reader: { ...s.reader, mode } } : s)),
        setReaderFit: (fit) => set((s) => (s.reader ? { reader: { ...s.reader, fit } } : s)),
      };
    },
    {
      name: "mihon-desktop-settings",
      partialize: (s) => ({
        language: s.language,
        defaultMode: s.defaultMode,
        defaultFit: s.defaultFit,
        sidebarCollapsed: s.sidebarCollapsed,
        downloadedOnly: s.downloadedOnly,
        incognitoMode: s.incognitoMode,
        pinnedSourceIds: s.pinnedSourceIds,
        disabledSourceIds: s.disabledSourceIds,
        disabledLanguages: s.disabledLanguages,
        librarySort: s.librarySort,
        librarySortAsc: s.librarySortAsc,
        libraryFilterUnread: s.libraryFilterUnread,
        suwayomiUrl: s.suwayomiUrl,
        autoDownloadNewChapters: s.autoDownloadNewChapters,
        downloadAheadCount: s.downloadAheadCount,
        showUnreadBadge: s.showUnreadBadge,
        enableNsfw: s.enableNsfw,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppStore>;
        return {
          ...current,
          ...p,
          pinnedSourceIds: Array.isArray(p.pinnedSourceIds) ? p.pinnedSourceIds : current.pinnedSourceIds,
          disabledSourceIds: Array.isArray(p.disabledSourceIds) ? p.disabledSourceIds : current.disabledSourceIds,
          disabledLanguages: Array.isArray(p.disabledLanguages) ? p.disabledLanguages : current.disabledLanguages,
        };
      },
    },
  ),
);

export const useT = () => {
  const lang = useAppStore((s) => s.language);
  return (key: TKey) => t(lang, key);
};
