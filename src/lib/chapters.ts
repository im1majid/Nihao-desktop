// Chapter list rules shared by the entry screen and the reader, after Mihon's
// MangaScreenModel (filters, sort, scanlator exclusion) and ReaderViewModel (reading order).
import type { ChapterSettings, ChapterSort, TriState } from "../store/useAppStore";
import type { Chapter } from "../types/manga";

export const passes = (state: TriState, value: boolean) => state === 0 || (state === 1 ? value : !value);

export function sortChapters(list: Chapter[], sort: ChapterSort, desc: boolean): Chapter[] {
  const key = (c: Chapter) =>
    sort === "number" ? c.chapterNumber : sort === "upload" ? (c.dateUpload ?? 0) : c.sortOrder;
  const sorted = [...list].sort((a, b) => key(a) - key(b) || a.sortOrder - b.sortOrder);
  return desc ? sorted.reverse() : sorted;
}

/** Whether the entry's "Exclude scanlators" setting hides this chapter. */
export const isExcludedScanlator = (c: Chapter, excluded: string[]) =>
  !!c.scanlator && excluded.length > 0 && excluded.includes(c.scanlator);

/** Every distinct scanlator of the entry's chapters, sorted case-insensitively (Mihon's order). */
export const scanlatorsOf = (chapters: Chapter[]) =>
  [...new Set(chapters.map((c) => c.scanlator).filter((s): s is string => !!s))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );

/** The chapter list as the entry screen shows it: filters, excluded scanlators and sort applied. */
export function visibleChapters(chapters: Chapter[], s: ChapterSettings): Chapter[] {
  const filtered = chapters.filter(
    (c) =>
      passes(s.downloaded, c.downloaded) &&
      passes(s.unread, !c.read) &&
      passes(s.bookmarked, c.bookmark) &&
      !isExcludedScanlator(c, s.excludedScanlators),
  );
  return sortChapters(filtered, s.sort, s.sortDesc);
}

/**
 * The chapters the reader moves through, oldest first in the entry's sort mode, without
 * excluded scanlators. "Skip read chapters" drops read ones. The open chapter always stays in
 * the list so its neighbours can be found.
 */
export function readerChapters(chapters: Chapter[], s: ChapterSettings, currentId: number, skipRead: boolean): Chapter[] {
  const list = chapters.filter(
    (c) => c.id === currentId || (!isExcludedScanlator(c, s.excludedScanlators) && !(skipRead && c.read)),
  );
  return sortChapters(list, s.sort, false);
}

/** The next unread chapter in the shown list's reading direction (Mihon's Resume / Start button). */
export function nextUnread(visible: Chapter[], sortDesc: boolean): Chapter | undefined {
  const list = sortDesc ? [...visible].reverse() : visible;
  return list.find((c) => !c.read);
}

/**
 * Mihon's calculateChapterGap: how many whole chapter numbers lie between two chapters, when
 * both have a known number.
 */
export function chapterGap(higher: Chapter | null | undefined, lower: Chapter | null | undefined): number {
  if (!higher || !lower) return 0;
  const h = higher.chapterNumber;
  const l = lower.chapterNumber;
  if (!(h >= 0) || !(l >= 0)) return 0;
  return Math.max(0, Math.floor(h) - Math.floor(l) - 1);
}
