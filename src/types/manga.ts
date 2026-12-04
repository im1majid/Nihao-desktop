export type ReaderMode = "webtoon" | "rtl" | "ltr";
export type FitMode = "width" | "height" | "original";
export type Language = "en" | "ar";
export type NavTab = "library" | "updates" | "history" | "browse" | "more";
export type BrowseTab = "sources" | "extensions" | "migrate";
export type LibrarySort = "title" | "unread" | "added";

export interface Manga {
  id: number;
  sourceId: string;
  url: string;
  title: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres: string[];
  /** 0 unknown, 1 ongoing, 2 completed, 3 licensed, 4 publishing finished, 5 cancelled, 6 on hiatus */
  status: number;
  cover: string | null;
  favorite: boolean;
  favoriteAt: number | null;
  addedAt: number;
}

export interface MangaWithCounts extends Manga {
  unreadCount: number;
  chapterCount: number;
  categoryIds: number[];
}

export interface Chapter {
  id: number;
  mangaId: number;
  url: string;
  name: string;
  chapterNumber: number;
  dateUpload: number | null;
  sortOrder: number;
  read: boolean;
  bookmark: boolean;
  lastPageRead: number;
  pageCount: number;
}

export interface Page {
  index: number;
  chapterId: number;
  filename: string;
}

export interface Category {
  id: number;
  name: string;
  sortOrder: number;
  flags: number;
}

export interface MangaDetail {
  manga: MangaWithCounts;
  chapters: Chapter[];
  categories: Category[];
}

export interface HistoryEntry {
  id: number;
  mangaId: number;
  mangaTitle: string;
  chapterId: number;
  chapterName: string;
  chapterNumber: number;
  readAt: number | null;
  readDuration: number;
  inLibrary: boolean;
}

export interface UpdateEntry {
  mangaId: number;
  mangaTitle: string;
  chapterId: number;
  chapterName: string;
  chapterNumber: number;
  dateUpload: number | null;
}

export interface ReaderSettings {
  mode: ReaderMode;
  fitMode: FitMode;
  language: Language;
  preloadCount: number;
}

export interface SourceInfo {
  id: string;
  name: string;
  lang: string;
  isLocal: boolean;
  iconUrl: string | null;
  isSuwayomi: boolean;
}

export interface ExtensionRepo {
  id: number;
  baseUrl: string;
  indexUrl: string;
  name: string;
  shortName: string | null;
  website: string;
  discord: string | null;
  signingKey: string;
  addedAt: number;
}

export interface ExtensionSourceEntry {
  id: number;
  name: string;
  lang: string;
  baseUrl: string;
}

export interface ExtensionItem {
  name: string;
  pkgName: string;
  apkUrl: string;
  iconUrl: string;
  versionName: string;
  versionCode: number;
  lang: string;
  nsfw: boolean;
  isMixed: boolean;
  repoName: string;
  installed: boolean;
  hasUpdate: boolean;
  sources: ExtensionSourceEntry[];
}

export interface ExtensionsPayload {
  installed: ExtensionItem[];
  available: ExtensionItem[];
  suwayomiConnected: boolean;
  errors: string[];
}

export interface RemoteMangaItem {
  sourceId: string;
  url: string;
  title: string;
  cover: string | null;
  inLibrary: boolean;
}

export interface GlobalSearchResult {
  sourceId: string;
  sourceName: string;
  lang: string;
  items: RemoteMangaItem[];
  error: string | null;
}

export interface SuwayomiStatus {
  connected: boolean;
  url: string;
  version: string | null;
  extensionCount: number;
  sourceCount: number;
  error: string | null;
}

export interface LibraryStats {
  mangaCount: number;
  chapterCount: number;
  readCount: number;
  unreadCount: number;
  totalReadDurationSecs: number;
  localCount: number;
}

export interface DownloadItem {
  chapterId: number;
  mangaId: number;
  mangaTitle: string;
  chapterName: string;
  status: "queued" | "downloaded";
  addedAt: number;
}

export interface EngineStatus {
  status: "starting" | "ready" | "error";
  message: string | null;
}
