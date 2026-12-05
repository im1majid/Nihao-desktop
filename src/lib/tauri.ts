import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  Category,
  Chapter,
  EngineStatus,
  ExtensionRepo,
  ExtensionsPayload,
  GlobalSearchResult,
  HistoryEntry,
  LibraryStats,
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
export const getProxyUrl = (url: string) => `${BASE}/proxy?url=${encodeURIComponent(url)}`;

export async function pickLocalFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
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
  refreshLibrary: () => call<number>("refresh_library"),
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
  updateProgress: (chapterId: number, page: number, durationSecs?: number, incognito?: boolean) =>
    call<void>("update_progress", { chapterId, page, durationSecs, incognito }),
  toggleChapterBookmark: (chapterId: number) => call<boolean>("toggle_chapter_bookmark", { chapterId }),
  markChapterRead: (chapterId: number, read: boolean) => call<void>("mark_chapter_read", { chapterId, read }),

  // Sources, Extensions & Suwayomi
  getSources: () => call<SourceInfo[]>("get_sources"),
  getExtensionRepos: () => call<ExtensionRepo[]>("get_extension_repos"),
  addExtensionRepo: (indexUrl: string) => call<ExtensionRepo>("add_extension_repo", { indexUrl }),
  deleteExtensionRepo: (repoId: number) => call<void>("delete_extension_repo", { repoId }),
  fetchExtensions: () => call<ExtensionsPayload>("fetch_extensions"),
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
};
