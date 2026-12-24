// The reader: Mihon's ReaderActivity (bars, sheets, tap zones, filters) over a paged or long-strip
// viewer, with mouse zoom (double-click / Ctrl+wheel, anchored at the cursor) and drag panning.
// The same component runs in the main window and in the pop-out reader window.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MODE_ICONS, ORIENTATION_ICONS, OrientationSheet, ReaderSettingsSheet, ReadingModeSheet } from "../components/reader/ReaderSheets";
import ReaderAppBars, { type ChapterNavigatorType } from "../components/reader/ReaderAppBars";
import PageView from "../components/reader/PageView";
import { dockToMain, notifyMain } from "../lib/readerWindow";
import { api, getPageUrl } from "../lib/tauri";
import type { ProcessOptions } from "../reader/imageProcessing";
import { COLOR_FILTER_MODES, READING_MODES, argb, isWebtoon, rotationOf, tapAction, type NavAction } from "../reader/settings";
import { useAppStore, useM, useT } from "../store/useAppStore";
import type { Chapter, Page, ReaderMode } from "../types/manga";
import { chapterGap } from "../lib/chapters";
import { isNovelSource } from "../lib/novel";
import NovelReader from "./NovelReader";
import { CheckCircle2, Info, TriangleAlert } from "lucide-react";

const BACKGROUND: Record<string, string> = {
  white: "bg-white",
  gray: "bg-[#202125]",
  black: "bg-black",
};

const DOUBLE_TAP_ZOOM = 2;
const MAX_ZOOM = 5;
const ZOOM_MS = 250;
/** How long a click waits for a second one before it counts as a tap. */
const DOUBLE_CLICK_MS = 230;

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Displayed size of a w×h page in a W×H viewer for Mihon's scale type (1..6). */
function fitSize(w: number, h: number, W: number, H: number, scaleType: number) {
  let s: number;
  switch (scaleType) {
    case 2:
      return { w: W, h: H };
    case 3:
      s = W / w;
      break;
    case 4:
      s = H / h;
      break;
    case 5:
      s = 1;
      break;
    case 6:
      s = h > w ? W / w : H / h;
      break;
    default:
      s = Math.min(W / w, H / h);
  }
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/**
 * Mihon's ChapterTransition: what was finished and what comes next (or what came before and
 * the current chapter), a warning when chapters are skipped, or that there is none.
 */
function ChapterTransition({
  kind,
  current,
  other,
  light,
}: {
  kind: "next" | "prev";
  current: Chapter;
  other: Chapter | null;
  /** The reader background is white: dark text. */
  light: boolean;
}) {
  const { m, mp } = useM();
  const text = light ? "text-zinc-900" : "text-zinc-100";
  const border = light ? "border-black/20" : "border-white/25";
  const topLabel = m(kind === "next" ? "transition_finished" : "transition_previous");
  const bottomLabel = m(kind === "next" ? "transition_next" : "transition_current");
  const top = kind === "next" ? current : other;
  const bottom = kind === "next" ? other : current;
  const gap = kind === "next" ? chapterGap(other, current) : chapterGap(current, other);
  const fallback = m(kind === "next" ? "transition_no_next" : "transition_no_previous");

  const chapterText = (label: string, ch: Chapter) => (
    <div>
      <p className="pb-1 text-base font-medium">{label}</p>
      <p className="line-clamp-5 text-xl leading-snug">
        {ch.downloaded && <CheckCircle2 className="me-1.5 inline size-5 -translate-y-px align-middle" aria-label={m("label_downloaded")} />}
        {ch.name}
      </p>
      {ch.scanlator && <p className="line-clamp-2 pt-0.5 text-xs opacity-[.78]">{ch.scanlator}</p>}
    </div>
  );
  const card = (icon: ReactNode, body: string) => (
    <div className={`flex items-center gap-4 self-center rounded-xl border px-4 py-3 text-sm ${border}`}>
      {icon}
      <span>{body}</span>
    </div>
  );
  const none = card(<Info className="size-6 shrink-0 text-m-primary" />, fallback);

  return (
    <div className={`flex h-full w-full items-center justify-center px-6 py-12 ${text}`} dir="auto">
      <div className="flex w-full max-w-[460px] flex-col">
        {top ? chapterText(topLabel, top) : none}
        {bottom ? (
          <>
            {gap > 0 && (
              <div className="mt-6 flex justify-center">
                {card(<TriangleAlert className="size-6 shrink-0 text-m-error" />, mp("missing_chapters_warning", gap, gap))}
              </div>
            )}
            <div className="mt-6">{chapterText(bottomLabel, bottom)}</div>
          </>
        ) : (
          <div className="mt-6 flex justify-center">{none}</div>
        )}
      </div>
    </div>
  );
}

/** A chapter mounted in the long strip, with its page list. */
interface StripSegment {
  chapter: Chapter;
  pages: Page[];
}

/** Preload the next chapter within this many pages of the end (Mihon: 5). */
const PRELOAD_NEXT_WITHIN = 5;

function Reader({ popout }: { popout: boolean }) {
  const { m } = useM();
  const t = useT();
  const reader = useAppStore((s) => s.reader)!;
  const detail = useAppStore((s) => s.detail);
  const prefs = useAppStore();
  const {
    setPage,
    closeReader,
    openAdjacentChapter,
    adjacentChapter,
    onChapterFinished,
    setSeriesReader,
    setPref,
    setReaderBookmark,
    loadChapterPages,
    switchReaderChapter,
  } = prefs;
  const mangaId = detail?.manga.id ?? reader.chapter.mangaId;
  const title = detail?.manga.title ?? "";
  const { chapter, pages, page } = reader;
  const total = pages.length;

  const series = prefs.readerSeries[String(mangaId)];
  const mode: ReaderMode = series?.mode ?? prefs.defaultMode;
  const orientation = series?.orientation ?? prefs.defaultOrientation;
  const rotation = rotationOf(orientation);
  const strip = isWebtoon(mode);
  const rtl = mode === "rtl";

  // ---- UI state ----
  const [menuVisible, setMenuVisible] = useState(false);
  const [sheet, setSheet] = useState<null | "mode" | "orientation" | "settings">(null);
  const [filterTab, setFilterTab] = useState(false);
  const [transition, setTransition] = useState<null | "next" | "prev">(null);
  const [part, setPart] = useState(0);
  const [parts, setParts] = useState(1);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [webUrl, setWebUrl] = useState<string | null>(null);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const directionRef = useRef<1 | -1>(1);

  const outer = useRef<HTMLDivElement>(null);
  /** Long strip: the page kept in place while content above it changes size. */
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null);
  const setAnchor = (el: HTMLElement | null) => {
    anchor.current = el ? { el, top: el.offsetTop } : null;
  };
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 }); // the outer box
  const local = rotation % 180 === 0 ? vp : { w: vp.h, h: vp.w }; // the (rotated) viewer box

  const showToast = useCallback((msg: string) => setToast(msg), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 1600);
    return () => clearTimeout(id);
  }, [toast]);

  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setVp({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setVp({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // ---- progress auto-save (debounced) ----
  // The position is kept per chapter, so moving on to another chapter (continuous reading, the
  // chapter buttons) first saves where the previous one was left.
  const pageRef = useRef(page);
  pageRef.current = page;
  const posRef = useRef({ chapterId: chapter.id, page });
  const savedKey = useRef("");
  const startedAt = useRef(Date.now());
  const saveAt = useCallback(
    async (chapterId: number, pageIndex: number) => {
      const key = `${chapterId}:${pageIndex}`;
      if (savedKey.current === key) return;
      savedKey.current = key;
      const secs = Math.round((Date.now() - startedAt.current) / 1000);
      startedAt.current = Date.now();
      try {
        const finished = await api.updateProgress(chapterId, pageIndex, secs, useAppStore.getState().incognitoMode);
        if (finished) onChapterFinished(mangaId);
        notifyMain({ mangaId });
      } catch {
        /* progress is best-effort */
      }
    },
    [mangaId, onChapterFinished],
  );
  const save = useCallback(() => saveAt(posRef.current.chapterId, posRef.current.page), [saveAt]);

  useLayoutEffect(() => {
    const prev = posRef.current;
    if (prev.chapterId !== chapter.id) void saveAt(prev.chapterId, prev.page);
    posRef.current = { chapterId: chapter.id, page };
  }, [chapter.id, page, saveAt]);

  useEffect(() => {
    const id = setTimeout(() => void save(), 600);
    return () => clearTimeout(id);
  }, [page, chapter.id, save]);
  useEffect(() => () => void save(), [save]);

  // ---- chapter links (Open in WebView / browser, Share) ----
  useEffect(() => {
    let live = true;
    api
      .getChapterWebUrl(chapter.id)
      .then((u) => live && setWebUrl(u))
      .catch(() => live && setWebUrl(null));
    return () => {
      live = false;
    };
  }, [chapter.id]);

  // ---- window: fullscreen pref, pop-out pin ----
  useEffect(() => {
    if (!prefs.readerFullscreen) return;
    void getCurrentWindow()
      .setFullscreen(true)
      .catch(() => {});
    return () => {
      void getCurrentWindow()
        .setFullscreen(false)
        .catch(() => {});
    };
  }, [prefs.readerFullscreen]);

  // Pop-out: closing the window with its own X still saves the page and tells the main window.
  useEffect(() => {
    if (!popout) return;
    const off = getCurrentWindow().onCloseRequested(async () => {
      await save();
      notifyMain({ mangaId });
    });
    return () => void off.then((f) => f()).catch(() => {});
  }, [popout, save, mangaId]);

  useEffect(() => {
    if (!popout) return;
    void getCurrentWindow()
      .isAlwaysOnTop()
      .then(setAlwaysOnTop)
      .catch(() => {});
  }, [popout]);

  const toggleFullscreen = useCallback(async (forceOff = false) => {
    try {
      const w = getCurrentWindow();
      const on = await w.isFullscreen();
      if (forceOff && !on) return false;
      await w.setFullscreen(forceOff ? false : !on);
      return true;
    } catch {
      return false; // not running inside Tauri
    }
  }, []);

  // ---- zoom (transform on the content, scroll position keeps the anchor in place) ----
  const zoomRef = useRef(1);
  const zoomAnim = useRef(0);
  const minZoom = strip && !prefs.webtoonDisableZoomOut ? 0.5 : 1;
  /** Horizontal offset that centres a zoomed-out strip. */
  const offsetX = useCallback((z: number) => (z < 1 ? (local.w * (1 - z)) / 2 : 0), [local.w]);
  const applyTransform = useCallback(
    (z: number) => {
      zoomRef.current = z;
      if (content.current) content.current.style.transform = z === 1 ? "" : `translateX(${offsetX(z)}px) scale(${z})`;
    },
    [offsetX],
  );

  /**
   * Zooms to `target`, keeping content point (cx, cy) (unscaled) moving to viewer point (px, py).
   * Without a point, the viewer's centre stays where it is.
   */
  const zoomTo = useCallback(
    (target: number, anchor?: { cx: number; cy: number; px: number; py: number }, animate = true) => {
      const sc = scroller.current;
      if (!sc) return;
      target = Math.min(MAX_ZOOM, Math.max(minZoom, target));
      cancelAnimationFrame(zoomAnim.current);
      const z0 = zoomRef.current;
      const a = anchor ?? {
        cx: (sc.scrollLeft + sc.clientWidth / 2 - offsetX(z0)) / z0,
        cy: (sc.scrollTop + sc.clientHeight / 2) / z0,
        px: sc.clientWidth / 2,
        py: sc.clientHeight / 2,
      };
      // Where the anchor is on screen now, so the motion starts from there.
      const p0x = a.cx * z0 + offsetX(z0) - sc.scrollLeft;
      const p0y = a.cy * z0 - sc.scrollTop;
      const step = (f: number) => {
        const z = z0 + (target - z0) * f;
        applyTransform(z);
        const px = p0x + (a.px - p0x) * f;
        const py = p0y + (a.py - p0y) * f;
        sc.scrollLeft = a.cx * z + offsetX(z) - px;
        sc.scrollTop = a.cy * z - py;
      };
      setZoomed(Math.abs(target - 1) > 0.001);
      if (!animate) {
        step(1);
        return;
      }
      const start = performance.now();
      const frame = (now: number) => {
        const f = Math.min(1, (now - start) / ZOOM_MS);
        step(easeInOut(f));
        if (f < 1) zoomAnim.current = requestAnimationFrame(frame);
      };
      zoomAnim.current = requestAnimationFrame(frame);
    },
    [applyTransform, minZoom, offsetX],
  );

  /** A screen point as a point in the (possibly rotated) viewer. */
  const toLocal = useCallback(
    (clientX: number, clientY: number) => {
      const sc = scroller.current!;
      const r = sc.getBoundingClientRect();
      const dx = clientX - (r.left + r.width / 2);
      const dy = clientY - (r.top + r.height / 2);
      const a = (rotation * Math.PI) / 180;
      return {
        x: dx * Math.cos(a) + dy * Math.sin(a) + sc.clientWidth / 2,
        y: -dx * Math.sin(a) + dy * Math.cos(a) + sc.clientHeight / 2,
      };
    },
    [rotation],
  );

  const anchorAt = useCallback(
    (clientX: number, clientY: number) => {
      const sc = scroller.current!;
      const p = toLocal(clientX, clientY);
      const z = zoomRef.current;
      return { cx: (sc.scrollLeft + p.x - offsetX(z)) / z, cy: (sc.scrollTop + p.y) / z, px: p.x, py: p.y };
    },
    [toLocal, offsetX],
  );

  const toggleZoomAt = useCallback(
    (clientX: number, clientY: number) => {
      const a = anchorAt(clientX, clientY);
      zoomTo(Math.abs(zoomRef.current - 1) > 0.001 ? 1 : DOUBLE_TAP_ZOOM, a);
    },
    [anchorAt, zoomTo],
  );

  // ---- paged layout ----
  const doubleTapEnabled = strip ? prefs.webtoonDoubleTapZoomEnabled : true;
  const fitted = useMemo(
    () => (natural && local.w > 0 ? fitSize(natural.w, natural.h, local.w, local.h, prefs.imageScaleType) : null),
    [natural, local.w, local.h, prefs.imageScaleType],
  );

  const processing: ProcessOptions = strip
    ? {
        crop: prefs.cropBordersWebtoon,
        split: prefs.dualPageSplitWebtoon,
        splitInvert: prefs.dualPageInvertWebtoon,
        rotate: prefs.dualPageRotateToFitWebtoon,
        rotateInvert: prefs.dualPageRotateToFitInvertWebtoon,
        rtl: false,
      }
    : {
        crop: prefs.cropBorders,
        split: prefs.dualPageSplitPaged,
        splitInvert: prefs.dualPageInvertPaged,
        rotate: prefs.dualPageRotateToFit,
        rotateInvert: prefs.dualPageRotateToFitInvert,
        rtl,
      };

  /** Mihon's zoom start position (1 automatic, 2 left, 3 right, 4 center) for a page wider than the viewer. */
  const startPosition = useCallback(
    (forward: boolean) => {
      const sc = scroller.current;
      if (!sc) return;
      const max = sc.scrollWidth - sc.clientWidth;
      const zs = useAppStore.getState().zoomStart;
      const pos = zs === 2 ? "left" : zs === 3 ? "right" : zs === 4 ? "center" : mode === "ltr" ? "left" : rtl ? "right" : "center";
      const left = pos === "center" ? max / 2 : (pos === "left") === forward ? 0 : max;
      sc.scrollTo({ left, top: 0 });
    },
    [mode, rtl],
  );

  // A new page's size is unknown until it loads.
  useLayoutEffect(() => {
    if (!strip) setNatural(null);
  }, [strip, page, part, transition]);

  // New page (or piece, or transition): zoom back out and go to the start position.
  useLayoutEffect(() => {
    if (strip) return;
    cancelAnimationFrame(zoomAnim.current);
    applyTransform(1);
    setZoomed(false);
    startPosition(directionRef.current === 1);
  }, [strip, page, part, transition, fitted, applyTransform, startPosition]);

  // "Automatically zoom into wide images" (fit screen only), as Mihon does after half a second.
  useEffect(() => {
    if (strip || transition || !fitted || !natural || !prefs.landscapeZoom || prefs.imageScaleType !== 1) return;
    if (natural.w <= natural.h || fitted.h >= local.h - 1) return;
    const id = setTimeout(() => {
      const forward = directionRef.current === 1;
      const zs = useAppStore.getState().zoomStart;
      const pos = zs === 2 ? "left" : zs === 3 ? "right" : zs === 4 ? "center" : mode === "ltr" ? "left" : rtl ? "right" : "center";
      const x0 = (local.w - fitted.w) / 2;
      const atStart = (pos === "left") === forward;
      const cx = pos === "center" ? local.w / 2 : atStart ? x0 : x0 + fitted.w;
      const px = pos === "center" ? local.w / 2 : atStart ? 0 : local.w;
      zoomTo(local.h / fitted.h, { cx, cy: (local.h - fitted.h) / 2, px, py: 0 });
    }, 500);
    return () => clearTimeout(id);
  }, [strip, transition, fitted, natural, local.w, local.h, prefs.landscapeZoom, prefs.imageScaleType, mode, rtl, zoomTo]);



  // ---- flash on page change ----
  const flips = useRef(0);
  const lastFlip = useRef(`${page}:${part}`);
  useEffect(() => {
    const key = `${page}:${part}`;
    if (key === lastFlip.current) return;
    lastFlip.current = key;
    const { flashOnPageChange, flashPageInterval, flashDurationMillis, flashColor } = useAppStore.getState();
    if (!flashOnPageChange) return;
    flips.current += 1;
    if (flips.current % Math.max(1, flashPageInterval) !== 0) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (flashColor === "white_black") {
      setFlash("white");
      timers.push(setTimeout(() => setFlash("black"), flashDurationMillis / 2));
    } else setFlash(flashColor);
    timers.push(setTimeout(() => setFlash(null), flashDurationMillis));
    return () => timers.forEach(clearTimeout);
  }, [page, part]);

  // ---- navigation ----
  // (`prefs` subscribes to the whole store, so these follow the chapter list and its settings.)
  const prevChapter = adjacentChapter(-1);
  const nextChapter = adjacentChapter(1);

  // A new chapter starts on its pages, not on a transition.
  const shownChapter = useRef(chapter.id);
  useLayoutEffect(() => {
    if (shownChapter.current === chapter.id) return;
    shownChapter.current = chapter.id;
    setTransition(null);
  }, [chapter.id]);

  // ---- preloading: fetch the neighbouring chapters' page lists ahead of time ----
  const [preloaded, setPreloaded] = useState<Record<number, Page[]>>({});
  const preload = useCallback(
    (ch: Chapter | null) => {
      if (!ch) return;
      void loadChapterPages(ch.id)
        .then((list) => list.length > 0 && setPreloaded((p) => (p[ch.id] ? p : { ...p, [ch.id]: list })))
        .catch(() => {});
    },
    [loadChapterPages],
  );
  useEffect(() => {
    if (total - page <= PRELOAD_NEXT_WITHIN) preload(nextChapter);
    if (page < 2) preload(prevChapter);
  }, [page, total, nextChapter, prevChapter, preload]);

  // Warm the decoder for the next pages, running on into the next chapter's first ones.
  useEffect(() => {
    if (strip) return;
    const urls = [page + 1, page + 2].filter((i) => i < total).map((i) => getPageUrl(chapter.id, i));
    const next = nextChapter && preloaded[nextChapter.id];
    if (next && total - page <= 2) urls.push(...next.slice(0, 2).map((p) => getPageUrl(nextChapter.id, p.index)));
    for (const src of urls) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = src;
    }
  }, [strip, page, total, chapter.id, nextChapter, preloaded]);

  const exitReader = useCallback(async () => {
    await save();
    if (popout) {
      notifyMain({ mangaId });
      await getCurrentWindow()
        .close()
        .catch(() => {});
    } else {
      await closeReader();
    }
  }, [save, popout, mangaId, closeReader]);

  const openNext = useCallback(() => {
    void save().then(() => openAdjacentChapter(1));
  }, [save, openAdjacentChapter]);
  /** Reading on past the end: the next chapter from its first page. */
  const continueNext = useCallback(() => {
    void save().then(() => openAdjacentChapter(1, 0));
  }, [save, openAdjacentChapter]);
  const openPrevious = useCallback(
    (atEnd: boolean) => {
      void save().then(() => openAdjacentChapter(-1, atEnd ? -1 : undefined));
    },
    [save, openAdjacentChapter],
  );

  const goTo = useCallback(
    (i: number) => {
      const target = Math.max(0, Math.min(total - 1, i));
      directionRef.current = target >= pageRef.current ? 1 : -1;
      setTransition(null);
      setPart(0);
      setPage(target);
      if (strip) {
        const el = content.current?.querySelector<HTMLElement>(`[data-ch="${chapter.id}"][data-page="${target}"]`);
        el?.scrollIntoView({ block: "start" });
        setAnchor(el ?? null);
      }
    },
    [strip, total, setPage, chapter.id],
  );

  /** Pans across a page larger than the viewer before turning it ("Pan wide images", or zoomed in). */
  const pan = useCallback(
    (dir: 1 | -1) => {
      const sc = scroller.current;
      if (!sc || (!useAppStore.getState().navigateToPan && zoomRef.current <= 1.001)) return false;
      const behavior: ScrollBehavior = useAppStore.getState().pageTransitions ? "smooth" : "auto";
      const maxX = sc.scrollWidth - sc.clientWidth;
      const maxY = sc.scrollHeight - sc.clientHeight;
      const x = sc.scrollLeft;
      const y = sc.scrollTop;
      if (mode === "ltr" || mode === "rtl") {
        const xDir = (mode === "ltr" ? 1 : -1) * dir;
        if (xDir > 0 ? x < maxX - 1 : x > 1) {
          sc.scrollBy({ left: xDir * sc.clientWidth * 0.9, behavior });
          return true;
        }
        if (dir > 0 ? y < maxY - 1 : y > 1) {
          // Next row of a zoomed page: back to the side it starts on.
          const rowStart = (mode === "ltr") === dir > 0 ? 0 : maxX;
          sc.scrollTo({ left: rowStart, top: y + dir * sc.clientHeight * 0.9, behavior });
          return true;
        }
        return false;
      }
      if (dir > 0 ? y < maxY - 1 : y > 1) {
        sc.scrollBy({ top: dir * sc.clientHeight * 0.9, behavior });
        return true;
      }
      return false;
    },
    [mode],
  );

  const moveForward = useCallback(() => {
    directionRef.current = 1;
    if (strip) {
      const sc = scroller.current;
      if (!sc) return;
      if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) {
        if (nextChapter) continueNext();
        return;
      }
      sc.scrollBy({ top: sc.clientHeight * 0.75, behavior: prefs.pageTransitions ? "smooth" : "auto" });
      return;
    }
    if (transition === "prev") return setTransition(null);
    if (transition === "next") {
      if (nextChapter) continueNext();
      return;
    }
    if (pan(1)) return;
    if (part >= 0 && part < parts - 1) return setPart(part + 1);
    if (page < total - 1) {
      setPart(0);
      setPage(page + 1);
      return;
    }
    // Like Mihon's pager: straight on into the next chapter unless the transition is forced, chapters
    // are skipped, or the next chapter isn't loaded yet.
    if (prefs.alwaysShowChapterTransition || !nextChapter || chapterGap(nextChapter, chapter) > 0 || !preloaded[nextChapter.id])
      setTransition("next");
    else continueNext();
  }, [strip, nextChapter, continueNext, prefs.pageTransitions, prefs.alwaysShowChapterTransition, transition, pan, part, parts, page, total, setPage, chapter, preloaded]);

  const moveBackward = useCallback(() => {
    directionRef.current = -1;
    if (strip) {
      const sc = scroller.current;
      if (!sc) return;
      if (sc.scrollTop <= 1) {
        if (prevChapter) openPrevious(true);
        return;
      }
      sc.scrollBy({ top: -sc.clientHeight * 0.75, behavior: prefs.pageTransitions ? "smooth" : "auto" });
      return;
    }
    if (transition === "next") return setTransition(null);
    if (transition === "prev") {
      if (prevChapter) openPrevious(true);
      return;
    }
    if (pan(-1)) return;
    const current = part < 0 ? parts - 1 : part;
    if (current > 0) return setPart(current - 1);
    if (page > 0) {
      setPart(-1); // the previous page's last piece, once it's known
      setPage(page - 1);
      return;
    }
    if (prefs.alwaysShowChapterTransition || !prevChapter || chapterGap(chapter, prevChapter) > 0 || !preloaded[prevChapter.id])
      setTransition("prev");
    else openPrevious(true);
  }, [strip, prevChapter, openPrevious, prefs.pageTransitions, prefs.alwaysShowChapterTransition, transition, pan, part, parts, page, setPage, chapter, preloaded]);

  const runAction = useCallback(
    (action: NavAction) => {
      if (action === "forward") moveForward();
      else if (action === "backward") moveBackward();
      else setMenuVisible((v) => !v);
    },
    [moveForward, moveBackward],
  );

  // ---- pointer: tap zones, double-click zoom, drag to pan ----
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const tap = useCallback(
    (clientX: number, clientY: number) => {
      if (menuVisible) return setMenuVisible(false);
      const r = outer.current!.getBoundingClientRect();
      const zone = strip ? prefs.navigationModeWebtoon : prefs.navigationModePager;
      const invert = strip ? prefs.webtoonNavInverted : prefs.pagerNavInverted;
      runAction(tapAction(mode, zone, invert, (clientX - r.left) / r.width, (clientY - r.top) / r.height));
    },
    [menuVisible, strip, prefs.navigationModeWebtoon, prefs.navigationModePager, prefs.webtoonNavInverted, prefs.pagerNavInverted, mode, runAction],
  );

  const onClick = (e: React.MouseEvent) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const { clientX, clientY } = e;
    if (e.detail >= 2 && doubleTapEnabled) {
      if (clickTimer.current) clearTimeout(clickTimer.current);
      clickTimer.current = null;
      if (e.detail === 2) toggleZoomAt(clientX, clientY);
      return;
    }
    if (!doubleTapEnabled) return tap(clientX, clientY);
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(() => {
      clickTimer.current = null;
      tap(clientX, clientY);
    }, DOUBLE_CLICK_MS);
  };
  useEffect(() => () => void (clickTimer.current && clearTimeout(clickTimer.current)), []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      const sc = scroller.current;
      if (!d || !sc) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      if (!d.moved) {
        d.moved = true;
        setDragging(true);
      }
      // Screen motion into the rotated viewer's axes.
      const a = (rotation * Math.PI) / 180;
      const lx = dx * Math.cos(a) + dy * Math.sin(a);
      const ly = -dx * Math.sin(a) + dy * Math.cos(a);
      sc.scrollLeft -= lx;
      sc.scrollTop -= ly;
      d.x = ev.clientX;
      d.y = ev.clientY;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (drag.current?.moved) suppressClick.current = true;
      drag.current = null;
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Wheel: Ctrl zooms at the cursor; in paged mode, past the page's edge it turns the page.
  const wheelLock = useRef(0);
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        zoomTo(zoomRef.current * Math.exp(-e.deltaY * 0.0025), anchorAt(e.clientX, e.clientY), false);
        return;
      }
      if (strip || e.deltaY === 0) return;
      const down = e.deltaY > 0;
      const canScroll = down ? sc.scrollTop + sc.clientHeight < sc.scrollHeight - 1 : sc.scrollTop > 1;
      if (canScroll) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wheelLock.current < 350) return;
      wheelLock.current = now;
      (down ? moveForward : moveBackward)();
    };
    sc.addEventListener("wheel", onWheel, { passive: false });
    return () => sc.removeEventListener("wheel", onWheel);
  }, [strip, zoomTo, anchorAt, moveForward, moveBackward]);

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || sheet) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [role=slider]")) return;
      const sc = scroller.current;
      const handled = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (e.ctrlKey && (e.key === "=" || e.key === "+")) return handled(() => zoomTo(zoomRef.current * 1.25));
      if (e.ctrlKey && e.key === "-") return handled(() => zoomTo(zoomRef.current / 1.25));
      if (e.ctrlKey && e.key === "0") return handled(() => zoomTo(1));
      const scrollOr = (dy: number, fallback: () => void) => {
        if (!sc) return;
        const can = dy > 0 ? sc.scrollTop + sc.clientHeight < sc.scrollHeight - 1 : sc.scrollTop > 1;
        if (strip || can) sc.scrollBy({ top: dy });
        else fallback();
      };
      switch (e.key) {
        case "ArrowRight":
          return handled(rtl ? moveBackward : moveForward);
        case "ArrowLeft":
          return handled(rtl ? moveForward : moveBackward);
        case "ArrowDown":
          return handled(() => (mode === "vertical" && zoomRef.current <= 1.001 ? moveForward() : scrollOr(140, moveForward)));
        case "ArrowUp":
          return handled(() => (mode === "vertical" && zoomRef.current <= 1.001 ? moveBackward() : scrollOr(-140, moveBackward)));
        case " ":
        case "PageDown":
        case "PageUp": {
          const back = e.key === "PageUp" || (e.key === " " && e.shiftKey);
          return handled(back ? moveBackward : moveForward);
        }
        case "Home":
          return handled(() => goTo(0));
        case "End":
          return handled(() => goTo(total - 1));
        case "f":
        case "F":
          return handled(() => void toggleFullscreen());
        case "h":
        case "H":
        case "m":
        case "M":
          return handled(() => setMenuVisible((v) => !v));
        case "Escape":
          return handled(() => {
            if (zoomRef.current !== 1) return zoomTo(1);
            void toggleFullscreen(true).then((wasFullscreen) => {
              if (!wasFullscreen) void exitReader();
            });
          });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet, mode, rtl, strip, total, moveForward, moveBackward, goTo, toggleFullscreen, exitReader, zoomTo]);

  // ---- long strip: chapters back to back (Mihon's webtoon viewer) ----
  // The open chapter plus the ones loaded around it are mounted in one scroll stream. Crossing
  // into a neighbour makes it the open chapter (title, page counter, progress) without a reload.
  const [stream, setStream] = useState<StripSegment[]>(() => [{ chapter, pages }]);
  const [streamRev, setStreamRev] = useState(0);
  const streamChapter = useRef(chapter.id);
  /** The chapter the strip itself switched to; any other chapter change starts the strip over. */
  const selfSwitch = useRef<number | null>(null);
  let segments = stream;
  if (streamChapter.current !== chapter.id || !stream.some((sg) => sg.chapter.id === chapter.id)) {
    const mine = selfSwitch.current === chapter.id && stream.some((sg) => sg.chapter.id === chapter.id);
    streamChapter.current = chapter.id;
    selfSwitch.current = null;
    if (!mine) {
      segments = [{ chapter, pages }];
      setStream(segments);
      setStreamRev((r) => r + 1);
    }
  }
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const curIdx = segments.findIndex((sg) => sg.chapter.id === chapter.id);
  const firstSeg = segments[0];
  const lastSeg = segments[segments.length - 1];
  const beforeFirst = strip ? adjacentChapter(-1, firstSeg.chapter.id) : null;
  const afterLast = strip ? adjacentChapter(1, lastSeg.chapter.id) : null;
  const streamKey = segments.map((sg) => `${sg.chapter.id}:${sg.pages.length}`).join(",");

  // Scroll anchoring: keeps the page being read in place when chapters are added or dropped
  // above it, or pages above it finish loading.
  useLayoutEffect(() => {
    const el = content.current;
    if (!strip || !el) return;
    const fix = () => {
      const a = anchor.current;
      const sc = scroller.current;
      if (!a || !sc) return;
      if (!a.el.isConnected) return void (anchor.current = null);
      const d = a.el.offsetTop - a.top;
      if (d !== 0) {
        sc.scrollTop += d * zoomRef.current;
        a.top = a.el.offsetTop;
      }
    };
    const ro = new ResizeObserver(fix);
    ro.observe(el);
    fix();
    return () => ro.disconnect();
  }, [strip, streamKey]);

  // Append the next chapter near the end of the last one; prepend the previous one near the
  // start of the first. At most the open chapter and one on each side stay mounted.
  useEffect(() => {
    if (!strip || curIdx < 0) return;
    const forward = curIdx === segments.length - 1 && afterLast && total - page <= PRELOAD_NEXT_WITHIN ? afterLast : null;
    const backward = curIdx === 0 && beforeFirst && page < 2 ? beforeFirst : null;
    let live = true;
    const add = (target: Chapter, after: boolean) =>
      void loadChapterPages(target.id)
        .then((list) => {
          if (!live || list.length === 0) return;
          setStream((st) => {
            if (st.some((sg) => sg.chapter.id === target.id)) return st;
            const edge = after ? st[st.length - 1] : st[0];
            if (edge.chapter.id !== (after ? lastSeg : firstSeg).chapter.id) return st;
            const next = after ? [...st, { chapter: target, pages: list }] : [{ chapter: target, pages: list }, ...st];
            const cur = next.findIndex((sg) => sg.chapter.id === useAppStore.getState().reader?.chapter.id);
            return cur < 0 ? next : next.slice(Math.max(0, cur - 1), cur + 2);
          });
        })
        .catch(() => {});
    if (forward) add(forward, true);
    if (backward) add(backward, false);
    return () => {
      live = false;
    };
  }, [strip, curIdx, segments.length, afterLast, beforeFirst, total, page, loadChapterPages, lastSeg, firstSeg]);

  /** Set once the strip has settled on its start position; before that, nothing switches chapters. */
  const userScrolled = useRef(false);
  /** The page at the middle of the viewer changed: follow it, across chapters too. */
  const onStripPage = useRef<(el: HTMLElement) => void>(() => {});
  onStripPage.current = (el) => {
    // Until the reader is scrolled, the restored page stays put while the pages load.
    if (!userScrolled.current) return;
    setAnchor(el);
    const chId = Number(el.dataset.ch);
    const pg = Number(el.dataset.page);
    if (chId === chapter.id) return setPage(pg);
    const segs = segmentsRef.current;
    const to = segs.findIndex((sg) => sg.chapter.id === chId);
    const from = segs.findIndex((sg) => sg.chapter.id === chapter.id);
    if (to < 0) return;
    // Moving on past a chapter's end finishes it.
    if (to > from && from >= 0) posRef.current = { chapterId: chapter.id, page: segs[from].pages.length - 1 };
    selfSwitch.current = chId;
    switchReaderChapter(segs[to].chapter, segs[to].pages, pg);
  };

  useEffect(() => {
    if (!strip) return;
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) onStripPage.current(e.target as HTMLElement);
      },
      { root, rootMargin: "-50% 0px -50% 0px" },
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [strip, streamKey]);

  // Entering the strip (or starting it over on another chapter): back to the saved page.
  useLayoutEffect(() => {
    if (!strip) return;
    userScrolled.current = false;
    zoomRef.current = 1;
    if (content.current) content.current.style.transform = "";
    setZoomed(false);
    const id = requestAnimationFrame(() => {
      const el = content.current?.querySelector<HTMLElement>(
        `[data-ch="${posRef.current.chapterId}"][data-page="${pageRef.current}"]`,
      );
      el?.scrollIntoView({ block: "start" });
      setAnchor(el ?? null);
    });
    // Only scrolling the user does moves the page (and on to other chapters).
    const sc = scroller.current;
    const onInput = () => {
      if (userScrolled.current) return;
      userScrolled.current = true;
      // Pick up the page under the middle line now.
      const r = sc?.getBoundingClientRect();
      const hit = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest<HTMLElement>("[data-page]");
      if (hit) onStripPage.current(hit);
    };
    const opts = { capture: true, passive: true } as const;
    sc?.addEventListener("wheel", onInput, opts);
    sc?.addEventListener("pointerdown", onInput, opts);
    sc?.addEventListener("touchstart", onInput, opts);
    window.addEventListener("keydown", onInput, opts);
    return () => {
      cancelAnimationFrame(id);
      sc?.removeEventListener("wheel", onInput, opts);
      sc?.removeEventListener("pointerdown", onInput, opts);
      sc?.removeEventListener("touchstart", onInput, opts);
      window.removeEventListener("keydown", onInput, opts);
    };
  }, [strip, mode, streamRev]);

  // ---- top bar actions ----
  const toggleBookmark = useCallback(() => {
    void api
      .toggleChapterBookmark(chapter.id)
      .then((b) => {
        setReaderBookmark(b);
        notifyMain({ mangaId });
      })
      .catch(() => {});
  }, [chapter.id, mangaId, setReaderBookmark]);

  const popOut = useCallback(async () => {
    await save();
    try {
      await api.openReaderWindow(mangaId, chapter.id, pageRef.current, title);
      await closeReader();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
  }, [save, mangaId, chapter.id, title, closeReader, showToast]);

  const dock = useCallback(async () => {
    await save();
    await dockToMain({ mangaId, chapterId: chapter.id, page: pageRef.current });
    await getCurrentWindow()
      .close()
      .catch(() => {});
  }, [save, mangaId, chapter.id]);

  const togglePin = useCallback(() => {
    const next = !alwaysOnTop;
    void getCurrentWindow()
      .setAlwaysOnTop(next)
      .then(() => setAlwaysOnTop(next))
      .catch(() => {});
  }, [alwaysOnTop]);

  // ---- looks ----
  const bg =
    prefs.readerBackground === "automatic"
      ? prefs.themeMode === "light"
        ? BACKGROUND.white
        : BACKGROUND.black
      : BACKGROUND[prefs.readerBackground];

  const filters: string[] = [];
  if (prefs.grayscale) filters.push("grayscale(1)");
  if (prefs.invertedColors) filters.push("invert(1)");
  // Positive custom brightness brightens (a window can't drive the display backlight); negative
  // values dim with a black overlay exactly as Mihon does.
  if (prefs.customBrightness && prefs.customBrightnessValue > 0) filters.push(`brightness(${1 + prefs.customBrightnessValue / 100})`);
  const dim = prefs.customBrightness && prefs.customBrightnessValue < 0 ? Math.abs(prefs.customBrightnessValue) / 100 : 0;
  const tint = prefs.colorFilter ? argb(prefs.colorFilterValue) : null;

  const stageStyle: CSSProperties =
    rotation % 180 === 0
      ? { inset: 0, transform: rotation ? `rotate(${rotation}deg)` : undefined }
      : {
          width: vp.h,
          height: vp.w,
          left: (vp.w - vp.h) / 2,
          top: (vp.h - vp.w) / 2,
          transform: `rotate(${rotation}deg)`,
        };

  const pageAnim = prefs.pageTransitions
    ? mode === "vertical"
      ? directionRef.current === 1
        ? "reader-in-up"
        : "reader-in-down"
      : (directionRef.current === 1) !== rtl
        ? "reader-in-left"
        : "reader-in-right"
    : "";

  const navigatorType: ChapterNavigatorType = prefs.verticalNavigator.includes(mode)
    ? prefs.verticalNavigatorOnLeft
      ? "vertical_left"
      : "vertical_right"
    : rtl
      ? "horizontal_rtl"
      : "horizontal_ltr";

  const cropEnabled = strip ? prefs.cropBordersWebtoon : prefs.cropBorders;
  const lightBg = bg === BACKGROUND.white;
  const transitionHeight = Math.max(240, local.h * 0.6);
  const barsVisible = menuVisible && !filterTab;
  const cursor = dragging ? "cursor-grabbing" : zoomed ? "cursor-grab" : "";

  return (
    <div ref={outer} className={`relative h-full w-full overflow-hidden ${bg}`} dir="ltr">
      <div className="absolute" style={{ ...stageStyle, filter: filters.join(" ") || undefined }}>
        <div
          ref={scroller}
          onClick={onClick}
          onPointerDown={onPointerDown}
          className={`reader-scroll absolute inset-0 overflow-auto ${cursor}`}
          style={strip ? { overflowAnchor: "none" } : undefined}
        >
          {strip ? (
            <div ref={content} className={`origin-top-left ${mode === "continuous_vertical" ? "flex flex-col gap-4" : ""}`}>
              <div style={{ minHeight: transitionHeight }}>
                <ChapterTransition kind="prev" current={firstSeg.chapter} other={beforeFirst} light={lightBg} />
              </div>
              {segments.map((sg, i) => {
                const ch = sg.chapter.id === chapter.id ? chapter : sg.chapter;
                const following = segments[i + 1];
                const between =
                  following && (prefs.alwaysShowChapterTransition || chapterGap(following.chapter, sg.chapter) > 0);
                return (
                  <Fragment key={sg.chapter.id}>
                    {sg.pages.map((p) => (
                      <div
                        key={`${sg.chapter.id}:${p.index}`}
                        data-ch={sg.chapter.id}
                        data-page={p.index}
                        className="min-h-[30vh]"
                        style={{ paddingInline: `${prefs.webtoonSidePadding}%` }}
                      >
                        <PageView src={getPageUrl(sg.chapter.id, p.index)} options={processing} strip lazy className="block h-auto w-full" />
                      </div>
                    ))}
                    {between && (
                      <div style={{ minHeight: transitionHeight }}>
                        <ChapterTransition kind="next" current={ch} other={following.chapter} light={lightBg} />
                      </div>
                    )}
                  </Fragment>
                );
              })}
              <div style={{ minHeight: transitionHeight }}>
                <ChapterTransition
                  kind="next"
                  current={lastSeg.chapter.id === chapter.id ? chapter : lastSeg.chapter}
                  other={afterLast}
                  light={lightBg}
                />
              </div>
            </div>
          ) : (
            <div
              ref={content}
              className="flex origin-top-left items-center justify-center"
              style={{
                width: Math.max(local.w, fitted?.w ?? 0),
                height: Math.max(local.h, fitted?.h ?? 0),
              }}
            >
              {transition ? (
                <ChapterTransition
                  key={`t-${transition}`}
                  kind={transition}
                  current={chapter}
                  other={transition === "next" ? nextChapter : prevChapter}
                  light={lightBg}
                />
              ) : (
                <div key={`${page}:${part < 0 ? "last" : part}`} className={`shrink-0 ${pageAnim}`}>
                  <PageView
                    key={page}
                    src={getPageUrl(chapter.id, page)}
                    options={processing}
                    strip={false}
                    part={part}
                    onLayout={(count, w, h) => {
                      setParts(count);
                      setNatural((n) => (n && n.w === w && n.h === h ? n : { w, h }));
                      if (part < 0) setPart(count - 1);
                    }}
                    className={`block ${fitted ? "" : "max-h-full max-w-full"}`}
                    style={fitted ? { width: fitted.w, height: fitted.h } : { visibility: "hidden" }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ReaderContentOverlay: brightness below zero dims; the colour filter blends over the page */}
      {dim > 0 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: dim }} />}
      {tint && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundColor: `rgba(${tint.r}, ${tint.g}, ${tint.b}, ${tint.a / 255})`,
            mixBlendMode: (COLOR_FILTER_MODES[prefs.colorFilterMode]?.blend ?? "normal") as CSSProperties["mixBlendMode"],
          }}
        />
      )}
      {flash && <div className="pointer-events-none absolute inset-0 z-10" style={{ backgroundColor: flash }} />}

      {/* ReaderPageIndicator */}
      {prefs.showPageNumber && !menuVisible && !transition && (
        <div className="pointer-events-none absolute inset-x-0 bottom-1.5 z-10 text-center text-xs font-bold tracking-[1px] text-[#ebebeb] [paint-order:stroke] [-webkit-text-stroke:3px_#2d2d2d]">
          {page + 1} / {total}
        </div>
      )}

      <ReaderAppBars
        visible={barsVisible}
        mangaTitle={title}
        chapterTitle={chapter.name}
        onBack={() => void exitReader()}
        onClickTitle={popout ? undefined : () => void exitReader()}
        bookmarked={chapter.bookmark}
        onToggleBookmark={toggleBookmark}
        onPopOut={popout ? undefined : () => void popOut()}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={popout ? togglePin : undefined}
        onDock={popout ? () => void dock() : undefined}
        onOpenInWebView={webUrl ? () => void api.openWebviewWindow(webUrl, chapter.name).catch((e) => showToast(String(e))) : undefined}
        onOpenInBrowser={webUrl ? () => void api.openUrl(webUrl).catch(() => {}) : undefined}
        onShare={
          webUrl ? () => void navigator.clipboard.writeText(webUrl).then(() => showToast(t("copiedToClipboard"))) : undefined
        }
        navigatorType={navigatorType}
        verticalNavigatorHeight={prefs.verticalNavigatorHeight / 100}
        onNextChapter={openNext}
        enabledNext={!!nextChapter}
        onPreviousChapter={() => openPrevious(false)}
        enabledPrevious={!!prevChapter}
        currentPage={page + 1}
        totalPages={total}
        onPageIndexChange={goTo}
        readingModeIcon={MODE_ICONS[series?.mode ?? "default"]}
        onClickReadingMode={() => setSheet("mode")}
        orientationIcon={ORIENTATION_ICONS[series?.orientation ?? "default"]}
        onClickOrientation={() => setSheet("orientation")}
        cropEnabled={cropEnabled}
        onClickCropBorder={() => {
          const next = !cropEnabled;
          setPref(strip ? "cropBordersWebtoon" : "cropBorders", next);
          showToast(m(next ? "on" : "off"));
        }}
        onClickSettings={() => setSheet("settings")}
      />

      {sheet === "mode" && (
        <ReadingModeSheet
          current={series?.mode}
          onClose={() => setSheet(null)}
          onChange={(v) => {
            setSeriesReader(mangaId, { mode: v });
            const shown = v ?? useAppStore.getState().defaultMode;
            showToast(m(READING_MODES.find((x) => x.mode === shown)!.label));
            setSheet(null);
          }}
        />
      )}
      {sheet === "orientation" && (
        <OrientationSheet
          current={series?.orientation}
          onClose={() => setSheet(null)}
          onChange={(v) => {
            setSeriesReader(mangaId, { orientation: v });
            setSheet(null);
          }}
        />
      )}
      {sheet === "settings" && (
        <ReaderSettingsSheet mangaId={mangaId} mode={mode} onClose={() => setSheet(null)} onFilterTab={setFilterTab} />
      )}

      {toast && (
        <div className={`pointer-events-none absolute ${menuVisible ? "bottom-36" : "bottom-20"} start-1/2 z-50 -translate-x-1/2 rounded-full bg-m-highest px-4 py-2 text-sm text-m-text shadow-xl rtl:translate-x-1/2`}>
          {toast}
        </div>
      )}
    </div>
  );
}

export default function ReaderPage({ popout = false }: { popout?: boolean }) {
  const reader = useAppStore((s) => s.reader);
  const novel = useAppStore((s) => isNovelSource(s.detail?.manga.sourceId));
  if (reader && novel) return <NovelReader key={reader.session} popout={popout} />;
  // Re-mount per opened chapter so scroll/zoom state resets cleanly; continuous reading moving
  // into a neighbouring chapter keeps the same reader.
  return reader ? <Reader key={reader.session} popout={popout} /> : null;
}
