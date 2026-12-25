import { create } from "zustand";
import { persist } from "zustand/middleware";
import { mpt, mt, t, type MKey, type MPKey, type TKey } from "../i18n";
import type { ThemeMode } from "../theme/applyTheme";
import type { FlashColor, ReaderOrientation, SeriesReaderFlags, TappingInvertMode } from "../reader/settings";
import { api, pickLocalFolder } from "../lib/tauri";
import { IS_POPOUT, notifyMain } from "../lib/readerWindow";
import { readerChapters } from "../lib/chapters";
import { isNovelSource, kindOf, novelPages, type ContentKind } from "../lib/novel";
import { DEFAULT_NOVEL_PREFS, readNovelPrefs, type NovelPrefs } from "../reader/novelSettings";
import type {
  BrowseTab,
  Category,
  Chapter,
  DownloadItem,
  DownloadQueue,
  DownloadedChapter,
  ExtensionRepo,
  ExtensionsPayload,
  GlobalSearchResult,
  HistoryEntry,
  Language,
  LibrarySort,
  LibraryStats,
  MangaDetail,
  MangaWithCounts,
  NavTab,
  NovelRepo,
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
  /** The same page, opened from Settings at what is downloaded. */
  | "downloaded"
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
  | {
      kind: "globalSearch";
      initialQuery?: string;
      /** Picking a result moves this library entry there instead of opening it. */
      migrate?: { id: number; title: string; sourceId: string; url: string };
    }
  | { kind: "sourcesFilter" }
  | { kind: "source"; source: SourceInfo; mode: "popular" | "latest" };

export type SettingsSection =
  | "main"
  | "appearance"
  | "library"
  | "reader"
  | "downloads"
  | "tracking"
  | "browse"
  | "data"
  | "security"
  | "advanced"
  | "about";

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

/** Mihon's tri-state filter: off, include only, exclude. */
export type TriState = 0 | 1 | 2;
export type ChapterSort = "source" | "number" | "upload";

/** Per-entry chapter list settings (Mihon's Filter / Sort / Display sheet). */
export interface ChapterSettings {
  downloaded: TriState;
  unread: TriState;
  bookmarked: TriState;
  sort: ChapterSort;
  sortDesc: boolean;
  display: "title" | "number";
  excludedScanlators: string[];
}

export const DEFAULT_CHAPTER_SETTINGS: ChapterSettings = {
  downloaded: 0,
  unread: 0,
  bookmarked: 0,
  sort: "source",
  sortDesc: true,
  display: "title",
  excludedScanlators: [],
};

export type AutoTrackState = "always" | "ask" | "never";
export type SecureScreenMode = "always" | "incognito" | "never";
export type ReaderBackground = "white" | "black" | "gray" | "automatic";
export type ContentWarning = "safe" | "mixed" | "nsfw";

/** Settings screen values (all persisted). Keys mirror Mihon's preferences. */
export interface Prefs extends NovelPrefs {
  themeId: string;
  themeMode: ThemeMode;
  pureBlack: boolean;
  dateFormat: string;
  relativeTime: boolean;
  /** -1 always ask, 0 Default, otherwise a category id. */
  defaultCategory: number;
  /** Hours between automatic library updates; 0 = off. */
  libraryUpdateInterval: number;
  libraryUpdateSkip: string[];
  hideMissingChapters: boolean;
  readerBackground: ReaderBackground;
  showPageNumber: boolean;
  readerFullscreen: boolean;
  skipRead: boolean;
  webtoonSidePadding: number;
  // Reader (Mihon's ReaderPreferences; keys in comments)
  /** pref_default_orientation_type_key */
  defaultOrientation: ReaderOrientation;
  /** Per-series reading mode and rotation, keyed by manga id (Mihon's viewer flags). */
  readerSeries: Record<string, SeriesReaderFlags>;
  /** pref_enable_transitions_key */
  pageTransitions: boolean;
  /** pref_reader_flash, _duration, _interval, _mode */
  flashOnPageChange: boolean;
  flashDurationMillis: number;
  flashPageInterval: number;
  flashColor: FlashColor;
  /** pref_vertical_navigator: reading modes that use the vertical chapter navigator. */
  verticalNavigator: ReaderMode[];
  verticalNavigatorOnLeft: boolean;
  /** pref_vertical_navigator_height, percent (65..100). */
  verticalNavigatorHeight: number;
  /** always_show_chapter_transition */
  alwaysShowChapterTransition: boolean;
  /** pref_image_scale_type_key: 1 fit screen, 2 stretch, 3 fit width, 4 fit height, 5 original, 6 smart fit. */
  imageScaleType: number;
  /** pref_zoom_start_key: 1 automatic, 2 left, 3 right, 4 center. */
  zoomStart: number;
  cropBorders: boolean;
  cropBordersWebtoon: boolean;
  /** landscape_zoom */
  landscapeZoom: boolean;
  /** navigate_pan */
  navigateToPan: boolean;
  dualPageSplitPaged: boolean;
  dualPageInvertPaged: boolean;
  dualPageSplitWebtoon: boolean;
  dualPageInvertWebtoon: boolean;
  dualPageRotateToFit: boolean;
  dualPageRotateToFitInvert: boolean;
  dualPageRotateToFitWebtoon: boolean;
  dualPageRotateToFitInvertWebtoon: boolean;
  /** pref_enable_double_tap_zoom_webtoon */
  webtoonDoubleTapZoomEnabled: boolean;
  webtoonDisableZoomOut: boolean;
  /** reader_navigation_mode_pager / _webtoon: index into TAP_ZONES. */
  navigationModePager: number;
  navigationModeWebtoon: number;
  pagerNavInverted: TappingInvertMode;
  webtoonNavInverted: TappingInvertMode;
  customBrightness: boolean;
  /** custom_brightness_value, -75..100. */
  customBrightnessValue: number;
  colorFilter: boolean;
  /** color_filter_value, an ARGB int. */
  colorFilterValue: number;
  colorFilterMode: number;
  grayscale: boolean;
  invertedColors: boolean;
  removeAfterMarkedRead: boolean;
  /** Like `autoDownloadNewChapters` and `downloadAheadCount`, for novels. */
  novelAutoDownloadNew: boolean;
  novelDownloadAheadCount: number;
  trackAfterReading: boolean;
  trackOnMarkRead: AutoTrackState;
  hideInLibraryItems: boolean;
  allowedContentWarnings: ContentWarning[];
  autoClearChapterCache: boolean;
  secureScreen: SecureScreenMode;
  /** Settings → Advanced → Discord Rich Presence (paused while Incognito is on). */
  discordRpc: boolean;
  /** Show "Browsing Library" on Discord when not reading (otherwise the presence is cleared). */
  discordShowIdle: boolean;
  chapterDefaults: ChapterSettings;
  chapterSettings: Record<string, ChapterSettings>;
}

export const DEFAULT_PREFS: Prefs = {
  ...DEFAULT_NOVEL_PREFS,
  themeId: "DarkTeal",
  themeMode: "dark",
  pureBlack: false,
  dateFormat: "",
  relativeTime: true,
  defaultCategory: -1,
  libraryUpdateInterval: 0,
  libraryUpdateSkip: ["has_unread", "not_started", "completed"],
  hideMissingChapters: false,
  readerBackground: "black",
  showPageNumber: true,
  readerFullscreen: false,
  skipRead: false,
  webtoonSidePadding: 0,
  defaultOrientation: "free",
  readerSeries: {},
  pageTransitions: true,
  flashOnPageChange: false,
  flashDurationMillis: 100,
  flashPageInterval: 1,
  flashColor: "black",
  verticalNavigator: [],
  verticalNavigatorOnLeft: false,
  verticalNavigatorHeight: 65,
  alwaysShowChapterTransition: true,
  imageScaleType: 1,
  zoomStart: 1,
  cropBorders: false,
  cropBordersWebtoon: false,
  landscapeZoom: true,
  navigateToPan: true,
  dualPageSplitPaged: false,
  dualPageInvertPaged: false,
  dualPageSplitWebtoon: false,
  dualPageInvertWebtoon: false,
  dualPageRotateToFit: false,
  dualPageRotateToFitInvert: false,
  dualPageRotateToFitWebtoon: false,
  dualPageRotateToFitInvertWebtoon: false,
  webtoonDoubleTapZoomEnabled: true,
  webtoonDisableZoomOut: false,
  navigationModePager: 0,
  navigationModeWebtoon: 0,
  pagerNavInverted: "none",
  webtoonNavInverted: "none",
  customBrightness: false,
  customBrightnessValue: 0,
  colorFilter: false,
  colorFilterValue: 0,
  colorFilterMode: 0,
  grayscale: false,
  invertedColors: false,
  removeAfterMarkedRead: false,
  novelAutoDownloadNew: false,
  novelDownloadAheadCount: 0,
  trackAfterReading: true,
  trackOnMarkRead: "always",
  hideInLibraryItems: false,
  allowedContentWarnings: ["safe", "mixed", "nsfw"],
  autoClearChapterCache: false,
  secureScreen: "incognito",
  discordRpc: false,
  discordShowIdle: false,
  chapterDefaults: DEFAULT_CHAPTER_SETTINGS,
  chapterSettings: {},
};

const PREF_KEYS = Object.keys(DEFAULT_PREFS) as (keyof Prefs)[];

interface ConfirmRequest {
  title?: string;
  message: string;
  resolve: (ok: boolean) => void;
}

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
  /** Changes each time a chapter is opened; not when continuous reading moves on to the next one. */
  session: number;
}

interface AppStore extends Prefs {
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  chapterSettingsFor: (mangaId: number) => ChapterSettings;
  setChapterSettings: (mangaId: number, patch: Partial<ChapterSettings>) => void;
  /** Sets (or, with undefined, reverts to Default) this series' reading mode / rotation. */
  setSeriesReader: (mangaId: number, patch: SeriesReaderFlags) => void;
  confirmRequest: ConfirmRequest | null;
  /** Open page of Settings (More → Settings). */
  settingsSection: SettingsSection;
  setSettingsSection: (s: SettingsSection) => void;
  askConfirm: (message: string, title?: string) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;

  // chapter actions (Manga Details)
  setChaptersRead: (ids: number[], read: boolean) => Promise<void>;
  setChaptersBookmark: (ids: number[], bookmark: boolean) => Promise<void>;
  downloadChapters: (ids: number[]) => Promise<void>;
  refreshManga: () => Promise<void>;
  /** Called when the reader reaches a chapter's last page. */
  onChapterFinished: (mangaId: number) => void;
  /** Bumped whenever progress is sent to trackers, so open tracking views reload. */
  trackingRev: number;

  // persisted settings
  language: Language;
  defaultMode: ReaderMode;
  sidebarCollapsed: boolean;
  downloadedOnly: boolean;
  incognitoMode: boolean;
  pinnedSourceIds: string[];
  disabledSourceIds: string[];
  disabledLanguages: string[];
  librarySort: LibrarySort;
  librarySortAsc: boolean;
  libraryFilterUnread: boolean;
  libraryFilterCaughtUp: boolean;
  /** The section of the library on screen. */
  libraryKind: ContentKind;
  /** The section of Browse on screen. */
  browseKind: ContentKind;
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
  /** `null` until loaded. */
  novelRepos: NovelRepo[] | null;
  extensionsPayload: ExtensionsPayload | null;
  suwayomiStatus: SuwayomiStatus | null;
  libraryStats: LibraryStats | null;
  lastLibraryUpdate: number | null;
  downloadQueue: DownloadItem[];
  downloadsPaused: boolean;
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
  toggleSidebar: () => void;
  setDownloadedOnly: (v: boolean) => void;
  setIncognitoMode: (v: boolean) => void;
  togglePinSource: (id: string) => void;
  toggleSourceEnabled: (id: string) => void;
  toggleLanguageEnabled: (lang: string) => void;
  setLibrarySort: (s: LibrarySort) => void;
  toggleLibrarySortDir: () => void;
  setLibraryFilterUnread: (v: boolean) => void;
  setLibraryFilterCaughtUp: (v: boolean) => void;
  setLibraryKind: (k: ContentKind) => void;
  setBrowseKind: (k: ContentKind) => void;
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
  /** Re-reads the download queue, again and again for as long as it moves. */
  pollDownloads: () => Promise<void>;
  /** Re-reads which chapters of a comic are downloaded. */
  syncDownloadState: (mangaId: number) => Promise<void>;
  setDownloadsPaused: (paused: boolean) => Promise<void>;
  /** Without items: all of them. */
  cancelDownloads: (items?: DownloadItem[]) => Promise<void>;
  deleteDownloads: (chapters: DownloadedChapter[]) => Promise<void>;

  // extensions & suwayomi
  loadExtensionRepos: () => Promise<void>;
  addExtensionRepo: (url: string) => Promise<void>;
  loadNovelRepos: () => Promise<void>;
  addNovelRepo: (url: string) => Promise<void>;
  deleteNovelRepo: (id: number) => Promise<void>;
  deleteExtensionRepo: (id: number) => Promise<void>;
  /** `force`: re-check the stores for extension updates now. */
  loadExtensions: (force?: boolean) => Promise<void>;
  installExtension: (pkgName: string, apkUrl?: string) => Promise<void>;
  uninstallExtension: (pkgName: string) => Promise<void>;
  updateExtension: (pkgName: string) => Promise<void>;
  /** Mihon's "Update all": updates every installed extension that has an update, one at a time. */
  updateAllExtensions: () => Promise<void>;
  /** Quietly refreshes the extension list (for the Browse badge), without the loading state. */
  checkExtensionUpdates: () => Promise<void>;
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
  /** Moves (or copies) a library entry to another source's entry, then opens that one. */
  migrateManga: (fromId: number, toId: number, replace: boolean) => Promise<void>;
  closeManga: () => void;
  refreshDetail: () => Promise<void>;
  /** `startPage`: a page index to open at (-1 = the last page); by default it resumes. */
  openChapter: (chapter: Chapter, startPage?: number) => Promise<void>;
  /**
   * The chapter `delta` away from the open one (or from `fromId`) in reading order: the entry's
   * sort mode, without excluded scanlators, honouring "Skip read chapters".
   */
  adjacentChapter: (delta: 1 | -1, fromId?: number) => Chapter | null;
  /** A chapter's page list, fetched once and kept for preloading and instant chapter changes. */
  loadChapterPages: (chapterId: number) => Promise<Page[]>;
  /** Makes an already loaded chapter the open one without leaving the reader (continuous reading). */
  switchReaderChapter: (chapter: Chapter, pages: Page[], page: number) => void;
  openAdjacentChapter: (delta: 1 | -1, startPage?: number) => Promise<boolean>;
  closeReader: () => Promise<void>;
  setPage: (page: number) => void;
  setReaderBookmark: (bookmark: boolean) => void;
}

/** Page lists of recently opened or preloaded chapters, by chapter id. */
const pageCache = new Map<number, Promise<Page[]>>();
const PAGE_CACHE_SIZE = 12;
let readerSession = 0;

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

const DOWNLOAD_POLL_MS = 1500;
let downloadTimer: ReturnType<typeof setTimeout> | undefined;
/** Numbers the polls, so an answer that a newer one overtook is ignored. */
let downloadPoll = 0;

/** How the backend names chapters: comics by the engine's id, novels by the app's own. */
const downloadIds = (list: Pick<DownloadItem, "chapterId" | "engineId">[]) => ({
  chapterIds: list.flatMap((c) => c.chapterId ?? []),
  engineIds: list.flatMap((c) => c.engineId ?? []),
});

/** localStorage key of the saved settings. */
export const SETTINGS_KEY = "nihao-settings";
/** Settings saved before the app was renamed to Nihao. */
const LEGACY_SETTINGS_KEY = "mihon-desktop-settings";
try {
  const legacy = localStorage.getItem(LEGACY_SETTINGS_KEY);
  if (legacy !== null && localStorage.getItem(SETTINGS_KEY) === null) localStorage.setItem(SETTINGS_KEY, legacy);
} catch {
  // Storage unavailable: start with defaults.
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

      /** Mihon's "Download ahead": keeps the next unread chapters of library entries downloaded. */
      const downloadAhead = (chapterId: number) => {
        const { downloadAheadCount, novelDownloadAheadCount, detail } = get();
        const count = isNovelSource(detail?.manga.sourceId) ? novelDownloadAheadCount : downloadAheadCount;
        if (count <= 0 || !detail?.manga.favorite) return;
        const list = readerChapters(detail.chapters, get().chapterSettingsFor(detail.manga.id), chapterId, false);
        const ahead = list
          .slice(list.findIndex((c) => c.id === chapterId) + 1)
          .filter((c) => !c.read)
          .slice(0, count)
          // Counted first: reading on must not pile up more than `count` chapters.
          .filter((c) => !c.downloaded)
          .map((c) => c.id);
        if (ahead.length) {
          void api
            .downloadChapters(ahead, true)
            .then(() => get().pollDownloads())
            .catch(() => {});
        }
      };

      const toggleInList = (list: string[], item: string) =>
        list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

      const syncTracking = (mangaId: number) =>
        api
          .syncTracking(mangaId)
          .then((n) => {
            if (n > 0) {
              set((s) => ({ trackingRev: s.trackingRev + 1 }));
              get().showToast(t(get().language, "trackingSynced"));
            }
            // From the pop-out reader, the main window's tracking views reload too.
            notifyMain({ mangaId, tracking: true });
          })
          .catch(() => {});

      return {
        ...DEFAULT_PREFS,
        confirmRequest: null,
        trackingRev: 0,
        settingsSection: "main",
        setSettingsSection: (settingsSection) => set({ settingsSection }),
        setPref: (key, value) => set({ [key]: value } as Partial<AppStore>),
        chapterSettingsFor: (mangaId) => get().chapterSettings[String(mangaId)] ?? get().chapterDefaults,
        setSeriesReader: (mangaId, patch) =>
          set((s) => {
            const next = { ...(s.readerSeries[String(mangaId)] ?? {}), ...patch };
            for (const k of Object.keys(next) as (keyof SeriesReaderFlags)[]) if (next[k] === undefined) delete next[k];
            const readerSeries = { ...s.readerSeries, [String(mangaId)]: next };
            if (Object.keys(next).length === 0) delete readerSeries[String(mangaId)];
            return { readerSeries };
          }),
        setChapterSettings: (mangaId, patch) =>
          set((s) => ({
            chapterSettings: {
              ...s.chapterSettings,
              [String(mangaId)]: { ...(s.chapterSettings[String(mangaId)] ?? s.chapterDefaults), ...patch },
            },
          })),
        askConfirm: (message, title) =>
          new Promise<boolean>((resolve) => set({ confirmRequest: { message, title, resolve } })),
        resolveConfirm: (ok) => {
          get().confirmRequest?.resolve(ok);
          set({ confirmRequest: null });
        },

        setChaptersRead: (ids, read) =>
          guard(async () => {
            if (ids.length === 0) return;
            const { removeAfterMarkedRead, trackOnMarkRead, detail, language } = get();
            await api.setChaptersRead(ids, read, read && removeAfterMarkedRead);
            await Promise.all([get().refreshDetail(), get().loadLibrary(), get().loadUpdates()]);
            if (!read || !detail || trackOnMarkRead === "never") return;
            if (trackOnMarkRead === "ask") {
              const ok = await get().askConfirm(mt(language, "pref_auto_update_manga_on_mark_read") + "?");
              if (!ok) return;
            }
            void syncTracking(detail.manga.id);
          }),
        setChaptersBookmark: (ids, bookmark) =>
          guard(async () => {
            if (ids.length === 0) return;
            await api.setChaptersBookmark(ids, bookmark);
            await get().refreshDetail();
          }),
        downloadChapters: (ids) =>
          guard(async () => {
            if (ids.length === 0) return;
            const n = await api.downloadChapters(ids);
            get().showToast(`${t(get().language, "downloadQueued")} (${n})`);
            await get().pollDownloads();
          }),
        refreshManga: () =>
          guard(async () => {
            const id = get().selectedMangaId;
            if (id === null) return;
            set({ refreshing: true });
            try {
              set({ detail: await api.refreshManga(id) });
              await get().loadLibrary();
            } finally {
              set({ refreshing: false });
            }
          }),
        onChapterFinished: (mangaId) => {
          if (get().trackAfterReading && !get().incognitoMode) void syncTracking(mangaId);
        },

        language: "en",
        defaultMode: "rtl",
        sidebarCollapsed: false,
        downloadedOnly: false,
        incognitoMode: false,
        pinnedSourceIds: [],
        disabledSourceIds: [],
        disabledLanguages: [],
        librarySort: "title",
        librarySortAsc: true,
        libraryFilterUnread: false,
        libraryFilterCaughtUp: false,
        libraryKind: "comics",
        browseKind: "comics",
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
        novelRepos: null,
        extensionsPayload: null,
        suwayomiStatus: null,
        libraryStats: null,
        lastLibraryUpdate: null,
        downloadQueue: [],
        downloadsPaused: false,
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
        toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
        setDownloadedOnly: (downloadedOnly) => set({ downloadedOnly }),
        setIncognitoMode: (incognitoMode) => set({ incognitoMode }),
        togglePinSource: (id) => set((s) => ({ pinnedSourceIds: toggleInList(s.pinnedSourceIds, id) })),
        toggleSourceEnabled: (id) => set((s) => ({ disabledSourceIds: toggleInList(s.disabledSourceIds, id) })),
        toggleLanguageEnabled: (lang) => set((s) => ({ disabledLanguages: toggleInList(s.disabledLanguages, lang) })),
        setLibrarySort: (librarySort) => set({ librarySort }),
        toggleLibrarySortDir: () => set((s) => ({ librarySortAsc: !s.librarySortAsc })),
        setLibraryFilterUnread: (libraryFilterUnread) => set({ libraryFilterUnread }),
        setLibraryFilterCaughtUp: (libraryFilterCaughtUp) => set({ libraryFilterCaughtUp }),
        setLibraryKind: (libraryKind) => set({ libraryKind }),
        setBrowseKind: (browseKind) => set({ browseKind }),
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
              const res = await api.refreshLibrary(get().libraryUpdateSkip);
              set({ lastLibraryUpdate: res.timestamp });
              await Promise.all([get().loadLibrary(), get().loadUpdates()]);
              const wanted = [
                ...(get().autoDownloadNewChapters ? res.newChapterIds : []),
                ...(get().novelAutoDownloadNew ? res.newNovelChapterIds : []),
              ];
              if (wanted.length > 0) {
                await api.downloadChapters(wanted, true).catch(() => 0);
                await get().pollDownloads();
              }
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

        pollDownloads: async () => {
          if (IS_POPOUT) return notifyMain({ downloads: true });
          clearTimeout(downloadTimer);
          const run = ++downloadPoll;
          const { downloadQueue: before, downloadsPaused } = get();
          let queue: DownloadQueue;
          try {
            queue = await api.getDownloadQueue();
          } catch {
            return;
          }
          if (run !== downloadPoll) return;
          if (queue.paused !== downloadsPaused || JSON.stringify(queue.items) !== JSON.stringify(before)) {
            set({ downloadQueue: queue.items, downloadsPaused: queue.paused });
          }
          const waiting = queue.items.filter((i) => i.state !== "error");
          if (waiting.length > 0 && !queue.paused) {
            downloadTimer = setTimeout(() => void get().pollDownloads(), DOWNLOAD_POLL_MS);
          }
          // Comics that left the queue: their chapters show as downloaded now.
          const open = get().selectedMangaId;
          const left = before.some(
            (b) => b.engineId !== null && b.mangaId === open && !queue.items.some((i) => i.engineId === b.engineId),
          );
          if (left && open !== null) await get().syncDownloadState(open);
        },
        syncDownloadState: async (mangaId) => {
          try {
            await api.refreshDownloadState(mangaId);
            if (get().selectedMangaId === mangaId) await get().refreshDetail();
          } catch {
            /* the engine is off: the flags stay as they were */
          }
        },
        setDownloadsPaused: (paused) =>
          guard(async () => {
            await api.setDownloadsPaused(paused);
            await get().pollDownloads();
          }),
        cancelDownloads: (items) =>
          guard(async () => {
            const { chapterIds, engineIds } = downloadIds(items ?? []);
            await (items ? api.cancelDownloads(chapterIds, engineIds) : api.cancelDownloads());
            await get().pollDownloads();
          }),
        deleteDownloads: (chapters) =>
          guard(async () => {
            const { chapterIds, engineIds } = downloadIds(chapters);
            await api.deleteDownloads(chapterIds, engineIds);
            await get().refreshDetail();
          }),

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
        loadNovelRepos: () => guard(async () => { set({ novelRepos: (await api.getNovelRepos()) ?? [] }); }),
        addNovelRepo: async (url) => {
          await api.addNovelRepo(url);
          set({ novelRepos: (await api.getNovelRepos()) ?? [] });
          await get().loadExtensions();
        },
        deleteNovelRepo: (id) =>
          guard(async () => {
            await api.deleteNovelRepo(id);
            set({ novelRepos: (await api.getNovelRepos()) ?? [] });
            await get().loadExtensions();
          }),
        loadExtensions: (force) =>
          guard(async () => {
            set({ loading: true });
            try {
              set({ extensionsPayload: await api.fetchExtensions(force) });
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
        checkExtensionUpdates: async () => {
          try {
            const payload = await api.fetchExtensions();
            if (payload.suwayomiConnected || payload.installed.length > 0) set({ extensionsPayload: payload });
          } catch {
            /* the Extensions screen shows errors when opened */
          }
        },
        updateAllExtensions: async () => {
          const pending = (get().extensionsPayload?.installed ?? [])
            .filter((e) => e.hasUpdate && !get().extensionOps[e.pkgName])
            .map((e) => e.pkgName);
          if (pending.length === 0) return;
          // Every pending row shows its spinner at once; the backend lock runs them in turn.
          set((s) => ({
            extensionOps: { ...s.extensionOps, ...Object.fromEntries(pending.map((p) => [p, "update" as const])) },
          }));
          const failed: string[] = [];
          for (const pkg of pending) {
            try {
              await api.updateExtension(pkg);
            } catch (e) {
              failed.push(`${pkg}: ${errMsg(e)}`);
            } finally {
              set((s) => {
                const { [pkg]: _done, ...rest } = s.extensionOps;
                return { extensionOps: rest };
              });
            }
          }
          if (failed.length) set({ error: failed.join("\n") });
          await guard(async () => {
            await Promise.all([get().loadExtensions(), get().loadSources()]);
          });
        },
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
          const { sources, disabledLanguages, disabledSourceIds, pinnedSourceIds, globalSearch, browseKind, browseView } = get();
          // An entry only moves to a source of its own kind.
          const migrate = browseView.kind === "globalSearch" ? browseView.migrate : undefined;
          const kind = migrate ? kindOf(migrate.sourceId) : browseKind;
          const targets = sources
            .filter((s) => !s.isLocal && !disabledLanguages.includes(s.lang) && !disabledSourceIds.includes(s.id))
            .filter((s) => kindOf(s.id) === kind)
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
            // Downloads happen in Suwayomi; refresh the flags without blocking the screen.
            void get().syncDownloadState(id);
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
        migrateManga: async (fromId, toId, replace) => {
          const { failedTrackers } = await api.migrateManga(fromId, toId, replace);
          set((s) => {
            // Per-series reader and chapter list settings go with it.
            const [from, to] = [String(fromId), String(toId)];
            return {
              browseView: { kind: "tabs" as const },
              globalSearch: emptyGlobalSearch(),
              readerSeries: s.readerSeries[from] ? { ...s.readerSeries, [to]: s.readerSeries[from] } : s.readerSeries,
              chapterSettings: s.chapterSettings[from]
                ? // Scanlators differ between sources, so that filter starts empty.
                  { ...s.chapterSettings, [to]: { ...s.chapterSettings[from], excludedScanlators: [] } }
                : s.chapterSettings,
              novelLooks: s.novelLooks[fromId] ? { ...s.novelLooks, [toId]: s.novelLooks[fromId] } : s.novelLooks,
            };
          });
          await Promise.all([get().loadLibrary(), get().loadHistory(), get().loadUpdates(), get().openManga(toId)]);
          const lang = get().language;
          get().showToast(
            failedTrackers.length > 0
              ? `${t(lang, "migrateTrackersFailed")}: ${failedTrackers.join(", ")}`
              : t(lang, "migrateDone"),
          );
        },
        closeManga: () => set({ selectedMangaId: null, detail: null }),
        refreshDetail: () =>
          guard(async () => {
            const id = get().selectedMangaId;
            if (id !== null) set({ detail: await api.getMangaDetail(id) });
          }),

        loadChapterPages: (chapterId) => {
          const hit = pageCache.get(chapterId);
          if (hit) {
            // Most recently used last.
            pageCache.delete(chapterId);
            pageCache.set(chapterId, hit);
            return hit;
          }
          const p = api.getChapterPages(chapterId);
          pageCache.set(chapterId, p);
          p.then(
            (pages) => pages.length === 0 && pageCache.delete(chapterId),
            () => pageCache.delete(chapterId),
          );
          while (pageCache.size > PAGE_CACHE_SIZE) pageCache.delete(pageCache.keys().next().value!);
          return p;
        },

        switchReaderChapter: (chapter, pages, page) => {
          set((s) => ({
            reader: {
              chapter,
              pages,
              page: Math.max(0, Math.min(page, pages.length - 1)),
              session: s.reader?.session ?? ++readerSession,
            },
          }));
          downloadAhead(chapter.id);
        },

        openChapter: (chapter, startPage) =>
          guard(async () => {
            // The novel reader loads the text itself.
            const novel = isNovelSource(get().detail?.manga.sourceId);
            const pages = novel ? novelPages(chapter.id) : await get().loadChapterPages(chapter.id);
            if (pages.length === 0) throw new Error("This chapter has no readable pages");
            const resume =
              startPage === undefined
                ? chapter.read
                  ? 0
                  : Math.min(chapter.lastPageRead, pages.length - 1)
                : startPage < 0
                  ? pages.length - 1
                  : Math.min(startPage, pages.length - 1);
            set({ reader: { chapter, pages, page: resume, session: ++readerSession } });
            downloadAhead(chapter.id);
          }),

        adjacentChapter: (delta, fromId) => {
          const { reader, detail } = get();
          const id = fromId ?? reader?.chapter.id;
          if (id === undefined || !detail) return null;
          const list = readerChapters(detail.chapters, get().chapterSettingsFor(detail.manga.id), id, get().skipRead);
          const i = list.findIndex((c) => c.id === id);
          return i < 0 ? null : (list[i + delta] ?? null);
        },
        openAdjacentChapter: async (delta, startPage) => {
          const next = get().adjacentChapter(delta);
          if (!next) return false;
          await get().openChapter(next, startPage);
          return true;
        },

        closeReader: async () => {
          set({ reader: null });
          await Promise.all([get().refreshDetail(), get().loadLibrary(), get().loadHistory()]);
        },

        setPage: (page) => set((s) => (s.reader && s.reader.page !== page ? { reader: { ...s.reader, page } } : s)),
        setReaderBookmark: (bookmark) =>
          set((s) => {
            if (!s.reader) return s;
            const id = s.reader.chapter.id;
            return {
              reader: { ...s.reader, chapter: { ...s.reader.chapter, bookmark } },
              detail: s.detail
                ? { ...s.detail, chapters: s.detail.chapters.map((c) => (c.id === id ? { ...c, bookmark } : c)) }
                : s.detail,
            };
          }),
      };
    },
    {
      name: SETTINGS_KEY,
      partialize: (s) => ({
        ...Object.fromEntries(PREF_KEYS.map((k) => [k, s[k]])),
        language: s.language,
        defaultMode: s.defaultMode,
        sidebarCollapsed: s.sidebarCollapsed,
        downloadedOnly: s.downloadedOnly,
        incognitoMode: s.incognitoMode,
        pinnedSourceIds: s.pinnedSourceIds,
        disabledSourceIds: s.disabledSourceIds,
        disabledLanguages: s.disabledLanguages,
        librarySort: s.librarySort,
        librarySortAsc: s.librarySortAsc,
        libraryFilterUnread: s.libraryFilterUnread,
        libraryFilterCaughtUp: s.libraryFilterCaughtUp,
        libraryKind: s.libraryKind,
        browseKind: s.browseKind,
        suwayomiUrl: s.suwayomiUrl,
        autoDownloadNewChapters: s.autoDownloadNewChapters,
        downloadAheadCount: s.downloadAheadCount,
        showUnreadBadge: s.showUnreadBadge,
        enableNsfw: s.enableNsfw,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppStore> & { defaultFit?: string };
        // Earlier versions kept a three-way "fit" instead of Mihon's scale type.
        const legacyScale = p.defaultFit === "width" ? 3 : p.defaultFit === "original" ? 5 : undefined;
        delete p.defaultFit;
        return {
          ...current,
          ...p,
          ...readNovelPrefs(p),
          imageScaleType: typeof p.imageScaleType === "number" ? p.imageScaleType : (legacyScale ?? current.imageScaleType),
          verticalNavigator: Array.isArray(p.verticalNavigator) ? p.verticalNavigator : current.verticalNavigator,
          readerSeries: p.readerSeries && typeof p.readerSeries === "object" ? p.readerSeries : {},
          pinnedSourceIds: Array.isArray(p.pinnedSourceIds) ? p.pinnedSourceIds : current.pinnedSourceIds,
          disabledSourceIds: Array.isArray(p.disabledSourceIds) ? p.disabledSourceIds : current.disabledSourceIds,
          disabledLanguages: Array.isArray(p.disabledLanguages) ? p.disabledLanguages : current.disabledLanguages,
          chapterDefaults: { ...DEFAULT_CHAPTER_SETTINGS, ...(p.chapterDefaults ?? {}) },
          chapterSettings: p.chapterSettings && typeof p.chapterSettings === "object" ? p.chapterSettings : {},
        };
      },
    },
  ),
);

export const useT = () => {
  const lang = useAppStore((s) => s.language);
  return (key: TKey) => t(lang, key);
};

/** Mihon's own strings (from _ref), in the app language. */
export const useM = () => {
  const lang = useAppStore((s) => s.language);
  return {
    m: (key: MKey, ...args: (string | number)[]) => mt(lang, key, ...args),
    mp: (key: MPKey, count: number, ...args: (string | number)[]) => mpt(lang, key, count, ...args),
  };
};
