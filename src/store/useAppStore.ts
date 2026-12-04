import { create } from "zustand";
import { persist } from "zustand/middleware";
import { t, type TKey } from "../i18n";
import { api, pickLocalFolder } from "../lib/tauri";
import type {
  Category,
  Chapter,
  FitMode,
  HistoryEntry,
  Language,
  MangaDetail,
  MangaWithCounts,
  NavTab,
  Page,
  ReaderMode,
  SourceInfo,
  UpdateEntry,
} from "../types/manga";

interface ReaderState {
  chapter: Chapter;
  pages: Page[];
  page: number;
  /** Per-session override of the default reader mode / fit mode. */
  mode: ReaderMode;
  fit: FitMode;
}

interface AppStore {
  // persisted settings
  language: Language;
  defaultMode: ReaderMode;
  defaultFit: FitMode;
  sidebarCollapsed: boolean;

  // data
  library: MangaWithCounts[];
  categories: Category[];
  history: HistoryEntry[];
  updates: UpdateEntry[];
  sources: SourceInfo[];

  // navigation / ui
  activeTab: NavTab;
  selectedCategoryId: number | null;
  searchQuery: string;
  selectedMangaId: number | null;
  detail: MangaDetail | null;
  reader: ReaderState | null;
  loading: boolean;
  error: string | null;

  setLanguage: (l: Language) => void;
  setDefaultMode: (m: ReaderMode) => void;
  setDefaultFit: (f: FitMode) => void;
  toggleSidebar: () => void;
  setTab: (t: NavTab) => void;
  setCategory: (id: number | null) => void;
  setSearch: (q: string) => void;
  clearError: () => void;

  loadLibrary: () => Promise<void>;
  loadCategories: () => Promise<void>;
  loadHistory: () => Promise<void>;
  loadUpdates: () => Promise<void>;
  loadSources: () => Promise<void>;
  importFolder: () => Promise<void>;
  createCategory: (name: string) => Promise<void>;
  toggleFavorite: (mangaId: number) => Promise<void>;
  setMangaCategories: (mangaId: number, ids: number[]) => Promise<void>;

  openManga: (id: number) => Promise<void>;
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

export const useAppStore = create<AppStore>()(
  persist(
    (set, get) => {
      /** Run an async action, routing failures to the global error banner. */
      const guard = async (fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (e) {
          set({ error: errMsg(e) });
        }
      };

      return {
        language: "en",
        defaultMode: "rtl",
        defaultFit: "height",
        sidebarCollapsed: false,

        library: [],
        categories: [],
        history: [],
        updates: [],
        sources: [],

        activeTab: "library",
        selectedCategoryId: null,
        searchQuery: "",
        selectedMangaId: null,
        detail: null,
        reader: null,
        loading: false,
        error: null,

        setLanguage: (language) => set({ language }),
        setDefaultMode: (defaultMode) => set({ defaultMode }),
        setDefaultFit: (defaultFit) => set({ defaultFit }),
        toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
        setTab: (activeTab) => set({ activeTab, selectedMangaId: null, detail: null }),
        setCategory: (selectedCategoryId) => set({ selectedCategoryId }),
        setSearch: (searchQuery) => set({ searchQuery }),
        clearError: () => set({ error: null }),

        loadLibrary: () => guard(async () => { set({ library: await api.getLibrary() }); }),
        loadCategories: () => guard(async () => { set({ categories: await api.getCategories() }); }),
        loadHistory: () => guard(async () => { set({ history: await api.getHistory() }); }),
        loadUpdates: () => guard(async () => { set({ updates: await api.getUpdates() }); }),
        loadSources: () => guard(async () => { set({ sources: await api.getSources() }); }),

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

        toggleFavorite: (mangaId) =>
          guard(async () => {
            await api.toggleFavorite(mangaId);
            await Promise.all([get().loadLibrary(), get().selectedMangaId === mangaId ? get().refreshDetail() : null]);
          }),

        setMangaCategories: (mangaId, ids) =>
          guard(async () => {
            await api.setMangaCategories(mangaId, ids);
            await Promise.all([get().loadLibrary(), get().refreshDetail()]);
          }),

        openManga: (id) =>
          guard(async () => {
            const detail = await api.getMangaDetail(id);
            set({ selectedMangaId: id, detail });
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

        /** +1 = next chapter in reading order, -1 = previous. Returns false at either end. */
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
          await Promise.all([get().refreshDetail(), get().loadLibrary()]);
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
      }),
    },
  ),
);

/** Translation hook bound to the persisted language. */
export const useT = () => {
  const lang = useAppStore((s) => s.language);
  return (key: TKey) => t(lang, key);
};
