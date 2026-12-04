import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  Category,
  Chapter,
  HistoryEntry,
  MangaDetail,
  MangaWithCounts,
  Page,
  SourceInfo,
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

export async function pickLocalFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
}

export const api = {
  getLibrary: (categoryId?: number, search?: string, favoritesOnly = true) =>
    call<MangaWithCounts[]>("get_library", { categoryId, search, favoritesOnly }),
  getMangaDetail: (mangaId: number) => call<MangaDetail>("get_manga_detail", { mangaId }),
  addLocalFolder: (path: string) => call<MangaWithCounts[]>("add_local_folder", { path }),
  toggleFavorite: (mangaId: number) => call<boolean>("toggle_favorite", { mangaId }),
  getCategories: () => call<Category[]>("get_categories"),
  createCategory: (name: string) => call<Category>("create_category", { name }),
  setMangaCategories: (mangaId: number, categoryIds: number[]) =>
    call<void>("set_manga_categories", { mangaId, categoryIds }),
  getHistory: (limit?: number) => call<HistoryEntry[]>("get_history", { limit }),
  getUpdates: (limit?: number) => call<UpdateEntry[]>("get_updates", { limit }),
  getSources: () => call<SourceInfo[]>("get_sources"),
  getChapters: (mangaId: number) => call<Chapter[]>("get_chapters", { mangaId }),
  getChapterPages: (chapterId: number) => call<Page[]>("get_chapter_pages", { chapterId }),
  updateProgress: (chapterId: number, page: number, durationSecs?: number) =>
    call<void>("update_progress", { chapterId, page, durationSecs }),
  toggleChapterBookmark: (chapterId: number) => call<boolean>("toggle_chapter_bookmark", { chapterId }),
  markChapterRead: (chapterId: number, read: boolean) => call<void>("mark_chapter_read", { chapterId, read }),
};

