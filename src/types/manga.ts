export type ReaderMode = "webtoon" | "rtl" | "ltr";
export type FitMode = "width" | "height" | "original";
export type Language = "en" | "ar";
export type NavTab = "library" | "updates" | "history" | "browse" | "settings";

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
}

