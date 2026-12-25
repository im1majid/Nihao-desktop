import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  Category,
  Chapter,
  CloudflareStatus,
  DownloadQueue,
  DownloadedList,
  EngineStatus,
  ExtensionRepo,
  ExtensionsPayload,
  GlobalSearchResult,
  HistoryEntry,
  LibraryStats,
  LibraryUpdateResult,
  MangaTracking,
  NovelRepo,
  ReaderAsset,
  TrackPatch,
  TrackRecord,
  TrackSearchResult,
  Tracker,
  MangaDetail,
  MangaWithCounts,
  Page,
  RemoteMangaItem,
  SourceInfo,
  SuwayomiStatus,
  UpdateEntry,
} from "../types/manga";

/** Rust errors serialize as `{ code, message }`; surface them as normal Errors. */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    const msg = typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
    throw new Error(msg);
  }
}

// Windows (WebView2) exposes custom schemes as http://<scheme>.localhost; others use <scheme>://localhost.
const BASE = navigator.userAgent.includes("Windows") ? "http://manga.localhost" : "manga://localhost";

export const getCoverUrl = (mangaId: number) => `${BASE}/cover/${mangaId}`;
export const getPageUrl = (chapterId: number, pageIndex: number) => `${BASE}/page/${chapterId}/${pageIndex}`;
/** A picture or font the user added to the novel reader. */
export const getAssetUrl = (file: string) => `${BASE}/asset/${encodeURIComponent(file)}`;
/** `sourceId`: novel plugins say how their site wants image requests. */
export const getProxyUrl = (url: string, sourceId?: string) =>
  url.startsWith("data:")
    ? url
    : `${BASE}/proxy?url=${encodeURIComponent(url)}${sourceId?.startsWith("ln:") ? `&source=${encodeURIComponent(sourceId)}` : ""}`;

export async function pickLocalFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
}

/** The save dialog runs in the app's core, which lets `writeTextFile` write only the chosen file. */
export async function pickSavePath(defaultPath: string, ext: string): Promise<string | null> {
  return (await call<string | null>("pick_save_file", { defaultName: defaultPath, ext })) ?? null;
}

/** The open dialog runs in the app's core, which lets `readTextFile` read only the chosen file. */
export async function pickOpenFile(ext: string): Promise<string | null> {
  return (await call<string | null>("pick_open_file", { ext })) ?? null;
}

export const api = {
  // Library & Categories
  getLibrary: (categoryId?: number, search?: string, favoritesOnly = true) =>
    call<MangaWithCounts[]>("get_library", { categoryId, search, favoritesOnly }),
  getMangaDetail: (mangaId: number) => call<MangaDetail>("get_manga_detail", { mangaId }),
  addLocalFolder: (path: string) => call<MangaWithCounts[]>("add_local_folder", { path }),
  toggleFavorite: (mangaId: number) => call<boolean>("toggle_favorite", { mangaId }),
  getCategories: () => call<Category[]>("get_categories"),
  createCategory: (name: string) => call<Category>("create_category", { name }),
  deleteCategory: (categoryId: number) => call<void>("delete_category", { categoryId }),
  renameCategory: (categoryId: number, name: string) => call<void>("rename_category", { categoryId, name }),
  setMangaCategories: (mangaId: number, categoryIds: number[]) =>
    call<void>("set_manga_categories", { mangaId, categoryIds }),
  refreshLibrary: (skip?: string[]) => call<LibraryUpdateResult>("refresh_library", { skip }),
  refreshManga: (mangaId: number) => call<MangaDetail>("refresh_manga", { mangaId }),
  /** Moves (or, without `replace`, copies) a library entry to the same series on another source. */
  migrateManga: (fromId: number, toId: number, replace: boolean) =>
    call<{ mangaId: number; failedTrackers: string[] }>("migrate_manga", { fromId, toId, replace }),
  getMangaWebUrl: (mangaId: number) => call<string | null>("get_manga_web_url", { mangaId }),
  setMangaNotes: (mangaId: number, notes: string) => call<void>("set_manga_notes", { mangaId, notes }),
  clearDatabase: () => call<number>("clear_database"),
  exportBackup: () => call<string>("export_backup"),
  importBackup: (json: string) => call<number>("import_backup", { json }),
  getLastLibraryUpdate: () => call<number | null>("get_last_library_update"),
  getLibraryStats: () => call<LibraryStats>("get_library_stats"),
  clearImageCache: () => call<void>("clear_image_cache"),

  // History & Updates
  getHistory: (limit?: number) => call<HistoryEntry[]>("get_history", { limit }),
  deleteHistoryEntry: (historyId: number) => call<void>("delete_history_entry", { historyId }),
  clearHistory: () => call<void>("clear_history"),
  getUpdates: (limit?: number) => call<UpdateEntry[]>("get_updates", { limit }),

  // Reader
  getChapters: (mangaId: number) => call<Chapter[]>("get_chapters", { mangaId }),
  getChapterPages: (chapterId: number) => call<Page[]>("get_chapter_pages", { chapterId }),
  /** A novel chapter's text, as HTML from its source: clean it before showing it. */
  getChapterText: (chapterId: number) => call<string>("get_chapter_text", { chapterId }),
  updateProgress: (chapterId: number, page: number, durationSecs?: number, incognito?: boolean) =>
    call<boolean>("update_progress", { chapterId, page, durationSecs, incognito }),
  toggleChapterBookmark: (chapterId: number) => call<boolean>("toggle_chapter_bookmark", { chapterId }),
  markChapterRead: (chapterId: number, read: boolean) => call<void>("mark_chapter_read", { chapterId, read }),
  setChaptersRead: (chapterIds: number[], read: boolean, deleteDownloaded = false) =>
    call<void>("set_chapters_read", { chapterIds, read, deleteDownloaded }),
  setChaptersBookmark: (chapterIds: number[], bookmark: boolean) =>
    call<void>("set_chapters_bookmark", { chapterIds, bookmark }),
  getChapterWebUrl: (chapterId: number) => call<string | null>("get_chapter_web_url", { chapterId }),

  // Downloads
  /** `auto`: the app decided to, not the user, so a paused queue stays paused. */
  downloadChapters: (chapterIds: number[], auto = false) => call<number>("download_chapters", { chapterIds, auto }),
  getDownloadQueue: () => call<DownloadQueue>("get_download_queue"),
  setDownloadsPaused: (paused: boolean) => call<void>("set_downloads_paused", { paused }),
  /** Without any ids, empties the queue. */
  cancelDownloads: (chapterIds?: number[], engineIds?: number[]) =>
    call<void>("cancel_downloads", { chapterIds, engineIds }),
  getDownloaded: () => call<DownloadedList>("get_downloaded"),
  deleteDownloads: (chapterIds: number[], engineIds: number[]) =>
    call<void>("delete_downloads", { chapterIds, engineIds }),
  deleteDownloadedChapters: (chapterIds: number[]) => call<void>("delete_downloaded_chapters", { chapterIds }),
  refreshDownloadState: (mangaId: number) => call<void>("refresh_download_state", { mangaId }),
  /** Shows the downloads, or one entry's `folder`, in the file manager. */
  openDownloadsFolder: (novels: boolean, folder?: string) => call<void>("open_downloads_folder", { novels, folder }),

  // Novel reader: the user's own pictures and fonts
  listReaderAssets: () => call<ReaderAsset[]>("list_reader_assets"),
  addReaderAsset: (kind: ReaderAsset["kind"]) => call<ReaderAsset | null>("add_reader_asset", { kind }),
  deleteReaderAsset: (file: string) => call<void>("delete_reader_asset", { file }),

  // Windows
  openReaderWindow: (mangaId: number, chapterId: number, page: number, title?: string) =>
    call<void>("open_reader_window", { mangaId, chapterId, page, title }),
  /** Opens the site in the app; its cookies are shared with the extensions. */
  openWebviewWindow: (url: string, title?: string) =>
    call<void>("open_webview_window", { url, title, userAgent: navigator.userAgent }),
  getSourceWebUrl: (sourceId: string) => call<string | null>("get_source_web_url", { sourceId }),

  // Tracking (Suwayomi trackers)
  getTrackers: () => call<Tracker[]>("get_trackers"),
  trackerLoginOAuth: (trackerId: number) => call<boolean>("tracker_login_oauth", { trackerId }),
  trackerLoginCallback: (trackerId: number, callbackUrl: string) =>
    call<boolean>("tracker_login_callback", { trackerId, callbackUrl }),
  trackerLoginCredentials: (trackerId: number, username: string, password: string) =>
    call<boolean>("tracker_login_credentials", { trackerId, username, password }),
  trackerLogout: (trackerId: number) => call<void>("tracker_logout", { trackerId }),
  getMangaTracking: (mangaId: number) => call<MangaTracking>("get_manga_tracking", { mangaId }),
  searchTracker: (trackerId: number, query: string) =>
    call<TrackSearchResult[]>("search_tracker", { trackerId, query }),
  bindTrack: (mangaId: number, trackerId: number, remoteId: string, isPrivate = false) =>
    call<TrackRecord>("bind_track", { mangaId, trackerId, remoteId, private: isPrivate }),
  /** Returns how many local chapters became read from the tracker's chapter number. */
  updateTrack: (mangaId: number, recordId: number, patch: TrackPatch) =>
    call<number>("update_track", { mangaId, recordId, patch }),
  unbindTrack: (recordId: number, deleteRemote = false) => call<void>("unbind_track", { recordId, deleteRemote }),
  syncTracking: (mangaId: number) => call<number>("sync_tracking", { mangaId }),
  /** Pulls status, chapters, score and dates from the trackers' sites. */
  refreshTracking: (mangaId: number) => call<{ marked: number; failed: string[] }>("refresh_tracking", { mangaId }),

  // System
  openUrl: (url: string) => call<void>("open_url", { url }),
  writeTextFile: (path: string, contents: string) => call<void>("write_text_file", { path, contents }),
  readTextFile: (path: string) => call<string>("read_text_file", { path }),
  setSecureScreen: (enabled: boolean) => call<void>("set_secure_screen", { enabled }),

  // Sources, Extensions & Suwayomi
  getSources: () => call<SourceInfo[]>("get_sources"),
  getExtensionRepos: () => call<ExtensionRepo[]>("get_extension_repos"),
  addExtensionRepo: (indexUrl: string) => call<ExtensionRepo>("add_extension_repo", { indexUrl }),
  deleteExtensionRepo: (repoId: number) => call<void>("delete_extension_repo", { repoId }),
  getNovelRepos: () => call<NovelRepo[]>("get_novel_repos"),
  addNovelRepo: (indexUrl: string) => call<NovelRepo>("add_novel_repo", { indexUrl }),
  deleteNovelRepo: (repoId: number) => call<void>("delete_novel_repo", { repoId }),
  fetchExtensions: (force = false) => call<ExtensionsPayload>("fetch_extensions", { force }),
  installExtension: (pkgName: string, apkUrl?: string) => call<void>("install_extension", { pkgName, apkUrl }),
  uninstallExtension: (pkgName: string) => call<void>("uninstall_extension", { pkgName }),
  updateExtension: (pkgName: string) => call<void>("update_extension", { pkgName }),
  getSuwayomiUrl: () => call<string>("get_suwayomi_url"),
  setSuwayomiUrl: (url: string) => call<string>("set_suwayomi_url", { url }),
  checkSuwayomiStatus: (url?: string) => call<SuwayomiStatus>("check_suwayomi_status", { url }),
  browseSource: (sourceId: string, mode: "popular" | "latest" | "search", query?: string, page = 1) =>
    call<RemoteMangaItem[]>("browse_source", { sourceId, mode, query, page }),
  globalSearch: (query: string, sourceIds: string[]) =>
    call<GlobalSearchResult[]>("global_search", { query, sourceIds }),
  /** One source, with a backend per-source timeout; used for progressive Global Search. */
  searchSource: (sourceId: string, query: string) =>
    call<GlobalSearchResult>("search_source", { sourceId, query }),
  openRemoteManga: (sourceId: string, mangaUrl: string) =>
    call<MangaDetail>("open_remote_manga", { sourceId, mangaUrl }),
  getEngineStatus: () => call<EngineStatus>("get_engine_status"),
  retryEngineSetup: () => call<void>("retry_engine_setup"),
  getCloudflareStatus: () => call<CloudflareStatus>("get_cloudflare_status"),
  setCloudflareBypass: (enabled: boolean) => call<CloudflareStatus>("set_cloudflare_bypass", { enabled }),

  // Discord Rich Presence (best-effort: callers ignore failures)
  setDiscordRpcEnabled: (enabled: boolean, showIdle: boolean) =>
    call<void>("set_discord_rpc_enabled", { enabled, showIdle }),
  updateDiscordPresence: (payload: DiscordPresencePayload) => call<void>("update_discord_presence", { payload }),
  clearDiscordPresence: () => call<void>("clear_discord_presence"),
};

/** What the reader reports to Discord (`update_discord_presence`). */
export interface DiscordPresencePayload {
  mangaTitle: string;
  chapterNumber: number;
  chapterTitle?: string | null;
  coverUrl?: string | null;
  /** Lets the backend find a public cover (tracker links) when `coverUrl` is a local one. */
  mangaId?: number | null;
  /** 1-based. */
  page: number;
  totalPages: number;
  isReading: boolean;
}
