/** Mihon's ReadingMode (without DEFAULT): Paged L→R, Paged R→L, Paged vertical, Long strip, Long strip with gaps. */
export type ReaderMode = "ltr" | "rtl" | "vertical" | "webtoon" | "continuous_vertical";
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
  notes: string;
}

export interface MangaWithCounts extends Manga {
  unreadCount: number;
  chapterCount: number;
  categoryIds: number[];
  /** The newest chapter out so far has been read. */
  caughtUp: boolean;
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
  scanlator: string | null;
  downloaded: boolean;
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
  downloaded: boolean;
}

export interface SourceInfo {
  id: string;
  name: string;
  lang: string;
  isLocal: boolean;
  iconUrl: string | null;
  isSuwayomi: boolean;
  /** Its entries are novels: text chapters instead of pages. */
  isNovel: boolean;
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

/** A list of LNReader plugins the user added. */
export interface NovelRepo {
  id: number;
  indexUrl: string;
  name: string;
  website: string;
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
  /** An LNReader plugin rather than a Mihon extension. */
  isNovel: boolean;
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

/** A chapter waiting to be downloaded. */
export interface DownloadItem {
  /** `null`: a chapter the engine downloads that isn't in the app's own database. */
  chapterId: number | null;
  /** The engine's id of a comic chapter; `null` for novels. */
  engineId: number | null;
  mangaId: number | null;
  mangaTitle: string;
  chapterName: string;
  state: "queued" | "downloading" | "error";
  /** 0 to 1, for comics. */
  progress: number | null;
  error: string | null;
}

export interface DownloadQueue {
  paused: boolean;
  items: DownloadItem[];
}

export interface DownloadedChapter {
  chapterId: number | null;
  engineId: number | null;
  name: string;
}

/** An entry with downloaded chapters. */
export interface DownloadedEntry {
  /** `null`: the engine has it, but the app no longer knows the entry. */
  mangaId: number | null;
  title: string;
  sourceName: string;
  isNovel: boolean;
  bytes: number;
  folder: string;
  chapters: DownloadedChapter[];
}

export interface DownloadedList {
  entries: DownloadedEntry[];
  /** Why comics are missing from the list. */
  error: string | null;
}

/** A picture or font the user added to the novel reader. */
export interface ReaderAsset {
  file: string;
  name: string;
  kind: "image" | "font";
}

export interface EngineStatus {
  /** `setup` / `setup_error`: the first-run download of Suwayomi-Server and its Java runtime. */
  status: "starting" | "setup" | "ready" | "error" | "setup_error";
  message: string | null;
  stage?: "download" | "extract" | "verify" | null;
  progress?: number | null;
  doneBytes?: number | null;
  totalBytes?: number | null;
}

/** Optional FlareSolverr helper that lets the engine get past Cloudflare. */
export interface CloudflareStatus {
  enabled: boolean;
  state: "off" | "downloading" | "extracting" | "starting" | "running" | "error";
  progress?: number | null;
  doneBytes?: number | null;
  totalBytes?: number | null;
  message?: string | null;
}

export interface TrackStatus {
  name: string;
  value: number;
}

export interface Tracker {
  id: number;
  name: string;
  iconUrl: string;
  isLoggedIn: boolean;
  /** OAuth trackers have one; the others log in with a username/e-mail and password. */
  authUrl: string | null;
  supportsReadingDates: boolean;
  supportsPrivateTracking: boolean;
  supportsTrackDeletion: boolean;
  scores: string[];
  statuses: TrackStatus[];
}

export interface TrackRecord {
  id: number;
  trackerId: number;
  remoteId: string;
  remoteUrl: string;
  title: string;
  status: number;
  lastChapterRead: number;
  totalChapters: number;
  score: number;
  displayScore: string;
  /** Unix milliseconds; 0 when unset. */
  startDate: number;
  finishDate: number;
  private: boolean;
}

export interface TrackSearchResult {
  trackerId: number;
  remoteId: string;
  title: string;
  coverUrl: string;
  summary: string;
  publishingStatus: string;
  publishingType: string;
  startDate: string;
  totalChapters: number;
  trackingUrl: string;
}

export interface MangaTracking {
  /** False for local entries: Suwayomi can only track its own entries. */
  supported: boolean;
  trackers: Tracker[];
  records: TrackRecord[];
}

export interface TrackPatch {
  status?: number;
  lastChapterRead?: number;
  scoreString?: string;
  startDate?: number;
  finishDate?: number;
  private?: boolean;
}

export interface LibraryUpdateResult {
  timestamp: number;
  newChapterIds: number[];
  newNovelChapterIds: number[];
}
